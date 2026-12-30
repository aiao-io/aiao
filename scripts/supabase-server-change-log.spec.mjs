import { hstore } from '@electric-sql/pglite/contrib/hstore';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { AMY, BEN, createServer, id, lineOf, outcomes, sourceChange } from './supabase-change-log.testkit.mjs';

// 推送的变更日志由服务端按真正落库的行来写（US-250）：这一份管日志与历史里写什么。
// 先后与断点见 supabase-server-change-log-order.spec.mjs，重推、编号、载荷检查与权限见 supabase-server-change-log-push.spec.mjs。

const tables = `
  CREATE TABLE notes (
    id uuid PRIMARY KEY, title text NOT NULL, slug text, "createdAt" timestamptz(3), "updatedAt" timestamptz(3)
  );
  CREATE TABLE tasks (id uuid PRIMARY KEY, title text, body text, status text);
  CREATE TABLE drafts (id uuid PRIMARY KEY, title text, "updatedAt" timestamptz(3));
  CREATE TABLE diaries (id uuid PRIMARY KEY, title text, owner uuid);
  CREATE TABLE payslips (id uuid PRIMARY KEY, title text, amount integer);
  CREATE TABLE odd (id uuid PRIMARY KEY, source text, t text, data jsonb);
  CREATE TABLE prices (id uuid PRIMARY KEY, amount numeric(6, 2), total bigint);
  CREATE TABLE folders (id uuid PRIMARY KEY, title text);
  CREATE TABLE files (id uuid PRIMARY KEY, title text, "folderId" uuid REFERENCES folders ON DELETE SET NULL);
  CREATE TABLE comments (id uuid PRIMARY KEY, body text, "fileId" uuid NOT NULL REFERENCES files ON DELETE CASCADE);
  CREATE TABLE boards (id uuid PRIMARY KEY, title text, note text, rx_bucket text NOT NULL);
  CREATE TABLE shelves (id uuid PRIMARY KEY, title text NOT NULL UNIQUE, slug text);
`;

const entities = {
  notes: 'Note',
  tasks: 'Task',
  drafts: 'Draft',
  diaries: 'Diary',
  payslips: 'Payslip',
  odd: 'Odd',
  prices: 'Price',
  folders: 'Folder',
  files: 'File',
  comments: 'Comment',
  boards: 'Board',
  shelves: 'Shelf'
};

const serverOnly = `
  -- 转成 JSON 就转不回来的类型：设备不认识这一列
  CREATE EXTENSION hstore;
  ALTER TABLE public.odd ADD tags hstore DEFAULT 'color=>red';

  -- 笔记与书架：一列由触发器算；笔记还有一列只有服务端有、带默认值
  ALTER TABLE public.notes ADD status text NOT NULL DEFAULT 'draft';
  CREATE FUNCTION public.fill_note() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    NEW.slug := lower(NEW.title);
    RETURN NEW;
  END $$;
  CREATE TRIGGER fill_note BEFORE INSERT OR UPDATE ON public.notes FOR EACH ROW EXECUTE FUNCTION public.fill_note();
  CREATE TRIGGER fill_shelf BEFORE INSERT OR UPDATE ON public.shelves FOR EACH ROW EXECUTE FUNCTION public.fill_note();

  -- 任务：正文写成「完成」的，状态跟着改成 done；状态不许改成 archived，改了就改回原样
  CREATE FUNCTION public.settle_task() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.body = '完成' THEN
      NEW.status := 'done';
    ELSIF TG_OP = 'UPDATE' AND NEW.status = 'archived' THEN
      NEW.status := OLD.status;
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER settle_task BEFORE INSERT OR UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.settle_task();

  -- 草稿：按标题丢掉写入、改回原样或拦下删除。更新时间由登记同步时装的触发器写
  CREATE FUNCTION public.screen_draft() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN
      RETURN CASE WHEN OLD.title = 'pinned' THEN NULL ELSE OLD END;
    END IF;
    IF NEW.title = 'dropped' THEN
      RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.title = 'restored' THEN
      NEW.title := OLD.title;
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER screen_draft BEFORE INSERT OR UPDATE OR DELETE ON public.drafts
    FOR EACH ROW EXECUTE FUNCTION public.screen_draft();

  -- 日记：各人只看得到、改得了自己的
  ALTER TABLE public.diaries ENABLE ROW LEVEL SECURITY;
  CREATE POLICY diaries_own ON public.diaries USING (owner = auth.uid()) WITH CHECK (owner = auth.uid());

  -- 工资单：金额这一列登录用户写得了、读不到
  REVOKE SELECT ON public.payslips FROM authenticated;
  GRANT SELECT (id, title) ON public.payslips TO authenticated;
`;

/** @type {import('./supabase-change-log.testkit.mjs').Server} */
let server;

before(async () => {
  server = await createServer({ tables, serverOnly, entities, extensions: { hstore } });
});
after(() => server.close());

const without = (row, ...names) => Object.fromEntries(Object.entries(row).filter(([name]) => !names.includes(name)));
const iso = value => new Date(value).toISOString();
/** 表里的一行换成日志里的写法：时间是 UTC、毫秒、带 Z */
const asLogged = row => ({
  ...row,
  ...Object.fromEntries(
    ['createdAt', 'updatedAt'].filter(name => row[name]).map(name => [name, new Date(row[name]).toISOString()])
  )
});

const minutesAgo = minutes => new Date(Date.now() - minutes * 60_000).toISOString();

