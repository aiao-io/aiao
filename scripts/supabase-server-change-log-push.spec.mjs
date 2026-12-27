import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import {
  AMY,
  BEN,
  createServer,
  failure,
  id,
  lineOf,
  outcomes,
  payloadOf,
  sourceChange,
  sqlFile
} from './supabase-change-log.testkit.mjs';

// 推送的变更日志由服务端按真正落库的行来写（US-250）：这一份管重推与回执、客户端编号、推送内容与登记的核对、
// 客户端角色的权限，以及 02 与 04 要配套。

const tables = `
  CREATE TABLE tasks (id uuid PRIMARY KEY, title text, body text, status text);
  CREATE TABLE plain (id uuid PRIMARY KEY, title text);
  CREATE TABLE rooms (id uuid PRIMARY KEY, title text, rx_bucket text NOT NULL);
  CREATE TABLE folders (id uuid PRIMARY KEY, title text);
  CREATE TABLE files (id uuid PRIMARY KEY, title text, "folderId" uuid REFERENCES folders ON DELETE CASCADE);
`;

const entities = { tasks: 'Task', rooms: 'Room', folders: 'Folder', files: 'File' };

const serverOnly = `
  -- 文件夹与文件有分区，分区列由数据库算，设备上没有。加上这一列之后要再登记一次
  ALTER TABLE public.folders ADD rx_bucket text GENERATED ALWAYS AS ('public') STORED;
  ALTER TABLE public.files ADD rx_bucket text GENERATED ALWAYS AS ('public') STORED;
  SELECT public.rx_enable_sync_for_table('folders', 'public', 'Folder'), public.rx_enable_sync_for_table('files', 'public', 'File');

  GRANT SELECT, INSERT, UPDATE, DELETE ON public.plain TO authenticated;
  CREATE OR REPLACE FUNCTION public.rx_caller_buckets() RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT ARRAY['public', 'room:east']::text[]
  $$;
`;

/** @type {import('./supabase-change-log.testkit.mjs').Server} */
let server;

before(async () => {
  server = await createServer({ tables, serverOnly, entities });
});
after(() => server.close());

/** 一台设备刚做完首次同步 */
const synced = async user => {
  const device = await server.device(user);
  await device.restore();
  return device;
};

/** 一批新建：推送的载荷与源变更 */
const creating = (table, entity, rows, more = {}) => ({
  upserts: [{ schema: 'public', table, data: rows }],
  changes: rows.map((row, index) =>
    sourceChange({ entity, table, entityId: row.id, patch: row, clientId: 'crafted', localId: index + 1, ...more })
  )
});

test('答复没收到、照原样再推一次：数据和日志都不再写，答复还是同一批日志号', async () => {
  const amy = await server.device(AMY);
  const mark = await server.mark();
  await amy.edit(['tasks', 'INSERT', id(1), { title: '一' }], ['tasks', 'UPDATE', id(1), { title: '二' }]);
  const first = await amy.push({ lost: true });
  const again = await amy.push();
  assert.equal(first.changes, 1);
  assert.equal(again.changes, 0);
  assert.deepEqual(outcomes(again), { 1: 'applied' });
  assert.deepEqual(again.change_id_mapping, first.change_id_mapping);
  assert.deepEqual((await server.logs(mark)).map(lineOf), ['INSERT Task 1']);

  // 每条源变更一个回执，记着它是哪类操作、哪条记录
  const receipts = await server.rows(
    `SELECT "ownerId", "localId", type, "entityId", "changeId" FROM public.rx_push_receipt WHERE "changeId" > $1 ORDER BY "localId"`,
    [mark]
  );
  const [{ id: changeId }] = await server.logs(mark);
  assert.deepEqual(receipts, [
    { ownerId: AMY, localId: 1, type: 'INSERT', entityId: id(1), changeId },
    { ownerId: AMY, localId: 2, type: 'UPDATE', entityId: id(1), changeId }
  ]);
});

test('答复没收到，别人随后改过同一条，本机再改一列后重推：只写新改的那一列', async () => {
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await amy.edit(['tasks', 'INSERT', id(2), { title: '零', body: '零', status: '零' }]);
  await amy.push();
  await amy.edit(['tasks', 'UPDATE', id(2), { title: '甲' }]);
  await amy.push({ lost: true });
  await ben.pull();
  await ben.edit(['tasks', 'UPDATE', id(2), { title: '乙', body: '乙' }]);
  await ben.push();
  const mark = await server.mark();
  await amy.edit(['tasks', 'UPDATE', id(2), { status: '甲' }]);
  assert.deepEqual(outcomes(await amy.push()), { 2: 'applied' });
  assert.deepEqual((await server.table('tasks'))[2], { id: id(2), title: '乙', body: '乙', status: '甲' });
  assert.deepEqual(
    (await server.logs(mark)).map(log => log.patch),
    [{ status: '甲' }]
  );
  for (const device of [amy, ben]) {
    await device.pull();
    assert.deepEqual((await device.table('tasks'))[2], (await server.table('tasks'))[2]);
  }
});

