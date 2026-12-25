/**
 * 推送与拉取的停用原因表（ADMIN-US-227）：每种情形一个原因码、适用的命令、在表中的位置（即优先级）与文案。
 *
 * @remarks
 * 纯函数，不读任何全局状态；内核把当前现场整理成 {@link SyncReasonState} 交进来，界面只显示这里给出的原因与下一步，
 * 不在各自的界面里另写提示。表可扩展：之后的故事在 {@link table} 里按约定的位置登记原因码（ADMIN-US-236 的 `local-copy` 已登记），
 * 或扩展已有原因码适用的命令，同批改本文件的单测。ADMIN-US-232 登记了 `diverged`。原有的 `pending-request`（结果待确认）随 D-29
 * 取消：待确认请求不停用任何命令，发出之前先按原幂等键核对（契约 C13）。
 * ADMIN-US-262 加了主动作的两个命令（送审与请求合并 `submit`、步骤四的一键合并 `merge-to-main`），在表末登记 `push-first`、
 * `nothing-to-merge` 与 `nothing-to-submit`，并让会话过期、离线、授权未知与进行中同样适用于它们。
 * ADMIN-US-256 加了「更新分支」（`update`）：沿用表中已有原因码的位置（会话过期与离线只对已登记的分支，本机副本需要修复同拉取，
 * 没推送完的一批版本借 `push-first` 写明先推送），并让 `branch-closed` 写明已被接替的分支；它在分叉之后登记的 `change-request-open`（分支有进行中的
 * 变更请求）随 ADMIN-US-257 删除：审核中的分支也能更新，变更请求跟到接替分支。
 * ADMIN-US-253 在 `branch-closed` 之前登记 `branch-deleted`（分支已在另一台设备删除），`branch-closed` 的「已归档」一条由它接入。
 * ADMIN-US-254 在 `branch-deleted` 之前登记 `branch-transferred`（分支已移交给他人）。
 */
import { demand } from '../model.js';
import { roleLabel, type Role } from '../roles.js';
import { staleAppMessage } from './schema-gate.js';
import { tx } from './translate.js';

/** 受停用原因约束的命令：推送、拉取与检查更新（检查更新与拉取同一组原因）。 */
export type SyncCommand = 'push' | 'pull' | 'check';

/**
 * 停用原因表判定的命令：同步命令，加上主动作的两个（ADMIN-US-262）——送审与请求合并（`submit`，同一条命令）与无需审核档的一键
 * 「合并到主干」（`merge-to-main`，步骤四接入）。推送并送审、推送并请求合并按推送判定。「更新分支」（`update`，ADMIN-US-256）同样在这里
 * 判定。
 */
export type SyncReasonCommand = SyncCommand | 'submit' | 'merge-to-main' | 'update';

