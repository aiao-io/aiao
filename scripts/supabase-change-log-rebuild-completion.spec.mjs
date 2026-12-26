import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AMY, BEN, createServer, id, lineOf, outcomes, sourceChange } from './supabase-change-log.testkit.mjs';
import {
  assertSynced,
  completionOf,
  everything,
  pullBucket,
  refusal,
  releasedPlatform,
  runBatch,
  upgradeScripts
} from './supabase-upgrade.testkit.mjs';

// 旧库升级时，补齐脚本与重做日志接在一起（US-250）：应用要求必填的列空着的，填上声明的默认值，没有声明就停下来；
// 几个应用先后补齐、漏跑过补齐脚本的，重跑整条命令就补上；有分区的表，设备手里没有的行都补给它。

const released = await releasedPlatform('v0.0.31');
const skip = !released && 'git 里没有这个发布标签（浅克隆），旧库造不出来';

/** 编辑时间：某天八点过几分 */
const at = minute => new Date(Date.UTC(2026, 11, 1, 8, minute)).toISOString();

const overrides = `
  CREATE OR REPLACE FUNCTION public.rx_caller_buckets() RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ SELECT ARRAY['public', 'team:east', 'team:west']::text[] $$;
`;
/** 登记成有分区的表：这一行归哪个分区由数据库算 */
const bucketed = (table, entity, bucket = `'team:east'`) => `
  ALTER TABLE public.${table} ADD rx_bucket text GENERATED ALWAYS AS (${bucket}) STORED;
  SELECT public.rx_enable_sync_for_table('${table}', 'public', '${entity}');
`;
/** 停着同步触发器写几行：这些改动没有日志 */
const quietly = (server, table, sql) =>
  server.db.exec(
    `ALTER TABLE public.${table} DISABLE TRIGGER rx_sync_trigger; ${sql}; ALTER TABLE public.${table} ENABLE TRIGGER rx_sync_trigger;`
  );
const announced = messages => messages.filter(line => line.includes(': rx: '));

describe('应用要求必填的列，表里允许为空', { skip }, () => {
  /** 应用要的样子：设备上照它建 */
  const tables = `
    CREATE TABLE todos (
      id uuid PRIMARY KEY, title text NOT NULL, level integer NOT NULL DEFAULT 3, "createdAt" timestamptz(3) NOT NULL DEFAULT now()
    );
    CREATE TABLE cards (id uuid PRIMARY KEY, title text NOT NULL, level integer NOT NULL DEFAULT 3);
  `;
  const entities = { todos: 'Todo', cards: 'Card' };
  const level = ['level', 'integer', { required: true, default: 3 }];
  const title = ['title', 'text', { required: true }];
  const completion = completionOf({
    todos: { entity: 'Todo', columns: [title, level, ['createdAt', 'timestamptz', { required: true, now: true }]] },
    cards: { entity: 'Card', columns: [title, level] }
  });

  test('空着的行填上声明的默认值，日志里有创建时间的用日志里的；原设备、新设备都跟数据库一样，以后没写这一列的行也有值', async t => {
    const server = await createServer({
      tables,
      serverOnly: `
        ALTER TABLE public.todos DROP COLUMN level, DROP COLUMN "createdAt"; ALTER TABLE public.cards DROP COLUMN level;
        ${bucketed('cards', 'Card')} ${overrides}`,
      entities,
      platform: released
    });
    t.after(() => server.close());
    const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
    await amy.edit(
      ['todos', 'INSERT', id(1), { title: '一', level: 5, createdAt: at(1) }, at(1)],
      ['cards', 'INSERT', id(1), { title: '一', level: 5 }, at(1)]
    );
    await amy.push();
    await server.db.exec(
      `INSERT INTO public.todos (id, title) VALUES ('${id(2)}', '二'); INSERT INTO public.cards (id, title) VALUES ('${id(2)}', '二')`
    );
    for (const device of [amy, ben]) {
      await device.pull();
      await pullBucket(device, 'cards', 'team:east', 0);
    }
    // 部署方后来照着应用加上，忘了必填和默认值
    await server.db.exec(
      `ALTER TABLE public.todos ADD level integer, ADD "createdAt" timestamptz(3); ALTER TABLE public.cards ADD level integer`
    );
    const seen = await server.mark();

    const scripts = await upgradeScripts({ overrides, completion });
    const fill = { 'rx.change_log_fill': 'public.todos.level, public.cards.level' };
    assert.deepEqual(announced(await runBatch(server.db, scripts, fill)), [
      `NOTICE: rx: public.todos.level now has the default '3'::integer`,
      'NOTICE: rx: public.todos."createdAt" now has the default now()',
      `NOTICE: rx: public.cards.level now has the default '3'::integer`,
      'NOTICE: rx: filled "createdAt", level of public.todos from the change log, 1 rows',
      'NOTICE: rx: filled level of public.cards from the change log, 1 rows',
      'NOTICE: rx: filled "createdAt", level of public.todos with the declared default, 1 rows',
      'NOTICE: rx: filled level of public.cards with the declared default, 1 rows'
    ]);
    const { 1: first, 2: second } = await server.table('todos');
    assert.deepEqual([first.level, new Date(first.createdAt).toISOString(), second.level], [5, at(1), 3]);
    assert.ok(second.createdAt);

    await server.db.exec(
      `INSERT INTO public.todos (id, title) VALUES ('${id(3)}', '三'); INSERT INTO public.cards (id, title) VALUES ('${id(3)}', '三')`
    );
    const fresh = await server.device(BEN);
    for (const [device, since] of [
      [amy, seen],
      [ben, seen],
      [fresh, 0]
    ]) {
      await device.pull();
      await pullBucket(device, 'cards', 'team:east', since);
      await assertSynced(device, 'todos', 'cards');
    }
    const settled = await everything(server.db);
    const again = announced(await runBatch(server.db, scripts, fill));
    assert.deepEqual(again, ['NOTICE: rx: the change log has been rebuilt before, nothing to do']);
    assert.deepEqual(await everything(server.db), settled);
  });
});

