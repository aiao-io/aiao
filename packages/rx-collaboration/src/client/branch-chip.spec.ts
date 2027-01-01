import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describe as describeBranch, mountBranchChip, openNewBranchDialog } from './branch-chip.js';
import { carryRefusal } from './carry.js';
import type { ModalDialog } from './elements.js';
import { press } from './press.testing.js';
import type { SubmitOutcome } from './submit-command.js';
import type { SyncBranch, SyncMainAction } from './sync-workbench.js';
import { disposeUiSdkDom, installUiSdkDom } from './ui-sdk-dom.testing.js';

let window: Window;
beforeEach(async () => {
  window = new Window();
  await installUiSdkDom(window);
  for (const name of ['document', 'HTMLElement', 'Node', 'SVGElement', 'KeyboardEvent'] as const)
    vi.stubGlobal(name, window[name]);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

/** 内核替身：只有芯片读的 `state.branch` 与订阅。 */
function kernel(branch: SyncBranch | null) {
  const listeners = new Set<() => void>();
  const workbench = {
    state: { branch } as { branch: SyncBranch | null },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    }
  };
  const set = (next: SyncBranch | null) => {
    workbench.state = { branch: next };
    listeners.forEach(listener => listener());
  };
  return { workbench: workbench as never, set, listeners };
}

const trunk: SyncBranch = { id: 'w', name: '', state: 'trunk', unpushed: 0, behind: 0 };
const local: SyncBranch = { id: 'b', name: '调价', state: 'local', unpushed: 2, behind: 1 };

describe('顶栏分支芯片（ADMIN-US-249）', () => {
  it('主干位置：只写「主干」，不带数字，读屏读出当前位置是主干', () => {
    const host = document.createElement('div');
    mountBranchChip(host, kernel(trunk));
    const chip = host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!;
    expect(chip.dataset['branchState']).toBe('trunk');
    expect(chip.textContent).toBe('主干');
    expect(chip.getAttribute('aria-label')).toBe('当前位置：主干');
    expect(host.querySelector('[data-testid="branch-chip-unpushed"]')).toBeNull();
  });

  it('分支：名称、状态与为 0 以外的数字都用文字写出；可访问名称与悬停提示带单位（AC#3）', () => {
    const host = document.createElement('div');
    mountBranchChip(host, kernel(local));
    const chip = host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!;
    expect(chip.dataset['branchState']).toBe('local');
    expect(chip.textContent).toBe('分支：调价 · 仅在此设备 · 未推送 2 · 落后 1');
    const full = '分支：调价 · 仅在此设备 · 未推送 2 条记录 · 落后 1 个主干版本';
    expect(chip.getAttribute('aria-label')).toBe(full);
    expect(chip.title).toBe(full);
    expect(describeBranch(local)).toBe(full);
    expect(host.querySelector('[data-testid="branch-chip-unpushed"]')?.textContent).toBe(' · 未推送 2');
    expect(host.querySelector('[data-testid="branch-chip-behind"]')?.textContent).toBe(' · 落后 1');
  });

  it('分支名永远不会被挤成不可见：芯片的宽度上限容得下英文的完整说明，名称段至少留一截可见（读屏扫描按可见文字比对可访问名称）', () => {
    const host = document.createElement('div');
    mountBranchChip(host, kernel(local));
    const chip = host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!;
    const name = chip.querySelector<HTMLElement>('[data-user-content]')!.parentElement!;
    expect(chip.classList.contains('max-w-72')).toBe(false);
    expect(chip.classList.contains('max-w-2xl')).toBe(true);
    expect(name.classList.contains('truncate')).toBe(true);
    expect(name.classList.contains('min-w-20')).toBe(true);
  });

  it('随内核变化重绘；不在空间里（没有位置）不渲染；卸载后不再订阅', () => {
    const host = document.createElement('div');
    const { workbench, set, listeners } = kernel(null);
    const dispose = mountBranchChip(host, { workbench });
    expect(host.children).toHaveLength(0);
    set({ ...local, unpushed: 0, behind: 0, state: 'pushed' });
    expect(host.textContent).toBe('分支：调价 · 已推送');
    dispose();
    expect(listeners.size).toBe(0);
    expect(host.children).toHaveLength(0);
  });
  it('内核发布了但芯片的内容没变：保留原节点（不打断焦点、悬停与正在进行的点击），内容变了才换', () => {
    const host = document.createElement('div');
    const { workbench, set } = kernel(local);
    mountBranchChip(host, { workbench });
    const before = host.querySelector('[data-testid="branch-chip"]');
    set({ ...local });
    expect(host.querySelector('[data-testid="branch-chip"]')).toBe(before);
    set({ ...local, unpushed: 3 });
    expect(host.querySelector('[data-testid="branch-chip"]')).not.toBe(before);
  });
});

describe('芯片下拉（ADMIN-US-249 阶段 B、C）', () => {
  /** 带控制器的内核替身：下拉读分支清单，动作交给控制器。 */
  function withController(
    branch: SyncBranch,
    running: string | null = null,
    canEdit = true,
    online = true,
    navigate?: (path: string) => void
  ) {
    const controller = {
      snapshot: { earlier: { tasks: true }, tasks: [], prs: [], policy: { stages: [] } },
      user: { id: 'me' },
      online,
      feature: () => ({ state: canEdit ? 'available' : 'hidden' }),
      branchMenu: vi.fn(() => [
        { id: 'b', name: '调价', state: 'local', unpushed: 2, fetched: true },
        { id: 'd', name: '丁', state: 'pushed', unpushed: 0, fetched: false },
        { id: 'c', name: '丙', state: 'merged', unpushed: 0, fetched: true }
      ]),
      switchBranch: vi.fn(async () => undefined),
      renameBranch: vi.fn(async (name: string) => {
        if (name === '盘点') throw Object.assign(new Error('与我已有的分支重名'), { code: 'conflict' });
      }),
      createBranch: vi.fn(async () => undefined),
      loadEarlierTasks: vi.fn(async () => undefined),
      failure: vi.fn(async () => undefined),
      unsavedInput: false,
      ensureSaved: vi.fn(function ensureSaved(this: { unsavedInput: boolean }) {
        if (this.unsavedInput)
          throw Object.assign(new Error('先在编辑界面里保存或取消未保存的输入'), { code: 'unsaved' });
      })
    };
    const listeners = new Set<() => void>();
    const workbench = {
      state: { branch, running, online },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      controller: () => controller,
      // 新建分支查功能权限表（ADMIN-US-242）
      access: {
        feature: () =>
          canEdit ? ({ state: 'available' } as const) : ({ state: 'hidden', reason: 'missing-permission' } as const)
      }
    };
    const host = document.createElement('div');
    document.body.append(host);
    mountBranchChip(host, { workbench: workbench as never, ...(navigate && { navigate }) });
    /** 内核发布一次：当前分支换成给定的样子。 */
    const publish = (next: SyncBranch) => {
      workbench.state = { ...workbench.state, branch: next };
      listeners.forEach(listener => listener());
    };
    const open = () => host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!.click();
    return { host, controller, open, publish };
  }

  it('按下与松开之间内核发布了新的数：芯片、下拉里的分支与「新建分支…」都收得到这次点击，松开之后换上新的数', async () => {
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const { host, controller, publish } = withController({ ...local, unpushed: 0 });
    const q = (testid: string) => host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
    press(q, 'branch-chip', () => publish({ ...local, unpushed: 1 }));
    expect(q('branch-menu')).not.toBeNull();
    press(
      () => host.querySelector<HTMLElement>('[data-branch-id="d"]'),
      '丁',
      () => publish({ ...local, unpushed: 2 })
    );
    expect(controller.switchBranch).toHaveBeenCalledWith('d');
    await settle();
    expect(q('branch-chip-unpushed')?.textContent).toBe(' · 未推送 2');
    // 对话框按松开那一刻的现场问未推送修改的去向，不用按下之前画的那份
    Object.assign(controller, { carryBlocker: () => null });
    publish({ ...local, unpushed: 0 });
    q('branch-chip')!.click();
    press(q, 'branch-new', () => publish({ ...local, unpushed: 3 }));
    expect(document.querySelector('[data-testid="branch-dialog"]')?.textContent).toContain('3');
    await settle();
  });

  it('有未保存的输入时「新建分支…」不打开对话框：交给控制器提示，焦点回到打开着的表单（AC#19）', async () => {
    const { host, controller, open } = withController(local);
    const form = document.createElement('div');
    form.setAttribute('role', 'dialog');
    const input = document.createElement('input');
    form.append(input);
    document.body.append(form);
    controller.unsavedInput = true;
    open();
    host.querySelector<HTMLElement>('[data-testid="branch-new"]')!.click();
    await vi.waitFor(() =>
      expect(controller.failure).toHaveBeenCalledWith(expect.objectContaining({ code: 'unsaved' }))
    );
    expect(document.querySelector('[data-testid="branch-dialog"]')).toBeNull();
    expect(controller.createBranch).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
    form.remove();
  });

  it('下拉第一行是完整描述；列出主干与我的分支（只写名称，状态与条数到分支页看）、加载更早、新建与改名；已合并的分支不在下拉里（ADMIN-US-253 接替 ADMIN-US-249 的「已合并」分组，在分支页的「已归档」分区）；当前位置有标记', () => {
    const { host, open } = withController(local);
    open();
    expect(host.querySelector('[data-testid="branch-chip"]')?.getAttribute('aria-expanded')).toBe('true');
    const menu = host.querySelector<HTMLElement>('[data-testid="branch-menu"]')!;
    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.querySelector('.menu-title')?.textContent).toBe(describeBranch(local));
    const items = [...menu.querySelectorAll<HTMLElement>('[data-testid="branch-menu-item"]')];
    expect(items.map(item => item.textContent)).toEqual(['主干', '调价', '丁']);
    expect(items[1]!.getAttribute('aria-current')).toBe('true');
    expect(menu.querySelector('.menu-title:not(:first-child)')).toBeNull();
    expect(menu.querySelector('[data-testid="branch-earlier"]')).not.toBeNull();
    expect(menu.querySelector('[data-testid="branch-new"]')).not.toBeNull();
    expect(menu.querySelector('[data-testid="branch-rename"]')).not.toBeNull();
    // 焦点落在第一项上，方向键移动，Esc 收起、焦点回到芯片
    expect(document.activeElement).toBe(items[0]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(items[1]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host.querySelector('[data-testid="branch-menu"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="branch-chip"]'));
  });

  it('分支右侧可新建变更请求，收起菜单并打开选分支对话框，关闭后焦点回到入口', async () => {
    const navigate = vi.fn();
    const { host, open } = withController(local, null, true, true, navigate);
    const entry = () => host.querySelector<HTMLButtonElement>('[data-testid="branch-new-request"]')!;
    open();
    expect(entry()).not.toBeNull();
    expect(host.querySelector('[data-testid="branch-chip"]')!.nextElementSibling).toBe(entry());
    expect(entry().getAttribute('aria-label')).toBe('新建变更请求');
    entry().focus();
    entry().click();
    expect(host.querySelector('[data-testid="branch-menu"]')).toBeNull();
    const dialog = document.querySelector<HTMLElement>('[data-testid="new-request-dialog"]')!;
    expect(dialog.textContent).toContain('请先推送本地修改，再新建变更请求。');
    dialog.dispatchEvent(new window.Event('cancel') as unknown as Event);
    await vi.waitFor(() => expect(document.activeElement).not.toBe(entry()));
    expect(navigate).not.toHaveBeenCalled();
  });

  it('分支右侧入口遵循新建变更请求权限，没有导航时也不出现', () => {
    const selector = '[data-testid="branch-new-request"]';
    expect(withController(trunk, null, true, true, vi.fn()).host.querySelector(selector)).not.toBeNull();
    expect(withController(local, null, false, true, vi.fn()).host.querySelector(selector)).toBeNull();
    expect(withController(local).host.querySelector(selector)).toBeNull();
  });

  it('「管理分支…」在下拉底部（ADMIN-US-253 AC#1）：点了收起下拉并打开分支页；没有站内导航时不出现', () => {
    const navigate = vi.fn();
    const { host, open } = withController(local, null, true, true, navigate);
    open();
    const items = [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.at(-1)?.dataset['testid']).toBe('branch-manage');
    expect(items.at(-1)?.textContent).toBe('管理分支…');
    items.at(-1)!.click();
    expect(navigate).toHaveBeenCalledWith('/branches');
    expect(host.querySelector('[data-testid="branch-menu"]')).toBeNull();
    const bare = withController(local);
    bare.open();
    expect(bare.host.querySelector('[data-testid="branch-manage"]')).toBeNull();
  });

  it('选一项就切换（离开的分支带上当前的未推送数）；推送进行中时切换、新建与改名停用、可聚焦并写明原因（AC#13、AC#18）', async () => {
    const { host, controller, open } = withController(local);
    open();
    host.querySelector<HTMLElement>('[data-branch-id="d"]')!.click();
    await vi.waitFor(() => expect(controller.switchBranch).toHaveBeenCalledWith('d'));
    const busy = withController(local, 'push');
    busy.open();
    const trunk = busy.host.querySelector<HTMLElement>('[data-branch-id="trunk"]')!;
    expect(trunk.getAttribute('aria-disabled')).toBe('true');
    expect(trunk.title).toBe('正在推送，结束后可以切换分支');
    trunk.click();
    expect(busy.controller.switchBranch).not.toHaveBeenCalled();
    expect(busy.host.querySelector('[data-testid="branch-new"]')?.getAttribute('aria-disabled')).toBe('true');
  });

  /** 会重绘的内核替身：切换分支的动作挂起，直到测试调用 `finish()`。 */
  function switching() {
    const listeners = new Set<() => void>();
    let finish: () => void = () => undefined;
    const controller = {
      snapshot: { earlier: { tasks: true } },
      branchMenu: () => [{ id: 'b', name: '调价', state: 'local', unpushed: 2, fetched: true }],
      switchBranch: vi.fn(
        () =>
          new Promise<void>(resolve => {
            finish = resolve;
          })
      ),
      failure: vi.fn(async () => undefined),
      ensureSaved: vi.fn()
    };
    const workbench = {
      state: { branch: local as SyncBranch | null, running: null },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      controller: () => controller,
      access: { feature: () => ({ state: 'available' }) as const }
    };
    const set = (branch: SyncBranch | null) => {
      workbench.state = { branch, running: null };
      listeners.forEach(listener => listener());
    };
    const host = document.createElement('div');
    document.body.append(host);
    mountBranchChip(host, { workbench: workbench as never });
    host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!.click();
    host.querySelector<HTMLElement>('[data-branch-id="trunk"]')!.click();
    return { host, set, finish: () => finish(), chip: () => host.querySelector('[data-testid="branch-chip"]') };
  }

  it('切换期间芯片消失又重绘、焦点落回页面：动作完成之后焦点回到芯片（AC#13）', async () => {
    const { set, finish, chip } = switching();
    // 切换中：位置未定时芯片不渲染，焦点随之落回页面
    set(null);
    set(trunk);
    expect(document.activeElement).not.toBe(chip());
    finish();
    await vi.waitFor(() => expect(document.activeElement).toBe(chip()));
  });

  it('切换期间用户把焦点移到了别处：动作完成之后不抢焦点', async () => {
    const { set, finish, chip } = switching();
    set(null);
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    elsewhere.focus();
    set(trunk);
    finish();
    await new Promise(resolve => setTimeout(resolve, 120));
    expect(document.activeElement).toBe(elsewhere);
    expect(document.activeElement).not.toBe(chip());
  });

  it('改名：重名时在对话框里写明原因、对话框保留；没有编辑权时没有新建入口；主干位置没有改名入口（AC#4、AC#11）', async () => {
    const { host, controller, open } = withController(local);
    open();
    host.querySelector<HTMLElement>('[data-testid="branch-rename"]')!.click();
    const dialog = await vi.waitFor(() => document.querySelector<ModalDialog>('[data-testid="branch-dialog"]')!);
    dialog.querySelector<HTMLInputElement>('input')!.value = '盘点';
    [...dialog.querySelectorAll('button')].find(node => node.textContent === '保存名称')!.click();
    await vi.waitFor(() => expect(dialog.textContent).toContain('与我已有的分支重名'));
    expect(dialog.isConnected).toBe(true);
    expect(controller.renameBranch).toHaveBeenCalledWith('盘点');
    const viewer = withController(trunk, null, false);
    viewer.open();
    expect(viewer.host.querySelector('[data-testid="branch-new"]')).toBeNull();
    expect(viewer.host.querySelector('[data-testid="branch-rename"]')).toBeNull();
  });
});

describe('D-35：分支菜单只留切换（纯列表）——上下文条、落后说明与离线说明移出菜单', () => {
  function menuFor(branch: SyncBranch, options: { canPush?: boolean; online?: boolean } = {}) {
    const controller = {
      snapshot: { earlier: { tasks: false } },
      branchMenu: vi.fn(() => [{ id: 'b', name: '调价', state: 'local', unpushed: branch.unpushed, fetched: true }]),
      switchBranch: vi.fn(async () => undefined),
      fork: vi.fn(async () => undefined),
      failure: vi.fn(async () => undefined),
      task: { name: '调价' },
      online: options.online ?? true
    };
    const workbench = {
      state: { branch, running: null, online: options.online ?? true },
      subscribe: () => () => undefined,
      controller: () => controller,
      access: {
        feature: (key: string) =>
          key === 'push' && options.canPush === false ?
            ({ state: 'disabled', reason: 'missing-permission' } as const)
          : ({ state: 'available' } as const)
      }
    };
    const host = document.createElement('div');
    document.body.append(host);
    mountBranchChip(host, { workbench: workbench as never });
    host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!.click();
    const menu = host.querySelector<HTMLElement>('[data-testid="branch-menu"]')!;
    return { host, menu, controller };
  }

  it('菜单里没有上下文条：任何分支状态都没有，状态只写在芯片上；菜单里也没有落后说明（落后数只写在芯片上）', () => {
    for (const state of ['local', 'pushed', 'in-review', 'merged', 'succeeded', 'archived'] as const) {
      const { menu } = menuFor({ id: 'b', name: '调价', state, unpushed: 2, behind: 1 });
      expect(menu.querySelector('[data-testid="branch-context"]')).toBeNull();
      expect(menu.querySelector('[data-testid="branch-behind"]')).toBeNull();
    }
    expect(menuFor(trunk).menu.querySelector('[data-testid="branch-context"]')).toBeNull();
    expect(menuFor(trunk).menu.querySelector('[data-testid="branch-behind"]')).toBeNull();
  });
  it('「主干」一项照常可点：回到主干，带上当前的未推送数', async () => {
    const { menu, controller } = menuFor({ id: 'b', name: '调价', state: 'local', unpushed: 1, behind: 2 });
    const trunkItem = menu.querySelector<HTMLElement>('[data-branch-id="trunk"]')!;
    expect(trunkItem.dataset['branchState']).toBe('trunk');
    expect(trunkItem.textContent).toBe('主干');
    trunkItem.click();
    await vi.waitFor(() => expect(controller.switchBranch).toHaveBeenCalledWith(null));
    const readonly = menuFor({ id: 'b', name: '调价', state: 'local', unpushed: 1, behind: 2 }, { canPush: false });
    expect(readonly.menu.querySelector('[data-branch-id="trunk"]')).not.toBeNull();
  });
  it('已合并、还留着未推送修改：菜单里有「另存为新分支…」，打开对话框，确认后交给控制器另存；离线时停用并写明需要联网；其余分支没有', async () => {
    const { menu, controller } = menuFor({ id: 'b', name: '调价', state: 'merged', unpushed: 1, behind: 0 });
    const fork = menu.querySelector<HTMLElement>('[data-testid="branch-fork"]')!;
    expect(fork.textContent).toBe('另存为新分支…');
    fork.click();
    const dialog = document.querySelector('ui-dialog')!;
    [...dialog.querySelectorAll('button')].find(node => node.textContent === '另存为新分支')!.click();
    await vi.waitFor(() => expect(controller.fork).toHaveBeenCalledWith('调价（分叉）'));
    const offline = menuFor({ id: 'b', name: '调价', state: 'merged', unpushed: 1, behind: 0 }, { online: false }).menu;
    expect(offline.querySelector('[data-testid="branch-fork"]')!.getAttribute('aria-disabled')).toBe('true');
    for (const branch of [
      { id: 'b', name: '调价', state: 'merged', unpushed: 0, behind: 0 },
      { id: 'b', name: '调价', state: 'pushed', unpushed: 1, behind: 0 }
    ] as const)
      expect(menuFor(branch).menu.querySelector('[data-testid="branch-fork"]')).toBeNull();
  });
  it('「另存为新分支…」要编辑权（同推送行）：被改为只读成员时保留、停用、可聚焦并写明原因，点了不打开对话框', async () => {
    const { menu, controller } = menuFor(
      { id: 'b', name: '调价', state: 'merged', unpushed: 1, behind: 0 },
      { canPush: false }
    );
    const fork = menu.querySelector<HTMLElement>('[data-testid="branch-fork"]')!;
    expect(fork.getAttribute('aria-disabled')).toBe('true');
    expect(fork.hasAttribute('disabled')).toBe(false);
    expect(fork.getAttribute('aria-description')).toBe('没有编辑权，不能另存为新分支');
    expect(fork.title).toBe('没有编辑权，不能另存为新分支');
    fork.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.querySelector('ui-dialog')).toBeNull();
    expect(controller.fork).not.toHaveBeenCalled();
  });
  it('菜单没有说明段、不带 aria-describedby；收起再打开照旧', () => {
    const { host, menu } = menuFor(
      { id: 'b', name: '调价', state: 'in-review', unpushed: 1, behind: 2 },
      { canPush: false }
    );
    expect(menu.hasAttribute('aria-describedby')).toBe(false);
    // 收起再打开（整个下拉重绘）：照旧不带描述
    const chip = host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!;
    chip.click();
    host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!.click();
    expect(host.querySelector<HTMLElement>('[data-testid="branch-menu"]')!.hasAttribute('aria-describedby')).toBe(
      false
    );
    expect(menuFor(trunk).menu.hasAttribute('aria-describedby')).toBe(false);
  });
});