test('答复没收到，记录随后被别人删了：重推时报已经不在，不会重新建出来', async () => {
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await amy.edit(['tasks', 'INSERT', id(3), { title: '一' }]);
  await amy.push({ lost: true });
  await ben.pull();
  await ben.edit(['tasks', 'DELETE', id(3)]);
  await ben.push();
  const mark = await server.mark();
  await amy.edit(['tasks', 'UPDATE', id(3), { title: '二' }]);
  assert.deepEqual(outcomes(await amy.push()), { 3: 'gone' });
  assert.equal((await server.table('tasks'))[3], undefined);
  assert.deepEqual(await server.logs(mark), []);
});

for (const receipts of [true, false]) {
  const base = receipts ? 100 : 110;
  const [folder, moved, removed, added] = [1, 2, 3, 4].map(n => id(base + n));

  test(`有分区的表，两台设备先后删掉同一条：后推的那台也成功，同一批里别的照写，之后还能接着推（p_receipts ${receipts}）`, async () => {
    await server.db.exec(`
      INSERT INTO public.folders (id, title) VALUES ('${folder}', '新的'), ('${id(base)}', '旧的');
      INSERT INTO public.files (id, title, "folderId") VALUES ('${moved}', '一', '${id(base)}'), ('${removed}', '二', '${folder}');
    `);
    const [amy, ben] = [await synced(AMY), await synced(BEN)];
    await amy.edit(['files', 'DELETE', removed]);
    await amy.push({ receipts });
    const mark = await server.mark();
    await ben.edit(['files', 'DELETE', removed], ['files', 'INSERT', added, { title: '三', folderId: folder }]);
    const result = await ben.push({ receipts });
    // 已经不在的那条没有日志，两条源变更都有回执
    assert.deepEqual((await server.logs(mark)).map(lineOf), [`INSERT File ${base + 4}`]);
    assert.deepEqual(result.change_id_mapping.map(entry => entry.localId).sort(), [1, 2]);
    await ben.edit(['files', 'UPDATE', added, { title: '三改' }]);
    await ben.push({ receipts });
    assert.equal((await server.table('files'))[base + 4].title, '三改');
  });

  test(`有分区的表，两台设备都把子记录移走、再删掉同一条旧的父记录：后推的那台也成功（p_receipts ${receipts}）`, async () => {
    const [amy, ben] = [await synced(AMY), await synced(BEN)];
    for (const device of [amy, ben]) {
      await device.edit(['files', 'UPDATE', moved, { folderId: folder }], ['folders', 'DELETE', id(base)]);
    }
    await amy.push({ receipts });
    const mark = await server.mark();
    const result = await ben.push({ receipts });
    assert.deepEqual(await server.logs(mark), []);
    assert.deepEqual(result.change_id_mapping.map(entry => entry.localId).sort(), [1, 2]);
    await ben.edit(['files', 'UPDATE', moved, { title: '一改' }]);
    await ben.push({ receipts });
    const row = (await server.table('files'))[base + 2];
    assert.deepEqual([row.title, row.folderId], ['一改', folder]);
  });
}

test('同一台设备换了账号继续推：两个账号推的都入库；编号归先用它推送的账号，后一个账号的日志只带本地序号', async () => {
  const amy = await server.device(AMY, 'shared-client');
  const ben = await server.device(BEN, 'shared-client');
  const other = await server.device(BEN);
  await other.restore();
  const mark = await server.mark();
  await amy.edit(['tasks', 'INSERT', id(10), { title: '甲' }]);
  await amy.push();
  // 后一个账号的本地序号盖过前一个账号接下来要用的
  const later = [20, 21, 22, 23];
  await ben.edit(...later.map(n => ['tasks', 'INSERT', id(n), { title: '乙' }]));
  assert.deepEqual(outcomes(await ben.push()), Object.fromEntries(later.map(n => [n, 'applied'])));
  await amy.edit(['tasks', 'UPDATE', id(10), { title: '丙' }], ['tasks', 'INSERT', id(11), { title: '丙' }]);
  assert.deepEqual(outcomes(await amy.push()), { 10: 'applied', 11: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => [lineOf(log), log.clientId, log.localId]),
    [
      ['INSERT Task 10', 'shared-client', 1],
      // 推的那台靠本地序号和推送的答复认出是自己写的；认不出，同一页里别人的删除会和它抵消，这一行就删不掉了
      ...later.map((n, index) => [`INSERT Task ${n}`, null, index + 1]),
      ['UPDATE Task 10', 'shared-client', 2],
      ['INSERT Task 11', 'shared-client', 3]
    ]
  );
  assert.deepEqual(
    (await server.history(mark)).map(entry => [entry.clientId, entry.localId]),
    logs.map(log => [log.clientId, log.localId])
  );
  // 先用编号的那台收得到后一个账号写的，别的设备都收得到
  const rows = await server.table('tasks');
  await amy.pull();
  assert.deepEqual(await other.pull().then(() => other.table('tasks')), rows);
  for (const n of [10, 11, ...later]) assert.deepEqual((await amy.table('tasks'))[n], rows[n]);
});