test('有默认值、有触发器改别的列：日志与历史记落库的值，别的设备与推送的设备拉取后都等于数据库', async () => {
  const amy = await server.device(AMY);
  const ben = await server.device(BEN);
  const mark = await server.mark();

  await amy.edit(['notes', 'INSERT', id(1), { title: 'Hello', createdAt: minutesAgo(3), updatedAt: minutesAgo(3) }]);
  assert.deepEqual(outcomes(await amy.push()), { 1: 'applied' });
  const created = (await server.table('notes'))[1];
  assert.equal(created.slug, 'hello');
  assert.equal(created.status, 'draft');
  const [insert] = await server.logs(mark);
  assert.deepEqual(insert.patch, asLogged(created));
  assert.deepEqual(insert.afterData, asLogged(created));
  assert.equal(insert.clientId, amy.clientId);

  await amy.edit(['notes', 'UPDATE', id(1), { title: 'World', updatedAt: minutesAgo(2) }]);
  await amy.push();
  const updated = (await server.table('notes'))[1];
  assert.equal(updated.slug, 'world');
  const history = await server.history(mark);
  assert.deepEqual(
    history.map(entry => [entry.type, entry.source, entry.beforeData, entry.afterData]),
    [
      ['INSERT', 'push', null, asLogged(created)],
      ['UPDATE', 'push', asLogged(created), asLogged(updated)]
    ]
  );
  assert.deepEqual(Object.keys(history[1].patch).sort(), ['slug', 'title', 'updatedAt']);

  await ben.pull();
  assert.deepEqual((await ben.table('notes'))[1], without(updated, 'status'));
  // 推送的设备跳过带自己编号的日志，数据库另外改的列靠补的那条收到；创建、更新时间留着自己报的
  await amy.pull();
  assert.deepEqual(
    without((await amy.table('notes'))[1], 'createdAt', 'updatedAt'),
    without(updated, 'status', 'createdAt', 'updatedAt')
  );
});

test('列的小数位数不够、数据库取整过：两台设备都收到取整后的值；写成字符串的数字照样写成字符串', async () => {
  const amy = await server.device(AMY);
  const ben = await server.device(BEN);
  const mark = await server.mark();
  await amy.edit(['prices', 'INSERT', id(2), { amount: '1.239', total: '9007199254740993' }]);
  await amy.push();
  const [log] = await server.logs(mark);
  assert.equal(log.patch.amount, '1.24');
  assert.equal(log.patch.total, '9007199254740993');
  await ben.pull();
  await amy.pull();
  assert.equal((await ben.table('prices'))[2].amount, 1.24);
  assert.equal((await amy.table('prices'))[2].amount, 1.24);
});

test('取整过的列还没拉到就接着又改：同步之后两台设备都等于数据库', async () => {
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await amy.edit(['prices', 'INSERT', id(9), { amount: '1.111' }]);
  await amy.push();
  for (const amount of ['2.349', '3.456', '4.5']) {
    await amy.edit(['prices', 'UPDATE', id(9), { amount }]);
    await amy.push();
  }
  const row = (await server.table('prices'))[9];
  assert.equal(row.amount, 4.5);
  for (const device of [amy, ben]) {
    await device.pull();
    assert.deepEqual((await device.table('prices'))[9], row);
  }
});

test('只有更新时间跟推送的不一样：只有一条日志，记落库的时间', async () => {
  const amy = await server.device(AMY);
  await amy.edit(['drafts', 'INSERT', id(3), { title: 'a', updatedAt: minutesAgo(5) }]);
  await amy.push();
  const mark = await server.mark();
  await amy.edit(['drafts', 'UPDATE', id(3), { title: 'b', updatedAt: minutesAgo(4) }]);
  await amy.push();
  const logs = await server.logs(mark);
  assert.deepEqual(logs.map(lineOf), ['UPDATE Draft 3']);
  assert.deepEqual(logs[0].patch, without(asLogged((await server.table('drafts'))[3]), 'id'));
});

test('没有改到行就没有日志：删不存在的记录算成功，改和删自己看不到的记录报 denied', async () => {
  const amy = await server.device(AMY);
  const ben = await server.device(BEN);
  await amy.edit(['diaries', 'INSERT', id(4), { title: '周一', owner: AMY }]);
  await amy.push();
  const mark = await server.mark();

  await ben.edit(['tasks', 'DELETE', id(404)], ['diaries', 'UPDATE', id(4), { title: '周二' }]);
  assert.deepEqual(outcomes(await ben.push()), { 404: 'applied', 4: 'denied' });
  await ben.edit(['diaries', 'DELETE', id(4)]);
  assert.deepEqual(outcomes(await ben.push()), { 4: 'denied' });

  assert.deepEqual(await server.logs(mark), []);
  assert.deepEqual(await server.history(mark), []);
  assert.equal((await server.table('diaries'))[4].title, '周一');
});

