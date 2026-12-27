import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AMY, BEN, createServer, failure, id, lineOf, outcomes } from './supabase-change-log.testkit.mjs';
import {
  announced,
  assertSynced,
  downgradeScripts,
  everything,
  logContent,
  refusal,
  releasedPlatform,
  runBatch,
  upgradeScripts
} from './supabase-upgrade.testkit.mjs';

// 退回旧版推送（US-250，production/rx-change-log-downgrade.sql）：0.0.31 的库升级、用一阵、退回 0.0.31、再升级。

const released = await releasedPlatform('v0.0.31');
const skip = !released && 'git 里没有 v0.0.31 标签（浅克隆），旧库造不出来';

const tables = `
  CREATE TABLE notes (id uuid PRIMARY KEY, title text, body text);
  CREATE TABLE docs (id uuid PRIMARY KEY, title text, team text);
`;
const entities = { notes: 'Note', docs: 'Doc' };

const overrides = `
  CREATE OR REPLACE FUNCTION public.rx_caller_buckets() RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ SELECT ARRAY['public', 'team:east']::text[] $$;
`;
const serverOnly = `
  ALTER TABLE public.docs ADD rx_bucket text GENERATED ALWAYS AS ('team:' || team) STORED;
  SELECT public.rx_enable_sync_for_table('docs', 'public', 'Doc');
  ${overrides}
`;

