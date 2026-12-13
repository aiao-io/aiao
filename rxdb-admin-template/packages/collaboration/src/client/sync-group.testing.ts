/**
 * 顶栏同步组的 testid 契约用例（ADMIN-US-227 AC#6，D-26 改写为单按钮）：内置同步组与三端替换示例跑同一份，六组断言——
 * 标识与属性、判定顺序、停用标记与原因、轮次、紧凑形态、键盘可达。只给测试用，经 `@rxdb-admin-template/collaboration/testing`
 * 导出；不进词条门禁的扫描范围。
 *
 * 被测的同步组只经内核取状态与命令：契约在缺省接口前缀上装一个可操纵的内核替身（{@link installSyncGroupFixture}），
 * 调用方用它渲染自己的同步组，再把容器交给 {@link assertSyncGroupContract}。
 */
import { unknownGrants } from '../space-features.js';
import { syncDisabledReason, type SyncReasonState } from './sync-reasons.js';
import {
  installSyncWorkbench,
  spaceAccessOf,
  syncActionOf,
  type SpaceAccessState,
  type SyncMainAction,
  type SyncWorkbenchState
} from './sync-workbench.js';

/** 可操纵的现场：停用原因的输入、↓N、轮次与结果，以及主动作（ADMIN-US-262，三端绑定读的同名键）。 */
export interface SyncGroupFixtureState extends SyncReasonState {
  /** 分批推送的进度（US-324）：契约用例默认没有 */
  readonly uploadProgress: SyncWorkbenchState['uploadProgress'];
  readonly pullable: number | null;
  readonly round: number;
  readonly lastResult: SyncWorkbenchState['lastResult'];
  readonly landing: SyncWorkbenchState['landing'];
  /** 首次保存的说明（ADMIN-US-240） */
  readonly hint: SyncWorkbenchState['hint'];
  readonly mainAction: SyncMainAction | null;
}

/** 内核替身与操纵它的入口。 */
export interface SyncGroupFixture {
  /** 改现场并通知订阅者 */
  set(next: Partial<SyncGroupFixtureState>): void;
  /** 推送、拉取、检查更新被调用的次数；关闭过的说明（ADMIN-US-240） */
  readonly calls: { push: number; pull: number; check: number; dismissed: string[] };
}

const initial: SyncGroupFixtureState = {
  online: true,
  sessionExpired: false,
  databaseOpen: true,
  grants: 'known',
  canEdit: true,
  role: 'editor',
  schema: 'ok',
  running: null,
  uploadProgress: null,
  diverged: false,
  branchClosed: null,
  pushable: 3,
  pushed: true,
  pullable: null,
  round: 0,
  lastResult: null,
  landing: null,
  hint: null,
  mainAction: null
};

/**
 * 在缺省接口前缀（`/collaboration-api`）上装一个内核替身：`defaultSyncWorkbench()` 与三端绑定随后拿到的都是它。
 * 用例结束调 `resetSyncWorkbenches()`。
 *
 * @returns 操纵替身的入口
 */
export function installSyncGroupFixture(): SyncGroupFixture {
  let current = initial;
  const listeners = new Set<() => void>();
  const calls = { push: 0, pull: 0, check: 0, dismissed: [] as string[] };
  const commands = {
    push: async () => void calls.push++,
    pull: async () => void calls.pull++,
    check: async () => void calls.check++,
    dismissHint: (id: string) => void calls.dismissed.push(id)
  };
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  let snapshot = compose(current, commands);
  installSyncWorkbench('/collaboration-api', {
    get state() {
      return snapshot;
    },
    get access(): SpaceAccessState {
      // 与内核同形（ADMIN-US-242 加了按功能判定的键）：授权未知
      return spaceAccessOf(null, unknownGrants);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      listeners.clear();
    }
  });
  return {
    calls,
    set(next) {
      current = { ...current, ...next };
      snapshot = compose(current, commands);
      emit();
    }
  };
}