test('数据库没报错却没留下来的写入：新建、修改被丢掉，改回原样，删除被拦下，都报 denied，数据不变', async () => {
  const amy = await server.device(AMY);
  const drafts = [5, 6, 7].map(n => ['drafts', 'INSERT', id(n), { title: n === 7 ? 'pinned' : 'kept' }]);
  await amy.edit(...drafts);
  await amy.push();
  const before = await server.table('drafts');
  const mark = await server.mark();

  await amy.edit(
    ['drafts', 'INSERT', id(8), { title: 'dropped' }],
    ['drafts', 'UPDATE', id(5), { title: 'dropped' }],
    ['drafts', 'UPDATE', id(6), { title: 'restored' }],
    ['drafts', 'DELETE', id(7)]
  );
  const result = await amy.push();
  assert.deepEqual(outcomes(result), { 5: 'denied', 6: 'denied', 7: 'denied', 8: 'denied' });
  assert.deepEqual(result.change_id_mapping, []);
  // 拦下写入和删除的，跟行级安全拦下的分不出来；写进去又变了样的，说数据库没有留下
  assert.deepEqual(result.entity_results.map(item => item.message).sort(), [
    `rx: DELETE denied by row-level security: public.drafts id=${id(7)}`,
    `rx: UPDATE denied by row-level security: public.drafts id=${id(5)}`,
    'rx: the database did not keep this write',
    'rx: the database did not keep this write'
  ]);

  const after = await server.table('drafts');
  assert.deepEqual(Object.keys(after), Object.keys(before));
  for (const n of [5, 6, 7]) assert.equal(after[n].title, before[n].title);
  // 改回原样的那条，触发器还是动了更新时间：这一点变化照记，不算推送方的
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => [lineOf(log), Object.keys(log.patch), log.clientId]),
    [['UPDATE Draft 6', ['updatedAt'], null]]
  );
});

test('删掉父记录：外键置空与级联删除的子记录各有一条日志，新设备逐条照做也等于数据库', async () => {
  const ben = await server.device(BEN);
  await ben.edit(
    ['folders', 'INSERT', id(10), { title: '资料' }],
    ['files', 'INSERT', id(11), { title: '一', folderId: id(10) }],
    ['files', 'INSERT', id(12), { title: '二', folderId: id(10) }],
    ['comments', 'INSERT', id(13), { body: '好', fileId: id(12) }]
  );
  await ben.push();
  const amy = await server.device(AMY);
  await amy.pull();

  let mark = await server.mark();
  await amy.edit(['folders', 'DELETE', id(10)]);
  await amy.push();
  assert.deepEqual((await server.logs(mark)).map(lineOf), ['UPDATE File 11', 'UPDATE File 12', 'DELETE Folder 10']);
  assert.deepEqual(
    (await server.history(mark)).map(entry => [lineOf(entry), entry.source]),
    [
      ['UPDATE File 11', 'cascade'],
      ['UPDATE File 12', 'cascade'],
      ['DELETE Folder 10', 'push']
    ]
  );

  mark = await server.mark();
  await amy.edit(['files', 'DELETE', id(12)]);
  await amy.push();
  const logs = await server.logs(mark);
  assert.deepEqual(logs.map(lineOf), ['DELETE Comment 13', 'DELETE File 12']);
  assert.deepEqual(logs[0].inversePatch, { id: id(13), body: '好', fileId: id(12) });

  for (const device of [amy, ben, await server.device(BEN)]) {
    await device.pull();
    for (const name of ['folders', 'files', 'comments']) {
      assert.deepEqual(await device.table(name), await server.table(name));
    }
  }
});

test('别人刚改过一条子记录，这时删掉它的父记录：子记录的引用为空，别人的修改还在', async () => {
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await amy.edit(
    ['folders', 'INSERT', id(15), { title: '资料' }],
    ['files', 'INSERT', id(16), { title: '旧', folderId: id(15) }]
  );
  await amy.push();
  await ben.pull();
  await ben.edit(['files', 'UPDATE', id(16), { title: '新' }]);
  await ben.push();
  await amy.edit(['folders', 'DELETE', id(15)]);
  await amy.push();
  const file = { id: id(16), title: '新', folderId: null };
  assert.deepEqual((await server.table('files'))[16], file);
  for (const device of [amy, ben]) {
    await device.pull();
    assert.deepEqual((await device.table('files'))[16], file);
  }
});

test('数据库顺带改到的记录沿用它上一次的编辑时间，别人攒着没推的修改不会被盖掉', async () => {
  const ben = await server.device(BEN);
  const edited = minutesAgo(30);
  await ben.edit(
    ['folders', 'INSERT', id(20), { title: '资料' }, edited],
    ['files', 'INSERT', id(21), { title: '一', folderId: id(20) }, edited]
  );
  await ben.push();
  const mark = await server.mark();
  await ben.edit(['folders', 'DELETE', id(20)]);
  await ben.push();
  const [blanked] = await server.logs(mark);
  assert.equal(lineOf(blanked), 'UPDATE File 21');
  assert.equal(iso(blanked.createdAt), edited);
});

test('离线把一条记录改了 5 次再推：日志与历史各一条，对得上数据库，带每一列最后一次改的时间', async () => {
  const amy = await server.device(AMY);
  await amy.edit(['tasks', 'INSERT', id(30), { title: '零', body: '零', status: 'todo' }]);
  await amy.push();
  const before = (await server.table('tasks'))[30];
  const mark = await server.mark();
  const at = [50, 40, 30, 20, 10].map(minutesAgo);
  await amy.edit(
    ['tasks', 'UPDATE', id(30), { title: '一' }, at[0]],
    ['tasks', 'UPDATE', id(30), { title: '二' }, at[1]],
    ['tasks', 'UPDATE', id(30), { body: '三' }, at[2]],
    ['tasks', 'UPDATE', id(30), { status: 'doing' }, at[3]],
    ['tasks', 'UPDATE', id(30), { body: '五' }, at[4]]
  );
  const result = await amy.push();
  const row = (await server.table('tasks'))[30];
  assert.deepEqual(row, { ...before, title: '二', body: '五', status: 'doing' });

  const logs = await server.logs(mark);
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0].patch, { title: '二', body: '五', status: 'doing' });
  assert.deepEqual(logs[0].inversePatch, { title: '零', body: '零', status: 'todo' });
  assert.equal(iso(logs[0].createdAt), at[4]);
  assert.deepEqual(logs[0].columnTimes, { title: at[1], body: at[4], status: at[3] });
  // 5 条源变更都答复成同一条日志
  assert.deepEqual(
    result.change_id_mapping.map(entry => entry.remoteId),
    Array(5).fill(logs[0].id)
  );

  const history = await server.history(mark);
  assert.deepEqual(
    history.map(entry => [entry.beforeData, entry.afterData]),
    [[before, row]]
  );
});

