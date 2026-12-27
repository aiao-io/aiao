import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AMY, BEN, createServer, id, lineOf, outcomes } from './supabase-change-log.testkit.mjs';
import {
  assertSynced,
  completion,
  everything,
  pullBucket,
  refusal,
  releasedPlatform,
  runBatch,
  upgradeScripts
} from './supabase-upgrade.testkit.mjs';

// 旧库升级时列不齐的几种（US-250）：部署方早先自己加上的列，值只在日志里有，要人决定留哪个；
// 应用声明了、库里一直没有的列和没登记的表，由照实体定义生成的补齐脚本一次补好。

const skipWithout = platform => !platform && 'git 里没有这个发布标签（浅克隆），旧库造不出来';
const released = await releasedPlatform('v0.0.31');
const earlier = await releasedPlatform('v0.0.30');

/** 编辑时间：某天八点过几分 */
const at = minute => new Date(Date.UTC(2026, 11, 1, 8, minute)).toISOString();

describe('推过之后才加的列', { skip: skipWithout(released) }, () => {
  const tables = `
    CREATE TABLE folders (id uuid PRIMARY KEY, name text);
    CREATE TABLE todos (
      id uuid PRIMARY KEY, title text, done boolean DEFAULT false, color text, size integer, kind text,
      "folderId" uuid REFERENCES folders ON DELETE SET NULL, "updatedAt" timestamptz(3)
    );
    CREATE TABLE cards (id uuid PRIMARY KEY, title text, area text, note text);
  `;
  const entities = { folders: 'Folder', todos: 'Todo', cards: 'Card' };
  const overrides = `
    CREATE OR REPLACE FUNCTION public.rx_caller_buckets() RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
      SELECT ARRAY['public', 'team:east', 'team:west']::text[]
    $$;
  `;
  /** 设备已经有了、数据库还没有的列；和部署方自己的触发器：四种状态各一个，跑一次记一笔 */
  const serverOnly = `
    ALTER TABLE public.todos DROP COLUMN color, DROP COLUMN size, DROP COLUMN kind, DROP COLUMN "folderId";
    ALTER TABLE public.cards DROP COLUMN area, DROP COLUMN note, ADD rx_bucket text GENERATED ALWAYS AS ('team:east') STORED;
    SELECT public.rx_enable_sync_for_table('cards', 'public', 'Card');
    ${overrides}
    CREATE FUNCTION public.never_done() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.done := false; RETURN NEW; END $$;
    CREATE TRIGGER never_done BEFORE INSERT OR UPDATE ON public.todos FOR EACH ROW EXECUTE FUNCTION public.never_done();
    CREATE TABLE public.fired (name text);
    CREATE FUNCTION public.count_fired() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO public.fired VALUES (TG_NAME); RETURN NULL; END
    $$;
    CREATE TRIGGER fired AFTER UPDATE ON public.todos FOR EACH ROW EXECUTE FUNCTION public.count_fired();
    CREATE TRIGGER fired_never AFTER UPDATE ON public.todos FOR EACH ROW EXECUTE FUNCTION public.count_fired();
    CREATE TRIGGER fired_replica AFTER UPDATE ON public.todos FOR EACH ROW EXECUTE FUNCTION public.count_fired();
    CREATE TRIGGER fired_always AFTER UPDATE ON public.todos FOR EACH ROW EXECUTE FUNCTION public.count_fired();
    ALTER TABLE public.todos DISABLE TRIGGER fired_never;
    ALTER TABLE public.todos ENABLE REPLICA TRIGGER fired_replica;
    ALTER TABLE public.todos ENABLE ALWAYS TRIGGER fired_always;
  `;
  /** 部署方后来照着设备补上：没有默认值的、有默认值的、填完又把默认值去掉的；加的列用在视图、策略与分区里 */
  const addedLater = `
    ALTER TABLE public.todos ADD color text, ADD size integer DEFAULT 1, ADD kind text DEFAULT 'plain',
      ADD "folderId" uuid REFERENCES public.folders ON DELETE SET NULL;
    ALTER TABLE public.todos ALTER kind DROP DEFAULT;
    CREATE VIEW public.red_todos AS SELECT id FROM public.todos WHERE color = 'red';
    ALTER TABLE public.cards ADD area text DEFAULT 'east', ADD note text;
    ALTER TABLE public.cards DROP COLUMN rx_bucket;
    ALTER TABLE public.cards ADD rx_bucket text GENERATED ALWAYS AS ('team:' || area) STORED;
    SELECT public.rx_enable_sync_for_table('cards', 'public', 'Card');
    ALTER TABLE public.cards ENABLE ROW LEVEL SECURITY;
    CREATE POLICY open_cards ON public.cards TO authenticated USING (area IS NOT NULL) WITH CHECK (true);
  `;

  /** @type {import('./supabase-change-log.testkit.mjs').Server} */
  let server;
  let amy;
  let ben;
  let scripts;
  /** 升级之前日志到哪一条 */
  let seen;

  before(async () => {
    server = await createServer({ tables, serverOnly, entities, platform: released });
    amy = await server.device(AMY);
    ben = await server.device(BEN);
    scripts = await upgradeScripts({ overrides });
    const color = (red, size, kind, folder) => ({ color: red, size, kind, folderId: folder });
    await amy.edit(['folders', 'INSERT', id(1), { name: '一' }], ['folders', 'INSERT', id(2), { name: '二' }]);
    await amy.push();
    // 新建和接着的修改在同一次推送里
    await amy.edit(
      ['todos', 'INSERT', id(1), { title: '甲', ...color('red', 5, 'big', id(1)) }, at(1)],
      ['todos', 'UPDATE', id(1), { title: '甲二' }, at(2)],
      ['todos', 'INSERT', id(2), { title: '乙', ...color('blue', null, null, id(2)) }, at(1)],
      ['cards', 'INSERT', id(1), { title: '一', area: 'west', note: '备注' }, at(1)],
      ['cards', 'INSERT', id(2), { title: '二', area: 'east' }, at(1)]
    );
    await amy.push();
    await ben.pull();

    await server.db.exec(addedLater);
    // 加上列之后推的，值都写进了库里；done 每次写都被服务端改回去
    await amy.edit(
      ['todos', 'UPDATE', id(2), { title: '乙二', color: null }, at(5)],
      ['todos', 'INSERT', id(3), { title: '丙', done: true, ...color('green', 7, 'big', null) }, at(6)],
      ['cards', 'UPDATE', id(2), { title: '二二' }, at(6)]
    );
    await amy.push();
    await amy.edit(['folders', 'DELETE', id(2)]);
    await amy.push();
    seen = await server.mark();
  });
  after(() => server?.close());

  /** 停下来时列的几行 */
  const lines = async settings =>
    (await refusal(server.db, scripts, settings)).split('\n').filter(line => line.startsWith('  '));
  /** 值只在日志里有的列，每列各一行；`fill` 是其中决定留下日志里的值的 */
  const found = ['cards.area', 'cards.note', 'todos."folderId"', 'todos.color', 'todos.kind', 'todos.size'].map(
    name => `public.${name}`
  );
  const later = name =>
    `  ${name}: the table is empty or at the default in 1 rows where devices last wrote something else, for example id ${id(1)}`;
  const left = ['public.cards.note', 'public.todos.kind'];
  const fill = found.filter(name => !left.includes(name)).join(', ');

  test('值只在日志里有的列一次列全再停下；外键指着的行已经不在的、每次写都被服务端改回默认值的不算', async () => {
    const before = await everything(server.db);
    const message = await refusal(server.db, scripts);
    assert.deepEqual(message.split('\n').slice(1), [
      ...found.map(later),
      [
        'run the whole upgrade again',
        `to keep the values devices wrote, after SET rx.change_log_fill = '${found.join(', ')}'`,
        "when every line is fine as the database has it, after SET rx.change_log_confirmed = 'on'"
      ].join('; ')
    ]);
    assert.deepEqual(await everything(server.db), before);
  });

  test('点名的填，没点名的照旧停下；名字没带双引号也认得，对不上的确认了也停', async () => {
    assert.deepEqual(await lines({ 'rx.change_log_fill': fill }), left.map(later));
    // 列名外面的双引号常被命令行去掉
    assert.match(fill, /"/);
    assert.deepEqual(await lines({ 'rx.change_log_fill': fill.replaceAll('"', '') }), left.map(later));
    const settings = { 'rx.change_log_fill': 'public.todos.colour', 'rx.change_log_confirmed': 'on' };
    const message = (await refusal(server.db, scripts, settings)).split('\n');
    assert.deepEqual(message.slice(1), [
      ...found.map(later),
      '  public.todos.colour: named in rx.change_log_fill, but there is nothing to fill',
      [
        'for names with nothing to fill, correct them or leave them out of rx.change_log_fill',
        'run the whole upgrade again',
        `to keep the values devices wrote, after SET rx.change_log_fill = '${found.join(', ')}'`,
        "when the other lines are fine as the database has them, after SET rx.change_log_confirmed = 'on'"
      ].join('; ')
    ]);
  });

  test('点名的列填上设备写的值，其余确认照数据库的；不触发业务表的触发器，更新时间不动', async () => {
    const before = await server.table('todos');
    const triggers = () =>
      server.rows(
        `SELECT tgrelid::regclass::text AS relation, tgname, tgenabled FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2`
      );
    const held = [await triggers(), await server.rows('SELECT * FROM public.fired')];
    await runBatch(server.db, scripts, { 'rx.change_log_fill': fill, 'rx.change_log_confirmed': 'on' });
    assert.deepEqual([await triggers(), await server.rows('SELECT * FROM public.fired')], held);
    assert.deepEqual(await server.table('todos'), {
      ...before,
      1: { ...before[1], color: 'red', size: 5, folderId: id(1) }
    });
    assert.equal(before[1].kind, 'plain');
    assert.deepEqual(
      (await server.rows('SELECT id FROM public.red_todos')).map(row => row.id),
      [id(1)]
    );
    const { 1: card } = await server.table('cards');
    assert.deepEqual([card.area, card.note, card.rx_bucket], ['west', null, 'team:west']);
  });

  test('原设备、别的设备、新设备拉完都跟数据库一样', async () => {
    const fresh = await server.device(BEN);
    for (const device of [amy, ben, fresh]) {
      await device.pull();
      await assertSynced(device, 'folders', 'todos');
    }
  });

  test('有分区的表：填了的行换了分区，原来的分区一条删除、新的分区一条新增；没填的那一列也说一声', async () => {
    const logs = (await server.logs(seen)).filter(log => log.entity === 'Card');
    assert.deepEqual(
      logs.map(log => `${lineOf(log)} ${log.bucket}`),
      ['DELETE Card 1 team:east', 'INSERT Card 1 team:west']
    );
    assert.deepEqual(
      logs.map(log => log.createdAt.toISOString()),
      [at(1), at(1)]
    );
    await pullBucket(amy, 'cards', 'team:east', seen);
    await pullBucket(amy, 'cards', 'team:west', seen);
    await assertSynced(amy, 'cards');
  });

  test('整条命令原样再跑一遍：什么都不变', async () => {
    const before = await everything(server.db);
    await runBatch(server.db, scripts, { 'rx.change_log_fill': fill, 'rx.change_log_confirmed': 'on' });
    assert.deepEqual(await everything(server.db), before);
  });
});

test(
  '有分区的表：加列时就在的行当场有了默认值、没有日志，升级时补给原来的设备',
  { skip: skipWithout(released) },
  async () => {
    const overrides = `
    CREATE OR REPLACE FUNCTION public.rx_caller_buckets() RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ SELECT ARRAY['public', 'team:east']::text[] $$;
  `;
    const server = await createServer({
      tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, level text);',
      // 数据库自己填的一列，日志里从来没有、设备也不认识，不为它补
      serverOnly: `
      ALTER TABLE public.cards DROP COLUMN level, ADD writer text, ADD rx_bucket text GENERATED ALWAYS AS ('team:east') STORED;
      CREATE FUNCTION public.set_writer() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.writer := 'amy'; RETURN NEW; END $$;
      CREATE TRIGGER set_writer BEFORE INSERT ON public.cards FOR EACH ROW EXECUTE FUNCTION public.set_writer();
      SELECT public.rx_enable_sync_for_table('cards', 'public', 'Card');
      ${overrides}
    `,
      entities: { cards: 'Card' },
      platform: released
    });
    try {
      const amy = await server.device(AMY);
      const ben = await server.device(BEN);
      await amy.edit(
        ['cards', 'INSERT', id(1), { title: '一' }, at(1)],
        ['cards', 'INSERT', id(2), { title: '二' }, at(1)]
      );
      await amy.push();
      await amy.edit(['cards', 'UPDATE', id(1), { title: '一二' }, at(2)]);
      await amy.push();
      await server.db.exec(`ALTER TABLE public.cards ADD level text DEFAULT 'normal'`);
      await amy.edit(
        ['cards', 'INSERT', id(3), { title: '三' }, at(3)],
        ['cards', 'INSERT', id(4), { title: '四', level: 'high' }, at(3)]
      );
      await amy.push();
      await pullBucket(ben, 'cards', 'team:east', 0);
      const seen = await server.mark();

      const scripts = await upgradeScripts({ overrides });
      await runBatch(server.db, scripts);
      assert.deepEqual(
        (await server.logs(seen)).map(log => [lineOf(log), log.createdAt.toISOString()]),
        [
          ['UPDATE Card 1', at(2)],
          ['UPDATE Card 2', at(1)]
        ]
      );
      for (const device of [amy, ben]) {
        await pullBucket(device, 'cards', 'team:east', seen);
        await assertSynced(device, 'cards');
      }
      const settled = await everything(server.db);
      await runBatch(server.db, scripts);
      assert.deepEqual(await everything(server.db), settled);
    } finally {
      await server.close();
    }
  }
);

