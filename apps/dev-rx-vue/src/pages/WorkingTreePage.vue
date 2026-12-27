<script lang="ts" setup>
import { AiaoRxBranch, type MergeStrategy } from '@aiao/rx';
import type { MergePreview } from '@aiao/rx-plugin-history';
import type {
  CommitConflict,
  CommitLogEntry,
  CommitResult,
  CommitValidationReason,
  Worktree,
  WorkingTreeCredentials,
  WorkingTreeDiffEntry,
  WorkingTreeRestoreFailureReason,
  WorkingTreeRestoreSessionInfo,
  WorkingTreeStatus
} from '@aiao/rx-plugin-working-tree';
import { CommitValidationError, WorkingTreeDirtyError } from '@aiao/rx-plugin-working-tree';
import { useWorkingTree, useWorktrees } from '@aiao/rx-plugin-working-tree-vue';
import { useI18n } from '@aiao/rx-i18n-vue';
import { useFindAll, useAiaoRx } from '@aiao/rx-vue';
import { Check, ChevronDown, FolderGit2, GitBranch, RefreshCw } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import BranchMenu from './working-tree/components/BranchMenu.vue';
import ChangesList from './working-tree/components/ChangesList.vue';
import CommitBox from './working-tree/components/CommitBox.vue';
import CommitDetail from './working-tree/components/CommitDetail.vue';
import ContextMenu from './working-tree/components/ContextMenu.vue';
import CreateBranchDialog, { type CreateBranchDialogState } from './working-tree/components/CreateBranchDialog.vue';
import DiffViewer from './working-tree/components/DiffViewer.vue';
import HistoryCompare, { type HistoryCompareState } from './working-tree/components/HistoryCompare.vue';
import HistoryList from './working-tree/components/HistoryList.vue';
import MergeDialog, { type MergeDialogState } from './working-tree/components/MergeDialog.vue';
import DialogShell from './working-tree/components/DialogShell.vue';
import SwitchBranchDialog, { type SwitchBranchDialogState } from './working-tree/components/SwitchBranchDialog.vue';
import WorktreeMenu from './working-tree/components/WorktreeMenu.vue';
import type {
  WorkingTreeContextMenuItem,
  WorkingTreeContextMenuRequest,
  WorkingTreeContextMenuState
} from './working-tree/utils/context-menu';
import type { BranchDiffLoad } from './working-tree/utils/branch-diff';
import { diffEntryKey } from './working-tree/utils/diff-format';
import { moveFocusOffRemovedRows } from './working-tree/utils/focus-trap';
import { startDragResize } from './working-tree/utils/drag';
import { gdEntryPath } from './working-tree/utils/gd';
import { currentBranchOf, WorktreeCreation } from './working-tree/utils/worktrees';
import { useKeepLastGood } from './working-tree/utils/keep-last-good';

const AUTHOR_ID = 'demo-author';

/** 一份 status 里的三个捕获位：命令拿它做并发比较。 */
const credentialsOf = (status: WorkingTreeStatus): WorkingTreeCredentials => ({
  expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision
});

/** 左栏宽度下限 / 上限：太窄列表读不了，太宽把右栏挤没。 */
const ASIDE_WIDTH_MIN = 240;
const ASIDE_WIDTH_MAX = 560;

/** 下拉面板的最小宽度：跟触发按钮同宽，但窄到读不了时保底一整列的宽度。 */
const MIN_DROPDOWN_WIDTH = 320;

/** 命令撞上别处的写入时的提示：分支在别的标签页被切走，要说出现在停在哪条分支上；其余是同一条分支上的内容变了。 */
const conflictText = (conflict: CommitConflict): string =>
  conflict.kind === 'activation_revision' ?
    `The branch was switched in another tab. You are now on "${conflict.branchId}". Review it and retry.`
  : 'Concurrent conflict: the working tree changed. Retry.';

/** `restore()` 的六个被拒成因 → 用户能看懂的提示（`side_branch_target` 随导入远端提交的合并提交而来，US-319；`beyond_shallow_boundary` 随浅导入而来，US-329）。 */
const RESTORE_REJECTION_TEXT: Record<Exclude<WorkingTreeRestoreFailureReason, 'conflict'>, string> = {
  dirty_working_tree: 'The working tree has uncommitted changes. Commit or discard them before restoring.',
  incompatible_schema: 'This commit contains entities the current client cannot read.',
  unreachable_target: 'This commit is not reachable from the current branch.',
  side_branch_target: 'This commit is only on a merged side branch; it cannot be restored from the current branch.',
  beyond_shallow_boundary: 'This commit is beyond the downloaded history; load earlier history first.'
};

/** `commit()` 的五种校验拒绝 → 用户能看懂的提示（demo 的入参只会命中 empty_commit）。 */
const COMMIT_REJECTION_TEXT: Record<CommitValidationReason, string> = {
  empty_message: 'The commit message is empty. Write a summary first.',
  missing_author: 'The commit is missing author information.',
  missing_operation_id: 'The commit is missing an idempotency key and cannot be replayed safely.',
  empty_commit: 'The working tree has no changes to commit.',
  user_authored_system_commit: 'System baseline commits cannot carry user information.'
};

/**
 * 工作树与提交历史页面 —— GitHub Desktop 形态的参考实现（Vue 端）。
 *
 * @remarks
 * 布局模仿 GitHub Desktop 的 Current Repository 视图：顶部一条工具栏（仓库选择器、
 * 分支下拉、本地刷新与上次刷新时间），左侧「更改 / 历史记录」
 * 标签页（文件列表 + 底部提交框），右栏选中项的详情（字段级 hunk diff 或提交详情），
 * 最底部一条窄状态条放 demo 的原始状态读数（分支 / 未提交数 / 干净与否——这些是
 * 仪器不是 UI）。视觉细节（选中行 3px 蓝左边条、hunk 盒子、头像散列取色、蓝底
 * 白字主按钮）见 `styles.css` 里的 `.gd-*` 共享样式。面板没有变更流（见
 * `useWorkingTree` 的 TSDoc），每次命令后仍要手动重读；本页发起的写之后都由
 * `refreshStatus()` 兜这一下。
 */
const rx = useAiaoRx();
const { t } = useI18n();
const tree = useWorkingTree();
/** 检出位：挂着哪一套（`mounted`）决定当前分支，下拉与对话框经它开、挂、删（US-314 C2） */
const worktrees = useWorktrees();

const branches = useFindAll(AiaoRxBranch, {
  where: { combinator: 'and', rules: [] },
  orderBy: [{ field: 'createdAt', sort: 'asc' }]
});

// ── 页面状态 ──────────────────────────────────────────────
const activeTab = ref<'changes' | 'history'>('changes');
const selectedDiffKey = ref<string | null>(null);
const selectedCommitId = ref<string | null>(null);
/** 提交草稿拆成摘要与描述两个框（GitHub Desktop 的 Summary / Description）。 */
const commitSummary = ref('');
const commitDescription = ref('');
/** 分支下拉的开合，交给 branch-menu 组件用 v-model 双向持有 */
const branchMenuOpen = ref(false);
/** 「Create a branch」对话框（History 右键与分支下拉的 New branch 共用）：状态、名字、报错与进行中 */
const createBranchDialog = ref<CreateBranchDialogState | null>(null);
const createBranchName = ref('');
const createBranchError = ref<string | null>(null);
const creatingBranch = ref(false);
const mergeDialog = ref<MergeDialogState | null>(null);
const mergePreview = ref<BranchDiffLoad<MergePreview>>({ phase: 'loading' });
/** History 顶部的分支对比（GitHub Desktop 的「Select branch to compare…」）；没在对比时是 `null` */
const historyCompare = ref<HistoryCompareState | null>(null);
/** 带着未提交改动切分支时的「Switch branch」对话框与它的切换进行中 */
const switchDialog = ref<SwitchBranchDialogState | null>(null);
const switching = ref(false);
/** 只读请求的代号：对话框关掉或换了参数之后，迟到的结果不落进新状态。 */
let mergePreviewRequest = 0;
let compareRequest = 0;
let createBranchCheckRequest = 0;
/** 应用内确认框请求（替代原生 confirm）。 */
const confirmRequest = ref<
  | { kind: 'discard'; message: string; credentials: WorkingTreeCredentials }
  | { kind: 'delete-branch'; branchId: string }
  | null