describe('新建分支：把已推送分支上的修改带过去（ADMIN-US-273）', () => {
  const pushed: SyncBranch = { id: 'p', name: '乙', state: 'pushed', unpushed: 2, behind: 0 };
  /** 在已推送的分支上打开「新建分支…」对话框；`blocked` 是控制器给的停用原因。 */
  function dialogFor(blocked: string | null, createBranch: () => Promise<void> = async () => undefined) {
    const controller = {
      snapshot: { earlier: { tasks: false } },
      branchMenu: () => [],
      unsavedInput: false,
      carryBlocker: vi.fn(() => blocked),
      createBranch: vi.fn(createBranch),
      failure: vi.fn(async () => undefined),
      ensureSaved: vi.fn()
    };
    const workbench = {
      state: { branch: pushed, running: null },
      subscribe: () => () => undefined,
      controller: () => controller,
      access: { feature: () => ({ state: 'available' }) as const }
    };
    const host = document.createElement('div');
    document.body.append(host);
    mountBranchChip(host, { workbench: workbench as never });
    host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!.click();
    host.querySelector<HTMLElement>('[data-testid="branch-new"]')!.click();
    const dialog = document.querySelector<ModalDialog>('[data-testid="branch-dialog"]')!;
    dialog.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!.value = '调价';
    const radio = (mode: 'carry' | 'stay') =>
      dialog.querySelector<HTMLInputElement>(`[data-testid="branch-carry-${mode}"]`)!;
    const confirm = () => [...dialog.querySelectorAll('button')].find(node => node.textContent === '新建分支')!;
    return { controller, dialog, radio, confirm };
  }

  it('「新建分支」对话框不论按「取消」、标题栏的「关闭」还是 Esc 都算取消，打开它的地方不会一直等着；确认时交回名称', async () => {
    const opened = () => {
      const create = vi.fn(async () => undefined);
      const result = openNewBranchDialog({ unpushed: 0, carryBlocker: () => null, create });
      const dialog = document.querySelector<ModalDialog>('[data-testid="branch-dialog"]')!;
      const press = (name: string) => [...dialog.querySelectorAll('button')].find(b => b.textContent === name)!.click();
      return { create, result, dialog, press };
    };
    const dismissals: ((opened: { dialog: ModalDialog; press: (name: string) => void }) => void)[] = [
      ({ press }) => press('取消'),
      ({ dialog }) => dialog.querySelector<HTMLElement>('[data-testid="dialog-close"]')!.click(),
      ({ dialog }) => dialog.close()
    ];
    for (const dismiss of dismissals) {
      const { create, result, dialog, press } = opened();
      dismiss({ dialog, press });
      expect(await result).toBeNull();
      expect(create).not.toHaveBeenCalled();
      expect(dialog.isConnected).toBe(false);
    }
    const { result, dialog, press } = opened();
    dialog.querySelector<HTMLInputElement>('input')!.value = ' 调价 ';
    press('新建分支');
    expect(await result).toBe('调价');
    expect(dialog.isConnected).toBe(false);
  });

  it('已推送的分支：「把这些修改带到新分支」可以选，确认后按带走交给控制器（AC#1）', async () => {
    const { controller, dialog, radio, confirm } = dialogFor(null);
    expect(dialog.textContent).toContain('当前有 2 项未推送的修改，选择怎么处理');
    expect(radio('carry').getAttribute('aria-disabled')).toBeNull();
    expect(confirm().disabled).toBe(true);
    radio('carry').click();
    expect(confirm().disabled).toBe(false);
    confirm().click();
    await vi.waitFor(() => expect(controller.createBranch).toHaveBeenCalledWith('调价', 'carry'));
    await vi.waitFor(() => expect(dialog.isConnected).toBe(false));
  });

  it('有存成了却没确认上传的版本：「带到新分支」停用、可聚焦并读出原因，只能选「留在原分支」（AC#5）', () => {
    const reason = '上次推送的结果尚未确认，先重试或确认上次推送';
    const { radio, confirm } = dialogFor(reason);
    const carry = radio('carry');
    expect(carry.getAttribute('aria-disabled')).toBe('true');
    expect(carry.getAttribute('aria-description')).toBe(reason);
    expect(carry.title).toBe(reason);
    expect(carry.disabled).toBe(false);
    carry.focus();
    expect(document.activeElement).toBe(carry);
    carry.click();
    expect(confirm().disabled).toBe(true);
    radio('stay').click();
    expect(confirm().disabled).toBe(false);
  });

  it('带不走：对话框保留，写明整组都没带走、逐项原因（记录名是用户内容）与出路；改选「留在原分支」后照常新建（AC#2～#4）', async () => {
    const refusal = carryRefusal([
      { kind: 'depends', entity: 'AssetCategory', recordId: 'a', name: '戊的分类' },
      { kind: 'field', entity: 'AssetCategory', recordId: 'b', name: '办公', label: '说明' }
    ]);
    let calls = 0;
    const { controller, dialog, radio, confirm } = dialogFor(null, async () => {
      if (calls++ === 0) throw refusal;
    });
    radio('carry').click();
    confirm().click();
    const note = await vi.waitFor(() => {
      const found = dialog.querySelector<HTMLElement>('[data-testid="branch-carry-problem"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(note.textContent).toContain('这些修改都没有带走，仍留在原分支上');
    const items = [...note.querySelectorAll<HTMLElement>('[data-testid="branch-carry-problem-item"]')];
    expect(items.map(item => [item.dataset['kind'], item.dataset['recordId'], item.textContent])).toEqual([
      ['depends', 'a', '「戊的分类」的修改依赖本分支已推送的内容'],
      ['field', 'b', '「办公」的「说明」与本机主干不一致']
    ]);
    expect(items.map(item => item.querySelector('[data-user-content]')?.textContent)).toEqual(['戊的分类', '办公']);
    expect(note.textContent).toContain('可以留在原分支，之后用「更新分支」处理');
    expect(dialog.isConnected).toBe(true);
    expect(controller.failure).not.toHaveBeenCalled();
    radio('stay').click();
    confirm().click();
    await vi.waitFor(() => expect(controller.createBranch).toHaveBeenLastCalledWith('调价', 'stay'));
    await vi.waitFor(() => expect(dialog.isConnected).toBe(false));
  });
});

describe('分支菜单里的主动作（ADMIN-US-262）', () => {
  /** 带主动作的内核替身：快照里有分支与主动作，送审交回给定的去向。 */
  function withMainAction(mainAction: SyncMainAction | null) {
    const listeners = new Set<() => void>();
    const controller = {
      snapshot: { earlier: { tasks: false } },
      branchMenu: vi.fn(() => [{ id: 'b', name: '调价', state: 'pushed', unpushed: 0, fetched: true }]),
      failure: vi.fn(async () => undefined)
    };
    const workbench = {
      state: { branch: { ...local, state: 'pushed' as const, unpushed: 0 }, running: null, mainAction },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      controller: () => controller,
      access: { feature: () => ({ state: 'available' }) as const },
      submit: vi.fn(async (): Promise<SubmitOutcome> => ({ kind: 'exists', prId: 'cr-9' }))
    };
    const navigate = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    mountBranchChip(host, { workbench: workbench as never, navigate });
    host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!.click();
    const item = () => host.querySelector<HTMLElement>('[data-testid="branch-main-action"]');
    return { host, workbench, navigate, item };
  }

  it('与「我的修改」页同一个判定：写明动作与说法，排在下拉末尾（只在「管理分支…」之前）；点了收起下拉并执行，送审之后打开变更请求', async () => {
    const { host, workbench, navigate, item } = withMainAction({ action: 'submit', prId: null, disabledReason: null });
    expect(item()?.getAttribute('role')).toBe('menuitem');
    expect(item()?.dataset['action']).toBe('submit');
    expect(item()?.textContent).toBe('送审');
    const items = [...host.querySelectorAll('[role="menuitem"]')];
    expect(items.at(-2)).toBe(item());
    expect(items.at(-1)?.getAttribute('data-testid')).toBe('branch-manage');
    item()!.click();
    expect(host.querySelector('[data-testid="branch-menu"]')).toBeNull();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/pull/cr-9'));
    expect(workbench.submit).toHaveBeenCalledOnce();
  });

  it('停用时保留、可聚焦并写明原因与原因码，点了不执行；没有主动作时不出现', async () => {
    const offline = { code: 'offline' as const, reason: '当前离线', next: '联网后可用；不会排队，联网后需要再点一次' };
    const blocked = withMainAction({ action: 'push-and-submit', prId: null, disabledReason: offline });
    expect(blocked.item()?.getAttribute('aria-disabled')).toBe('true');
    expect(blocked.item()?.dataset['disabledReason']).toBe('offline');
    expect(blocked.item()?.getAttribute('aria-description')).toBe('当前离线。联网后可用；不会排队，联网后需要再点一次');
    blocked.item()!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(blocked.workbench.submit).not.toHaveBeenCalled();
    expect(withMainAction(null).item()).toBeNull();
  });
});

describe('离线时的芯片下拉（ADMIN-US-252 AC#2）', () => {
  it('离线时此设备有的分支照常切换，没有取回的保留、停用并写明需要联网；在线时照常可点', async () => {
    const controller = {
      snapshot: null,
      branchMenu: vi.fn(() => [
        { id: 'p', name: '盘点', state: 'local', unpushed: 2, fetched: true },
        { id: 'a', name: '甲', state: 'pushed', unpushed: 1, fetched: true },
        { id: 'd', name: '丁', state: 'pushed', unpushed: 0, fetched: false }
      ]),
      switchBranch: vi.fn(async () => undefined),
      failure: vi.fn(async () => undefined),
      unsavedInput: false,
      ensureSaved: vi.fn()
    };
    const listeners = new Set<() => void>();
    const branch: SyncBranch = { id: 'p', name: '盘点', state: 'local', unpushed: 2, behind: 0 };
    const workbench = {
      state: { branch, running: null, online: false },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      controller: () => controller,
      access: { feature: () => ({ state: 'available' }) as const }
    };
    const host = document.createElement('div');
    document.body.append(host);
    mountBranchChip(host, { workbench: workbench as never });
    host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!.click();
    const menu = host.querySelector<HTMLElement>('[data-testid="branch-menu"]')!;
    const item = (id: string) =>
      menu.querySelector<HTMLElement>(`[data-testid="branch-menu-item"][data-branch-id="${id}"]`)!;
    expect(item('a').textContent).toBe('甲');
    expect(item('a').getAttribute('aria-disabled')).toBeNull();
    expect(item('d').textContent).toBe('丁');
    expect(item('d').getAttribute('aria-disabled')).toBe('true');
    expect(item('d').hasAttribute('disabled')).toBe(false);
    expect(item('d').getAttribute('aria-description')).toBe('需要联网才能取回这条分支');
    item('d').click();
    expect(controller.switchBranch).not.toHaveBeenCalled();
    item('a').click();
    await vi.waitFor(() => expect(controller.switchBranch).toHaveBeenCalledWith('a'));
    // 联网之后没取回的照常可点（点了取回）
    workbench.state = { ...workbench.state, online: true };
    listeners.forEach(listener => listener());
    host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!.click();
    const online = host.querySelector<HTMLElement>('[data-testid="branch-menu"]')!;
    expect(
      online
        .querySelector<HTMLElement>('[data-testid="branch-menu-item"][data-branch-id="d"]')!
        .getAttribute('aria-disabled')
    ).toBeNull();
  });

  it('此设备上已锁定的分支（会话失效后还没联网重新验证）：离线时保留、停用、可聚焦并写明要联网重新验证身份，点了不切换；联网后照常可点', async () => {
    const controller = {
      snapshot: null,
      branchMenu: vi.fn(() => [
        { id: 'p', name: '盘点', state: 'local', unpushed: 0, fetched: true },
        { id: 'a', name: '甲', state: 'pushed', unpushed: 0, fetched: true, locked: true }
      ]),
      switchBranch: vi.fn(async () => undefined),
      failure: vi.fn(async () => undefined),
      unsavedInput: false,
      ensureSaved: vi.fn()
    };
    const listeners = new Set<() => void>();
    const workbench = {
      state: {
        branch: { id: 'p', name: '盘点', state: 'local', unpushed: 0, behind: 0 } as SyncBranch,
        running: null,
        online: false
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      controller: () => controller,
      access: { feature: () => ({ state: 'available' }) as const }
    };
    const host = document.createElement('div');
    document.body.append(host);
    mountBranchChip(host, { workbench: workbench as never });
    host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!.click();
    const menu = host.querySelector<HTMLElement>('[data-testid="branch-menu"]')!;
    const locked = menu.querySelector<HTMLElement>('[data-testid="branch-menu-item"][data-branch-id="a"]')!;
    expect(locked.textContent).toBe('甲');
    expect(locked.getAttribute('aria-disabled')).toBe('true');
    expect(locked.hasAttribute('disabled')).toBe(false);
    expect(locked.getAttribute('aria-description')).toBe('需要联网重新验证身份后才能打开这条分支');
    expect(locked.title).toBe('需要联网重新验证身份后才能打开这条分支');
    locked.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(controller.switchBranch).not.toHaveBeenCalled();
    // 停用的一项点了不收起下拉：联网之后下拉随内核重绘
    workbench.state = { ...workbench.state, online: true };
    listeners.forEach(listener => listener());
    const online = host.querySelector<HTMLElement>('[data-testid="branch-menu"]')!;
    const item = online.querySelector<HTMLElement>('[data-testid="branch-menu-item"][data-branch-id="a"]')!;
    expect(item.getAttribute('aria-disabled')).toBeNull();
    item.click();
    await vi.waitFor(() => expect(controller.switchBranch).toHaveBeenCalledWith('a'));
  });
});

describe('分支菜单里的更新分支（ADMIN-US-256）', () => {
  function menuWith(branch: SyncBranch, updateBranch = vi.fn(async () => undefined)) {
    const controller = {
      snapshot: { earlier: { tasks: false } },
      branchMenu: vi.fn(() => [
        { id: 'b', name: '调价', state: branch.state, unpushed: branch.unpushed, fetched: true }
      ]),
      switchBranch: vi.fn(async () => undefined),
      failure: vi.fn(async () => undefined),
      task: { name: '调价' },
      online: true
    };
    const workbench = {
      state: { branch, running: null, online: true },
      subscribe: () => () => undefined,
      controller: () => controller,
      access: { feature: () => ({ state: 'available' }) as const },
      updateBranch
    };
    const host = document.createElement('div');
    document.body.append(host);
    mountBranchChip(host, { workbench: workbench as never });
    host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!.click();
    return { host, menu: host.querySelector<HTMLElement>('[data-testid="branch-menu"]')!, updateBranch };
  }
  const behind: SyncBranch = { id: 'b', name: '调价', state: 'pushed', unpushed: 1, behind: 3 };

  it('分支菜单里的更新分支：落后时出现在第一行描述之后、排在「主干」之前，停用时保留焦点并读出原因；没有编辑权时不出现（AC#6、AC#8）', async () => {
    const { host, menu, updateBranch } = menuWith({ ...behind, update: { disabledReason: null } });
    const entry = menu.querySelector<HTMLElement>('[data-testid="branch-update"]')!;
    expect(entry.getAttribute('role')).toBe('menuitem');
    expect(entry.dataset['position']).toBe('branch');
    expect(entry.textContent).toBe('更新分支');
    expect(entry.hasAttribute('aria-disabled')).toBe(false);
    // 紧跟第一行描述，排在「主干」一项之前
    const title = menu.querySelector<HTMLElement>('.menu-title')!.closest('li')!;
    expect(title.nextElementSibling?.contains(entry)).toBe(true);
    entry.click();
    await vi.waitFor(() => expect(updateBranch).toHaveBeenCalledTimes(1));
    expect(host.querySelector('[data-testid="branch-menu"]')).toBeNull();

    const reason = {
      code: 'offline' as const,
      reason: '当前离线',
      next: '联网后再试：更新已推送的分支要一并推送'
    };
    const disabled = menuWith({ ...behind, state: 'in-review', update: { disabledReason: reason } });
    const gated = disabled.menu.querySelector<HTMLElement>('[data-testid="branch-update"]')!;
    expect(gated.getAttribute('aria-disabled')).toBe('true');
    expect(gated.dataset['disabledReason']).toBe('offline');
    expect(gated.getAttribute('aria-description')).toBe('当前离线。联网后再试：更新已推送的分支要一并推送');
    gated.focus();
    expect(document.activeElement).toBe(gated);
    gated.click();
    await Promise.resolve();
    expect(disabled.updateBranch).not.toHaveBeenCalled();

    // 内核没给入口（没有编辑权、不落后或已合并）时不出现
    expect(menuWith(behind).menu.querySelector('[data-testid="branch-update"]')).toBeNull();
  });
});

describe('分支菜单：已被接替的分支与更新前的历史（ADMIN-US-256 步骤三）', () => {
  function menuOf(branch: SyncBranch, tasks: readonly { id: string; succeededFrom: string | null }[]) {
    const priorHistory = vi.fn();
    const controller = {
      snapshot: { earlier: { tasks: false }, tasks },
      branchMenu: vi.fn(() => [
        { id: branch.id, name: '调价', state: branch.state, unpushed: branch.unpushed, fetched: true }
      ]),
      switchBranch: vi.fn(async () => undefined),
      failure: vi.fn(async () => undefined),
      task: { name: '调价' },
      online: true
    };
    const workbench = {
      state: { branch, running: null, online: true },
      subscribe: () => () => undefined,
      controller: () => controller,
      access: { feature: () => ({ state: 'available' }) as const },
      priorHistory
    };
    const host = document.createElement('div');
    document.body.append(host);
    mountBranchChip(host, { workbench: workbench as never });
    host.querySelector<HTMLElement>('[data-testid="branch-chip"]')!.click();
    return { host, menu: host.querySelector<HTMLElement>('[data-testid="branch-menu"]')!, priorHistory };
  }

  it('当前分支已在另一台设备更新：芯片写已被接替（D-35 纯列表：菜单里没有说明段）', () => {
    const succeeded: SyncBranch = { id: 'b', name: '调价', state: 'succeeded', unpushed: 2, behind: 3 };
    expect(describeBranch(succeeded)).toBe('分支：调价 · 已被接替 · 未推送 2 条记录 · 落后 3 个主干版本');
    const { menu } = menuOf(succeeded, [{ id: 'b', succeededFrom: null }]);
    expect(menu.querySelector('[data-testid="branch-context"]')).toBeNull();
    expect(menu.querySelector('[data-testid="branch-behind"]')).toBeNull();
    expect(menu.hasAttribute('aria-describedby')).toBe(false);
  });

  it('当前分支已被接替、更新后的分支也已合并：菜单同样没有说明段，状态只写在芯片上', () => {
    const succeeded: SyncBranch = {
      id: 'b',
      name: '调价',
      state: 'succeeded',
      unpushed: 2,
      behind: 0,
      successorMerged: true
    };
    const { menu } = menuOf(succeeded, [{ id: 'b', succeededFrom: null }]);
    expect(menu.querySelector('[data-testid="branch-context"]')).toBeNull();
    const chip = menu.ownerDocument.querySelector<HTMLElement>('[data-testid="branch-chip"]')!;
    expect(chip.dataset['branchState']).toBe('succeeded');
    expect(chip.textContent).toContain('已被接替');
  });

  it('当前分支是更新出来的（接替自另一条）时有「更新前的历史」，点了收起菜单、打开那条原分支的只读历史；不是时没有（AC#3）', async () => {
    const { host, menu, priorHistory } = menuOf({ id: 'b', name: '调价', state: 'pushed', unpushed: 0, behind: 0 }, [
      { id: 'b', succeededFrom: 'a' }
    ]);
    const entry = menu.querySelector<HTMLElement>('[data-testid="branch-prior-history"]')!;
    expect(entry.getAttribute('role')).toBe('menuitem');
    expect(entry.textContent).toBe('更新前的历史');
    entry.click();
    await vi.waitFor(() => expect(priorHistory).toHaveBeenCalledWith('a'));
    expect(host.querySelector('[data-testid="branch-menu"]')).toBeNull();
    const plain = menuOf({ id: 'b', name: '调价', state: 'pushed', unpushed: 0, behind: 0 }, [
      { id: 'b', succeededFrom: null }
    ]);
    expect(plain.menu.querySelector('[data-testid="branch-prior-history"]')).toBeNull();
  });
});
