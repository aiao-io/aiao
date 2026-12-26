// @vitest-environment node
/**
 * Supabase 参考 SQL 的 `rx_mutations`：一次推送里唯一值换了手（改名后或删掉后用旧名新建、接力改名）也写得进去。
 *
 * 推送交来的是折叠后的净变更，按 新增 → 修改 → 删除 执行，而唯一索引逐行即时检查：占用旧值的新增先于让出旧值的修改与删除。
 * 撞上的那几条要往后放，等别的写完再试；始终排不开的（互换、真有重复）整批报 `23505`，照文档说的分两次推就写得进去。
 *
 * 在 PGlite 上装真实的参考 SQL，以 `authenticated` 身份调用；Supabase 托管对象用最小桩代替。生产权限下的回归在
 * `rx-adapter-supabase` 的 `supabase-sql-security-regressions.sql`。
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const sqlFile = (path: string): string =>
  readFileSync(new URL(`../../../../docker/sql/${path}`, import.meta.url), 'utf8');

const USER = '00000000-0000-4000-8000-0000000000a1';

const stubs = `
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '${USER}'::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated' $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
  CREATE SCHEMA realtime;
  CREATE TABLE realtime.messages (topic text, extension text, payload jsonb);
  ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
`;

/** 业务表：标题都唯一；文件随文件夹级联删除，任务拦着文件夹不让删，人与证件互相引用 */
const tables = `
  CREATE SEQUENCE public.write_attempts;
  CREATE TABLE public.folders (id text PRIMARY KEY, title text UNIQUE, locked boolean NOT NULL DEFAULT false);
  CREATE TABLE public.files (
    id text PRIMARY KEY, title text UNIQUE, "folderId" text REFERENCES public.folders ON DELETE CASCADE
  );
  CREATE TABLE public.tasks (id text PRIMARY KEY, title text UNIQUE, "folderId" text REFERENCES public.folders);
  CREATE TABLE public.people (id text PRIMARY KEY, title text UNIQUE, "cardId" text);
  CREATE TABLE public.cards (
    id text PRIMARY KEY, title text UNIQUE, "ownerId" text NOT NULL REFERENCES public.people ON DELETE CASCADE
  );
  ALTER TABLE public.people ADD FOREIGN KEY ("cardId") REFERENCES public.cards ON DELETE SET NULL;

  -- 序列不随回滚退回，数得到每次尝试写入
  CREATE FUNCTION public.count_attempt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
  BEGIN
    PERFORM pg_catalog.nextval('public.write_attempts');
    RETURN COALESCE(NEW, OLD);
  END $$;
  CREATE TRIGGER count_attempt BEFORE INSERT OR UPDATE OR DELETE ON public.folders
    FOR EACH ROW EXECUTE FUNCTION public.count_attempt();
`;

const TABLES = { folders: 'Folder', files: 'File', tasks: 'Task', people: 'Person', cards: 'Card' } as const;
type Table = keyof typeof TABLES;

const register = (Object.entries(TABLES) as [Table, string][])
  .map(
    ([table, entity]) => `
      SELECT public.rx_enable_sync_for_table('${table}', 'public', '${entity}');
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.${table} TO authenticated;
    `
  )
  .join('');

/** 只有文件夹开行级权限：锁住的看得到、改不了 */
const policies = `
  ALTER TABLE public.folders ENABLE ROW LEVEL SECURITY;
  CREATE POLICY folders_read ON public.folders FOR SELECT USING (true);
  CREATE POLICY folders_insert ON public.folders FOR INSERT WITH CHECK (true);
  CREATE POLICY folders_update ON public.folders FOR UPDATE USING (NOT locked);
  CREATE POLICY folders_delete ON public.folders FOR DELETE USING (NOT locked);
`;

type Row = Record<string, unknown> & { id: string };
type Write = [table: Table, op: 'INSERT' | 'UPDATE', row: Row] | [table: Table, op: 'DELETE', id: string];