>(null);
const mergeError = ref<string | null>(null);
const toast = ref<{ type: 'success' | 'error'; message: string } | null>(null);
const notice = ref<string | null>(null);
const restoreSession = ref<WorkingTreeRestoreSessionInfo | null>(null);
const firstVisibleMs = ref<number | null>(null);
/** 仓库选择器的开合（工具栏最左的 rx-demo 下拉）。 */
const repoMenuOpen = ref(false);
/** 最近一次本地读取的时刻。 */
const lastFetchedAt = ref<number | null>(null);
/** 工具栏 Fetch 的进行中标志（GitHub Desktop 同款：转 spinner + Fetching…）。 */
const fetching = ref(false);
/** 供「上次获取：N 秒前」用的心跳：15s 一跳，文本不必秒级精确。 */
const now = ref(Date.now());
/** 左栏宽度；拖动分隔条调（键盘：分隔条上方向键）。工具栏的仓库段跟着它走。 */
const asideWidth = ref(320);
/** 工具栏分支段的宽度（GitHub Desktop 的固定 230px 起）。 */
const branchSectionWidth = ref(230);
/** 工具栏获取段的宽度。 */
const fetchSectionWidth = ref(200);
/** 检出位列表与操作期间的按钮禁用态。 */
const worktreeBusy = ref(false);
const pendingWrites = ref(0);
const worktreeMenu = ref<InstanceType<typeof WorktreeMenu> | null>(null);
const worktreeCreation = new WorktreeCreation();
/** 右键菜单的开合状态；null = 关着。 */
const contextMenu = ref<WorkingTreeContextMenuState | null>(null);
/** 右键菜单对应的目标：分发动作时不再靠菜单文案反查。 */
const contextMenuTarget = ref<
  | {
      readonly kind: 'diff';
      readonly key: string;
      readonly namespace: string;
      readonly entity: string;
      readonly entityId: string;
    }
  | {
      readonly kind: 'commit';
      readonly entry: CommitLogEntry;
      /** 打开菜单那一刻读的捕获位：菜单开着时别处动过，恢复会被拒 */
      readonly credentials: Promise<WorkingTreeCredentials | null>;
    }
  | { readonly kind: 'branch'; readonly branchId: string }
  | null
>(null);

// ── 计时与清理 ────────────────────────────────────────────
/** 首次可见耗时从 setup 那一刻起算。 */
const mountedAt = performance.now();
let toastTimer: ReturnType<typeof setTimeout> | null = null;
/** 上次刷新的相对时间心跳；卸载时清掉。 */
const fetchedTicker = setInterval(() => {
  now.value = Date.now();
}, 15000);

onBeforeUnmount(() => {
  if (toastTimer !== null) clearTimeout(toastTimer);
  clearInterval(fetchedTicker);
});

// ── 派生状态 ──────────────────────────────────────────────
/** 模板读状态用；语义与 Angular 模板里的 `@let status = tree.statusState()` 一致。 */
const statusState = computed(() => tree.statusState.value);
const enabledState = computed(() => tree.isEnabledState.value);
const displayStatusState = useKeepLastGood(tree.statusState);
const displayDiffState = useKeepLastGood(tree.diffState);

/** 当前分支：挂着那套表持有的那一条（挂在可写检出位上时它的 `activated` 是假，见 `working-tree/utils/worktrees.ts`） */
const activeBranch = computed(() => currentBranchOf(branches.value, worktrees.mounted.value));
/** 下拉只展示已经建好的可写检出位；只读快照仍由 History 的入口管理。 */
const worktreeRows = computed<readonly Worktree[]>(() => {
  const state = worktrees.listState?.value;
  if (state === undefined) return [];
  return state.phase === 'success' || state.phase === 'empty' ? state.value : [];
});
/** 当前分支以外的分支：合并对话框的来源列表与 History 的对比下拉共用；被别的检出位持有的照样能合进来、拿来对比 */
const otherBranchIds = computed(() =>
  branches.value.filter(branch => branch.id !== activeBranch.value).map(branch => branch.id)
);

/** 「更改」标签上的条数徽章；status 里那份 entryCount 与 diff 条目数同源。 */
const changesCount = computed(() => {
  const status = displayStatusState.value;
  if (status.phase !== 'success' && status.phase !== 'empty') return null;
  return status.value.entryCount > 0 ? status.value.entryCount : null;
});

