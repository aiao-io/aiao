import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AMY, BEN, createServer, id } from './supabase-change-log.testkit.mjs';
import {
  announced,
  assertSynced,
  bucketed,
  completionOf,
  bucketAccess as overrides,
  pullBucket,
  refusal,
  releasedPlatform,
  runBatch,
  upgradeScripts
} from './supabase-upgrade.testkit.mjs';

// 旧库升级时，数据库里该填哪个值、设备手里的要不要换（US-250）。旧日志说的不全是现在这条记录：编号重用过，
// 清空过表，换过分区却没有日志；有的值是加列时给旧行的，后来看不出来。都从结果看：升完以后，数据库、写过值的设备、别的设备一样。

const released = await releasedPlatform('v0.0.31');
const skip = !released && 'git 里没有这个发布标签（浅克隆），旧库造不出来';

/** 编辑时间：某天八点过几分 */
const at = minute => new Date(Date.UTC(2026, 11, 1, 8, minute)).toISOString();

const confirmed = { 'rx.change_log_confirmed': 'on' };
const NOTHING = 'NOTICE: rx: the change log has been rebuilt before, nothing to do';
const EAST = 'team:east';
const TEAMS = `COALESCE('team:' || team, 'public')`;

/** 装着旧版平台的库；用例跑完自己关 */
const oldServer = async (t, options) => {
  const server = await createServer({ platform: released, ...options });
  t.after(() => server.close());
  return server;
};

test(
  '有分区的表，照数据库的确认：写过值的设备换成空的，这一列放不下的值也一样；确认过的不再重做',
  { skip },
  async t => {
    const server = await oldServer(t, {
      tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, level integer, size text)',
      serverOnly: `ALTER TABLE public.cards DROP COLUMN level, DROP COLUMN size; ${bucketed('cards', 'Card')} ${overrides}`,
      entities: { cards: 'Card' }
    });
    const amy = await server.device(AMY);
    await amy.edit(['cards', 'INSERT', id(1), { title: '一', level: 10, size: '大' }, at(1)]);
    await amy.push();
    // 改过别的列：最后一条历史里是表里的整行，没有这两列
    await amy.edit(['cards', 'UPDATE', id(1), { title: '一改' }, at(2)]);
    await amy.push();

    const scripts = await upgradeScripts({ overrides });
    for (const [name, type] of [
      ['level', 'integer'],
      ['size', 'integer']
    ]) {
      await server.db.exec(`ALTER TABLE public.cards ADD ${name} ${type}`);
      const seen = await server.mark();
      assert.match(await refusal(server.db, scripts), new RegExp(`public\\.cards\\.${name}: the table is empty`));
      await runBatch(server.db, scripts, confirmed);
      await pullBucket(amy, 'cards', EAST, seen);
      assert.equal((await amy.table('cards'))[1][name], null, name);
      assert.equal(announced(await runBatch(server.db, scripts)).at(-1), NOTHING, name);
    }
    await assertSynced(amy, 'cards');
  }
);