describe('退回旧版，之后再升级', { skip }, () => {
  /** @type {import('./supabase-change-log.testkit.mjs').Server} */
  let server;
  let amy;
  let ben;
  let upgrade;
  let downgrade;
  /** 新版自己的函数：退回之后一个都不剩 */
  let added;

  const functions = async () => {
    const rows = await server.rows(
      `SELECT oid::regprocedure::text AS name FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1`
    );
    return rows.map(row => row.name);
  };
  const business = async () => [await server.table('notes'), await server.table('docs')];

  before(async () => {
    server = await createServer({ tables, serverOnly, entities, platform: released });
    amy = await server.device(AMY, 'amy-phone');
    ben = await server.device(BEN, 'ben-laptop');
    upgrade = await upgradeScripts({ overrides });
    downgrade = await downgradeScripts(released, { overrides });
    await amy.edit(
      ['notes', 'INSERT', id(1), { title: '一' }],
      ['notes', 'INSERT', id(2), { title: '二' }],
      ['docs', 'INSERT', id(1), { team: 'east' }]
    );
    await amy.push();
    added = await functions();
  });
  after(() => server?.close());

  test('没升级过的库，和还没换回旧版 02、04 的，都不退回', async () => {
    assert.match(await refusal(server.db, downgrade), /this database has not been upgraded/);

    // 升级之前推过、没等到答复的
    await amy.edit(
      ['notes', 'UPDATE', id(1), { title: '升级前改的' }],
      ['docs', 'UPDATE', id(1), { title: '升级前改的' }]
    );
    await amy.push({ lost: true });
    await runBatch(server.db, upgrade);
    added = (await functions()).filter(name => !added.includes(name));
    assert.match(
      await refusal(server.db, downgrade.slice(-2)),
      /run the previous versions of 02-rx-sync-functions\.sql and 04-rx-utils-functions\.sql first/
    );
  });

  test('业务表不变，日志一条不少，新版的函数一个不剩；设备接着拉', async () => {
    // 升级之后推过、没等到答复的：同一条记录的几步合成了一条日志
    const tablet = await server.device(BEN, 'ben-tablet');
    await tablet.edit(
      ['notes', 'INSERT', id(3), { title: '升级后加的' }],
      ['notes', 'UPDATE', id(3), { title: '又改了一次' }],
      ['notes', 'UPDATE', id(3), { body: '再改一次' }]
    );
    await tablet.push({ lost: true });
    await ben.pull();
    const [content, logs] = [await business(), await server.logs()];
    await runBatch(server.db, downgrade);
    assert.deepEqual(await business(), content);
    const kept = (await server.logs()).filter(log => log.namespace !== 'rx:void');
    assert.deepEqual(kept, logs);
    assert.deepEqual(
      (await functions()).filter(name => added.includes(name)),
      []
    );

    await server.db.exec(`UPDATE public.notes SET title = '别人后来改的' WHERE id IN ('${id(1)}', '${id(3)}')`);
    await ben.pull();
    await assertSynced(ben, 'notes');

    // 升级前、升级后没等到答复的，各自再推一遍：不盖别人后来的修改
    const mark = await server.mark();
    assert.deepEqual(outcomes(await amy.push()), { 1: 'applied' });
    assert.deepEqual(outcomes(await tablet.push()), { 3: 'applied' });
    const { 1: first, 3: third } = await server.table('notes');
    assert.deepEqual([first.title, third.title, third.body], ['别人后来改的', '别人后来改的', '再改一次']);
    assert.deepEqual(await server.logs(mark), []);
  });

  test('空记号没有内容，拉取不带它，只有推它的那个账号读得到', async () => {
    const voids = await server.rows(`SELECT * FROM public.rx_change WHERE namespace = 'rx:void' ORDER BY id`);
    assert.deepEqual(
      voids.map(log => [log.clientId, log.localId, log.entity, log.bucket]),
      [
        ['amy-phone', 1, 'Note', `rx:void:${AMY}`],
        ['amy-phone', 2, 'Note', `rx:void:${AMY}`],
        ['amy-phone', 4, 'Note', `rx:void:${AMY}`],
        ['ben-tablet', 2, 'Note', `rx:void:${BEN}`],
        ['ben-tablet', 3, 'Note', `rx:void:${BEN}`]
      ]
    );
    assert.ok(
      voids.every(log => [log.patch, log.inversePatch, log.beforeData, log.afterData].every(value => value === null))
    );
    const readable = user =>
      server.as(
        user,
        async tx =>
          (await tx.query(`SELECT "localId" FROM public.rx_change WHERE namespace = 'rx:void' ORDER BY id`)).rows
      );
    assert.deepEqual(await readable(AMY), [{ localId: 1 }, { localId: 2 }, { localId: 4 }]);
    assert.deepEqual(await readable(BEN), [{ localId: 2 }, { localId: 3 }]);
    assert.deepEqual(await readable(null), []);
  });

  test('退回期间照旧版推拉；再升级一次，日志又照业务表重做好', async () => {
    await amy.pull();
    await amy.edit(['notes', 'UPDATE', id(2), { body: '退回期间推的' }], ['notes', 'DELETE', id(1)]);
    await amy.push({ lost: true });
    await server.db.exec(
      `BEGIN; SET LOCAL rx.sync_enabled = 'false'; UPDATE public.notes SET title = '没记日志' WHERE id = '${id(2)}'; COMMIT;`
    );

    const content = await business();
    await runBatch(server.db, upgrade);
    assert.deepEqual(await business(), content);
    assert.deepEqual((await server.logs()).filter(log => log.entity === 'Note').map(lineOf), [
      'INSERT Note 2',
      'INSERT Note 3',
      'DELETE Note 1'
    ]);
    const [{ policies }] = await server.rows(
      `SELECT count(*)::int AS policies FROM pg_policies WHERE tablename = 'rx_change' AND policyname = 'rx_change_read_own_void'`
    );
    assert.equal(policies, 0);
    const fresh = await server.device(BEN);
    await fresh.pull();
    await assertSynced(fresh, 'notes');
    await ben.pull();
    await assertSynced(ben, 'notes');

    // 三个时候推过的都还认得出来，编号也还归原来的账号
    const mark = await server.mark();
    assert.equal((await amy.push()).changes, 0);
    await amy.edit(['notes', 'UPDATE', id(2), { body: '再升级之后' }]);
    await amy.push();
    assert.deepEqual(
      (await server.logs(mark)).map(log => [lineOf(log), log.clientId]),
      [['UPDATE Note 2', 'amy-phone']]
    );

    const settled = await everything(server.db);
    await runBatch(server.db, upgrade);
    assert.deepEqual(await everything(server.db), settled);
  });

  test('退回期间清空过日志：等于重建了远端，再升级时以前的回执不算数；清空前就有、现在没有了的记录照样写删除', async () => {
    await runBatch(server.db, downgrade);
    await server.db.exec('TRUNCATE public.rx_change');
    await runBatch(server.db, upgrade);
    assert.deepEqual(await server.rows('SELECT "localId" FROM public.rx_push_receipt'), []);
    // 改绑之后从头拉的设备，手里可能还有它
    assert.deepEqual((await logContent(server.db)).filter(log => log.entity === 'Note').map(lineOf), [
      'INSERT Note 2',
      'INSERT Note 3',
      'DELETE Note 1'
    ]);
  });
});