interface Outcome {
  /** 被拒的错误；写成了就没有 */
  readonly error?: { code: string; message: string; detail?: string };
  readonly result: Record<string, never> & { entity_results?: Record<string, unknown>[] };
  /** 写完之后某张表的行 */
  readonly rows: Record<Table, Record<string, unknown>[]>;
  /** 这次新写的变更日志，按落库次序 */
  readonly log: string[];
  /** 文件夹表上的写入尝试次数 */
  readonly attempts: number;
}

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(stubs);
  for (const path of ['01-rx-system-tables.sql', '02-rx-sync-functions.sql', '04-rx-utils-functions.sql']) {
    await db.exec(sqlFile(path));
  }
  for (const script of [tables, register, policies]) await db.exec(script);
}, 120_000);

afterAll(() => db.close());

const idOf = ([, op, target]: Write): string => (op === 'DELETE' ? target : target.id);

/** 同一种操作按表分组，表与行都保持给出的次序 */
const groupsOf = (writes: readonly Write[], op: Write[1]) => {
  const chosen = writes.filter(write => write[1] === op);
  return [...new Set(chosen.map(([table]) => table))].map(table => {
    const items = chosen.filter(write => write[0] === table).map(write => write[2]);
    return { schema: 'public', table, [op === 'DELETE' ? 'ids' : 'data']: items };
  });
};

/** 推送要带的源变更日志，次序就是用户当初操作的次序；删除带着删之前的整行 */
const changesOf = (writes: readonly Write[], seed: readonly Write[], firstLocalId: number) =>
  writes.map((write, index) => {
    const [table, type, target] = write;
    const seeded = seed.find(row => row[0] === table && idOf(row) === idOf(write));
    return {
      namespace: 'public',
      entity: TABLES[table],
      schema: 'public',
      table,
      entityId: idOf(write),
      type,
      patch: type === 'DELETE' ? null : target,
      inversePatch: type === 'DELETE' ? (seeded?.[2] ?? null) : null,
      branchId: 'main',
      clientId: 'device-1',
      localId: firstLocalId + index
    };
  });

interface CallOptions {
  readonly receipts?: boolean;
  /** 直写：不带日志，由触发器记 */
  readonly direct?: boolean;
  readonly deferred?: readonly { schema: string; table: string; column: string }[];
  /** 同一批连推几次 */
  readonly times?: number;
  /** 这一批写成之后，接着推的几批 */
  readonly next?: readonly (readonly Write[])[];
}

const readRows = async (): Promise<Outcome['rows']> => {
  const entries: [string, Record<string, unknown>[]][] = [];
  for (const table of Object.keys(TABLES)) {
    entries.push([table, (await db.query<Record<string, unknown>>(`SELECT * FROM public.${table} ORDER BY id`)).rows]);
  }
  return Object.fromEntries(entries) as Outcome['rows'];
};

/** 铺好起始行，以登录用户身份推一批（或接连几批），读出写完的样子，再整个回滚 */
const push = async (seed: readonly Write[], writes: readonly Write[], options: CallOptions = {}): Promise<Outcome> => {
  const { receipts = true, direct = false, deferred = [], times = 1, next = [] } = options;
  const payloadOf = (batch: readonly Write[], firstLocalId: number) =>
    [
      groupsOf(batch, 'INSERT'),
      groupsOf(batch, 'UPDATE'),
      groupsOf(batch, 'DELETE'),
      direct ? [] : changesOf(batch, seed, firstLocalId),
      deferred
    ].map(value => JSON.stringify(value));
  const payloads = Array.from({ length: times }, () => payloadOf(writes, 1));
  for (const [index, batch] of next.entries()) {
    payloads.push(payloadOf(batch, [writes, ...next.slice(0, index)].flat().length + 1));
  }
  const call = `
    SELECT public.rx_mutations(
      p_upserts => $1::jsonb, p_updates => $2::jsonb, p_deletes => $3::jsonb, p_changes => $4::jsonb,
      p_deferred_columns => $5::jsonb, p_skip_sync => ${!direct}, p_receipts => ${receipts}
    ) AS result`;
  await db.exec('BEGIN');
  try {
    for (const [table, , row] of seed) {
      const columns = Object.keys(row as Row);
      await db.query(
        `INSERT INTO public.${table} (${columns.map(name => `"${name}"`).join(', ')})
         VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')})`,
        Object.values(row as Row)
      );
    }
    await db.exec(`
      SELECT pg_catalog.setval('public.write_attempts', 1, false);
      CREATE TEMP TABLE seeded ON COMMIT DROP AS SELECT COALESCE(max(id), 0) AS id FROM public.rx_change;
      SET LOCAL ROLE authenticated;
    `);
    let result = {} as Outcome['result'];
    for (const payload of payloads) {
      ({ result } = (await db.query<{ result: Outcome['result'] }>(call, payload)).rows[0]);
    }
    await db.exec('RESET ROLE');
    const log = await db.query<{ line: string }>(
      `SELECT type || ' ' || "entityId" AS line FROM public.rx_change WHERE id > (SELECT id FROM seeded) ORDER BY id`
    );
    const attempts = await db.query<{ n: number }>(
      `SELECT CASE WHEN is_called THEN last_value ELSE 0 END::int AS n FROM public.write_attempts`
    );
    return { result, rows: await readRows(), log: log.rows.map(({ line }) => line), attempts: attempts.rows[0].n };
  } catch (error) {
    const { code, message, detail } = error as NonNullable<Outcome['error']>;
    if (!code) throw error;
    return { error: { code, message, detail }, result: {}, rows: {} as Outcome['rows'], log: [], attempts: 0 };
  } finally {
    await db.exec('ROLLBACK');
  }
};