for (const [how, before, change] of [
  [
    '改过分区的算法',
    `'public'`,
    `ALTER TABLE public.cards DROP COLUMN rx_bucket;
     ALTER TABLE public.cards ADD rx_bucket text GENERATED ALWAYS AS (${TEAMS}) STORED;`
  ],
  [
    '停着触发器换过分区',
    TEAMS,
    `ALTER TABLE public.cards DISABLE TRIGGER rx_sync_trigger;
     UPDATE public.cards SET team = 'west';
     ALTER TABLE public.cards ENABLE TRIGGER rx_sync_trigger;`
  ]
]) {
  test(`有分区的表，${how}：重做时补的一删一增不算删过，后来才加的列照样找得到设备写过的值`, { skip }, async t => {
    const server = await oldServer(t, {
      tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, team text, level integer, size integer)',
      serverOnly: `ALTER TABLE public.cards DROP COLUMN level, DROP COLUMN size; ${bucketed('cards', 'Card', before)} ${overrides}`,
      entities: { cards: 'Card' }
    });
    const amy = await server.device(AMY);
    await amy.edit(
      ...[1, 2].map(n => ['cards', 'INSERT', id(n), { title: `第${n}`, team: 'east', level: n, size: n * 10 }, at(n)])
    );
    await amy.push();
    await server.db.exec(change);
    await runBatch(server.db, await upgradeScripts({ overrides }), confirmed);

    // 一列自己加，要问过人；一列由补齐脚本加
    await server.db.exec('ALTER TABLE public.cards ADD level integer');
    const columns = [
      ['title', 'text'],
      ['team', 'text'],
      ['level', 'integer'],
      ['size', 'integer']
    ];
    const scripts = await upgradeScripts({
      overrides,
      completion: completionOf({ cards: { entity: 'Card', columns } })
    });
    assert.match(
      await refusal(server.db, scripts),
      /public\.cards\.level: the table is empty or at the default in 2 rows/
    );
    const said = announced(await runBatch(server.db, scripts, { 'rx.change_log_fill': 'public.cards.level' }));
    assert.equal(said[0], 'NOTICE: rx: added public.cards.size as integer, 2 of 2 rows filled from the change log');
    assert.ok(said.includes('NOTICE: rx: filled level of public.cards from the change log, 2 rows'));
    for (const device of [amy, await server.device(BEN)]) {
      for (const bucket of ['public', EAST, 'team:west']) await pullBucket(device, 'cards', bucket, 0);
      await assertSynced(device, 'cards');
    }
    assert.deepEqual(
      Object.values(await server.table('cards')).map(({ level, size }) => [level, size]),
      [
        [1, 10],
        [2, 20]
      ]
    );
  });
}

test(
  '有别的表继承它（INHERITS），那边的行缺着必填的值：不让升级停下来，也不会每跑一遍就重做一次',
  { skip },
  async t => {
    const server = await oldServer(t, {
      tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, body text, owner text, kind text)',
      serverOnly: `
      ALTER TABLE public.notes DROP COLUMN owner;
      CREATE TABLE public.archived_notes (PRIMARY KEY (id)) INHERITS (public.notes);`,
      entities: { notes: 'Note' }
    });
    const amy = await server.device(AMY);
    await amy.edit(['notes', 'INSERT', id(1), { body: '笔记', owner: 'amy', kind: 'a' }, at(1)]);
    await amy.push();
    await server.db.exec(`INSERT INTO public.archived_notes (id, body) VALUES ('${id(2)}', '归档')`);

    const columns = [
      ['body', 'text'],
      ['owner', 'text', { required: true }],
      ['kind', 'text', { required: true, default: 'a' }]
    ];
    const scripts = await upgradeScripts({ completion: completionOf({ notes: { entity: 'Note', columns } }) });
    const [first] = announced(await runBatch(server.db, scripts));
    assert.equal(first, 'NOTICE: rx: added public.notes.owner as text, 1 of 1 rows filled from the change log');
    assert.equal(announced(await runBatch(server.db, scripts)).at(-1), NOTHING);
  }
);

test(
  '有分区的表，升级时填的正是分区要看的列、记录换了分区：第二个应用的补齐脚本后到，照样找得到设备写过的值',
  {
    skip
  },
  async t => {
    const server = await oldServer(t, {
      tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, team text, level integer)',
      serverOnly: `ALTER TABLE public.cards DROP COLUMN team, DROP COLUMN level; ${bucketed('cards', 'Card')} ${overrides}`,
      entities: { cards: 'Card' }
    });
    const amy = await server.device(AMY);
    await amy.edit(
      ['cards', 'INSERT', id(1), { title: '一', team: 'west', level: 10 }, at(1)],
      ['cards', 'INSERT', id(2), { title: '二', team: 'east', level: 20 }, at(2)]
    );
    await amy.push();
    // 部署方自己加上 team，旧行全是默认值，再照它分区。从头到尾没停过触发器
    await server.db.exec(`
    ALTER TABLE public.cards ADD team text DEFAULT 'east';
    ALTER TABLE public.cards DROP COLUMN rx_bucket;
    ${bucketed('cards', 'Card', TEAMS)}`);
    await runBatch(server.db, await upgradeScripts({ overrides }), {
      ...confirmed,
      'rx.change_log_fill': 'public.cards.team'
    });

    const columns = [
      ['title', 'text'],
      ['team', 'text'],
      ['level', 'integer']
    ];
    const scripts = await upgradeScripts({
      overrides,
      completion: completionOf({ cards: { entity: 'Card', columns } })
    });
    const [first] = announced(await runBatch(server.db, scripts));
    assert.equal(first, 'NOTICE: rx: added public.cards.level as integer, 2 of 2 rows filled from the change log');
    for (const bucket of [EAST, 'team:west']) await pullBucket(amy, 'cards', bucket, 0);
    await assertSynced(amy, 'cards');
    assert.equal(announced(await runBatch(server.db, scripts)).at(-1), NOTHING);
  }
);