/** 工具栏刷新时间随 15s 心跳重算（GitHub Desktop 的 Last fetched 口径）。 */
const lastFetchedLabel = computed(() => {
  const at = lastFetchedAt.value;
  if (at === null) return '—';
  const seconds = Math.max(0, Math.floor((now.value - at) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds} seconds ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'} ago`;
});

/** 恢复会话警示条的可见性：status 说 restoring / conflicted 才亮。 */
const showRestoreBanner = computed(() => {
  const status = displayStatusState.value;
  if (status.phase !== 'success' && status.phase !== 'empty') return false;
  return status.value.restoring || status.value.conflicted;
});

const selectedDiffEntry = computed(() => {
  const diff = displayDiffState.value;
  if (diff.phase !== 'success') return null;
  const key = selectedDiffKey.value;
  return diff.value.entries.find(entry => diffEntryKey(entry) === key) ?? null;
});

const selectedCommit = computed(() => {
  const commits = tree.listCommitsState.value;
  if (commits.phase !== 'success') return null;
  const id = selectedCommitId.value;
  return commits.value.entries.find(entry => entry.commitId === id) ?? null;
});

// ── 响应式联动（Angular 的 effect 等价物） ──────────────────
// 首次可见耗时：status 相位第一次离开 idle/loading 时定格。
watch(
  () => tree.statusState.value.phase,
  phase => {
    if (firstVisibleMs.value !== null) return;
    if (phase === 'idle' || phase === 'loading') return;
    firstVisibleMs.value = Math.round(performance.now() - mountedAt);
  }
);
// 列表一刷新就自动选中第一条，右栏不至于空着——GitHub Desktop 打开仓库时
// 也是默认展示第一个文件的 diff。用户手动选中的键还在列表里就不动它。
watch(
  () => displayDiffState.value,
  diff => {
    const entries = diff.phase === 'success' ? diff.value.entries : [];
    const keys = entries.map(diffEntryKey);
    const current = selectedDiffKey.value;
    if (current !== null && keys.includes(current)) return;
    selectedDiffKey.value = keys[0] ?? null;
  }
);
// 历史里选中一条提交，就把它动过的变更单元读出来给右侧详情（两栏里的左栏）。
// 只在选中变化时发 IO：commitChangesState 自己的相位变化不在依赖里。
watch(selectedCommitId, id => {
  if (id !== null) void tree.commitChanges(id).catch(() => undefined);
});

// 面板初始化后主动读一次状态：入口自己不发 IO（见它的 TSDoc），而一个开着却说不出
// 「现在脏不脏」的面板，正是 SC-005 要防的那种「核心很快、UI 没反应」。
onMounted(() => {
  // 挂载时读取本地状态，刷新时间从这一刻起算。
  lastFetchedAt.value = Date.now();
  void tree
    .isEnabled()
    .then(enabled => {
      if (enabled) void tree.diff().catch(() => undefined);
    })
    .catch(() => undefined);
  void tree.status().catch(() => undefined);
  const listedWorktrees = worktrees.list?.();
  if (listedWorktrees !== undefined) void listedWorktrees.catch(() => undefined);
});

// ── 工具栏 ────────────────────────────────────────────────

function toggleRepoMenu(): void {
  repoMenuOpen.value = !repoMenuOpen.value;
}

function closeRepoMenu(): void {
  repoMenuOpen.value = false;
}

/** 重读本地状态与历史，并更新刷新时间；进行中忽略重复点击（GitHub Desktop 的 Fetching 态）。 */
async function runFetch(): Promise<void> {
  if (fetching.value) return;
  fetching.value = true;
  try {
    await refreshStatus();
    await readCommits();
    lastFetchedAt.value = Date.now();
  } finally {
    fetching.value = false;
  }
}

/** 切换工作树后重读工作树面板；换挂只更新 AiaoRx 实例，查询入口不会自行重读。 */
async function mountWorktree(id: string): Promise<void> {
  if (pendingWrites.value > 0 || worktreeBusy.value) return;
  worktreeBusy.value = true;
  try {
    await worktrees.mount(id);
    clearWorktreeSelection();
    await refreshStatus();
    await readCommits();
    showToast('success', 'Worktree mounted.');
  } catch (cause: unknown) {
    showToast('error', cause instanceof Error ? cause.message : 'Could not mount worktree.');
  } finally {
    worktreeBusy.value = false;
  }
}

async function mountMainWorktree(): Promise<void> {
  if (pendingWrites.value > 0 || worktreeBusy.value || worktrees.mounted.value.isMain) return;
  worktreeBusy.value = true;
  try {
    await worktrees.mountMain();
    clearWorktreeSelection();
    await refreshStatus();
    await readCommits();
    showToast('success', 'Main worktree mounted.');
  } catch (cause: unknown) {
    showToast('error', cause instanceof Error ? cause.message : 'Could not mount main worktree.');
  } finally {
    worktreeBusy.value = false;
  }
}

function clearWorktreeSelection(): void {
  clearCompare();
  selectedCommitId.value = null;
  selectedDiffKey.value = null;
  restoreSession.value = null;
}

async function addWorktree(request: { name: string; branchId: string | null }): Promise<void> {
  if (pendingWrites.value > 0 || worktreeBusy.value) throw new Error('A worktree operation is already running.');
  worktreeBusy.value = true;
  try {
    await worktreeCreation.run(request, {
      createBranch: branchId => rx.versionManager.createBranch(branchId),
      add: (branchId, options) => worktrees.add(branchId, options),
      mount: id => worktrees.mount(id)
    });
    clearWorktreeSelection();
    await refreshStatus();
    await readCommits();
    showToast('success', `Created worktree “${request.name}”.`);
  } finally {
    worktreeBusy.value = false;
  }
}

async function renameWorktree(request: { id: string; name: string }): Promise<void> {
  if (pendingWrites.value > 0 || worktreeBusy.value) throw new Error('A worktree operation is already running.');
  worktreeBusy.value = true;
  try {
    await worktrees.rename(request.id, request.name);
    showToast('success', 'Worktree renamed.');
  } finally {
    worktreeBusy.value = false;
  }
}

/** 删除对话框总会先确认，未提交改动仍留在被检出的分支上。 */
async function removeWorktree(id: string): Promise<void> {
  if (pendingWrites.value > 0 || worktreeBusy.value) throw new Error('A worktree operation is already running.');
  worktreeBusy.value = true;
  try {
    await worktrees.remove(id);
    clearWorktreeSelection();
    await refreshStatus();
    await readCommits();
    showToast('success', 'Worktree deleted.');
  } finally {
    worktreeBusy.value = false;
  }
}

// ── 右键菜单 ──────────────────────────────────────────────

/**
 * 更改列表行上的右键，对齐 GitHub Desktop 的文件右键菜单：
 * 动作（Discard）在前，分隔线后是复制路径。
 *
 * @remarks
 * 动作项写的是 **Discard All Changes** 而不是 GitHub Desktop 的 `Discard Changes`：
 * 那一条在 GitHub Desktop 里丢的是右键那几行，而这里的 `discard()` 只有整棵工作树一种粒度
 * （`working-tree-facade.ts` 里那条「不收选择集」的硬裁决）。照抄标签等于让菜单许诺一个
 * 做不到的范围——用户以为退掉了一行，实际连同别处正在写的改动一起没了，而这一步不可撤销。
 * 复制路径仍按右键那一行走，所以右键目标照常记。
 */
function openChangesContextMenu(request: WorkingTreeContextMenuRequest<WorkingTreeDiffEntry>): void {
  request.event.preventDefault();
  const entry = request.target;
  contextMenuTarget.value = {
    kind: 'diff',
    key: diffEntryKey(entry),
    namespace: entry.namespace,
    entity: entry.entity,
    entityId: entry.entityId
  };
  contextMenu.value = {
    x: request.event.clientX,
    y: request.event.clientY,
    items: [
      { id: 'discard', label: 'Discard All Changes', danger: true, testId: 'wt-discard' },
      { id: 'sep-1', label: '', separator: true },
      { id: 'copy-path', label: 'Copy Path' }
    ]
  };
}

/**
 * 分支行上的右键（GitHub Desktop 的分支右键菜单，`branch-list-item-context-menu.tsx`）：复制分支名，分隔线后是删除。
 * 点行本身就是切换；合并在分支下拉底部，对比在 History 顶部。被持有的分支（当前分支、主检出位或别的检出位检出着的）删不掉，
 * 没有删除项。
 */
function openBranchContextMenu(request: { target: AiaoRxBranch; event: MouseEvent }): void {
  request.event.preventDefault();
  const branch = request.target;
  const items: WorkingTreeContextMenuItem[] = [
    { id: 'branch-copy', label: 'Copy branch name', testId: 'wt-branch-menu-copy' }
  ];
  if (branch.activeKey === null || branch.activeKey === undefined) {
    items.push(
      { id: 'branch-worktree', label: 'Checkout in new worktree…', testId: 'wt-branch-menu-worktree' },
      { id: 'sep-1', label: '', separator: true },
      { id: 'branch-delete', label: 'Delete…', danger: true, testId: 'wt-branch-menu-delete' }
    );
  }
  contextMenuTarget.value = { kind: 'branch', branchId: branch.id };
  contextMenu.value = { x: request.event.clientX, y: request.event.clientY, items };
}

/**
 * 历史行上的右键，照 GitHub Desktop 的分组：恢复在前，分隔线后是从这个提交建分支，再一条分隔线后是复制提交 id。
 * 基线节点没有可恢复的内容，没有第一组；从它建分支照样可以（GitHub Desktop 这一项始终可点）。
 */
function openCommitContextMenu(request: WorkingTreeContextMenuRequest<CommitLogEntry>): void {
  request.event.preventDefault();
  const items: WorkingTreeContextMenuItem[] = [];
  if (request.target.kind !== 'baseline' && request.target.kind !== 'branch_baseline') {
    items.push(
      { id: 'restore', label: 'Restore this version to working tree', testId: 'wt-restore' },
      { id: 'sep-1', label: '', separator: true }
    );
  }
  items.push(
    { id: 'create-branch', label: 'Create branch from commit', testId: 'wt-commit-create-branch' },
    { id: 'sep-2', label: '', separator: true },
    { id: 'copy-commit', label: 'Copy Commit ID' }
  );
  contextMenuTarget.value = { kind: 'commit', entry: request.target, credentials: freshCredentials() };
  contextMenu.value = { x: request.event.clientX, y: request.event.clientY, items };
}

/** 菜单项被点：按 id 分发动作，然后收起菜单。 */
function handleContextMenuSelect(item: WorkingTreeContextMenuItem): void {
  const target = contextMenuTarget.value;
  contextMenu.value = null;
  contextMenuTarget.value = null;
  if (target === null) return;
  if (item.id === 'discard') {
    void requestDiscard();
    return;
  }
  if (item.id === 'copy-path') {
    void copyText(
      target.kind === 'diff' ?
        gdEntryPath({ namespace: target.namespace, entity: target.entity, entityId: target.entityId })
      : ''
    );
    return;
  }
  if (item.id === 'copy-commit') {
    void copyText(target.kind === 'commit' ? target.entry.commitId : '');
    return;
  }
  if (target.kind === 'branch') {
    if (item.id === 'branch-worktree') {
      branchMenuOpen.value = false;
      worktreeMenu.value?.openNewDialog(target.branchId);
    } else if (item.id === 'branch-delete') {
      requestRemoveBranch(target.branchId);
    } else if (item.id === 'branch-copy') {
      void copyText(target.branchId);
    }
    return;
  }
  if (target.kind !== 'commit') return;
  const entry = target.entry;
  if (item.id === 'restore') void restoreEntry(entry, target.credentials);
  else if (item.id === 'create-branch') void openCreateBranch(entry, 'commit');
}

/** 写剪贴板 + toast 反馈；失败不假装成功。 */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast('success', 'Copied to clipboard');
  } catch {
    showToast('error', 'Clipboard unavailable — copy failed.');
  }
}