const folder = (id: string, title: string, locked = false): Write => ['folders', 'INSERT', { id, title, locked }];
const file = (id: string, title: string, folderId: string): Write => ['files', 'INSERT', { id, title, folderId }];
const change = (table: Table, id: string, patch: Record<string, unknown>): Write => [table, 'UPDATE', { id, ...patch }];
const remove = (table: Table, id: string): Write => [table, 'DELETE', id];

const titlesOf = (rows: readonly Record<string, unknown>[]) => rows.map(row => `${row['id']}=${row['title']}`);
const statusesOf = ({ result }: Outcome) =>
  Object.fromEntries((result.entity_results ?? []).map(item => [item['entityId'], item['reason'] ?? item['status']]));

/** 能排开的换手：起始行、一批净变更（按用户操作的次序）、写完之后的文件夹、日志的次序（让出名字的在前，占用的在后） */
const HANDOVERS: readonly [title: string, seed: Write[], writes: Write[], folders: string[], log: string[]][] = [
  [
    '改名后用旧名新建',
    [folder('a', '办公')],
    [change('folders', 'a', { title: '旧办公' }), folder('c', '办公')],
    ['a=旧办公', 'c=办公'],
    ['UPDATE a', 'INSERT c']
  ],
  [
    '删掉后用旧名新建',
    [folder('a', '办公')],
    [remove('folders', 'a'), folder('c', '办公')],
    ['c=办公'],
    ['DELETE a', 'INSERT c']
  ],
  [
    '删掉一条，另一条改成它的名字',
    [folder('a', '办公'), folder('b', '仓储')],
    [remove('folders', 'a'), change('folders', 'b', { title: '办公' })],
    ['b=办公'],
    ['DELETE a', 'UPDATE b']
  ],
  [
    '接力改名，空出来的名字再新建',
    [folder('a', 'A'), folder('b', 'B'), folder('c', 'C')],
    [
      change('folders', 'a', { title: 'B' }),
      change('folders', 'b', { title: 'C' }),
      change('folders', 'c', { title: 'D' }),
      folder('d', 'A')
    ],
    ['a=B', 'b=C', 'c=D', 'd=A'],
    ['UPDATE c', 'UPDATE b', 'UPDATE a', 'INSERT d']
  ]
];

const PERSON_CARD = { schema: 'public', table: 'people', column: 'cardId' } as const;