test('有分区的表照数据库的确认过：再跑一遍，没有分区的表不跟着重新下载', { skip }, async t => {
  const server = await oldServer(t, {
    tables: `
      CREATE TABLE cards (id uuid PRIMARY KEY, title text, level integer);
      CREATE TABLE notes (id uuid PRIMARY KEY, body text);
    `,
    serverOnly: `ALTER TABLE public.cards DROP COLUMN level; ${bucketed('cards', 'Card')} ${overrides}`,
    entities: { cards: 'Card', notes: 'Note' }
  });
  const amy = await server.device(AMY);
  await amy.edit(
    ['cards', 'INSERT', id(1), { title: '一', level: 10 }, at(1)],
    ['notes', 'INSERT', id(9), { body: '笔记' }, at(2)]
  );
  await amy.push();
  const scripts = await upgradeScripts({ overrides });
  await runBatch(server.db, scripts, confirmed);
  await server.db.exec('ALTER TABLE public.cards ADD level integer');
  assert.match(await refusal(server.db, scripts), /public\.cards\.level: the table is empty/);
  await runBatch(server.db, scripts, confirmed);

  const logged = () => server.rows(`SELECT id FROM public.rx_change WHERE entity = 'Note'`);
  const before = await logged();
  assert.equal(announced(await runBatch(server.db, scripts)).at(-1), NOTHING);
  assert.deepEqual(await logged(), before);
});

test('删掉又用同一个编号建回来、这次没提某一列：那时离线的设备，手里那一列换成空的', { skip }, async t => {
  const server = await oldServer(t, {
    tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, title text, level integer)',
    serverOnly: 'ALTER TABLE public.notes DROP COLUMN level',
    entities: { notes: 'Note' }
  });
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await amy.edit(['notes', 'INSERT', id(1), { title: '旧的', level: 10 }, at(1)]);
  await amy.push();
  await ben.pull();
  await server.db.exec(`
    DELETE FROM public.notes;
    INSERT INTO public.notes (id, title) VALUES ('${id(1)}', '新的')`);

  const columns = [
    ['title', 'text'],
    ['level', 'integer']
  ];
  await runBatch(server.db, await upgradeScripts({ completion: completionOf({ notes: { entity: 'Note', columns } }) }));
  for (const device of [amy, ben]) {
    await device.pull();
    await assertSynced(device, 'notes');
  }
});

test(
  '旧版应用删掉又用同一个编号建回来、没提新加的列，升级漏了补齐脚本：要求它必填的新版应用照样拉得动，自己填默认值',
  {
    skip
  },
  async t => {
    const server = await oldServer(t, {
      tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, title text)',
      serverOnly: 'ALTER TABLE public.notes ADD level integer',
      entities: { notes: 'Note' }
    });
    const old = await server.device(AMY);
    server.tables = 'CREATE TABLE notes (id uuid PRIMARY KEY, title text, level integer NOT NULL DEFAULT 3)';
    const ben = await server.device(BEN);
    await ben.edit(['notes', 'INSERT', id(1), { title: '旧的', level: 10 }, at(1)]);
    await ben.push();
    await old.pull();
    for (const edit of [
      ['notes', 'DELETE', id(1)],
      ['notes', 'INSERT', id(1), { title: '新的' }, at(2)]
    ]) {
      await old.edit(edit);
      await old.push();
    }

    await runBatch(server.db, await upgradeScripts());
    const fresh = await server.device(BEN);
    await fresh.pull();
    assert.deepEqual((await fresh.table('notes'))[1], { id: id(1), title: '新的', level: 3 });
  }
);