test('每一列的时间：新建之后接着改的也列；都是同一刻改的不列', async () => {
  const amy = await server.device(AMY);
  const mark = await server.mark();
  const at = [20, 10].map(minutesAgo);
  await amy.edit(
    ['tasks', 'INSERT', id(31), { title: '一', body: '一' }, at[0]],
    ['tasks', 'UPDATE', id(31), { title: '二' }, at[1]],
    ['tasks', 'INSERT', id(32), { title: '一' }, at[0]],
    ['tasks', 'INSERT', id(33), { title: '一' }, at[0]],
    ['tasks', 'UPDATE', id(33), { title: '二' }, at[0]]
  );
  await amy.push();
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => [lineOf(log), log.columnTimes]),
    [
      ['INSERT Task 31', { title: at[1], body: at[0], status: at[0] }],
      ['INSERT Task 32', null],
      ['INSERT Task 33', null]
    ]
  );
});

test('每一列的时间：有分区的表日志里不带内容，时间照记；换了分区的那条移除不记', async () => {
  const amy = await server.device(AMY);
  const mark = await server.mark();
  const at = [40, 30, 20, 10].map(minutesAgo);
  await amy.edit(
    ['boards', 'INSERT', id(36), { title: '一', note: '一', rx_bucket: 'public' }, at[0]],
    ['boards', 'UPDATE', id(36), { title: '二' }, at[1]]
  );
  await amy.push();
  await amy.edit(
    ['boards', 'UPDATE', id(36), { note: '二' }, at[2]],
    ['boards', 'UPDATE', id(36), { rx_bucket: `user:${AMY}` }, at[3]]
  );
  await amy.push();
  const logs = await server.logs(mark);
  assert.deepEqual(
    logs.map(log => [lineOf(log), log.patch, log.columnTimes]),
    [
      ['INSERT Board 36', null, { title: at[1], note: at[0], rx_bucket: at[0] }],
      ['DELETE Board 36', null, null],
      ['INSERT Board 36', null, { note: at[2], rx_bucket: at[3] }]
    ]
  );
});

test('编辑时间收进 1970 年到服务器当前时间之间，往分支推的也一样', async () => {
  const amy = await server.device(AMY);
  const mark = await server.mark();
  await amy.edit(['tasks', 'INSERT', id(37), { title: '一' }, '1960-01-01T00:00:00.000Z']);
  await amy.push();
  const onBranch = (n, createdAt) =>
    sourceChange({
      ...{ entity: 'Task', table: 'tasks', entityId: id(n), patch: { id: id(n), title: '分支' }, createdAt },
      ...{ branchId: 'feature-time', clientId: 'time-client', localId: n }
    });
  await server.call(AMY, {
    changes: [onBranch(38, '1960-01-01T00:00:00.000Z'), onBranch(39, '2099-01-01T00:00:00.000Z')]
  });
  const kept = await server.rows(
    `SELECT "createdAt" = 'epoch' AS earliest, "createdAt" BETWEEN now() - interval '1 minute' AND now() AS latest
     FROM public.rx_change WHERE id > $1 ORDER BY id`,
    [mark]
  );
  assert.deepEqual(kept, [
    { earliest: true, latest: false },
    { earliest: true, latest: false },
    { earliest: false, latest: true }
  ]);
});

test('设备的时钟走快了：编辑时间记成服务器当前时间，别人之后的修改排在它后面', async () => {
  const amy = await server.device(AMY);
  const ben = await server.device(BEN);
  await amy.edit(['tasks', 'INSERT', id(34), { title: '一', body: '一' }]);
  await amy.push();
  await ben.pull();
  const mark = await server.mark();
  const earlier = minutesAgo(60);
  await amy.edit(
    ['tasks', 'UPDATE', id(34), { title: '未来' }, '2099-01-01T00:00:00.000Z'],
    ['tasks', 'UPDATE', id(34), { body: '刚才' }, earlier]
  );
  await amy.push();
  await ben.edit(['tasks', 'UPDATE', id(34), { title: '现在' }]);
  await ben.push();
  const [ahead, later] = await server.logs(mark);
  assert.ok(ahead.createdAt <= new Date());
  assert.deepEqual(ahead.columnTimes, { title: iso(ahead.createdAt), body: earlier });
  assert.ok(later.createdAt >= ahead.createdAt);
});