/** 排不开的几种：起始行、一批净变更、同一批把接手唯一值的几条都换成临时值、最后改成最终的值、写完的样子 */
const REFUSED: readonly {
  readonly title: string;
  readonly seed: Write[];
  readonly writes: Write[];
  readonly temporary: Write[];
  readonly final: Write[];
  readonly rows: Partial<Outcome['rows']>;
  readonly deferred?: CallOptions['deferred'];
}[] = [
  {
    title: '三条轮换',
    seed: [folder('a', 'A'), folder('b', 'B'), folder('c', 'C')],
    writes: [
      change('folders', 'a', { title: 'B' }),
      change('folders', 'b', { title: 'C' }),
      change('folders', 'c', { title: 'A' })
    ],
    temporary: ['a', 'b', 'c'].map(id => change('folders', id, { title: `临时 ${id}` })),
    final: [
      change('folders', 'a', { title: 'B' }),
      change('folders', 'b', { title: 'C' }),
      change('folders', 'c', { title: 'A' })
    ],
    rows: {
      folders: [
        { id: 'a', title: 'B', locked: false },
        { id: 'b', title: 'C', locked: false },
        { id: 'c', title: 'A', locked: false }
      ]
    }
  },
  {
    title: '子行改挂到接手旧名的新父行，旧父行同批删除',
    seed: [folder('a', '办公'), file('f', '文件', 'a')],
    writes: [folder('c', '办公'), change('files', 'f', { folderId: 'c' }), remove('folders', 'a')],
    temporary: [folder('c', '临时'), change('files', 'f', { folderId: 'c' }), remove('folders', 'a')],
    final: [change('folders', 'c', { title: '办公' })],
    rows: {
      folders: [{ id: 'c', title: '办公', locked: false }],
      files: [{ id: 'f', title: '文件', folderId: 'c' }]
    }
  },
  {
    title: '外键成环时补写的列指着还在等旧名的行',
    seed: [
      ['people', 'INSERT', { id: 'p', title: '张三' }],
      ['cards', 'INSERT', { id: 'k', title: '证一', ownerId: 'p' }]
    ],
    writes: [
      remove('cards', 'k'),
      ['cards', 'INSERT', { id: 'm', title: '证一', ownerId: 'p' }],
      change('people', 'p', { cardId: 'm' })
    ],
    temporary: [
      remove('cards', 'k'),
      ['cards', 'INSERT', { id: 'm', title: '临时', ownerId: 'p' }],
      change('people', 'p', { cardId: 'm' })
    ],
    final: [change('cards', 'm', { title: '证一' })],
    rows: {
      people: [{ id: 'p', title: '张三', cardId: 'm' }],
      cards: [{ id: 'm', title: '证一', ownerId: 'p' }]
    },
    deferred: [PERSON_CARD]
  }
];