test('清空过表（不记日志），又用同样的编号灌进新的行：旧记录的值不填进新记录', { skip }, async t => {
  const server = await oldServer(t, {
    tables: 'CREATE TABLE marks (id integer PRIMARY KEY, title text, level integer, size integer)',
    serverOnly: 'ALTER TABLE public.marks DROP COLUMN level, DROP COLUMN size',
    entities: { marks: 'Mark' }
  });
  const amy = await server.device(AMY);
  await amy.edit(['marks', 'INSERT', '1', { title: '旧的', level: 10, size: 1 }, at(1)]);
  await amy.push();
  // 一列补齐脚本加，一列部署方已经自己加了：前一种不填，后一种不问
  await server.db.exec(`
    TRUNCATE public.marks;
    INSERT INTO public.marks (id, title) VALUES (1, '新的');
    ALTER TABLE public.marks ADD size integer`);

  const columns = [
    ['title', 'text'],
    ['level', 'integer'],
    ['size', 'integer']
  ];
  const scripts = await upgradeScripts({ completion: completionOf({ marks: { entity: 'Mark', columns } }) });
  const [first] = announced(await runBatch(server.db, scripts));
  assert.equal(first, 'NOTICE: rx: added public.marks.level as integer, 0 of 1 rows filled from the change log');
  await amy.pull();
  await assertSynced(amy, 'marks');
});

test(
  '有分区的表，清空过（不记日志）、又用同样的编号灌进新的行：旧记录的值不填进新记录，也不拿来问',
  { skip },
  async t => {
    const server = await oldServer(t, {
      tables: 'CREATE TABLE marks (id integer PRIMARY KEY, title text, level integer, size integer)',
      serverOnly: `ALTER TABLE public.marks DROP COLUMN level, DROP COLUMN size; ${bucketed('marks', 'Mark')} ${overrides}`,
      entities: { marks: 'Mark' }
    });
    const amy = await server.device(AMY);
    await amy.edit(['marks', 'INSERT', '1', { title: '旧的', level: 10, size: 1 }, at(1)]);
    await amy.push();
    await server.db.exec(`
    TRUNCATE public.marks;
    INSERT INTO public.marks (id, title) VALUES (1, '新的');
    ALTER TABLE public.marks ADD size integer`);

    const columns = [
      ['title', 'text'],
      ['level', 'integer'],
      ['size', 'integer']
    ];
    const scripts = await upgradeScripts({
      overrides,
      completion: completionOf({ marks: { entity: 'Mark', columns } })
    });
    const [first] = announced(await runBatch(server.db, scripts));
    assert.equal(first, 'NOTICE: rx: added public.marks.level as integer, 0 of 1 rows filled from the change log');
    await pullBucket(amy, 'marks', EAST, 0);
    await assertSynced(amy, 'marks');
  }
);

test(
  '自己加的列给过默认值、后来去掉了，同一张表又有别的列要填：旧行的默认值照样认得出，停下来问',
  { skip },
  async t => {
    const server = await oldServer(t, {
      tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, title text, color text, size integer)',
      serverOnly: 'ALTER TABLE public.notes DROP COLUMN color, DROP COLUMN size',
      entities: { notes: 'Note' }
    });
    const amy = await server.device(AMY);
    await amy.edit(['notes', 'INSERT', id(1), { title: '一', color: 'blue', size: 7 }, at(1)]);
    await amy.push();
    await server.db.exec(`
    ALTER TABLE public.notes ADD color text NOT NULL DEFAULT 'red';
    ALTER TABLE public.notes ALTER color DROP DEFAULT`);

    const columns = [
      ['title', 'text'],
      ['color', 'text'],
      ['size', 'integer']
    ];
    const scripts = await upgradeScripts({ completion: completionOf({ notes: { entity: 'Note', columns } }) });
    assert.match(
      await refusal(server.db, scripts),
      /public\.notes\.color: the table is empty or at the default in 1 rows where devices last wrote something else/
    );
    await runBatch(server.db, scripts, { 'rx.change_log_fill': 'public.notes.color' });
    await amy.pull();
    await assertSynced(amy, 'notes');
    assert.deepEqual(await server.rows('SELECT color, size FROM public.notes'), [{ color: 'blue', size: 7 }]);
  }
);

