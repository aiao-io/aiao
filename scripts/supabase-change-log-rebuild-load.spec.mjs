import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { AMY, BEN, createServer, outcomes, payloadOf, sourceChange } from './supabase-change-log.testkit.mjs';
import {
  assertSynced,
  bucketAccess,
  bucketed,
  completionOf,
  quietly,
  releasedPlatform,
  runBatch,
  upgradeScripts
} from './supabase-upgrade.testkit.mjs';
import { postgresUrl } from './test-database.testkit.mjs';

// 旧库升级（US-250）碰上数据很多、还有人在用：费的工夫跟旧日志的条数成比例；推到一半的先让他推完，升级一次做完。
// 两张表互相引用：小组有组长，组长又属于小组。重做日志时这样的记录要分两条写，最费工夫。

const released = await releasedPlatform('v0.0.31');
const skip = !released && 'git 里没有 v0.0.31 标签（浅克隆），旧库造不出来';
/** 费多少工夫、两个会话抢锁，只能在真 PostgreSQL 上看：PGlite 只有一条连接，也慢好几倍 */
const live = skip || (!postgresUrl && '要两条连接，在真 PostgreSQL 上跑');

const tables = `
  CREATE TABLE teams (id uuid PRIMARY KEY, title text, "leaderId" uuid);
  CREATE TABLE members (id uuid PRIMARY KEY, title text, "teamId" uuid NOT NULL REFERENCES teams (id));
  ALTER TABLE teams ADD FOREIGN KEY ("leaderId") REFERENCES members (id);
`;

/** 装着几对小组与组长的旧库：小组先建好，组长加入以后再写回小组上 */
const oldDatabase = async pairs => {
  const server = await createServer({ tables, entities: { teams: 'Team', members: 'Member' }, platform: released });
  await server.db.exec(`
    INSERT INTO public.teams SELECT ('00000001-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '组' || n FROM generate_series(1, ${pairs}) AS n;
    INSERT INTO public.members SELECT gen_random_uuid(), '人', id FROM public.teams;
    UPDATE public.teams SET "leaderId" = members.id FROM public.members WHERE members."teamId" = teams.id;
  `);
  return server;
};

/** 等到库里有会话在等锁 */
const someoneWaits = async server => {
  const sql = `SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND pid IN (SELECT pid FROM pg_stat_activity WHERE datname = current_database())`;
  for (const started = performance.now(); (await server.rows(sql))[0].n === 0; await sleep(5)) {
    assert.ok(performance.now() - started < 20_000, '没有会话在等锁');
  }
};

test('升级之后日志表的统计信息是新的，头几次拉取不会照旧的估', { skip }, async () => {
  const server = await oldDatabase(20);
  try {
    // 旧日志比新日志多，两边的条数才分得开
    await server.db.exec("UPDATE public.members SET title = '改过'");
    await runBatch(server.db, await upgradeScripts());
    const [{ logged, estimated }] = await server.rows(`
      SELECT (SELECT count(*)::int FROM public.rx_change) AS logged, reltuples::int AS estimated
      FROM pg_class WHERE oid = 'public.rx_change'::regclass`);
    assert.deepEqual([logged, estimated], [60, 60]);
  } finally {
    await server.close();
  }
});

/**
 * 升级一次，交回数据库那边花掉的处理器时间（秒）。不看钟：跑用例的机器忙起来，同一件事等多久都有可能。
 * Linux 的 /proc/self/stat：进程名写在括号里，它后面第 12、13 项是用户态与内核态花掉的，每秒 100 格
 */
const upgradeCost = async (server, t, scripts) => {
  const spent = async () => {
    const [{ stat }] = await server.rows(`SELECT pg_read_file('/proc/self/stat') AS stat`);
    const [user, system] = stat
      .slice(stat.lastIndexOf(')') + 2)
      .split(' ')
      .slice(11, 13);
    return (Number(user) + Number(system)) / 100;
  };
  const before = await spent();
  await runBatch(server.db, scripts ?? (await upgradeScripts()));
  const seconds = (await spent()) - before;
  t.diagnostic(`处理器时间 ${seconds.toFixed(1)} 秒`);
  return seconds;
};

test('四千对互相引用的记录：升级花的处理器时间不到半分钟', { skip: live }, async t => {
  const server = await oldDatabase(4000);
  try {
    // 平常四秒左右；有哪一步退回两两相比，就要一分多钟
    assert.ok((await upgradeCost(server, t)) < 30);
    assert.equal((await server.rows('SELECT count(*)::int AS n FROM public.rx_change'))[0].n, 12_000);
  } finally {
    await server.close();
  }
});