test('没跑退回脚本、直接换回旧版 02、04 用了一阵：再升级时那段时间的日志也重做', { skip }, async () => {
  const server = await createServer({ tables, serverOnly, entities, platform: released });
  try {
    const [, syncFunctions, utilsFunctions, grants] = released;
    const upgrade = await upgradeScripts({ overrides });
    const amy = await server.device(AMY, 'amy-phone');
    await amy.edit(['notes', 'INSERT', id(1), { title: '一' }], ['notes', 'INSERT', id(2), { title: '二' }]);
    await amy.push({ lost: true });
    await runBatch(server.db, upgrade);

    await runBatch(server.db, [syncFunctions, utilsFunctions, overrides, grants]);
    const tablet = await server.device(AMY, 'amy-tablet');
    await tablet.pull();
    await tablet.edit(['notes', 'UPDATE', id(2), { body: '换回去以后推的' }]);
    await tablet.push({ lost: true });
    await server.db.exec(`
      BEGIN; SET LOCAL rx.sync_enabled = 'false'; UPDATE public.notes SET title = '没记日志' WHERE id = '${id(1)}'; COMMIT;`);

    // 每台设备又要整份重拉一次，说一声
    assert.deepEqual(
      announced(await runBatch(server.db, upgrade)).filter(line => line.includes('once more')),
      [
        'NOTICE: rx: scripts of an earlier version have been run since the change log was rebuilt, it is rebuilt once more'
      ]
    );
    const fresh = await server.device(BEN);
    await fresh.pull();
    await assertSynced(fresh, 'notes');
    // 换回去之前和期间推过的，再推都认得出来
    const mark = await server.mark();
    for (const device of [amy, tablet]) assert.equal((await device.push()).changes, 0);
    assert.deepEqual(await server.logs(mark), []);

    const settled = await everything(server.db);
    await runBatch(server.db, upgrade);
    assert.deepEqual(await everything(server.db), settled);
  } finally {
    await server.close();
  }
});

test(
  '误跑了旧版的 02、04，又在这时给表加了分区：整条命令带着分区再跑一遍，推过没等到答复的仍认得出来',
  { skip },
  async () => {
    const server = await createServer({ tables, serverOnly, entities, platform: released });
    try {
      const [, syncFunctions, utilsFunctions, grants] = released;
      const amy = await server.device(AMY, 'amy-phone');
      await amy.edit(['notes', 'INSERT', id(1), { title: '一' }]);
      await amy.push();
      await runBatch(server.db, await upgradeScripts({ overrides }));
      await runBatch(server.db, [syncFunctions, utilsFunctions, overrides, grants]);
      await amy.edit(['notes', 'UPDATE', id(1), { title: '二' }], ['notes', 'UPDATE', id(1), { title: '三' }]);
      await amy.push({ lost: true });
      await server.db.exec(`UPDATE public.notes SET title = '别人后来改的'`);

      const bucket = `
      ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS rx_bucket text GENERATED ALWAYS AS ('team:east') STORED;
      SELECT public.rx_enable_sync_for_table('notes', 'public', 'Note');`;
      await runBatch(server.db, await upgradeScripts({ overrides: overrides + bucket }));
      assert.deepEqual(outcomes(await amy.push()), { 1: 'applied' });
      assert.equal((await server.table('notes'))[1].title, '别人后来改的');
    } finally {
      await server.close();
    }
  }
);