test('一批改动全部被拒：日志、回执、客户端编号都不留；有写成的才记下它的编号', async () => {
  const mark = await server.mark();
  const receipts = () => server.rows('SELECT "localId", "entityId" FROM public.rx_push_receipt ORDER BY 1, 2');
  const clients = () =>
    server.rows(`SELECT "clientId" FROM public.rx_push_client WHERE "clientId" LIKE 'each-%' ORDER BY 1`);
  const known = await receipts();
  // 每条源变更各带一个编号。记录都不在，修改全部被拒
  const change = (type, n) =>
    sourceChange({
      type,
      entity: 'Task',
      table: 'tasks',
      entityId: id(n),
      patch: { title: '改' },
      clientId: `each-${n}`,
      localId: n
    });
  const refused = [91, 92, 93].map(n => change('UPDATE', n));
  const push = changes => server.call(AMY, { ...payloadOf(changes), changes });
  assert.deepEqual(outcomes(await push(refused)), { 91: 'gone', 92: 'gone', 93: 'gone' });
  assert.deepEqual([await server.logs(mark), await receipts(), await clients()], [[], known, []]);

  assert.deepEqual(outcomes(await push([...refused, change('INSERT', 94)])), {
    91: 'gone',
    92: 'gone',
    93: 'gone',
    94: 'applied'
  });
  assert.deepEqual(
    (await server.logs(mark)).map(log => [lineOf(log), log.clientId]),
    [['INSERT Task 94', 'each-94']]
  );
  assert.deepEqual(await clients(), [{ clientId: 'each-94' }]);
});

