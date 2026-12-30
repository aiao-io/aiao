import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AMY,
  BEN,
  createServer,
  id,
  lineOf,
  REFERENCE_SQL,
  sourceChange,
  sqlFile
} from './supabase-change-log.testkit.mjs';

// 日志里时间点的写法（US-250）：跟客户端自己写的一个样。跨设备按时间查询见
// packages/rx-adapter-electron/src/__tests__/push-time-format.spec.ts

const tables = `
  CREATE TABLE events (
    id uuid PRIMARY KEY, title text, due timestamptz, wall timestamp, stamps timestamptz[],
    zoned public.moment, day date, clock time, meta jsonb
  );
`;

const start = async t => {
  const server = await createServer({
    tables,
    entities: { events: 'Event' },
    platform: [...(await Promise.all(REFERENCE_SQL.map(sqlFile))), 'CREATE DOMAIN public.moment AS timestamptz']
  });
  t.after(() => server.close());
  return server;
};

const TEXT = '2026-01-01T10:00:00+00:00';
const given = {
  title: '甲',
  due: '2026-01-01T10:00:00.000Z',
  wall: '2026-01-01T10:00:00.500Z',
  stamps: ['2026-01-01T10:00:00.000Z', null],
  zoned: '2026-01-01T10:00:00.000Z',
  day: '2026-01-01',
  clock: '10:00:00',
  meta: { at: TEXT, list: [TEXT] }
};

test('推送与直接改表的日志、历史：时间点写成 UTC 毫秒带 Z，date、time 列与 JSON 里的内容不动', async t => {
  const server = await start(t);
  const amy = await server.device(AMY);
  await amy.edit(['events', 'INSERT', id(1), given]);
  await amy.push();
  await server.db.exec(`
    SET timezone = 'Asia/Shanghai';
    INSERT INTO public.events (id, due, wall, stamps, zoned)
    VALUES ('${id(2)}', '2026-01-01T18:00:00.000999+08:00', '2026-01-01T10:00:00.500999',
      ARRAY['2026-01-01T18:00:00+08:00', NULL]::timestamptz[], 'infinity');
    RESET timezone;
  `);

  const [pushed, direct] = await server.logs();
  assert.deepEqual(pushed.patch, { id: id(1), ...given });
  assert.deepEqual(
    [direct.patch.due, direct.patch.wall, direct.patch.stamps, direct.patch.zoned],
    ['2026-01-01T10:00:00.000Z', '2026-01-01T10:00:00.500Z', ['2026-01-01T10:00:00.000Z', null], 'infinity']
  );
  assert.deepEqual(
    (await server.history()).map(({ afterData }) => afterData.due),
    [given.due, given.due]
  );
});

test('库里带微秒的时间，设备只拿到毫秒：它改别的列推上去，不当成没看到别人的修改', async t => {
  const server = await start(t);
  const amy = await server.device(AMY);
  await server.db.exec(
    `INSERT INTO public.events (id, title, due) VALUES ('${id(1)}', '甲', '2026-01-01T10:00:00.123456Z')`
  );
  await amy.pull();
  const mark = await server.mark();
  // 设备手里的是日志给的毫秒
  const [{ patch }] = await server.logs();
  await server.call(AMY, {
    updates: [{ schema: 'public', table: 'events', data: [{ id: id(1), title: '乙' }] }],
    changes: [
      {
        namespace: 'public',
        entity: 'Event',
        schema: 'public',
        table: 'events',
        entityId: id(1),
        type: 'UPDATE',
        patch: { title: '乙' },
        inversePatch: { title: '甲', due: patch.due },
        branchId: 'main',
        clientId: amy.clientId,
        localId: 1,
        createdAt: new Date().toISOString()
      }
    ]
  });

  assert.deepEqual((await server.logs(mark)).map(lineOf), ['UPDATE Event 1']);
});

test('按条件同步按时间筛：条件里的写法跟日志的一样', async t => {
  const server = await start(t);
  const ben = await server.device(BEN);
  await server.db.exec(`INSERT INTO public.events (id, due) VALUES ('${id(1)}', '2026-01-01T10:00:00Z')`);

  const rows = await ben.pullWhere('events', 'due', given.due);

  assert.deepEqual(rows.map(lineOf), ['INSERT Event 1']);
});

