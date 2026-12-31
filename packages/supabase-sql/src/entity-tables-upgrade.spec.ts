import {
  Entity,
  EntityBase,
  getEntityMetadata,
  junctionEntityId,
  OnDeleteAction,
  PropertyType,
  RelationKind,
  SyncType,
  type EntityMetadataOptions,
  type EntityType,
  type SyncOptions
} from '@aiao/rx';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { readFileSync } from 'node:fs';
import { entityTablesSql, type EntityTableMetadata, type EntityTableProperty } from './entity-tables.js';

/**
 * 补齐脚本在真实 PostgreSQL（PGlite）上跑：系统表和函数用仓库自己的 `docker/sql`，业务表故意建得不齐，
 * 日志照设备推送会留下的样子直接写进 `rx_change`。
 */
const local = { adapter: 'sqlite' };
const sync: SyncOptions = { type: SyncType.Full, local, remote: { adapter: 'supabase' } };

/** Supabase 自带的角色、函数与扩展，参考 SQL 要用。 */
const platform = `
CREATE SCHEMA extensions; CREATE EXTENSION "uuid-ossp" SCHEMA extensions;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('request.jwt.claim.role', true), '') $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE SCHEMA realtime;
CREATE TABLE realtime.messages (id serial PRIMARY KEY, topic text, extension text, payload jsonb);
`;

const referenceSql = ['01-rx-system-tables.sql', '02-rx-sync-functions.sql', '04-rx-utils-functions.sql'].map(file =>
  readFileSync(new URL(`../../../docker/sql/${file}`, import.meta.url), 'utf8')
);

const systemColumns = `
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(), "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" varchar, "updatedBy" varchar`;

const ids = ['01', '02', '03'].map(end => `00000000-0000-4000-8000-0000000000${end}`);
const [first, second, third] = ids;

let db: PGlite;

beforeAll(async () => {
  db = new PGlite({ extensions: { uuid_ossp } });
  await db.exec(platform);
  for (const sql of referenceSql) await db.exec(sql);
}, 60_000);

afterAll(() => db.close());

/** 用装饰器声明一个继承 EntityBase 的实体。 */
function declare(options: EntityMetadataOptions): EntityType {
  class Declared extends EntityBase {}
  Entity(options)(Declared);
  return Declared;
}

/** 执行脚本，返回它报的每一行。 */
async function run(entities: readonly EntityTableMetadata[]): Promise<string[]> {
  const lines: string[] = [];
  const onNotice = ({ severity, message }: { severity?: string; message?: string }) =>
    void lines.push(`${severity}: ${message}`);
  await db.exec(entityTablesSql({ entities, sync }), { onNotice });
  return lines;
}

/** 照实体生成脚本并执行，返回它报的每一行。 */
const complete = (...entities: EntityType[]): Promise<string[]> =>
  run(entities.map(entity => getEntityMetadata(entity)));

/** 执行脚本并取回报错；没报错就让用例失败。 */
async function refusal(...entities: EntityType[]): Promise<Error & { hint?: string; where?: string }> {
  return complete(...entities).then(
    lines => expect.fail(`应当停下来，却跑完了：${lines.join('; ')}`),
    (reason: Error) => reason
  );
}

const refused = async (...entities: EntityType[]): Promise<string> => (await refusal(...entities)).message;

/** 一条日志；默认是设备推上来的、main 分支的修改。 */
interface Entry {
  entity: string;
  id?: string;
  type?: 'INSERT' | 'UPDATE' | 'DELETE';
  patch: object | null;
  namespace?: string;
  branch?: string;
  client?: string | null;
}