describe('填不了的列', { skip }, () => {
  const tables = `
    CREATE TABLE todos (id uuid PRIMARY KEY, title text NOT NULL, code text UNIQUE, owner text NOT NULL);
    CREATE TABLE diaries (id uuid PRIMARY KEY, text text);
  `;
  const completion = completionOf({
    todos: {
      entity: 'Todo',
      columns: [
        ['title', 'text', { required: true }],
        ['code', 'text'],
        ['owner', 'text', { required: true }]
      ]
    },
    diaries: { entity: 'Diary', columns: [['text', 'text']] }
  });
  /** @type {import('./supabase-change-log.testkit.mjs').Server} */
  let server;
  let amy;
  let scripts;
  before(async () => {
    server = await createServer({
      tables,
      serverOnly: `ALTER TABLE public.todos ALTER owner DROP NOT NULL, DROP COLUMN code; ALTER TABLE public.diaries ENABLE ROW LEVEL SECURITY;`,
      entities: { todos: 'Todo', diaries: 'Diary' },
      platform: released
    });
    amy = await server.device(AMY);
    await amy.edit(['todos', 'INSERT', id(1), { title: '一', code: 'A', owner: 'amy' }]);
    await amy.push();
    await server.db.exec(`ALTER TABLE public.todos ADD code text UNIQUE`);
    await quietly(
      server,
      'todos',
      `INSERT INTO public.todos (id, title, code, owner) VALUES ('${id(2)}', '二', 'A', NULL), ('${id(3)}', '三', NULL, 'ben')`
    );
    scripts = await upgradeScripts({ completion });
  });
  after(() => server?.close());

  const limited =
    '  public.diaries: its read policies do not open every row to every signed-in user, the change log does';
  const empty = `  public.todos.owner: required by the application, 1 of 3 rows have no value, for example id ${id(2)}`;

  test('没有声明默认值的，和别的要人看的一次列全再停下；确认过也不放行，什么都没改', async () => {
    const held = await everything(server.db);
    for (const settings of [{}, { 'rx.change_log_confirmed': 'on' }]) {
      const [, ...lines] = (await refusal(server.db, scripts, settings)).split('\n');
      assert.deepEqual(lines, [
        `  public.todos.code: the table is empty or at the default in 1 rows where devices last wrote something else, for example id ${id(1)}`,
        limited,
        empty,
        [
          'for required columns, declare a default value and generate the script of entityTablesSql() again, or fill the column yourself, or delete these rows',
          'run the whole upgrade again',
          `to keep the values devices wrote, after SET rx.change_log_fill = 'public.todos.code'`,
          `when the other lines are fine as the database has them, after SET rx.change_log_confirmed = 'on'`
        ].join('; ')
      ]);
    }
    assert.deepEqual(await everything(server.db), held);
  });

  test('点名要填的值，表上的约束不让填：点出是哪一列、撞上哪个约束，确认过也不放行', async () => {
    const settings = { 'rx.change_log_fill': 'public.todos.code', 'rx.change_log_confirmed': 'on' };
    const [, ...lines] = (await refusal(server.db, scripts, settings)).split('\n');
    assert.deepEqual(lines.slice(0, -1), [
      '  public.todos.code: cannot be filled from the change log, duplicate key value violates unique constraint "todos_code_key", Key (code)=(A) already exists.',
      limited,
      empty
    ]);
    assert.match(
      lines.at(-1),
      /; for values that cannot be filled, correct the rows they collide with, or leave the column out of rx\.change_log_fill; /
    );
  });

  test('改好之后接着升，设备跟数据库一样', async () => {
    await quietly(server, 'todos', `UPDATE public.todos SET owner = 'ben', code = 'B' WHERE id = '${id(2)}'`);
    await runBatch(server.db, scripts, { 'rx.change_log_fill': 'public.todos.code', 'rx.change_log_confirmed': 'on' });
    assert.equal((await server.table('todos'))[1].code, 'A');
    for (const device of [amy, await server.device(BEN)]) {
      await device.pull();
      await assertSynced(device, 'todos');
    }
  });
});