test('按授权分区拉取与推到分支：行里的时间同样的写法', async t => {
  const server = await createServer({
    tables: `
      CREATE TABLE events (id uuid PRIMARY KEY, due timestamptz, meta jsonb, rx_bucket text NOT NULL);
      CREATE TABLE plans (id uuid PRIMARY KEY, title text, due timestamptz);
    `,
    serverOnly: `
      CREATE OR REPLACE FUNCTION public.rx_caller_buckets() RETURNS text[] LANGUAGE sql STABLE
        AS $$ SELECT ARRAY['east'] $$;
    `,
    entities: { events: 'Event', plans: 'Plan' }
  });
  t.after(() => server.close());
  await server.db.exec(`
    INSERT INTO public.events VALUES ('${id(1)}', '2026-01-01T10:00:00Z', '{"at": "${TEXT}"}', 'east');
    INSERT INTO public.plans VALUES ('${id(2)}', '甲', '2026-01-01T10:00:00Z');
  `);
  await server.call(AMY, {
    changes: [
      sourceChange({
        entity: 'Plan',
        table: 'plans',
        entityId: id(2),
        type: 'UPDATE',
        patch: { title: '乙' },
        branchId: 'draft',
        clientId: 'phone',
        localId: 1
      })
    ]
  });
  const filter = JSON.stringify({ combinator: 'and', rules: [{ field: 'due', operator: '=', value: given.due }] });

  const [changes, snapshot] = await server.as(BEN, async tx => [
    (
      await tx.query(`SELECT * FROM public.rx_pull_bucket_changes(0, 100, 'public', 'Event', 'east', 'main', $1)`, [
        filter
      ])
    ).rows,
    (await tx.query(`SELECT public.rx_pull_bucket_snapshot('public', 'Event', 'east', $1) AS rows`, [filter])).rows[0]
      .rows
  ]);

  assert.deepEqual(
    changes.map(({ patch }) => [patch.due, patch.meta]),
    [[given.due, { at: TEXT }]]
  );
  assert.deepEqual(
    snapshot.map(({ due }) => due),
    [given.due]
  );
  const [branch] = (await server.logs()).filter(log => log.branchId === 'draft');
  assert.deepEqual([branch.beforeData.due, branch.afterData.due], [given.due, given.due]);
});

test('换时间写法的两个函数不挂 search_path，照样不受调用者的 search_path 影响', async t => {
  const server = await start(t);
  // 调用者的 search_path 里排在前面的同名运算符、函数、类型：函数体里有一个名字没写全，就会用到它们
  await server.db.exec(`
    CREATE SCHEMA trap;
    CREATE FUNCTION trap.wrong(jsonb, text[]) RETURNS text LANGUAGE sql AS $$ SELECT 'trap' $$;
    CREATE OPERATOR trap.#>> (LEFTARG = jsonb, RIGHTARG = text[], FUNCTION = trap.wrong);
    CREATE FUNCTION trap.wrong(jsonb, text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '"trap"'::jsonb $$;
    CREATE OPERATOR trap.-> (LEFTARG = jsonb, RIGHTARG = text, FUNCTION = trap.wrong);
    CREATE FUNCTION trap.never(text, text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE OPERATOR trap.~ (LEFTARG = text, RIGHTARG = text, FUNCTION = trap.never);
    CREATE OPERATOR trap.= (LEFTARG = text, RIGHTARG = text, FUNCTION = trap.never);
    CREATE FUNCTION trap.wrong(jsonb, jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT '"trap"'::jsonb $$;
    CREATE OPERATOR trap.|| (LEFTARG = jsonb, RIGHTARG = jsonb, FUNCTION = trap.wrong);
    CREATE DOMAIN trap.timestamptz AS pg_catalog.text;
    CREATE DOMAIN trap.jsonb AS pg_catalog.text;
    GRANT USAGE ON SCHEMA trap TO authenticated;
  `);

  const [row] = await server.as(BEN, async tx => {
    await tx.exec('SET LOCAL search_path = trap, pg_catalog');
    return (
      await tx.query(`SELECT public.rx_mark_utc(
        '{"at": "2026-01-01T18:00:00.5009+08:00", "list": ["2026-01-01T10:00:00", null], "none": null}'::pg_catalog.jsonb,
        '{at,list,none,missing}'
      ) AS marked`)
    ).rows;
  });
  assert.deepEqual(row.marked, {
    at: '2026-01-01T10:00:00.500Z',
    list: ['2026-01-01T10:00:00.000Z', null],
    none: null
  });

  // 挂着 search_path 的 SQL 函数不会内联，批量写表时每一行都要切一次设置
  const plan = await server.rows(`EXPLAIN (VERBOSE, COSTS OFF) SELECT public.rx_utc_time(patch) FROM public.rx_change`);
  assert.doesNotMatch(JSON.stringify(plan), /rx_utc_time/);
});
