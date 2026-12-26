import { registerSpaceUnsavedSink, type AuthSession } from '@aiao/rx-collaboration/auth';
import { collaborationEnMessages } from '@aiao/rx-collaboration/messages';
import { createPageSlot, pageStatusSlot, useTranslation, type SpaceLocks } from '@aiao/rx-collaboration/page';
import { disposeUiSdkDom, focusOpenForm, installUiSdkDom } from '@aiao/rx-collaboration/testing';
import { createListViewState, projectEntityList, updateSourceRows, type EntityListDataSource } from '@aiao/rx-model';
import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { orderEnMessages } from './messages.js';
import { orderCopyKey } from './order-copy.js';
import type { OrderDatabase } from './order-database.js';
import { mountOrderPage } from './order-view.js';
import { FakeOrderServer, MemoryOrderStore, testUuid } from './order.testing.js';

/**
 * 订单页（ADMIN-US-284、ADMIN-US-287）：三端共用的订单数据源。列表、筛选与待处理的用户订单数，详情与处理备注的可见提示，按权限与状态
 * 显隐的入口，推送与拉取的常驻说明、离线与无权时的呈现，本机记录的未推送条数，表单的未保存输入报给工作台。
 */
let window: Window;
let currentSource: EntityListDataSource | null;
const source = () => currentSource!;
const rowOf = (id: string) => source().records.find(record => record.id === id)!;
const open = async (id: string) => {
  source().view?.(id);
  await settle();
};
const onSource = (value: EntityListDataSource | null) => {
  currentSource = value;
};
beforeEach(async () => {
  currentSource = null;
  window = new Window({ url: 'https://app.example/orders' });
  await installUiSdkDom(window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('location', window.location);
  vi.stubGlobal('localStorage', window.localStorage);
});
afterEach(async () => {
  vi.useRealTimers();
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
  ({ ...collaborationEnMessages, ...orderEnMessages })[key].replace(
    /\{(v\d+)\}/g,
    (_match, name: string) => values[name]
  );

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
const savedToast = () => document.querySelector('ui-toast-region[data-side="top"][data-align="end"] ui-toast');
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
    emails?: (ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  } = {}
) {
  const server = options.server ?? new FakeOrderServer();
  if (!server.permissions.has('editor')) server.permissions.set('editor', ['read', 'edit']);
  const store = options.store ?? new MemoryOrderStore(server);
  const session = options.session ?? new TestSession();
  const { locks, held } = fakeLocks();
  const host = document.createElement('div');
  const tools = document.createElement('div');
  const footer = document.createElement('div');
  const toolbar = createPageSlot();
  const releaseTools = toolbar.attach(tools);
  const releaseStatus = pageStatusSlot.attach(footer);
  document.body.append(host, tools, footer);
  const opened = vi.fn(async () => Object.assign(store, { scope: {}, rx: {} }) as unknown as OrderDatabase);
  const workbench = options.workbench ?? new TestWorkbench();
  const dispose = mountOrderPage(host, {
    toolbar,
    onSource,
    createOrderDatabase: vi.fn(),
    workbench,
    session: session as unknown as AuthSession,
    storage: options.storage ?? localStorage,
    locks,
    open: opened,
    readEmails: options.emails,
    send: command => server.send(command),
    ...(options.translate && { translate: options.translate })
  });
  const unmount = () => {
    dispose();
    releaseTools();
    releaseStatus();
  };
  const mounted = { server, store, session, host, tools, footer, unmount, opened, held, workbench };
  if (options.wait === false) return mounted;
  await vi.waitFor(() => expect(query('orders-loading')).toBeNull());
  return mounted;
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
  it('开库期间直接发布列表字段和停用的推拉入口，不闪现第二个标题或空数据提示', async () => {
    const { host } = await mount({ wait: false });
    expect(host.querySelector('h1')).toBeNull();
    expect(query('orders-loading')?.getAttribute('role')).toBe('status');
    const initial = source();
    expect(initial).toMatchObject({ displayName: '订单', records: [], loading: true });
    expect(initial.create).toBeUndefined();
    expect(initial.history).toBeUndefined();
    expect(query('orders-push')).toMatchObject({ disabled: true });
    expect(query('orders-pull')).toMatchObject({ disabled: true });
    await vi.waitFor(() => expect(query('orders-loading')).toBeNull());
    expect(source().fields).toEqual(initial.fields);
    expect(source().loading).toBeFalsy();
    expect(source().create).toBeDefined();
    expect(query('orders-pull')).toMatchObject({ disabled: false });
  });

  it('页面在首次异步打开之前卸载，不再创建订单库', async () => {
    const opened = vi.fn();
    const unmount = mountOrderPage(document.createElement('div'), {
      onSource,
      toolbar: createPageSlot(),
      createOrderDatabase: vi.fn(),
      workbench: new TestWorkbench(),
      session: new TestSession() as unknown as AuthSession,
      open: opened
    });
    unmount();
    await settle();
    expect(opened).not.toHaveBeenCalled();
  });

  it('操作放在列表顶栏，计数只进工作台状态栏，无权时两处清空', async () => {
    const { tools, footer, store, workbench } = await mount();
    expect(tools.contains(query('orders-push'))).toBe(true);
    expect(tools.contains(query('orders-pull'))).toBe(true);
    expect(footer.contains(query('orders-pending-customers'))).toBe(true);
    expect(footer.contains(query('orders-unpushed'))).toBe(true);
    expect(footer.querySelector('button')).toBeNull();
    store.setPullable(3);
    expect(footer.contains(query('orders-pullable'))).toBe(true);
    workbench.set({ permissions: [] });
    expect(footer.childElementCount).toBe(0);
    expect(tools.childElementCount).toBe(0);
  });

  it('推送与拉取订单两个入口，旁边常驻「直接生效，不经变更请求」；页面自己显示未推送的条数', async () => {
    const { held } = await mount();
    expect(source().displayName).toBe('订单');
    expect(query('orders-push')!.textContent).toContain('推送订单');
    expect(query('orders-pull')!.textContent).toContain('拉取订单');
    expect(query('orders-direct-hint')!.textContent).toBe('直接生效，不经变更请求');
    expect(query('orders-unpushed')!.dataset['count']).toBe('0');
    expect(source().records).toHaveLength(0);
    expect(held).toEqual([`admin-collaboration-space-open:${JSON.stringify(['editor', 'team', 'app'])}`]);
  });

  it('保存提示只在右上角出现，连续保存不叠加，重绘不续期，未推送计数常驻', async () => {
    const { host, session, unmount } = await mount();
    await createOrder('T-1');
    expect(savedToast()?.textContent).toBe('订单修改已保存到本机，推送后生效');
    expect(query('orders-unpushed-hint')).toBeNull();
    expect(host.firstElementChild?.textContent).not.toContain('订单修改已保存到本机');
    await createOrder('T-2');
    expect(host.querySelectorAll('ui-toast')).toHaveLength(1);
    vi.useFakeTimers();
    source().create!();
    type(query('orders-form-number'), 'T-3');
    query('orders-form-save')!.click();
    await vi.advanceTimersByTimeAsync(2000);
    session.changed();
    expect(savedToast()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1100);
    session.changed();
    expect(savedToast()).toBeNull();
    expect(query('orders-unpushed')!.dataset['count']).toBe('3');
    unmount();
    expect(document.querySelector('ui-toast-region')).toBeNull();
  });

  it('新增一张带两条订单项的订单：标为未推送、只在此设备，条数与本机记录随之变化；推送之后写明已生效的个数', async () => {
    const { server } = await mount();
    source().create!();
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
    expect(source().records[0]).toMatchObject({ marker: '未推送，只在此设备', status: '待处理', source: '成员' });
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
    expect(source().records[0]['marker']).toBe('已生效，待拉取');
    expect(server.orders.size).toBe(1);
  });

  it('表单格式不对时写明原因、不记操作', async () => {
    const { store } = await mount();
    source().create!();
    await click(query('orders-form-save'));
    expect(query('orders-form-error')!.textContent).toBe('订单号不能为空');
    expect(store.operations).toHaveLength(0);
  });

  it('新增订单按模型设置输入类型、数值下界与必填约束，空单价不能当成零', async () => {
    const { store } = await mount();
    source().create!();
    type(query('orders-form-number'), 'M-2');
    await click(query('orders-form-item-add'));
    type(query('orders-form-item-name'), '台灯');
    expect(query('orders-form-amount')).toMatchObject({ type: 'number', min: '0', required: true });
    expect(query('orders-form-item-quantity')).toMatchObject({ type: 'number', min: '1', step: '1' });
    await click(query('orders-form-save'));
    expect(store.operations).toHaveLength(0);
    expect(query('orders-form-error')!.textContent).toContain('单价');
    type(query('orders-form-item-price'), '0');
    await click(query('orders-form-save'));
    expect(store.operations).toHaveLength(1);
  });

  it('有待拉取的变更时写明条数，拉取之前列表不自行变化（AC#2）', async () => {
    const server = new FakeOrderServer();
    const { store } = await mount({ server });
    server.seed({ id: testUuid(), number: 'R-1' });
    store.setPullable(2);
    await settle();
    expect(query('orders-pullable')!.dataset['count']).toBe('2');
    expect(source().records).toHaveLength(0);
    await click(query('orders-pull'));
    expect(query('orders-pullable')).toBeNull();
    expect(source().records.map(row => row['number'])).toEqual(['R-1']);
  });

  it('撤销与重做只作用在未推送的操作上', async () => {
    const { store } = await mount();
    source().create!();
    type(query('orders-form-number'), 'U-1');
    await click(query('orders-form-save'));
    expect(source().history!.undoCount).toBe(1);
    source().history!.undo();
    await settle();
    expect(source().records).toHaveLength(0);
    expect(query('orders-unpushed')!.dataset['count']).toBe('0');
    source().history!.redo();
    await settle();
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
    source().create!();
    type(query('orders-form-number'), 'O-1');
    await click(query('orders-form-save'));
    expect(source().records[0]['marker']).toBe('未推送，只在此设备');
    expect(savedToast()).toBeNull();
    // 联网之后不自动推送，只提示有未推送的订单操作
    session.online = true;
    session.changed();
    await settle();
    expect(savedToast()?.textContent).toBe('订单修改已保存到本机，推送后生效');
    expect((query('orders-push') as HTMLButtonElement).disabled).toBe(false);
  });

  it('只读成员：没有新增、编辑、删除与状态动作的入口，推送停用并写明原因；读得到全部订单', async () => {
    const server = new FakeOrderServer();
    server.seed({ id: testUuid(), number: 'V-1', source: 'customer', customerEmail: 'v***@example.com' });
    const store = new MemoryOrderStore(server);
    store.granted = new Set(['read']);
    await store.pull();
    await mount({ server, store });
    expect(source().create).toBeUndefined();
    expect(source().history).toBeUndefined();
    expect(query('orders-readonly')!.textContent).toContain('没有编辑权');
    expect((query('orders-push') as HTMLButtonElement).disabled).toBe(true);
    expect(query('orders-push-blocked')!.textContent).toContain('没有编辑权，不能推送订单操作');
    await open(source().records[0].id);
    expect(query('orders-detail')).not.toBeNull();
    expect(query('orders-confirm')).toBeNull();
    expect(query('orders-note-input')).toBeNull();
    expect(query('orders-delete')).toBeNull();
  });
});

/** 用表单新建一张订单（订单项：品名、单价、数量）。 */
async function createOrder(number: string, items: readonly [string, number, number][] = []) {
  source().create!();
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
    expect(source().create).toBeUndefined();
    expect((query('orders-push') as HTMLButtonElement).disabled).toBe(true);
    expect(query('orders-push-blocked')!.textContent).toContain('没有编辑权，不能推送订单操作');
    expect(source().records[0]['marker']).toBe('未推送，只在此设备');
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
    expect(source().create).toBeUndefined();
    expect(source().records).toHaveLength(0);

    server.permissions.set('editor', ['read', 'edit']);
    workbench.set();
    await vi.waitFor(() => expect(query('orders-rejected-revise')).not.toBeNull());
    await click(query('orders-rejected-revise'));
    expect((query('orders-form-number') as HTMLInputElement).value).toBe('S-1');
    expect(all('orders-form-item-name').map(input => (input as HTMLInputElement).value)).toEqual(['甲']);
    await click(query('orders-form-save'));
    expect(query('orders-rejected')).toBeNull();
    expect(source().records[0]['marker']).toBe('未推送，只在此设备');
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
    source().create!();
    type(query('orders-form-number'), 'X-2');
    expect(reports.at(-1)).toBe(true);
    workbench.set({ space: null });
    await vi.waitFor(() => expect(query('orders-locked')).not.toBeNull());
    expect(query('orders-form')).toBeNull();
    expect(reports.at(-1)).toBe(false);
    unregister();
    await vi.waitFor(() => expect(store.closed).toBe(true));
    expect(currentSource).toBeNull();
    expect(query('orders-push')).toBeNull();
    await vi.waitFor(() => expect(held).toEqual([]));

    store.closed = false;
    workbench.set({ space: { teamId: 'team', appId: 'app' } });
    await vi.waitFor(() => expect(source()?.records).toHaveLength(1));
    expect(opened).toHaveBeenCalledTimes(2);
    expect(query('orders-locked')).toBeNull();
    expect(source().records[0]['marker']).toBe('未推送，只在此设备');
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
    expect(source().records).toHaveLength(0);
  });

  it('同一个标签页里换了账号：关掉上一个账号的订单库，按新账号打开它自己的（看不到上一个账号未推送的操作）', async () => {
    const { session, store, opened } = await mount();
    await createOrder('S-9');
    Object.assign(session, { user: { id: 'admin' } });
    session.changed();
    await vi.waitFor(() => expect(opened).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(store.closed).toBe(true));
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
    await vi.waitFor(() => expect(store.closed).toBe(true));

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
    await open(source().records[0].id);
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

  it('组合查询、排序和本机订单命令复用实体列表数据源', async () => {
    const { orders } = await seeded();
    const view = createListViewState();
    view.sorts = [{ field: 'number', sort: 'asc' }];
    expect(projectEntityList(source(), view).map(row => row['number'])).toEqual(['C-1', 'C-2', 'C-3', 'C-4', 'M-1']);
    const selected = projectEntityList(source(), view, {
      combinator: 'and',
      rules: [
        { field: 'status', operator: '=', value: '待处理' },
        { field: 'source', operator: '=', value: '用户' }
      ]
    });
    expect(selected).toEqual([expect.objectContaining({ id: orders.pending.id, _readonly: true })]);
    await updateSourceRows(source(), [
      { recordId: orders.member.id, changes: { amount: 42, status: 'completed' } },
      { recordId: orders.pending.id, changes: { amount: 41 } }
    ]);
    expect(rowOf(orders.member.id)).toMatchObject({ amount: 42, status: '待处理' });
    expect(rowOf(orders.pending.id)['amount']).toBe(0);
    expect(source().history!.undoCount).toBe(1);
    await expect(updateSourceRows(source(), [{ recordId: orders.member.id, changes: { amount: -1 } }])).rejects.toThrow(
      '金额不能为负'
    );
  });

  it('完整邮箱接口不可用时列表与详情照常显示脱敏邮箱，不提示也不随重绘重试', async () => {
    const server = new FakeOrderServer();
    const id = testUuid();
    const customerEmail = 'a***@example.test';
    server.seed({ id, number: 'A', source: 'customer', customerEmail });
    const store = new MemoryOrderStore(server);
    store.granted = new Set(['read', 'edit', 'manage']);
    await store.pull();
    const workbench = new TestWorkbench();
    workbench.set({ permissions: ['read', 'edit', 'manage'] });
    const emails = vi.fn().mockRejectedValue({ code: 'PGRST202' });
    const { host } = await mount({ store, server, workbench, emails });
    await open(id);
    expect(emails).toHaveBeenCalledExactlyOnceWith([id]);
    expect(rowOf(id)['customerEmail']).toContain(customerEmail);
    expect(query('orders-detail')!.textContent).toContain(customerEmail);
    expect(host.textContent).not.toContain('暂时无法读取完整邮箱');
    expect(query('orders-email-failure')).toBeNull();
  });

  it('查看、切换和关闭详情不替换列表快照或工具栏按钮', async () => {
    const { orders } = await seeded();
    const initial = source();
    const pull = query('orders-pull');
    await open(orders.pending.id);
    await open(orders.member.id);
    await click(query('orders-close-detail'));
    expect(source()).toBe(initial);
    expect(query('orders-pull')).toBe(pull);
  });

  it('列表删除另一张订单保留正在处理的详情和备注，清空后仍能切换订单', async () => {
    const { orders } = await seeded();
    await open(orders.pending.id);
    type(query('orders-note-input'), '待核对');
    await source().remove!(orders.member.id);
    expect(rowOf(orders.member.id)).toBeUndefined();
    expect(query('orders-detail')?.dataset['orderId']).toBe(orders.pending.id);
    expect(query('orders-note-input')).toMatchObject({ value: '待核对' });
    type(query('orders-note-input'), '');
    await open(orders.confirmed.id);
    expect(query('orders-detail')?.dataset['orderId']).toBe(orders.confirmed.id);
  });

  it('当前订单有未保存备注时，列表和详情都不能删除，清空后可删除并打开其他订单', async () => {
    const { orders } = await seeded();
    await open(orders.member.id);
    type(query('orders-note-input'), '待核对');
    expect(source().canDelete!(orders.member.id)).toBe(false);
    expect(query('orders-delete')).toMatchObject({ disabled: true });
    await source().remove!(orders.member.id);
    expect(rowOf(orders.member.id)).toBeDefined();
    type(query('orders-note-input'), '');
    expect(source().canDelete!(orders.member.id)).toBe(true);
    expect(query('orders-delete')).toMatchObject({ disabled: false });
    await click(query('orders-delete'));
    expect(query('orders-detail')).toBeNull();
    await open(orders.pending.id);
    expect(query('orders-detail')?.dataset['orderId']).toBe(orders.pending.id);
  });

  it('删除排队期间只锁定目标订单，切换后保留另一张订单的新备注', async () => {
    const { store, orders } = await seeded();
    const id = orders.member.id;
    const gate = Promise.withResolvers<void>();
    const add = store.addOperation.bind(store);
    vi.spyOn(store, 'addOperation').mockImplementationOnce(async operation => {
      await gate.promise;
      await add(operation);
    });
    await open(id);
    const previous = source();
    const deleting = previous.remove!(id);
    expect(query('orders-note-input')).toBeNull();
    expect(query('orders-edit')).toBeNull();
    expect(previous.canEdit!(id)).toBe(false);
    expect(previous.canDelete!(id)).toBe(false);
    await previous.update!(id, { amount: 99 });
    await previous.remove!(id);
    await open(orders.pending.id);
    type(query('orders-note-input'), '今天发货');
    gate.resolve();
    await deleting;
    expect(store.operations.map(item => item.change.type)).toEqual(['delete']);
    expect(query('orders-note-input')).toMatchObject({ value: '今天发货' });
    expect(query('orders-detail')?.dataset['orderId']).toBe(orders.pending.id);
  });

  it('详情删除失败后恢复同一张订单的输入和操作', async () => {
    const { store, orders } = await seeded();
    const gate = Promise.withResolvers<void>();
    vi.spyOn(store, 'addOperation').mockReturnValueOnce(gate.promise);
    await open(orders.member.id);
    query('orders-delete')!.click();
    expect(query('orders-note-input')).toBeNull();
    gate.reject(new Error('写入失败'));
    await vi.waitFor(() => expect(query('orders-notice')?.textContent).toContain('写入失败'));
    expect(query('orders-note-input')).not.toBeNull();
    expect(source().canEdit!(orders.member.id)).toBe(true);
    expect(source().canDelete!(orders.member.id)).toBe(true);
  });

  it('填写中的备注不会被关闭详情或切换订单静默丢弃', async () => {
    const { orders } = await seeded();
    await open(orders.pending.id);
    type(query('orders-note-input'), '待核对');
    await click(query('orders-close-detail'));
    await open(orders.confirmed.id);
    expect((query('orders-note-input') as HTMLTextAreaElement).value).toBe('待核对');
    type(query('orders-note-input'), '');
    await click(query('orders-close-detail'));
    expect(query('orders-detail')).toBeNull();
  });

  it('管理员在线读取完整邮箱，降权即清空，副本始终只保存脱敏邮箱', async () => {
    const server = new FakeOrderServer();
    const id = testUuid();
    server.seed({ id, number: 'A', source: 'customer', customerEmail: 'a***@example.test' });
    const store = new MemoryOrderStore(server);
    store.granted = new Set(['read', 'edit', 'manage']);
    await store.pull();
    const workbench = new TestWorkbench();
    workbench.set({ permissions: ['read', 'edit', 'manage'] });
    const emails = vi.fn(async () => new Map([[id, 'alice@example.test']]));
    await mount({ store, server, workbench, emails });
    expect(emails).toHaveBeenCalledWith([id]);
    expect(rowOf(id)['customerEmail']).toContain('alice@example.test');
    expect((await store.load()).orders[0].customerEmail).toBe('a***@example.test');
    workbench.set({ permissions: ['read'] });
    expect(rowOf(id)['customerEmail']).toContain('a***@example.test');
  });

  it('管理者无需编辑权即可查看邮箱，离线时撤下且忽略旧请求', async () => {
    const server = new FakeOrderServer();
    const id = testUuid();
    server.seed({ id, number: 'A', source: 'customer', customerEmail: 'a***@example.test' });
    const store = new MemoryOrderStore(server);
    store.granted = new Set(['read', 'manage']);
    await store.pull();
    const workbench = new TestWorkbench();
    workbench.set({ permissions: ['read', 'manage'] });
    const first = Promise.withResolvers<Map<string, string>>();
    const emails = vi.fn(async () => new Map([[id, 'alice@example.test']])).mockReturnValueOnce(first.promise);
    const { session } = await mount({ store, server, workbench, emails });
    expect(emails).toHaveBeenCalledOnce();
    expect(source().create).toBeUndefined();
    session.online = false;
    session.changed();
    first.resolve(new Map([[id, 'stale@example.test']]));
    await settle();
    expect(rowOf(id)['customerEmail']).toContain('a***@example.test');
    session.online = true;
    session.changed();
    await settle();
    expect(rowOf(id)['customerEmail']).toContain('alice@example.test');
    session.online = false;
    session.changed();
    expect(rowOf(id)['customerEmail']).toContain('a***@example.test');
  });

  it('列表有订单号、来源、下单人、状态、合计与下单时间；按状态与来源筛选；写明待处理的用户订单有几张', async () => {
    const { orders } = await seeded();
    expect(source().fields.map(field => field.displayName)).toEqual([
      '订单号',
      '来源',
      '用户邮箱',
      '状态',
      '合计',
      '下单时间',
      '推送状态'
    ]);
    expect(source().records).toHaveLength(5);
    expect(rowOf(orders.pending.id)).toMatchObject({
      number: 'C-1',
      source: '用户',
      customerEmail: 'a***@example.com',
      status: '待处理',
      amount: 0
    });
    expect(rowOf(orders.member.id)['customerEmail']).toBe('—');
    expect(query('orders-pending-customers')!.dataset['count']).toBe('1');
    const view = createListViewState();
    const ids = (field: string, value: string) =>
      projectEntityList(source(), view, { combinator: 'and', rules: [{ field, operator: '=', value }] }).map(
        row => row['id']
      );
    expect(ids('status', '已取消')).toEqual([orders.cancelled.id]);
    expect(ids('source', '成员')).toEqual([orders.member.id]);
  });

  it('用户订单的详情写明处理备注下单的用户看得到；确认并写备注记成未推送的操作，推送之后服务端依次已确认', async () => {
    const { orders, server } = await seeded();
    await open(orders.pending.id);
    expect(query('orders-note-hint')!.textContent).toBe('处理备注对下单用户可见');
    expect(query('orders-edit')).toBeNull();
    expect(query('orders-delete')).toBeNull();
    type(query('orders-note-input'), '今天发货');
    await click(query('orders-confirm'));
    expect(rowOf(orders.pending.id)).toMatchObject({ status: '已确认', marker: '未推送，只在此设备' });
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
    await open(source().records.find(record => record['marker'] === '已生效，待拉取')!.id);
    await click(query('orders-edit'));
    type(query('orders-form-amount'), '77');
    await click(query('orders-form-save'));
    expect(query('orders-unpushed')!.dataset['count']).toBe('2');
    expect(query('orders-summary')).toBeNull();

    session.online = true;
    session.changed();
    await settle();
    expect(savedToast()?.textContent).toBe('订单修改已保存到本机，推送后生效');
    expect(query('orders-summary')).toBeNull();
    await click(query('orders-push'));
    expect(query('orders-summary')!.dataset).toMatchObject({ applied: '2', rejected: '0', unconfirmed: '0' });
    await vi.waitFor(() => expect(savedToast()).toBeNull());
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
    await open(source().records[0].id);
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
    await vi.waitFor(() => expect(store.closed).toBe(true));
    expect(host.childElementCount).toBe(0);
  });

  it('首次读取快照失败时退出加载、释放库和锁，重试后恢复列表', async () => {
    const store = new MemoryOrderStore(new FakeOrderServer());
    vi.spyOn(store, 'load').mockRejectedValueOnce(new Error('订单读取失败'));
    const { held, opened } = await mount({ store, wait: false });
    await vi.waitFor(() => expect(query('orders-open-failed')?.textContent).toContain('订单读取失败'));
    expect(query('orders-loading')).toBeNull();
    expect(query('orders-push')).toBeNull();
    expect(currentSource).toBeNull();
    expect(store.closed).toBe(true);
    expect(held).toEqual([]);
    await click(query('orders-retry'));
    expect(opened).toHaveBeenCalledTimes(2);
    expect(query('orders-open-failed')).toBeNull();
    expect(source().loading).toBeFalsy();
    expect(query('orders-pull')).toMatchObject({ disabled: false });
  });

  it('首次读取期间失去查看权，迟到的读取失败不覆盖锁定状态', async () => {
    const store = new MemoryOrderStore(new FakeOrderServer());
    const gate = Promise.withResolvers<Awaited<ReturnType<typeof store.load>>>();
    const load = vi.spyOn(store, 'load').mockReturnValueOnce(gate.promise);
    const { workbench, held } = await mount({ store, wait: false });
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    workbench.set({ permissions: [] });
    gate.reject(new Error('旧订单库读取失败'));
    await vi.waitFor(() => expect(held).toEqual([]));
    expect(query('orders-locked')).not.toBeNull();
    expect(query('orders-open-failed')).toBeNull();
    expect(currentSource).toBeNull();
  });

  it('订单库打不开时写明原因', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    mountOrderPage(host, {
      onSource,
      toolbar: createPageSlot(),
      createOrderDatabase: vi.fn(),
      workbench: new TestWorkbench(),
      session: new TestSession() as unknown as AuthSession,
      locks: fakeLocks().locks,
      open: async () => {
        throw new Error('订单库配置不正确');
      }
    });
    await vi.waitFor(() => expect(query('orders-open-failed')!.textContent).toContain('订单库配置不正确'));
    expect(currentSource).toBeNull();
    expect(query('orders-loading')).toBeNull();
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
    await vi.waitFor(() => expect(source().records[0]?.['marker']).toBe('未推送，只在此设备'));
    expect(query('orders-unpushed')!.dataset['count']).toBe('1');
  });
});
