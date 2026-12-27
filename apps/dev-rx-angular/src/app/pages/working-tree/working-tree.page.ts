import { AiaoRx, AiaoRxBranch, type MergeStrategy } from '@aiao/rx';
import { useFindAll } from '@aiao/rx-angular';
import type { MergePreview } from '@aiao/rx-plugin-history';
import type {
  CommitConflict,
  CommitLogEntry,
  CommitResult,
  CommitValidationReason,
  WorkingTreeCredentials,
  WorkingTreeDiffEntry,
  WorkingTreeRestoreFailureReason,
  WorkingTreeRestoreSessionInfo,
  WorkingTreeStatus,
  Worktree
} from '@aiao/rx-plugin-working-tree';
import { CommitValidationError, WorkingTreeDirtyError } from '@aiao/rx-plugin-working-tree';
import {
  useWorkingTree,
  useWorktrees,
  type WorkingTreeResource,
  type WorktreesResource
} from '@aiao/rx-plugin-working-tree-angular';
import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  OnInit,
  signal
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideCheck as Check,
  LucideChevronDown as ChevronDown,
  LucideFolderGit2 as FolderGit2,
  LucideGitBranch as GitBranch,
  LucideDynamicIcon,
  LucideRefreshCw as RefreshCw
} from '@lucide/angular';
import { I18nPipe } from '../../pipes/i18n.pipe';
import { ResettableTimer } from '../opfs/utils/resettable-timer';
import { WorkingTreeBranchMenuComponent } from './components/branch-menu.component';
import {
  WorkingTreeChangesListComponent,
  type WorkingTreeContextMenuRequest
} from './components/changes-list.component';
import { WorkingTreeCommitBoxComponent } from './components/commit-box.component';
import { WorkingTreeCommitDetailComponent } from './components/commit-detail.component';
import {
  WorkingTreeContextMenuComponent,
  type WorkingTreeContextMenuItem,
  type WorkingTreeContextMenuState
} from './components/context-menu.component';
import {
  WorkingTreeCreateBranchDialogComponent,
  type CreateBranchDialogState
} from './components/create-branch-dialog.component';
import { WorkingTreeDialogShellComponent } from './components/dialog-shell.component';
import { WorkingTreeDiffViewerComponent } from './components/diff-viewer.component';
import { WorkingTreeHistoryCompareComponent, type HistoryCompareState } from './components/history-compare.component';
import { WorkingTreeHistoryListComponent } from './components/history-list.component';
import { MergeDialogState, WorkingTreeMergeDialogComponent } from './components/merge-dialog.component';
import {
  WorkingTreeSwitchBranchDialogComponent,
  type SwitchBranchDialogState
} from './components/switch-branch-dialog.component';
import { WorkingTreeWorktreeDialogsComponent } from './components/worktree-dialogs.component';
import { WorkingTreeWorktreeMenuComponent } from './components/worktree-menu.component';
import type { BranchDiffLoad } from './working-tree.branch-diff';
import { diffEntryKey } from './working-tree.diff-format';
import { startDragResize } from './working-tree.drag';
import { moveFocusOffRemovedRows } from './working-tree.focus-trap';
import { gdEntryPath } from './working-tree.gd';
import { keepLastGood } from './working-tree.keep-last-good';
import { currentBranchOf, WorktreeCreation } from './working-tree.worktrees';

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
 * 工作树与提交历史页面 —— GitHub Desktop 形态的参考实现。
 *
 * @remarks
 * 布局模仿 GitHub Desktop 的 Current Repository 视图：顶部一条工具栏（仓库选择器、
 * 分支下拉、本地刷新与上次刷新时间），左侧「更改 / 历史记录」
 * 标签页（文件列表 + 底部提交框），右栏选中项的详情（字段级 hunk diff 或提交详情），
 * 最底部一条窄状态条放 demo 的原始状态读数（分支 / 未提交数 / 干净与否——这些是
 * 仪器不是 UI）。视觉细节（选中行 3px 蓝左边条、hunk 盒子、头像散列取色、蓝底
 * 白字主按钮）见 `styles.scss` 里的 `.gd-*` 共享样式。面板没有变更流（见
 * `useWorkingTree` 的 TSDoc），每次命令后仍要手动重读；本页发起的写之后都由
 * `refreshStatus()` 兜这一下。
 */
@Component({
  selector: 'app-working-tree-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './working-tree.page.html',
  // page-host（absolute inset-0 + overflow-hidden）是各页占满路由可用区的标准做法：
  // 旧写法 height:100% 依赖 #layout-content 的 flex 链，而它是 grow 子项且 min-height:auto，
  // 页面内容一高就把它撑高，内部滚动随之失效（列表把提交框挤出去）。absolute 脱离文档流，
  // 不再参与撑高，页内 flex 布局才拿得到确定高度。
  host: { class: 'page-host' },
  imports: [
    CommonModule,
    I18nPipe,
    LucideDynamicIcon,
    RouterLink,
    WorkingTreeBranchMenuComponent,
    WorkingTreeChangesListComponent,
    WorkingTreeCommitBoxComponent,
    WorkingTreeCommitDetailComponent,
    WorkingTreeContextMenuComponent,
    WorkingTreeCreateBranchDialogComponent,
    WorkingTreeDialogShellComponent,
    WorkingTreeDiffViewerComponent,
    WorkingTreeHistoryCompareComponent,
    WorkingTreeHistoryListComponent,
    WorkingTreeMergeDialogComponent,
    WorkingTreeSwitchBranchDialogComponent,
    WorkingTreeWorktreeDialogsComponent,
    WorkingTreeWorktreeMenuComponent
  ]
})
export default class WorkingTreePage implements OnInit {
  readonly #rx = inject(AiaoRx);
  /** 只读请求的代号：对话框关掉或换了参数之后，迟到的结果不落进新状态。 */
  #mergePreviewRequest = 0;
  #compareRequest = 0;
  #createBranchCheckRequest = 0;
  private readonly pendingWrites = signal(0);
  private readonly worktreeCreation = new WorktreeCreation();
  private readonly createdAt = performance.now();
  private readonly destroyRef = inject(DestroyRef);
  private readonly toastTimer = new ResettableTimer();
  /** 上次刷新的相对时间心跳；destroy 时清掉。 */
  private readonly fetchedTicker: ReturnType<typeof setInterval>;