async function log(...entries: Entry[]): Promise<void> {
  for (const entry of entries) {
    const { entity, id = first, type = 'UPDATE', patch, namespace = 'public', branch = 'main' } = entry;
    const client = entry.client === undefined ? 'device-a' : entry.client;
    await db.query(
      `INSERT INTO public.rx_change (namespace, entity, "entityId", type, patch, "branchId", "clientId")
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [namespace, entity, id, type, patch && JSON.stringify(patch), branch, client]
    );
  }
}

async function rows<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  return (await db.query<T>(sql)).rows;
}

/** 一张表的每一行，按 id 排。 */
async function content(table: string): Promise<Record<string, unknown>[]> {
  const found = await rows<{ row: Record<string, unknown> }>(`SELECT to_jsonb(t.*) AS row FROM ${table} t ORDER BY id`);
  return found.map(({ row }) => row);
}

/** 一张表每一列的类型与能不能为空。 */
async function shape(table: string): Promise<Record<string, string>> {
  const columns = await rows<{ name: string; type: string }>(
    `SELECT attname AS name, format_type(atttypid, atttypmod) || CASE WHEN attnotnull THEN ' NOT NULL' ELSE '' END AS type
     FROM pg_attribute WHERE attrelid = '${table}'::regclass AND attnum > 0 AND NOT attisdropped`
  );
  return Object.fromEntries(columns.map(({ name, type }) => [name, type]));
}

/** 库里会被脚本碰到的一切：表结构、触发器、登记、日志、历史，以及每一行的版本号。 */
async function everything(...tables: string[]): Promise<unknown> {
  const oids = tables.map(table => `'${table}'::regclass`).join(', ');
  const catalog = await rows(`
    SELECT 'class' AS kind, oid, xmin::text, relfilenode::text AS detail FROM pg_class WHERE oid IN (${oids})
    UNION ALL SELECT 'column', attrelid, xmin::text, attname FROM pg_attribute WHERE attrelid IN (${oids})
    UNION ALL SELECT 'trigger', oid, xmin::text, tgenabled::text FROM pg_trigger WHERE tgrelid IN (${oids})
    ORDER BY 1, 2, 4`);
  const log = await rows(`
    SELECT 'registry' AS kind, to_jsonb(r.*) AS row FROM public.rx_sync_entity r
    UNION ALL SELECT 'change', to_jsonb(c.*) FROM public.rx_change c
    UNION ALL SELECT 'history', to_jsonb(h.*) FROM public.rx_change_history h
    ORDER BY 1, 2`);
  const data = tables.map(table => rows(`SELECT xmin::text, to_jsonb(t.*) AS row FROM ${table} t ORDER BY id`));
  return { catalog, log, data: await Promise.all(data) };
}

const count = async (table: string): Promise<number> =>
  (await rows<{ count: number }>(`SELECT count(*)::int AS count FROM ${table}`))[0].count;

describe('照实体定义补齐一个旧库', { timeout: 30_000 }, () => {
  const due = '2027-01-15T08:00:00+00:00';
  const nullable = true;
  const thing = declare({
    name: 'Thing',
    tableName: 'things',
    properties: [
      { name: 'title', type: PropertyType.string },
      { name: 'raw', type: PropertyType.json, nullable },
      { name: 'price', type: PropertyType.number, nullable },
      { name: 'ref', type: PropertyType.uuid, nullable },
      { name: 'note', columnName: 'note_text', type: PropertyType.string, nullable },
      { name: 'kind', type: PropertyType.enum, enum: ['a', 'b'], nullable },
      { name: 'meta', type: PropertyType.json, nullable },
      { name: 'extra', type: PropertyType.keyValue, properties: [], nullable },
      { name: 'score', type: PropertyType.number, nullable },
      { name: 'prio', type: PropertyType.integer, nullable },
      { name: 'huge', type: PropertyType.bigint, nullable },
      { name: 'bytes', type: PropertyType.binary, nullable },
      { name: 'isDone', type: PropertyType.boolean, nullable },
      { name: 'due', type: PropertyType.date, nullable },
      { name: 'tags', type: PropertyType.stringArray, nullable },
      { name: 'marks', type: PropertyType.numberArray, nullable },
      { name: 'secret', type: PropertyType.json, encrypted: true, nullable }
    ],
    computedProperties: [{ name: 'computed', type: PropertyType.string }],
    relations: [
      { name: 'labels', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'Label', mappedProperty: 'things' },
      { name: 'draft', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Draft', mappedProperty: 'things', nullable }
    ]
  });
  const label = declare({
    name: 'Label',
    tableName: 'labels',
    properties: [{ name: 'name', type: PropertyType.string }],
    relations: [{ name: 'things', kind: RelationKind.MANY_TO_MANY, mappedEntity: 'Thing', mappedProperty: 'labels' }]
  });
  const order = declare({
    name: 'Order',
    namespace: 'Shop',
    tableName: 'order',
    properties: [{ name: 'isPaid', type: PropertyType.boolean, nullable }],
    relations: [
      {
        name: 'thing',
        kind: RelationKind.MANY_TO_ONE,
        mappedNamespace: 'public',
        mappedEntity: 'Thing',
        mappedProperty: 'orders',
        nullable
      }
    ]
  } as unknown as EntityMetadataOptions);
  /** 只存本机：服务器上没有它的表，也不该要求有。 */
  const draft = declare({ name: 'Draft', tableName: 'drafts', sync: { type: SyncType.None, local } });
  const entities = [thing, label, order, draft];
  const tables = ['public.things', 'public.labels', '"Shop"."order"', 'public."Label_Thing"'];

  /** 设备最后看到的第一条记录里，表上没有的那些值。 */
  const values = {
    ref: third,
    note: '备注改',
    kind: 'a',
    meta: { a: [1, '二'] },
    extra: { size: 'L' },
    score: 1.5,
    prio: 5,
    huge: 9_007_199_254_740_991,
    bytes: '\\x0102',
    isDone: true,
    due,
    tags: ['x', 'y,z'],
    marks: [1, 2.5],
    secret: 'envelope',
    draftId: second
  };
  const empty = Object.fromEntries(Object.keys(values).map(name => [name, null]));

  let lines: string[];
  let before: Record<string, unknown>[];
  let written: number[];

  const writes = () =>
    Promise.all(['public.touched', 'public.rx_change', 'public.rx_change_history'].map(table => count(table)));

  beforeAll(async () => {
    await db.exec(`
      CREATE TABLE public.things (id uuid PRIMARY KEY, title varchar, raw text, price numeric(10, 2), ${systemColumns});
      INSERT INTO public.things (id, title, raw, price, "updatedAt") VALUES
        ('${first}', '一', '{"k": 1}', 12.50, '2026-01-01T00:00:00Z'),
        ('${second}', '二', NULL, NULL, '2026-01-02T00:00:00Z'),
        ('${third}', '三', '[1, 2]', 3, '2026-01-03T00:00:00Z');
      SELECT public.rx_enable_sync_for_table('things', 'public', 'Thing');
      CREATE TABLE public.touched (what text);
      CREATE FUNCTION public.touch() RETURNS trigger LANGUAGE plpgsql
        AS $$ BEGIN INSERT INTO public.touched VALUES (TG_OP); RETURN NEW; END $$;
      CREATE TRIGGER app_touch AFTER INSERT OR UPDATE OR DELETE ON public.things
        FOR EACH ROW EXECUTE FUNCTION public.touch();

      CREATE TABLE public.labels (id uuid PRIMARY KEY, name varchar, ${systemColumns});
      SELECT public.rx_enable_sync_for_table('labels', 'public', 'Label');
      CREATE TABLE public."Label_Thing" (
        id uuid NOT NULL UNIQUE, "labelsId" uuid, "thingsId" uuid, "createdAt" timestamptz(3) DEFAULT now(),
        "updatedAt" timestamptz(3) DEFAULT now(), PRIMARY KEY ("labelsId", "thingsId")
      );

      CREATE SCHEMA "Shop";
      CREATE TABLE "Shop"."order" (id uuid PRIMARY KEY, ${systemColumns});
      INSERT INTO "Shop"."order" (id) VALUES ('${first}'), ('${second}');`);
    await log(
      { entity: 'Thing', type: 'INSERT', patch: { ...values, title: '一', note: '备注', prio: 4 } },
      { entity: 'Thing', id: second, type: 'INSERT', patch: { title: '二', note: '没人再改' } },
      { entity: 'Thing', patch: { note: '备注改', prio: 5 } },
      { entity: 'Order', namespace: 'Shop', type: 'INSERT', patch: { isPaid: true, thingId: first } }
    );
    before = await content('public.things');
    written = await writes();
    lines = await complete(...entities);
  }, 60_000);

  it('缺的列都加上：列名是属性名，类型照平台的对应关系，都允许为空', async () => {
    const things = await shape('public.things');
    expect(things).toMatchObject({
      ref: 'uuid',
      note: 'character varying',
      kind: 'character varying',
      meta: 'jsonb',
      extra: 'jsonb',
      score: 'double precision',
      prio: 'integer',
      huge: 'bigint',
      bytes: 'bytea',
      isDone: 'boolean',
      due: 'timestamp with time zone',
      tags: 'text[]',
      marks: 'double precision[]',
      secret: 'text',
      draftId: 'uuid'
    });
    expect(things).not.toHaveProperty('note_text');
    expect(things).not.toHaveProperty('computed');
  });

  it('只在日志里有的值填回去，取最后一次的；日志里没提过的留空', async () => {
    const [one, two, three] = await content('public.things');
    expect(one).toMatchObject(values);
    expect(two).toMatchObject({ ...empty, note: '没人再改' });
    expect(three).toMatchObject(empty);
  });

  it('文本列里的 JSON 改成 jsonb，内容不变', async () => {
    expect((await shape('public.things'))['raw']).toBe('jsonb');
    expect((await content('public.things')).map(row => row['raw'])).toEqual([{ k: 1 }, null, [1, 2]]);
  });

  it('原来就有的列不动：更新时间、别的值、与声明不同的类型', async () => {
    const kept = ['id', 'title', 'price', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy'];
    const pick = (row: Record<string, unknown>) => kept.map(name => row[name]);
    expect((await content('public.things')).map(pick)).toEqual(before.map(pick));
    expect((await shape('public.things'))['price']).toBe('numeric(10,2)');
  });

  it('不触发业务表的触发器，不写日志，不写历史', async () => {
    expect(await writes()).toEqual(written);
  });

  it('名字要加引号的 schema、表和列一样补齐', async () => {
    expect(await content('"Shop"."order"')).toMatchObject([
      { id: first, isPaid: true, thingId: first },
      { id: second, isPaid: null, thingId: null }
    ]);
  });

  it('每做一件报一行：先是列，再是外键、登记；只存本机的实体不提', () => {
    const added = Object.keys(values).map(name => [name, name === 'note' ? 2 : 1] as const);
    const types: Record<string, string> = { note: 'varchar', kind: 'varchar', meta: 'jsonb', extra: 'jsonb' };
    expect(lines.filter(line => line.includes('things.'))).toHaveLength(added.length + 1);
    expect(lines[0]).toBe('NOTICE: rx: changed public.things.raw from text to jsonb');
    for (const [name, filled] of added.filter(([name]) => name in types)) {
      expect(lines).toContain(
        `NOTICE: rx: added public.things.${name} as ${types[name]}, ${filled} of 3 rows filled from the change log`
      );
    }
    expect(lines).toContain(
      'NOTICE: rx: added public.things."isDone" as boolean, 1 of 3 rows filled from the change log'
    );
    expect(lines.slice(-7)).toEqual([
      'NOTICE: rx: added "Shop"."order"."isPaid" as boolean, 1 of 2 rows filled from the change log',
      'NOTICE: rx: added "Shop"."order"."thingId" as uuid, 1 of 2 rows filled from the change log',
      'NOTICE: rx: added public."Label_Thing"."createdBy" as varchar, 0 of 0 rows filled from the change log',
      'NOTICE: rx: added public."Label_Thing"."updatedBy" as varchar, 0 of 0 rows filled from the change log',
      'NOTICE: rx: "Shop"."order"."thingId" now references public.things (id) ON DELETE SET NULL',
      'NOTICE: rx: registered "Shop"."order" as Order',
      'NOTICE: rx: registered public."Label_Thing" as Label_Thing'
    ]);
  });

  it('再跑一次什么都不变，一行也不报', async () => {
    const once = await everything(...tables);
    expect(await complete(...entities)).toEqual([]);
    expect(await everything(...tables)).toEqual(once);
  });

  it('补登记的表从此照常记日志，记在实体名下', async () => {
    await db.exec(`INSERT INTO "Shop"."order" (id, "isPaid") VALUES ('${third}', true)`);
    const logged = await rows(`
      SELECT namespace, entity, type, patch->'isPaid' AS paid FROM public.rx_change
      WHERE namespace = 'Shop' AND "entityId" = '${third}'`);
    expect(logged).toEqual([{ namespace: 'Shop', entity: 'Order', type: 'INSERT', paid: true }]);
  });
});

describe('表和列的写法', { timeout: 30_000 }, () => {
  it('名字里有引号、百分号、反斜杠、美元符号，一样补齐', async () => {
    const [schema, table, entity] = ['o"dd', "ta'b%s le", 'Od$tables$d'];
    const [plain, json] = ['a"b\'%I\\n', '$1 data'];
    const odd: EntityTableMetadata = {
      name: entity,
      namespace: schema,
      tableName: table,
      propertyMap: new Map<string, EntityTableProperty>([
        ['id', { name: 'id', type: 'uuid', primary: true }],
        [plain, { name: plain, type: 'string' }],
        [json, { name: json, type: 'json' }]
      ]),
      relationMap: new Map(),
      foreignKeyRelationMap: new Map()
    };
    await db.exec(`CREATE SCHEMA "o""dd";
      CREATE TABLE "o""dd"."ta'b%s le" (id uuid PRIMARY KEY, "$1 data" text DEFAULT '{"%s": "\\\\d"}');
      INSERT INTO "o""dd"."ta'b%s le" VALUES ('${first}', '{"k": 1}')`);
    await log({ namespace: schema, entity, patch: { [plain]: '100%' } });
    expect(await run([odd])).toEqual([
      `NOTICE: rx: added "o""dd"."ta'b%s le"."a""b'%I\\n" as varchar, 1 of 1 rows filled from the change log`,
      `NOTICE: rx: changed "o""dd"."ta'b%s le"."$1 data" from text to jsonb`,
      `NOTICE: rx: registered "o""dd"."ta'b%s le" as ${entity}`
    ]);
    await db.exec(`INSERT INTO "o""dd"."ta'b%s le" (id) VALUES ('${second}')`);
    expect(await content(`"o""dd"."ta'b%s le"`)).toEqual([
      { id: first, [plain]: '100%', [json]: { k: 1 } },
      { id: second, [plain]: null, [json]: { '%s': '\\d' } }
    ]);
    expect(await run([odd])).toEqual([]);
  });

  it('按范围拆成几块的表，每一块都补齐', async () => {
    await db.exec(`
      CREATE TABLE public.measured (id integer PRIMARY KEY, data text, ${systemColumns}) PARTITION BY RANGE (id);
      CREATE TABLE public.measured_low PARTITION OF public.measured FOR VALUES FROM (0) TO (10);
      CREATE TABLE public.measured_high PARTITION OF public.measured FOR VALUES FROM (10) TO (20);
      INSERT INTO public.measured (id, data) VALUES (1, '[1]'), (11, '[2]')`);
    await log(
      { entity: 'Measured', id: '1', patch: { note: 'a', level: 3 } },
      { entity: 'Measured', id: '11', patch: { note: 'b' } }
    );
    const measured = declare({
      name: 'Measured',
      tableName: 'measured',
      properties: [
        { name: 'id', type: PropertyType.integer, primary: true },
        { name: 'data', type: PropertyType.json },
        { name: 'note', type: PropertyType.string },
        { name: 'level', type: PropertyType.integer, nullable: true }
      ]
    });
    await complete(measured);
    expect(await content('public.measured')).toMatchObject([
      { id: 1, data: [1], note: 'a', level: 3 },
      { id: 11, data: [2], note: 'b', level: null }
    ]);
    expect(await complete(measured)).toEqual([]);
  });
});

describe('日志里的值怎么取', { timeout: 30_000 }, () => {
  /** 建一张缺 `note` 列、有一行（或几行）的表，写进日志，补齐，返回 note。 */
  async function notes(name: string, entries: Omit<Entry, 'entity'>[], held: string[] = [first]): Promise<unknown[]> {
    const table = name.toLowerCase();
    await db.exec(`CREATE TABLE public.${table} (id uuid PRIMARY KEY, title varchar, ${systemColumns})`);
    for (const id of held) await db.query(`INSERT INTO public.${table} (id, title) VALUES ($1, '原样')`, [id]);
    await log(...entries.map(entry => ({ entity: name, ...entry })));
    const properties = (['title', 'note'] as const).map(property => ({
      name: property,
      type: PropertyType.string as const,
      nullable: true
    }));
    await complete(declare({ name: name as Capitalize<string>, tableName: table, properties }));
    expect((await content(`public.${table}`)).map(row => row['title'])).toEqual(held.map(() => '原样'));
    return (await content(`public.${table}`)).map(row => row['note']);
  }

  it('最后一次改成了空，就是空', async () => {
    expect(await notes('Cleared', [{ type: 'INSERT', patch: { note: 'a' } }, { patch: { note: null } }])).toEqual([
      null
    ]);
  });

  it('表里已经有的列以表为准，日志里的不盖上去', async () => {
    expect(await notes('Kept', [{ patch: { title: '日志里的', note: 'a' } }])).toEqual(['a']);
  });

  it('删掉又重新建过的，只认重新建之后的', async () => {
    const entries: Omit<Entry, 'entity'>[] = [
      { type: 'INSERT', patch: { note: '以前的' } },
      { type: 'DELETE', patch: { note: '以前的' } },
      { type: 'INSERT', patch: { title: '原样' } }
    ];
    expect(await notes('Reborn', entries)).toEqual([null]);
    expect(await notes('RebornAgain', [...entries, { patch: { note: '后来的' } }])).toEqual(['后来的']);
  });

  it('最后一条是删除、行却还在：照样取删除之前的值，不让它丢', async () => {
    expect(
      await notes('Standing', [
        { type: 'INSERT', patch: { note: 'a' } },
        { type: 'DELETE', patch: null }
      ])
    ).toEqual(['a']);
  });

  it('只看 main 分支、只看同名的实体', async () => {
    const entries = [{ patch: { note: '别的分支' }, branch: 'draft' }];
    await log(
      { entity: 'Elsewhere', patch: { note: '别的实体' } },
      { entity: 'Scoped', namespace: 'x', patch: { note: 'x' } }
    );
    expect(await notes('Scoped', entries)).toEqual([null]);
  });

  it('编号写法不同的同一条记录认得出来；不像编号的不管', async () => {
    const upper = 'ABCDEF00-0000-4000-8000-000000000001';
    const entries = [
      { id: upper.toLowerCase(), patch: { note: '早' } },
      { id: upper, patch: { note: '晚' } },
      { id: 'not-a-uuid', patch: { note: '没有这一行' } }
    ];
    expect(await notes('Spelled', entries, [upper])).toEqual(['晚']);
  });

  it('分区表的日志不带内容，内容在历史里：照样填回去', async () => {
    await db.exec(`
      CREATE TABLE public.zoned (
        id uuid PRIMARY KEY, zone varchar NOT NULL, ${systemColumns}, rx_bucket text GENERATED ALWAYS AS (zone) STORED
      );
      SELECT public.rx_enable_sync_for_table('zoned', 'public', 'Zoned');
      SET rx.sync_enabled = 'false';
      INSERT INTO public.zoned (id, zone) VALUES ('${first}', 'north'), ('${second}', 'north');
      RESET rx.sync_enabled;
      WITH logged AS (
        INSERT INTO public.rx_change (namespace, entity, "entityId", type, bucket, "clientId")
        VALUES ('public', 'Zoned', '${first}', 'UPDATE', 'north', 'device-a') RETURNING *
      )
      INSERT INTO public.rx_change_history ("changeId", namespace, entity, "entityId", bucket, type, patch, source)
      SELECT id, namespace, entity, "entityId", bucket, type, '{"note": "x"}', 'push' FROM logged`);
    const zoned = declare({
      name: 'Zoned',
      tableName: 'zoned',
      properties: [
        { name: 'zone', type: PropertyType.string },
        { name: 'note', type: PropertyType.string, nullable: true }
      ]
    });
    expect(await complete(zoned)).toEqual([
      'NOTICE: rx: added public.zoned.note as varchar, 1 of 2 rows filled from the change log'
    ]);
    expect((await content('public.zoned')).map(row => row['note'])).toEqual(['x', null]);
    expect(await complete(zoned)).toEqual([]);
  });

  it('换过分区的：日志里是一条删除加一条新增，历史里是一次修改，之前写的值照样算；真删掉重建的不算', async () => {
    await db.exec(`
      CREATE TABLE public.crossed (
        id uuid PRIMARY KEY, zone varchar NOT NULL, data text, ${systemColumns}, rx_bucket text GENERATED ALWAYS AS (zone) STORED
      );
      SELECT public.rx_enable_sync_for_table('crossed', 'public', 'Crossed');
      SET rx.sync_enabled = 'false';
      INSERT INTO public.crossed (id, zone, data) VALUES ('${first}', 'north', '12'), ('${second}', 'north', '12');
      RESET rx.sync_enabled;
      WITH logged AS (
        INSERT INTO public.rx_change (namespace, entity, "entityId", type, bucket, "clientId")
        SELECT 'public', 'Crossed', id, 'INSERT', 'north', 'device-a' FROM unnest(ARRAY['${first}', '${second}']) AS id RETURNING *
      )
      INSERT INTO public.rx_change_history ("changeId", namespace, entity, "entityId", bucket, type, patch, source)
      SELECT id, namespace, entity, "entityId", bucket, type, '{"zone": "north", "note": "x", "data": "12"}', 'push' FROM logged;
      UPDATE public.crossed SET zone = 'south' WHERE id = '${first}';
      DELETE FROM public.crossed WHERE id = '${second}';
      INSERT INTO public.crossed (id, zone, data) VALUES ('${second}', 'south', '34')`);
    const logged = await rows<{ types: string[] }>(
      `SELECT array_agg(type ORDER BY id) AS types FROM public.rx_change WHERE entity = 'Crossed' GROUP BY "entityId"`
    );
    expect(logged.map(({ types }) => types)).toEqual([
      ['INSERT', 'DELETE', 'INSERT'],
      ['INSERT', 'DELETE', 'INSERT']
    ]);
    const crossed = declare({
      name: 'Crossed',
      tableName: 'crossed',
      properties: [
        { name: 'zone', type: PropertyType.string },
        { name: 'data', type: PropertyType.json, nullable: true },
        { name: 'note', type: PropertyType.string, nullable: true }
      ]
    });
    await complete(crossed);
    expect(await content('public.crossed')).toMatchObject([
      { zone: 'south', data: '12', note: 'x' },
      { zone: 'south', data: 34, note: null }
    ]);
  });

  it('清空过日志、编号从头数起：编号碰巧一样的历史说的是别的记录，不拿来填', async () => {
    await db.exec(`
      CREATE TABLE public.renumbered (
        id uuid PRIMARY KEY, zone varchar NOT NULL, ${systemColumns}, rx_bucket text GENERATED ALWAYS AS (zone) STORED
      );
      SELECT public.rx_enable_sync_for_table('renumbered', 'public', 'Renumbered');
      SET rx.sync_enabled = 'false';
      INSERT INTO public.renumbered (id, zone) VALUES ('${first}', 'north'), ('${second}', 'north');
      RESET rx.sync_enabled;
      WITH logged AS (
        INSERT INTO public.rx_change (namespace, entity, "entityId", type, bucket)
        VALUES ('public', 'Renumbered', '${second}', 'UPDATE', 'north') RETURNING *
      )
      INSERT INTO public.rx_change_history ("changeId", namespace, entity, "entityId", bucket, type, patch, source)
      SELECT id, namespace, entity, '${first}', bucket, 'INSERT', '{"note": "第一条的"}', 'push' FROM logged`);
    await complete(
      declare({
        name: 'Renumbered',
        tableName: 'renumbered',
        properties: [
          { name: 'zone', type: PropertyType.string },
          { name: 'note', type: PropertyType.string, nullable: true }
        ]
      })
    );
    expect((await content('public.renumbered')).map(row => row['note'])).toEqual([null, null]);
  });

  it('清空过日志、编号从头数起：同一条记录有两条历史编号相同，只认后写的那条', async () => {
    await db.exec(`
      CREATE TABLE public.rewritten (
        id uuid PRIMARY KEY, zone varchar NOT NULL, ${systemColumns}, rx_bucket text GENERATED ALWAYS AS (zone) STORED
      );
      SELECT public.rx_enable_sync_for_table('rewritten', 'public', 'Rewritten');
      SET rx.sync_enabled = 'false';
      INSERT INTO public.rewritten (id, zone) VALUES ('${first}', 'north'), ('${second}', 'north');
      RESET rx.sync_enabled;
      WITH logged AS (
        INSERT INTO public.rx_change (namespace, entity, "entityId", type, bucket) VALUES
          ('public', 'Rewritten', '${first}', 'UPDATE', 'north'), ('public', 'Rewritten', '${second}', 'UPDATE', 'north') RETURNING *
      )
      INSERT INTO public.rx_change_history ("changeId", namespace, entity, "entityId", bucket, type, patch, source)
      SELECT logged.id, namespace, entity, "entityId", bucket, 'UPDATE', written.patch::jsonb, 'push'
      FROM logged
      JOIN (VALUES
        (1, '${first}', '{"note": "清空之前的"}'), (2, '${first}', '{"zone": "north"}'),
        (3, '${second}', '{"note": "清空之前的"}'), (4, '${second}', '{"note": "后写的"}')
      ) AS written(place, id, patch) ON written.id = logged."entityId"
      ORDER BY written.place`);
    await complete(
      declare({
        name: 'Rewritten',
        tableName: 'rewritten',
        properties: [
          { name: 'zone', type: PropertyType.string },
          { name: 'note', type: PropertyType.string, nullable: true }
        ]
      })
    );
    expect((await content('public.rewritten')).map(row => row['note'])).toEqual([null, '后写的']);
  });

  it('重建过日志的库，那一次漏跑了补齐：值还在留底的旧日志里，照样填回去', async () => {
    await db.exec(`CREATE TABLE public.archived (id uuid PRIMARY KEY, ${systemColumns});
      INSERT INTO public.archived (id) VALUES ('${first}'), ('${second}')`);
    await log(
      { entity: 'Archived', patch: { note: '留底里的' } },
      { entity: 'Archived', id: second, patch: { note: '早' } }
    );
    await db.exec(`INSERT INTO public.rx_change_before_rebuild SELECT * FROM public.rx_change WHERE entity = 'Archived';
      DELETE FROM public.rx_change WHERE entity = 'Archived'`);
    await log({ entity: 'Archived', id: second, patch: { note: '后来的' } });
    await complete(
      declare({ name: 'Archived', tableName: 'archived', properties: [{ name: 'note', type: PropertyType.string }] })
    );
    expect((await content('public.archived')).map(row => row['note'])).toEqual(['留底里的', '后来的']);
  });

  it('主键不是 uuid 的表一样填', async () => {
    await db.exec(`CREATE TABLE public.numbered (id integer PRIMARY KEY, ${systemColumns});
      INSERT INTO public.numbered (id) VALUES (7), (42)`);
    await log({ entity: 'Numbered', id: '42', patch: { note: 'x' } });
    const numbered = declare({
      name: 'Numbered',
      tableName: 'numbered',
      properties: [
        { name: 'id', type: PropertyType.integer, primary: true },
        { name: 'note', type: PropertyType.string, nullable: true }
      ]
    });
    await complete(numbered);
    expect((await content('public.numbered')).map(row => row['note'])).toEqual([null, 'x']);
  });
});

describe('早先建的中间表没有 id', { timeout: 30_000 }, () => {
  /** 一对多对多实体，两端主键可以是 uuid 或字符串。 */
  function pair(left: Capitalize<string>, right: Capitalize<string>, leftKey: PropertyType.uuid | PropertyType.string) {
    const many = { kind: RelationKind.MANY_TO_MANY } as const;
    return [
      declare({
        name: left,
        tableName: left.toLowerCase(),
        properties: [{ name: 'id', type: leftKey, primary: true }],
        relations: [{ ...many, name: 'rights', mappedEntity: right, mappedProperty: 'lefts' }]
      }),
      declare({
        name: right,
        tableName: right.toLowerCase(),
        relations: [{ ...many, name: 'lefts', mappedEntity: left, mappedProperty: 'rights' }]
      })
    ];
  }

  const ends = (left: string, leftType: string, right: string) => `
    CREATE TABLE public.${left} (id ${leftType} PRIMARY KEY, ${systemColumns});
    CREATE TABLE public.${right} (id uuid PRIMARY KEY, ${systemColumns});`;

  it('照两端的编号推出来，与设备算的是同一个；以后按 id 写得进去', async () => {
    await db.exec(`${ends('course', 'varchar', 'student')}
      CREATE TABLE public."Course_Student" ("leftsId" varchar, "rightsId" uuid, PRIMARY KEY ("leftsId", "rightsId"));
      INSERT INTO public."Course_Student" VALUES ('50%|a', '${first}'), ('b', '${second}')`);
    const entities = pair('Course', 'Student', PropertyType.string);
    expect(await complete(...entities)).toEqual([
      'NOTICE: rx: added public."Course_Student".id as uuid, derived from both ends',
      'NOTICE: rx: added public."Course_Student"."createdAt" as timestamptz DEFAULT now(), 0 of 2 rows filled from the change log',
      'NOTICE: rx: added public."Course_Student"."updatedAt" as timestamptz DEFAULT now(), 0 of 2 rows filled from the change log',
      'NOTICE: rx: added public."Course_Student"."createdBy" as varchar, 0 of 2 rows filled from the change log',
      'NOTICE: rx: added public."Course_Student"."updatedBy" as varchar, 0 of 2 rows filled from the change log',
      'NOTICE: rx: registered public.course as Course',
      'NOTICE: rx: registered public.student as Student',
      'NOTICE: rx: registered public."Course_Student" as Course_Student'
    ]);
    const derived = (left: string, right: string) =>
      junctionEntityId({ namespace: 'public', name: 'Course_Student' }, [
        { foreignKey: 'leftsId', id: left, uuid: false },
        { foreignKey: 'rightsId', id: right as never, uuid: true }
      ]);
    const links = await rows<{ id: string }>(`SELECT id FROM public."Course_Student" ORDER BY "leftsId"`);
    expect(links.map(({ id }) => id)).toEqual([derived('50%|a', first), derived('b', second)]);

    await db.exec(`INSERT INTO public."Course_Student" (id, "leftsId", "rightsId")
      VALUES ('${links[1].id}', 'b', '${second}') ON CONFLICT (id) DO NOTHING;
      INSERT INTO public."Course_Student" ("leftsId", "rightsId") VALUES ('c', '${third}')`);
    expect(await count('public."Course_Student"')).toBe(3);
    expect(await complete(...entities)).toEqual([]);
  });

  it('两端的列也不在：推不出来，与别的问题一起列出来', async () => {
    await db.exec(`${ends('album', 'uuid', 'photo')} CREATE TABLE public."Album_Photo" (album uuid, photo uuid)`);
    const message = await refused(...pair('Album', 'Photo', PropertyType.uuid));
    expect(message).toContain('public."Album_Photo" (Album_Photo): no "id" column');
    expect(await shape('public."Album_Photo"')).toEqual({ album: 'uuid', photo: 'uuid' });
  });
});

describe('时间列', { timeout: 30_000 }, () => {
  it('缺的创建、更新时间：日志里有的填回去，没有的取加列的时刻，以后直接插入的行也有', async () => {
    await db.exec(`CREATE TABLE public.bare (id uuid PRIMARY KEY);
      INSERT INTO public.bare VALUES ('${first}'), ('${second}')`);
    await log({
      entity: 'Bare',
      type: 'INSERT',
      patch: { createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' }
    });
    const bare = declare({ name: 'Bare', tableName: 'bare' });
    await complete(bare);
    await db.exec(`INSERT INTO public.bare (id) VALUES ('${third}')`);
    const [one, two, three] = await content('public.bare');
    expect(one).toMatchObject({ createdAt: '2026-01-01T00:00:00+00:00', updatedAt: '2026-01-02T00:00:00+00:00' });
    expect([two, three].map(row => [typeof row['createdAt'], typeof row['updatedAt']])).toEqual([
      ['string', 'string'],
      ['string', 'string']
    ]);
    expect(await complete(bare)).toEqual([]);
  });

  it('已经登记过、这次才有更新时间的表，更新时照样自动改时间', async () => {
    await db.exec(`CREATE TABLE public.clockless (id uuid PRIMARY KEY, title varchar);
      SELECT public.rx_enable_sync_for_table('clockless', 'public', 'Clockless');
      INSERT INTO public.clockless VALUES ('${first}', 'a')`);
    await log({ entity: 'Clockless', patch: { updatedAt: '2026-01-02T00:00:00Z' } });
    await complete(
      declare({ name: 'Clockless', tableName: 'clockless', properties: [{ name: 'title', type: PropertyType.string }] })
    );
    expect((await content('public.clockless'))[0]['updatedAt']).toBe('2026-01-02T00:00:00+00:00');
    await db.exec(`UPDATE public.clockless SET title = 'b'`);
    expect((await content('public.clockless'))[0]['updatedAt']).not.toBe('2026-01-02T00:00:00+00:00');
  });
});

describe('声明的默认值', { timeout: 30_000 }, () => {
  const nullable = true;

  it('缺的列带着默认值加上：原来的行、以后没写这一列的行都有；日志里有值的照日志', async () => {
    await db.exec(`CREATE TABLE public.gadgets (id uuid PRIMARY KEY, ${systemColumns});
      SELECT public.rx_enable_sync_for_table('gadgets', 'public', 'Gadget');
      INSERT INTO public.gadgets (id) VALUES ('${first}'), ('${second}'), ('${third}')`);
    await log(
      { entity: 'Gadget', patch: { done: true, level: 9, size: null, motto: null, tags: ['x'] } },
      { entity: 'Gadget', id: second, patch: { done: null, size: 7 } }
    );
    const gadget = declare({
      name: 'Gadget',
      tableName: 'gadgets',
      properties: [
        { name: 'done', type: PropertyType.boolean, default: false },
        { name: 'level', type: PropertyType.integer, default: 3 },
        { name: 'size', type: PropertyType.number, default: 1.5, nullable },
        { name: 'motto', type: PropertyType.string, default: `it's {"k": '%s'} \\ 好`, nullable },
        { name: 'tags', type: PropertyType.stringArray, default: ['a', 'b,"c"'] },
        { name: 'meta', type: PropertyType.json, default: { k: [1, null, '二'] } }
      ]
    });
    const lines = await complete(gadget);
    expect(lines.slice(0, 3)).toEqual([
      `NOTICE: rx: added public.gadgets.done as boolean DEFAULT 'false'::boolean, 1 of 3 rows filled from the change log`,
      `NOTICE: rx: added public.gadgets.level as integer DEFAULT '3'::integer, 1 of 3 rows filled from the change log`,
      `NOTICE: rx: added public.gadgets.size as double precision DEFAULT '1.5'::double precision, 1 of 3 rows filled from the change log`
    ]);
    const declared = {
      done: false,
      level: 3,
      size: 1.5,
      motto: `it's {"k": '%s'} \\ 好`,
      tags: ['a', 'b,"c"'],
      meta: { k: [1, null, '二'] }
    };
    await db.exec(`INSERT INTO public.gadgets (id) VALUES ('00000000-0000-4000-8000-000000000004')`);
    // 设备最后写的是空：允许为空的照着空，必填的取默认值
    expect(await content('public.gadgets')).toMatchObject([
      { ...declared, done: true, level: 9, size: null, motto: null, tags: ['x'] },
      { ...declared, size: 7 },
      declared,
      declared
    ]);
    expect(await complete(gadget)).toEqual([]);
  });

  it('日志里只写过空、一个值都没有的列，允许为空的照样留空', async () => {
    await db.exec(`CREATE TABLE public.emptied (id uuid PRIMARY KEY, ${systemColumns});
      INSERT INTO public.emptied (id) VALUES ('${first}'), ('${second}')`);
    await log({ entity: 'Emptied', patch: { size: null } });
    await complete(
      declare({
        name: 'Emptied',
        tableName: 'emptied',
        properties: [{ name: 'size', type: PropertyType.integer, default: 5, nullable }]
      })
    );
    expect((await content('public.emptied')).map(row => row['size'])).toEqual([null, 5]);
  });
});