test('0.0.33 重建被删的父行：保留推送的时间标记、逐列时间和后续分批修改的时间', async () => {
  const amy = await server.device(AMY);
  const parent = id(1204);
  const child = id(1205);
  const epoch = '6970-01-01T00:00:00.000Z';
  const edited = '7025-01-01T00:00:00.000Z';
  const later = '7025-02-01T00:00:00.000Z';
  const mark = await server.mark();

  await amy.edit(
    ['files', 'INSERT', parent, { title: '恢复', folderId: null }, epoch],
    ['comments', 'INSERT', child, { body: '评论', fileId: parent }],
    ['files', 'UPDATE', parent, { title: '改名' }, edited]
  );
  await amy.push();
  await amy.edit(['files', 'UPDATE', parent, { title: '分批改名' }, later]);
  await amy.push();

  const logs = await server.logs(mark);
  assert.deepEqual(logs.map(lineOf), ['INSERT File 1204', 'INSERT Comment 1205', 'UPDATE File 1204']);
  assert.deepEqual(
    logs.filter(log => log.entity === 'File').map(log => iso(log.createdAt)),
    [edited, later]
  );
  assert.deepEqual(logs[0].columnTimes, { title: edited, folderId: epoch });
  assert.ok(logs[1].createdAt <= new Date());
});

test('按条件同步：修改之后才符合条件的记录，拉取给完整的一条；一直符合的仍只给改了的列', async () => {
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await amy.edit(
    ['tasks', 'INSERT', id(40), { title: '甲', body: '正文', status: 'todo' }],
    ['tasks', 'INSERT', id(41), { title: '乙', body: '正文', status: 'doing' }]
  );
  await amy.push();
  await ben.restore(['tasks']);
  await amy.edit(['tasks', 'UPDATE', id(40), { status: 'doing' }], ['tasks', 'UPDATE', id(41), { title: '丙' }]);
  await amy.push();
  const rows = await ben.pullWhere('tasks', 'status', 'doing');
  assert.deepEqual(rows.map(lineOf), ['INSERT Task 40', 'UPDATE Task 41']);
  assert.deepEqual(rows[0].patch, (await server.table('tasks'))[40]);
  assert.deepEqual(rows[1].patch, { title: '丙' });
});

test('按条件同步：推上去的被数据库改成不符合条件的，推送的设备也收到，不会一直当它符合', async () => {
  const amy = await server.device(AMY);
  await amy.edit(['tasks', 'INSERT', id(42), { title: '甲', body: '正文', status: 'doing' }]);
  await amy.push();
  await amy.pullWhere('tasks', 'status', 'doing');
  await amy.edit(
    ['tasks', 'UPDATE', id(42), { body: '完成' }],
    ['tasks', 'INSERT', id(43), { title: '乙', body: '完成', status: 'doing' }]
  );
  await amy.push();
  await amy.pullWhere('tasks', 'status', 'doing');
  const [held, stored] = [await amy.table('tasks'), await server.table('tasks')];
  for (const n of [42, 43]) {
    assert.equal(stored[n].status, 'done');
    assert.deepEqual(held[n], stored[n]);
  }
});

test('按条件同步：推上去的被数据库改回符合条件的，补给推送设备的只有那一列，不盖掉它随后又推的修改', async () => {
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await amy.edit(['tasks', 'INSERT', id(44), { title: '甲', body: '正文', status: 'doing' }]);
  await amy.push();
  await ben.pullWhere('tasks', 'status', 'doing');
  await amy.edit(['tasks', 'UPDATE', id(44), { body: '改过', status: 'archived' }]);
  await amy.push();
  await amy.edit(['tasks', 'UPDATE', id(44), { title: '后来改的' }]);
  await amy.push();
  for (const device of [amy, ben]) await device.pullWhere('tasks', 'status', 'doing');
  const stored = (await server.table('tasks'))[44];
  assert.deepEqual([stored.title, stored.body, stored.status], ['后来改的', '改过', 'doing']);
  for (const device of [amy, ben]) assert.deepEqual((await device.table('tasks'))[44], stored);
});

test('按条件同步：记录离开条件之后才删掉，设备照样收到；删的时候不符合条件的，只说删了，不带内容', async () => {
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await ben.restore(['tasks']);
  await amy.edit(
    ['tasks', 'INSERT', id(48), { title: '甲', body: '正文', status: 'doing' }],
    ['tasks', 'INSERT', id(49), { title: '乙', body: '正文', status: 'doing' }]
  );
  await amy.push();
  await ben.pullWhere('tasks', 'status', 'doing');
  await amy.edit(['tasks', 'UPDATE', id(48), { status: 'done' }]);
  await amy.push();
  await ben.pullWhere('tasks', 'status', 'doing');
  assert.equal((await ben.table('tasks'))[48].status, 'done');

  await amy.edit(['tasks', 'DELETE', id(48)], ['tasks', 'DELETE', id(49)]);
  await amy.push();
  const [left, matching, ...rest] = await ben.pullWhere('tasks', 'status', 'doing');
  assert.deepEqual([left, matching, ...rest].map(lineOf), ['DELETE Task 48', 'DELETE Task 49']);
  // 空对象，不是空值：同一页里又建又删的，设备看到空值会当它没有过，手里的旧行就删不掉
  assert.deepEqual([left.inversePatch, left.beforeData], [{}, null]);
  assert.equal(matching.inversePatch.title, '乙');
  const held = await ben.table('tasks');
  assert.deepEqual([held[48], held[49]], [undefined, undefined]);
});