// ── 左栏宽度（拖分隔条） ──────────────────────────────────

/** 键盘调宽：分隔条上的方向键（左 / 右各 16px，Home/End 到边界）。 */
function handleAsideResizeKey(event: KeyboardEvent): void {
  const step = 16;
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    asideWidth.value = clampAsideWidth(asideWidth.value - step);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    asideWidth.value = clampAsideWidth(asideWidth.value + step);
  } else if (event.key === 'Home') {
    event.preventDefault();
    asideWidth.value = ASIDE_WIDTH_MIN;
  } else if (event.key === 'End') {
    event.preventDefault();
    asideWidth.value = ASIDE_WIDTH_MAX;
  }
}

/** 按住分隔条拖动；move/up 挂 document，拖出组件也不断。 */
function startAsideResize(event: PointerEvent): void {
  startDragResize(event, {
    getWidth: () => asideWidth.value,
    setWidth: width => {
      asideWidth.value = width;
    },
    min: ASIDE_WIDTH_MIN,
    max: ASIDE_WIDTH_MAX
  });
}

/** 拖动工具栏分段分隔条调宽（分支 / 获取两段），宽度限在 200–480px（再窄文案读不了）。 */
function startSectionResize(event: PointerEvent, section: 'branch' | 'fetch'): void {
  startDragResize(event, {
    getWidth: () => (section === 'branch' ? branchSectionWidth.value : fetchSectionWidth.value),
    setWidth: width => {
      if (section === 'branch') {
        branchSectionWidth.value = width;
      } else {
        fetchSectionWidth.value = width;
      }
    },
    min: 200,
    max: 480
  });
}

// `enable()` 自己会重读一次 status，但**不会**重读 isEnabled ——
// 不补这一句，成功启用之后「提交能力」那行仍然写着「未启用」。
async function runEnable(): Promise<void> {
  if (worktreeBusy.value) return;
  pendingWrites.value++;
  try {
    await tree.enable().catch(() => undefined);
    await tree.isEnabled().catch(() => undefined);
    await refreshStatus();
    await readCommits();
  } finally {
    pendingWrites.value--;
  }
}

/**
 * 重读工作树状态、差异、恢复会话与当前分支对比。
 *
 * diff 跟着重读：面板没有变更流（见 `useWorkingTree` 的 TSDoc），本页发起的写
 * （写 Todo、提交、丢弃、合并、恢复）之后不补这一句，「未提交改动」区就会停在旧内容。
 * 恢复会话只在 status 说 restoring / conflicted 时才读：其余时刻多一次 IO 没有意义。
 */
async function refreshStatus(): Promise<void> {
  const status = await tree.status().catch(() => null);
  await tree.diff().catch(() => undefined);
  if (status !== null && (status.restoring || status.conflicted)) {
    const session = await tree.restoreSession().catch(() => null);
    restoreSession.value = session;
  } else {
    restoreSession.value = null;
  }
  const compare = historyCompare.value;
  if (compare !== null) compareWith(compare.branchId);
}

async function readCommits(): Promise<void> {
  await tree.listCommits({ limit: 50 }).catch(() => undefined);
}

/**
 * 为下一次命令**现读**一份 status 并取出三个捕获位。
 *
 * 不读状态快照（`statusState`）：上一次命令的收尾刷新可能还在飞行（phase 还是
 * `loading`），快照会读出 null 让命令静默跳过；也可能读到刷新前的旧值，让 CAS 带着
 * 过期的 revision 打出去——两种都表现为「点了没反应」。现读拿到的是事务提交后的
 * 最新值，CAS 要么命中要么得到一次诚实的 conflict（`WorkingTreeCredentials` 的 TSDoc）。
 *
 * 读不到就返回 `null` 而不是补默认值：三个位里任何一个给默认值，都等于让这次
 * 命令跳过一次并发比较。
 */
async function freshCredentials(): Promise<WorkingTreeCredentials | null> {
  const status = await tree.status().catch(() => null);
  return status === null ? null : credentialsOf(status);
}

async function runCommit(): Promise<void> {
  if (worktreeBusy.value) return;
  pendingWrites.value++;
  try {
    const credentials = await freshCredentials();
    if (credentials === null) {
      notice.value = 'Cannot read the working tree — refresh status before committing.';
      return;
    }
    notice.value = null;
    const summary = commitSummary.value.trim();
    const description = commitDescription.value.trim();
    const message = description ? `${summary}\n\n${description}` : summary;
    // GitHub Desktop 的提交失败是对话框，demo 的对应物是 toast：校验类拒绝
    // （空提交 / 空消息）与后端 IO 失败都走这一条，不再有可见的内联错误行。
    let result: CommitResult | null;
    try {
      result = await tree.commit(message, {
        ...credentials,
        authorId: AUTHOR_ID,
        operationId: crypto.randomUUID()
      });
    } catch (cause: unknown) {
      if (cause instanceof CommitValidationError) {
        showToast('error', COMMIT_REJECTION_TEXT[cause.reason]);
      } else {
        showToast('error', cause instanceof Error ? cause.message : 'Commit failed.');
      }
      result = null;
    }
    if (result !== null && !result.ok) {
      showToast('error', conflictText(result.conflict));
    }
    if (result?.ok) {
      commitSummary.value = '';
      commitDescription.value = '';
    }
    await refreshStatus();
    await readCommits();
  } finally {
    pendingWrites.value--;
  }
}

/**
 * 打开应用内确认框（替代原生 confirm：移动端样式割裂、iOS 文案截断）。
 *
 * @remarks
 * `discard()` 不可撤销且粒度是整棵树，而它唯一的入口是某一行上的右键菜单——「我只右键了这一行」与
 * 「丢的是全部」之间的落差，只有这一步能拦住。凭证、条数与分支名取自打开这一刻的同一份 status：
 * 确认框开着时别处写入或切走分支，点确认会被拒，丢不到用户没看过的改动。
 */
async function requestDiscard(): Promise<void> {
  const fresh = await tree.status().catch(() => null);
  if (fresh === null) {
    notice.value = 'Cannot read the working tree — refresh status before discarding.';
    return;
  }
  notice.value = null;
  confirmRequest.value = {
    kind: 'discard',
    credentials: credentialsOf(fresh),
    message: `Discard all ${fresh.entryCount} uncommitted changes in the working tree of "${fresh.branchId}"? This covers the whole tree, not just the selected row, and cannot be undone.`
  };
}

async function runDiscard(credentials: WorkingTreeCredentials): Promise<void> {
  if (worktreeBusy.value) return;
  pendingWrites.value++;
  try {
    const result = await tree.discard(credentials).catch(() => null);
    if (result !== null && !result.ok) showToast('error', conflictText(result.conflict));
    await refreshStatus();
    if (result?.ok) moveFocusOffRemovedRows('[data-testid="wt-diff-list"]', '[data-testid="wt-tab-changes"]');
  } finally {
    pendingWrites.value--;
  }
}

/**
 * 把历史里某个提交的内容写回工作树（FR-013 的恢复，不是 checkout）。
 *
 * 恢复完的工作树是**脏的**，下一步是 commit() 或 discard()——与手写变更走同一条路，
 * 因此这里刷新 status 与 diff、不刷历史：历史在 commit 之后才会多一行。
 */