describe('外键列', { timeout: 30_000 }, () => {
  const lettered = 'abcdefab-0000-4000-8000-000000000001';
  const nullable = true;

  /** 一对父子实体；子实体用两个关系指着父实体，一个跟着删，一个改成空。 */
  function family(parent: Capitalize<string>, child: Capitalize<string>) {
    const one = { kind: RelationKind.MANY_TO_ONE, mappedEntity: parent, nullable } as const;
    return [
      declare({
        name: parent,
        tableName: parent.toLowerCase(),
        relations: [
          { name: 'owned', kind: RelationKind.ONE_TO_MANY, mappedEntity: child, mappedProperty: 'owner' },
          { name: 'linked', kind: RelationKind.ONE_TO_MANY, mappedEntity: child, mappedProperty: 'link' }
        ]
      }),
      declare({
        name: child,
        tableName: child.toLowerCase(),
        relations: [
          { ...one, name: 'owner', mappedProperty: 'owned', onDelete: OnDeleteAction.CASCADE },
          { ...one, name: 'link', mappedProperty: 'linked' }
        ]
      })
    ];
  }

  it('照声明的关系建外键：以后对方删掉，跟着删的跟着删，改成空的改成空', async () => {
    await db.exec(`
      CREATE TABLE public.shelf (id uuid PRIMARY KEY, ${systemColumns});
      CREATE TABLE public.volume (id uuid PRIMARY KEY, ${systemColumns});
      INSERT INTO public.shelf (id) VALUES ('${first}'), ('${second}');
      INSERT INTO public.volume (id) VALUES ('${first}'), ('${second}')`);
    await log(
      { entity: 'Volume', patch: { ownerId: first, linkId: second } },
      { entity: 'Volume', id: second, patch: { ownerId: second, linkId: first } }
    );
    const lines = await complete(...family('Shelf', 'Volume'));
    expect(lines.filter(line => line.includes('references'))).toEqual([
      'NOTICE: rx: public.volume."ownerId" now references public.shelf (id) ON DELETE CASCADE',
      'NOTICE: rx: public.volume."linkId" now references public.shelf (id) ON DELETE SET NULL'
    ]);
    await db.exec(`DELETE FROM public.shelf WHERE id = '${first}'`);
    expect(await content('public.volume')).toMatchObject([{ id: second, ownerId: second, linkId: null }]);
  });

  it('建不了的说一声，列照样加上', async () => {
    await db.exec(`
      CREATE TABLE public.rack (id text PRIMARY KEY, ${systemColumns});
      CREATE TABLE public.plate (id uuid PRIMARY KEY, ${systemColumns});
      INSERT INTO public.rack (id) VALUES ('${first}'); INSERT INTO public.plate (id) VALUES ('${first}')`);
    await log({ entity: 'Plate', patch: { ownerId: first } });
    const lines = await complete(...family('Rack', 'Plate'));
    expect(lines).toContainEqual(
      expect.stringMatching(/^NOTICE: rx: public\.plate\."ownerId" has no foreign key, .*cannot be implemented/)
    );
    expect(await content('public.plate')).toMatchObject([{ ownerId: first, linkId: null }]);
  });

  it('指着的那一行已经不在的不填：设备存不下指向空处的行；编号大小写不同的认得出来', async () => {
    const folder = declare({
      name: 'Folder',
      tableName: 'folders',
      relations: [{ name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'File', mappedProperty: 'folder' }]
    });
    const file = declare({
      name: 'File',
      tableName: 'files',
      relations: [
        { name: 'folder', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Folder', mappedProperty: 'files', nullable }
      ]
    });
    await db.exec(`
      CREATE TABLE public.folders (id uuid PRIMARY KEY, ${systemColumns});
      CREATE TABLE public.files (id uuid PRIMARY KEY, ${systemColumns});
      INSERT INTO public.folders (id) VALUES ('${lettered}');
      INSERT INTO public.files (id) VALUES ('${first}'), ('${second}'), ('${third}')`);
    await log(
      { entity: 'File', patch: { folderId: lettered.toUpperCase() } },
      { entity: 'File', id: second, patch: { folderId: lettered } },
      { entity: 'File', id: second, patch: { folderId: first } },
      { entity: 'File', id: third, patch: { folderId: '不是编号' } }
    );
    expect(await complete(folder, file)).toContain(
      'NOTICE: rx: added public.files."folderId" as uuid, 1 of 3 rows filled from the change log'
    );
    expect((await content('public.files')).map(row => row['folderId'])).toEqual([lettered, null, null]);
  });

  it('指着自己这张表的也一样', async () => {
    const page = declare({
      name: 'Page',
      tableName: 'pages',
      relations: [
        { name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Page', mappedProperty: 'children', nullable },
        { name: 'children', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Page', mappedProperty: 'parent' }
      ]
    });
    await db.exec(`CREATE TABLE public.pages (id uuid PRIMARY KEY, ${systemColumns});
      INSERT INTO public.pages (id) VALUES ('${first}'), ('${second}')`);
    await log(
      { entity: 'Page', patch: { parentId: third } },
      { entity: 'Page', id: second, patch: { parentId: first } }
    );
    await complete(page);
    expect((await content('public.pages')).map(row => row['parentId'])).toEqual([null, first]);
  });
});

describe('接着重建日志', { timeout: 30_000 }, () => {
  /** 留给后一步的一份名单；不在事务里、没跑过补齐的为空。 */
  async function left(name: string): Promise<unknown> {
    const [{ value }] = await rows<{ value: string | null }>(`SELECT current_setting('${name}', true) AS value`);
    return value ? (JSON.parse(value) as unknown) : null;
  }

  /** 在一个事务里跑补齐，几个应用的各跑一份，返回留下的几份名单。 */
  async function handover(
    ...apps: EntityType[][]
  ): Promise<Record<'required' | 'completed' | 'declared' | 'registered', unknown>> {
    await db.exec('BEGIN');
    try {
      for (const entities of apps) await complete(...entities);
      return {
        required: await left('rx.required_columns'),
        completed: await left('rx.completed_tables'),
        declared: await left('rx.declared_columns'),
        registered: await left('rx.registered_tables')
      };
    } finally {
      await db.exec('COMMIT');
    }
  }

  it('应用声明的列和规则交给后一步；必填、表里却允许为空的另列一份：空着的行由它填上，或者停下来', async () => {
    await db.exec(`CREATE TABLE public.lenient (
        id uuid PRIMARY KEY, title varchar, state varchar(8), done boolean, level smallint NOT NULL DEFAULT 1, tags text, note varchar,
        flag varchar GENERATED ALWAYS AS (title) STORED, stamp varchar, "createdAt" timestamptz(3), "updatedAt" timestamptz NOT NULL DEFAULT now()
      )`);
    const lenient = declare({
      name: 'Lenient',
      tableName: 'lenient',
      properties: [
        { name: 'title', type: PropertyType.string },
        { name: 'state', type: PropertyType.string, default: `it's` },
        { name: 'done', type: PropertyType.boolean, default: false },
        { name: 'level', type: PropertyType.integer, default: 3 },
        { name: 'tags', type: PropertyType.stringArray, default: ['a'] },
        { name: 'note', type: PropertyType.string, nullable: true, default: 'n' },
        { name: 'flag', type: PropertyType.string, default: 'f' },
        { name: 'stamp', type: PropertyType.string, default: 'CURRENT_TIMESTAMP' },
        { name: 'fresh', type: PropertyType.integer, default: 1 }
      ]
    });
    const title = 'public.lenient';
    const given = { title, defaulted: true, converted: false };
    const none = { title, value: null, defaulted: false, converted: false };
    const { required, declared } = await handover([lenient]);
    expect(required).toEqual([
      { ...given, name: 'createdAt', value: 'now()' },
      { ...none, name: 'title' },
      { ...given, name: 'state', value: `'it''s'::character varying(8)` },
      { ...given, name: 'done', value: `'false'::boolean` },
      { ...given, name: 'tags', value: `'["a"]'::jsonb`, converted: true },
      { ...none, name: 'flag' },
      { ...none, name: 'stamp' }
    ]);
    // 写入的时刻每台设备都不一样，不是默认值
    const now = { required: true, now: true };
    const filled = (value: unknown) => ({ required: true, default: value });
    const rules = {
      id: {},
      title: { required: true },
      state: filled(`it's`),
      done: filled(false),
      level: filled(3),
      tags: filled(['a']),
      note: { default: 'n' },
      flag: filled('f'),
      stamp: now,
      fresh: filled(1),
      createdAt: now,
      updatedAt: now,
      createdBy: {},
      updatedBy: {}
    };
    expect(declared).toEqual(
      Object.fromEntries(
        Object.entries(rules).map(([name, rule]) => [`${title}.${/[A-Z]/.test(name) ? `"${name}"` : name}`, rule])
      )
    );
    expect(await left('rx.required_columns')).toBeNull();
    expect(await left('rx.declared_columns')).toBeNull();
  });

  it('几个应用声明同一张表：有一边要求必填就算必填，默认值两边一样才算有，只有一边声明的照那一边', async () => {
    await db.exec(`CREATE TABLE public.shared (id uuid PRIMARY KEY, ${systemColumns})`);
    const shared = (...properties: NonNullable<EntityMetadataOptions['properties']>) =>
      declare({ name: 'Shared', tableName: 'shared', properties });
    const { declared } = await handover(
      [
        shared(
          { name: 'same', type: PropertyType.integer, default: 1 },
          { name: 'other', type: PropertyType.integer, default: 1 },
          { name: 'open', type: PropertyType.string, nullable: true },
          { name: 'mine', type: PropertyType.string, default: 'm' }
        )
      ],
      [
        shared(
          { name: 'same', type: PropertyType.integer, default: 1 },
          { name: 'other', type: PropertyType.integer, default: 2 },
          { name: 'open', type: PropertyType.string, default: 'o' },
          { name: 'yours', type: PropertyType.string, nullable: true }
        )
      ]
    );
    expect(declared).toMatchObject({
      'public.shared.same': { required: true, default: 1 },
      'public.shared.mine': { required: true, default: 'm' }
    });
    const {
      'public.shared.other': other,
      'public.shared.open': open,
      'public.shared.yours': yours
    } = declared as Record<string, unknown>;
    expect({ other, open, yours }).toEqual({ other: { required: true }, open: { required: true }, yours: {} });
  });

  it('必填、表里却允许为空又没有默认值的列，带上声明的默认值：以后没写这一列的行不会空着；已经有默认值的不动', async () => {
    await db.exec(`CREATE TABLE public.relaxed (
        id uuid PRIMARY KEY, done boolean, kind varchar DEFAULT NULL, level integer DEFAULT 7, tags text, note varchar, ${systemColumns}
      );
      INSERT INTO public.relaxed (id) VALUES ('${first}')`);
    const relaxed = declare({
      name: 'Relaxed',
      tableName: 'relaxed',
      properties: [
        { name: 'done', type: PropertyType.boolean, default: false },
        { name: 'kind', type: PropertyType.string, default: 'k' },
        { name: 'level', type: PropertyType.integer, default: 3 },
        { name: 'tags', type: PropertyType.stringArray, default: ['a'] },
        { name: 'note', type: PropertyType.string, default: 'n', nullable: true }
      ]
    });
    expect(await complete(relaxed)).toEqual([
      `NOTICE: rx: public.relaxed.done now has the default 'false'::boolean`,
      `NOTICE: rx: public.relaxed.kind now has the default 'k'::character varying`,
      'NOTICE: rx: changed public.relaxed.tags from text to jsonb',
      `NOTICE: rx: public.relaxed.tags now has the default '["a"]'::jsonb`,
      'NOTICE: rx: registered public.relaxed as Relaxed'
    ]);
    await db.exec(`INSERT INTO public.relaxed (id) VALUES ('${second}')`);
    expect(await content('public.relaxed')).toMatchObject([
      { done: null, kind: null, level: 7, tags: null, note: null },
      { done: false, kind: 'k', level: 7, tags: ['a'], note: null }
    ]);
    expect(await complete(relaxed)).toEqual([]);
  });

  it('日志跟不上的表，名字交给后一步：以前重建过日志的库要照着再重建一次；只多了带默认值的列、设备自己会填的不算', async () => {
    const registered = (table: string, name: string, columns = '') =>
      `CREATE TABLE public.${table} (id uuid PRIMARY KEY, ${columns}${systemColumns}); SELECT public.rx_enable_sync_for_table('${table}', 'public', '${name}');`;
    await db.exec(`
      CREATE TABLE public.fresh (id uuid PRIMARY KEY, ${systemColumns});
      CREATE TABLE public.vacant (id uuid PRIMARY KEY, ${systemColumns});
      CREATE TABLE public.gone (id uuid PRIMARY KEY, ${systemColumns});
      ${registered('grown', 'Grown')}
      ${registered('hollow', 'Hollow', 'kind varchar, ')}
      ${registered('steady', 'Steady')}
      CREATE TABLE public.dated (id uuid PRIMARY KEY); SELECT public.rx_enable_sync_for_table('dated', 'public', 'Dated');`);
    for (const table of ['fresh', 'grown', 'hollow', 'steady', 'dated'])
      await db.exec(`INSERT INTO public.${table} (id) VALUES ('${first}')`);
    await log({ entity: 'Grown', patch: { note: 'x' } }, { entity: 'Gone', type: 'DELETE', patch: null });
    const note = { name: 'note', type: PropertyType.string, nullable: true } as const;
    const kind = { name: 'kind', type: PropertyType.string, default: 'k' } as const;
    const entities = [
      declare({ name: 'Fresh', tableName: 'fresh' }),
      declare({ name: 'Vacant', tableName: 'vacant', properties: [note] }),
      declare({ name: 'Gone', tableName: 'gone' }),
      declare({ name: 'Grown', tableName: 'grown', properties: [note] }),
      declare({ name: 'Hollow', tableName: 'hollow', properties: [kind] }),
      declare({ name: 'Steady', tableName: 'steady', properties: [note, kind] }),
      declare({ name: 'Dated', tableName: 'dated' })
    ];
    // 登记了哪些另列一份，空表也算：限制了谁能读的，后一步要先问过人
    expect(await handover(entities)).toMatchObject({
      completed: ['public.fresh', 'public.gone', 'public.grown', 'public.hollow', 'public.dated'],
      registered: ['public.fresh', 'public.vacant', 'public.gone', 'public.dated']
    });
    // 空着的行由后一步填，这里没有跑它
    expect(await handover(entities)).toMatchObject({ completed: ['public.hollow'], registered: null });
  });

  it('这次加上的列告诉后一步，它不用再问日志里别的值要不要；出了这个事务就没有了', async () => {
    const added = async (): Promise<string | null> =>
      (await rows<{ added: string | null }>(`SELECT current_setting('rx.completed_columns', true) AS added`))[0].added;
    await db.exec(`CREATE TABLE public.handed (id uuid PRIMARY KEY, raw text, ${systemColumns})`);
    const properties = [
      { name: 'raw', type: PropertyType.json },
      { name: 'note', type: PropertyType.string },
      { name: 'isDone', type: PropertyType.boolean }
    ] as const;
    const handed = declare({ name: 'Handed', tableName: 'handed', properties: [...properties] });
    await db.exec('BEGIN');
    const seen: (string | null)[] = [];
    try {
      for (const entity of [handed, handed]) {
        await complete(entity);
        seen.push(await added());
      }
    } finally {
      await db.exec('COMMIT');
    }
    const names = ['public.handed.note', 'public.handed."isDone"'];
    expect(seen.map(value => JSON.parse(value ?? 'null') as unknown)).toEqual([names, names]);
    expect(await added()).toBeFalsy();
  });
});

describe('文本列里的 JSON', { timeout: 30_000 }, () => {
  const jsonEntity = (name: Capitalize<string>, table: string, type: PropertyType.json | PropertyType.stringArray) =>
    declare({ name, tableName: table, properties: [{ name: 'data', type, nullable: true }] });

  it('text、varchar 都改；列上原来的默认值一起改', async () => {
    await db.exec(`
      CREATE TABLE public.loose (id uuid PRIMARY KEY, data varchar(200) DEFAULT '{"k": 0}', ${systemColumns});
      INSERT INTO public.loose (id, data) VALUES ('${first}', ' {"a": [1, null]} '), ('${second}', 'null')`);
    const loose = jsonEntity('Loose', 'loose', PropertyType.json);
    expect(await complete(loose)).toEqual([
      'NOTICE: rx: changed public.loose.data from character varying(200) to jsonb',
      'NOTICE: rx: registered public.loose as Loose'
    ]);
    await db.exec(`INSERT INTO public.loose (id) VALUES ('${third}')`);
    expect((await content('public.loose')).map(row => row['data'])).toEqual([{ a: [1, null] }, null, { k: 0 }]);
    expect(await complete(loose)).toEqual([]);
  });

  it('声明成数组、表里存成文本的也一样：设备拿到的还是数组', async () => {
    await db.exec(`CREATE TABLE public.listed (id uuid PRIMARY KEY, data text, ${systemColumns});
      INSERT INTO public.listed (id, data) VALUES ('${first}', '["x", "y,z"]')`);
    await complete(jsonEntity('Listed', 'listed', PropertyType.stringArray));
    expect((await content('public.listed'))[0]['data']).toEqual(['x', 'y,z']);
  });

  it('应用存进去的本来就是一段字符串：照日志还原成字符串，不当成数字，也不算读不成', async () => {
    await db.exec(`CREATE TABLE public.worded (id uuid PRIMARY KEY, data text, ${systemColumns});
      INSERT INTO public.worded (id, data) VALUES ('${first}', '123'), ('${second}', '你好'), ('${third}', '456')`);
    await log(
      { entity: 'Worded', patch: { data: '123' } },
      { entity: 'Worded', id: second, patch: { data: '你好' } },
      { entity: 'Worded', id: third, patch: { data: 456 } }
    );
    await complete(jsonEntity('Worded', 'worded', PropertyType.json));
    expect((await content('public.worded')).map(row => row['data'])).toEqual(['123', '你好', 456]);
  });
});

describe('停下来：一次列全，什么都不改', { timeout: 30_000 }, () => {
  it('服务器上没有的表全部列出来，不代建，别的表也不动', async () => {
    await db.exec(`CREATE TABLE public.present (id uuid PRIMARY KEY)`);
    const before = await everything('public.present');
    const message = await refused(
      declare({ name: 'Present', tableName: 'present' }),
      declare({ name: 'Invoice', tableName: 'invoices' }),
      declare({ name: 'Refund', namespace: 'billing', tableName: 'refunds' })
    );
    expect(message).toContain('nothing was changed');
    expect(message).toContain('public.invoices (Invoice): no such table');
    expect(message).toContain('billing.refunds (Refund): no such table');
    expect(message).not.toContain('present');
    expect(await everything('public.present')).toEqual(before);
    expect(await rows(`SELECT 1 FROM pg_class WHERE relname IN ('invoices', 'refunds')`)).toEqual([]);
  });

  it('同一条命令里，另一个应用把同一张表声明成了别的实体：一张表只能登记成一个，说出各叫什么', async () => {
    await db.exec(`CREATE TABLE public.twice (id uuid PRIMARY KEY)`);
    const before = await everything('public.twice');
    await db.exec('BEGIN');
    try {
      await complete(declare({ name: 'Task', tableName: 'twice' }));
      expect(await refused(declare({ name: 'Todo', tableName: 'twice' }))).toContain(
        'public.twice: declared as Todo, another script of this command declares it as Task'
      );
    } finally {
      await db.exec('ROLLBACK');
    }
    expect(await everything('public.twice')).toEqual(before);
  });

  it('同一条命令里，几个应用把同一列声明成了不同类型：不停下来，说出各是什么类型', async () => {
    await db.exec(`CREATE TABLE public.mixed (id uuid PRIMARY KEY, ${systemColumns})`);
    const declared = (type: PropertyType.integer | PropertyType.string) =>
      declare({ name: 'Mixed', tableName: 'mixed', properties: [{ name: 'extra', type, nullable: true }] });
    await db.exec('BEGIN');
    try {
      await complete(declared(PropertyType.integer));
      const differs = (lines: string[]) => lines.filter(line => line.includes('another script'));
      expect(differs(await complete(declared(PropertyType.integer)))).toEqual([]);
      expect(differs(await complete(declared(PropertyType.string)))).toEqual([
        'NOTICE: rx: public.mixed.extra is declared as varchar here and as integer by another script of this command, check that every application can read the column'
      ]);
    } finally {
      await db.exec('ROLLBACK');
    }
  });

  it('继承别的表的，缺列、要改类型都请人自己动手：上级那张表改了，它跟着变，单独改不了', async () => {
    await db.exec(`
      CREATE TABLE public.papers (id uuid PRIMARY KEY, data text, ${systemColumns});
      CREATE TABLE public.memos (PRIMARY KEY (id)) INHERITS (public.papers)`);
    const entities = (['Paper', 'Memo'] as const).map(name =>
      declare({
        name,
        tableName: `${name.toLowerCase()}s`,
        properties: [
          { name: 'data', type: PropertyType.json, nullable: true },
          { name: 'level', type: PropertyType.integer, nullable: true }
        ]
      })
    );
    const before = await everything('public.papers', 'public.memos');
    expect(await refused(...entities)).toContain(
      'public.memos: inherits from public.papers, change these columns yourself first: data jsonb, level integer'
    );
    expect(await everything('public.papers', 'public.memos')).toEqual(before);
    await db.exec(`ALTER TABLE public.papers ADD COLUMN level integer, ALTER COLUMN data TYPE jsonb USING data::jsonb`);
    expect(await complete(...entities)).toEqual([
      'NOTICE: rx: registered public.papers as Paper',
      'NOTICE: rx: registered public.memos as Memo'
    ]);
  });

  it('同名的视图不算表', async () => {
    await db.exec(`CREATE VIEW public.pictured AS SELECT 1 AS id`);
    expect(await refused(declare({ name: 'Pictured', tableName: 'pictured' }))).toContain(
      'public.pictured (Pictured): no such table'
    );
  });

  it('有一行读不成 JSON：说出哪张表哪一列、几行、其中一行的编号；默认值读不成也算', async () => {
    await db.exec(`
      CREATE TABLE public.broken (id uuid PRIMARY KEY, data text, spare text DEFAULT 'oops', ${systemColumns});
      INSERT INTO public.broken (id, data, spare) VALUES
        ('${first}', '{"k": 1}', NULL), ('${second}', '{k: 1}', NULL), ('${third}', '', NULL)`);
    const before = await everything('public.broken');
    const properties = (['data', 'spare'] as const).map(name => ({ name, type: PropertyType.json as const }));
    const message = await refused(declare({ name: 'Broken', tableName: 'broken', properties }));
    expect(message).toContain(`public.broken.data: 2 of 3 rows are not JSON, for example id ${second}`);
    expect(message).toContain('public.broken.spare: the default is not JSON');
    expect(await everything('public.broken')).toEqual(before);
  });

  it('后台直接写进去的文本，日志里也只是一段文字，不算应用存的字符串', async () => {
    await db.exec(`CREATE TABLE public.typed (id uuid PRIMARY KEY, data text, ${systemColumns});
      SELECT public.rx_enable_sync_for_table('typed', 'public', 'Typed');
      INSERT INTO public.typed (id, data) VALUES ('${first}', 'not json')`);
    const typed = declare({
      name: 'Typed',
      tableName: 'typed',
      properties: [{ name: 'data', type: PropertyType.json }]
    });
    expect(await refused(typed)).toContain('public.typed.data: 1 of 1 rows are not JSON');
  });

  it('日志里的值放不进声明的类型：说出哪一列、为什么', async () => {
    await db.exec(`CREATE TABLE public.misfit (id uuid PRIMARY KEY, ${systemColumns});
      INSERT INTO public.misfit (id) VALUES ('${first}')`);
    await log({ entity: 'Misfit', patch: { prio: '很高', at: 3_000_000_000 } });
    const before = await everything('public.misfit');
    const properties = (['prio', 'at'] as const).map(name => ({ name, type: PropertyType.integer as const }));
    const message = await refused(declare({ name: 'Misfit', tableName: 'misfit', properties }));
    expect(message).toMatch(/public\.misfit\.prio: a logged value does not fit integer.*很高/);
    expect(message).toMatch(/public\.misfit\.at: a logged value does not fit integer.*3000000000/);
    expect(await everything('public.misfit')).toEqual(before);
  });

  it('加上的列必填、又没有默认值，有的行没有值可填：说出几行、其中一行的编号；一行都没有的表不拦', async () => {
    const string = PropertyType.string as const;
    const required = declare({
      name: 'Strict',
      tableName: 'strict',
      properties: [
        { name: 'code', type: string },
        { name: 'whole', type: string },
        { name: 'token', type: string, default: () => 'x' }
      ],
      relations: [
        { name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Strict', mappedProperty: 'children' },
        { name: 'children', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Strict', mappedProperty: 'parent' }
      ]
    });
    await db.exec(`CREATE TABLE public.strict (id uuid PRIMARY KEY, ${systemColumns});
      INSERT INTO public.strict (id) VALUES ('${first}'), ('${second}'), ('${third}')`);
    await log(
      { entity: 'Strict', patch: { code: 'a', whole: '1', parentId: first } },
      {
        entity: 'Strict',
        id: second,
        patch: { code: null, whole: '2', parentId: '00000000-0000-4000-8000-0000000000ff' }
      },
      { entity: 'Strict', id: third, patch: { whole: '3', parentId: first } }
    );
    const before = await everything('public.strict');
    const { message, hint } = await refusal(required);
    expect(hint).toBe(
      'for required columns, declare a default value and generate this script again, or add and fill the column yourself, or delete these rows; then run the whole upgrade again'
    );
    expect(message).toContain(
      `public.strict.code: required by the application, 2 of 3 rows have no value, for example id ${second}`
    );
    expect(message).toContain(
      `public.strict.token: required by the application, 3 of 3 rows have no value, for example id ${first}`
    );
    expect(message).toContain(
      `public.strict."parentId": required by the application, the value of 1 of 3 rows is missing or points to a row that is gone, for example id ${second}`
    );
    expect(message).not.toContain('whole');
    expect(await everything('public.strict')).toEqual(before);

    await db.exec('TRUNCATE public.strict');
    expect(await complete(required)).toHaveLength(6);
  });

  it('要改类型的列还被别的东西用着：一次列出每一样的名字；改了类型照样能用的不提', async () => {
    await db.exec(`
      CREATE TABLE public.used (id uuid PRIMARY KEY, data text NOT NULL DEFAULT '{}', extra text, plain text, ${systemColumns});
      CREATE TABLE public.logged (what text);
      INSERT INTO public.used (id, data) VALUES ('${first}', '{"k": 1}'), ('${second}', '{"k":1}');
      CREATE VIEW public.seen AS SELECT id, data FROM public.used;
      CREATE VIEW public."Seen Twice" AS SELECT id FROM public.seen;
      CREATE MATERIALIZED VIEW public.kept_copy AS SELECT extra FROM public.used;
      CREATE VIEW public.unrelated AS SELECT id, plain FROM public.used;
      ALTER TABLE public.used ENABLE ROW LEVEL SECURITY;
      CREATE POLICY used_read ON public.used FOR SELECT USING (data <> '');
      ALTER TABLE public.used ADD COLUMN size integer GENERATED ALWAYS AS (length(data)) STORED;
      CREATE FUNCTION public.used_changed() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
      CREATE TRIGGER used_touch BEFORE UPDATE OF data ON public.used FOR EACH ROW EXECUTE FUNCTION public.used_changed();
      ALTER TABLE public.used ADD CONSTRAINT used_short CHECK (length(data) < 100), ADD CONSTRAINT used_filled CHECK (data IS NOT NULL);
      CREATE UNIQUE INDEX used_once ON public.used (md5(data));
      CREATE UNIQUE INDEX used_alike ON public.used (data);
      CREATE INDEX used_plain ON public.used (extra)`);
    const before = await everything('public.used');
    const properties = (['data', 'extra'] as const).map(name => ({
      name,
      type: PropertyType.json as const,
      nullable: name === 'extra'
    }));
    const used = declare({ name: 'Used', tableName: 'used', properties });
    const { message, hint } = await refusal(used);
    expect(hint).toBe(
      'drop what uses the columns, create it again at the end of the same command; then run the whole upgrade again'
    );
    const drop = 'which becomes jsonb';
    const listed = message.split('\n  ').filter(line => line.startsWith('public.used'));
    expect(listed.sort()).toEqual(
      [
        `public.used: constraint used_short on table public.used does not work once data is jsonb, function length(jsonb) does not exist`,
        `public.used: generated column size uses data, ${drop}`,
        `public.used: index public.used_once does not work once data is jsonb, function md5(jsonb) does not exist`,
        `public.used: index public.used_alike does not work once data is jsonb, could not create unique index "used_alike"`,
        `public.used: materialized view public.kept_copy uses extra, ${drop}`,
        `public.used: policy used_read on table public.used uses data, ${drop}`,
        `public.used: trigger used_touch on table public.used uses data, ${drop}`,
        `public.used: view public."Seen Twice" uses data, ${drop}`,
        `public.used: view public.seen uses data, ${drop}`
      ].sort()
    );
    expect(await everything('public.used')).toEqual(before);

    await db.exec(`
      DROP VIEW public."Seen Twice", public.seen; DROP MATERIALIZED VIEW public.kept_copy; DROP POLICY used_read ON public.used;
      DROP TRIGGER used_touch ON public.used; DROP INDEX public.used_once, public.used_alike;
      ALTER TABLE public.used DROP CONSTRAINT used_short, DROP COLUMN size`);
    await complete(used);
    expect(await shape('public.used')).toMatchObject({ data: 'jsonb NOT NULL', extra: 'jsonb' });
    expect(await rows(`SELECT conname FROM pg_constraint WHERE conname = 'used_filled'`)).toHaveLength(1);
  });

  it('列的类型写成 JSON 之后，设备照声明的类型读不了：说出两边各是什么', async () => {
    await db.exec(`CREATE TABLE public.clashing (
        id uuid PRIMARY KEY, flag boolean, word boolean, price money, title integer, state boolean, whatever boolean, ${systemColumns}
      )`);
    const message = await refused(
      declare({
        name: 'Clashing',
        tableName: 'clashing',
        properties: [
          { name: 'flag', type: PropertyType.integer },
          { name: 'word', type: PropertyType.string },
          { name: 'price', type: PropertyType.number },
          { name: 'title', type: PropertyType.string },
          { name: 'state', type: PropertyType.boolean },
          { name: 'whatever', type: PropertyType.json }
        ]
      })
    );
    expect(message.split('\n  ').slice(1)).toEqual([
      'public.clashing.flag: declared as integer, devices cannot read it from a boolean column',
      'public.clashing.word: declared as varchar, devices cannot read it from a boolean column',
      'public.clashing.price: declared as double precision, devices cannot read it from a money column'
    ]);
  });

  it('表里没有 id 列：服务端按 id 定位行', async () => {
    await db.exec(`CREATE TABLE public.keyless (code varchar PRIMARY KEY)`);
    expect(await refused(declare({ name: 'Keyless', tableName: 'keyless' }))).toContain(
      'public.keyless (Keyless): no "id" column'
    );
  });
});

describe('登记', { timeout: 30_000 }, () => {
  const registered = async (name: Capitalize<string>, table: string, change: string) => {
    await db.exec(`CREATE TABLE public.${table} (id uuid PRIMARY KEY, ${systemColumns});
      SELECT public.rx_enable_sync_for_table('${table}', 'public', '${name}'); ${change}`);
    const entity = declare({ name, tableName: table });
    expect(await complete(entity)).toEqual([`NOTICE: rx: registered public.${table} as ${name}`]);
    expect(await complete(entity)).toEqual([]);
    await db.exec(`INSERT INTO public.${table} (id) VALUES ('${first}')`);
    const logged = await rows<{ entity: string }>(
      `SELECT entity FROM public.rx_change WHERE entity IN ('${name}', '${table}', 'Other${name}')`
    );
    expect(logged).toEqual([{ entity: name }]);
  };

  it('有分区的表这次才登记：旧日志一条不删，留给重建日志那一步；平时登记照旧删掉没写分区的', async () => {
    const parcel = (table: string) => `CREATE TABLE public.${table} (
      id uuid PRIMARY KEY, zone varchar NOT NULL, ${systemColumns}, rx_bucket text GENERATED ALWAYS AS (zone) STORED
    )`;
    const logged = async (entity: string) =>
      (await rows<{ type: string }>(`SELECT type FROM public.rx_change WHERE entity = '${entity}' ORDER BY id`)).map(
        ({ type }) => type
      );
    await db.exec(
      `${parcel('parcels')}; ${parcel('crates')}; INSERT INTO public.parcels (id, zone) VALUES ('${first}', 'n')`
    );
    for (const entity of ['Parcel', 'Crate']) {
      await log({ entity, type: 'INSERT', patch: { zone: 'n' } }, { entity, patch: { zone: 'n' } });
      await log({ entity, patch: { zone: 'm' }, branch: 'draft' });
    }
    const parcels = declare({
      name: 'Parcel',
      tableName: 'parcels',
      properties: [{ name: 'zone', type: PropertyType.string }]
    });
    expect(await complete(parcels)).toEqual(['NOTICE: rx: registered public.parcels as Parcel']);
    expect(await logged('Parcel')).toEqual(['INSERT', 'UPDATE', 'UPDATE']);
    await db.exec(`SELECT public.rx_enable_sync_for_table('crates', 'public', 'Crate')`);
    expect(await logged('Crate')).toEqual([]);
  });

  it('有触发器、登记表里没有它', () =>
    registered('Unlisted', 'unlisted', `DELETE FROM public.rx_sync_entity WHERE entity = 'Unlisted'`));

  it('登记表里有、触发器不在', () => registered('Silent', 'silent', `DROP TRIGGER rx_sync_trigger ON public.silent`));

  it('触发器被停用', () => registered('Paused', 'paused', `ALTER TABLE public.paused DISABLE TRIGGER rx_sync_trigger`));

  it('登记在别的名字下', () =>
    registered('Renamed', 'renamed', `SELECT public.rx_enable_sync_for_table('renamed', 'public', 'OtherRenamed')`));
});

describe('权限', { timeout: 30_000 }, () => {
  /** 一张有 `title` 的表，照给的语句授权；应用另外声明了 `note` 与 `isDone`。 */
  async function granted(name: Capitalize<string>, grants: string): Promise<EntityType> {
    const table = name.toLowerCase();
    await db.exec(`CREATE TABLE public.${table} (id uuid PRIMARY KEY, title varchar, ${systemColumns});
      SELECT public.rx_enable_sync_for_table('${table}', 'public', '${name}');
      REVOKE ALL ON public.${table} FROM anon, authenticated; ${grants}`);
    const properties = [
      { name: 'title', type: PropertyType.string },
      { name: 'note', type: PropertyType.string },
      { name: 'isDone', type: PropertyType.boolean }
    ] as const;
    return declare({ name, tableName: table, properties: [...properties] });
  }

  it.each([
    ['读', 'GRANT SELECT (id, title) ON public.readable TO authenticated', 'Readable'],
    [
      '改',
      'GRANT SELECT ON public.changeable TO authenticated; GRANT UPDATE (title) ON public.changeable TO authenticated',
      'Changeable'
    ],
    [
      '新建',
      'GRANT SELECT, UPDATE ON public.creatable TO authenticated; GRANT INSERT (id, title) ON public.creatable TO authenticated',
      'Creatable'
    ]
  ] as const)(
    '登录用户只能按列%s的表缺了列：新列给不给要人定，停下来列出列和类型；自己加好、授权之后照常往下走',
    async (_, grants, name) => {
      const entity = await granted(name, grants);
      const table = `public.${name.toLowerCase()}`;
      const before = await everything(table);
      expect(await refused(entity)).toContain(
        `${table}: authenticated has privileges on single columns only, add these columns and grant them first: note varchar, "isDone" boolean`
      );
      expect(await everything(table)).toEqual(before);
      await db.exec(`ALTER TABLE ${table} ADD COLUMN note varchar, ADD COLUMN "isDone" boolean;
      GRANT SELECT (note, "isDone") ON ${table} TO authenticated`);
      expect(await complete(entity)).toEqual([]);
    }
  );

  it('停下来时，报错后面的上下文里没有整份声明：表多了会把要看的几行顶出屏幕', async () => {
    const missing = declare({
      name: 'Missing',
      tableName: 'missing',
      properties: [{ name: 'note', type: PropertyType.string }]
    });
    const { message, where } = await refusal(missing);
    expect(message).toContain('public.missing (Missing): no such table');
    expect(where).toContain('rx_complete_tables');
    expect(where).not.toContain('note');
  });

  it('登录用户对整张表有权限，或者一点权限都没有：加列不用问，别的角色按列授权的不管', async () => {
    const whole = await granted(
      'Whole',
      'GRANT ALL ON public.whole TO authenticated; GRANT SELECT (id, title) ON public.whole TO anon'
    );
    const closed = await granted('Closed', 'GRANT SELECT (id) ON public.closed TO anon');
    expect(await complete(whole, closed)).toHaveLength(4);
    expect(Object.keys(await shape('public.closed'))).toContain('note');
  });

  it('用建表的账号就能跑，不要超级用户；行级安全挡住了几行就报错，不会漏看', async () => {
    const owned = declare({
      name: 'Owned',
      tableName: 'owned',
      properties: [
        { name: 'data', type: PropertyType.json },
        { name: 'note', type: PropertyType.string }
      ]
    });
    await log({ entity: 'Owned', patch: { note: 'x' } });
    await db.exec(`
      CREATE ROLE owner_only; GRANT ALL ON SCHEMA public TO owner_only;
      GRANT ALL ON public.rx_change, public.rx_change_history, public.rx_change_before_rebuild, public.rx_sync_entity TO owner_only;
      GRANT EXECUTE ON FUNCTION public.rx_kept_change_logs() TO owner_only;
      SET ROLE owner_only;
      CREATE TABLE public.owned (id uuid PRIMARY KEY, data text, ${systemColumns});
      INSERT INTO public.owned (id, data) VALUES ('${first}', '{"k": 1}');
      ALTER TABLE public.owned ENABLE ROW LEVEL SECURITY; ALTER TABLE public.owned FORCE ROW LEVEL SECURITY;`);
    expect(await refused(owned).finally(() => db.exec('RESET ROLE'))).toContain('row-level security');

    await db.exec(`ALTER ROLE owner_only BYPASSRLS; SET ROLE owner_only`);
    await complete(owned).finally(() => db.exec('RESET ROLE'));
    expect(await content('public.owned')).toMatchObject([{ data: { k: 1 }, note: 'x' }]);
  });
});
