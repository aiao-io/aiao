import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collaborationEnMessages } from '../messages.js';
import { orderCopyKey } from './order-copy.js';
import type { OrderDatabase } from './order-database.js';
import { mountOrderPage } from './order-view.js';
import { FakeOrderServer, MemoryOrderStore, testUuid } from './order.testing.js';
import type { AuthSession } from './session.js';
import { focusOpenForm, registerSpaceUnsavedSink } from './space-leave.js';
import type { SpaceLocks } from './space-lock.js';
import { useTranslation } from './translate.js';
import { disposeUiSdkDom, installUiSdkDom } from './ui-sdk-dom.testing.js';

/**
 * 订单页（ADMIN-US-284、ADMIN-US-287）：三端共用的原生 DOM。列表、筛选与待处理的用户订单数，详情与处理备注的可见提示，按权限与状态
 * 显隐的入口，推送与拉取的常驻说明、离线与无权时的呈现，本机记录的未推送条数，表单的未保存输入报给工作台。
 */
let window: Window;
beforeEach(async () => {
  window = new Window({ url: 'https://app.example/orders' });
  await installUiSdkDom(window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('location', window.location);
  vi.stubGlobal('localStorage', window.localStorage);
});
afterEach(async () => {
  vi.restoreAllMocks();
  useTranslation(undefined);
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

/** 全局会话的替身：账号、在线状态与 `change` 事件。 */
class TestSession {
  readonly #listeners = new Set<() => void>();
  online = true;
  readonly auth = {};
  constructor(readonly user: { id: string } | null = { id: 'editor' }) {}
  databaseIdentityFor(userId: string) {
    return { scope: 'https://team.test', subject: userId };
  }
  addEventListener(_type: 'change', listener: () => void) {
    this.#listeners.add(listener);
  }
  removeEventListener(_type: 'change', listener: () => void) {
    this.#listeners.delete(listener);
  }
  /** 会话变化（联网、断网）。 */
  changed() {
    for (const listener of [...this.#listeners]) listener();
  }
}

/** 同步工作台的替身：进入的是哪个工作台与工作台副本的授权快照，变了就通知。 */
class TestWorkbench {
  readonly #listeners = new Set<() => void>();
  state: { space: { teamId: string; appId: string } | null } = { space: { teamId: 'team', appId: 'app' } };
  access: { status: 'unknown' | 'known'; permissions: readonly string[] } = {
    status: 'known',
    permissions: ['read', 'edit']
  };
  subscribe(listener: () => void) {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }
  /** 工作台副本变了（移出、重新加入、角色变了）；不给的部分不变，什么都不给时只是通知一次（例如别的成员变了）。 */
  set(patch: { space?: { teamId: string; appId: string } | null; permissions?: readonly string[] } = {}) {
    if (patch.space !== undefined) this.state = { space: patch.space };
    if (patch.permissions) this.access = { status: 'known', permissions: patch.permissions };
    for (const listener of [...this.#listeners]) listener();
  }
}

/** 英文界面的翻译函数：按 `collaboration.<中文原文>` 查英文目录，再填占位符。 */
const english = (key: string, values: Record<string, string>) =>
  collaborationEnMessages[key].replace(/\{(v\d+)\}/g, (_match, name: string) => values[name]);

/** Web Locks 的替身：记下持锁与放锁。 */
function fakeLocks() {
  const held: string[] = [];
  const locks: SpaceLocks = {
    request: async (name, _options, callback) => {
      held.push(name);
      const result = await callback(null);
      held.splice(held.indexOf(name), 1);
      return result;
    }
  };
  return { locks, held };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const query = (testid: string) => document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
const all = (testid: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)];

async function mount(
  options: {
    store?: MemoryOrderStore;
    server?: FakeOrderServer;
    session?: TestSession;
    storage?: Storage;
    workbench?: TestWorkbench;
    translate?: (key: string, values: Record<string, string>) => string;
    wait?: boolean;
  } = {}
) {
  const server = options.server ?? new FakeOrderServer();
  if (!server.permissions.has('editor')) server.permissions.set('editor', ['read', 'edit']);
  const store = options.store ?? new MemoryOrderStore(server);
  const session = options.session ?? new TestSession();
  const { locks, held } = fakeLocks();
  const host = document.createElement('div');
  document.body.append(host);
  const opened = vi.fn(async () => Object.assign(store, { scope: {}, rxdb: {} }) as unknown as OrderDatabase);
  const workbench = options.workbench ?? new TestWorkbench();
  const unmount = mountOrderPage(host, {
    createOrderDatabase: vi.fn(),
    workbench,
    session: session as unknown as AuthSession,
    storage: options.storage ?? localStorage,
    locks,
    open: opened,
    send: command => server.send(command),
    ...(options.translate && { translate: options.translate })
  });
  if (options.wait !== false) await vi.waitFor(() => expect(query('orders-loading')).toBeNull());
  return { server, store, session, host, unmount, opened, held, workbench };
}

const click = async (node: HTMLElement | null) => {
  node!.click();
  await settle();
  await settle();
};

const type = (node: HTMLElement | null, value: string) => {
  const input = node as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
};

describe('订单页的入口与说明（ADMIN-US-284 AC#1、AC#13）', () => {
  it('推送与拉取订单两个入口，旁边常驻「直接生效，不经变更请求」；页面自己显示未推送的条数', async () => {
    const { held } = await mount();
    expect(query('orders-page')!.querySelector('h1')!.textContent).toBe('订单');
    expect(query('orders-push')!.textContent).toContain('推送订单');
    expect(query('orders-pull')!.textContent).toContain('拉取订单');
    expect(query('orders-direct-hint')!.textContent).toBe('直接生效，不经变更请求');
    expect(query('orders-unpushed')!.dataset['count']).toBe('0');
    expect(query('orders-empty')!.textContent).toBe('还没有订单');
    expect(held).toEqual([`admin-collaboration-space-open:${JSON.stringify(['editor', 'team', 'app'])}`]);
  });

  it('新增一张带两条订单项的订单：标为未推送、只在此设备，条数与本机记录随之变化；推送之后写明已生效的个数', async () => {
    const { server } = await mount();
    await click(query('orders-create'));
    const form = query('orders-form') as HTMLDialogElement;
    expect(form.open).toBe(true);
    type(query('orders-form-number'), 'A-100');
    type(query('orders-form-amount'), '30');
    await click(query('orders-form-item-add'));
    await click(query('orders-form-item-add'));
    const names = all('orders-form-item-name');
    const prices = all('orders-form-item-price');
    type(names[0], '甲');
    type(prices[0], '10');
    type(names[1], '乙');
    type(prices[1], '20');
    await click(query('orders-form-save'));
    expect(query('orders-form')).toBeNull();
    const row = query('orders-row')!;
    expect(row.dataset).toMatchObject({ marker: 'unpushed', status: 'pending', source: 'member' });
    expect(query('orders-marker')!.textContent).toBe('未推送，只在此设备');
    expect(query('orders-unpushed')!.dataset['count']).toBe('1');
    expect(query('orders-detail-facts')!.textContent).toContain('合计 30.00');
    expect(all('orders-detail-item')).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem(orderCopyKey({ userId: 'editor', teamId: 'team', appId: 'app' }))!)).toEqual(
      {
        teamId: 'team',
        appId: 'app',
        unpushed: 1
      }
    );

    await click(query('orders-push'));
    expect(query('orders-summary')!.dataset).toMatchObject({ applied: '1', rejected: '0', unconfirmed: '0' });
    expect(query('orders-summary')!.textContent).toContain('已生效 1 个，被拒 0 个，结果待确认 0 个');
    expect(query('orders-row')!.dataset['marker']).toBe('applied');
    expect(server.orders.size).toBe(1);
  });

  it('表单格式不对时写明原因、不记操作', async () => {
    const { store } = await mount();
    await click(query('orders-create'));
    await click(query('orders-form-save'));
    expect(query('orders-form-error')!.textContent).toBe('订单号不能为空');
    expect(store.operations).toHaveLength(0);
  });

  it('有待拉取的变更时写明条数，拉取之前列表不自行变化（AC#2）', async () => {
    const server = new FakeOrderServer();
    const { store } = await mount({ server });
    server.seed({ id: testUuid(), number: 'R-1' });
    store.setPullable(2);
    await settle();
    expect(query('orders-pullable')!.dataset['count']).toBe('2');
    expect(query('orders-row')).toBeNull();
    await click(query('orders-pull'));
    expect(query('orders-pullable')).toBeNull();
    expect(all('orders-row').map(row => row.textContent)).toEqual([expect.stringContaining('R-1')]);
  });

  it('撤销与重做只作用在未推送的操作上', async () => {
    const { store } = await mount();
    await click(query('orders-create'));
    type(query('orders-form-number'), 'U-1');
    await click(query('orders-form-save'));
    expect((query('orders-undo') as HTMLButtonElement).disabled).toBe(false);
    await click(query('orders-undo'));
    expect(query('orders-row')).toBeNull();
    expect(query('orders-unpushed')!.dataset['count']).toBe('0');
    await click(query('orders-redo'));
    expect(query('orders-unpushed')!.dataset['count']).toBe('1');
    expect(store.operations.map(operation => operation.state)).toEqual(['pending']);
  });
});

describe('离线与没有编辑权（ADMIN-US-284 AC#3、AC#8、AC#10）', () => {
  it('离线：推送与拉取停用并写明需要联网，操作照常记下', async () => {
    const session = new TestSession();
    session.online = false;
    await mount({ session });
    expect(query('orders-offline')).not.toBeNull();
    expect((query('orders-push') as HTMLButtonElement).disabled).toBe(true);
    expect((query('orders-pull') as HTMLButtonElement).disabled).toBe(true);
    expect(query('orders-push-blocked')!.textContent).toContain('需要联网才能推送订单');
    expect(query('orders-push')!.getAttribute('aria-describedby')).toBe('orders-push-blocked');
    await click(query('orders-create'));
    type(query('orders-form-number'), 'O-1');
    await click(query('orders-form-save'));
    expect(query('orders-row')!.dataset['marker']).toBe('unpushed');
    // 联网之后不自动推送，只提示有未推送的订单操作
    session.online = true;
    session.changed();
    await settle();
    expect(query('orders-unpushed-hint')).not.toBeNull();
    expect((query('orders-push') as HTMLButtonElement).disabled).toBe(false);
  });

  it('只读成员：没有新增、编辑、删除与状态动作的入口，推送停用并写明原因；读得到全部订单', async () => {
    const server = new FakeOrderServer();
    server.seed({ id: testUuid(), number: 'V-1', source: 'customer', customerEmail: 'v***@example.com' });
    const store = new MemoryOrderStore(server);
    store.granted = new Set(['read']);
    await store.pull();
    await mount({ server, store });
    expect(query('orders-create')).toBeNull();
    expect(query('orders-undo')).toBeNull();
    expect(query('orders-readonly')!.textContent).toContain('没有编辑权');
    expect((query('orders-push') as HTMLButtonElement).disabled).toBe(true);
    expect(query('orders-push-blocked')!.textContent).toContain('没有编辑权，不能推送订单操作');
    await click(query('orders-open'));
    expect(query('orders-detail')).not.toBeNull();
    expect(query('orders-confirm')).toBeNull();
    expect(query('orders-note-input')).toBeNull();
    expect(query('orders-delete')).toBeNull();
  });
});

/** 用表单新建一张订单（订单项：品名、单价、数量）。 */
async function createOrder(number: string, items: readonly [string, number, number][] = []) {
  await click(query('orders-create'));
  type(query('orders-form-number'), number);
  type(query('orders-form-amount'), String(items.reduce((sum, [, price, quantity]) => sum + price * quantity, 0)));
  for (const [index, [name, price, quantity]] of items.entries()) {
    await click(query('orders-form-item-add'));
    type(all('orders-form-item-name')[index], name);
    type(all('orders-form-item-price')[index], String(price));
    type(all('orders-form-item-quantity')[index], String(quantity));
  }
  await click(query('orders-form-save'));
}

describe('授权变了不用刷新（ADMIN-US-284 AC#10、AC#17、AC#20）', () => {
  /** 订单库的授权快照重读时取服务端此刻的权限。 */
  function remote(server: FakeOrderServer) {
    return new MemoryOrderStore(server, () => server.permissions.get('editor') ?? []);
  }

  it('工作台副本看到降权：订单页重读订单库的授权，不刷新即停用写入口与推送并写明原因，已记下的操作仍标为未推送；恢复编辑权之后不拉取即可推送', async () => {
    const server = new FakeOrderServer();
    const store = remote(server);
    const { workbench } = await mount({ server, store });
    await createOrder('W-1');
    server.permissions.set('editor', ['read']);
    workbench.set({ permissions: ['read'] });
    await vi.waitFor(() => expect(query('orders-readonly')).not.toBeNull());
    expect(store.refreshedGrants).toBe(1);
    expect(query('orders-create')).toBeNull();
    expect((query('orders-push') as HTMLButtonElement).disabled).toBe(true);
    expect(query('orders-push-blocked')!.textContent).toContain('没有编辑权，不能推送订单操作');
    expect(query('orders-row')!.dataset['marker']).toBe('unpushed');
    expect(query('orders-unpushed')!.dataset['count']).toBe('1');
    // 工作台的其他变化（授权没变、与订单库也对得上）不再重读
    workbench.set();
    await settle();
    expect(store.refreshedGrants).toBe(1);

    server.permissions.set('editor', ['read', 'edit']);
    workbench.set({ permissions: ['read', 'edit'] });
    await vi.waitFor(() => expect((query('orders-push') as HTMLButtonElement).disabled).toBe(false));
    expect(query('orders-readonly')).toBeNull();
    expect(server.commands).toHaveLength(0);
    await click(query('orders-push'));
    expect(query('orders-summary')!.dataset['applied']).toBe('1');
  });

  it('推送时授权快照来不及刷新：操作被服务端拒绝（没有编辑权）、进被拒清单，写入口停用；恢复编辑权之后从被拒清单重新编辑并推送（AC#20）', async () => {
    const server = new FakeOrderServer();
    const store = remote(server);
    const { workbench } = await mount({ server, store });
    await createOrder('S-1', [['甲', 1, 1]]);
    // 服务端已降权，此设备的两份授权快照都还以为有编辑权
    server.permissions.set('editor', ['read']);
    await click(query('orders-push'));
    expect(query('orders-summary')!.dataset['rejected']).toBe('1');
    expect(all('orders-rejected-item').map(item => item.dataset['reason'])).toEqual(['forbidden']);
    expect(query('orders-rejected-revise')).toBeNull();
    expect(query('orders-create')).toBeNull();
    expect(query('orders-row')).toBeNull();

    server.permissions.set('editor', ['read', 'edit']);
    workbench.set();
    await vi.waitFor(() => expect(query('orders-rejected-revise')).not.toBeNull());
    await click(query('orders-rejected-revise'));
    expect((query('orders-form-number') as HTMLInputElement).value).toBe('S-1');
    expect(all('orders-form-item-name').map(input => (input as HTMLInputElement).value)).toEqual(['甲']);
    await click(query('orders-form-save'));
    expect(query('orders-rejected')).toBeNull();
    expect(query('orders-row')!.dataset['marker']).toBe('unpushed');
    await click(query('orders-push'));
    expect(query('orders-summary')!.dataset['applied']).toBe('1');
    expect([...server.orders.values()].map(order => order.number)).toEqual(['S-1']);
  });

  it('只刷新令牌（同一个账号）：订单库不关、页面不变，推送照常完成（AC#17）', async () => {
    const { session, store, opened } = await mount();
    await createOrder('V-1');
    session.changed();
    await settle();
    expect(store.closed).toBe(false);
    expect(opened).toHaveBeenCalledOnce();
    await click(query('orders-push'));
    expect(query('orders-summary')!.dataset['applied']).toBe('1');
  });
});

describe('失去查看权时锁定（ADMIN-US-284 AC#11）', () => {
  it('移出工作台：订单库关掉、订单不展示，写明已锁定；重新加入并在线验证之后解锁，未推送的订单操作仍在', async () => {
    const reports: boolean[] = [];
    const unregister = registerSpaceUnsavedSink(dirty => reports.push(dirty));
    const { workbench, store, opened, held } = await mount();
    await createOrder('X-1');
    // 锁定时打开着的表单里的输入不保留（同工作台副本被移出时，ADMIN-US-233 AC#4）
    await click(query('orders-create'));
    type(query('orders-form-number'), 'X-2');
    expect(reports.at(-1)).toBe(true);
    workbench.set({ space: null });
    await vi.waitFor(() => expect(query('orders-locked')).not.toBeNull());
    expect(query('orders-form')).toBeNull();
    expect(reports.at(-1)).toBe(false);
    unregister();
    expect(store.closed).toBe(true);
    expect(query('orders-table')).toBeNull();
    expect(query('orders-push')).toBeNull();
    await vi.waitFor(() => expect(held).toEqual([]));

    store.closed = false;
    workbench.set({ space: { teamId: 'team', appId: 'app' } });
    await vi.waitFor(() => expect(query('orders-row')).not.toBeNull());
    expect(opened).toHaveBeenCalledTimes(2);
    expect(query('orders-locked')).toBeNull();
    expect(query('orders-row')!.dataset['marker']).toBe('unpushed');
    expect(query('orders-unpushed')!.dataset['count']).toBe('1');
  });

  it('锁定之后马上又能看（离开又回到工作台）：等上一个订单库关完才重新打开，不同时开着同一个库', async () => {
    const { workbench, store, opened } = await mount();
    const close = vi.spyOn(store, 'close');
    workbench.set({ space: null });
    workbench.set({ space: { teamId: 'team', appId: 'app' } });
    await vi.waitFor(() => expect(opened).toHaveBeenCalledTimes(2));
    expect(close).toHaveBeenCalledOnce();
    expect(close.mock.invocationCallOrder[0]).toBeLessThan(opened.mock.invocationCallOrder[1]);
    await vi.waitFor(() => expect(query('orders-locked')).toBeNull());
    expect(query('orders-empty')).not.toBeNull();
  });

  it('同一个标签页里换了账号：关掉上一个账号的订单库，按新账号打开它自己的（看不到上一个账号未推送的操作）', async () => {
    const { session, store, opened } = await mount();
    await createOrder('S-9');
    Object.assign(session, { user: { id: 'admin' } });
    session.changed();
    await vi.waitFor(() => expect(opened).toHaveBeenCalledTimes(2));
    expect(store.closed).toBe(true);
    expect(opened.mock.calls[1]).toMatchObject([
      expect.anything(),
      { userId: 'admin', teamId: 'team', appId: 'app' },
      { subject: 'admin' },
      expect.anything()
    ]);
  });

  it('工作台副本的授权里没有查看权：同样锁定；不在工作台里时不打开订单库', async () => {
    const { workbench, store } = await mount();
    workbench.set({ permissions: [] });
    await vi.waitFor(() => expect(query('orders-locked')).not.toBeNull());
    expect(store.closed).toBe(true);

    document.body.replaceChildren();
    const away = new TestWorkbench();
    away.state = { space: null };
    const { opened } = await mount({ workbench: away, wait: false });
    await settle();
    expect(opened).not.toHaveBeenCalled();
    expect(query('orders-loading')).not.toBeNull();
    const denied = new TestWorkbench();
    denied.access = { status: 'known', permissions: [] };
    document.body.replaceChildren();
    const second = await mount({ workbench: denied, wait: false });
    await settle();
    expect(second.opened).not.toHaveBeenCalled();
    expect(query('orders-locked')).not.toBeNull();
  });
});

describe('被拒的建单改正之后再推送（ADMIN-US-284 AC#23、AC#16）', () => {
  it('一条订单项超过上限：整个建单被拒并写明是哪一条（英文界面按模式翻译）；从被拒清单重新编辑、改正那一条之后再推送，订单与三条订单项一起落库', async () => {
    const server = new FakeOrderServer();
    server.maxQuantity = 5;
    await mount({ server, translate: english });
    await createOrder('Y-1', [
      ['甲', 1, 1],
      ['乙', 2, 9],
      ['丙', 3, 1]
    ]);
    await click(query('orders-push'));
    expect(server.orders.size).toBe(0);
    const [item] = all('orders-rejected-item');
    expect(item.dataset['reason']).toBe('invalid');
    expect(item.textContent).toContain('Item 2 (乙) needs a quantity from 1 to 5');
    await click(query('orders-rejected-revise'));
    expect(query('orders-form-rejected')!.textContent).toBe('Item 2 (乙) needs a quantity from 1 to 5');
    type(all('orders-form-item-quantity')[1], '4');
    await click(query('orders-form-save'));
    expect(query('orders-rejected')).toBeNull();
    await click(query('orders-push'));
    const [order] = [...server.orders.values()];
    expect(order.number).toBe('Y-1');
    expect(order.items.map(entry => [entry.name, entry.quantity])).toEqual([
      ['甲', 1],
      ['乙', 4],
      ['丙', 1]
    ]);
  });

  it('状态动作被拒只能核对，没有重新编辑', async () => {
    const server = new FakeOrderServer();
    // 成员建的订单：状态动作同用户订单一样按状态机裁决（ADMIN-US-287，契约 C14）
    const order = server.seed({ id: testUuid(), number: 'Z-1', status: 'confirmed' });
    const store = new MemoryOrderStore(server);
    await store.pull();
    await mount({ server, store });
    await click(query('orders-open'));
    await click(query('orders-cancel'));
    server.orders.set(order.id, { ...server.orders.get(order.id)!, status: 'completed' });
    await click(query('orders-push'));
    expect(query('orders-rejected-item')).not.toBeNull();
    expect(query('orders-rejected-revise')).toBeNull();
    expect(query('orders-rejected-dismiss')).not.toBeNull();
  });
});

describe('订单管理（ADMIN-US-287 AC#1～AC#4、AC#11）', () => {
  async function seeded(granted = ['read', 'edit']) {
    const server = new FakeOrderServer();
    const at = (day: number) => Date.parse(`2026-12-0${day}T00:00:00Z`);
    const orders = {
      member: server.seed({ id: testUuid(), number: 'M-1', placedAt: at(1) }),
      pending: server.seed({
        id: testUuid(),
        number: 'C-1',
        source: 'customer',
        customerEmail: 'a***@example.com',
        placedAt: at(2),
        items: []
      }),
      confirmed: server.seed({
        id: testUuid(),
        number: 'C-2',
        source: 'customer',
        status: 'confirmed',
        placedAt: at(3)
      }),
      completed: server.seed({
        id: testUuid(),
        number: 'C-3',
        source: 'customer',
        status: 'completed',
        placedAt: at(4)
      }),
      cancelled: server.seed({
        id: testUuid(),
        number: 'C-4',
        source: 'customer',
        status: 'cancelled',
        placedAt: at(5)
      })
    };
    const store = new MemoryOrderStore(server);
    store.granted = new Set(granted);
    await store.pull();
    const mounted = await mount({ server, store });
    return { ...mounted, orders };
  }

  const select = (testid: string, value: string) => {
    const control = query(testid) as HTMLSelectElement;
    control.value = value;
    control.dispatchEvent(new window.Event('change') as unknown as Event);
  };
  const rowOf = (id: string) =>
    document.querySelector<HTMLElement>(`[data-testid="orders-row"][data-order-id="${id}"]`);
  const open = (id: string) => click(rowOf(id)!.querySelector<HTMLElement>('[data-testid="orders-open"]'));

  it('列表有订单号、来源、下单人、状态、合计与下单时间；按状态与来源筛选；写明待处理的用户订单有几张', async () => {
    const { orders } = await seeded();
    expect([...query('orders-table')!.querySelectorAll('th')].map(th => th.textContent)).toEqual([
      '订单号',
      '来源',
      '下单人',
      '状态',
      '合计',
      '下单时间',
      '本机标记'
    ]);
    expect(all('orders-row')).toHaveLength(5);
    const pending = rowOf(orders.pending.id)!;
    expect([...pending.querySelectorAll('td')].slice(0, 5).map(td => td.textContent)).toEqual([
      'C-1',
      '用户下的',
      'a***@example.com',
      '待处理',
      '0.00'
    ]);
    expect(rowOf(orders.member.id)!.querySelectorAll('td')[2].textContent).toBe('—');
    expect(query('orders-pending-customers')!.dataset['count']).toBe('1');
    select('orders-filter-status', 'cancelled');
    expect(all('orders-row').map(row => row.dataset['orderId'])).toEqual([orders.cancelled.id]);
    select('orders-filter-status', 'all');
    select('orders-filter-source', 'member');
    expect(all('orders-row').map(row => row.dataset['orderId'])).toEqual([orders.member.id]);
  });

  it('用户订单的详情写明处理备注下单的用户看得到；确认并写备注记成未推送的操作，推送之后服务端依次已确认', async () => {
    const { orders, server } = await seeded();
    await open(orders.pending.id);
    expect(query('orders-note-hint')!.textContent).toBe('用户订单的处理备注，下单的用户看得到');
    expect(query('orders-edit')).toBeNull();
    expect(query('orders-delete')).toBeNull();
    type(query('orders-note-input'), '今天发货');
    await click(query('orders-confirm'));
    expect(rowOf(orders.pending.id)!.dataset).toMatchObject({ status: 'confirmed', marker: 'unpushed' });
    expect(query('orders-detail-note')!.textContent).toBe('处理备注：今天发货');
    await click(query('orders-push'));
    expect(server.orders.get(orders.pending.id)).toMatchObject({ status: 'confirmed', note: '今天发货' });
  });

  it('已完成与已取消的订单没有状态动作；已取消的用户订单对编辑者没有删除入口，持有成员管理权时才有；成员建的订单可以改、可以删', async () => {
    const editor = await seeded();
    await open(editor.orders.completed.id);
    expect(query('orders-no-actions')).not.toBeNull();
    await open(editor.orders.cancelled.id);
    expect(query('orders-no-actions')).not.toBeNull();
    expect(query('orders-delete')).toBeNull();
    await open(editor.orders.member.id);
    expect(query('orders-edit')).not.toBeNull();
    expect(query('orders-delete')).not.toBeNull();
    expect(query('orders-note-hint')).toBeNull();
    editor.unmount();

    const admin = await seeded(['read', 'edit', 'manage']);
    await open(admin.orders.cancelled.id);
    expect(query('orders-delete')).not.toBeNull();
    expect(query('orders-confirm')).toBeNull();
  });

  it('只写处理备注要先写备注；被服务端拒绝的操作进被拒清单，核对之后移出', async () => {
    const { orders, server } = await seeded();
    await open(orders.confirmed.id);
    await click(query('orders-note'));
    expect(query('orders-notice')!.textContent).toBe('先写处理备注');
    await click(query('orders-cancel'));
    server.orders.set(orders.confirmed.id, { ...server.orders.get(orders.confirmed.id)!, status: 'completed' });
    await click(query('orders-push'));
    expect(query('orders-summary')!.dataset['rejected']).toBe('1');
    expect(all('orders-rejected-item').map(item => item.dataset['reason'])).toEqual(['state']);
    await click(query('orders-rejected-dismiss'));
    expect(query('orders-rejected')).toBeNull();
  });

  it('表单里有未保存的输入时报给工作台（切换分支照契约 C07 被拦下）；关闭表单之后撤销', async () => {
    const reports: boolean[] = [];
    const unregister = registerSpaceUnsavedSink(dirty => reports.push(dirty));
    const { orders } = await seeded();
    await open(orders.member.id);
    await click(query('orders-edit'));
    type(query('orders-form-number'), 'M-2');
    expect(reports.at(-1)).toBe(true);
    await click(query('orders-form-cancel'));
    expect(reports.at(-1)).toBe(false);
    unregister();
  });

  it('处理备注里有未保存的输入：切换分支或离开被拦下时焦点回到这个输入框（ADMIN-US-287 AC#11，契约 C07）；记下之后不再拦', async () => {
    const reports: boolean[] = [];
    const unregister = registerSpaceUnsavedSink(dirty => reports.push(dirty));
    const { orders } = await seeded();
    await open(orders.pending.id);
    type(query('orders-note-input'), '明天发货');
    expect(reports.at(-1)).toBe(true);
    (document.activeElement as HTMLElement | null)?.blur();
    focusOpenForm();
    expect(document.activeElement).toBe(query('orders-note-input'));
    await click(query('orders-confirm'));
    expect(reports.at(-1)).toBe(false);
    expect(query('orders-note-input')?.hasAttribute('data-unsaved-input') ?? false).toBe(false);
    unregister();
  });
});

describe('推送汇总说的是上一次推送（ADMIN-US-284 AC#8）', () => {
  it('推送之后离线新增一张、修改一张已生效的：汇总撤下；联网后提示有未推送的订单操作，点推送之后写明这一次的结果', async () => {
    const { session } = await mount();
    await createOrder('B-1', [['甲', 8, 1]]);
    await click(query('orders-push'));
    expect(query('orders-summary')!.dataset['applied']).toBe('1');
    session.online = false;
    session.changed();
    await settle();
    await createOrder('N-1', [['乙', 5, 1]]);
    await click(document.querySelector<HTMLElement>('[data-testid="orders-row"][data-marker="applied"] button'));
    await click(query('orders-edit'));
    type(query('orders-form-amount'), '77');
    await click(query('orders-form-save'));
    expect(query('orders-unpushed')!.dataset['count']).toBe('2');
    expect(query('orders-summary')).toBeNull();

    session.online = true;
    session.changed();
    await settle();
    expect(query('orders-unpushed-hint')).not.toBeNull();
    expect(query('orders-summary')).toBeNull();
    await click(query('orders-push'));
    expect(query('orders-summary')!.dataset).toMatchObject({ applied: '2', rejected: '0', unconfirmed: '0' });
    expect(query('orders-unpushed-hint')).toBeNull();
  });
});

describe('文字保持正文颜色（ADMIN-US-284 AC#16、ADMIN-US-287 AC#13）', () => {
  /**
   * 有文字、却用语气色写的元素：浅色主题里语气色在白底上的对比度低于 4.5:1（axe 报 `color-contrast`）。语气只体现在边框、底色与图标上，
   * 装饰图标（`aria-hidden="true"`）不算。
   */
  const toneColoredText = (root: Element) =>
    [...root.querySelectorAll('*')]
      .filter(node => [...node.classList].some(name => /^text-(warning|info|success|error)(\/\d+)?$/.test(name)))
      .filter(node => node.getAttribute('aria-hidden') !== 'true' && node.textContent?.trim())
      .map(node => node.getAttribute('data-testid') ?? node.outerHTML);

  it('订单页里有文字的元素都不用 text-warning / text-info / text-success / text-error：结果待确认、待拉取、推送停用的原因、用户订单的备注提示、推送汇总与被拒清单、表单里被拒的原因与格式错误，语气只给装饰图标', async () => {
    const server = new FakeOrderServer();
    server.maxQuantity = 5;
    const customer = server.seed({
      id: testUuid(),
      number: 'C-1',
      source: 'customer',
      customerEmail: 'c***@example.com'
    });
    const store = new MemoryOrderStore(server);
    await store.pull();
    // 一个结果待确认的操作（响应没回来），下一次推送先以原幂等键核对
    store.operations.push({
      id: testUuid(),
      key: testUuid(),
      initiator: 'editor',
      seq: 1,
      orderId: customer.id,
      change: { type: 'confirm' },
      state: 'unconfirmed',
      reason: null,
      message: null,
      revision: null,
      recordedAt: Date.now()
    });
    const { host, session } = await mount({ server, store });
    store.setPullable(2);
    await settle();
    await click(query('orders-open'));
    expect([query('orders-unconfirmed'), query('orders-pullable'), query('orders-note-hint')]).not.toContain(null);
    const found = toneColoredText(host);

    // 推送：核对的那一个生效，新建的这张一条订单项超过上限、被拒——推送汇总与被拒清单
    await createOrder('Y-1', [['乙', 2, 9]]);
    await click(query('orders-push'));
    expect(query('orders-summary')!.dataset).toMatchObject({ applied: '1', rejected: '1' });
    expect(query('orders-rejected')).not.toBeNull();
    found.push(...toneColoredText(host));

    // 从被拒清单重新编辑：表单写明被拒的原因；清空订单号再保存，写明格式错误
    await click(query('orders-rejected-revise'));
    type(query('orders-form-number'), '');
    await click(query('orders-form-save'));
    expect(query('orders-form-rejected')!.textContent).toContain('乙');
    expect(query('orders-form-error')!.textContent).toBe('订单号不能为空');
    found.push(...toneColoredText(host));
    await click(query('orders-form-cancel'));

    // 离线：推送与拉取停用的原因
    session.online = false;
    session.changed();
    await settle();
    expect(query('orders-push-blocked')!.hidden).toBe(false);
    found.push(...toneColoredText(host));
    expect(found).toEqual([]);
  });
});

describe('打开与卸载', () => {
  it('卸载时关闭订单库、放开「工作台的库开着」的锁', async () => {
    const { unmount, store, held, host } = await mount();
    unmount();
    await vi.waitFor(() => expect(held).toEqual([]));
    expect(store.closed).toBe(true);
    expect(host.childElementCount).toBe(0);
  });

  it('订单库打不开时写明原因', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    mountOrderPage(host, {
      createOrderDatabase: vi.fn(),
      workbench: new TestWorkbench(),
      session: new TestSession() as unknown as AuthSession,
      locks: fakeLocks().locks,
      open: async () => {
        throw new Error('订单库配置不正确');
      }
    });
    await vi.waitFor(() => expect(query('orders-open-failed')!.textContent).toContain('订单库配置不正确'));
  });

  it('另一个标签页记下的操作（订单库的变更事件）不刷新即显示', async () => {
    const { store } = await mount();
    store.operations.push({
      id: testUuid(),
      key: testUuid(),
      initiator: 'editor',
      seq: 1,
      orderId: testUuid(),
      change: { type: 'create', order: { number: 'T-1', amount: 1 }, items: [] },
      state: 'pending',
      reason: null,
      message: null,
      revision: null,
      recordedAt: Date.now()
    });
    store.changed();
    await vi.waitFor(() => expect(query('orders-row')?.dataset['marker']).toBe('unpushed'));
    expect(query('orders-unpushed')!.dataset['count']).toBe('1');
  });
});