async function restoreEntry(entry: CommitLogEntry, captured: Promise<WorkingTreeCredentials | null>): Promise<void> {
  if (worktreeBusy.value) return;
  pendingWrites.value++;
  try {
    const credentials = await captured;
    if (credentials === null) {
      notice.value = 'Cannot read the working tree — refresh status before restoring.';
      return;
    }
    notice.value = null;
    // restore 的入参只有三个捕获位，没有第四个（FR-014 / FR-034：脏与冲突的答案分别是
    // 「拒绝」与「两份都留着」，没有入参可承载）——不带 authorId / operationId。
    const result = await tree.restore({ commitId: entry.commitId }, credentials).catch(() => null);
    if (result !== null && !result.ok) {
      showToast(
        'error',
        result.reason === 'conflict' ? conflictText(result.conflict) : RESTORE_REJECTION_TEXT[result.reason]
      );
    }
    await refreshStatus();
  } finally {
    pendingWrites.value--;
  }
}

// ── 标签页与选中 ──────────────────────────────────────────

function selectTab(tab: 'changes' | 'history'): void {
  activeTab.value = tab;
  if (tab !== 'history') return;
  // 第一次进历史页时补一次读取并默认选中最新的提交；读过了就不重复发 IO。
  if (tree.listCommitsState.value.phase === 'idle') {
    void readCommits().then(() => selectHeadCommitIfNone());
  } else {
    selectHeadCommitIfNone();
  }
}

function selectDiffEntry(entry: WorkingTreeDiffEntry): void {
  selectedDiffKey.value = diffEntryKey(entry);
}

function selectCommit(entry: CommitLogEntry): void {
  selectedCommitId.value = entry.commitId;
}

// ── 分支操作 ──────────────────────────────────────────────

/**
 * 分支下拉的「New branch」：从当前分支的 HEAD 建（GitHub Desktop 的新分支同样从当前提交出发）。
 *
 * 不用 `createBranch(name)`：它把当前分支的未提交改动复制一份给新分支，两边都留着——GitHub Desktop 的两个去处
 * （留在原分支 / 带去新分支）都不是这样。从 HEAD 建出来的分支是干净的，改动留在原分支上，切过去时
 * 「Switch branch」问的正是「Leave my changes」。HEAD 直接问门面取：经工作树入口取会把 History 的那一格换成一条。
 */
async function openNewBranch(): Promise<void> {
  try {
    const { entries } = await rx.workingTree.listCommits({ limit: 1 });
    const head = entries[0];
    if (head === undefined) {
      showToast('error', `${activeBranch.value} has no commits to base a branch on yet.`);
      return;
    }
    await openCreateBranch(head, 'branch');
  } catch (e: unknown) {
    showToast('error', e instanceof Error ? e.message : 'Could not read the current commit.');
  }
}

/**
 * 打开「Create a branch」：先摆出对话框，再问这个提交建不建得了分支。
 * 预检带请求代号：对话框关掉或重开之后，迟到的结果——无论成败——都不落进新状态。
 */
async function openCreateBranch(entry: CommitLogEntry, from: CreateBranchDialogState['from']): Promise<void> {
  const request = ++createBranchCheckRequest;
  const base = { commitId: entry.commitId, summary: entry.message.split('\n')[0] ?? '' };
  createBranchName.value = '';
  createBranchError.value = null;
  createBranchDialog.value = { base, from, availability: 'checking' };
  try {
    const check = await tree.checkBranchFromCommit(base.commitId);
    if (request !== createBranchCheckRequest) return;
    createBranchDialog.value = { base, from, availability: check.ok ? 'ok' : check.reason };
  } catch (e: unknown) {
    if (request !== createBranchCheckRequest) return;
    closeCreateBranchDialog();
    showToast('error', e instanceof Error ? e.message : 'Could not check this commit.');
  }
}

/**
 * 「Create branch」：建好之后切过去（GitHub Desktop 建完总会检出新分支）。工作树有改动时切换被拒，
 * 照常弹「Switch branch」；在那里取消的话分支已经建好、留在原分支上，与 GitHub Desktop 一致。
 *
 * 建分支进行中对话框关不掉（见对话框组件的 `requestClose`），被拒与报错因此总是落回这一个对话框。
 */
async function confirmCreateBranch(name: string): Promise<void> {
  if (worktreeBusy.value) return;
  pendingWrites.value++;
  try {
    const dialog = createBranchDialog.value;
    if (dialog === null || creatingBranch.value) return;
    creatingBranch.value = true;
    createBranchError.value = null;
    try {
      const result = await tree.createBranchFromCommit(name, dialog.base.commitId);
      if (!result.ok) {
        createBranchDialog.value = { ...dialog, availability: result.reason };
        return;
      }
      closeCreateBranchDialog();
      await switchBranch(name);
    } catch (e: unknown) {
      createBranchError.value = e instanceof Error ? e.message : 'Could not create the branch.';
    } finally {
      creatingBranch.value = false;
    }
  } finally {
    pendingWrites.value--;
  }
}

function closeCreateBranchDialog(): void {
  createBranchCheckRequest++;
  createBranchDialog.value = null;
  createBranchName.value = '';
  createBranchError.value = null;
}

/**
 * 切换分支（GitHub Desktop 的点行即切）：先带 `requireClean` 切；工作树有未提交改动时被 `WorkingTreeDirtyError`
 * 拒掉，这时弹「Switch branch」对话框问改动怎么办，确认见 {@link confirmSwitchLeavingChanges}。
 *
 * 不先单独查一次工作树：查完到切之间又有了改动，那次切换照样会被拒，对话框照样弹出来。
 * 无论成败都收起菜单，结果由 toast 或对话框给出。
 */
async function switchBranch(branchId: string): Promise<void> {
  if (worktreeBusy.value) return;
  pendingWrites.value++;
  try {
    branchMenuOpen.value = false;
    try {
      await tree.switchBranch(branchId, { requireClean: true });
      await afterSwitch(branchId);
    } catch (e: unknown) {
      if (e instanceof WorkingTreeDirtyError) {
        switchDialog.value = { targetBranchId: branchId };
        return;
      }
      showToast('error', e instanceof Error ? e.message : 'Switch failed.');
    }
  } finally {
    pendingWrites.value--;
  }
}

/**
 * 「Switch branch」对话框确认「Leave my changes on 当前分支」：不带 `requireClean` 再切一次。
 * 未提交改动按分支保存，留在原分支上，切回来原样还在。
 */
async function confirmSwitchLeavingChanges(): Promise<void> {
  if (worktreeBusy.value) return;
  pendingWrites.value++;
  try {
    const dialog = switchDialog.value;
    if (dialog === null || switching.value) return;
    switching.value = true;
    try {
      await tree.switchBranch(dialog.targetBranchId);
      switchDialog.value = null;
      await afterSwitch(dialog.targetBranchId);
    } catch (e: unknown) {
      switchDialog.value = null;
      showToast('error', e instanceof Error ? e.message : 'Switch failed.');
    } finally {
      switching.value = false;
    }
  } finally {
    pendingWrites.value--;
  }
}

function closeSwitchDialog(): void {
  switchDialog.value = null;
}

function requestRemoveBranch(branchId: string): void {
  confirmRequest.value = { kind: 'delete-branch', branchId };
}

async function removeBranch(branchId: string): Promise<void> {
  if (worktreeBusy.value) return;
  pendingWrites.value++;
  try {
    try {
      await rx.versionManager.removeBranch(branchId);
      branchMenuOpen.value = false;
      // 删的正是 History 里在对比的那条：对比没有对象了，回到历史
      if (historyCompare.value?.branchId === branchId) clearCompare();
      showToast('success', `Branch "${branchId}" deleted.`);
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Delete failed.');
    }
  } finally {
    pendingWrites.value--;
  }
}

async function handleConfirmRequest(): Promise<void> {
  const request = confirmRequest.value;
  confirmRequest.value = null;
  if (!request) return;
  if (request.kind === 'discard') {
    await runDiscard(request.credentials);
  } else {
    await removeBranch(request.branchId);
  }
}