test('源变更没带编辑时间：客户端编号与内容都一样才算重推；连客户端编号也没有的，每次都照写，不留回执', async () => {
  const mark = await server.mark();
  const change = (type, patch, clientId = 'crafted') => [
    sourceChange({
      entity: 'Task',
      table: 'tasks',
      entityId: id(95),
      type,
      patch,
      clientId,
      localId: 1,
      createdAt: undefined
    })
  ];
  const push = changes => server.call(AMY, { ...payloadOf(changes), changes });
  const title = async () => (await server.table('tasks'))[95].title;
  const direct = value => server.db.exec(`UPDATE public.tasks SET title = '${value}' WHERE id = '${id(95)}'`);

  // 编号一样、内容不同：各写各的
  await push(change('INSERT', { title: '一' }));
  const edited = change('UPDATE', { title: '二' });
  const result = await push(edited);
  assert.deepEqual(outcomes(result), { 95: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(logs.map(lineOf), ['INSERT Task 95', 'UPDATE Task 95']);
  assert.deepEqual(result.change_id_mapping, [{ localId: 1, remoteId: logs[1].id }]);

  // 原样重推：不盖别人后来的修改，答复还是第一次的日志号
  await direct('别人后来改的');
  assert.deepEqual((await push(edited)).change_id_mapping, result.change_id_mapping);
  assert.equal(await title(), '别人后来改的');

  const receipts = `SELECT count(*)::int AS n FROM public.rx_push_receipt WHERE "entityId" = '${id(95)}'`;
  assert.deepEqual(await server.rows(receipts), [{ n: 2 }]);
  const unnamed = change('UPDATE', { title: '三' }, null);
  await push(unnamed);
  await direct('又被改了');
  await push(unnamed);
  assert.equal(await title(), '三');
  assert.deepEqual(await server.rows(receipts), [{ n: 2 }]);
});

test('别人先改过同一列、自己还没拉到就接连推了两次：同步之后两台设备都等于数据库', async () => {
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await amy.edit(['tasks', 'INSERT', id(25), { title: '零', body: '零' }]);
  await amy.push();
  await ben.pull();
  await ben.edit(['tasks', 'UPDATE', id(25), { title: '乙', body: '乙' }]);
  await ben.push();
  for (const title of ['甲', '甲甲']) {
    await amy.edit(['tasks', 'UPDATE', id(25), { title }]);
    await amy.push();
  }
  const row = (await server.table('tasks'))[25];
  assert.deepEqual([row.title, row.body], ['甲甲', '乙']);
  for (const device of [amy, ben]) {
    await device.pull();
    assert.deepEqual((await device.table('tasks'))[25], row);
  }
});

test('清空过本地库的设备沿用旧编号、本地序号从头数：全部入库，不会当成推过的', async () => {
  const before = await server.device(AMY, 'kept-client');
  await before.edit(['tasks', 'INSERT', id(30), { title: '清空之前' }]);
  await before.push();
  const mark = await server.mark();
  const after = await server.device(AMY, 'kept-client');
  await after.edit(
    ['tasks', 'INSERT', id(31), { title: '清空之后' }],
    ['tasks', 'INSERT', id(32), { title: '清空之后' }]
  );
  assert.deepEqual(outcomes(await after.push()), { 31: 'applied', 32: 'applied' });
  const logs = await server.logs(mark);
  assert.deepEqual(logs.map(lineOf), ['INSERT Task 31', 'INSERT Task 32']);
  // 日志上的（编号，本地序号）不重复：1 号已经有了，这条就只带本地序号
  assert.deepEqual(
    logs.map(log => [log.clientId, log.localId]),
    [
      [null, 1],
      ['kept-client', 2]
    ]
  );
});

test('服务端清空了日志表、设备重新认定之后：推过的再推照样入库', async () => {
  const amy = await server.device(AMY);
  await amy.edit(['tasks', 'INSERT', id(33), { title: '一' }]);
  await amy.push({ lost: true });
  await server.db.exec(`
    BEGIN;
    SET LOCAL rx.sync_enabled = 'false';
    DELETE FROM public.tasks;
    TRUNCATE public.rx_change;
    COMMIT;
  `);
  assert.deepEqual(await server.rows(`SELECT * FROM public.rx_push_receipt`), []);
  await amy.edit(['tasks', 'UPDATE', id(33), { title: '二' }]);
  assert.deepEqual(outcomes(await amy.push()), { 33: 'applied' });
  assert.equal((await server.table('tasks'))[33].title, '二');
  assert.deepEqual((await server.logs()).map(lineOf), ['INSERT Task 33']);
});

test('推送内容跟表的登记对不上：整批不写，报错说出表名、列名与处理办法', async () => {
  const mark = await server.mark();
  const rejected = async (payload, { reason, column }, message, hint) => {
    const error = await failure('RX002', () => server.call(AMY, payload));
    assert.equal(error.message, `rx: push integrity violation (${reason}): ${message}`);
    assert.match(error.hint, hint);
    const detail = JSON.parse(error.detail);
    assert.deepEqual([detail.reason, detail.column], [reason, column]);
  };
  const good = creating('tasks', 'Task', [{ id: id(40), title: '同一批里没问题的' }]);

  const unregistered = creating('plain', 'Plain', [{ id: id(41), title: '一' }]);
  await rejected(
    { upserts: [...good.upserts, ...unregistered.upserts], changes: [...good.changes, ...unregistered.changes] },
    { reason: 'unregistered_table' },
    `public.plain id=${id(41)}`,
    /upgrade script/
  );
  await rejected(
    creating('tasks', 'Task', [{ id: id(42), title: '一', 'due on': '2027-01-01', priority: 1 }]),
    { reason: 'unknown_column', column: 'due on' },
    `public.tasks."due on" id=${id(42)}`,
    /upgrade script/
  );
  const upper = 'ABCDEF00-1111-4111-8111-111111111111';
  await rejected(
    creating('tasks', 'Task', [{ id: upper, title: '一' }]),
    { reason: 'uppercase_id' },
    `public.tasks id=${upper}`,
    /lower case/
  );
  await rejected(
    creating('tasks', 'Todo', [{ id: id(43), title: '一' }]),
    { reason: 'entity_mismatch' },
    `public.tasks id=${id(43)}`,
    /rx_enable_sync_for_table/
  );

  assert.deepEqual(await server.logs(mark), []);
  assert.deepEqual(await server.table('plain'), {});
  for (const n of [40, 42, 43]) assert.equal((await server.table('tasks'))[n], undefined);

  // 没关系的表照推；登记好、补上列之后，原来的推送原样就能过
  assert.deepEqual(outcomes(await server.call(AMY, good)), { 40: 'applied' });
  await server.db.exec(`
    SELECT public.rx_enable_sync_for_table('plain', 'public', 'Plain');
    ALTER TABLE public.tasks ADD priority integer;
  `);
  assert.deepEqual(outcomes(await server.call(AMY, unregistered)), { 41: 'applied' });
  const typed = creating('tasks', 'Task', [{ id: id(42), title: '一', priority: 1 }]);
  assert.deepEqual(outcomes(await server.call(AMY, typed)), { 42: 'applied' });
});

test('表里没有的列，值是空的不算；不带日志的直接写照旧不查列', async () => {
  const empty = creating('tasks', 'Task', [{ id: id(45), title: '一', later: null }]);
  assert.deepEqual(outcomes(await server.call(AMY, empty)), { 45: 'applied' });
  const { upserts } = creating('tasks', 'Task', [{ id: id(46), title: '二', later: 1 }]);
  await server.call(AMY, { upserts, direct: true });
  assert.equal((await server.table('tasks'))[46].title, '二');
});

test('源变更的类型只有新增、修改、删除；直接写不能带源变更。不对的整批不收，往哪个分支推都一样', async () => {
  const mark = await server.mark();
  const receipts = () => server.rows('SELECT "localId", "entityId", type FROM public.rx_push_receipt ORDER BY 1, 2');
  const known = await receipts();
  const { upserts, changes } = creating('tasks', 'Task', [{ id: id(47), title: '一' }]);
  const reasons = [];
  for (const branchId of ['main', 'feature-odd']) {
    const second = { ...changes[0], localId: 2, branchId };
    for (const type of ['TOUCH', 'update', undefined]) {
      const error = await failure('RX002', () =>
        server.call(AMY, { upserts, changes: [...changes, { ...second, type }] })
      );
      reasons.push(JSON.parse(error.detail).reason);
    }
    const error = await failure('RX002', () => server.call(AMY, { upserts, changes: [second], direct: true }));
    reasons.push(JSON.parse(error.detail).reason);
  }
  const each = ['unknown_type', 'unknown_type', 'unknown_type', 'explicit_log_in_trigger_mode'];
  assert.deepEqual(reasons, [...each, ...each]);
  assert.deepEqual([await server.logs(mark), await receipts()], [[], known]);
  assert.equal((await server.table('tasks'))[47], undefined);
});

test('往分支推：分区是自己可读的才收，业务表不变；编号是别的账号先用的，日志只带本地序号', async () => {
  await server.db.exec(
    `INSERT INTO public.rooms VALUES ('${id(50)}', '东', 'room:east'), ('${id(51)}', '北', 'room:north')`
  );
  const mark = await server.mark();
  const onBranch = (n, localId) => ({
    changes: [
      sourceChange({
        ...{ entity: 'Room', table: 'rooms', entityId: id(n), type: 'UPDATE', patch: { title: '改' } },
        ...{ branchId: 'feature-room', clientId: 'branch-client', localId }
      })
    ]
  });
  await failure('42501', () => server.call(AMY, onBranch(51, 1)));
  await server.call(AMY, onBranch(50, 2));
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => [lineOf(log), log.branchId, log.bucket]),
    [['UPDATE Room 50', 'feature-room', 'room:east']]
  );
  assert.equal((await server.table('rooms'))[50].title, '东');

  const borrowed = await server.mark();
  const own = { branchId: 'feature-ben', clientId: 'branch-client', localId: 3 };
  await server.call(BEN, {
    changes: [
      sourceChange({ entity: 'Task', table: 'tasks', entityId: id(52), patch: { id: id(52), title: '甲' }, ...own })
    ]
  });
  assert.deepEqual(
    (await server.logs(borrowed)).map(log => [lineOf(log), log.branchId, log.clientId, log.localId]),
    [['INSERT Task 52', 'feature-ben', null, 3]]
  );
});