  readonly tree: WorkingTreeResource = useWorkingTree();
  /** 检出位：挂着哪一套（`mounted`）决定当前分支，下拉与对话框经它开、挂、删（US-314 C2） */
  readonly worktrees: WorktreesResource = useWorktrees();

  readonly branches = useFindAll(AiaoRxBranch, {
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'createdAt', sort: 'asc' }]
  });

  // ── 页面状态 ──────────────────────────────────────────────
  readonly $activeTab = signal<'changes' | 'history'>('changes');
  readonly $selectedDiffKey = signal<string | null>(null);
  readonly $selectedCommitId = signal<string | null>(null);
  /** 提交草稿拆成摘要与描述两个框（GitHub Desktop 的 Summary / Description）。 */
  readonly $commitSummary = signal('');
  readonly $commitDescription = signal('');
  /** 分支下拉的开合，交给 branch-menu 组件用 model() 双向持有 */
  readonly $branchMenuOpen = signal(false);
  /** 工作树下拉及三个检出位对话框（US-314 C2.2）。 */
  readonly $worktreeMenuOpen = signal(false);
  readonly $worktreeCreateOpen = signal(false);
  readonly $worktreeCreateName = signal('');
  readonly $worktreeCreateBranch = signal('');
  readonly $worktreeRenameTarget = signal<Worktree | null>(null);
  readonly $worktreeRenameName = signal('');
  readonly $worktreeDeleteTarget = signal<Worktree | null>(null);
  readonly $worktreeDeleteDirty = signal(false);
  readonly $worktreeCommandBusy = signal(false);
  readonly $worktreeBusy = computed(() => this.$worktreeCommandBusy() || this.pendingWrites() > 0);
  readonly $worktreeCommandError = signal<string | null>(null);
  /** 「Create a branch」对话框（History 右键与分支下拉的 New branch 共用）：状态、名字、报错与进行中 */
  readonly $createBranchDialog = signal<CreateBranchDialogState | null>(null);
  readonly $createBranchName = signal('');
  readonly $createBranchError = signal<string | null>(null);
  readonly $creatingBranch = signal(false);
  readonly $mergeDialog = signal<MergeDialogState | null>(null);
  readonly $mergePreview = signal<BranchDiffLoad<MergePreview>>({ phase: 'loading' });
  /** History 顶部的分支对比（GitHub Desktop 的「Select branch to compare…」）；没在对比时是 `null` */
  readonly $historyCompare = signal<HistoryCompareState | null>(null);
  /** 带着未提交改动切分支时的「Switch branch」对话框与它的切换进行中 */
  readonly $switchDialog = signal<SwitchBranchDialogState | null>(null);
  readonly $switching = signal(false);
  /** 应用内确认框请求（替代原生 confirm）。 */
  readonly $confirm = signal<
    | { kind: 'discard'; message: string; credentials: WorkingTreeCredentials }
    | { kind: 'delete-branch'; branchId: string }
    | null
  >(null);
  readonly $mergeError = signal<string | null>(null);
  readonly $toast = signal<{ type: 'success' | 'error'; message: string } | null>(null);
  readonly $notice = signal<string | null>(null);
  readonly $restoreSession = signal<WorkingTreeRestoreSessionInfo | null>(null);
  readonly $firstVisibleMs = signal<number | null>(null);
  /** 仓库选择器的开合（工具栏最左的 rx-demo 下拉）。 */
  readonly $repoMenuOpen = signal(false);
  /** 最近一次本地读取的时刻。 */
  readonly $lastFetchedAt = signal<number | null>(null);
  /** 工具栏 Fetch 的进行中标志（GitHub Desktop 同款：转 spinner + Fetching…）。 */
  readonly $fetching = signal(false);
  /** 下拉面板保底宽度（模板里用三元夹到按钮宽与保底宽）。 */
  readonly MIN_DROPDOWN_WIDTH = MIN_DROPDOWN_WIDTH;
  /** 供「上次获取：N 秒前」用的心跳：15s 一跳，文本不必秒级精确。 */
  readonly $now = signal(Date.now());
  /** 左栏宽度；拖动分隔条调（键盘：分隔条上方向键）。工具栏的仓库段跟着它走。 */
  readonly $asideWidth = signal(320);
  /** 工具栏分支段的宽度（GitHub Desktop 的固定 230px 起）。 */
  readonly $branchSectionWidth = signal(230);
  /** 工具栏获取段的宽度。 */
  readonly $fetchSectionWidth = signal(200);
  /** 右键菜单的开合状态；null = 关着。 */
  readonly $contextMenu = signal<WorkingTreeContextMenuState | null>(null);
  /** 右键菜单对应的目标：分发动作时不再靠菜单文案反查。 */
  readonly $contextMenuTarget = signal<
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
    | { readonly kind: 'worktree'; readonly worktreeId: string }
    | null
  >(null);

  // ── 派生状态 ──────────────────────────────────────────────
  /** 当前分支：挂着那套表持有的那一条（挂在可写检出位上时它的 `activated` 是假，见 `working-tree.worktrees.ts`） */
  readonly $activeBranch = computed(() => currentBranchOf(this.branches.value(), this.worktrees.mounted()));
  readonly $mainBranch = computed(() => this.branches.value().find(branch => branch.activated)?.id ?? 'main');
  readonly $worktreeRecords = computed(() => {
    const state = this.worktrees.listState();
    return state.phase === 'success' || state.phase === 'empty' ? state.value : [];
  });
  /** 当前分支以外的分支：合并对话框的来源列表与 History 的对比下拉共用；被别的检出位持有的照样能合进来、拿来对比 */
  readonly $otherBranchIds = computed(() => {
    const active = this.$activeBranch();
    return this.branches
      .value()
      .filter(branch => branch.id !== active)
      .map(branch => branch.id);
  });

  /**
   * 渲染用 diff / status：`loading` 相位不携带旧值，直接绑 `diffState` / `statusState`
   * 每次重读（本页每个写命令后的 `refreshStatus()`、工具栏 Fetch）都会把列表闪成空白。
   * 保底让 loading 期间继续显示上一份已知值，新结果落地后一次性替换。
   */
  readonly $displayDiffState = keepLastGood(this.tree.diffState);
  readonly $displayStatusState = keepLastGood(this.tree.statusState);

  /** 「更改」标签上的条数徽章；status 里那份 entryCount 与 diff 条目数同源。 */
  readonly $changesCount = computed(() => {
    const status = this.$displayStatusState();
    if (status.phase !== 'success' && status.phase !== 'empty') return null;
    return status.value.entryCount > 0 ? status.value.entryCount : null;
  });

  /** 工具栏刷新时间随 15s 心跳重算（GitHub Desktop 的 Last fetched 口径）。 */
  readonly $lastFetchedLabel = computed(() => {
    const at = this.$lastFetchedAt();
    if (at === null) return '—';
    const seconds = Math.max(0, Math.floor((this.$now() - at) / 1000));
    if (seconds < 5) return 'just now';
    if (seconds < 60) return `${seconds} seconds ago`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
    const hours = Math.floor(minutes / 60);
    return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  });

  /** 恢复会话警示条的可见性：status 说 restoring / conflicted 才亮。 */
  readonly $showRestoreBanner = computed(() => {
    const status = this.$displayStatusState();
    if (status.phase !== 'success' && status.phase !== 'empty') return false;
    return status.value.restoring || status.value.conflicted;
  });

  readonly $selectedDiffEntry = computed(() => {
    const diff = this.$displayDiffState();
    if (diff.phase !== 'success') return null;
    const key = this.$selectedDiffKey();
    return diff.value.entries.find(entry => diffEntryKey(entry) === key) ?? null;
  });

  readonly $selectedCommit = computed(() => {
    const commits = this.tree.listCommitsState();
    if (commits.phase !== 'success') return null;
    const id = this.$selectedCommitId();
    return commits.value.entries.find(entry => entry.commitId === id) ?? null;
  });

  // ── 图标 ──────────────────────────────────────────────────
  readonly RefreshCw = RefreshCw;
  readonly Check = Check;
  readonly ChevronDown = ChevronDown;
  readonly FolderGit2 = FolderGit2;
  readonly GitBranch = GitBranch;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.toastTimer.clear();
      clearInterval(this.fetchedTicker);
    });
    this.fetchedTicker = setInterval(() => this.$now.set(Date.now()), 15000);
    effect(() => {
      const phase = this.tree.statusState().phase;
      if (this.$firstVisibleMs() !== null) return;
      if (phase === 'idle' || phase === 'loading') return;
      this.$firstVisibleMs.set(Math.round(performance.now() - this.createdAt));
    });
    // 列表一刷新就自动选中第一条，右栏不至于空着——GitHub Desktop 打开仓库时
    // 也是默认展示第一个文件的 diff。用户手动选中的键还在列表里就不动它。
    // 读 display 状态：loading 期间列表与详情都停在旧内容，选中键不该跟着清空。
    effect(() => {
      const diff = this.$displayDiffState();
      const entries = diff.phase === 'success' ? diff.value.entries : [];
      const keys = entries.map(diffEntryKey);
      const current = this.$selectedDiffKey();
      if (current !== null && keys.includes(current)) return;
      this.$selectedDiffKey.set(keys[0] ?? null);
    });
    // 历史里选中一条提交，就把它动过的变更单元读出来给右侧详情（两栏里的左栏）。
    // 只在选中变化时发 IO：commitChangesState 自己的相位变化不在依赖里。
    effect(() => {
      const id = this.$selectedCommitId();
      if (id !== null) void this.tree.commitChanges(id).catch(() => undefined);
    });
  }

  // 面板初始化后主动读一次状态：入口自己不发 IO（见它的 TSDoc），而一个开着却说不出
  // 「现在脏不脏」的面板，正是 SC-005 要防的那种「核心很快、UI 没反应」。
  ngOnInit(): void {
    // 挂载时读取本地状态，刷新时间从这一刻起算。
    this.$lastFetchedAt.set(Date.now());
    void this.tree
      .isEnabled()
      .then(enabled => {
        if (enabled) void this.tree.diff().catch(() => undefined);
      })
      .catch(() => undefined);
    void this.tree.status().catch(() => undefined);
    void this.worktrees.list().catch(() => undefined);
  }

  // ── 工具栏 ────────────────────────────────────────────────

  toggleRepoMenu() {
    this.$repoMenuOpen.update(open => !open);
  }

  closeRepoMenu() {
    this.$repoMenuOpen.set(false);
  }

  /** 打开新检出位对话框；不指定现有分支时，以工作树名从当前分支创建新分支。 */
  openNewWorktree(branchId = ''): void {
    this.$worktreeMenuOpen.set(false);
    this.$worktreeCommandError.set(null);
    this.$worktreeCreateName.set('');
    this.$worktreeCreateBranch.set(branchId);
    this.$worktreeCreateOpen.set(true);
  }

  closeWorktreeDialogs(force = false): void {
    if (this.$worktreeCommandBusy() && !force) return;
    this.$worktreeCreateOpen.set(false);
    this.$worktreeRenameTarget.set(null);
    this.$worktreeDeleteTarget.set(null);
    this.$worktreeCommandError.set(null);
  }

  async selectWorktree(worktree: Worktree): Promise<void> {
    if (this.pendingWrites() > 0 || this.$worktreeCommandBusy()) return;
    this.$worktreeMenuOpen.set(false);
    this.$worktreeCommandError.set(null);
    this.$worktreeCommandBusy.set(true);
    try {
      await this.worktrees.mount(worktree.id);
      this.clearWorktreeSelection();
      await this.refreshStatus();
      await this.readCommits();
    } catch (error) {
      this.showToast('error', error instanceof Error ? error.message : 'Unable to switch worktree.');
    } finally {
      this.$worktreeCommandBusy.set(false);
    }
  }

  async selectMainWorktree(): Promise<void> {
    if (this.pendingWrites() > 0 || this.$worktreeCommandBusy()) return;
    this.$worktreeMenuOpen.set(false);
    this.$worktreeCommandBusy.set(true);
    this.$worktreeCommandError.set(null);
    try {
      await this.worktrees.mountMain();
      this.clearWorktreeSelection();
      await this.refreshStatus();
      await this.readCommits();
    } catch (error) {
      this.showToast('error', error instanceof Error ? error.message : 'Unable to switch worktree.');
    } finally {
      this.$worktreeCommandBusy.set(false);
    }
  }

  async createWorktree(request: { name: string; branchId: string }): Promise<void> {
    if (this.pendingWrites() > 0 || this.$worktreeCommandBusy()) return;
    this.$worktreeCommandBusy.set(true);
    this.$worktreeCommandError.set(null);
    try {
      await this.worktreeCreation.run(request, {
        createBranch: branchId => this.#rx.versionManager.createBranch(branchId),
        add: (branchId, options) => this.worktrees.add(branchId, options),
        mount: id => this.worktrees.mount(id)
      });
      this.clearWorktreeSelection();
      await this.refreshStatus();
      await this.readCommits();
      this.closeWorktreeDialogs(true);
      this.showToast('success', `Created worktree “${request.name}”.`);
    } catch (error) {
      this.$worktreeCommandError.set(error instanceof Error ? error.message : 'Unable to create worktree.');
    } finally {
      this.$worktreeCommandBusy.set(false);
    }
  }

  requestRenameWorktree(worktree: Worktree): void {
    this.$worktreeMenuOpen.set(false);
    this.$worktreeCommandError.set(null);
    this.$worktreeRenameTarget.set(worktree);
    this.$worktreeRenameName.set(worktree.name?.trim() || worktree.branchId);
  }

  async renameWorktree(name: string): Promise<void> {
    const target = this.$worktreeRenameTarget();
    if (target === null || this.$worktreeCommandBusy()) return;
    this.$worktreeCommandBusy.set(true);
    this.$worktreeCommandError.set(null);
    try {
      await this.worktrees.rename(target.id, name);
      this.closeWorktreeDialogs(true);
      this.showToast('success', `Renamed worktree to “${name}”.`);
    } catch (error) {
      this.$worktreeCommandError.set(error instanceof Error ? error.message : 'Unable to rename worktree.');
    } finally {
      this.$worktreeCommandBusy.set(false);
    }
  }

  requestDeleteWorktree(worktree: Worktree): void {
    this.$worktreeMenuOpen.set(false);
    const mounted = this.worktrees.mounted();
    const current = !mounted.isMain && mounted.suffix === worktree.tableSetSuffix;
    const status = this.$displayStatusState();
    const dirty = current && (status.phase === 'success' || status.phase === 'empty') && !status.value.clean;
    this.$worktreeDeleteDirty.set(dirty);
    this.$worktreeDeleteTarget.set(worktree);
  }

  async confirmDeleteWorktree(): Promise<void> {
    const target = this.$worktreeDeleteTarget();
    if (target !== null) await this.deleteWorktree(target);
  }

  async deleteWorktree(worktree: Worktree): Promise<void> {
    if (this.pendingWrites() > 0 || this.$worktreeCommandBusy()) return;
    this.$worktreeCommandBusy.set(true);
    this.$worktreeCommandError.set(null);
    try {
      await this.worktrees.remove(worktree.id);
      this.clearWorktreeSelection();
      await this.refreshStatus();
      await this.readCommits();
      this.closeWorktreeDialogs(true);
      this.showToast('success', `Deleted worktree “${worktree.name?.trim() || worktree.branchId}”.`);
    } catch (error) {
      this.$worktreeCommandError.set(error instanceof Error ? error.message : 'Unable to delete worktree.');
    } finally {
      this.$worktreeCommandBusy.set(false);
    }
  }

  openWorktreeContextMenu(request: { target: Worktree; event: MouseEvent }): void {
    request.event.preventDefault();
    const target = request.target;
    this.$contextMenuTarget.set({ kind: 'worktree', worktreeId: target.id });
    this.$contextMenu.set({
      x: request.event.clientX,
      y: request.event.clientY,
      items: [
        { id: 'worktree-rename', label: 'Rename…', testId: 'wt-worktree-rename' },
        { id: 'worktree-copy-name', label: 'Copy Name', testId: 'wt-worktree-copy-name' },
        { id: 'sep-worktree', label: '', separator: true },
        { id: 'worktree-delete', label: 'Delete…', danger: true, testId: 'wt-worktree-delete' }
      ]
    });
  }

  /** 重读本地状态与历史，并更新刷新时间；进行中忽略重复点击（GitHub Desktop 的 Fetching 态）。 */
  async runFetch(): Promise<void> {
    if (this.$fetching()) return;
    this.$fetching.set(true);
    try {
      await this.refreshStatus();
      await this.readCommits();
      this.$lastFetchedAt.set(Date.now());
    } finally {
      this.$fetching.set(false);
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
  openChangesContextMenu(request: WorkingTreeContextMenuRequest<WorkingTreeDiffEntry>) {
    request.event.preventDefault();
    const entry = request.target;
    this.$contextMenuTarget.set({
      kind: 'diff',
      key: diffEntryKey(entry),
      namespace: entry.namespace,
      entity: entry.entity,
      entityId: entry.entityId
    });
    this.$contextMenu.set({
      x: request.event.clientX,
      y: request.event.clientY,
      items: [
        { id: 'discard', label: 'Discard All Changes', danger: true, testId: 'wt-discard' },
        { id: 'sep-1', label: '', separator: true },
        { id: 'copy-path', label: 'Copy Path' }
      ]
    });
  }

  /**
   * 分支行上的右键（GitHub Desktop 的分支右键菜单，`branch-list-item-context-menu.tsx`）：复制分支名，分隔线后是删除。
   * 点行本身就是切换；合并在分支下拉底部，对比在 History 顶部。被持有的分支（当前分支、主检出位或别的检出位检出着的）删不掉，
   * 没有删除项。
   */
  openBranchContextMenu(request: { target: AiaoRxBranch; event: MouseEvent }) {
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
    this.$contextMenuTarget.set({ kind: 'branch', branchId: branch.id });
    this.$contextMenu.set({ x: request.event.clientX, y: request.event.clientY, items });
  }

  /**
   * 历史行上的右键，照 GitHub Desktop 的分组：恢复在前，分隔线后是从这个提交建分支，再一条分隔线后是复制提交 id。
   * 基线节点没有可恢复的内容，没有第一组；从它建分支照样可以（GitHub Desktop 这一项始终可点）。
   */
  openCommitContextMenu(request: WorkingTreeContextMenuRequest<CommitLogEntry>) {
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
    this.$contextMenuTarget.set({ kind: 'commit', entry: request.target, credentials: this.freshCredentials() });
    this.$contextMenu.set({ x: request.event.clientX, y: request.event.clientY, items });
  }

  /** 菜单项被点：按 id 分发动作，然后收起菜单。 */
  handleContextMenuSelect(item: WorkingTreeContextMenuItem) {
    const target = this.$contextMenuTarget();
    this.$contextMenu.set(null);
    this.$contextMenuTarget.set(null);
    if (target === null) return;
    if (item.id === 'discard') {
      void this.requestDiscard();
      return;
    }
    if (item.id === 'copy-path') {
      void this.copyText(
        target.kind === 'diff' ?
          gdEntryPath({ namespace: target.namespace, entity: target.entity, entityId: target.entityId })
        : ''
      );
      return;
    }
    if (item.id === 'copy-commit') {
      void this.copyText(target.kind === 'commit' ? target.entry.commitId : '');
      return;
    }
    if (target.kind === 'worktree') {
      const worktree = this.$worktreeRecords().find(record => record.id === target.worktreeId);
      if (worktree === undefined) return;
      if (item.id === 'worktree-rename') this.requestRenameWorktree(worktree);
      else if (item.id === 'worktree-delete') this.requestDeleteWorktree(worktree);
      else if (item.id === 'worktree-copy-name') void this.copyText(worktree.name?.trim() || worktree.branchId);
      return;
    }
    if (target.kind === 'branch') {
      if (item.id === 'branch-worktree') {
        this.$branchMenuOpen.set(false);
        this.openNewWorktree(target.branchId);
      } else if (item.id === 'branch-delete') {
        this.requestRemoveBranch(target.branchId);
      } else if (item.id === 'branch-copy') {
        void this.copyText(target.branchId);
      }
      return;
    }
    if (target.kind !== 'commit') return;
    const entry = target.entry;
    if (item.id === 'restore') void this.restoreEntry(entry, target.credentials);
    else if (item.id === 'create-branch') void this.openCreateBranch(entry, 'commit');
  }

  /** 写剪贴板 + toast 反馈；失败不假装成功。 */
  async copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.showToast('success', 'Copied to clipboard');
    } catch {
      this.showToast('error', 'Clipboard unavailable — copy failed.');
    }
  }

  // ── 左栏宽度（拖分隔条） ──────────────────────────────────

  /** 键盘调宽：分隔条上的方向键（左 / 右各 16px，Home/End 到边界）。 */
  handleAsideResizeKey(event: KeyboardEvent) {
    const step = 16;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.$asideWidth.set(this.clampAsideWidth(this.$asideWidth() - step));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.$asideWidth.set(this.clampAsideWidth(this.$asideWidth() + step));
    } else if (event.key === 'Home') {
      event.preventDefault();
      this.$asideWidth.set(ASIDE_WIDTH_MIN);
    } else if (event.key === 'End') {
      event.preventDefault();
      this.$asideWidth.set(ASIDE_WIDTH_MAX);
    }
  }

  /** 按住分隔条拖动；move/up 挂 document，拖出组件也不断。 */
  startAsideResize(event: PointerEvent) {
    startDragResize(event, {
      getWidth: () => this.$asideWidth(),
      setWidth: width => this.$asideWidth.set(width),
      min: ASIDE_WIDTH_MIN,
      max: ASIDE_WIDTH_MAX
    });
  }

  /** 拖动工具栏分段分隔条调宽（分支 / 获取两段），宽度限在 200–480px（再窄文案读不了）。 */
  startSectionResize(event: PointerEvent, section: 'branch' | 'fetch') {
    startDragResize(event, {
      getWidth: () => (section === 'branch' ? this.$branchSectionWidth() : this.$fetchSectionWidth()),
      setWidth: width => {
        if (section === 'branch') {
          this.$branchSectionWidth.set(width);
        } else {
          this.$fetchSectionWidth.set(width);
        }
      },
      min: 200,
      max: 480
    });
  }

  // `enable()` 自己会重读一次 status，但**不会**重读 isEnabled ——
  // 不补这一句，成功启用之后「提交能力」那行仍然写着「未启用」。
  async runEnable(): Promise<void> {
    if (this.$worktreeCommandBusy()) return;
    this.pendingWrites.update(count => count + 1);
    try {
      await this.tree.enable().catch(() => undefined);
      await this.tree.isEnabled().catch(() => undefined);
      await this.refreshStatus();
      await this.readCommits();
    } finally {
      this.pendingWrites.update(count => count - 1);
    }
  }

  /**
   * 重读工作树状态、差异、恢复会话与当前分支对比。
   *
   * diff 跟着重读：面板没有变更流（见 `useWorkingTree` 的 TSDoc），本页发起的写
   * （写 Todo、提交、丢弃、合并、恢复）之后不补这一句，「未提交改动」区就会停在旧内容。
   * 恢复会话只在 status 说 restoring / conflicted 时才读：其余时刻多一次 IO 没有意义。
   */
  async refreshStatus(): Promise<void> {
    const status = await this.tree.status().catch(() => null);
    await this.tree.diff().catch(() => undefined);
    if (status !== null && (status.restoring || status.conflicted)) {
      const session = await this.tree.restoreSession().catch(() => null);
      this.$restoreSession.set(session);
    } else {
      this.$restoreSession.set(null);
    }
    const compare = this.$historyCompare();
    if (compare !== null) this.compareWith(compare.branchId);
  }

  async readCommits(): Promise<void> {
    await this.tree.listCommits({ limit: 50 }).catch(() => undefined);
  }

  /**
   * 为下一次命令**现读**一份 status 并取出三个捕获位。
   *
   * 不读信号快照（`statusState()`）：上一次命令的收尾刷新可能还在飞行（phase 还是
   * `loading`），快照会读出 null 让命令静默跳过；也可能读到刷新前的旧值，让 CAS 带着
   * 过期的 revision 打出去——两种都表现为「点了没反应」。现读拿到的是事务提交后的
   * 最新值，CAS 要么命中要么得到一次诚实的 conflict（`WorkingTreeCredentials` 的 TSDoc）。
   *
   * 读不到就返回 `null` 而不是补默认值：三个位里任何一个给默认值，都等于让这次
   * 命令跳过一次并发比较。
   */
  async freshCredentials(): Promise<WorkingTreeCredentials | null> {
    const status = await this.tree.status().catch(() => null);
    return status === null ? null : credentialsOf(status);
  }

  async runCommit(): Promise<void> {
    if (this.$worktreeCommandBusy()) return;
    this.pendingWrites.update(count => count + 1);
    try {
      const credentials = await this.freshCredentials();
      if (credentials === null) {
        this.$notice.set('Cannot read the working tree — refresh status before committing.');
        return;
      }
      this.$notice.set(null);
      const summary = this.$commitSummary().trim();
      const description = this.$commitDescription().trim();
      const message = description ? `${summary}\n\n${description}` : summary;
      // GitHub Desktop 的提交失败是对话框，demo 的对应物是 toast：校验类拒绝
      // （空提交 / 空消息）与后端 IO 失败都走这一条，不再有可见的内联错误行。
      let result: CommitResult | null;
      try {
        result = await this.tree.commit(message, {
          ...credentials,
          authorId: AUTHOR_ID,
          operationId: crypto.randomUUID()
        });
      } catch (cause: unknown) {
        if (cause instanceof CommitValidationError) {
          this.showToast('error', COMMIT_REJECTION_TEXT[cause.reason]);
        } else {
          this.showToast('error', cause instanceof Error ? cause.message : 'Commit failed.');
        }
        result = null;
      }
      if (result !== null && !result.ok) {
        this.showToast('error', conflictText(result.conflict));
      }
      if (result?.ok) {
        this.$commitSummary.set('');
        this.$commitDescription.set('');
      }
      await this.refreshStatus();
      await this.readCommits();
    } finally {
      this.pendingWrites.update(count => count - 1);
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
  async requestDiscard(): Promise<void> {
    const fresh = await this.tree.status().catch(() => null);
    if (fresh === null) {
      this.$notice.set('Cannot read the working tree — refresh status before discarding.');
      return;
    }
    this.$notice.set(null);
    this.$confirm.set({
      kind: 'discard',
      credentials: credentialsOf(fresh),
      message: `Discard all ${fresh.entryCount} uncommitted changes in the working tree of "${fresh.branchId}"? This covers the whole tree, not just the selected row, and cannot be undone.`
    });
  }

  /**
   * 把历史里某个提交的内容写回工作树（FR-013 的恢复，不是 checkout）。
   *
   * 恢复完的工作树是**脏的**，下一步是 commit() 或 discard()——与手写变更走同一条路，
   * 因此这里刷新 status 与 diff、不刷历史：历史在 commit 之后才会多一行。
   */
  async restoreEntry(entry: CommitLogEntry, captured: Promise<WorkingTreeCredentials | null>): Promise<void> {
    if (this.$worktreeCommandBusy()) return;
    this.pendingWrites.update(count => count + 1);
    try {
      const credentials = await captured;
      if (credentials === null) {
        this.$notice.set('Cannot read the working tree — refresh status before restoring.');
        return;
      }
      this.$notice.set(null);
      // restore 的入参只有三个捕获位，没有第四个（FR-014 / FR-034：脏与冲突的答案分别是
      // 「拒绝」与「两份都留着」，没有入参可承载）——不带 authorId / operationId。
      const result = await this.tree.restore({ commitId: entry.commitId }, credentials).catch(() => null);
      if (result !== null && !result.ok) {
        this.showToast(
          'error',
          result.reason === 'conflict' ? conflictText(result.conflict) : RESTORE_REJECTION_TEXT[result.reason]
        );
      }
      await this.refreshStatus();
    } finally {
      this.pendingWrites.update(count => count - 1);
    }
  }

  // ── 标签页与选中 ──────────────────────────────────────────

  selectTab(tab: 'changes' | 'history') {
    this.$activeTab.set(tab);
    if (tab !== 'history') return;
    // 第一次进历史页时补一次读取并默认选中最新的提交；读过了就不重复发 IO。
    if (this.tree.listCommitsState().phase === 'idle') {
      void this.readCommits().then(() => this.selectHeadCommitIfNone());
    } else {
      this.selectHeadCommitIfNone();
    }
  }

  selectDiffEntry(entry: WorkingTreeDiffEntry) {
    this.$selectedDiffKey.set(diffEntryKey(entry));
  }

  selectCommit(entry: CommitLogEntry) {
    this.$selectedCommitId.set(entry.commitId);
  }

  // ── 分支操作 ──────────────────────────────────────────────

  /**
   * 分支下拉的「New branch」：从当前分支的 HEAD 建（GitHub Desktop 的新分支同样从当前提交出发）。
   *
   * 不用 `createBranch(name)`：它把当前分支的未提交改动复制一份给新分支，两边都留着——GitHub Desktop 的两个去处
   * （留在原分支 / 带去新分支）都不是这样。从 HEAD 建出来的分支是干净的，改动留在原分支上，切过去时
   * 「Switch branch」问的正是「Leave my changes」。HEAD 直接问门面取：经工作树入口取会把 History 的那一格换成一条。
   */
  async openNewBranch(): Promise<void> {
    try {
      const { entries } = await this.#rx.workingTree.listCommits({ limit: 1 });
      const head = entries[0];
      if (head === undefined) {
        this.showToast('error', `${this.$activeBranch()} has no commits to base a branch on yet.`);
        return;
      }
      await this.openCreateBranch(head, 'branch');
    } catch (e: unknown) {
      this.showToast('error', e instanceof Error ? e.message : 'Could not read the current commit.');
    }
  }

  /**
   * 打开「Create a branch」：先摆出对话框，再问这个提交建不建得了分支。
   * 预检带请求代号：对话框关掉或重开之后，迟到的结果——无论成败——都不落进新状态。
   */
  async openCreateBranch(entry: CommitLogEntry, from: CreateBranchDialogState['from']): Promise<void> {
    const request = ++this.#createBranchCheckRequest;
    const base = { commitId: entry.commitId, summary: entry.message.split('\n')[0] ?? '' };
    this.$createBranchName.set('');
    this.$createBranchError.set(null);
    this.$createBranchDialog.set({ base, from, availability: 'checking' });
    try {
      const check = await this.tree.checkBranchFromCommit(base.commitId);
      if (request !== this.#createBranchCheckRequest) return;
      this.$createBranchDialog.set({ base, from, availability: check.ok ? 'ok' : check.reason });
    } catch (e: unknown) {
      if (request !== this.#createBranchCheckRequest) return;
      this.closeCreateBranchDialog();
      this.showToast('error', e instanceof Error ? e.message : 'Could not check this commit.');
    }
  }

  /**
   * 「Create branch」：建好之后切过去（GitHub Desktop 建完总会检出新分支）。工作树有改动时切换被拒，
   * 照常弹「Switch branch」；在那里取消的话分支已经建好、留在原分支上，与 GitHub Desktop 一致。
   *
   * 建分支进行中对话框关不掉（见对话框组件的 `requestClose`），被拒与报错因此总是落回这一个对话框。
   */
  async confirmCreateBranch(name: string): Promise<void> {
    if (this.$worktreeCommandBusy()) return;
    this.pendingWrites.update(count => count + 1);
    try {
      const dialog = this.$createBranchDialog();
      if (dialog === null || this.$creatingBranch()) return;
      this.$creatingBranch.set(true);
      this.$createBranchError.set(null);
      try {
        const result = await this.tree.createBranchFromCommit(name, dialog.base.commitId);
        if (!result.ok) {
          this.$createBranchDialog.set({ ...dialog, availability: result.reason });
          return;
        }
        this.closeCreateBranchDialog();
        await this.switchBranch(name);
      } catch (e: unknown) {
        this.$createBranchError.set(e instanceof Error ? e.message : 'Could not create the branch.');
      } finally {
        this.$creatingBranch.set(false);
      }
    } finally {
      this.pendingWrites.update(count => count - 1);
    }
  }

  closeCreateBranchDialog(): void {
    this.#createBranchCheckRequest++;
    this.$createBranchDialog.set(null);
    this.$createBranchName.set('');
    this.$createBranchError.set(null);
  }

  /**
   * 切换分支（GitHub Desktop 的点行即切）：先带 `requireClean` 切；工作树有未提交改动时被 `WorkingTreeDirtyError`
   * 拒掉，这时弹「Switch branch」对话框问改动怎么办，确认见 {@link WorkingTreePage.confirmSwitchLeavingChanges}。
   *
   * 不先单独查一次工作树：查完到切之间又有了改动，那次切换照样会被拒，对话框照样弹出来。
   * 无论成败都收起菜单，结果由 toast 或对话框给出。
   */
  async switchBranch(branchId: string) {
    if (this.$worktreeCommandBusy()) return;
    this.pendingWrites.update(count => count + 1);
    try {
      this.$branchMenuOpen.set(false);
      try {
        await this.tree.switchBranch(branchId, { requireClean: true });
        await this.#afterSwitch(branchId);
      } catch (e: unknown) {
        if (e instanceof WorkingTreeDirtyError) {
          this.$switchDialog.set({ targetBranchId: branchId });
          return;
        }
        this.showToast('error', e instanceof Error ? e.message : 'Switch failed.');
      }
    } finally {
      this.pendingWrites.update(count => count - 1);
    }
  }

  /**
   * 「Switch branch」对话框确认「Leave my changes on 当前分支」：不带 `requireClean` 再切一次。
   * 未提交改动按分支保存，留在原分支上，切回来原样还在。
   */
  async confirmSwitchLeavingChanges(): Promise<void> {
    if (this.$worktreeCommandBusy()) return;
    this.pendingWrites.update(count => count + 1);
    try {
      const dialog = this.$switchDialog();
      if (dialog === null || this.$switching()) return;
      this.$switching.set(true);
      try {
        await this.tree.switchBranch(dialog.targetBranchId);
        this.$switchDialog.set(null);
        await this.#afterSwitch(dialog.targetBranchId);
      } catch (e: unknown) {
        this.$switchDialog.set(null);
        this.showToast('error', e instanceof Error ? e.message : 'Switch failed.');
      } finally {
        this.$switching.set(false);
      }
    } finally {
      this.pendingWrites.update(count => count - 1);
    }
  }

  closeSwitchDialog(): void {
    this.$switchDialog.set(null);
  }

  requestRemoveBranch(branchId: string): void {
    this.$confirm.set({ kind: 'delete-branch', branchId });
  }

  cancelConfirm(): void {
    this.$confirm.set(null);
  }

  async confirmRequest(): Promise<void> {
    if (this.$worktreeCommandBusy()) return;
    this.pendingWrites.update(count => count + 1);
    try {
      const request = this.$confirm();
      this.$confirm.set(null);
      if (!request) return;
      if (request.kind === 'discard') {
        await this.#performDiscard(request.credentials);
      } else {
        await this.#performRemoveBranch(request.branchId);
      }
    } finally {
      this.pendingWrites.update(count => count - 1);
    }
  }

  // ── 合并对话框 ────────────────────────────────────────────

  /**
   * 打开合并对话框（GitHub Desktop 的「Merge into 当前分支」）。从分支下拉底部进来时还没选来源（`null`），
   * 在对话框里挑；从 History 的对比进来时带着那条分支。
   */
  openMergeDialog(sourceBranchId: string | null) {
    this.$branchMenuOpen.set(false);
    this.$mergeError.set(null);
    this.#mergePreviewRequest++;
    this.$mergePreview.set({ phase: 'loading' });
    this.$mergeDialog.set({ sourceBranchId, strategy: 'squash', deleteSource: false });
    if (sourceBranchId !== null) this.#loadMergePreview(sourceBranchId, 'squash');
  }

  /** 在合并对话框里换了来源：按当前策略重读预览。 */
  setMergeSource(sourceBranchId: string) {
    const cur = this.$mergeDialog();
    if (!cur || cur.sourceBranchId === sourceBranchId) return;
    this.$mergeDialog.set({ ...cur, sourceBranchId });
    this.#loadMergePreview(sourceBranchId, cur.strategy);
  }

  closeMergeDialog() {
    this.#mergePreviewRequest++;
    this.$mergeDialog.set(null);
    this.$mergeError.set(null);
  }

  setMergeStrategy(strategy: MergeDialogState['strategy']) {
    const cur = this.$mergeDialog();
    if (!cur || cur.strategy === strategy) return;
    this.$mergeDialog.set({ ...cur, strategy });
    if (cur.sourceBranchId !== null) this.#loadMergePreview(cur.sourceBranchId, strategy);
  }

  setDeleteSource(value: boolean) {
    const cur = this.$mergeDialog();
    if (cur) this.$mergeDialog.set({ ...cur, deleteSource: value });
  }

  /**
   * 执行合并，并把「合并 ≠ 入史」这一步讲给用户。
   *
   * 实测语义（write-entry-matrix 行 2）：合并结果**落入目标分支的工作树**成为未提交单元，
   * 与 `git merge --no-commit` 同构——历史里出现合并节点，是在用户接下来那次 commit() 之后。
   * toast 里点破这一点，否则「合并了怎么历史没变」会像 bug。
   */
  async executeMerge() {
    if (this.$worktreeBusy()) return;
    this.pendingWrites.update(count => count + 1);
    try {
      const dialog = this.$mergeDialog();
      if (!dialog || dialog.sourceBranchId === null) return;
      this.$mergeError.set(null);
      try {
        const result = await this.#rx.versionManager.mergeBranch(dialog.sourceBranchId, {
          strategy: dialog.strategy,
          deleteSource: dialog.deleteSource
        });
        this.closeMergeDialog();
        // 合并之后对比结果已经过时（来源还可能被一并删掉了）：回到历史
        this.clearCompare();
        this.showToast(
          'success',
          `Merged ${result.merged} change(s) into the working tree of ${this.$activeBranch()}` +
            ` — commit to record them${result.sourceDeleted ? '; source branch deleted' : ''}.`
        );
        await this.refreshStatus();
      } catch (e: unknown) {
        this.$mergeError.set(e instanceof Error ? e.message : 'Merge failed.');
      }
    } finally {
      this.pendingWrites.update(count => count - 1);
    }
  }

  // ── History 顶部的分支对比 ──────────────────────────────────

  /** 拿一条分支和当前分支对比（只读，不切换）：字段读作「当前分支的值 → 那条分支的值」。 */
  compareWith(branchId: string) {
    const request = ++this.#compareRequest;
    this.$historyCompare.set({ branchId, comparison: { phase: 'loading' } });
    void this.#rx.versionManager.compareBranches(this.$activeBranch(), branchId).then(
      value => {
        if (request === this.#compareRequest)
          this.$historyCompare.set({ branchId, comparison: { phase: 'success', value } });
      },
      (e: unknown) => {
        if (request !== this.#compareRequest) return;
        const message = e instanceof Error ? e.message : 'Compare failed.';
        this.$historyCompare.set({ branchId, comparison: { phase: 'error', message } });
      }
    );
  }

  /** 清除对比，回到历史。 */
  clearCompare() {
    this.#compareRequest++;
    this.$historyCompare.set(null);
  }

  // ── 私有辅助（成员排序规则：私有方法放最后） ──────────────

  private clearWorktreeSelection(): void {
    this.clearCompare();
    this.$selectedCommitId.set(null);
    this.$selectedDiffKey.set(null);
    this.$restoreSession.set(null);
  }

  private selectHeadCommitIfNone(): void {
    if (this.$selectedCommitId() !== null) return;
    const commits = this.tree.listCommitsState();
    if (commits.phase !== 'success' || commits.value.entries.length === 0) return;
    this.$selectedCommitId.set(commits.value.entries[0].commitId);
  }

  private showToast(type: 'success' | 'error', message: string) {
    this.$toast.set({ type, message });
    this.toastTimer.schedule(() => this.$toast.set(null), 3000);
  }

  /** 按绝对宽度夹回 [MIN, MAX]。 */
  private clampAsideWidth(width: number): number {
    return Math.min(ASIDE_WIDTH_MAX, Math.max(ASIDE_WIDTH_MIN, width));
  }

  /** 切换落定之后：报一声，重读状态与历史。 */
  async #afterSwitch(branchId: string): Promise<void> {
    // 对比是拿「当前分支」比的，换了当前分支，旧结果就不对了
    this.clearCompare();
    this.showToast('success', `Switched to branch "${branchId}".`);
    await this.refreshStatus();
    await this.readCommits();
  }

  /** 按给定策略读一次合并预览（只读，不切换）；`merged` 跟着策略变，所以换策略要重读。 */
  #loadMergePreview(sourceBranchId: string, strategy: MergeStrategy): void {
    const request = ++this.#mergePreviewRequest;
    this.$mergePreview.set({ phase: 'loading' });
    void this.#rx.versionManager.previewMerge(sourceBranchId, { strategy }).then(
      value => {
        if (request === this.#mergePreviewRequest) this.$mergePreview.set({ phase: 'success', value });
      },
      (e: unknown) => {
        if (request !== this.#mergePreviewRequest) return;
        this.$mergePreview.set({ phase: 'error', message: e instanceof Error ? e.message : 'Preview failed.' });
      }
    );
  }

  async #performDiscard(credentials: WorkingTreeCredentials): Promise<void> {
    const result = await this.tree.discard(credentials).catch(() => null);
    if (result !== null && !result.ok) this.showToast('error', conflictText(result.conflict));
    await this.refreshStatus();
    if (result?.ok) moveFocusOffRemovedRows('[data-testid="wt-diff-list"]', '[data-testid="wt-tab-changes"]');
  }

  async #performRemoveBranch(branchId: string): Promise<void> {
    try {
      await this.#rx.versionManager.removeBranch(branchId);
      this.$branchMenuOpen.set(false);
      // 删的正是 History 里在对比的那条：对比没有对象了，回到历史
      if (this.$historyCompare()?.branchId === branchId) this.clearCompare();
      this.showToast('success', `Branch "${branchId}" deleted.`);
    } catch (e: unknown) {
      this.showToast('error', e instanceof Error ? e.message : 'Delete failed.');
    }
  }
}