describe('Supabase 参考 SQL：rx_mutations 的唯一值换手', { timeout: 60_000 }, () => {
  for (const receipts of [true, false]) {
    describe(`p_receipts = ${receipts}`, () => {
      for (const [title, seed, writes, folders, log] of HANDOVERS) {
        it(`推送：${title}`, async () => {
          const outcome = await push(seed, writes, { receipts });
          expect(outcome.error).toBeUndefined();
          expect(titlesOf(outcome.rows.folders)).toEqual(folders);
          // 每条恰好一次；一条条照着做，停在哪一条之后名字都不重复
          expect(outcome.log).toEqual(log);
          expect(outcome.result['changes']).toBe(writes.length);
        });

        it(`直写：${title}，触发器每行只记一次`, async () => {
          const outcome = await push(seed, writes, { receipts, direct: true });
          expect(outcome.error).toBeUndefined();
          expect(titlesOf(outcome.rows.folders)).toEqual(folders);
          expect([...outcome.log].sort()).toEqual(writes.map(write => `${write[1]} ${idOf(write)}`).sort());
        });
      }

      it('互换：整批报 23505，带约束的说明', async () => {
        const swap = [change('folders', 'a', { title: '仓储' }), change('folders', 'b', { title: '办公' })];
        const { error } = await push([folder('a', '办公'), folder('b', '仓储')], [...swap, folder('c', '别的')], {
          receipts
        });
        expect(error).toMatchObject({ code: '23505', message: expect.stringContaining('folders_title_key') });
      });

      it('真有重复：整批报 23505，改掉重复的值就写得进去', async () => {
        const seed = [folder('a', '办公')];
        const { error } = await push(seed, [folder('c', '办公'), folder('d', '别的')], { receipts });
        expect(error).toMatchObject({ code: '23505' });
        const outcome = await push(seed, [folder('c', '办公（二）'), folder('d', '别的')], { receipts });
        expect(outcome.error).toBeUndefined();
        expect(titlesOf(outcome.rows.folders)).toEqual(['a=办公', 'c=办公（二）', 'd=别的']);
      });

      it('新文件夹接手旧名，同批的文件放在它下面：文件跟着等', async () => {
        const outcome = await push(
          [folder('a', '办公'), file('f', '旧文件', 'a')],
          [
            remove('folders', 'a'),
            remove('files', 'f'),
            folder('c', '办公'),
            file('g', '新文件', 'c'),
            ['tasks', 'INSERT', { id: 't', title: '任务', folderId: 'c' }]
          ],
          { receipts }
        );
        expect(outcome.error).toBeUndefined();
        expect(titlesOf(outcome.rows.folders)).toEqual(['c=办公']);
        expect(outcome.rows.files).toEqual([{ id: 'g', title: '新文件', folderId: 'c' }]);
        expect(titlesOf(outcome.rows.tasks)).toEqual(['t=任务']);
      });

      it('子行改挂、旧父行删除：先改挂再删，级联不带走它', async () => {
        const outcome = await push(
          [folder('a', '旧'), folder('b', '新'), file('f', '文件', 'a')],
          [change('files', 'f', { folderId: 'b' }), remove('folders', 'a')],
          { receipts }
        );
        expect(outcome.error).toBeUndefined();
        expect(outcome.rows.files).toEqual([{ id: 'f', title: '文件', folderId: 'b' }]);
      });

      for (const direct of [false, true]) {
        it(`${direct ? '直写' : '推送'}：要改挂的子行在等新父行，旧父行先删会把它级联带走，整批报 23505`, async () => {
          const { error } = await push(
            [folder('a', '办公'), file('f', '文件', 'a')],
            [folder('c', '办公'), change('files', 'f', { folderId: 'c' }), remove('folders', 'a')],
            { receipts, direct }
          );
          expect(error).toMatchObject({ code: '23505', message: expect.stringContaining('folders_title_key') });
        });
      }

      it('重推远端已有的行，等待时被同批的删除级联带走：整批报 23505，日志与业务行不分叉', async () => {
        const { error } = await push(
          [folder('a', '旧'), folder('b', '新'), file('f', '文件', 'a'), file('g', '占着', 'b')],
          [file('f', '占着', 'b'), remove('folders', 'a'), remove('files', 'g')],
          { receipts }
        );
        expect(error).toMatchObject({ code: '23505' });
      });

      it('外键成环的一批里有人接手旧名', async () => {
        const outcome = await push(
          [
            ['people', 'INSERT', { id: 'p', title: '张三' }],
            ['cards', 'INSERT', { id: 'k', title: '证一', ownerId: 'p' }]
          ],
          [
            change('people', 'p', { title: '旧张三' }),
            ['people', 'INSERT', { id: 'q', title: '张三', cardId: 'm' }],
            ['cards', 'INSERT', { id: 'm', title: '证二', ownerId: 'q' }]
          ],
          { receipts, deferred: [PERSON_CARD] }
        );
        expect(outcome.error).toBeUndefined();
        expect(outcome.rows.people).toEqual([
          { id: 'p', title: '旧张三', cardId: null },
          { id: 'q', title: '张三', cardId: 'm' }
        ]);
        expect(titlesOf(outcome.rows.cards)).toEqual(['k=证一', 'm=证二']);
      });

      it('外键成环的一批里，删掉后用旧名新建', async () => {
        const outcome = await push(
          [
            ['people', 'INSERT', { id: 'p', title: '张三' }],
            ['cards', 'INSERT', { id: 'k', title: '证一', ownerId: 'p' }]
          ],
          [
            remove('people', 'p'),
            ['people', 'INSERT', { id: 'q', title: '张三', cardId: 'm' }],
            ['cards', 'INSERT', { id: 'm', title: '证二', ownerId: 'q' }]
          ],
          { receipts, deferred: [PERSON_CARD] }
        );
        expect(outcome.error).toBeUndefined();
        expect(outcome.rows.people).toEqual([{ id: 'q', title: '张三', cardId: 'm' }]);
        expect(titlesOf(outcome.rows.cards)).toEqual(['m=证二']);
      });

      it('没有换手时每行只写一次', async () => {
        const outcome = await push(
          [folder('a', 'A'), folder('b', 'B')],
          [change('folders', 'a', { title: 'A1' }), remove('folders', 'b'), folder('c', 'C')],
          { receipts }
        );
        expect(outcome.error).toBeUndefined();
        expect(outcome.attempts).toBe(3);
      });
    });
  }

  describe('逐条回执', () => {
    it('换手的几条都记为写入成功，回执不多出字段；重推不再写', async () => {
      const [, seed, writes] = HANDOVERS[0];
      const outcome = await push(seed, writes, { times: 2 });
      const common = { schema: 'public', table: 'folders', status: 'applied' };
      expect(outcome.result.entity_results).toEqual([
        { ...common, entityId: 'c', op: 'INSERT', localIds: [2] },
        { ...common, entityId: 'a', op: 'UPDATE', localIds: [1] }
      ]);
      expect(outcome.log).toEqual(['UPDATE a', 'INSERT c']);
    });

    it('同批里没权限、行已不在、父行不存在的照旧各自被拒，换手的照常写入', async () => {
      const outcome = await push(
        [folder('a', '办公'), folder('x', '锁住', true)],
        [
          change('folders', 'a', { title: '旧办公' }),
          folder('c', '办公'),
          change('folders', 'x', { title: '改不动' }),
          change('folders', 'nope', { title: '没有这行' }),
          file('g', '没有父行', 'missing')
        ]
      );
      expect(outcome.error).toBeUndefined();
      expect(statusesOf(outcome)).toEqual({
        a: 'applied',
        c: 'applied',
        x: 'denied',
        nope: 'gone',
        g: 'dependency'
      });
      expect(outcome.result.entity_results?.find(item => item['entityId'] === 'g')).toEqual({
        schema: 'public',
        table: 'files',
        entityId: 'g',
        op: 'INSERT',
        localIds: [5],
        status: 'rejected',
        code: '23503',
        reason: 'dependency',
        message: expect.stringContaining('files_folderId_fkey'),
        dependsOn: { schema: 'public', table: 'folders', entityId: 'missing' }
      });
      expect(outcome.log).toEqual(['UPDATE a', 'INSERT c']);
    });

    it('接手旧名的那条父行不存在：旧名让出来之后只拒它，其余写入', async () => {
      const outcome = await push(
        [folder('x', '柜子'), file('a', '说明', 'x')],
        [change('files', 'a', { title: '旧说明' }), file('c', '说明', 'missing')]
      );
      expect(outcome.error).toBeUndefined();
      expect(statusesOf(outcome)).toEqual({ a: 'applied', c: 'dependency' });
      expect(outcome.result.entity_results?.find(item => item['entityId'] === 'c')).toMatchObject({
        code: '23503',
        message: expect.stringContaining('files_folderId_fkey'),
        dependsOn: { schema: 'public', table: 'folders', entityId: 'missing' }
      });
      expect(titlesOf(outcome.rows.files)).toEqual(['a=旧说明']);
      expect(outcome.log).toEqual(['UPDATE a']);
    });

    it('接手旧名的那条父行不存在，下面还有新行：一层层拒，各自说清引用了谁', async () => {
      const outcome = await push(
        [['people', 'INSERT', { id: 'p', title: '张三' }]],
        [
          change('people', 'p', { title: '旧张三' }),
          ['people', 'INSERT', { id: 'q', title: '张三', cardId: 'missing' }],
          ['cards', 'INSERT', { id: 'm', title: '证一', ownerId: 'q' }],
          ['cards', 'INSERT', { id: 'n', title: '证二', ownerId: 'p' }]
        ]
      );
      expect(outcome.error).toBeUndefined();
      expect(statusesOf(outcome)).toEqual({ p: 'applied', q: 'dependency', m: 'dependency', n: 'applied' });
      expect(outcome.result.entity_results?.map(item => item['dependsOn'])).toEqual([
        { schema: 'public', table: 'cards', entityId: 'missing' },
        { schema: 'public', table: 'people', entityId: 'q' },
        undefined,
        undefined
      ]);
    });

    it('还有真撞名的：整批报 23505，说的是撞名的那条', async () => {
      const { error } = await push(
        [folder('x', '柜子'), file('a', '说明', 'x')],
        [change('files', 'a', { title: '旧说明' }), file('c', '说明', 'missing'), folder('y', '柜子')]
      );
      expect(error).toMatchObject({ code: '23505', message: expect.stringContaining('folders_title_key') });
    });

    it('让出旧名的那条被拒，接手的排不开：整批报 23505', async () => {
      const { error } = await push(
        [folder('a', '办公', true)],
        [change('folders', 'a', { title: '旧办公' }), folder('c', '办公')]
      );
      expect(error).toMatchObject({ code: '23505' });
    });
  });

  describe('排不开时照文档说的做', () => {
    for (const { title, seed, writes, temporary, final, rows, deferred } of REFUSED) {
      it(`${title}：接手的几条都改成临时值推送一次，再改成最终的值`, async () => {
        expect((await push(seed, writes, { deferred })).error).toMatchObject({ code: '23505' });
        const outcome = await push(seed, temporary, { deferred, next: [final] });
        expect(outcome.error).toBeUndefined();
        expect(outcome.rows).toMatchObject(rows);
      });
    }
  });

  it('外键成环时，等到旧名的那条补写失败：只拒它和引用它的，其余照常写入', async () => {
    const outcome = await push(
      [['people', 'INSERT', { id: 'p', title: '张三' }]],
      [
        change('people', 'p', { title: '旧张三' }),
        ['people', 'INSERT', { id: 'q', title: '张三', cardId: 'missing' }],
        ['cards', 'INSERT', { id: 'm', title: '证一', ownerId: 'q' }],
        ['cards', 'INSERT', { id: 'n', title: '证二', ownerId: 'p' }]
      ],
      { deferred: [PERSON_CARD] }
    );
    expect(outcome.error).toBeUndefined();
    expect(statusesOf(outcome)).toEqual({ p: 'applied', q: 'dependency', m: 'dependency', n: 'applied' });
    expect(outcome.result.entity_results?.find(item => item['entityId'] === 'q')).toEqual({
      schema: 'public',
      table: 'people',
      entityId: 'q',
      op: 'INSERT',
      localIds: [2],
      status: 'rejected',
      code: '23503',
      reason: 'dependency',
      message: expect.stringContaining('people_cardId_fkey'),
      dependsOn: { schema: 'public', table: 'cards', entityId: 'missing' }
    });
    expect(titlesOf(outcome.rows.people)).toEqual(['p=旧张三']);
    expect(titlesOf(outcome.rows.cards)).toEqual(['n=证二']);
    // 证二先落库，日志照设备自己改的先后：两条互不相干，哪条在前别的设备都存得下
    expect(outcome.log).toEqual(['UPDATE p', 'INSERT n']);
  });

  it('外键成环时补写的列指着还在等旧名的行：整批报 23505，不当成父行不存在', async () => {
    const { error } = await push(
      [
        ['people', 'INSERT', { id: 'p', title: '张三' }],
        ['cards', 'INSERT', { id: 'k', title: '证一', ownerId: 'p' }]
      ],
      [
        remove('cards', 'k'),
        ['cards', 'INSERT', { id: 'm', title: '证一', ownerId: 'p' }],
        change('people', 'p', { cardId: 'm' })
      ],
      { deferred: [PERSON_CARD] }
    );
    expect(error).toMatchObject({ code: '23505', message: expect.stringContaining('cards_title_key') });
  });

  it('不要回执时，别的错误照旧原样抛出，同批有没有换手都一样', async () => {
    const seed = [folder('a', '办公'), folder('x', '锁住', true)];
    const handover = [change('folders', 'a', { title: '旧办公' }), folder('c', '办公')];
    const failing: [Write, string, string][] = [
      [change('folders', 'x', { title: '改不动' }), '42501', 'denied'],
      [change('folders', 'nope', { title: '没有这行' }), 'RX001', 'gone'],
      [file('g', '没有父行', 'missing'), '23503', 'missing']
    ];
    for (const [write, code, detail] of failing) {
      const alone = await push(seed, [write], { receipts: false });
      expect(alone.error).toMatchObject({ code, detail: expect.stringContaining(detail) });
      const together = await push(seed, [...handover, write], { receipts: false });
      expect(together.error).toEqual(alone.error);
    }
    const [moved, kept] = [file('g', '说明', 'missing'), [folder('b', '柜子'), file('f', '说明', 'b')]];
    const { error } = await push(kept, [change('files', 'f', { title: '旧说明' }), moved], { receipts: false });
    expect(error, '接手旧名的那条自己父行不存在').toMatchObject({ code: '23503' });
  });
});