// 只同步一两张表的小应用：估行数的时候样样都往小里估，最容易选成「每条日志 × 每条记录」去比
for (const [how, missing] of [
  ['', ''],
  ['，有一列的值只在日志里、由补齐脚本补上', 'ALTER TABLE public.todos DROP COLUMN note']
]) {
  test(`只有一张表，三万条旧日志${how}：升级、之后再重做一次，花的处理器时间各不到十五秒`, { skip: live }, async t => {
    const server = await createServer({
      tables: 'CREATE TABLE todos (id uuid PRIMARY KEY, title text, note text)',
      entities: { todos: 'Todo' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(`
      INSERT INTO public.todos SELECT gen_random_uuid(), n::text, repeat('x', 40) FROM generate_series(1, 10000) AS n;
      UPDATE public.todos SET title = '改过一遍';
      UPDATE public.todos SET title = '改过两遍';
      ${missing}`);
    const columns = [
      ['title', 'text'],
      ['note', 'text']
    ];
    const scripts = await upgradeScripts({ completion: completionOf({ todos: { entity: 'Todo', columns } }) });
    // 平常三秒左右；有哪一步两两相比，就要半分钟以上
    assert.ok((await upgradeCost(server, t, scripts)) < 15);
    const [counts] = await server.rows(`
      SELECT (SELECT count(*)::int FROM public.rx_change) AS logged, (SELECT count(note)::int FROM public.todos) AS filled`);
    assert.deepEqual(counts, { logged: 10_000, filled: 10_000 });

    // 再重做一次，要连留底表里的旧日志一起翻
    await quietly(
      server,
      'todos',
      `UPDATE public.todos SET title = '悄悄改的' WHERE title = '改过两遍' AND id::text < '2'`
    );
    assert.ok((await upgradeCost(server, t, scripts)) < 15);
    const [{ told }] = await server.rows(
      `SELECT count(*)::int AS told FROM public.rx_change WHERE patch->>'title' = '悄悄改的'`
    );
    assert.ok(told > 0);
  });
}

// 应用每发一版就把整条命令再跑一遍：没有要做的，也要把日志跟业务表对一遍。这期间推拉都等着
test(
  '重做过的库，一张有分区、二十来列的表，五万条日志：整条命令再跑一遍，花的处理器时间不到十秒',
  { skip: live },
  async t => {
    const names = Array.from({ length: 20 }, (_, n) => `c${n}`);
    const server = await createServer({
      tables: `CREATE TABLE cards (id uuid PRIMARY KEY, title text, ${names.map(name => `${name} text`).join(', ')})`,
      serverOnly: `${bucketed('cards', 'Card')} ${bucketAccess}`,
      entities: { cards: 'Card' },
      platform: released
    });
    t.after(() => server.close());
    await server.db.exec(`INSERT INTO public.cards (id, title) VALUES (gen_random_uuid(), '一')`);
    const scripts = await upgradeScripts({ overrides: bucketAccess });
    await runBatch(server.db, scripts);
    await server.db.exec(`
    INSERT INTO public.cards (id, title, ${names.join(', ')})
    SELECT gen_random_uuid(), n::text, ${names.map(() => `'x'`).join(', ')} FROM generate_series(1, 10000) AS n;
    ${[1, 2, 3, 4].map(n => `UPDATE public.cards SET title = '第${n}遍';`).join('')}
  `);
    // 平常三秒左右；要是每一列都把历史翻一遍，就要三十秒以上
    assert.ok((await upgradeCost(server, t, scripts)) < 10);
  }
);

/**
 * 排序号不许重复的清单，来回拖动过很多遍：每条记录以前占过的位置，别的记录多半也占过。
 * 拖的时候先挪到负数上腾位置，跟应用里的做法一样；日志照客户端推的样子直接写
 */
const draggedLists = async ({ lists, size, rounds }) => {
  const server = await createServer({
    tables: 'CREATE TABLE items (id uuid PRIMARY KEY, list integer, place integer, UNIQUE (list, place))',
    entities: { items: 'Item' },
    platform: released
  });
  const log = (type, before) => `
    INSERT INTO public.rx_change (namespace, entity, "entityId", type, patch, "branchId", "clientId", "localId", "beforeData", "afterData")
    SELECT 'public', 'Item', items.id::text, '${type}', to_jsonb(items), 'main', 'phone', nextval('public.step'), ${before}, to_jsonb(items)
    FROM public.items`;
  await server.db.exec(`
    CREATE SEQUENCE public.step;
    ALTER TABLE public.items DISABLE TRIGGER USER;
    INSERT INTO public.items
    SELECT md5(list || ':' || place)::uuid, list, place FROM generate_series(1, ${lists}) AS list, generate_series(1, ${size}) AS place;
    ${log('INSERT', 'NULL')};
  `);
  for (let round = 1; round <= rounds; round += 1) {
    await server.db.exec(`
      CREATE TEMP TABLE earlier AS SELECT * FROM public.items;
      UPDATE public.items SET place = -place;
      ${round % 2 === 0 ? '' : log('UPDATE', 'NULL')};
      UPDATE public.items SET place = dragged.place FROM (
        SELECT id, row_number() OVER (PARTITION BY list ORDER BY md5(id::text || ${round})) AS place FROM earlier
      ) AS dragged WHERE dragged.id = items.id;
      ${log('UPDATE', '(SELECT to_jsonb(earlier) FROM earlier WHERE earlier.id = items.id)')};
      DROP TABLE earlier;
    `);
  }
  await server.db.exec('ALTER TABLE public.items ENABLE TRIGGER USER');
  return server;
};

test('反复拖动过的清单，历史再深，升级临时占的地方也只跟旧日志成比例', { skip: live }, async t => {
  const server = await draggedLists({ lists: 10, size: 50, rounds: 20 });
  const size = 'SELECT pg_database_size(current_database())::float8 AS bytes';
  const bytes = async sql => (await server.rows(sql))[0].bytes;
  try {
    const logged = await bytes(`SELECT pg_total_relation_size('public.rx_change')::float8 AS bytes`);
    const before = await bytes(size);
    // 用过的临时表到提交才还地方，提交之前量
    await runBatch(server.db, [...(await upgradeScripts()), `CREATE TABLE public.room AS ${size}`]);
    const times = ((await bytes('SELECT bytes FROM public.room')) - before) / logged;
    t.diagnostic(`旧日志 ${(logged / 2 ** 20).toFixed(1)} MB，临时占了它的 ${times.toFixed(1)} 倍`);
    // 有哪一步按「每条记录 × 每个旧位置 × 占过它的每一条」去配，历史每深一倍，倍数也翻一倍
    assert.ok(times < 15);
  } finally {
    await server.close();
  }
});

test('升级时有人推到一半：让他先推完，升级照样一次做完', { skip: live }, async () => {
  const server = await oldDatabase(3);
  const [pushing, watching] = [await server.session(), await server.session()];
  try {
    // 真互相等死的话，数据库一定退掉升级这一边
    await server.db.exec(`SET deadlock_timeout = '50ms'`);
    await pushing.db.exec(`SET deadlock_timeout = '1min'`);
    // 推到一半：成员表写过了，日志还没写
    await pushing.db.exec(`
      BEGIN;
      SET LOCAL rx.sync_enabled = 'false';
      UPDATE public.members SET title = '改过';
      SET LOCAL rx.sync_enabled = 'true';
    `);
    // 升级里有一步要改成员表。先等一等，让推送那边去等升级拿着的表
    const pause = `DO $$ BEGIN
      FOR n IN 1..100 LOOP
        EXIT WHEN EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted);
        PERFORM pg_sleep(0.01);
      END LOOP;
    END $$;`;
    const completion = 'ALTER TABLE public.members ADD COLUMN extra text;';
    const upgrading = runBatch(server.db, await upgradeScripts({ overrides: pause, completion }));
    const locked = `SELECT count(*)::int AS n FROM pg_locks WHERE relation = 'public.rx_change'::regclass AND mode = 'AccessExclusiveLock' AND granted OR NOT granted`;
    while ((await watching.rows(locked))[0].n === 0) await sleep(5);
    await Promise.all([upgrading, pushing.db.exec(`UPDATE public.teams SET title = '改过'; COMMIT;`)]);

    const device = await server.device(BEN);
    await device.pull();
    await assertSynced(device, 'teams', 'members');
    assert.deepEqual([...new Set(Object.values(await device.table('teams')).map(team => team.title))], ['改过']);
  } finally {
    await pushing.close();
    await watching.close();
    await server.close();
  }
});

test('升级之前就在等锁的推送：照死锁报，客户端自动再推一遍就成功', { skip: live }, async () => {
  const server = await oldDatabase(1);
  const pushing = await server.session();
  try {
    const entityId = (await server.rows('SELECT id FROM public.teams'))[0].id;
    const fields = { entity: 'Team', table: 'teams', type: 'UPDATE', clientId: 'phone', localId: 1 };
    const changes = [sourceChange({ ...fields, entityId, patch: { title: '改过' }, inversePatch: { title: '组1' } })];
    const payload = { ...payloadOf(changes), changes };
    await server.db.exec('BEGIN');
    for (const sql of await upgradeScripts()) await server.db.exec(sql);
    const waiting = pushing.call(AMY, payload).then(
      () => assert.fail('没有等升级就推完了'),
      error => error
    );
    await someoneWaits(server);
    await server.db.exec('COMMIT');
    const error = await waiting;
    assert.equal(error.code, '40P01', error.message);
    assert.deepEqual(Object.values(outcomes(await pushing.call(AMY, payload))), ['applied']);
    assert.equal(Object.values(await server.table('teams'))[0].title, '改过');
  } finally {
    await pushing.close();
    await server.close();
  }
});