// ── 合并对话框 ────────────────────────────────────────────

/** 按给定策略读一次合并预览（只读，不切换）；`merged` 跟着策略变，所以换策略要重读。 */
function loadMergePreview(sourceBranchId: string, strategy: MergeStrategy): void {
  const request = ++mergePreviewRequest;
  mergePreview.value = { phase: 'loading' };
  void rx.versionManager.previewMerge(sourceBranchId, { strategy }).then(
    value => {
      if (request === mergePreviewRequest) mergePreview.value = { phase: 'success', value };
    },
    (e: unknown) => {
      if (request !== mergePreviewRequest) return;
      mergePreview.value = { phase: 'error', message: e instanceof Error ? e.message : 'Preview failed.' };
    }
  );
}

/**
 * 打开合并对话框（GitHub Desktop 的「Merge into 当前分支」）。从分支下拉底部进来时还没选来源（`null`），
 * 在对话框里挑；从 History 的对比进来时带着那条分支。
 */
function openMergeDialog(sourceBranchId: string | null): void {
  branchMenuOpen.value = false;
  mergeError.value = null;
  mergePreviewRequest++;
  mergePreview.value = { phase: 'loading' };
  mergeDialog.value = { sourceBranchId, strategy: 'squash', deleteSource: false };
  if (sourceBranchId !== null) loadMergePreview(sourceBranchId, 'squash');
}

/** 在合并对话框里换了来源：按当前策略重读预览。 */
function setMergeSource(sourceBranchId: string): void {
  const cur = mergeDialog.value;
  if (!cur || cur.sourceBranchId === sourceBranchId) return;
  mergeDialog.value = { ...cur, sourceBranchId };
  loadMergePreview(sourceBranchId, cur.strategy);
}

function closeMergeDialog(): void {
  mergePreviewRequest++;
  mergeDialog.value = null;
  mergeError.value = null;
}

function setMergeStrategy(strategy: MergeDialogState['strategy']): void {
  const cur = mergeDialog.value;
  if (!cur || cur.strategy === strategy) return;
  mergeDialog.value = { ...cur, strategy };
  if (cur.sourceBranchId !== null) loadMergePreview(cur.sourceBranchId, strategy);
}

function setDeleteSource(value: boolean): void {
  const cur = mergeDialog.value;
  if (cur) mergeDialog.value = { ...cur, deleteSource: value };
}

/**
 * 执行合并，并把「合并 ≠ 入史」这一步讲给用户。
 *
 * 实测语义（write-entry-matrix 行 2）：合并结果**落入目标分支的工作树**成为未提交单元，
 * 与 `git merge --no-commit` 同构——历史里出现合并节点，是在用户接下来那次 commit() 之后。
 * toast 里点破这一点，否则「合并了怎么历史没变」会像 bug。
 */
async function executeMerge(): Promise<void> {
  if (worktreeBusy.value || pendingWrites.value > 0) return;
  pendingWrites.value++;
  try {
    const dialog = mergeDialog.value;
    if (!dialog || dialog.sourceBranchId === null) return;
    mergeError.value = null;
    try {
      const result = await rx.versionManager.mergeBranch(dialog.sourceBranchId, {
        strategy: dialog.strategy,
        deleteSource: dialog.deleteSource
      });
      closeMergeDialog();
      // 合并之后对比结果已经过时（来源还可能被一并删掉了）：回到历史
      clearCompare();
      showToast(
        'success',
        `Merged ${result.merged} change(s) into the working tree of ${activeBranch.value}` +
          ` — commit to record them${result.sourceDeleted ? '; source branch deleted' : ''}.`
      );
      await refreshStatus();
    } catch (e: unknown) {
      mergeError.value = e instanceof Error ? e.message : 'Merge failed.';
    }
  } finally {
    pendingWrites.value--;
  }
}

// ── History 顶部的分支对比 ──────────────────────────────────

/** 拿一条分支和当前分支对比（只读，不切换）：字段读作「当前分支的值 → 那条分支的值」。 */
function compareWith(branchId: string): void {
  const request = ++compareRequest;
  historyCompare.value = { branchId, comparison: { phase: 'loading' } };
  void rx.versionManager.compareBranches(activeBranch.value, branchId).then(
    value => {
      if (request === compareRequest) historyCompare.value = { branchId, comparison: { phase: 'success', value } };
    },
    (e: unknown) => {
      if (request !== compareRequest) return;
      const message = e instanceof Error ? e.message : 'Compare failed.';
      historyCompare.value = { branchId, comparison: { phase: 'error', message } };
    }
  );
}

/** 清除对比，回到历史。 */
function clearCompare(): void {
  compareRequest++;
  historyCompare.value = null;
}

// ── 私有辅助 ──────────────────────────────────────────────

/** 切换落定之后：报一声，重读状态与历史。 */
async function afterSwitch(branchId: string): Promise<void> {
  // 对比是拿「当前分支」比的，换了当前分支，旧结果就不对了
  clearCompare();
  showToast('success', `Switched to branch "${branchId}".`);
  await refreshStatus();
  await readCommits();
}

function selectHeadCommitIfNone(): void {
  if (selectedCommitId.value !== null) return;
  const commits = tree.listCommitsState.value;
  if (commits.phase !== 'success' || commits.value.entries.length === 0) return;
  selectedCommitId.value = commits.value.entries[0].commitId;
}

/** 单条 toast，3s 自动消失；新 toast 顶掉上一条（重置计时）。 */
function showToast(type: 'success' | 'error', message: string): void {
  toast.value = { type, message };
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.value = null;
  }, 3000);
}

/** 按绝对宽度夹回 [MIN, MAX]。 */
function clampAsideWidth(width: number): number {
  return Math.min(ASIDE_WIDTH_MAX, Math.max(ASIDE_WIDTH_MIN, width));
}
</script>