function compose(
  state: SyncGroupFixtureState,
  commands: Pick<SyncWorkbenchState, 'push' | 'pull' | 'check' | 'dismissHint'>
): SyncWorkbenchState {
  return Object.freeze({
    space: { teamId: 'fixture-team', appId: 'fixture-app', name: 'fixture' },
    branch: null,
    online: state.online,
    session: state.sessionExpired ? 'expired' : 'active',
    running: state.running,
    round: state.round,
    pushable: state.pushable,
    // 按实体的未推送数（ADMIN-US-231）：替身里全记在一个实体上，各项之和等于 ↑N
    pushableByEntity: Object.freeze<Record<string, number>>(state.pushable ? { 'fixture/Item': state.pushable } : {}),
    pullable: state.pullable,
    checkedAt: null,
    lastResult: state.lastResult,
    landing: state.landing,
    uploadProgress: state.uploadProgress,
    hint: state.hint,
    // 更新分支的结果提示（ADMIN-US-256）：契约用例不涉及
    branchUpdate: null,
    attention: [],
    action: syncActionOf(state.pullable, state.pushable, state.diverged),
    pushDisabledReason: syncDisabledReason('push', state),
    pullDisabledReason: syncDisabledReason('pull', state),
    mainAction: state.mainAction,
    // 接近配额的项（ADMIN-US-248）：契约用例不涉及
    quotaNearLimit: Object.freeze([]),
    ...commands
  });
}

/** 契约用例要的被测环境：容器、内核替身，以及让被测同步组进入或离开紧凑形态的方法。 */
export interface SyncGroupUnderTest {
  /** 被测同步组所在的容器（已渲染） */
  readonly host: HTMLElement;
  readonly fixture: SyncGroupFixture;
  /** 让同步组进入（true）或离开紧凑形态：各端用各自的方式驱动外壳的移动端判定 */
  readonly setCompact: (compact: boolean) => void | Promise<void>;
  /** 等被测同步组按最新现场重绘完（框架的变更检测或微任务） */
  readonly settle: () => Promise<void>;
}

/**
 * 跑六组断言；不符时抛出，消息写明哪一组、哪一处。
 *
 * @param subject - 被测环境
 */
