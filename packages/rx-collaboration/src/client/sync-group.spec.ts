import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BranchUpdateResult } from './branch-update.js';
import { versionLabel } from './format.js';
import { press } from './press.testing.js';
import { mountSyncGroup, type SyncGroupSource, type SyncToast } from './sync-group.js';
import { assertSyncGroupContract, installSyncGroupFixture } from './sync-group.testing.js';
import { syncDisabledReason, type SyncReasonState } from './sync-reasons.js';
import type { SyncReconnect, SyncWorkbenchState } from './sync-workbench.js';
import { defaultSyncWorkbench, resetSyncWorkbenches, syncActionOf } from './sync-workbench.js';

let window: Window;
beforeEach(() => {
  window = new Window({ url: 'https://app.test/space' });
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
});
afterEach(() => vi.unstubAllGlobals());

const reasonState: SyncReasonState = {
  online: true,
  sessionExpired: false,
  databaseOpen: true,
  grants: 'known',
  canEdit: true,
  role: 'editor',
  schema: 'ok',
  running: null,
  diverged: false,
  branchClosed: null,
  pushable: 3,
  pushed: true
};

/** 一个可变的内核替身：`set()` 改现场并通知；动作按 ↓N 与 ↑N 推导，与内核同一个函数。 */
function source(initial: Partial<SyncReasonState> = {}) {
  const listeners = new Set<() => void>();
  const push = vi.fn(async () => undefined);
  const pull = vi.fn(async () => undefined);
  const check = vi.fn(async () => undefined);
  const dismissHint = vi.fn();
  let reasons = { ...reasonState, ...initial };
  let extra: Partial<SyncWorkbenchState> = {};
  const fake: SyncGroupSource & {
    emit(): void;
    set(next: Partial<SyncReasonState>, more?: Partial<SyncWorkbenchState>): void;
  } = {
    get state(): SyncWorkbenchState {
      const pullable = extra.pullable ?? null;
      return {
        space: { teamId: 't', appId: 'a', name: '工作台' },
        branch: null,
        online: reasons.online,
        session: 'active',
        running: reasons.running,
        round: 0,
        pushable: reasons.pushable,
        pushableByEntity: {},
        pullable,
        checkedAt: null,
        lastResult: null,
        landing: null,
        hint: null,
        branchUpdate: null,
        attention: [],
        action: syncActionOf(pullable, reasons.pushable, reasons.diverged),
        pushDisabledReason: syncDisabledReason('push', reasons),
        pullDisabledReason: syncDisabledReason('pull', reasons),
        mainAction: null,
        quotaNearLimit: [],
        push,
        pull,
        check,
        dismissHint,
        ...extra,
        uploadProgress: extra.uploadProgress ?? null
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit() {
      for (const listener of listeners) listener();
    },
    set(next, more = {}) {
      reasons = { ...reasons, ...next };
      extra = { ...extra, ...more };
      this.emit();
    }
  };
  return { fake, push, pull, check, dismissHint };
}

function mount(
  initial: Partial<SyncReasonState> = {},
  options: { mobile?: boolean; navigate?: (path: string) => void; toast?: SyncToast } = {}
) {
  const host = document.createElement('div');
  document.body.append(host);
  const workbench = source(initial);
  let mobile = options.mobile ?? false;
  const mobileListeners = new Set<() => void>();
  const dispose = mountSyncGroup(host, {
    workbench: workbench.fake,
    navigate: options.navigate,
    toast: options.toast,
    mobile: {
      get value() {
        return mobile;
      },
      subscribe: listener => {
        mobileListeners.add(listener);
        return () => mobileListeners.delete(listener);
      }
    }
  });
  const q = (testid: string) => host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  const setMobile = (value: boolean) => {
    mobile = value;
    for (const listener of mobileListeners) listener();
  };
  return { host, workbench, dispose, q, setMobile };
}

describe('顶栏同步组：单按钮（ADMIN-US-227，D-26 改写）', () => {
  it('组内只有同步按钮，状态标识在底部状态栏', () => {
    const { q } = mount();
    const group = q('workbench-sync-group')!;
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-label')).toBe('推送与拉取');
    const order = [...group.querySelectorAll<HTMLElement>('[data-testid]')].map(node => node.dataset['testid']);
    expect(order).toEqual(['sync-action', 'sync-pushable-count']);
    for (const retired of [
      'sync-pull',
      'sync-push',
      'sync-center-toggle',
      'sync-collapsed',
      'sync-status',
      'sync-action-menu',
      'sync-check'
    ])
      expect(q(retired)).toBeNull();
    expect(group.hasAttribute('data-collapse')).toBe(false);
  });

  it('先拉取：只有待拉取是「拉取 ↓2」；同时有时仍是拉取并一并显示 ↑3；只有未推送是「推送 ↑3」；都没有是「检查更新」（AC#11）', () => {
    const { q, workbench } = mount({ pushable: 0 });
    workbench.fake.set({}, { pullable: 2 });
    expect(q('sync-action')!.dataset['action']).toBe('pull');
    expect(q('sync-action')!.textContent).toContain('拉取');
    expect(q('sync-pullable-count')!.textContent).toBe('2');
    expect(q('sync-pushable-count')).toBeNull();
    q('sync-action')!.click();
    expect(workbench.pull).toHaveBeenCalledOnce();

    workbench.fake.set({ pushable: 3 });
    expect(q('sync-action')!.dataset['action']).toBe('pull');
    expect(q('sync-pullable-count')!.textContent).toBe('2');
    expect(q('sync-pushable-count')!.textContent).toBe('3');
    // 两个徽标都在时，名称以按钮上看得见的整段文字开头：带单位的说法把两个数隔开了，光有它对不上「拉取 ↓2 ↑3」（WCAG 2.5.3，
    // axe 的 label-content-name-mismatch）
    expect(q('sync-action')!.getAttribute('aria-label')).toBe('拉取 ↓2 ↑3：待拉取 2 个版本，待推送 3 条记录');
    q('sync-action')!.click();
    expect(workbench.pull).toHaveBeenCalledTimes(2);
    expect(workbench.push).not.toHaveBeenCalled();

    workbench.fake.set({}, { pullable: 0 });
    expect(q('sync-action')!.dataset['action']).toBe('push');
    expect(q('sync-action')!.textContent).toContain('推送');
    q('sync-action')!.click();
    expect(workbench.push).toHaveBeenCalledOnce();

    const at = Date.now() - 120_000;
    workbench.fake.set({ pushable: 0 }, { checkedAt: at });
    const button = q('sync-action')!;
    expect(button.dataset['action']).toBe('check');
    expect(button.textContent).toContain('检查更新');
    expect(button.getAttribute('aria-disabled')).toBeNull();
    button.click();
    expect(workbench.check).toHaveBeenCalledOnce();
  });

  it('分批推送时按钮上写着第几批，可访问名称也读得出，次序与按钮上的相同', () => {
    const { q, workbench } = mount();
    workbench.fake.set({ running: 'push' }, { uploadProgress: { done: 0, total: 3 } });
    expect(q('sync-upload-progress')!.textContent).toBe('第 1 批，共 3 批');
    // 动作名与批次之间有空格：英文里不连成「PushBatch 1 of 3」
    expect(q('sync-action')!.textContent).toBe('推送 第 1 批，共 3 批↑3');
    expect(q('sync-action')!.getAttribute('aria-label')).toBe(
      '推送 第 1 批，共 3 批 ↑3：待推送 3 条记录，待拉取尚未检查'
    );
    workbench.fake.set({ running: null }, { uploadProgress: null });
    expect(q('sync-action')!.getAttribute('aria-label')).toBe('推送：待推送 3 条记录，待拉取尚未检查');
  });

  it('检查前后都不占用时间显示槽，进行中用同尺寸图标显示进度', () => {
    const { q, workbench } = mount({ pushable: 0 });
    expect(q('sync-checked-time')).toBeNull();
    expect(q('sync-action')?.childElementCount).toBe(1);
    workbench.fake.set({ running: 'check' });
    expect(q('sync-action')?.firstElementChild?.classList.contains('size-4')).toBe(true);
    expect(q('sync-action')?.childElementCount).toBe(1);
    workbench.fake.set({ running: null }, { checkedAt: Date.now() });
    expect(q('sync-checked-time')).toBeNull();
    expect(q('sync-action')?.getAttribute('aria-description')).toBeNull();
    expect(q('sync-action')?.childElementCount).toBe(1);
  });

  it('↓N 尚未检查、没有未推送时也是「检查更新」，可访问名称写明待拉取尚未检查', () => {
    const { q } = mount({ pushable: 0 });
    expect(q('sync-action')!.dataset['action']).toBe('check');
    expect(q('sync-action')!.getAttribute('aria-label')).toBe('检查更新：待推送 0 条记录，待拉取尚未检查');
  });

  it('不可用时保留在原位、可聚焦并关联原因；点击不调用命令（AC#4）', () => {
    const { q, workbench } = mount({ online: false });
    const button = q('sync-action')!;
    expect(button.dataset['action']).toBe('push');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect((button as HTMLButtonElement).disabled).toBe(false);
    const reason = document.getElementById(button.getAttribute('aria-describedby')!)!;
    expect(reason.textContent).toContain('当前离线');
    button.click();
    expect(workbench.push).not.toHaveBeenCalled();
  });

  it('进行中：按钮带 aria-busy、停用并写明进行中的动作', () => {
    const { q, workbench } = mount();
    workbench.fake.set({ running: 'push' });
    const button = q('sync-action')!;
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(button.getAttribute('aria-describedby')!)!.textContent).toContain('正在推送');
    button.click();
    expect(workbench.push).not.toHaveBeenCalled();
  });

  it('离线时同步入口停用，写明原因且不执行检查', () => {
    const { q, workbench } = mount({ pushable: 0, online: false });
    const button = q('sync-action')!;
    expect(button.dataset['action']).toBe('check');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(button.getAttribute('aria-describedby')!)!.textContent).toContain('当前离线');
    button.click();
    expect(workbench.check).not.toHaveBeenCalled();
  });

  it('推送成功只更新同步状态，首次推送也不弹提示；推送失败仍给出原因', () => {
    const { q, workbench } = mount();
    workbench.fake.set(
      {},
      {
        round: 1,
        lastResult: {
          round: 1,
          command: 'push',
          kind: 'success',
          message: '已推送 1 项',
          branchHead: 'pushed-head',
          hint: { id: 'first-push', message: '已推送到云端' }
        }
      }
    );
    expect(q('workbench-sync-group')?.dataset['syncRound']).toBe('1');
    expect(q('sync-result')).toBeNull();
    workbench.fake.set(
      {},
      {
        round: 2,
        lastResult: { round: 2, command: 'push', kind: 'failure', message: '推送未完成', branchHead: null }
      }
    );
    expect(q('sync-result')?.textContent).toContain('推送未完成');
  });

  it('紧凑形态（外壳判为移动端）：只显示图标与徽标，可访问名称带单位读出待推送与待拉取；判定变化时重绘（AC#3）', () => {
    const { q, setMobile } = mount();
    expect(q('sync-action')!.textContent).toContain('推送');
    setMobile(true);
    const button = q('sync-action')!;
    expect(button.textContent).not.toContain('推送');
    expect(q('sync-pushable-count')!.textContent).toBe('3');
    expect(button.getAttribute('aria-label')).toBe('推送：待推送 3 条记录，待拉取尚未检查');
    setMobile(false);
    expect(q('sync-action')!.textContent).toContain('推送');
  });

  it('data-sync-round 跟随轮次；结果提示带轮次号与成败，保留到被关闭', () => {
    const { q, workbench } = mount();
    expect(q('workbench-sync-group')!.dataset['syncRound']).toBe('0');
    workbench.fake.set(
      {},
      {
        round: 1,
        lastResult: {
          round: 1,
          command: 'pull',
          kind: 'failure',
          message: '拉取没有完成：服务端出错。可以再拉取一次',
          branchHead: null
        }
      }
    );
    const result = q('sync-result')!;
    expect(q('workbench-sync-group')!.dataset['syncRound']).toBe('1');
    expect(result.dataset['source']).toBe('sync-round-1');
    expect(result.dataset['kind']).toBe('failure');
    expect(result.getAttribute('role')).toBe('alert');
    workbench.fake.set(
      {},
      {
        round: 2,
        lastResult: {
          round: 2,
          command: 'pull',
          kind: 'success',
          message: '已拉取 1 个主干版本',
          branchHead: null,
          pull: { versions: [], more: 1, added: 0, modified: 0, removed: 0, updated: new Map() }
        }
      }
    );
    expect(q('sync-result')!.getAttribute('role')).toBe('status');
    expect(q('sync-result')!.dataset['source']).toBe('sync-round-2');
    q('sync-result')!.querySelector('button')!.click();
    expect(q('sync-result')).toBeNull();
  });

  it('成功的拉取结果提示保留几秒后自动收起，不再一直盖住页面内容；失败的结果提示保留（协作:1319）', () => {
    vi.useFakeTimers();
    try {
      const { q, workbench } = mount();
      workbench.fake.set(
        {},
        {
          round: 1,
          lastResult: {
            round: 1,
            command: 'pull',
            kind: 'success',
            message: '已拉取 1 个主干版本',
            branchHead: null,
            pull: { versions: [], more: 0, added: 0, modified: 0, removed: 0, updated: new Map() }
          }
        }
      );
      expect(q('sync-result')).not.toBeNull();
      vi.advanceTimersByTime(3_000);
      // 内核随变化频繁通知、反复重绘：收起时钟不重置（同一轮只臂一次）
      workbench.fake.set(
        { pushable: 1 },
        {
          round: 1,
          lastResult: {
            round: 1,
            command: 'pull',
            kind: 'success',
            message: '已拉取 1 个主干版本',
            branchHead: null,
            pull: { versions: [], more: 0, added: 0, modified: 0, removed: 0, updated: new Map() }
          }
        }
      );
      vi.advanceTimersByTime(3_900);
      expect(q('sync-result')).not.toBeNull();
      vi.advanceTimersByTime(200);
      expect(q('sync-result')).toBeNull();
      workbench.fake.set(
        {},
        {
          round: 2,
          lastResult: { round: 2, command: 'push', kind: 'failure', message: '推送没有完成', branchHead: null }
        }
      );
      expect(q('sync-result')).not.toBeNull();
      vi.advanceTimersByTime(10_000);
      expect(q('sync-result')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('拉取结果：带落地后的主干头，写明增删改条数，逐个列出「合并：〈标题〉」、合并人与时间，标题是用户内容；超出上限写明其余数量；「查看本次更新」跳到实体页的记录清单（ADMIN-US-230 AC#2、AC#11）', () => {
    const navigate = vi.fn();
    const { q, host, workbench } = mount({}, { navigate });
    const space = '/entities';
    window.happyDOM.setURL(`https://app.test${space}/assets/Asset`);
    const label = versionLabel({ kind: 'merge', message: 'Merge 调价', authorId: 'u2' }, [
      { id: 'u2', email: 'merger@example.com' }
    ]);
    workbench.fake.set(
      {},
      {
        round: 1,
        lastResult: {
          round: 1,
          command: 'pull',
          kind: 'success',
          message: '已拉取 25 个主干版本',
          branchHead: null,
          mainHead: 'm25',
          pull: {
            versions: [{ id: 'm25', parentId: 'm24', authorId: 'u2', label, createdAt: Date.now() }],
            more: 5,
            added: 3,
            modified: 1,
            removed: 2,
            updated: new Map([['assets/Asset', ['a1']]])
          }
        }
      }
    );
    const result = q('sync-result')!;
    expect(result.dataset['mainHead']).toBe('m25');
    expect(result.textContent).toContain('新增 3 条、修改 1 条、删除 2 条记录');
    expect(result.textContent).toContain('还有 5 个版本，可在历史里查看');
    const row = q('pull-version')!;
    expect(row.dataset).toMatchObject({ versionId: 'm25', authorId: 'u2', parentId: 'm24' });
    expect(row.textContent).toContain('合并：调价');
    expect(row.textContent).toContain('合并人：merger@example.com');
    expect(row.textContent).not.toContain('Merge');
    expect(row.querySelector('[data-user-content]')!.textContent).toBe('调价');
    expect(row.querySelector('time')).not.toBeNull();
    q('pull-show-updates')!.click();
    expect(navigate).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^${space}/assets/Asset\\?filter=`)));
    // 不给导航时没有入口
    host.remove();
    const bare = mount();
    bare.workbench.fake.set({}, { round: 1, lastResult: workbench.fake.state.lastResult });
    expect(bare.q('pull-version')).not.toBeNull();
    expect(bare.q('pull-show-updates')).toBeNull();
  });

  it('离线停用时显示原因，徽标保留上次的数值（ADMIN-US-230 AC#6）', () => {
    const { q, workbench } = mount();
    expect(q('sync-action')!.dataset['checkedAt']).toBeUndefined();
    const at = Date.now() - 120_000;
    workbench.fake.set({ online: false }, { pullable: 2, checkedAt: at });
    const button = q('sync-action')!;
    expect(button.dataset['action']).toBe('pull');
    expect(button.dataset['checkedAt']).toBeUndefined();
    expect(button.title).toContain('离线');
    expect(q('sync-pullable-count')!.textContent).toBe('2');
  });

  it('合并之后的本机落地（ADMIN-US-235 AC#1）：结果提示 merge-landing-result 带落地后的本机主干头与一并落地的版本，不改轮次；遮住上一轮的提示，关闭后两个都不再显示', () => {
    const { q, workbench } = mount();
    const label = versionLabel({ kind: 'merge', message: 'Merge 补货', authorId: 'u2' }, [
      { id: 'u2', email: 'merger@example.com' }
    ]);
    workbench.fake.set(
      {},
      {
        round: 1,
        lastResult: { round: 1, command: 'pull', kind: 'success', message: '已是最新', branchHead: null },
        landing: {
          mainHead: 'm3',
          message: '已合并到主干，本机已在这次合并上；一并落地了之前没拉取的 1 个主干版本',
          pull: {
            versions: [{ id: 'm2', parentId: 'm1', authorId: 'u2', label, createdAt: Date.now() }],
            more: 0,
            added: 2,
            modified: 0,
            removed: 0,
            updated: new Map()
          }
        }
      }
    );
    const notice = q('merge-landing-result')!;
    expect(notice.dataset['mainHead']).toBe('m3');
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toContain('一并落地了之前没拉取的 1 个主干版本');
    expect(q('pull-version')!.dataset['versionId']).toBe('m2');
    expect(q('pull-version')!.textContent).toContain('合并：补货');
    expect(q('sync-result')).toBeNull();
    expect(q('workbench-sync-group')!.dataset['syncRound']).toBe('1');
    notice.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!.click();
    expect(q('merge-landing-result')).toBeNull();
    expect(q('sync-result')).toBeNull();
  });

  it('落地提示同样几秒后自动收起；重绘不重置收起时钟（协作:1319）', () => {
    vi.useFakeTimers();
    try {
      const { q, workbench } = mount();
      const landing = {
        mainHead: 'm3',
        message: '已合并到主干，本机已在这次合并上',
        pull: { versions: [], more: 0, added: 0, modified: 0, removed: 0, updated: new Map() }
      };
      workbench.fake.set({}, { round: 1, landing });
      expect(q('merge-landing-result')).not.toBeNull();
      vi.advanceTimersByTime(3_000);
      workbench.fake.set({ pushable: 1 }, { round: 1, landing });
      vi.advanceTimersByTime(3_900);
      expect(q('merge-landing-result')).not.toBeNull();
      vi.advanceTimersByTime(200);
      expect(q('merge-landing-result')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('检查更新完成后通过 toast 显示结果，拉取不到新版本时仍只更新状态', () => {
    const toast: SyncToast = { success: vi.fn(() => 'success'), error: vi.fn(() => 'error'), dismiss: vi.fn() };
    const { q, workbench, dispose } = mount({}, { toast });
    workbench.fake.set(
      {},
      {
        round: 1,
        lastResult: { round: 1, command: 'check', kind: 'success', message: '已是最新', branchHead: null }
      }
    );
    expect(toast.success).toHaveBeenCalledWith('已是最新', { duration: 3_000 });
    expect(q('sync-result')).toBeNull();
    expect(q('workbench-sync-group')?.dataset['kind']).toBe('success');

    workbench.fake.set(
      {},
      {
        round: 2,
        lastResult: { round: 2, command: 'pull', kind: 'success', message: '已是最新', branchHead: null }
      }
    );
    expect(q('sync-result')).toBeNull();
    dispose();
    expect(toast.dismiss).not.toHaveBeenCalled();
  });

  it('首次拉取仅显示实际更新摘要', () => {
    const { q, workbench } = mount();
    workbench.fake.set(
      {},
      {
        round: 1,
        lastResult: {
          round: 1,
          command: 'pull',
          kind: 'success',
          message: '已拉取 1 个主干版本',
          branchHead: null,
          pull: { versions: [], more: 1, added: 0, modified: 0, removed: 0, updated: new Map() },
          hint: { id: 'first-pull', message: '主干版本已拉取' }
        }
      }
    );
    const notice = q('sync-result')!;
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.querySelector('[data-testid="hint-first-pull"]')).toBeNull();
  });

  it('下一轮开始时上一轮的结果提示消失', () => {
    const { q, workbench } = mount();
    workbench.fake.set(
      {},
      {
        round: 1,
        lastResult: { round: 1, command: 'push', kind: 'failure', message: '推送失败', branchHead: null }
      }
    );
    expect(q('sync-result')).not.toBeNull();
    workbench.fake.set({ running: 'pull' });
    expect(q('sync-result')).toBeNull();
  });

  it('重绘后焦点留在同名按钮上；卸载后清空容器、不再随内核重绘', () => {
    const { q, host, workbench, dispose } = mount();
    q('sync-action')!.focus();
    workbench.fake.set({ pushable: 5 });
    expect((document.activeElement as HTMLElement).dataset['testid']).toBe('sync-action');
    dispose();
    expect(host.childElementCount).toBe(0);
    workbench.fake.set({ pushable: 6 });
    expect(host.childElementCount).toBe(0);
  });
});

describe('发布落在按下与松开之间不吞掉点击（usage.spec.ts react-en：点拉取时另一个标签页的进入片段刚好发布）', () => {
  it('同样的现场再发布一次：同步按钮、同步组与外层容器都是原来的元素，不重建', () => {
    const { q, host, workbench } = mount({ pushable: 0 });
    workbench.fake.set({}, { pullable: 1 });
    const action = q('sync-action');
    const group = q('workbench-sync-group');
    const box = host.firstElementChild;
    expect(action?.dataset['action']).toBe('pull');
    workbench.fake.emit();
    expect(q('sync-action')).toBe(action);
    expect(q('workbench-sync-group')).toBe(group);
    expect(host.firstElementChild).toBe(box);
  });

  it('现场变了也就地更新同一个按钮：动作、名称、徽标、进行中与停用原因随之增删，与新建的一样', () => {
    const { q, workbench } = mount({ pushable: 0 });
    workbench.fake.set({}, { pullable: 1 });
    const action = q('sync-action');
    workbench.fake.set({ pushable: 2 }, { pullable: 3 });
    expect(q('sync-action')).toBe(action);
    expect(action?.getAttribute('aria-label')).toBe('拉取 ↓3 ↑2：待拉取 3 个版本，待推送 2 条记录');
    expect(q('sync-pullable-count')?.textContent).toBe('3');
    expect(q('sync-pushable-count')?.textContent).toBe('2');
    workbench.fake.set({ running: 'pull' });
    expect(q('sync-action')).toBe(action);
    expect(action?.getAttribute('aria-busy')).toBe('true');
    expect(action?.getAttribute('aria-disabled')).toBe('true');
    expect(action?.firstElementChild?.classList.contains('loading-spinner')).toBe(true);
    workbench.fake.set({ running: null }, { pullable: 0 });
    expect(q('sync-action')).toBe(action);
    expect(action?.dataset['action']).toBe('push');
    expect(action?.textContent).toContain('推送');
    expect(q('sync-pullable-count')).toBeNull();
    for (const name of ['aria-busy', 'aria-disabled', 'aria-describedby', 'title'])
      expect(action?.hasAttribute(name)).toBe(false);
    expect(action?.classList.contains('btn-disabled')).toBe(false);
    expect(action?.querySelector('.loading-spinner')).toBeNull();
  });

  it('按下之后、松开之前来了一次发布：按钮收到这次点击，拉取只执行一次', () => {
    const { q, workbench } = mount({ pushable: 0 });
    workbench.fake.set({}, { pullable: 1 });
    press(q, 'sync-action', () => workbench.fake.set({ pushable: 1 }));
    expect(workbench.pull).toHaveBeenCalledOnce();
  });

  it('按钮里的图标、徽标与进度不接指针事件：按下与松开都落在按钮本身', () => {
    const { q, workbench } = mount();
    workbench.fake.set({}, { pullable: 1 });
    expect(q('sync-action')?.classList.contains('[&>*]:pointer-events-none')).toBe(true);
  });

  it('分叉时「前往需要处理」同样常驻：再发布一次仍是原来的元素，按下与松开之间的发布不吞掉点击', () => {
    const navigate = vi.fn();
    const { q, workbench } = mount({ diverged: true }, { navigate });
    const link = q('sync-attention-link');
    workbench.fake.emit();
    expect(q('sync-attention-link')).toBe(link);
    press(q, 'sync-attention-link', () => workbench.fake.set({ pushable: 4 }));
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('/my-changes');
  });
});

describe('按住结果提示里的按钮时提示换了内容', () => {
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  const failed = (round: number) => ({
    round,
    lastResult: {
      round,
      command: 'push' as const,
      kind: 'failure' as const,
      message: `第 ${round} 轮没有推送`,
      branchHead: null
    }
  });
  const shown = (q: (testid: string) => HTMLElement | null) => q('sync-result')?.textContent;

  it('按住「关闭」时又来了一轮的结果：只收起按下时看见的那条，新的照常显示；同步按钮不等松开', async () => {
    const { q, workbench, dispose } = mount();
    workbench.fake.set({}, failed(1));
    const close = () => q('sync-result')?.querySelector('button');
    press(close, '关闭', () => {
      workbench.fake.set({ pushable: 7 }, failed(2));
      expect(shown(q)).toContain('第 1 轮');
      expect(q('sync-pushable-count')?.textContent).toBe('7');
    });
    await settle();
    expect(shown(q)).toContain('第 2 轮');
    close()!.click();
    expect(q('sync-result')).toBeNull();
    dispose();
  });

  it('按住合并落地提示的「关闭」时换成了另一次落地：同样只收起看见的那条', async () => {
    const { q, workbench, dispose } = mount();
    const landing = (mainHead: string) => ({
      landing: {
        mainHead,
        message: `已合并到 ${mainHead}`,
        pull: { versions: [], more: 0, added: 1, modified: 0, removed: 0, updated: new Map() }
      }
    });
    const notice = () => q('merge-landing-result');
    workbench.fake.set({}, landing('head-1'));
    press(
      () => notice()?.querySelector('button[aria-label="关闭"]'),
      '关闭',
      () => workbench.fake.set({}, landing('head-2'))
    );
    expect(notice()).not.toBeNull();
    await settle();
    expect(notice()?.dataset['mainHead']).toBe('head-2');
    dispose();
  });
});

describe('更新分支的结果提示（ADMIN-US-256）', () => {
  const done: BranchUpdateResult = {
    outcome: 'done',
    kind: 'pushed',
    branch: '调价',
    versions: 3,
    empty: false,
    offline: false,
    priorTaskId: 'task-1',
    fetched: 0,
    problems: []
  };

  it('完成：branch-update-result 写明并入了主干的几个版本与推送去向，不带轮次、不改 data-sync-round；遮住上一轮的结果提示，关闭后两个都不再显示（AC#1）', () => {
    const { q, workbench } = mount();
    workbench.fake.set(
      {},
      {
        round: 1,
        lastResult: { round: 1, command: 'pull', kind: 'success', message: '已是最新', branchHead: null },
        branchUpdate: done
      }
    );
    const result = q('branch-update-result')!;
    expect(result.dataset).toMatchObject({ outcome: 'done', kind: 'pushed' });
    expect(result.textContent).toContain('已并入主干的 3 个版本');
    expect(result.textContent).toContain('已推送到「调价」');
    expect(result.querySelector('[data-user-content]')!.textContent).toBe('调价');
    const notice = result.closest<HTMLElement>('[role="status"]')!;
    expect(notice).not.toBe(result);
    expect(notice.querySelectorAll('[role]')).toHaveLength(0);
    expect(q('sync-result')).toBeNull();
    expect(q('workbench-sync-group')!.dataset['syncRound']).toBe('1');
    notice.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!.click();
    expect(q('branch-update-result')).toBeNull();
    expect(q('sync-result')).toBeNull();
  });

  it('被定向检查拦下：以 alert 读出，逐项写明哪一项与主干的哪条记录撞了；「转到这条记录」经导航跳到那条记录所在实体页的记录清单，不给导航时没有这个按钮（AC#6）', () => {
    const navigate = vi.fn();
    const { q, host, workbench } = mount({}, { navigate });
    window.happyDOM.setURL('https://app.test/entities/assets/Asset');
    const refused: BranchUpdateResult = {
      ...done,
      outcome: 'refused',
      priorTaskId: null,
      problems: [
        {
          recordId: 'mine',
          namespace: 'assets',
          entity: 'AssetCategory',
          name: '电脑',
          field: 'name',
          label: '分类名',
          message: '名称必须唯一',
          other: { recordId: 'theirs', name: '电脑' }
        }
      ]
    };
    workbench.fake.set({}, { branchUpdate: refused });
    const result = q('branch-update-result')!;
    expect(result.dataset['outcome']).toBe('refused');
    expect(result.closest('[role="alert"]')).not.toBeNull();
    const item = q('branch-update-problem')!;
    expect(item.dataset['recordId']).toBe('mine');
    expect(item.textContent).toContain('「电脑」的「分类名」与主干上的「电脑」撞了：名称必须唯一');
    expect(result.textContent).toContain('改掉其中一方后再更新分支');
    [...item.querySelectorAll('button')].find(node => node.textContent === '转到这条记录')!.click();
    expect(navigate).toHaveBeenCalledWith(expect.stringMatching(/^\/entities\/assets\/AssetCategory\?filter=/));
    host.remove();
    const bare = mount();
    bare.workbench.fake.set({}, { branchUpdate: refused });
    expect(bare.q('branch-update-problem')!.querySelector('button')).toBeNull();
  });
});

describe('更新分支的结果提示里的更新前的历史（ADMIN-US-256 步骤三，AC#3）', () => {
  it('已推送的分支更新完成：结果提示里有「更新前的历史」，打开原分支的只读历史；内核不给打开动作、或仅在此设备的分支（没有原分支）时没有', () => {
    const done: BranchUpdateResult = {
      outcome: 'done',
      kind: 'pushed',
      branch: '调价',
      versions: 3,
      empty: false,
      offline: false,
      priorTaskId: 'task-1',
      fetched: 0,
      problems: []
    };
    const host = document.createElement('div');
    document.body.append(host);
    const workbench = source({});
    const priorHistory = vi.fn();
    mountSyncGroup(host, {
      workbench: {
        get state() {
          return workbench.fake.state;
        },
        subscribe: listener => workbench.fake.subscribe(listener),
        priorHistory
      }
    });
    workbench.fake.set({}, { branchUpdate: done });
    const q = (testid: string) => host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
    const entry = q('branch-update-result')!.querySelector<HTMLButtonElement>('[data-testid="branch-prior-history"]')!;
    expect(entry.textContent).toBe('更新前的历史');
    entry.click();
    expect(priorHistory).toHaveBeenCalledWith('task-1');
    workbench.fake.set({}, { branchUpdate: { ...done, kind: 'local', priorTaskId: null } });
    expect(q('branch-update-result')!.querySelector('[data-testid="branch-prior-history"]')).toBeNull();
    const bare = mount();
    bare.workbench.fake.set({}, { branchUpdate: done });
    expect(bare.q('branch-update-result')!.querySelector('[data-testid="branch-prior-history"]')).toBeNull();
  });
});

describe('分叉与结果不确定时指向需要处理（ADMIN-US-232）', () => {
  it('当前分支分叉：按钮停在推送态并按 diverged 停用（有待拉取也不越过它），读出原因；旁边给出前往「我的修改」页需要处理的入口（AC#1、AC#10）', () => {
    const navigate = vi.fn();
    const { q, workbench } = mount({ diverged: true }, { navigate });
    workbench.fake.set({}, { pullable: 2 });
    const action = q('sync-action')!;
    expect(action.dataset['action']).toBe('push');
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(q('sync-action')!.title).toContain('此分支已分叉');
    const link = q('sync-attention-link')!;
    expect(link.dataset['code']).toBe('diverged');
    link.click();
    expect(navigate).toHaveBeenCalledWith('/my-changes');
    action.click();
    expect(workbench.push).not.toHaveBeenCalled();
  });

  it('只有分叉给出入口；离线等别的原因与没有导航时不给（结果不确定的推送随 D-29 不停用按钮，也不给入口）', () => {
    expect(mount({ diverged: true, online: false }, { navigate: vi.fn() }).q('sync-attention-link')).toBeNull();
    expect(mount({ diverged: true }).q('sync-attention-link')).toBeNull();
    expect(mount({}, { navigate: vi.fn() }).q('sync-attention-link')).toBeNull();
  });
});

describe('内置同步组通过 testid 契约用例（ADMIN-US-227 AC#6）', () => {
  afterEach(() => resetSyncWorkbenches());

  it('六组断言：标识与属性、判定顺序、停用标记与原因、轮次、紧凑形态、键盘可达', async () => {
    const fixture = installSyncGroupFixture();
    const host = document.createElement('div');
    document.body.append(host);
    let mobile = false;
    const mobileListeners = new Set<() => void>();
    mountSyncGroup(host, {
      workbench: defaultSyncWorkbench(),
      mobile: {
        get value() {
          return mobile;
        },
        subscribe: listener => {
          mobileListeners.add(listener);
          return () => mobileListeners.delete(listener);
        }
      }
    });
    await assertSyncGroupContract({
      host,
      fixture,
      settle: async () => undefined,
      setCompact: compact => {
        mobile = compact;
        for (const listener of [...mobileListeners]) listener();
      }
    });
  });
});

describe('联网提示（ADMIN-US-252）', () => {
  /** 同步组带上联网提示：`notice` 为内核的 `reconnect`，关闭时清掉并通知。 */
  function mountWithNotice(initial: Partial<SyncReasonState>, notice: SyncReconnect | null) {
    const host = document.createElement('div');
    document.body.append(host);
    const workbench = source(initial);
    let current = notice;
    const dismissReconnect = vi.fn(() => {
      current = null;
      workbench.fake.emit();
    });
    const dispose = mountSyncGroup(host, {
      workbench: {
        get state() {
          return workbench.fake.state;
        },
        subscribe: listener => workbench.fake.subscribe(listener),
        get reconnect() {
          return current;
        },
        dismissReconnect
      }
    });
    const q = (testid: string) => host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
    return { q, workbench, dismissReconnect, dispose };
  }

  it('写明当前分支待推送的项数；主干有新版本时再写一句，「拉取」排在「推送」之前；点推送打开确认条（交给内核的推送），不计轮次（AC#3、AC#4）', () => {
    const { q, workbench } = mountWithNotice(
      { pushable: 2 },
      { branch: '盘点', local: true, pushable: 2, pullable: 2 }
    );
    const notice = q('sync-reconnect')!;
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.dataset['pushable']).toBe('2');
    expect(notice.dataset['pullable']).toBe('2');
    expect(notice.textContent).toContain('已恢复联网，修改没有自动推送');
    expect(notice.textContent).toContain('当前分支「盘点」有 2 项修改待推送');
    expect(notice.textContent).toContain('主干有 2 个新版本待拉取');
    expect(notice.querySelector('[data-user-content]')?.textContent).toBe('盘点');
    const actions = [...notice.querySelectorAll<HTMLElement>('[data-testid^="sync-reconnect-"]')].map(
      node => node.dataset['testid']
    );
    expect(actions).toEqual(['sync-reconnect-pull', 'sync-reconnect-push', 'sync-reconnect-dismiss']);
    q('sync-reconnect-push')!.click();
    expect(workbench.push).toHaveBeenCalledOnce();
    q('sync-reconnect-pull')!.click();
    expect(workbench.pull).toHaveBeenCalledOnce();
    // 不是一轮：不占用 sync-result
    expect(q('sync-result')).toBeNull();
  });

  it('没有待拉取的版本时只有推送；与上一轮的结果提示同时出现时排在它之后；一轮进行中不显示', () => {
    const { q, workbench } = mountWithNotice(
      { pushable: 1 },
      { branch: '盘点', local: true, pushable: 1, pullable: 0 }
    );
    expect(q('sync-reconnect-pull')).toBeNull();
    expect(q('sync-reconnect')!.textContent).not.toContain('待拉取');
    workbench.fake.set(
      {},
      {
        round: 1,
        lastResult: {
          round: 1,
          command: 'pull',
          kind: 'success',
          message: '已拉取 2 个主干版本',
          branchHead: null,
          pull: { versions: [], more: 2, added: 0, modified: 0, removed: 0, updated: new Map() }
        }
      }
    );
    const order = [...q('workbench-sync-group')!.parentElement!.querySelectorAll<HTMLElement>('[role="status"]')].map(
      node => node.dataset['testid']
    );
    expect(order).toEqual(['sync-result', 'sync-reconnect']);
    workbench.fake.set({ running: 'push' });
    expect(q('sync-reconnect')).toBeNull();
  });

  it('动作按停用原因保留、可聚焦并读出原因，点击不执行（离线时，AC#9）', () => {
    const { q, workbench } = mountWithNotice(
      { pushable: 2, online: false },
      { branch: '盘点', local: false, pushable: 2, pullable: 1 }
    );
    expect(q('sync-reconnect')!.textContent).toContain('有 1 个新版本待拉取');
    for (const testid of ['sync-reconnect-pull', 'sync-reconnect-push']) {
      const action = q(testid)!;
      expect(action.getAttribute('aria-disabled')).toBe('true');
      expect(action.hasAttribute('disabled')).toBe(false);
      expect(action.getAttribute('aria-description')).toContain('当前离线');
      action.click();
    }
    expect(workbench.push).not.toHaveBeenCalled();
    expect(workbench.pull).not.toHaveBeenCalled();
  });

  it('提示内容没变的发布不重建提示：动作仍是原来的元素，按下与松开之间的发布不吞掉点击', () => {
    const { q, workbench, dispose } = mountWithNotice(
      { pushable: 2 },
      { branch: '盘点', local: true, pushable: 2, pullable: 1 }
    );
    const push = q('sync-reconnect-push');
    const dismiss = q('sync-reconnect-dismiss');
    expect(push).not.toBeNull();
    workbench.fake.emit();
    expect(q('sync-reconnect-push')).toBe(push);
    expect(q('sync-reconnect-dismiss')).toBe(dismiss);
    press(q, 'sync-reconnect-pull', () => workbench.fake.emit());
    expect(workbench.pull).toHaveBeenCalledOnce();
    dispose();
  });

  it('关闭：交给内核记下，提示收起', () => {
    const { q, dismissReconnect } = mountWithNotice(
      { pushable: 2 },
      { branch: '盘点', local: true, pushable: 2, pullable: 0 }
    );
    q('sync-reconnect-dismiss')!.click();
    expect(dismissReconnect).toHaveBeenCalledOnce();
    expect(q('sync-reconnect')).toBeNull();
  });
});
