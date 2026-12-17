import { describe, expect, it, vi } from 'vitest';
import { OrderBook, overlayOrders, transitionTarget, type OrderBookDependencies } from './order-book.js';
import { FakeOrderServer, MemoryOrderStore, testUuid } from './order.testing.js';

/**
 * 订单簿（ADMIN-US-284、ADMIN-US-287，契约 C14「订单：服务端优先」）：本机记下操作、叠在副本上显示、撤销与重做、逐个推送按回执落地
 * （已生效、被拒、结果待确认）、换号即停、拉取由副本取代已生效的操作。服务端是按迁移规则裁决的内存替身。
 */

const workspace = { teamId: 'team', appId: 'app' };

function setup(
  options: {
    user?: string;
    server?: FakeOrderServer;
    online?: () => boolean;
    store?: MemoryOrderStore;
  } & Partial<OrderBookDependencies> = {}
) {
  const server = options.server ?? new FakeOrderServer(workspace);
  const user = options.user ?? 'editor';
  if (!server.permissions.has(user)) server.permissions.set(user, ['read', 'edit']);
  const store = options.store ?? new MemoryOrderStore(server);
  const unpushed: number[] = [];
  const waits: number[] = [];
  const book = new OrderBook({
    store,
    // 经包装转发：单测可以在建好订单簿之后替换服务端的发送
    send: command => server.send(command),
    userId: user,
    workspace,
    online: options.online ?? (() => true),
    onUnpushed: count => unpushed.push(count),
    uuid: testUuid,
    now: () => Date.parse('2026-12-13T08:00:00Z'),
    // 自动重试不真的等：间隔照常记下，单测核对
    sleep: async ms => void waits.push(ms),
    ...(options.retryDelays && { retryDelays: options.retryDelays })
  });
  return { server, store, book, unpushed, waits };
}

const draft = (number: string, amount = 30) => ({
  number,
  amount,
  items: [
    { name: '甲', unitPrice: 10, quantity: 1 },
    { name: '乙', unitPrice: 10, quantity: 2 }
  ]
});