test('有分区的表，创建时间是补齐脚本加上、填好的：别的设备也收得到', { skip }, async t => {
  const server = await oldServer(t, {
    tables: 'CREATE TABLE cards (id uuid PRIMARY KEY, title text, "createdAt" timestamptz(3))',
    serverOnly: `ALTER TABLE public.cards DROP COLUMN "createdAt"; ${bucketed('cards', 'Card')} ${overrides}`,
    entities: { cards: 'Card' }
  });
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await amy.edit(['cards', 'INSERT', id(1), { title: '一', createdAt: at(1) }, at(1)]);
  await amy.push();
  await pullBucket(ben, 'cards', EAST, 0);
  const seen = await server.mark();

  const columns = [
    ['title', 'text'],
    ['createdAt', 'timestamptz', { now: true }]
  ];
  const scripts = await upgradeScripts({
    overrides,
    completion: completionOf({ cards: { entity: 'Card', columns } })
  });
  await runBatch(server.db, scripts);
  for (const device of [amy, ben]) {
    await pullBucket(device, 'cards', EAST, seen);
    await assertSynced(device, 'cards');
  }
  assert.equal(new Date((await server.table('cards'))[1].createdAt).toISOString(), at(1));
  assert.equal(announced(await runBatch(server.db, scripts)).at(-1), NOTHING);
});

test(
  '后来去掉了的时间默认值，执行升级的连接在别的时区：旧行的默认值照样认得出，停下来问',
  { skip },
  async t => {
    const server = await oldServer(t, {
      tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, title text, due timestamptz, size integer)',
      serverOnly: 'ALTER TABLE public.notes DROP COLUMN due, DROP COLUMN size',
      entities: { notes: 'Note' }
    });
    const amy = await server.device(AMY);
    await amy.edit(['notes', 'INSERT', id(1), { title: '一', due: at(5), size: 7 }, at(1)]);
    await amy.push();
    await server.db.exec(`
    ALTER TABLE public.notes ADD due timestamptz DEFAULT '2026-12-01T09:00:00Z';
    ALTER TABLE public.notes ALTER due DROP DEFAULT`);

    const columns = [
      ['title', 'text'],
      ['due', 'timestamptz'],
      ['size', 'integer']
    ];
    const scripts = await upgradeScripts({ completion: completionOf({ notes: { entity: 'Note', columns } }) });
    await assert.rejects(
      runBatch(server.db, scripts, { timezone: 'Asia/Shanghai' }),
      /public\.notes\.due: the table is empty or at the default in 1 rows where devices last wrote something else/
    );
  }
);

test('设备写过的时间，跟后来加列时给旧行的默认值只差微秒：是同一个时间，不拿来问', { skip }, async t => {
  const server = await oldServer(t, {
    tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, title text, due timestamptz)',
    serverOnly: 'ALTER TABLE public.notes DROP COLUMN due',
    entities: { notes: 'Note' }
  });
  const amy = await server.device(AMY);
  await amy.edit(['notes', 'INSERT', id(1), { title: '一', due: '2026-12-01T09:00:00.123Z' }, at(1)]);
  await amy.push();
  await server.db.exec(`ALTER TABLE public.notes ADD due timestamptz DEFAULT '2026-12-01T09:00:00.123456Z'`);

  const columns = [
    ['title', 'text'],
    ['due', 'timestamptz']
  ];
  await runBatch(
    server.db,
    await upgradeScripts({ completion: completionOf({ notes: { entity: 'Note', columns } }) })
  );

  await amy.pull();
  assert.equal((await server.logs()).at(-1).patch.due, '2026-12-01T09:00:00.123Z');
});