export async function assertSyncGroupContract(subject: SyncGroupUnderTest): Promise<void> {
  const { host, fixture, settle } = subject;
  const q = (testid: string) => host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  const expectTrue = (condition: boolean, message: string) => {
    if (!condition) throw new Error(`同步组契约：${message}`);
  };
  const action = () => q('sync-action');

  // 一、标识与属性
  fixture.set({ pushable: 3, pullable: null, running: null, online: true, round: 0, lastResult: null });
  await settle();
  const group = q('workbench-sync-group');
  expectTrue(!!group, '标识与属性：没有 workbench-sync-group');
  expectTrue(group!.getAttribute('role') === 'group', '标识与属性：容器不是 role="group"');
  expectTrue(group!.getAttribute('aria-label') === '推送与拉取', '标识与属性：容器的可访问名称不是「推送与拉取」');
  expectTrue(!!action(), '缺少同步按钮');
  for (const testid of [
    'sync-pull',
    'sync-push',
    'sync-center-toggle',
    'sync-collapsed',
    'sync-action-menu',
    'sync-check',
    'sync-checked-time'
  ])
    expectTrue(!q(testid), `标识与属性：取消的 ${testid} 还在`);
  // 状态标识随分支芯片改挂底部状态栏（ADMIN-US-249 候选阶段 D），不在同步组里
  expectTrue(!q('sync-status'), '标识与属性：状态标识 sync-status 应在底部状态栏，不在同步组里');
  expectTrue(!group!.hasAttribute('data-collapse'), '标识与属性：取消的 data-collapse 还在');
  expectTrue(q('sync-pushable-count')?.textContent === '3', '标识与属性：sync-pushable-count 不是 3');
  expectTrue(!q('sync-pullable-count'), '标识与属性：↓N 未知时不该渲染 sync-pullable-count');

  // 二、判定顺序：先拉取，其次推送，都没有时检查更新；点击按动作调命令
  const expectAction = async (next: Partial<SyncGroupFixtureState>, expected: string, message: string) => {
    fixture.set(next);
    await settle();
    expectTrue(action()?.dataset['action'] === expected, `判定顺序：${message}时 data-action 不是 ${expected}`);
  };
  await expectAction({ pullable: 2, pushable: 0 }, 'pull', '只有待拉取');
  expectTrue(q('sync-pullable-count')?.textContent === '2', '判定顺序：拉取时 sync-pullable-count 不是 2');
  await expectAction({ pullable: 2, pushable: 3 }, 'pull', '同时有待拉取与未推送');
  expectTrue(q('sync-pushable-count')?.textContent === '3', '判定顺序：同时有时没有一并显示 ↑3');
  action()!.click();
  await settle();
  expectTrue(fixture.calls.pull === 1 && fixture.calls.push === 0, '判定顺序：同时有时点击没有执行拉取');
  await expectAction({ pullable: 0, pushable: 3 }, 'push', '只有未推送');
  action()!.click();
  await settle();
  expectTrue(fixture.calls.push === 1, '判定顺序：推送时点击没有调用推送');
  await expectAction({ pullable: 0, pushable: 0 }, 'check', '都没有');
  expectTrue(action()?.textContent?.trim() === '检查更新', '空闲时按钮显示检查更新');
  expectTrue(action()?.getAttribute('aria-disabled') !== 'true', '空闲时同步按钮可用');
  action()!.click();
  await settle();
  expectTrue(fixture.calls.check === 1, '判定顺序：「检查更新」时点击没有执行检查');

  // 三、停用标记与原因
  fixture.set({ pullable: 0, pushable: 3, online: false });
  await settle();
  const disabled = action()!;
  expectTrue(disabled.getAttribute('aria-disabled') === 'true', '停用标记：离线时 sync-action 不是 aria-disabled');
  expectTrue(!(disabled as HTMLButtonElement).disabled, '停用标记：不该用原生 disabled（要保留焦点）');
  const reason = host.ownerDocument.getElementById(disabled.getAttribute('aria-describedby') ?? '');
  expectTrue(!!reason?.textContent?.includes('当前离线'), '停用标记：aria-describedby 没有指向原因');
  disabled.click();
  await settle();
  expectTrue(fixture.calls.push === 1, '停用标记：停用时点击仍调用了推送');
  fixture.set({ online: true, running: 'push' });
  await settle();
  expectTrue(action()?.getAttribute('aria-busy') === 'true', '停用标记：进行中没有 aria-busy="true"');
  fixture.set({ running: null });
  await settle();

  // 四、轮次
  fixture.set({
    round: 2,
    lastResult: { round: 2, command: 'push', kind: 'success', message: '已推送 3 条记录的修改', branchHead: null }
  });
  await settle();
  expectTrue(q('workbench-sync-group')?.dataset['syncRound'] === '2', '轮次：data-sync-round 没有跟随轮次');
  expectTrue(!q('sync-result'), '推送成功时不弹提示');
  fixture.set({
    round: 3,
    lastResult: { round: 3, command: 'pull', kind: 'failure', message: '拉取失败', branchHead: null }
  });
  await settle();
  expectTrue(
    q('sync-result')?.dataset['source'] === 'sync-round-3',
    '轮次：sync-result 的 data-source 不是 sync-round-3'
  );
  expectTrue(q('sync-result')?.dataset['kind'] === 'failure', '轮次：sync-result 的 data-kind 不是 failure');

  // 五、紧凑形态：只剩图标与徽标，可访问名称带单位
  fixture.set({ pullable: null, pushable: 3 });
  await subject.setCompact(true);
  await settle();
  expectTrue(!action()?.textContent?.includes('推送'), '紧凑形态：按钮上还显示文字');
  expectTrue(q('sync-pushable-count')?.textContent === '3', '紧凑形态：没有徽标 3');
  const name = action()?.getAttribute('aria-label') ?? '';
  expectTrue(
    name.includes('待推送 3 条记录') && name.includes('待拉取尚未检查'),
    '紧凑形态：可访问名称没有带单位读出待推送与待拉取'
  );
  await subject.setCompact(false);
  await settle();
  expectTrue(!!action()?.textContent?.includes('推送'), '紧凑形态：离开紧凑形态后按钮上没有文字');

  const button = action()!;
  button.focus();
  expectTrue(host.ownerDocument.activeElement === button, '键盘可达：同步按钮不能聚焦');
}