test('客户端角色：没登录的推不了；日志只由服务端写，相关的表读写都不开放，写日志的函数不能单独调用', async () => {
  await failure('42501', () => server.call(null, creating('tasks', 'Task', [{ id: id(60), title: '一' }])));
  for (const user of [AMY, null]) {
    await failure('42501', () =>
      server.as(user, tx => tx.query(`INSERT INTO public.rx_change (type) VALUES ('INSERT')`))
    );
    for (const table of ['rx_change_pending', 'rx_push_receipt', 'rx_push_client', 'rx_change_before_rebuild']) {
      for (const sql of [
        `SELECT * FROM public.${table}`,
        `INSERT INTO public.${table} DEFAULT VALUES`,
        `DELETE FROM public.${table}`
      ]) {
        await failure('42501', () => server.as(user, tx => tx.query(sql)));
      }
    }
  }
  await failure('42501', () =>
    server.as(AMY, tx => tx.query(`SELECT public.rx_finish_push('[]', '{}', '[]', '{}', true)`))
  );
  const allowed = await server.rows(`
    SELECT role.name AS role, proc.proname::text AS name
    FROM pg_catalog.pg_proc AS proc, (VALUES ('anon'), ('authenticated')) AS role(name)
    WHERE proc.pronamespace = 'public'::regnamespace AND has_function_privilege(role.name, proc.oid, 'EXECUTE')
      AND proc.proname IN (
        'rx_log_row_change', 'rx_merge_pending_changes', 'rx_walk_needs', 'rx_order_by_needs', 'rx_order_pending_changes', 'rx_compare_pushed_rows',
        'rx_write_changes', 'rx_push_requests', 'rx_insert_branch_changes', 'rx_hidden_columns', 'rx_push_owner',
        'rx_change_fingerprint', 'rx_unique_values'
      )
  `);
  assert.deepEqual(allowed, []);
  const secured = await server.rows(`
    SELECT count(*)::int AS n FROM pg_catalog.pg_class
    WHERE relnamespace = 'public'::regnamespace AND relrowsecurity
      AND relname IN ('rx_change_pending', 'rx_push_receipt', 'rx_push_client', 'rx_change_before_rebuild')
  `);
  assert.equal(secured[0].n, 4);
});

// 要写的行从 JSON 里展开，规划器只能猜行数，代价估得很高。开着即时编译的话，推一条也要先编译上百毫秒到几秒
test('推送期间不做即时编译，推完恢复原样', async () => {
  await server.db.exec(`
    CREATE TABLE public.seen_settings (jit text);
    CREATE FUNCTION public.note_settings() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN
      INSERT INTO public.seen_settings VALUES (current_setting('jit'));
      RETURN NULL;
    END $$;
    CREATE TRIGGER note_settings AFTER INSERT ON public.tasks EXECUTE FUNCTION public.note_settings();
    SET jit = on;
  `);
  try {
    const amy = await server.device(AMY);
    await amy.edit(['tasks', 'INSERT', id(301), { title: '一' }]);
    assert.deepEqual(outcomes(await amy.push()), { 301: 'applied' });
    assert.deepEqual(await server.rows('SELECT DISTINCT jit FROM public.seen_settings'), [{ jit: 'off' }]);
    assert.deepEqual(await server.rows('SHOW jit'), [{ jit: 'on' }]);
  } finally {
    await server.db.exec(`
      DROP TRIGGER note_settings ON public.tasks;
      DROP FUNCTION public.note_settings();
      DROP TABLE public.seen_settings;
      RESET jit;
    `);
  }
});