/** 判定停用原因要用到的现场。 */
export interface SyncReasonState {
  /** 联网 */
  readonly online: boolean;
  /** 会话在离线期间自然过期（契约 C01 的「热续作中自然过期」） */
  readonly sessionExpired: boolean;
  /** 空间库已打开；没打开时没有当前分支，不判定授权 */
  readonly databaseOpen: boolean;
  /** 授权快照的状态 */
  readonly grants: 'unknown' | 'known';
  /** 授权快照满足功能权限表「推送」行的所需权限（ADMIN-US-242：内核经 `useSpaceAccess().feature('push')` 判定，不直接看单项权限） */
  readonly canEdit: boolean;
  /** 我在这个空间的角色（「没有编辑权」的文案写明它） */
  readonly role: Role;
  /** 数据模式：一致，或应用比空间新（停推送）、比空间旧（停拉取）；判定由 ADMIN-US-246 接入 */
  readonly schema: 'ok' | 'app-newer' | 'app-older';
  /** 进行中的命令 */
  readonly running: SyncCommand | null;
  /** 当前分支有分叉条目（ADMIN-US-232）：本机与云端各有对方没有的版本 */
  readonly diverged: boolean;
  /**
   * 分支已合并、已被接替（ADMIN-US-256：在另一台设备更新过）、已归档或已在另一台设备删除（ADMIN-US-253）；状态由 ADMIN-US-249、
   * ADMIN-US-256、ADMIN-US-253 接入
   */
  readonly branchClosed: 'merged' | 'succeeded' | 'archived' | 'deleted' | null;
  /**
   * 已被接替的分支沿接替关系走到头的那条也已合并（ADMIN-US-256 AC#4，按 ADMIN-US-235 的已合并规则）：拉取回到主干，修改搬不过去、只能
   * 另存为新分支。只在 `branchClosed` 为 `succeeded` 时有意义；内核接入之前不给，不给即那条没有合并
   */
  readonly successorMerged?: boolean;
  /**
   * 当前分支已移交给他人（ADMIN-US-254 AC#9）：新所有者的显示名；云端所有者仍是我时不给。内核按团队页里这条分支此刻的所有者算出
   */
  readonly transferredTo?: string;
  /** ↑N：当前分支尚未推送的修改涉及的记录数 */
  readonly pushable: number;
  /** 当前分支有已推送的版本（云端分支头不是起点，ADMIN-US-262）：没有时送审与合并到主干都无事可做 */
  readonly pushed: boolean;
  /**
   * 本机副本需要修复（ADMIN-US-236）：`pull` 为有任一「本机副本需要修复」条目（拉取与检查更新停用），`push` 为版本图损坏的就是当前
   * 分支（推送、送审与合并到主干也停用）；由内核按需要处理条目算出（`local-copy-repair.ts` 的 `localCopyState()`）。内核接入之前不给，
   * 不给即没有这类条目
   */
  readonly localCopy?: { readonly pull: boolean; readonly push: boolean };
  /**
   * 判定「更新分支」要用的现场（ADMIN-US-256）：当前分支是否已在云端登记（仅在此设备的分支离线也能更新），以及有没有一批版本记下了待上传
   * 还没推送完（由 `push-first` 写明先推送）。只在判定 `update` 时需要；判定 `update` 却没给时按内部错误拒绝
   */
  readonly update?: {
    readonly registered: boolean;
    readonly unfinishedUpload: boolean;
  };
}

/** 一条停用原因：原因码，以及写明原因与下一步的两段文案（已经过 `tx()`）。 */
export interface SyncDisabledReason {
  readonly code: SyncReasonCode;
  readonly reason: string;
  readonly next: string;
}

/** 表里的一行。 */
interface SyncReasonRow {
  readonly code: string;
  /** 这一行是否让 `command` 停用 */
  readonly applies: (command: SyncReasonCommand, state: SyncReasonState) => boolean;
  /** 原因与下一步（未翻译的中文原文与占位符由 `tx()` 在这里处理） */
  readonly text: (command: SyncReasonCommand, state: SyncReasonState) => { reason: string; next: string };
}

/** 已被接替的分支上推送停用的下一步（ADMIN-US-256 AC#4）：有修改时写两条出路（更新后的分支已合并时只有另存），没有时写拉取后去哪。 */
function succeededNext(state: SyncReasonState): string {
  if (state.pushable)
    return state.successorMerged ?
        tx('在「我的修改」页的需要处理里把修改另存为新分支')
      : tx('在「我的修改」页的需要处理里把修改搬到更新后的分支，或另存为新分支');
  return state.successorMerged ? tx('拉取后回到主干') : tx('拉取后跟到更新后的分支');
}

const pushOnly = (command: SyncReasonCommand): boolean => command === 'push';
/** 写操作：推送、主动作的两个命令与更新分支（会话与授权的几行对它们一样适用）。 */
const writes = (command: SyncReasonCommand): boolean =>
  command === 'push' || command === 'submit' || command === 'merge-to-main' || command === 'update';

/** 读主干镜像的命令：拉取、检查更新与更新分支（本机副本需要修复时有任一条目即停）。 */
const readsMirror = (command: SyncReasonCommand): boolean =>
  command === 'pull' || command === 'check' || command === 'update';

/** 判定「更新分支」时的现场（{@link SyncReasonState.update}）；内核没给时按内部错误拒绝。 */
function updateFacts(state: SyncReasonState): NonNullable<SyncReasonState['update']> {
  demand(state.update, 'internal', '更新分支的停用原因缺少分支现场');
  return state.update;
}
/**
 * 需要联网的命令：更新分支只在分支已登记时需要（更新已推送的分支要一并推送）；仅在此设备的分支离线时只并入此设备已有的主干版本，
 * 会话过期与离线都不停它。其余命令都需要。
 */
const needsCloud = (command: SyncReasonCommand, state: SyncReasonState): boolean =>
  command !== 'update' || updateFacts(state).registered;