for (const [n, name, ...edits] of [
  [39, '没拉就删了'],
  [45, '没拉就改了那一列、又删了', ['tasks', 'UPDATE', id(45), { status: 'todo' }]]
]) {
  test(`按条件同步：别人把记录改成符合条件的，设备${name}：之后拉到整行，也拉得到补的删除，不会一直留着`, async () => {
    const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
    await amy.edit(['tasks', 'INSERT', id(n), { title: '甲', body: '正文', status: 'doing' }]);
    await amy.push();
    await ben.pull();
    await ben.edit(['tasks', 'UPDATE', id(n), { status: 'review' }]);
    await ben.push();
    for (const step of [...edits, ['tasks', 'DELETE', id(n)]]) {
      await amy.edit(step);
      await amy.push();
    }
    const rows = await amy.pullWhere('tasks', 'status', 'review');
    assert.deepEqual(rows.filter(row => row.entityId === id(n) && row.clientId !== amy.clientId).map(lineOf), [
      `INSERT Task ${n}`,
      `DELETE Task ${n}`
    ]);
    assert.equal((await amy.table('tasks'))[n], undefined);
  });
}

test('数据库另外改过列的记录，设备拉到之后再删只有一条删除；撤销删除，补的只是那几列', async () => {
  const amy = await server.device(AMY);
  await amy.edit(['shelves', 'INSERT', id(46), { title: 'Novels' }]);
  await amy.push();
  await amy.pull();
  const mark = await server.mark();
  await amy.edit(['shelves', 'DELETE', id(46)]);
  await amy.push();
  await amy.edit(['shelves', 'INSERT', id(46), { title: 'Novels' }]);
  await amy.push();
  const logs = await server.logs(mark);
  assert.deepEqual(logs.map(lineOf), ['DELETE Shelf 46', 'INSERT Shelf 46', 'UPDATE Shelf 46']);
  assert.deepEqual(logs[2].patch, { slug: 'novels' });
  await amy.pull();
  assert.deepEqual(await amy.table('shelves'), await server.table('shelves'));
});

test('删掉又重建过的记录，没拉就又删掉、名字让给了别的：之后拉到补的那条，存得下，也不会把它带回来', async () => {
  const amy = await server.device(AMY);
  await amy.edit(['shelves', 'INSERT', id(47), { title: 'Old' }]);
  await amy.push();
  await amy.pull();
  await amy.edit(['shelves', 'DELETE', id(47)], ['shelves', 'INSERT', id(47), { title: 'New' }]);
  await amy.push();
  await amy.edit(['shelves', 'DELETE', id(47)], ['shelves', 'INSERT', id(48), { title: 'New' }]);
  await amy.push();
  await amy.pull();
  const stored = await server.table('shelves');
  assert.deepEqual([stored[47], stored[48].slug], [undefined, 'new']);
  assert.deepEqual(await amy.table('shelves'), stored);
});

test('旧版应用删掉一条，又用同一个编号建回来，没提后来才加的列：要求它必填的新版应用拉得动，自己填默认值', async t => {
  const levels = await createServer({
    tables: 'CREATE TABLE notes (id uuid PRIMARY KEY, title text)',
    serverOnly: 'ALTER TABLE public.notes ADD level integer',
    entities: { notes: 'Note' }
  });
  t.after(() => levels.close());
  const old = await levels.device(AMY);
  levels.tables = 'CREATE TABLE notes (id uuid PRIMARY KEY, title text, level integer NOT NULL DEFAULT 3)';
  const ben = await levels.device(BEN);
  await ben.edit(['notes', 'INSERT', id(1), { title: '原来的', level: 10 }]);
  await ben.push();
  await old.pull();
  for (const edit of [
    ['notes', 'DELETE', id(1)],
    ['notes', 'INSERT', id(1), { title: '建回来的' }]
  ]) {
    await old.edit(edit);
    await old.push();
  }
  for (const device of [ben, await levels.device(BEN)]) {
    await device.pull();
    assert.deepEqual((await device.table('notes'))[1], { id: id(1), title: '建回来的', level: 3 });
  }
});

test('没看到别人的修改就删了，没拉又撤销删除：之后拉到补的那条删除，记录还在', async () => {
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await amy.edit(['tasks', 'INSERT', id(49), { title: '甲', body: '正文' }]);
  await amy.push();
  await ben.pull();
  await ben.edit(['tasks', 'UPDATE', id(49), { title: '乙改的' }]);
  await ben.push();
  const mark = await server.mark();
  await amy.edit(['tasks', 'DELETE', id(49)]);
  await amy.push();
  await amy.edit(['tasks', 'INSERT', id(49), { title: '甲', body: '正文' }]);
  await amy.push();
  assert.deepEqual((await server.logs(mark)).map(lineOf), [
    'DELETE Task 49',
    'DELETE Task 49',
    'INSERT Task 49',
    'INSERT Task 49'
  ]);
  await amy.pull();
  const stored = (await server.table('tasks'))[49];
  assert.equal(stored.title, '甲');
  assert.deepEqual((await amy.table('tasks'))[49], stored);
});