// 库里的表越多，系统目录越长。跟它连接的查询用不上索引，每推一次都要从头扫到尾
test('推一次不把系统目录从头扫到尾：表再多，推送也不变慢', async t => {
  const own = await createServer({
    // 外键、几种唯一索引与排他约束都有：排先后时要看它们各用到哪几列
    tables: `
      CREATE TABLE shelves (id uuid PRIMARY KEY, title text NOT NULL UNIQUE);
      CREATE TABLE books (
        id uuid PRIMARY KEY, title text, code text UNIQUE, "shelfId" uuid REFERENCES shelves, "fromAt" integer, "toAt" integer,
        EXCLUDE USING gist (int4range("fromAt", "toAt") WITH &&)
      );
      CREATE UNIQUE INDEX ON books ("shelfId", lower(title)) WHERE title IS NOT NULL`,
    entities: { shelves: 'Shelf', books: 'Book' }
  });
  t.after(() => own.close());
  await own.db.exec('ANALYZE');
  const { upserts, changes } = creating('books', 'Book', [
    { id: id(310), title: '甲', code: 'a', fromAt: 1, toAt: 2 },
    { id: id(311), title: '乙', code: 'b', fromAt: 3, toAt: 4 }
  ]);
  const scans = await own.as(AMY, async tx => {
    await tx.query(`SELECT public.rx_mutations(p_upserts => $1::jsonb, p_changes => $2::jsonb, p_skip_sync => true)`, [
      JSON.stringify(upserts),
      JSON.stringify(changes)
    ]);
    // 这张视图只数当前事务里的。只看最长的两张：很短的那些，规划器本来就会挑从头扫
    return (
      await tx.query(`SELECT relname AS name, seq_scan::integer AS n FROM pg_stat_xact_sys_tables
        WHERE relname IN ('pg_attribute', 'pg_depend') AND seq_scan > 0`)
    ).rows;
  });
  assert.deepEqual(scans, []);
});

// 按记录找日志的地方，日志表上还有别的索引可用。没有统计信息时规划器估不准哪个好，挑错了，每条记录都把整张日志翻一遍
test('日志表还没有统计信息：推送、按条件拉取找一条记录以前的日志，只看它自己的', async t => {
  const own = await createServer({
    tables: `CREATE TABLE notes (id uuid PRIMARY KEY, title text, color text, seen integer NOT NULL DEFAULT 0);`,
    entities: { notes: 'Note' },
    serverOnly: `
      -- 有新的，就把第一条的计数加一
      CREATE FUNCTION public.count_notes() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE public.notes SET seen = seen + 1 WHERE id = '${id(1)}';
        RETURN NULL;
      END $$;`
  });
  t.after(() => own.close());
  await own.db.exec(`
    INSERT INTO public.notes (id, title) SELECT (lpad(n::text, 8, '0') || '-1111-4111-8111-111111111111')::uuid, '旧的' FROM generate_series(1, 3000) AS n;
    CREATE TRIGGER count_notes AFTER INSERT ON public.notes FOR EACH ROW EXECUTE FUNCTION public.count_notes()`);
  assert.deepEqual(await own.rows(`SELECT count(*)::int AS n FROM pg_stats WHERE tablename = 'rx_change'`), [{ n: 0 }]);
  const mark = await own.mark();
  const { upserts, changes } = creating('notes', 'Note', [{ id: id(4000), title: '新的', seen: 0 }]);
  const edited = sourceChange({
    entity: 'Note',
    table: 'notes',
    type: 'UPDATE',
    entityId: id(2),
    patch: { title: '改过' },
    inversePatch: { title: '旧的' },
    clientId: 'c1',
    localId: 90
  });
  const read = await own.as(AMY, async tx => {
    await tx.query(
      `SELECT public.rx_mutations(p_upserts => $1::jsonb, p_updates => $2::jsonb, p_changes => $3::jsonb, p_skip_sync => true)`,
      [
        JSON.stringify(upserts),
        JSON.stringify([{ table: 'notes', data: [{ id: id(2), title: '改过' }] }]),
        JSON.stringify([...changes, edited])
      ]
    );
    const pushed = await tx.query(`SELECT * FROM public.rx_pull_changes($1, 100, 'public', 'Note', 'main', $2)`, [
      mark,
      JSON.stringify({ combinator: 'and', rules: [{ field: 'seen', operator: '>', value: 0 }] })
    ]);
    assert.deepEqual(pushed.rows.map(lineOf), ['INSERT Note 1']);
    // 这张视图只数当前事务里的
    return (
      await tx.query(
        `SELECT (seq_tup_read + idx_tup_fetch)::integer AS n FROM pg_stat_xact_user_tables WHERE relname = 'rx_change'`
      )
    ).rows;
  });
  assert.ok(read[0].n < 100, `读了 ${read[0].n} 条日志`);
});