/** 停用原因表：次序就是优先级，按次序取第一条成立的。 */
const table = [
  {
    code: 'session-expired',
    applies: (command, state) => state.sessionExpired && needsCloud(command, state),
    text: () => ({
      reason: tx('会话已过期'),
      next: tx('未推送的修改只存在于此设备，不会丢失；联网并重新登录后继续')
    })
  },
  {
    code: 'offline',
    applies: (command, state) => !state.online && needsCloud(command, state),
    text: command => ({ reason: tx('当前离线'), next: offlineNext(command) })
  },
  {
    code: 'grants-unknown',
    applies: (command, state) => writes(command) && state.databaseOpen && state.grants === 'unknown',
    text: () => ({
      reason: tx('还没确认你在工作台的权限'),
      next: tx('联网后自动确认，确认后即可推送')
    })
  },
  {
    code: 'no-edit',
    applies: (command, state) => pushOnly(command) && state.databaseOpen && state.grants === 'known' && !state.canEdit,
    text: (_command, state) => ({
      reason: tx('你在工作台是{v0}，没有编辑权', { v0: tx(roleLabel(state.role)) }),
      next: tx('需要修改时联系管理员')
    })
  },
  {
    code: 'schema-mismatch',
    // 更新分支既读主干又写分支：任一方向不一致都停
    applies: (command, state) =>
      (command === 'update' && state.schema !== 'ok') ||
      (command === 'push' && state.schema === 'app-newer') ||
      (command !== 'push' && state.schema === 'app-older'),
    text: (_command, state) =>
      state.schema === 'app-older' ?
        { reason: tx('应用版本比工作台的数据旧'), next: tx(staleAppMessage) }
      : { reason: tx('工作台的数据还没升级到应用的版本'), next: tx('等部署方升级工作台，完成后自动恢复') }
  },
  {
    // 本机副本需要修复（ADMIN-US-236）：每次拉取都会重复同一个失败，先修复；损坏涉及当前分支时这条分支的写命令也停用。更新分支
    // （ADMIN-US-256）同拉取：它读主干镜像、在线时还先导入主干，有任一条目都会撞上同一个失败
    code: 'local-copy',
    applies: (command, state) =>
      readsMirror(command) ? state.localCopy?.pull === true : state.localCopy?.push === true,
    text: () => ({
      reason: tx('本机副本需要修复'),
      next: tx('在「我的修改」页的需要处理里修复本机副本')
    })
  },
  {
    code: 'running',
    // 空间库还没打开（进入空间、确定位置还在进行）时拉取同样按进行中停用：没有位置可以回到（ADMIN-US-230）；
    // 推送这时没有可推送的修改，按下面那一行
    applies: (command, state) => state.running !== null || (command !== 'push' && !state.databaseOpen),
    text: (_command, state) => ({
      reason: runningText(state.running),
      next: tx('结束后可用')
    })
  },
  {
    code: 'diverged',
    applies: (command, state) => (pushOnly(command) || command === 'update') && state.diverged,
    text: () => ({
      reason: tx('此分支已分叉'),
      next: tx('在「我的修改」页的需要处理里另存为新分支，或放弃本机修改并跟上')
    })
  },
  {
    // 分支已移交给他人（ADMIN-US-254 AC#9）：位置在 `branch-deleted` 之前；修改留在此设备、不被切走，出路是需要处理里 `branch-transferred`
    // 条目的另存与放弃
    code: 'branch-transferred',
    applies: (command, state) => pushOnly(command) && state.transferredTo !== undefined,
    text: (_command, state) => ({
      reason: tx('分支已移交给 {v0}，此后的修改不能推送到它', { v0: state.transferredTo ?? '' }),
      next: tx('在「我的修改」页的需要处理里另存为新分支或放弃修改')
    })
  },
  {
    // 分支已在另一台设备删除（ADMIN-US-253 AC#16）：修改留在此设备，出路是需要处理里 `branch-deleted` 条目的另存与放弃。位置在 ADMIN-US-254
    // 的 `branch-transferred` 之后
    code: 'branch-deleted',
    applies: (command, state) => pushOnly(command) && state.branchClosed === 'deleted',
    text: () => ({
      reason: tx('此分支已在另一台设备删除'),
      next: tx('在「我的修改」页的需要处理里另存为新分支或放弃修改')
    })
  },
  {
    code: 'branch-closed',
    applies: (command, state) => pushOnly(command) && state.branchClosed !== null,
    text: (_command, state) =>
      state.branchClosed === 'archived' ? { reason: tx('此分支已归档'), next: tx('恢复分支后继续') }
      : state.branchClosed === 'succeeded' ?
        {
          // 已被接替（ADMIN-US-256 AC#4）：另一台设备更新了这条分支，未推送的修改搬到更新后的分支或另存；没有修改时拉取即跟过去。更新后的
          // 分支也已合并时按已合并的规则：拉取回到主干，修改只能另存
          reason: tx('此分支已在另一台设备更新'),
          next: succeededNext(state)
        }
      : {
          reason: tx('此分支已合并，不能再推送'),
          // 没有未推送的修改：拉取即回到主干（ADMIN-US-235 AC#8）；有时它们留在这条分支上
          next:
            state.pushable ?
              tx('拉取后这些修改搬到一条新分支；与主干新版本不一致时在需要处理里导出或放弃')
            : tx('拉取后回到主干')
        }
  },
  {
    code: 'nothing-to-push',
    applies: (command, state) => pushOnly(command) && state.pushable === 0,
    text: () => ({ reason: tx('没有可推送的修改'), next: tx('保存修改后可推送') })
  },
  {
    // 一键合并到主干（ADMIN-US-262 步骤四）：C12 要求先推送，不组合成「推送并合并到主干」。更新分支（ADMIN-US-256）：一批版本记下了
    // 待上传还没推送完（结果不确定的推送先按原幂等键核对过），云端头可能已不是本机记下的，再推送一次就接着传这一批
    code: 'push-first',
    applies: (command, state) =>
      (command === 'merge-to-main' && state.pushable > 0) ||
      (command === 'update' && updateFacts(state).unfinishedUpload),
    text: command =>
      command === 'update' ?
        { reason: tx('这条分支有一批版本还没推送完'), next: tx('先推送，再更新分支') }
      : { reason: tx('还有未推送的修改'), next: tx('先推送，再合并到主干') }
  },
  {
    code: 'nothing-to-merge',
    applies: (command, state) => command === 'merge-to-main' && !state.pushed,
    text: () => ({ reason: tx('这条分支还没有可合并的修改'), next: tx('保存并推送修改后可合并到主干') })
  },
  {
    // 送审与请求合并（ADMIN-US-262 AC#7 的第一种）：有未推送修改时主动作是推送并送审，不会走到这一行
    code: 'nothing-to-submit',
    applies: (command, state) => command === 'submit' && !state.pushed && state.pushable === 0,
    text: () => ({ reason: tx('没有可送审的修改'), next: tx('保存修改后可送审') })
  }
] as const satisfies readonly SyncReasonRow[];