test('登录用户没有读取权限的列：不进日志，历史里有；只改了这种列的没有日志', async () => {
  await server.db.exec(`INSERT INTO public.payslips VALUES ('${id(50)}', '一月', 100)`);
  await server.db.exec(`
    UPDATE public.payslips SET title = '二月', amount = 200 WHERE id = '${id(50)}';
    UPDATE public.payslips SET amount = 300 WHERE id = '${id(50)}';
  `);
  const amy = await server.device(AMY);
  await amy.pull();
  await amy.edit(['payslips', 'DELETE', id(50)]);
  assert.deepEqual(outcomes(await amy.push()), { 50: 'applied' });

  const logs = await server.logs();
  const own = logs.filter(log => log.entity === 'Payslip');
  assert.deepEqual(own.map(lineOf), ['INSERT Payslip 50', 'UPDATE Payslip 50', 'DELETE Payslip 50']);
  for (const log of own) {
    for (const part of [log.patch, log.inversePatch, log.beforeData, log.afterData])
      assert.ok(!('amount' in (part ?? {})));
  }
  const history = await server.rows(
    `SELECT type, "beforeData"->'amount' AS before, "afterData"->'amount' AS after FROM public.rx_change_history
     WHERE entity = 'Payslip' ORDER BY id`
  );
  assert.deepEqual(history, [
    { type: 'INSERT', before: null, after: 100 },
    { type: 'UPDATE', before: 100, after: 200 },
    { type: 'UPDATE', before: 200, after: 300 },
    { type: 'DELETE', before: 300, after: null }
  ]);
});

test('登录用户没有读取权限的列不参加比较：数据库改回了它，写的是不是原来的值，答复与日志编号都一样', async () => {
  await server.db.exec(`
    INSERT INTO public.payslips VALUES ('${id(52)}', '五月', 100);
    CREATE FUNCTION public.keep_amount() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      NEW.amount := OLD.amount;
      RETURN NEW;
    END $$;
    CREATE TRIGGER keep_amount BEFORE UPDATE ON public.payslips FOR EACH ROW EXECUTE FUNCTION public.keep_amount();
  `);
  const amy = await server.device(AMY);
  await amy.pull();
  const answers = [];
  for (const [index, amount] of [100, 200].entries()) {
    const mark = await server.mark();
    await amy.edit(['payslips', 'UPDATE', id(52), { amount }]);
    const alone = await amy.push();
    await amy.edit(['payslips', 'UPDATE', id(52), { title: `第 ${index} 次`, amount }]);
    const together = await amy.push();
    await amy.edit(['payslips', 'UPDATE', id(52), { title: '六月' }]);
    const next = await amy.push();
    answers.push([
      ...[alone, together].map(result => [outcomes(result), result.changes]),
      ...[alone, together, next].map(result => result.change_id_mapping[0].remoteId - mark)
    ]);
    assert.deepEqual(
      (await server.logs(mark)).map(log => log.patch),
      [{ title: `第 ${index} 次` }, { title: '六月' }]
    );
  }
  assert.deepEqual(answers[1], answers[0]);
  // 数据库另外改了它，也不多补一条、不多占一个编号
  await server.db.exec(`
    CREATE OR REPLACE FUNCTION public.keep_amount() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      NEW.amount := OLD.amount + 1;
      RETURN NEW;
    END $$;
  `);
  const mark = await server.mark();
  const numbers = [];
  for (const title of ['七月', '八月']) {
    await amy.edit(['payslips', 'UPDATE', id(52), { title }]);
    numbers.push((await amy.push()).change_id_mapping[0].remoteId);
  }
  assert.deepEqual(
    (await server.logs(mark)).map(log => log.patch),
    [{ title: '七月' }, { title: '八月' }]
  );
  assert.equal(numbers[1] - numbers[0], 1);
  await server.db.exec('DROP TRIGGER keep_amount ON public.payslips');
});

test('每一列的时间：登录用户没有读取权限的列不列出来', async () => {
  await server.db.exec(`INSERT INTO public.payslips VALUES ('${id(51)}', '三月', 100)`);
  const amy = await server.device(AMY);
  await amy.pull();
  const mark = await server.mark();
  const at = [30, 20, 10].map(minutesAgo);
  await amy.edit(
    ['payslips', 'UPDATE', id(51), { title: '四月' }, at[0]],
    ['payslips', 'UPDATE', id(51), { amount: 200 }, at[1]],
    ['payslips', 'UPDATE', id(51), { amount: 300 }, at[2]]
  );
  await amy.push();
  const [log] = await server.logs(mark);
  assert.deepEqual([log.patch, log.columnTimes], [{ title: '四月' }, { title: at[0] }]);
});

test('列名叫 source、t、data，有一列是 hstore，新建时只有编号：推送、直接改表、往分支推都写得进去，日志是整行', async () => {
  const amy = await server.device(AMY);
  const ben = await server.device(BEN);
  const mark = await server.mark();
  await amy.edit(['odd', 'INSERT', id(60), {}]);
  assert.deepEqual(outcomes(await amy.push()), { 60: 'applied' });
  assert.deepEqual((await server.logs(mark))[0].afterData, (await server.table('odd'))[60]);
  await amy.edit(['odd', 'UPDATE', id(60), { source: 's', t: 't', data: { a: [1] } }]);
  const pushed = await amy.push();
  assert.deepEqual(outcomes(pushed), { 60: 'applied' });
  await server.db.exec(`UPDATE public.odd SET source = 'x' WHERE id = '${id(60)}'`);
  await ben.pull();
  assert.deepEqual((await ben.table('odd'))[60], { id: id(60), source: 'x', t: 't', data: { a: [1] } });

  await server.call(AMY, {
    changes: [
      sourceChange({
        ...{
          entity: 'Odd',
          table: 'odd',
          entityId: id(60),
          type: 'UPDATE',
          patch: { t: '分支' },
          inversePatch: { t: 't' }
        },
        ...{ branchId: 'feature-odd', clientId: 'feature-client', localId: 1 }
      })
    ]
  });
  const branch = (await server.logs(mark)).at(-1);
  assert.equal(branch.branchId, 'feature-odd');
  assert.deepEqual(branch.beforeData, { id: id(60), source: 'x', t: 't', data: { a: [1] }, tags: { color: 'red' } });
  assert.deepEqual(branch.afterData, { ...branch.beforeData, t: '分支' });
  assert.equal((await server.table('odd'))[60].t, 't');
});