test(
  '只误跑了旧版的 02：推送停下，直接改表照旧记日志；整条命令再跑一遍，日志重做，设备都跟数据库一样',
  { skip },
  async () => {
    const server = await createServer({ tables, serverOnly, entities, platform: released });
    try {
      const upgrade = await upgradeScripts({ overrides });
      const amy = await server.device(AMY, 'amy-phone');
      await amy.edit(['notes', 'INSERT', id(1), { title: '一' }]);
      await amy.push();
      await runBatch(server.db, upgrade);
      await runBatch(server.db, [released[1], overrides]);
      await amy.edit(['notes', 'UPDATE', id(1), { body: '没推上去' }]);
      await failure('RX006', () => amy.push());
      await server.db.exec(`INSERT INTO public.notes VALUES ('${id(2)}', '直接写的')`);

      const said = announced(await runBatch(server.db, upgrade));
      assert.ok(
        said.some(line => line.includes('scripts of an earlier version have been run since the change log was rebuilt'))
      );
      assert.deepEqual(outcomes(await amy.push()), { 1: 'applied' });
      const fresh = await server.device(BEN);
      await fresh.pull();
      await assertSynced(fresh, 'notes');
      const settled = await everything(server.db);
      await runBatch(server.db, upgrade);
      assert.deepEqual(await everything(server.db), settled);
    } finally {
      await server.close();
    }
  }
);

test('升级、退回各两次：升级前推过、没等到答复的，再推仍认得出来，不盖别人后来的修改', { skip }, async () => {
  const server = await createServer({ tables, serverOnly, entities, platform: released });
  try {
    const upgrade = await upgradeScripts({ overrides });
    const downgrade = await downgradeScripts(released, { overrides });
    const amy = await server.device(AMY, 'amy-phone');
    await amy.edit(['notes', 'INSERT', id(1), { title: '一' }]);
    await amy.push();
    await amy.edit(['notes', 'UPDATE', id(1), { title: '甲改的' }]);
    await amy.push({ lost: true });
    await server.db.exec(`UPDATE public.notes SET title = '别人后来改的'`);
    for (const scripts of [upgrade, downgrade, upgrade, downgrade]) await runBatch(server.db, scripts);
    assert.deepEqual(
      await server.rows(
        `SELECT "localId", bucket FROM public.rx_change WHERE namespace = 'rx:void' ORDER BY "localId"`
      ),
      [1, 2].map(localId => ({ localId, bucket: `rx:void:${AMY}` }))
    );
    assert.deepEqual(outcomes(await amy.push()), { 1: 'applied' });
    assert.equal((await server.table('notes'))[1].title, '别人后来改的');
  } finally {
    await server.close();
  }
});

test('升级后又整份重做过一次再退回：一次推了几步、没等到答复的，每一步都认得出来', { skip }, async () => {
  const server = await createServer({ tables, serverOnly, entities, platform: released });
  try {
    await server.db.exec(`INSERT INTO public.notes VALUES ('${id(1)}', '一')`);
    const upgrade = await upgradeScripts({ overrides });
    await runBatch(server.db, upgrade);
    const amy = await server.device(AMY, 'amy-phone');
    await amy.pull();
    await amy.edit(['notes', 'UPDATE', id(1), { title: '二' }], ['notes', 'UPDATE', id(1), { title: '三' }]);
    await amy.push({ lost: true });
    await server.db.exec(`
      BEGIN; SET LOCAL rx.sync_enabled = 'false'; INSERT INTO public.notes VALUES ('${id(2)}', '没记日志'); COMMIT;`);
    assert.ok((await runBatch(server.db, upgrade)).some(line => line.includes('it is rebuilt once more')));
    await server.db.exec(`UPDATE public.notes SET title = '别人后来改的' WHERE id = '${id(1)}'`);

    await runBatch(server.db, await downgradeScripts(released, { overrides }));
    await amy.push();
    assert.equal((await server.table('notes'))[1].title, '别人后来改的');
  } finally {
    await server.close();
  }
});

test('退回脚本自己跑：先要换回旧版的 02、04', { skip }, async () => {
  const server = await createServer({ tables, entities });
  try {
    const downgrade = await downgradeScripts(released);
    const refused = await failure('P0001', () => server.db.exec(downgrade[3]));
    assert.match(refused.message, /run the previous versions of/);
  } finally {
    await server.close();
  }
});