/** 停用原因码。 */
export type SyncReasonCode = (typeof table)[number]['code'];

/** 原因码，按优先级排列（三端绑定的对称性测试与契约用例从这里取）。 */
export const syncReasonCodes: readonly SyncReasonCode[] = table.map(row => row.code);

/**
 * 某个命令在当前现场下的停用原因。
 *
 * @param command - 推送、拉取、检查更新，或主动作的送审（含请求合并）与合并到主干
 * @param state - 当前现场
 * @returns 优先级最高的那一条；命令可用时为 `null`
 */
export function syncDisabledReason(command: SyncReasonCommand, state: SyncReasonState): SyncDisabledReason | null {
  const row = (table as readonly SyncReasonRow[]).find(candidate => candidate.applies(command, state));
  if (!row) return null;
  return { code: row.code as SyncReasonCode, ...row.text(command, state) };
}

/** 离线时的下一步：推送写明联网后要再点一次，主动作写明不排队，更新已推送的分支写明要一并推送，其余联网后可用。 */
function offlineNext(command: SyncReasonCommand): string {
  if (command === 'push') return tx('联网后可用；修改保留在此设备，联网后不会自动推送，需要再点一次「推送」');
  if (command === 'update') return tx('联网后再试：更新已推送的分支要一并推送');
  if (command === 'submit' || command === 'merge-to-main') return tx('联网后可用；不会排队，联网后需要再点一次');
  return tx('联网后可用');
}

/** 进行中的动作：推送、拉取，或还在进入空间。 */
function runningText(running: SyncCommand | null): string {
  if (running === 'push') return tx('正在推送');
  if (running === 'pull') return tx('正在拉取');
  if (running === 'check') return tx('正在检查更新');
  return tx('正在进入工作台');
}