test('按条件同步：不经推送直接删掉的、补给推送设备的删除，不符合条件的也只说删了，不带内容', async () => {
  const [amy, ben] = [await server.device(AMY), await server.device(BEN)];
  await amy.edit(
    ['tasks', 'INSERT', id(90), { title: '机密', body: '正文', status: 'closed' }],
    ['tasks', 'INSERT', id(91), { title: '改过', body: '正文', status: 'closed' }]
  );
  await amy.push();
  await ben.pull();
  await ben.edit(['tasks', 'UPDATE', id(91), { body: '别人的正文' }]);
  await ben.push();
  const mark = await server.mark();
  await server.db.exec(`DELETE FROM public.tasks WHERE id = '${id(90)}'`);
  // 没拉到别人的修改就删了：服务端补一条删除
  await amy.edit(['tasks', 'DELETE', id(91)]);
  await amy.push();

  const rows = await server.as(BEN, async tx => {
    const filter = { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'doing' }] };
    return (
      await tx.query(`SELECT * FROM public.rx_pull_changes($1, 100, 'public', 'Task', 'main', $2)`, [
        mark,
        JSON.stringify(filter)
      ])
    ).rows;
  });
  assert.deepEqual(rows.map(lineOf), ['DELETE Task 90', 'DELETE Task 91', 'DELETE Task 91']);
  for (const row of rows) {
    assert.deepEqual([row.patch, row.inversePatch, row.beforeData, row.afterData], [null, {}, null, null]);
  }
});

test('按条件同步：直接改表时 AFTER 触发器回写同一行，刚符合条件的记录照样给整行', async t => {
  const server = await createServer({
    tables: 'CREATE TABLE tasks (id uuid PRIMARY KEY, title text, status text);',
    serverOnly: `
      CREATE FUNCTION public.stamp() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE public.tasks SET title = title || '!' WHERE id = NEW.id;
        RETURN NULL;
      END $$;
      CREATE TRIGGER a_stamp AFTER UPDATE OF status ON public.tasks FOR EACH ROW
        WHEN (NEW.status = 'open' AND OLD.status <> 'open') EXECUTE FUNCTION public.stamp();
    `,
    entities: { tasks: 'Task' }
  });
  t.after(() => server.close());
  const ben = await server.device(BEN);
  await server.db.exec(`INSERT INTO public.tasks VALUES ('${id(1)}', '甲', 'closed')`);
  await ben.pullWhere('tasks', 'status', 'open');
  await server.db.exec(`UPDATE public.tasks SET status = 'open' WHERE id = '${id(1)}'`);

  await ben.pullWhere('tasks', 'status', 'open');

  assert.deepEqual(await ben.table('tasks'), await server.table('tasks'));
});

test('不经推送直接改表：触发器当场写，一步一条，内容是改完的样子', async () => {
  const mark = await server.mark();
  await server.db.exec(`
    BEGIN;
    INSERT INTO public.notes (id, title) VALUES ('${id(70)}', 'One');
    UPDATE public.notes SET title = 'Two' WHERE id = '${id(70)}';
    DELETE FROM public.notes WHERE id = '${id(70)}';
    COMMIT;
  `);
  const logs = await server.logs(mark);
  assert.deepEqual(logs.map(lineOf), ['INSERT Note 70', 'UPDATE Note 70', 'DELETE Note 70']);
  assert.equal(logs[0].patch.slug, 'one');
  assert.deepEqual(logs[1].inversePatch.title, 'One');
  assert.equal(logs[2].inversePatch.slug, 'two');
  assert.deepEqual(
    (await server.history(mark)).map(entry => entry.source),
    ['trigger', 'trigger', 'trigger']
  );
});

test('直接改表的连接自己设了时区、时间间隔与二进制的写法、小数位数：日志里照样只有一种写法', async () => {
  await server.db.exec(`
    CREATE TABLE public.readings (id uuid PRIMARY KEY, moment timestamptz, wait interval, raw bytea, ratio double precision);
    SELECT public.rx_enable_sync_for_table('readings', 'public', 'Reading');`);
  const insert = n =>
    `INSERT INTO public.readings VALUES ('${id(n)}', '2026-12-01T08:00:00Z', '1 day 02:00', '\\x00ff', 0.1::float8 + 0.2::float8);`;
  const mark = await server.mark();
  await server.db.exec(`
    ${insert(1)}
    BEGIN;
    SET LOCAL timezone = 'Asia/Shanghai'; SET LOCAL intervalstyle = 'iso_8601';
    SET LOCAL bytea_output = 'escape'; SET LOCAL extra_float_digits = 0;
    ${insert(2)}
    COMMIT;`);
  const [plain, other] = (await server.logs(mark)).map(({ patch }) => ({ ...patch, id: null }));
  assert.deepEqual(other, plain);
  assert.deepEqual([plain.wait, plain.ratio], ['1 day 02:00:00', 0.30000000000000004]);
});