describe('记下与显示（AC#1、AC#13）', () => {
  it('新增一张带两条订单项的订单：推送之前标为未推送、只在此设备；推送之后由建单命令写入、记在发起人名下；拉取之后与云端一致', async () => {
    const { server, book, unpushed } = setup({ user: 'admin', server: new FakeOrderServer() });
    server.caller = 'admin';
    await book.reload();
    const id = await book.create(draft('A-1'));
    expect(book.state.orders).toMatchObject([
      { id, number: 'A-1', marker: 'unpushed', local: true, status: 'pending' }
    ]);
    expect(book.state.orders[0].items.map(item => item.name)).toEqual(['甲', '乙']);
    expect(book.state.unpushed).toBe(1);
    expect(unpushed.at(-1)).toBe(1);
    expect(server.orders.size).toBe(0);

    const summary = await book.push();
    expect(summary).toEqual({ applied: 1, rejected: 0, unconfirmed: 0, stopped: null });
    expect(server.commands[0]).toEqual({
      key: expect.any(String),
      initiator: 'admin',
      teamId: 'team',
      appId: 'app',
      type: 'create',
      order: { id, number: 'A-1', amount: 30 },
      items: [
        { id: expect.any(String), name: '甲', unitPrice: 10, quantity: 1 },
        { id: expect.any(String), name: '乙', unitPrice: 10, quantity: 2 }
      ]
    });
    expect(server.orders.get(id)).toMatchObject({ createdBy: 'admin', revision: 1 });
    expect(server.orders.get(id)!.items).toHaveLength(2);
    // 推送之后标记从「未推送」变成「已生效，待拉取」，不再计入未推送
    expect(book.state.orders[0]).toMatchObject({ marker: 'applied', local: false });
    expect(book.state.unpushed).toBe(0);
    expect(unpushed.at(-1)).toBe(0);

    await book.pull();
    expect(book.state.orders).toMatchObject([{ id, marker: 'none', local: false, revision: 1 }]);
  });

  it('改单记下的是变化的部分：改金额、删一条订单项，带着页面上的修订号；什么都没改时不记操作', async () => {
    const server = new FakeOrderServer();
    const id = testUuid();
    const order = server.seed({
      id,
      number: 'A-1',
      amount: 30,
      revision: 3,
      items: [
        { id: 'i1', orderId: id, name: '甲', unitPrice: 10, quantity: 1 },
        { id: 'i2', orderId: id, name: '乙', unitPrice: 10, quantity: 2 }
      ]
    });
    const { book, store } = setup({ server });
    await store.pull();
    await book.reload();
    await book.update(order.id, {
      number: 'A-1',
      amount: 30,
      items: [
        { id: 'i1', name: '甲', unitPrice: 10, quantity: 1 },
        { id: 'i2', name: '乙', unitPrice: 10, quantity: 2 }
      ]
    });
    expect(store.operations).toHaveLength(0);
    await book.update(order.id, {
      number: 'A-1',
      amount: 99,
      items: [{ id: 'i1', name: '甲', unitPrice: 10, quantity: 1 }]
    });
    expect(store.operations[0].change).toEqual({
      type: 'update',
      baseRevision: 3,
      order: { amount: 99 },
      items: { delete: ['i2'] }
    });
    expect(book.state.orders[0]).toMatchObject({ amount: 99, revision: 4, marker: 'unpushed' });
    expect(book.state.orders[0].items.map(item => item.id)).toEqual(['i1']);
    await book.push();
    expect(server.orders.get(order.id)).toMatchObject({ amount: 99, revision: 4 });
    expect(server.orders.get(order.id)!.items.map(item => item.id)).toEqual(['i1']);
  });

  it('没有编辑权时本机记下操作当场被拒（AC#3）', async () => {
    const store = new MemoryOrderStore(new FakeOrderServer());
    store.granted = new Set(['read']);
    const { book } = setup({ store });
    await book.reload();
    await expect(book.create(draft('A-1'))).rejects.toMatchObject({ code: 'forbidden' });
    expect(store.operations).toHaveLength(0);
    expect(book.state).toMatchObject({ canEdit: false, unpushed: 0 });
    await expect(book.push()).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('撤销与重做（AC#7）', () => {
  it('未推送的操作可以逐步撤销与重做，条数随之变化；记下新操作丢弃重做；推送之后不能再撤销', async () => {
    const server = new FakeOrderServer();
    const existing = server.seed({ id: testUuid(), number: 'B-1', amount: 5 });
    const { book, store } = setup({ server });
    await store.pull();
    await book.reload();
    const created = await book.create(draft('B-2'));
    await book.update(existing.id, { number: 'B-1', amount: 8, items: [] });
    await book.remove(existing.id);
    expect(book.state.unpushed).toBe(3);
    expect(book.state.orders.map(order => order.id)).toEqual([created]);

    await book.undo();
    expect(book.state.unpushed).toBe(2);
    expect(book.state.orders.find(order => order.id === existing.id)).toMatchObject({ amount: 8 });
    await book.undo();
    expect(book.state.orders.find(order => order.id === existing.id)).toMatchObject({ amount: 5, marker: 'none' });
    expect(book.state).toMatchObject({ unpushed: 1, canUndo: true, canRedo: true });
    await book.redo();
    expect(book.state.unpushed).toBe(2);
    expect(book.state.orders.find(order => order.id === existing.id)).toMatchObject({ amount: 8 });

    // 撤销之后记下新操作：重做栈丢弃
    await book.undo();
    await book.transition(existing.id, 'confirm');
    expect(book.state.canRedo).toBe(false);
    expect(store.operations.filter(operation => operation.state === 'undone')).toHaveLength(0);

    await book.push();
    expect(book.state).toMatchObject({ unpushed: 0, canUndo: false });
    await book.undo();
    expect(store.operations.every(operation => operation.state === 'applied')).toBe(true);
  });
});

describe('推送汇总说的是上一次推送（AC#8）', () => {
  it('推送之后汇总留着，拉取与核对被拒清单不撤；未推送的操作变了（记下、撤销、重做、从被拒清单重新编辑）就撤下，直到下一次推送', async () => {
    const server = new FakeOrderServer();
    const { book } = setup({ server });
    await book.reload();
    await book.create(draft('A-1'));
    await book.push();
    const pushed = { applied: 1, rejected: 0, unconfirmed: 0, stopped: null };
    expect(book.state.summary).toEqual(pushed);
    await book.pull();
    expect(book.state.summary).toEqual(pushed);
    await book.undo();
    expect(book.state.summary).toEqual(pushed);

    await book.create(draft('B-1'));
    expect(book.state.summary).toBeNull();
    await book.undo();
    await book.push();
    expect(book.state.summary).toEqual({ applied: 0, rejected: 0, unconfirmed: 0, stopped: null });
    await book.redo();
    expect(book.state.summary).toBeNull();

    // 一条订单项超过上限：被拒、进被拒清单；从清单重新编辑、改正之后保存
    server.maxQuantity = 1;
    await book.push();
    expect(book.state.summary).toMatchObject({ applied: 0, rejected: 1 });
    await book.create(draft('C-1'));
    await book.push();
    expect(book.state.summary).toMatchObject({ applied: 0, rejected: 1 });
    const [first, second] = book.state.rejected;
    await book.dismiss(second.id);
    expect(book.state.summary).toMatchObject({ applied: 0, rejected: 1 });
    await book.revise(first.id, { ...draft('B-1'), items: [{ name: '甲', unitPrice: 10, quantity: 1 }] });
    expect(book.state.summary).toBeNull();
    expect(book.state.unpushed).toBe(1);
  });

  it('另一个标签页记下的操作（订单库的变更事件）同样撤下汇总', async () => {
    const { book, store } = setup();
    await book.reload();
    await book.create(draft('A-1'));
    await book.push();
    expect(book.state.summary).not.toBeNull();
    store.operations.push({
      id: testUuid(),
      key: testUuid(),
      initiator: 'editor',
      seq: 9,
      orderId: testUuid(),
      change: { type: 'create', order: { number: 'T-1', amount: 1 }, items: [] },
      state: 'pending',
      reason: null,
      message: null,
      revision: null,
      recordedAt: Date.now()
    });
    store.changed();
    await vi.waitFor(() => expect(book.state.unpushed).toBe(1));
    expect(book.state.summary).toBeNull();
  });
});

describe('推送的结果按操作汇总（AC#9、AC#18、AC#19、AC#20）', () => {
  it('同一个版本上两人各改金额：先推送的生效，后推送的写明已被他人修改、撤掉、进被拒清单；拉取后看到对方的金额，可以重新编辑', async () => {
    const server = new FakeOrderServer();
    const order = server.seed({ id: testUuid(), number: 'C-1', amount: 10 });
    server.permissions.set('admin', ['read', 'edit', 'manage']);
    const admin = setup({ user: 'admin', server });
    const editor = setup({ user: 'editor', server });
    for (const side of [admin, editor]) {
      await side.store.pull();
      await side.book.reload();
    }
    await admin.book.update(order.id, { number: 'C-1', amount: 20, items: [] });
    await editor.book.update(order.id, { number: 'C-1', amount: 30, items: [] });
    server.caller = 'admin';
    await admin.book.push();
    server.caller = 'editor';
    const summary = await editor.book.push();
    expect(summary).toEqual({ applied: 0, rejected: 1, unconfirmed: 0, stopped: null });
    expect(editor.book.state.rejected).toMatchObject([
      { orderId: order.id, number: 'C-1', type: 'update', reason: 'stale', message: '这张订单已被他人修改' }
    ]);
    // 本机撤掉这个操作：页面回到副本的样子（还没拉取）
    expect(editor.book.state.orders[0]).toMatchObject({ amount: 10, marker: 'none' });
    expect(server.orders.get(order.id)!.amount).toBe(20);
    await editor.book.pull();
    expect(editor.book.state.orders[0]).toMatchObject({ amount: 20, revision: 2 });
    // 被拒清单留着，核对之后移出
    expect(editor.book.state.rejected).toHaveLength(1);
    await editor.book.update(order.id, { number: 'C-1', amount: 30, items: [] });
    await editor.book.push();
    expect(server.orders.get(order.id)!.amount).toBe(30);
    await editor.book.dismiss();
    expect(editor.book.state.rejected).toEqual([]);
  });

  it('三个操作按操作生效：改甲、改乙被接受，改丙被拒（云端已不存在）；第二次推送不重发被拒的操作', async () => {
    const server = new FakeOrderServer();
    const [a, b, c] = ['甲', '乙', '丙'].map((name, index) =>
      server.seed({ id: testUuid(), number: name, amount: index })
    );
    const { book, store } = setup({ server });
    await store.pull();
    await book.reload();
    await book.update(a.id, { number: '甲', amount: 100, items: [] });
    await book.update(b.id, { number: '乙', amount: 200, items: [] });
    await book.update(c.id, { number: '丙', amount: 300, items: [] });
    server.orders.delete(c.id);
    const summary = await book.push();
    expect(summary).toEqual({ applied: 2, rejected: 1, unconfirmed: 0, stopped: null });
    expect(book.state.rejected).toMatchObject([{ orderId: c.id, reason: 'not_found' }]);
    const sent = server.commands.length;
    expect(await book.push()).toEqual({ applied: 0, rejected: 0, unconfirmed: 0, stopped: null });
    expect(server.commands).toHaveLength(sent);
  });

  it('同一张订单上前一个操作被拒，后面的随之被拒、不再发出', async () => {
    const server = new FakeOrderServer();
    const order = server.seed({ id: testUuid(), number: 'D-1', amount: 1 });
    const { book, store } = setup({ server });
    await store.pull();
    await book.reload();
    await book.update(order.id, { number: 'D-1', amount: 2, items: [] });
    await book.update(order.id, { number: 'D-1', amount: 3, items: [] });
    server.orders.set(order.id, { ...server.orders.get(order.id)!, revision: 9 });
    const summary = await book.push();
    expect(summary).toMatchObject({ applied: 0, rejected: 2 });
    expect(book.state.rejected.map(item => item.reason)).toEqual(['stale', 'dependency']);
    expect(server.commands).toHaveLength(1);
  });

  it('响应没回来时标为结果待确认、推送停下；再次推送以同一个幂等键核对，服务端只生效一次', async () => {
    const server = new FakeOrderServer();
    const { book, waits } = setup({ server });
    await book.reload();
    const first = await book.create(draft('E-1'));
    await book.create(draft('E-2'));
    // 夹具：这一次在服务端提交之后丢掉响应，随后的自动重试都连不上（AC#19）
    server.dropResponses = 1;
    server.unreachableAfterDrop = true;
    const summary = await book.push();
    expect(summary).toEqual({ applied: 0, rejected: 0, unconfirmed: 1, stopped: 'network' });
    // 自动重试以同一个幂等键重发，间隔逐次拉长
    expect(waits).toEqual([1000, 3000]);
    expect(new Set(server.commands.map(command => command['key'])).size).toBe(1);
    expect(book.state).toMatchObject({ unconfirmed: 1, unpushed: 1 });
    expect(book.state.orders.find(order => order.id === first)).toMatchObject({ marker: 'unconfirmed' });
    expect(book.state.failure).toContain('结果待确认');
    // 服务端其实已经生效：另一名成员已经拉得到
    expect(server.orders.has(first)).toBe(true);

    server.offline = false;
    const again = await book.push();
    expect(again).toEqual({ applied: 2, rejected: 0, unconfirmed: 0, stopped: null });
    expect(server.commands[3]['key']).toBe(server.commands[0]['key']);
    expect([...server.orders.values()].filter(order => order.number === 'E-1')).toHaveLength(1);
    expect(book.state.orders.every(order => order.marker === 'applied')).toBe(true);
  });

  it('拉取之前先核对结果待确认的操作；核对时仍然离线就不拉取', async () => {
    const server = new FakeOrderServer();
    const { book } = setup({ server });
    await book.reload();
    await book.create(draft('F-1'));
    server.dropResponses = 1;
    server.unreachableAfterDrop = true;
    await book.push();
    await expect(book.pull()).rejects.toMatchObject({ code: 'uncertain' });
    expect(book.state.unconfirmed).toBe(1);
    server.offline = false;
    await book.pull();
    expect(book.state).toMatchObject({ unconfirmed: 0, unpushed: 0 });
    expect(book.state.orders).toMatchObject([{ number: 'F-1', marker: 'none' }]);
  });

  it('服务端判没有编辑权：每个操作各自被拒（没有编辑权）、进被拒清单，本机撤掉；随后重读授权，写入口停用（AC#20）', async () => {
    const server = new FakeOrderServer();
    const order = server.seed({ id: testUuid(), number: 'G-1' });
    const store = new MemoryOrderStore(server, () => ['read']);
    const { book } = setup({ server, store });
    await store.pull();
    await book.reload();
    await book.create(draft('G-2'));
    await book.update(order.id, { number: 'G-1', amount: 9, items: [] });
    await book.transition(order.id, 'confirm', '好');
    server.permissions.set('editor', ['read']);
    const summary = await book.push();
    expect(summary).toEqual({ applied: 0, rejected: 3, unconfirmed: 0, stopped: null });
    expect(book.state.rejected.map(item => item.reason)).toEqual(['forbidden', 'forbidden', 'forbidden']);
    expect(server.commands).toHaveLength(3);
    expect(store.refreshedGrants).toBe(1);
    expect(book.state).toMatchObject({ canEdit: false, unpushed: 0 });
    expect(book.state.orders.map(item => item.number)).toEqual(['G-1']);
  });

  it('发起人不是调用者（换了账号）：推送立即停下，操作原样留在本机、仍标为未推送（AC#5、AC#17）', async () => {
    const server = new FakeOrderServer();
    const { book, store } = setup({ server });
    await book.reload();
    await book.create(draft('H-1'));
    await book.create(draft('H-2'));
    server.caller = 'admin';
    server.permissions.set('admin', ['read', 'edit']);
    const summary = await book.push();
    expect(summary).toEqual({ applied: 0, rejected: 0, unconfirmed: 0, stopped: 'identity' });
    expect(book.state.failure).toContain('账号已切换');
    expect(store.operations.map(operation => operation.state)).toEqual(['pending', 'pending']);
    expect(server.orders.size).toBe(0);
    expect(server.commands).toHaveLength(1);
    // 原账号回来之后可以继续推送
    server.caller = 'editor';
    expect(await book.push()).toMatchObject({ applied: 2 });
  });

  it('没收到响应时以同一个幂等键自动重试：重试收到回执就按回执落地，不标为结果待确认', async () => {
    const server = new FakeOrderServer();
    const { book, waits } = setup({ server });
    await book.reload();
    await book.create(draft('K-1'));
    server.dropResponses = 1;
    expect(await book.push()).toEqual({ applied: 1, rejected: 0, unconfirmed: 0, stopped: null });
    expect(waits).toEqual([1000]);
    expect(server.commands).toHaveLength(2);
    expect(server.commands[1]['key']).toBe(server.commands[0]['key']);
    expect([...server.orders.values()]).toHaveLength(1);
  });

  it('等自动重试期间换了账号（AC#17）：重试被服务端按发起人拒绝，推送以身份不符结束、不再重试，操作仍标为未推送；原账号回来之后照常推送', async () => {
    const server = new FakeOrderServer();
    server.permissions.set('admin', ['read', 'edit']);
    const order = server.seed({ id: testUuid(), number: 'L-1', amount: 1 });
    const { book, store } = setup({ server });
    await store.pull();
    await book.reload();
    await book.create(draft('L-2'));
    await book.remove(order.id);
    // 请求因网络失败没到服务端；等重试的这段时间里另一个标签页退出并以管理员登录
    server.offline = true;
    const swapped = vi.spyOn(server, 'send').mockImplementationOnce(async command => {
      server.commands.push(command);
      server.offline = false;
      server.caller = 'admin';
      return { kind: 'no-response' };
    });
    const summary = await book.push();
    expect(summary).toEqual({ applied: 0, rejected: 0, unconfirmed: 0, stopped: 'identity' });
    expect(swapped).toHaveBeenCalledTimes(2);
    expect(store.operations.map(operation => operation.state)).toEqual(['pending', 'pending']);
    expect(book.state.orders.find(item => item.number === 'L-2')).toMatchObject({ marker: 'unpushed', local: true });
    expect(book.state.failure).toContain('账号已切换');
    expect(server.orders.size).toBe(1);
    server.caller = 'editor';
    expect(await book.push()).toMatchObject({ applied: 2, stopped: null });
    expect(server.orders.has(order.id)).toBe(false);
  });

  it('离线了就不再自动重试：这一个标为结果待确认', async () => {
    let online = true;
    const server = new FakeOrderServer();
    const { book, waits } = setup({ server, online: () => online });
    await book.reload();
    await book.create(draft('M-1'));
    server.offline = true;
    vi.spyOn(server, 'send').mockImplementationOnce(async () => {
      online = false;
      return { kind: 'no-response' };
    });
    expect(await book.push()).toMatchObject({ unconfirmed: 1, stopped: 'network' });
    expect(waits).toEqual([]);
  });

  it('离线时照常记下，推送与拉取停用并写明需要联网；联网后不自动推送', async () => {
    let online = false;
    const server = new FakeOrderServer();
    const send = vi.spyOn(server, 'send');
    const { book } = setup({ server, online: () => online });
    await book.reload();
    await book.create(draft('I-1'));
    expect(book.state).toMatchObject({ online: false, unpushed: 1 });
    await expect(book.push()).rejects.toMatchObject({ code: 'offline' });
    await expect(book.pull()).rejects.toMatchObject({ code: 'offline' });
    online = true;
    await book.reload();
    expect(book.state).toMatchObject({ online: true, unpushed: 1 });
    expect(send).not.toHaveBeenCalled();
    expect(await book.push()).toMatchObject({ applied: 1 });
  });

  it('推送进行中卸载（订单库锁定）：发完手上这一个就停，等它的回执写进订单库之后才空闲，之后才能关库', async () => {
    const server = new FakeOrderServer();
    const { book, store } = setup({ server });
    await book.reload();
    await book.create(draft('O-1'));
    await book.create(draft('O-2'));
    let open!: () => void;
    const gate = new Promise<void>(resolve => (open = resolve));
    const original = server.send;
    vi.spyOn(server, 'send').mockImplementationOnce(async command => {
      await gate;
      return original(command);
    });
    const pushing = book.push();
    await new Promise(resolve => setTimeout(resolve, 0));
    book.dispose();
    let idle = false;
    const waiting = book.idle().then(() => (idle = true));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(idle).toBe(false);
    open();
    await waiting;
    expect(store.operations.map(operation => operation.state)).toEqual(['applied', 'pending']);
    expect(server.commands).toHaveLength(1);
    await expect(pushing).resolves.toMatchObject({ applied: 1 });
  });

  it('推送与拉取互斥', async () => {
    const server = new FakeOrderServer();
    const { book } = setup({ server });
    await book.reload();
    await book.create(draft('J-1'));
    const pushing = book.push();
    await expect(book.pull()).rejects.toMatchObject({ code: 'running' });
    await pushing;
  });
});

describe('授权快照变了时不用拉取即重算（AC#10、AC#20）', () => {
  it('降权：写入口随订单库的授权快照停用，降权之前记下的操作原样保留、仍标为未推送；恢复编辑权之后不拉取即可推送', async () => {
    const server = new FakeOrderServer();
    const { book, store } = setup({ server });
    await book.reload();
    await book.create(draft('N-1'));
    const seen: boolean[] = [];
    book.subscribe(() => seen.push(book.state.canEdit));
    store.granted = new Set(['read']);
    store.grantsChanged();
    expect(book.state).toMatchObject({ canEdit: false, unpushed: 1 });
    expect(book.state.orders).toMatchObject([{ number: 'N-1', marker: 'unpushed' }]);
    expect(seen.at(-1)).toBe(false);
    await expect(book.push()).rejects.toMatchObject({ code: 'forbidden' });
    expect(server.commands).toHaveLength(0);
    store.granted = new Set(['read', 'edit']);
    store.grantsChanged();
    expect(book.state.canEdit).toBe(true);
    expect(await book.push()).toMatchObject({ applied: 1 });
  });

  it('卸载之后授权再变不再通知', async () => {
    const { book, store } = setup();
    await book.reload();
    const listener = vi.fn();
    book.subscribe(listener);
    book.dispose();
    store.grantsChanged();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('从被拒清单重新编辑（AC#9、AC#20、AC#23）', () => {
  it('被拒的建单：表单里是记下时的订单号、金额与订单项；改正那一条之后保存，记下新的建单、移出被拒清单，再推送订单与三条订单项一起落库', async () => {
    const server = new FakeOrderServer();
    server.maxQuantity = 5;
    const { book, store } = setup({ server });
    await book.reload();
    const items = [
      { name: '甲', unitPrice: 1, quantity: 1 },
      { name: '乙', unitPrice: 2, quantity: 9 },
      { name: '丙', unitPrice: 3, quantity: 1 }
    ];
    await book.create({ number: 'P-1', amount: 24, items });
    expect(await book.push()).toMatchObject({ rejected: 1 });
    const [rejected] = book.state.rejected;
    expect(rejected).toMatchObject({ type: 'create', reason: 'invalid', revisable: true });
    expect(rejected.message).toBe('第 2 条订单项（乙）的数量要在 1～5 之间');
    expect(server.orders.size).toBe(0);
    expect(book.state.orders).toEqual([]);

    const revision = book.revision(rejected.id)!;
    expect(revision).toEqual({ id: rejected.id, orderId: null, draft: { number: 'P-1', amount: 24, items } });
    const fixed = {
      ...revision.draft,
      items: items.map(item => (item.name === '乙' ? { ...item, quantity: 4 } : item))
    };
    const orderId = await book.revise(rejected.id, fixed);
    expect(book.state.rejected).toEqual([]);
    expect(book.state.orders).toMatchObject([{ id: orderId, number: 'P-1', marker: 'unpushed', local: true }]);
    expect(store.operations.map(operation => operation.state)).toEqual(['pending']);
    expect(await book.push()).toMatchObject({ applied: 1, rejected: 0 });
    expect(server.orders.get(orderId)!.items.map(item => [item.name, item.quantity])).toEqual([
      ['甲', 1],
      ['乙', 4],
      ['丙', 1]
    ]);
  });

  it('被拒的改单（已被他人修改）：拉取之后表单里是我的改法叠在云端最新的订单上；保存记下基于新版本的改单，推送生效', async () => {
    const server = new FakeOrderServer();
    const id = testUuid();
    server.seed({
      id,
      number: 'Q-1',
      amount: 10,
      items: [{ id: 'q1', orderId: id, name: '甲', unitPrice: 10, quantity: 1 }]
    });
    const { book, store } = setup({ server });
    await store.pull();
    await book.reload();
    await book.update(id, {
      number: 'Q-1',
      amount: 30,
      items: [
        { id: 'q1', name: '甲', unitPrice: 10, quantity: 3 },
        { name: '乙', unitPrice: 5, quantity: 1 }
      ]
    });
    server.orders.set(id, { ...server.orders.get(id)!, number: 'Q-1a', revision: 2 });
    await book.push();
    const [rejected] = book.state.rejected;
    expect(rejected).toMatchObject({ type: 'update', reason: 'stale', revisable: true });
    await book.pull();
    const revision = book.revision(rejected.id)!;
    expect(revision.orderId).toBe(id);
    expect(revision.draft).toMatchObject({ number: 'Q-1a', amount: 30 });
    expect(revision.draft.items.map(item => [item.name, item.quantity])).toEqual([
      ['甲', 3],
      ['乙', 1]
    ]);
    await book.revise(rejected.id, revision.draft);
    expect(book.state.rejected).toEqual([]);
    expect(store.operations.filter(operation => operation.state === 'pending')[0].change).toMatchObject({
      type: 'update',
      baseRevision: 2
    });
    expect(await book.push()).toMatchObject({ applied: 1 });
    expect(server.orders.get(id)).toMatchObject({ number: 'Q-1a', amount: 30, revision: 3 });
  });

  it('被拒的改单带着状态（已被他人修改）：重新编辑的初值带着被拒的状态；表单里没有状态这一项，保存时照样记下状态的变化，推送生效', async () => {
    const server = new FakeOrderServer();
    const member = server.seed({ id: testUuid(), number: 'S-1', amount: 5, status: 'completed' });
    const { book, store } = setup({ server });
    await store.pull();
    await book.reload();
    // 界面没有改状态的入口：经订单簿的改单记下（绕过界面）
    await book.update(member.id, { number: 'S-1', amount: 5, items: [], status: 'pending' });
    server.orders.set(member.id, { ...server.orders.get(member.id)!, number: 'S-1a', revision: 2 });
    await book.push();
    const [rejected] = book.state.rejected;
    expect(rejected).toMatchObject({ type: 'update', reason: 'stale', revisable: true });
    await book.pull();
    const revision = book.revision(rejected.id)!;
    expect(revision).toEqual({
      id: rejected.id,
      orderId: member.id,
      draft: { number: 'S-1a', amount: 5, items: [], status: 'pending' }
    });
    // 表单只有订单号、金额与订单项：保存时交回的内容不带状态
    const form = { number: revision.draft.number, amount: revision.draft.amount, items: revision.draft.items };
    await book.revise(rejected.id, form);
    expect(book.state.rejected).toEqual([]);
    expect(
      store.operations.filter(operation => operation.state === 'pending').map(operation => operation.change)
    ).toEqual([{ type: 'update', baseRevision: 2, order: { status: 'pending' } }]);
    expect(book.state.orders[0]).toMatchObject({ number: 'S-1a', status: 'pending', marker: 'unpushed' });
    expect(await book.push()).toMatchObject({ applied: 1, rejected: 0 });
    expect(server.orders.get(member.id)).toMatchObject({ number: 'S-1a', status: 'pending', revision: 3 });
  });

  it('状态动作、删除、云端已不存在的订单与用户订单的改单被拒：只能核对，不能重新编辑', async () => {
    const server = new FakeOrderServer();
    const gone = server.seed({ id: testUuid(), number: 'R-1' });
    // 成员建的订单：状态动作同用户订单一样按状态机裁决，已完成的不能取消
    const done = server.seed({ id: testUuid(), number: 'R-2', status: 'completed' });
    const customer = server.seed({ id: testUuid(), number: 'R-3', source: 'customer' });
    const { book, store } = setup({ server });
    await store.pull();
    await book.reload();
    await book.update(gone.id, { number: 'R-1', amount: 5, items: [] });
    await book.transition(done.id, 'cancel');
    await book.update(customer.id, { number: 'R-3', amount: 5, items: [] });
    server.orders.delete(gone.id);
    await book.push();
    // 拉取之前订单还在页面上：云端已不存在的那一条照样不能重新编辑（改了再推送只会再被拒一次）
    expect(book.state.rejected.map(item => [item.reason, item.revisable])).toEqual([
      ['not_found', false],
      ['state', false],
      ['invalid', false]
    ]);
    await book.pull();
    expect(book.state.rejected.map(item => [item.reason, item.revisable])).toEqual([
      ['not_found', false],
      ['state', false],
      ['invalid', false]
    ]);
    for (const item of book.state.rejected) expect(book.revision(item.id)).toBeNull();
    await expect(book.revise(book.state.rejected[0].id, draft('X'))).rejects.toMatchObject({ code: 'invalid' });
  });
});

describe('订单管理（ADMIN-US-287）', () => {
  it('状态动作与处理备注：确认并写备注、再完成；已完成的订单状态动作被拒；用户订单的明细修改与未取消的删除被服务端拒绝', async () => {
    const server = new FakeOrderServer();
    const customer = server.seed({
      id: testUuid(),
      number: 'U-1',
      source: 'customer',
      customerEmail: 'u***@example.com'
    });
    const { book, store } = setup({ server });
    await store.pull();
    await book.reload();
    await book.transition(customer.id, 'confirm', '已备货');
    expect(book.state.orders[0]).toMatchObject({ status: 'confirmed', note: '已备货', marker: 'unpushed' });
    await book.push();
    expect(server.orders.get(customer.id)).toMatchObject({ status: 'confirmed', note: '已备货', updatedBy: 'editor' });
    await book.transition(customer.id, 'complete');
    await book.push();
    expect(server.orders.get(customer.id)).toMatchObject({ status: 'completed', note: '已备货' });

    await book.pull();
    await book.transition(customer.id, 'cancel');
    await book.update(customer.id, { number: 'U-1', amount: 1, items: [] });
    await book.remove(customer.id);
    const summary = await book.push();
    expect(summary).toMatchObject({ applied: 0, rejected: 3 });
    expect(book.state.rejected.map(item => item.reason)).toEqual(['state', 'dependency', 'dependency']);
    expect(server.orders.get(customer.id)!.status).toBe('completed');
  });

  it('已取消的用户订单：没有成员管理权的删除被拒，有的删除生效', async () => {
    const server = new FakeOrderServer();
    const cancelled = server.seed({ id: testUuid(), number: 'U-2', source: 'customer', status: 'cancelled' });
    server.permissions.set('admin', ['read', 'edit', 'manage']);
    const editor = setup({ server });
    await editor.store.pull();
    await editor.book.reload();
    await editor.book.remove(cancelled.id);
    expect(await editor.book.push()).toMatchObject({ rejected: 1 });
    expect(editor.book.state.rejected).toMatchObject([
      { reason: 'forbidden', message: '删除用户下的订单要有成员管理权限' }
    ]);
    expect(editor.book.state.orders.map(order => order.id)).toEqual([cancelled.id]);
    const admin = setup({ user: 'admin', server });
    server.caller = 'admin';
    await admin.store.pull();
    await admin.book.reload();
    await admin.book.remove(cancelled.id);
    expect(await admin.book.push()).toMatchObject({ applied: 1 });
    expect(server.orders.has(cancelled.id)).toBe(false);
  });

  it('状态机（两种来源一样）：确认只对待处理、完成只对已确认、取消与备注只对待处理与已确认', () => {
    expect(transitionTarget('pending', 'confirm')).toBe('confirmed');
    expect(transitionTarget('confirmed', 'confirm')).toBeNull();
    expect(transitionTarget('confirmed', 'complete')).toBe('completed');
    expect(transitionTarget('pending', 'complete')).toBeNull();
    expect(transitionTarget('confirmed', 'cancel')).toBe('cancelled');
    expect(transitionTarget('completed', 'cancel')).toBeNull();
    expect(transitionTarget('pending', 'note')).toBe('pending');
    expect(transitionTarget('cancelled', 'note')).toBeNull();
  });

  it('成员建的订单（AC#5）：改单（带修订号）可以把状态改成四种中的任何一种，把已完成的改回待处理；状态动作与处理备注照样按状态机，已完成的再确认在本机不改状态、推送按状态规则被拒', async () => {
    const server = new FakeOrderServer();
    const member = server.seed({ id: testUuid(), number: 'M-1', amount: 5, status: 'completed' });
    const { book, store } = setup({ server });
    await store.pull();
    await book.reload();
    // 界面没有改状态的入口：经订单簿的改单记下（绕过界面），只记变化的部分
    await book.update(member.id, { number: 'M-1', amount: 5, items: [], status: 'pending' });
    expect(store.operations[0].change).toEqual({ type: 'update', baseRevision: 1, order: { status: 'pending' } });
    expect(book.state.orders[0]).toMatchObject({ status: 'pending', revision: 2, marker: 'unpushed' });
    // 状态没变时不记操作
    await book.update(member.id, { number: 'M-1', amount: 5, items: [], status: 'pending' });
    expect(store.operations).toHaveLength(1);
    await book.update(member.id, { number: 'M-1', amount: 5, items: [], status: 'cancelled' });
    await book.update(member.id, { number: 'M-1', amount: 5, items: [], status: 'confirmed' });
    expect(store.operations.map(operation => operation.change)).toMatchObject([
      { baseRevision: 1 },
      { baseRevision: 2, order: { status: 'cancelled' } },
      { baseRevision: 3, order: { status: 'confirmed' } }
    ]);
    await book.transition(member.id, 'complete', '已发货');
    expect(book.state.orders[0]).toMatchObject({ status: 'completed', note: '已发货' });
    expect(await book.push()).toEqual({ applied: 4, rejected: 0, unconfirmed: 0, stopped: null });
    expect(server.orders.get(member.id)).toMatchObject({ status: 'completed', note: '已发货', revision: 5 });
    await book.pull();
    expect(book.state.orders[0]).toMatchObject({ status: 'completed', note: '已发货', marker: 'none' });

    // 已完成的成员订单上确认：本机叠加同样按状态机（状态不变），推送按状态规则被拒，服务端不变
    await book.transition(member.id, 'confirm');
    expect(book.state.orders[0]).toMatchObject({ status: 'completed', marker: 'unpushed' });
    expect(await book.push()).toMatchObject({ applied: 0, rejected: 1 });
    expect(book.state.rejected).toMatchObject([
      { type: 'confirm', reason: 'state', message: '只有待处理的订单能确认', revisable: false }
    ]);
    expect(server.orders.get(member.id)).toMatchObject({ status: 'completed', revision: 5 });
  });

  it('两人同时处理同一张成员建的订单（契约 C14）：先到的生效；后到的确认按状态机被拒并写明原因，后到的改状态（旧修订号）按已被他人修改被拒，先到的处理不被覆盖', async () => {
    const server = new FakeOrderServer();
    const member = server.seed({ id: testUuid(), number: 'M-3' });
    server.permissions.set('other', ['read', 'edit']);
    const first = setup({ server });
    const second = setup({ server });
    const other = setup({ user: 'other', server });
    for (const device of [first, second, other]) {
      await device.store.pull();
      await device.book.reload();
    }
    // 两台设备离线时基于待处理（修订号 1）各记下一个操作：一个确认，一个把状态改成已取消
    await first.book.transition(member.id, 'confirm');
    await second.book.update(member.id, { number: 'M-3', amount: 0, items: [], status: 'cancelled' });
    // 另一名成员先确认、再完成，先推送
    server.caller = 'other';
    await other.book.transition(member.id, 'confirm');
    await other.book.transition(member.id, 'complete');
    expect(await other.book.push()).toMatchObject({ applied: 2, rejected: 0 });
    expect(server.orders.get(member.id)).toMatchObject({ status: 'completed', revision: 3 });

    server.caller = 'editor';
    expect(await first.book.push()).toMatchObject({ applied: 0, rejected: 1 });
    expect(first.book.state.rejected).toMatchObject([
      { type: 'confirm', reason: 'state', message: '只有待处理的订单能确认', revisable: false }
    ]);
    expect(await second.book.push()).toMatchObject({ applied: 0, rejected: 1 });
    expect(second.book.state.rejected).toMatchObject([
      { type: 'update', reason: 'stale', message: '这张订单已被他人修改', revisable: true }
    ]);
    expect(server.orders.get(member.id)).toMatchObject({ status: 'completed', revision: 3, updatedBy: 'other' });
  });

  it('用户订单的改单带着状态（绕过界面把已确认的改回待处理）：本机先叠上，推送被拒（不合规则）并写明原因、进被拒清单，订单回到云端的状态', async () => {
    const server = new FakeOrderServer();
    const customer = server.seed({ id: testUuid(), number: 'U-3', source: 'customer', status: 'confirmed' });
    const { book, store } = setup({ server });
    await store.pull();
    await book.reload();
    await book.update(customer.id, { number: 'U-3', amount: 0, items: [], status: 'pending' });
    expect(book.state.orders[0]).toMatchObject({ status: 'pending', marker: 'unpushed' });
    expect(await book.push()).toMatchObject({ applied: 0, rejected: 1 });
    expect(book.state.rejected).toMatchObject([
      { type: 'update', reason: 'invalid', message: '用户下的订单明细与金额不可改', revisable: false }
    ]);
    expect(book.state.orders[0]).toMatchObject({ status: 'confirmed', marker: 'none' });
    expect(server.orders.get(customer.id)).toMatchObject({ status: 'confirmed', revision: 1 });
  });

  it('替身服务端与迁移同一套改单规则：成员建的订单改成不认识的状态、改订单号与金额之外的字段，都被拒（不合规则）', async () => {
    const server = new FakeOrderServer();
    const member = server.seed({ id: testUuid(), number: 'M-2' });
    server.permissions.set('editor', ['read', 'edit']);
    const send = (order: Record<string, unknown>) =>
      server.send({
        key: testUuid(),
        initiator: 'editor',
        ...workspace,
        type: 'update',
        orderId: member.id,
        baseRevision: 1,
        order
      });
    expect(await send({ status: 'shipped' })).toMatchObject({
      kind: 'receipt',
      receipt: { status: 'rejected', reason: 'invalid', message: '订单状态只能是待处理、已确认、已完成或已取消' }
    });
    expect(await send({ teamId: 'other' })).toMatchObject({
      kind: 'receipt',
      receipt: { status: 'rejected', reason: 'invalid', message: '改单只能改订单号、金额与状态；工作台归属不能修改' }
    });
    expect(server.orders.get(member.id)).toMatchObject({ status: 'pending', revision: 1 });
  });

  it('叠加：按记下的顺序；删除让订单消失；建单之后的改单叠在本机建的订单上；被拒与撤销的不叠', () => {
    const op = (seq: number, change: object, state = 'pending', orderId = 'o1') => ({
      id: `op${seq}`,
      key: `k${seq}`,
      initiator: 'u',
      seq,
      orderId,
      change: change as never,
      state: state as never,
      reason: null,
      message: null,
      revision: null,
      recordedAt: seq
    });
    const views = overlayOrders({
      orders: [],
      items: [],
      operations: [
        op(2, { type: 'update', baseRevision: 1, order: { amount: 7 } }),
        op(1, { type: 'create', order: { number: 'N', amount: 1 }, items: [] }),
        op(3, { type: 'update', baseRevision: 2, order: { amount: 99 } }, 'rejected'),
        op(4, { type: 'update', baseRevision: 2, order: { amount: 50 } }, 'undone'),
        op(5, { type: 'create', order: { number: 'X', amount: 1 }, items: [] }, 'pending', 'o2'),
        op(6, { type: 'delete', baseRevision: 1 }, 'pending', 'o2')
      ]
    });
    expect(views).toMatchObject([{ id: 'o1', amount: 7, revision: 2, marker: 'unpushed', local: true }]);
  });
});