// 反复自动保存的笔记、触发器维护的计数，一条记录的日志会越积越多。每推一次都从头翻，就越推越慢
test('整个列表往后挪一格，占着位置的都排在后面：重试的次数跟着条数涨，不按平方涨', async t => {
  const own = await createServer({
    tables: 'CREATE TABLE stops (id uuid PRIMARY KEY, place integer NOT NULL UNIQUE)',
    // 每写一行就取一个号，写失败退回去也不还：最后的号就是一共试过几行
    serverOnly: `
      CREATE SEQUENCE public.tries;
      CREATE FUNCTION public.count_try() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
      BEGIN PERFORM nextval('public.tries'); RETURN NEW; END $$;
      CREATE TRIGGER count_try BEFORE UPDATE ON public.stops FOR EACH ROW EXECUTE FUNCTION public.count_try();`,
    entities: { stops: 'Stop' }
  });
  t.after(() => own.close());
  const count = 40;
  await own.db.exec(
    `INSERT INTO public.stops SELECT ('0000' || to_char(n, 'FM0000') || '${id(0).slice(8)}')::uuid, n FROM generate_series(1, ${count}) AS n`
  );
  const [amy, ben] = [await own.device(AMY), await own.device(BEN)];
  for (const device of [amy, ben]) await device.restore();
  const places = Array.from({ length: count }, (_, index) => index + 1);
  // 本机也逐行查重：先都挪到负数，再从头放回去。折叠成一条之后，每一条要的位置都还被后一条占着
  await amy.edit(
    ...places.map(n => ['stops', 'UPDATE', id(n), { place: -n }]),
    ...places.map(n => ['stops', 'UPDATE', id(n), { place: n + 1 }])
  );
  await amy.push();
  const [{ tries }] = await own.rows('SELECT last_value::int AS tries FROM public.tries');
  assert.ok(tries <= 4 * count, `${count} 条一共写了 ${tries} 次`);
  await ben.pull();
  assert.deepEqual(await ben.table('stops'), await own.table('stops'));
  assert.deepEqual(await amy.table('stops'), await own.table('stops'));
});

test('外键成环、封面先写空再补，又有两次接力改名：能写的一遍里都写上，补封面时它已经在了', async t => {
  const own = await createServer({
    tables: `
      CREATE TABLE albums (id uuid PRIMARY KEY, name text UNIQUE, "parentId" uuid REFERENCES albums ON DELETE SET NULL, "coverId" uuid);
      CREATE TABLE photos (id uuid PRIMARY KEY, title text, "albumId" uuid REFERENCES albums ON DELETE SET NULL);
      ALTER TABLE albums ADD FOREIGN KEY ("coverId") REFERENCES photos ON DELETE SET NULL`,
    entities: { albums: 'Album', photos: 'Photo' }
  });
  t.after(() => own.close());
  await own.db.exec(`INSERT INTO public.albums VALUES ('${id(1)}', '春', NULL, NULL), ('${id(2)}', '夏', NULL, NULL)`);
  const [amy, ben] = [await own.device(AMY), await own.device(BEN)];
  for (const device of [amy, ben]) await device.restore();
  // 新的「春」等旧的改名，新的「夏」也等；旧的「春」要挪进新的「夏」里，得再等一遍
  await amy.edit(
    ['albums', 'UPDATE', id(2), { name: '夏（旧）' }],
    ['albums', 'INSERT', id(3), { name: '夏' }],
    ['albums', 'INSERT', id(4), { name: '海边', parentId: id(3) }],
    ['photos', 'INSERT', id(5), { title: '浪', albumId: id(4) }],
    ['albums', 'UPDATE', id(3), { coverId: id(5) }],
    ['albums', 'UPDATE', id(1), { name: '春（旧）', parentId: id(3) }],
    ['albums', 'INSERT', id(6), { name: '春' }]
  );
  await amy.push({ deferred: [{ schema: 'public', table: 'albums', column: 'coverId' }] });
  for (const device of [amy, ben]) {
    await device.pull();
    for (const table of ['albums', 'photos']) assert.deepEqual(await device.table(table), await own.table(table));
  }
  assert.equal((await own.table('albums'))[3].coverId, id(5));
});