<template>
  <div
    class="page-host gd-workspace flex h-full flex-col overflow-hidden"
    data-testid="working-tree-page"
  >
    <!-- GitHub Desktop 没有页面标题栏：标题只留给读屏，视觉上第一行就是工具栏 -->
    <h1 class="sr-only">{{ t('page.workingTree.title') }}</h1>

    <template v-if="enabledState.phase === 'success' && enabledState.value">
      <!-- ═══════════════════ 工具栏：仓库选择器 · 分支选择器 · 获取 origin · 上次获取 ═══════════════════ -->
      <!-- GitHub Desktop 的工具栏蓝（$gray-900）：两种主题都保持蓝色；仓库段宽度跟着下面左栏走，
           分支段与获取段右侧各有一条可拖的分隔条调宽。 -->
      <div class="gd-toolbar flex shrink-0 items-stretch">
        <div
          class="gd-toolbar-section gd-repository-section relative"
          :style="{ width: asideWidth + 'px' }"
        >
          <button
            class="gd-toolbar-select"
            :aria-expanded="repoMenuOpen"
            @click="toggleRepoMenu"
            aria-haspopup="true"
            data-testid="wt-repo-menu"
            type="button"
          >
            <FolderGit2 :size="18" />
            <span class="min-w-0 flex-1 text-left">
              <small>Current Repository</small>
              <strong>rx-demo</strong>
            </span>
            <ChevronDown :size="14" />
          </button>
          <template v-if="repoMenuOpen">
            <!-- GitHub Desktop 的仓库 foldout：整列、全高、贴工具栏下缘，
                 其余区域盖一层黑透明遮罩（源码 foldoutStyle: width=sidebarWidth, height 100%）。 -->
            <div
              class="fixed inset-0 z-30"
              :style="{ background: 'rgba(0, 0, 0, 0.35)' }"
              @click="closeRepoMenu"
              @keydown.escape="closeRepoMenu"
              aria-label="Close repository menu"
              role="button"
              tabindex="0"
            ></div>
            <div
              class="gd-menu gd-menu-flush absolute top-full left-0 z-40 w-64 overflow-y-auto"
              :style="{
                height: 'calc(100vh - 50px)',
                width: (asideWidth < MIN_DROPDOWN_WIDTH ? MIN_DROPDOWN_WIDTH : asideWidth) + 'px'
              }"
              aria-label="Repository list"
              data-testid="wt-repo-menu-popup"
              role="menu"
            >
              <div class="gd-menu-header">Current Repository</div>
              <button
                class="gd-menu-row"
                @click="closeRepoMenu"
                type="button"
              >
                <FolderGit2 :size="14" />
                <span class="min-w-0 flex-1 truncate text-left">rx-demo</span>
                <Check
                  class="ml-auto shrink-0 text-[var(--gd-accent)]"
                  :size="13"
                />
              </button>
              <div class="gd-menu-divider"></div>
              <RouterLink
                class="gd-menu-row"
                @click="closeRepoMenu"
                data-testid="wt-edit-data"
                to="/todo"
              >
                Edit Todo data
              </RouterLink>
              <RouterLink
                class="gd-menu-row"
                @click="closeRepoMenu"
                to="/home"
              >
                Back to AiaoRX Demo
              </RouterLink>
            </div>
          </template>
        </div>

        <WorktreeMenu
          ref="worktreeMenu"
          :create-worktree="addWorktree"
          :rename-worktree="renameWorktree"
          :delete-worktree="removeWorktree"
          :active-branch="activeBranch"
          :branches="branches.value"
          :busy="worktreeBusy || pendingWrites > 0"
          :mounted="worktrees.mounted.value"
          :rows="worktreeRows"
          @mount="mountWorktree"
          @mount-main="mountMainWorktree"
        />

        <BranchMenu
          class="gd-toolbar-section gd-branch-section"
          v-model:menu-open="branchMenuOpen"
          :active-branch="activeBranch"
          :branches="branches.value"
          :popup-width="branchSectionWidth < MIN_DROPDOWN_WIDTH ? MIN_DROPDOWN_WIDTH : branchSectionWidth"
          :style="{ width: branchSectionWidth + 'px' }"
          @create-request="openNewBranch"
          @menu-request="openBranchContextMenu"
          @merge-request="openMergeDialog(null)"
          @switch-branch="switchBranch"
        />

        <!-- 分支段右侧的可拖分隔条（GitHub Desktop 的工具栏分段拖宽）。 -->
        <div
          class="gd-toolbar-handle"
          @pointerdown="startSectionResize($event, 'branch')"
          aria-hidden="true"
        ></div>

        <!-- 本地工作树没有远端 fetch 能力，这里只重读本地状态；文案对齐 GitHub Desktop
             的 Fetch origin / Last fetched。 -->
        <button
          class="gd-toolbar-refresh gd-toolbar-section"
          :style="{ width: fetchSectionWidth + 'px' }"
          @click="runFetch"
          data-testid="wt-refresh-status"
          :title="t('page.workingTree.fetchTitle')"
          type="button"
        >
          <RefreshCw
            :class="{ 'animate-spin': fetching }"
            :size="18"
          />
          <span class="min-w-0 flex-1 text-left">
            <strong>{{ fetching ? 'Fetching…' : 'Fetch origin' }}</strong>
            <small>{{ fetching ? 'Fetching changes…' : 'Last fetched ' + lastFetchedLabel }}</small>
          </span>
        </button>

        <!-- 获取段右侧的可拖分隔条。 -->
        <div
          class="gd-toolbar-handle"
          @pointerdown="startSectionResize($event, 'fetch')"
          aria-hidden="true"
        ></div>
      </div>

      <!-- ═══════════════════ 主体：左侧标签页 + 右栏详情 ═══════════════════ -->
      <div class="flex min-h-0 flex-1 overflow-hidden">
        <!-- Vue 应用壳的移动端全局样式对 `aside` 元素有 width:0 的覆盖（sidebar overlay 模式），
             页面自己的左栏用 div + 显式 complementary 角色保持三端一致的常驻侧栏行为。 -->
        <div
          class="gd-sidebar flex shrink-0 flex-col"
          :style="{ width: asideWidth + 'px' }"
          role="complementary"
        >
          <!-- GitHub Desktop 的 tab bar：选中项深色字 + 蓝色下划线。Changes / History 面板头
               都没有刷新按钮（对照过 desktop/desktop 源码），重读走顶部工具栏的「刷新本地状态」。 -->
          <div
            class="gd-tabs flex shrink-0 items-center border-b"
            :style="{ borderColor: 'var(--gd-border)' }"
          >
            <div
              class="flex h-full flex-1 items-center"
              role="tablist"
            >
              <button
                class="gd-tab"
                :aria-selected="activeTab === 'changes'"
                :class="{ 'gd-tab-active': activeTab === 'changes' }"
                @click="selectTab('changes')"
                data-testid="wt-tab-changes"
                role="tab"
                type="button"
              >
                Changes
                <span
                  class="gd-pill"
                  v-if="changesCount !== null"
                  >{{ changesCount }}</span
                >
              </button>
              <button
                class="gd-tab"
                :aria-selected="activeTab === 'history'"
                :class="{ 'gd-tab-active': activeTab === 'history' }"
                @click="selectTab('history')"
                data-testid="wt-tab-history"
                role="tab"
                type="button"
              >
                History
              </button>
            </div>
          </div>

          <template v-if="activeTab === 'changes'">
            <div
              class="gd-warn-strip shrink-0"
              v-if="showRestoreBanner"
              data-testid="wt-restore-session"
              role="status"
            >
              <template v-if="restoreSession !== null">
                Restore session in progress from commit
                <code>{{ restoreSession.targetCommitId }}</code>
                — commit to complete the restore, discard to cancel it.
              </template>
              <template v-if="displayStatusState.phase === 'success' && displayStatusState.value.conflicted">
                The restore session has diverged from the working tree (capture mismatch) — discard to cancel, then
                restore again.
              </template>
            </div>
            <ChangesList
              :diff-state="displayDiffState"
              :selected-key="selectedDiffKey"
              @menu-request="openChangesContextMenu"
              @select-entry="selectDiffEntry"
            />
            <CommitBox
              v-model:description="commitDescription"
              v-model:summary="commitSummary"
              :active-branch="activeBranch"
              :commit-state="tree.commitState.value"
              :notice="notice"
              @commit="runCommit"
            />
          </template>
          <template v-else>
            <!-- GitHub Desktop 的 History 顶部：选一条分支对比；对比时收起提交列表，清除即回到历史 -->
            <HistoryCompare
              :active-branch="activeBranch"
              :branches="otherBranchIds"
              :compare="historyCompare"
              @clear-requested="clearCompare"
              @merge-request="openMergeDialog"
              @select-branch="compareWith"
            />
            <HistoryList
              v-if="historyCompare === null"
              :commits-state="tree.listCommitsState.value"
              :selected-commit-id="selectedCommitId"
              @menu-request="openCommitContextMenu"
              @select-entry="selectCommit"
            />
          </template>
        </div>

        <!-- 左栏 / 右栏分隔条：按住拖动调宽，方向键也能调（Home/End 到边界） -->
        <button
          class="gd-resizer"
          :aria-valuemax="560"
          :aria-valuemin="240"
          :aria-valuenow="asideWidth"
          @keydown="handleAsideResizeKey"
          @pointerdown="startAsideResize"
          aria-label="Resize sidebar"
          aria-orientation="vertical"
          data-testid="wt-aside-resize"
          role="separator"
          type="button"
        ></button>

        <main class="flex min-w-0 flex-1 flex-col overflow-hidden">
          <!-- 数据在别的页面（如 /todo）产生：本页只做「看」与「提交」，
               和 GitHub Desktop 打开一个别人编辑过的仓库是同一件事 -->
          <DiffViewer
            v-if="activeTab === 'changes'"
            :entry="selectedDiffEntry"
          />
          <CommitDetail
            v-else
            :changes-state="tree.commitChangesState.value"
            :commit="selectedCommit"
          />
        </main>
      </div>
    </template>
    <div
      class="flex flex-1 flex-col items-center justify-center gap-3 overflow-y-auto p-8"
      v-else
      :style="{ background: 'var(--gd-bg)' }"
    >
      <!-- ═══════════════════ 初始化石板（GitHub Desktop 的空白石板形态） ═══════════════════ -->
      <GitBranch
        :size="40"
        :style="{ color: 'var(--gd-muted)' }"
      />
      <h2 class="text-xl font-semibold">Initialize repository</h2>
      <p
        class="max-w-md text-center text-sm"
        :style="{ color: 'var(--gd-muted)' }"
      >
        <code>enable()</code>
        is a one-time database-level switch (v1 has no
        <code>disable()</code>
        ): once enabled, the whole database runs under working-tree semantics and every write is captured as an
        uncommitted change — the equivalent of
        <code>git init</code>
        . Empty databases initialize automatically at app startup; a database that already contains data still needs
        this explicit click.
      </p>
      <button
        class="gd-btn-primary"
        @click="runEnable"
        data-testid="wt-enable"
        type="button"
      >
        Initialize repository (enable)
      </button>
    </div>

    <!-- ═══════════════════ 状态读数（sr-only） ═══════════════════ -->
    <!-- GitHub Desktop 没有底部 footer；这些原始读数（相位 / 分支 / 未提交数 / 干净与否 /
         首次可见耗时）是 demo 的仪器不是 UI——e2e 与读屏仍靠它锚定，眼睛看不到。 -->
    <div class="gd-strip sr-only">
      <div
        class="flex min-w-0 flex-wrap items-center gap-1.5"
        aria-live="polite"
        data-testid="wt-status"
        role="status"
      >
        <span data-testid="wt-status-phase">{{ statusState.phase }}</span>
        <span
          class="min-w-0 truncate"
          v-if="statusState.phase === 'success' || statusState.phase === 'empty'"
        >
          {{ t('page.workingTree.statusBranchLabel') }}
          <span
            class="font-medium"
            data-testid="wt-status-branch"
            >{{ statusState.value.branchId }}</span
          >
          {{ t('page.workingTree.statusUncommittedLabel') }}
          <span data-testid="wt-status-entry-count">{{ statusState.value.entryCount }}</span>
          {{ t('page.workingTree.statusEntryCountSuffix') }}
          <span data-testid="wt-status-clean">{{
            statusState.value.clean ? t('page.workingTree.statusClean') : t('page.workingTree.statusDirty')
          }}</span>
          {{ t('page.workingTree.statusRemoteSyncLabel') }}
          <span data-testid="wt-status-remote-sync">{{ statusState.value.byOrigin.remote_sync }}</span>
          {{ t('page.workingTree.statusCountSuffix') }}
        </span>
        <span
          class="rounded-full border border-amber-400 px-1.5 text-amber-700"
          v-if="(statusState.phase === 'success' || statusState.phase === 'empty') && statusState.value.restoring"
          data-testid="wt-status-restore"
        >
          {{ t('page.workingTree.statusRestoring') }}
        </span>
        <span
          class="rounded-full border border-red-400 px-1.5 text-red-700"
          v-if="(statusState.phase === 'success' || statusState.phase === 'empty') && statusState.value.conflicted"
          data-testid="wt-status-restore"
        >
          {{ t('page.workingTree.statusConflicted') }}
        </span>
        <span v-if="statusState.phase === 'error'">{{ t('page.workingTree.statusNotInitialized') }}</span>
      </div>
      <div class="flex shrink-0 items-center gap-3">
        <span
          class="rounded-full border px-1.5"
          :class="{
            'border-green-500': enabledState.phase === 'success' && enabledState.value,
            'text-green-700': enabledState.phase === 'success' && enabledState.value
          }"
          data-testid="wt-enabled"
          role="status"
        >
          <template v-if="enabledState.phase === 'success'">
            {{ enabledState.value ? t('page.workingTree.enabled') : t('page.workingTree.notEnabled') }}
          </template>
          <template v-else>{{ enabledState.phase }}</template>
        </span>
        <span data-testid="wt-first-visible">
          {{ t('page.workingTree.firstVisibleLabel') }}
          <span data-testid="wt-first-visible-ms">{{ firstVisibleMs }}</span>
          ms
        </span>
        <button
          class="gd-btn-ghost"
          v-if="!(enabledState.phase === 'success' && enabledState.value)"
          @click="refreshStatus"
          data-testid="wt-refresh-status"
          type="button"
        >
          {{ t('page.workingTree.refreshStatus') }}
        </button>
      </div>
    </div>

    <!-- ═══════════════════ 右键菜单 ═══════════════════ -->
    <ContextMenu
      :menu="contextMenu"
      @close-requested="contextMenu = null"
      @item-selected="handleContextMenuSelect"
    />

    <!-- ═══════════════════ 合并对话框 ═══════════════════ -->
    <MergeDialog
      :active-branch="activeBranch"
      :branches="otherBranchIds"
      :dialog="mergeDialog"
      :error="mergeError"
      :busy="pendingWrites > 0"
      :preview="mergePreview"
      @close-requested="closeMergeDialog"
      @confirm="executeMerge"
      @delete-source-change="setDeleteSource"
      @source-change="setMergeSource"
      @strategy-change="setMergeStrategy"
    />

    <!-- ═══════════════════ 新建分支（GitHub Desktop 的 Create a branch） ═══════════════════ -->
    <CreateBranchDialog
      v-model:name="createBranchName"
      :active-branch="activeBranch"
      :creating="creatingBranch"
      :dialog="createBranchDialog"
      :error="createBranchError"
      @close-requested="closeCreateBranchDialog"
      @confirm-requested="confirmCreateBranch"
    />

    <!-- ═══════════════════ 带着未提交改动切分支（GitHub Desktop 的 Switch branch） ═══════════════════ -->
    <SwitchBranchDialog
      :active-branch="activeBranch"
      :dialog="switchDialog"
      :switching="switching"
      @close-requested="closeSwitchDialog"
      @confirm-requested="confirmSwitchLeavingChanges"
    />

    <!-- ═══════════════════ 应用内确认框（替代原生 confirm，移动端样式一致） ═══════════════════ -->
    <DialogShell
      v-if="confirmRequest !== null"
      described-by="wt-confirm-message"
      labelled-by="wt-confirm-title"
      role="alertdialog"
      test-id="wt-confirm-dialog"
      @close-requested="confirmRequest = null"
    >
      <h2
        class="mb-3 text-sm font-semibold"
        id="wt-confirm-title"
      >
        {{ confirmRequest.kind === 'discard' ? 'Discard changes' : 'Delete branch' }}
      </h2>
      <p
        class="mb-4 text-sm"
        id="wt-confirm-message"
        :style="{ color: 'var(--gd-muted)' }"
      >
        {{
          confirmRequest.kind === 'discard' ?
            confirmRequest.message
          : t('page.workingTree.confirmDeleteBranch', { branchId: confirmRequest.branchId })
        }}
      </p>
      <div class="flex justify-end gap-2">
        <button
          class="gd-btn-secondary"
          @click="confirmRequest = null"
          data-testid="wt-confirm-cancel"
          type="button"
        >
          Cancel
        </button>
        <button
          class="gd-btn-primary"
          :style="{ background: 'var(--gd-del-fg)', borderColor: 'var(--gd-del-fg)' }"
          @click="handleConfirmRequest"
          data-testid="wt-confirm-ok"
          type="button"
        >
          {{ confirmRequest.kind === 'discard' ? 'Discard' : 'Delete' }}
        </button>
      </div>
    </DialogShell>

    <!-- ═══════════════════ Toast ═══════════════════ -->
    <div
      class="toast toast-top toast-end z-50"
      v-if="toast !== null"
    >
      <div
        class="alert text-sm"
        :class="{ 'alert-error': toast.type === 'error', 'alert-success': toast.type === 'success' }"
        data-testid="wt-toast"
        :role="toast.type === 'error' ? 'alert' : 'status'"
      >
        {{ toast.message }}
      </div>
    </div>
  </div>
</template>