test('有分区的表，不属于任何分区的行不发给设备：必填的列空着也不停下来', { skip }, async t => {
  const server = await createServer({
    tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text NOT NULL, draft boolean)',
    // 没写分区有两种存法：空值、空字符串
    serverOnly: `ALTER TABLE public.cards ALTER title DROP NOT NULL;
      ${bucketed('cards', 'Card', `CASE WHEN title IS NOT NULL THEN 'team:east' WHEN draft THEN '' END`)} ${overrides}`,
    entities: { cards: 'Card' },
    platform: released
  });
  t.after(() => server.close());
  await server.db.exec(`INSERT INTO public.cards (id, title) VALUES ('${id(1)}', '一')`);
  await quietly(server, 'cards', `INSERT INTO public.cards (id, draft) VALUES ('${id(2)}', true), ('${id(3)}', false)`);

  const columns = [
    ['title', 'text', { required: true }],
    ['draft', 'boolean']
  ];
  await runBatch(
    server.db,
    await upgradeScripts({ overrides, completion: completionOf({ cards: { entity: 'Card', columns } }) })
  );
  const device = await server.device(AMY);
  await pullBucket(device, 'cards', 'team:east', 0);
  assert.deepEqual(Object.keys(await device.table('cards')), ['1']);
});

test(
  '两个应用先后补齐：第二次跑整条命令，值从换下来的旧日志里取，设备跟数据库一样；第三次什么都不变',
  { skip },
  async t => {
    const tables = `
    CREATE TABLE todos (id uuid PRIMARY KEY, title text);
    CREATE TABLE notes (id uuid PRIMARY KEY, text text, tags jsonb, size integer);
    CREATE TABLE marks (id uuid PRIMARY KEY, label text);
    CREATE TABLE cards (id uuid PRIMARY KEY, title text);
  `;
    const server = await createServer({
      tables,
      // 第二个应用的表：一张缺列、数组存成文本，两张忘了登记
      serverOnly: `
      ALTER TABLE public.notes DROP COLUMN size, ALTER tags TYPE text;
      ALTER TABLE public.cards ADD rx_bucket text GENERATED ALWAYS AS ('team:east') STORED;
      DROP TRIGGER rx_sync_trigger ON public.marks; DROP TRIGGER rx_sync_trigger ON public.cards;
      DELETE FROM public.rx_sync_entity WHERE entity IN ('Mark', 'Card'); ${overrides}`,
      entities: { todos: 'Todo', notes: 'Note', marks: 'Mark', cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
    await amy.edit(
      ['todos', 'INSERT', id(1), { title: '一' }, at(1)],
      ['notes', 'INSERT', id(1), { text: '甲', tags: ['a'], size: 5 }, at(1)],
      ['marks', 'INSERT', id(1), { label: '急' }, at(1)],
      ['marks', 'INSERT', id(2), { label: '缓' }, at(1)],
      ['cards', 'INSERT', id(1), { title: '甲写的' }, at(1)]
    );
    await amy.push();
    await ben.pull();
    await server.db.exec(`INSERT INTO public.marks VALUES ('${id(3)}', '库里直接加的')`);
    await amy.edit(['marks', 'DELETE', id(2)], ['cards', 'UPDATE', id(1), { title: '甲改的' }, at(2)]);
    await amy.push({ lost: true });
    await server.db.exec(`UPDATE public.cards SET title = '乙后改的'`);

    const mine = completionOf({ todos: { entity: 'Todo', columns: [['title', 'text']] } });
    const others = completionOf({
      notes: {
        entity: 'Note',
        columns: [
          ['text', 'text'],
          ['tags', 'text[]'],
          ['size', 'integer']
        ]
      },
      marks: { entity: 'Mark', columns: [['label', 'text']] },
      cards: { entity: 'Card', columns: [['title', 'text']] }
    });
    await runBatch(server.db, await upgradeScripts({ overrides, completion: mine }));
    const logged = Number((await server.rows('SELECT count(*) FROM public.rx_change_before_rebuild'))[0].count);

    const scripts = await upgradeScripts({ overrides, completion: mine + others });
    assert.deepEqual(announced(await runBatch(server.db, scripts)), [
      'NOTICE: rx: changed public.notes.tags from text to jsonb',
      'NOTICE: rx: added public.notes.size as integer, 1 of 1 rows filled from the change log',
      'NOTICE: rx: registered public.marks as Mark',
      'NOTICE: rx: registered public.cards as Card'
    ]);
    assert.deepEqual((await server.table('notes'))[1], { id: id(1), text: '甲', tags: ['a'], size: 5 });
    // 旧日志一条不丢，也不重复：第一次换下来的加上第一次写的
    const kept = await server.rows('SELECT count(*), count(DISTINCT id) AS once FROM public.rx_change_before_rebuild');
    assert.deepEqual([Number(kept[0].count), Number(kept[0].once)], [logged + 2, logged + 2]);

    // 没等到答复的那次原样重推：认得出来，不盖别人后来的修改
    assert.deepEqual(outcomes(await amy.push()), { 1: 'applied', 2: 'applied' });
    assert.equal((await server.table('cards'))[1].title, '乙后改的');
    const fresh = await server.device(BEN);
    for (const device of [amy, ben, fresh]) {
      await device.pull();
      await pullBucket(device, 'cards', 'team:east', 0);
      await assertSynced(device, 'todos', 'notes', 'marks', 'cards');
    }
    const settled = await everything(server.db);
    const again = announced(await runBatch(server.db, scripts));
    assert.deepEqual(again, ['NOTICE: rx: the change log has been rebuilt before, nothing to do']);
    assert.deepEqual(await everything(server.db), settled);
  }
);

test('补齐了却没有接着重做：有警告；补跑整条命令之后设备跟数据库一样', { skip }, async t => {
  const server = await createServer({
    tables: 'CREATE TABLE marks (id uuid PRIMARY KEY, label text);',
    serverOnly: `DROP TRIGGER rx_sync_trigger ON public.marks; DELETE FROM public.rx_sync_entity; INSERT INTO public.marks VALUES ('${id(1)}', '急')`,
    entities: { marks: 'Mark' }
  });
  t.after(() => server.close());
  const completion = completionOf({ marks: { entity: 'Mark', columns: [['label', 'text']] } });
  const warned = messages => messages.filter(line => line.startsWith('WARNING'));
  assert.deepEqual(warned(await runBatch(server.db, await upgradeScripts({ completion, rebuild: false }))), [
    'WARNING: rx: the change log written before this upgrade has not been rebuilt yet'
  ]);
  // 补齐那一步已经提交，名单也没有了：再写一行没登记过的，整条重跑照样认得出
  await server.db.exec(`DROP TRIGGER rx_sync_trigger ON public.marks`);
  assert.deepEqual(warned(await runBatch(server.db, await upgradeScripts({ completion }))), []);
  const device = await server.device(AMY);
  await device.pull();
  await assertSynced(device, 'marks');
});

describe('升级之后没走升级脚本、自己动手补的，整条命令再跑一遍就补齐', { skip }, () => {
  const settle = async (server, scripts) => {
    const settled = await everything(server.db);
    const again = announced(await runBatch(server.db, scripts));
    assert.equal(again.at(-1), 'NOTICE: rx: the change log has been rebuilt before, nothing to do');
    assert.deepEqual(await everything(server.db), settled);
  };

  test('自己登记的表，登记之前就有的行没有日志；停着触发器加的、删的也没有：再重做一次，新设备、原设备都跟数据库一样', async t => {
    const server = await createServer({
      tables: `
        CREATE TABLE teams (id uuid PRIMARY KEY, name text);
        CREATE TABLE people (id uuid PRIMARY KEY, nick text, "teamId" uuid NOT NULL REFERENCES teams (id));
        CREATE TABLE marks (id uuid PRIMARY KEY, label text);
      `,
      serverOnly: `DROP TRIGGER rx_sync_trigger ON public.teams; DELETE FROM public.rx_sync_entity WHERE entity = 'Team'`,
      entities: { teams: 'Team', people: 'Person', marks: 'Mark' },
      platform: released
    });
    t.after(() => server.close());
    const ben = await server.device(BEN);
    await server.db.exec(`INSERT INTO public.marks VALUES ('${id(1)}', '急'), ('${id(2)}', '缓')`);
    const scripts = await upgradeScripts();
    await runBatch(server.db, scripts);
    await ben.pull();
    await settle(server, scripts);

    await server.db.exec(`
      INSERT INTO public.teams VALUES ('${id(1)}', '东');
      INSERT INTO public.people VALUES ('${id(1)}', '甲', '${id(1)}');
      SELECT public.rx_enable_sync_for_table('teams', 'public', 'Team');
    `);
    await quietly(
      server,
      'marks',
      `DELETE FROM public.marks WHERE id = '${id(1)}'; INSERT INTO public.marks VALUES ('${id(3)}', '悄悄加的')`
    );

    assert.equal(
      announced(await runBatch(server.db, scripts))[0],
      'NOTICE: rx: the change log no longer matches public.marks, public.teams, it is rebuilt once more'
    );
    for (const device of [ben, await server.device(AMY)]) {
      await device.pull();
      await assertSynced(device, 'teams', 'people', 'marks');
    }
    await settle(server, scripts);
  });

  test('自己登记的表，登记之前就有的行后来改过，日志里只有修改；设备以前用过、行已经删光：再重做一次，都跟数据库一样', async t => {
    const server = await createServer({
      tables: `
        CREATE TABLE marks (id uuid PRIMARY KEY, label text);
        CREATE TABLE notes (id uuid PRIMARY KEY, text text);
      `,
      serverOnly: `
        DROP TRIGGER rx_sync_trigger ON public.marks; DROP TRIGGER rx_sync_trigger ON public.notes;
        DELETE FROM public.rx_sync_entity`,
      entities: { marks: 'Mark', notes: 'Note' },
      platform: released
    });
    t.after(() => server.close());
    const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
    await server.db.exec(`INSERT INTO public.marks VALUES ('${id(1)}', '急')`);
    await amy.edit(['notes', 'INSERT', id(1), { text: '一' }, at(1)]);
    await amy.push();
    await ben.pull();
    const scripts = await upgradeScripts();
    await runBatch(server.db, scripts, { 'rx.change_log_confirmed': 'on' });
    await server.db.exec(`
      DELETE FROM public.notes;
      SELECT public.rx_enable_sync_for_table('marks', 'public', 'Mark'), public.rx_enable_sync_for_table('notes', 'public', 'Note');
      UPDATE public.marks SET label = '缓';
    `);

    assert.equal(
      announced(await runBatch(server.db, scripts))[0],
      'NOTICE: rx: the change log no longer matches public.marks, public.notes, it is rebuilt once more'
    );
    for (const device of [amy, ben, await server.device(AMY)]) {
      await device.pull();
      await assertSynced(device, 'marks', 'notes');
    }
    await settle(server, scripts);
  });

  for (const kept of [true, false]) {
    const outcome = kept ? '点名就填上' : '确认按数据库的，设备也换成数据库里的样子';
    test(`自己加的列是空的，设备以前写过值：再跑一遍列出来，${outcome}`, async t => {
      const tables = ['notes', 'cards'];
      const server = await createServer({
        tables: tables.map(table => `CREATE TABLE ${table} (id uuid PRIMARY KEY, text text, size integer);`).join(''),
        serverOnly: `
          ALTER TABLE public.notes DROP COLUMN size; ALTER TABLE public.cards DROP COLUMN size;
          ${bucketed('cards', 'Card')} ${overrides}`,
        entities: { notes: 'Note', cards: 'Card' },
        platform: released
      });
      t.after(() => server.close());
      const amy = await server.device(AMY);
      const insert = (table, n) => [table, 'INSERT', id(n), { text: `第${n}条`, size: n }, at(n)];
      await amy.edit(...tables.flatMap(table => [1, 2, 3].map(n => insert(table, n))));
      await amy.push();
      const scripts = await upgradeScripts({ overrides });
      await runBatch(server.db, scripts, { 'rx.change_log_confirmed': 'on' });
      await server.db.exec(
        'ALTER TABLE public.notes ADD size integer; ALTER TABLE public.cards ADD size integer DEFAULT 0'
      );
      // 加列之后写过的，以写的为准
      await amy.edit(...tables.map(table => [table, 'UPDATE', id(2), { size: 7 }, at(5)]));
      await amy.push();
      for (const table of tables) await server.db.exec(`UPDATE public.${table} SET size = 8 WHERE id = '${id(3)}'`);
      const seen = await server.mark();

      const stopped = await refusal(server.db, scripts);
      for (const table of tables) {
        assert.match(stopped, new RegExp(`public\\.${table}\\.size: .* in 1 rows .* for example id ${id(1)}`));
      }
      assert.match(stopped, /SET rx\.change_log_fill = 'public\.cards\.size, public\.notes\.size'/);
      const fill = { 'rx.change_log_fill': 'public.cards.size, public.notes.size' };
      await runBatch(server.db, scripts, kept ? fill : { 'rx.change_log_confirmed': 'on' });
      const sizes = async table => Object.values(await server.table(table)).map(({ size }) => size);
      assert.deepEqual(
        [await sizes('notes'), await sizes('cards')],
        kept ?
          [
            [1, 7, 8],
            [1, 7, 8]
          ]
        : [
            [null, 7, 8],
            [0, 7, 8]
          ]
      );
      for (const [device, since] of [
        [amy, seen],
        [await server.device(BEN), 0]
      ]) {
        await device.pull();
        await pullBucket(device, 'cards', 'team:east', since);
        await assertSynced(device, 'notes', 'cards');
      }
      await settle(server, scripts);
      // 以后为别的事再重做，答过的不再问
      await quietly(server, 'notes', `INSERT INTO public.notes VALUES ('${id(4)}', '悄悄加的')`);
      await runBatch(server.db, scripts);
      await settle(server, scripts);
    });
  }
});

describe('有分区的表，设备手里跟数据库不一样的都补给它', { skip }, () => {
  const tables = `CREATE TABLE cards (id uuid PRIMARY KEY, title text, state text, size integer);`;

  test('没有日志的改动各补一条，一样的一条不多：停着触发器填的、改列类型重写的；停着触发器插进来、登记前就在的行，后来改过也补整行', async t => {
    const server = await createServer({
      tables,
      serverOnly: `
        INSERT INTO public.cards (id, title) VALUES ('${id(7)}', '登记前就在的');
        ALTER TABLE public.cards DROP COLUMN state, DROP COLUMN size; ${bucketed('cards', 'Card')} ${overrides}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
    await amy.edit(...[1, 2, 3].map(n => ['cards', 'INSERT', id(n), { title: `第${n}张` }, at(n)]));
    await amy.push();
    await pullBucket(ben, 'cards', 'team:east', 0);
    // 加列之后停着触发器填：有一张没填到
    await server.db.exec(`ALTER TABLE public.cards ADD state text, ADD size text`);
    await quietly(server, 'cards', `UPDATE public.cards SET state = md5(id::text), size = 4 WHERE id <> '${id(3)}'`);
    await server.db.exec(`ALTER TABLE public.cards ALTER size TYPE integer USING size::integer`);
    await quietly(
      server,
      'cards',
      `INSERT INTO public.cards (id, title) VALUES ('${id(4)}', '悄悄加的'), ('${id(5)}', '悄悄加的')`
    );
    await server.db.exec(`UPDATE public.cards SET title = '后来改过' WHERE id IN ('${id(5)}', '${id(7)}')`);
    await pullBucket(ben, 'cards', 'team:east', 0);
    const seen = await server.mark();

    const scripts = await upgradeScripts({ overrides });
    await runBatch(server.db, scripts);
    assert.deepEqual((await server.logs(seen)).map(lineOf), [
      'UPDATE Card 1',
      'UPDATE Card 2',
      'INSERT Card 4',
      'INSERT Card 5',
      'INSERT Card 7'
    ]);
    for (const [device, since] of [
      [amy, seen],
      [ben, seen],
      [await server.device(BEN), 0]
    ]) {
      await pullBucket(device, 'cards', 'team:east', since);
      await assertSynced(device, 'cards');
    }
  });

  test('创建时间空着的填上之后，补给手里已经有这一行的设备；本来就有值的不补，应用没声明的列也不补', async t => {
    const server = await createServer({
      tables: `CREATE TABLE cards (id uuid PRIMARY KEY, title text, "createdAt" timestamptz(3));`,
      // 更新时间只有数据库才有，由登记时装上的触发器写
      serverOnly: `
        ALTER TABLE public.cards DROP COLUMN "createdAt", ADD "updatedAt" timestamptz(3);
        ${bucketed('cards', 'Card')} ${overrides}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
    // 表里还没有这一列：第 1 张的值只留在日志里，第 2 张从来没提过
    await amy.edit(['cards', 'INSERT', id(1), { title: '一', createdAt: at(1) }, at(1)]);
    await amy.push();
    await server.db.exec(`
      INSERT INTO public.cards (id, title) VALUES ('${id(2)}', '二');
      ALTER TABLE public.cards ADD "createdAt" timestamptz(3);
      INSERT INTO public.cards (id, title, "createdAt") VALUES ('${id(3)}', '写着空的', NULL), ('${id(4)}', '有值的', '${at(1)}')`);
    await pullBucket(amy, 'cards', 'team:east', 0);
    await amy.edit(['cards', 'UPDATE', id(4), { title: '有值的，改过' }, at(2)]);
    await amy.push();
    await pullBucket(ben, 'cards', 'team:east', 0);
    const seen = await server.mark();

    const columns = [
      ['title', 'text'],
      ['createdAt', 'timestamptz', { required: true, now: true }]
    ];
    const scripts = await upgradeScripts({
      overrides,
      completion: completionOf({ cards: { entity: 'Card', columns } })
    });
    await runBatch(server.db, scripts);
    assert.deepEqual((await server.logs(seen)).map(lineOf), ['UPDATE Card 1', 'UPDATE Card 2', 'UPDATE Card 3']);
    const { 1: first } = await server.table('cards');
    assert.equal(Date.parse(first.createdAt), Date.parse(at(1)));
    for (const [device, since] of [
      [amy, seen],
      [ben, seen],
      [await server.device(AMY), 0]
    ]) {
      await pullBucket(device, 'cards', 'team:east', since);
      await assertSynced(device, 'cards');
    }
  });

  test('补齐脚本加的列、只带上默认值的列：设备自己填的就是声明的默认值，一样的不补；日志里有别的值的、早先加上却空着的才补', async t => {
    const server = await createServer({
      tables: `CREATE TABLE cards (
        id uuid PRIMARY KEY, title text, state text DEFAULT 'open', mood text DEFAULT 'calm', level integer NOT NULL DEFAULT 3
      );`,
      // writer 只有数据库才有，日志里从来没有，设备也不认识
      serverOnly: `
        ALTER TABLE public.cards DROP COLUMN state, DROP COLUMN mood, ALTER level DROP NOT NULL, ALTER level DROP DEFAULT, ADD writer text DEFAULT 'db';
        ${bucketed('cards', 'Card')} ${overrides}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
    const mood = { mood: 'calm', level: 3 };
    await amy.edit(
      ['cards', 'INSERT', id(1), { title: '一', state: 'closed', ...mood }, at(1)],
      ['cards', 'INSERT', id(2), { title: '二', state: 'open', ...mood }, at(1)]
    );
    await amy.push();
    // 更早的应用推的：第 3 张还没有 state，第 4 张连 mood 也没有
    for (const [n, given] of [
      [3, mood],
      [4, { level: 3 }]
    ]) {
      const patch = { id: id(n), title: `第${n}张`, ...given };
      await server.call(BEN, {
        upserts: [{ schema: 'public', table: 'cards', data: [patch] }],
        changes: [
          sourceChange({ entity: 'Card', table: 'cards', entityId: id(n), patch, clientId: 'older', localId: n })
        ]
      });
    }
    for (const device of [amy, ben]) await pullBucket(device, 'cards', 'team:east', 0);
    // 部署方早先自己加上一列，没带默认值
    await server.db.exec('ALTER TABLE public.cards ADD mood text');
    await quietly(server, 'cards', `UPDATE public.cards SET mood = 'calm' WHERE id <> '${id(4)}'`);
    const seen = await server.mark();

    const completion = completionOf({
      cards: {
        entity: 'Card',
        columns: [
          ['title', 'text'],
          ['state', 'text', { default: 'open' }],
          ['mood', 'text', { default: 'calm' }],
          ['level', 'integer', { required: true, default: 3 }]
        ]
      }
    });
    await runBatch(server.db, await upgradeScripts({ overrides, completion }));
    assert.deepEqual((await server.logs(seen)).map(lineOf), ['UPDATE Card 1', 'UPDATE Card 4']);
    for (const [device, since] of [
      [amy, seen],
      [ben, seen],
      [await server.device(BEN), 0]
    ]) {
      await pullBucket(device, 'cards', 'team:east', since);
      await assertSynced(device, 'cards');
    }
  });

  test('这次才登记的：旧日志连同分支上的都移去留底，不留下没写分区的；推过的认得出来', async t => {
    const server = await createServer({
      tables,
      serverOnly: `ALTER TABLE public.cards ADD rx_bucket text GENERATED ALWAYS AS ('team:east') STORED;
        DROP TRIGGER rx_sync_trigger ON public.cards; DELETE FROM public.rx_sync_entity; ${overrides}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    const amy = await server.device(AMY);
    await amy.edit(['cards', 'INSERT', id(1), { title: '一' }, at(1)]);
    await amy.push();
    await amy.edit(['cards', 'UPDATE', id(1), { title: '甲改的' }, at(2)]);
    await amy.push({ lost: true });
    await server.db.exec(`
      UPDATE public.cards SET title = '乙后改的';
      INSERT INTO public.rx_change (namespace, entity, "entityId", type, patch, "branchId") VALUES ('public', 'Card', '${id(1)}', 'UPDATE', '{"title": "草稿"}', 'draft')`);
    const seen = await server.mark();

    const columns = ['title', 'state'].map(name => [name, 'text']);
    const completion = completionOf({ cards: { entity: 'Card', columns: [...columns, ['size', 'integer']] } });
    await runBatch(server.db, await upgradeScripts({ overrides, completion }));
    assert.deepEqual(
      (await server.rows(`SELECT type, "branchId" FROM public.rx_change_before_rebuild ORDER BY id`)).map(
        Object.values
      ),
      [
        ['INSERT', 'main'],
        ['UPDATE', 'main'],
        ['UPDATE', 'draft']
      ]
    );
    const logs = await server.logs();
    assert.deepEqual(
      logs.map(log => `${lineOf(log)} ${log.bucket}`),
      ['INSERT Card 1 team:east']
    );
    assert.ok(logs[0].id > seen);
    await amy.push();
    assert.equal((await server.table('cards'))[1].title, '乙后改的');
  });
});