test('一条记录的日志有几千条：再推它、数据库顺带改它、按条件拉它，都只看最近的；日志表有没有统计信息都一样', async t => {
  const own = await createServer({
    tables: `CREATE TABLE notes (id uuid PRIMARY KEY, title text, seen integer NOT NULL DEFAULT 0);`,
    entities: { notes: 'Note' },
    serverOnly: `
      -- 标题最多留三个字
      CREATE FUNCTION public.cut_note() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.title := left(NEW.title, 3); RETURN NEW; END $$;
      CREATE TRIGGER cut_note BEFORE INSERT OR UPDATE ON public.notes FOR EACH ROW EXECUTE FUNCTION public.cut_note();
      -- 有新的，就把第一条的计数加一
      CREATE FUNCTION public.count_notes() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE public.notes SET seen = seen + 1 WHERE id = '${id(1)}';
        RETURN NULL;
      END $$;
      CREATE TRIGGER count_notes AFTER INSERT ON public.notes FOR EACH ROW EXECUTE FUNCTION public.count_notes();`
  });
  t.after(() => own.close());
  const amy = await own.device(AMY);
  for (const n of [1, 2]) {
    await amy.edit(['notes', 'INSERT', id(n), { title: 'A', seen: 0 }]);
    await amy.push();
  }
  await amy.pull();
  await amy.edit(['notes', 'UPDATE', id(2), { title: 'Banana' }]);
  await amy.push();
  // 照这几条修改抄出三千份更早的
  await own.db.exec(`
    WITH edited AS (DELETE FROM public.rx_change WHERE type = 'UPDATE' RETURNING *)
    INSERT INTO public.rx_change (
      namespace, entity, "entityId", type, patch, "inversePatch", "branchId", "beforeData", "afterData", "snapshotComplete",
      "clientId", "localId", "transactionId", "createdAt"
    )
    SELECT namespace, entity, "entityId", type, patch, "inversePatch", "branchId", "beforeData", "afterData", "snapshotComplete",
           "clientId", "localId" + 10 * copy, "transactionId", "createdAt" - (3000 - copy) * interval '1 minute'
    FROM edited, generate_series(1, 3000) AS copy ORDER BY copy, id;
  `);

  const mark = await own.mark();
  const pushed = creating('notes', 'Note', [{ id: id(3), title: 'C', seen: 0 }], { clientId: 'c1' });
  const edited = sourceChange({
    ...{ entity: 'Note', table: 'notes', type: 'UPDATE', entityId: id(2), clientId: 'c1', localId: 90 },
    ...{ patch: { title: 'D' }, inversePatch: { title: 'Ban' } }
  });
  const readAfterwards = async tx => {
    await tx.query(
      `SELECT public.rx_mutations(p_upserts => $1::jsonb, p_updates => $2::jsonb, p_changes => $3::jsonb, p_skip_sync => true)`,
      [
        JSON.stringify(pushed.upserts),
        JSON.stringify([{ table: 'notes', data: [{ id: id(2), title: 'D' }] }]),
        JSON.stringify([...pushed.changes, edited])
      ]
    );
    const [{ seen }] = (await tx.query(`SELECT seen FROM public.notes WHERE id = $1`, [id(1)])).rows;
    const pulled = await tx.query(`SELECT * FROM public.rx_pull_changes($1, 100, 'public', 'Note', 'main', $2)`, [
      mark,
      JSON.stringify({ combinator: 'and', rules: [{ field: 'seen', operator: '=', value: seen }] })
    ]);
    assert.deepEqual(pulled.rows.map(lineOf), ['INSERT Note 1']);
    // 这张视图只数当前事务里的
    const sql = `SELECT (seq_tup_read + idx_tup_fetch)::integer AS n FROM pg_stat_xact_user_tables WHERE relname = 'rx_change'`;
    return (await tx.query(sql)).rows[0].n;
  };
  const read = [];
  // 头一遍退回去，有了统计信息再推一遍
  const undone = own.as(AMY, async tx => {
    read.push(await readAfterwards(tx));
    throw new Error('退回');
  });
  await assert.rejects(undone, { message: '退回' });
  await own.db.exec('ANALYZE public.rx_change');
  read.push(await own.as(AMY, readAfterwards));
  assert.ok(Math.max(...read) < 500, `没有、有统计信息时各读了 ${read.join('、')} 条日志`);
  // 上一次推送给它补过标题，它可能还没拉到：这次改的标题也补一遍
  assert.deepEqual(
    (await own.logs(mark)).filter(log => log.entityId === id(2)).map(log => [log.localId, log.patch]),
    [
      [90, { title: 'D' }],
      [null, { title: 'D' }]
    ]
  );
});

test('02 与 04 要配套：只换了其中一份时，推送写业务表、写日志都停下来点名，什么都不留；配套的服务端报得出来', async () => {
  const protocol = async () => (await server.rows(`SELECT public.rx_server_protocol() AS value`))[0].value;
  assert.deepEqual([(await protocol()).pushLog, (await protocol()).changeWriter], [1, 1]);
  const mark = await server.mark();

  // 04 是旧的：它推送时会把要删的行记进这个事务设置。写业务表、直接写日志表，都拦得住
  const former = (write, before = '') =>
    server.db.transaction(tx => tx.exec(`${before} SET LOCAL rx.captured_deletes = '{}'; ${write};`));
  const formerProtocol = `CREATE OR REPLACE FUNCTION public.rx_server_protocol() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"protocol": 1}'::jsonb $$;`;
  for (const write of [
    `INSERT INTO public.tasks (id, title) VALUES ('${id(70)}', '一')`,
    `INSERT INTO public.rx_change (namespace, entity, "entityId", type) VALUES ('public', 'Task', '${id(70)}', 'DELETE')`
  ]) {
    const older = await failure('RX006', () => former(write, formerProtocol));
    assert.match(older.message, /04-rx-utils-functions\.sql is older/);
    // 04 已经是新的，推送却是旧的：它在升级之前就开始，等锁等到升级提交。照死锁报，客户端会自动再推一遍
    await failure('40P01', () => former(write));
  }

  // 02 是旧的：触发器函数体里没有配套的标记
  await server.db.exec(`
    CREATE OR REPLACE FUNCTION public.rx_log_change_trigger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$
  `);
  assert.equal((await protocol()).changeWriter, null);
  const payload = creating('tasks', 'Task', [{ id: id(71), title: '一' }], {
    clientId: 'mismatch',
    createdAt: '2026-01-01T00:00:00Z'
  });
  const newer = await failure('RX006', () => server.call(AMY, payload));
  assert.match(newer.message, /02-rx-sync-functions\.sql is older/);
  await assert.rejects(server.db.exec(await sqlFile('04-rx-utils-functions.sql')), /run that one first/);
  await server.db.exec('ROLLBACK');
  assert.deepEqual(await server.logs(mark), []);
  assert.equal((await server.table('tasks'))[71], undefined);

  for (const path of ['02-rx-sync-functions.sql', '04-rx-utils-functions.sql', 'production/rx-change-grants.sql']) {
    await server.db.exec(await sqlFile(path));
  }
  assert.deepEqual(outcomes(await server.call(AMY, payload)), { 71: 'applied' });
});