const system = `
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(), "updatedAt" timestamptz(3) NOT NULL DEFAULT now(), "createdBy" varchar, "updatedBy" varchar`;

/** 应用要的样子：设备上照它建 */
const application = `
  CREATE TABLE folders (id uuid PRIMARY KEY, name varchar, ${system});
  CREATE TABLE todos (
    id uuid PRIMARY KEY, title varchar, meta jsonb, color varchar, size integer, "folderId" uuid REFERENCES folders ON DELETE SET NULL, ${system}
  );
  CREATE TABLE tags (id uuid PRIMARY KEY, label varchar, ${system});
`;
/** 数据库里的样子：少几列，JSON 存成文本，标签表忘了登记 */
const behind = `
  ALTER TABLE public.todos DROP COLUMN color, DROP COLUMN size, DROP COLUMN "folderId", ALTER meta TYPE text;
  DROP TRIGGER rx_sync_trigger ON public.tags;
  DELETE FROM public.rx_sync_entity WHERE entity = 'Tag';
`;

for (const [version, platform] of Object.entries({ '0.0.31': released, '0.0.30': earlier })) {
  test(
    `${version} 的库带着补齐脚本升级：一条命令跑完，值都在，推不上去的修改自己推上去`,
    { skip: skipWithout(platform) },
    async () => {
      const entities = { folders: 'Folder', todos: 'Todo', tags: 'Tag' };
      const server = await createServer({ tables: application, serverOnly: behind, entities, platform });
      try {
        const amy = await server.device(AMY);
        const ben = await server.device(BEN);
        const stamp = { createdAt: at(1), updatedAt: at(1) };
        await amy.edit(
          ['folders', 'INSERT', id(1), { name: '一', ...stamp }, at(1)],
          [
            'todos',
            'INSERT',
            id(1),
            { title: '甲', meta: { pages: 3 }, color: 'red', size: 5, folderId: id(1), ...stamp },
            at(1)
          ],
          ['todos', 'INSERT', id(2), { title: '乙', meta: ['a'], ...stamp }, at(1)],
          ['tags', 'INSERT', id(1), { label: '急', ...stamp }, at(1)]
        );
        await amy.push();
        await server.db.exec(`INSERT INTO public.tags (id, label) VALUES ('${id(2)}', '库里直接加的')`);
        await ben.pull();
        // 库里没有的列，修改推不上去
        await amy.edit(['todos', 'UPDATE', id(2), { color: 'blue', size: 7 }, at(9)]);
        await assert.rejects(amy.push());
        const stamps = async () =>
          Object.values(await server.table('todos')).map(row => [row.id, row.createdAt, row.updatedAt]);
        const held = await stamps();

        const scripts = await upgradeScripts({ completion });
        const messages = (await runBatch(server.db, scripts)).filter(line => line.includes(': rx: '));
        assert.deepEqual(messages, [
          'NOTICE: rx: changed public.todos.meta from text to jsonb',
          'NOTICE: rx: added public.todos.color as varchar, 1 of 2 rows filled from the change log',
          'NOTICE: rx: added public.todos.size as integer, 1 of 2 rows filled from the change log',
          'NOTICE: rx: added public.todos."folderId" as uuid, 1 of 2 rows filled from the change log',
          'NOTICE: rx: public.todos."folderId" now references public.folders (id) ON DELETE SET NULL',
          'NOTICE: rx: registered public.tags as Tag'
        ]);
        const { 1: first, 2: second } = await server.table('todos');
        assert.deepEqual([first.meta, first.color, first.size, first.folderId], [{ pages: 3 }, 'red', 5, id(1)]);
        assert.deepEqual([second.meta, second.color], [['a'], null]);
        assert.deepEqual(await stamps(), held);

        assert.deepEqual(outcomes(await amy.push()), { 2: 'applied' });
        const { 2: accepted } = await server.table('todos');
        assert.deepEqual([accepted.color, accepted.size], ['blue', 7]);
        const fresh = await server.device(BEN);
        for (const device of [ben, fresh]) {
          await device.pull();
          await assertSynced(device, 'folders', 'todos', 'tags');
        }

        const settled = await everything(server.db);
        const again = (await runBatch(server.db, scripts)).filter(line => line.includes(': rx: '));
        assert.deepEqual(again, ['NOTICE: rx: the change log has been rebuilt before, nothing to do']);
        assert.deepEqual(await everything(server.db), settled);
      } finally {
        await server.close();
      }
    }
  );
}
