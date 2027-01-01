import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unitsOf } from '../commit.testing.js';
import { CollaborationError, type CommitSummary, type Permission } from '../model.js';
import { roleOf } from '../roles.js';
import { assetLabels, assetSchema } from '../schema.testing.js';
import { spaceFeatureState } from '../space-features.js';
import { attentionActions, type AttentionItem } from './attention.js';
import type { CheckControl } from './elements.js';
import { useLabels } from './labels.js';
import { localCopyItem } from './local-copy-item.js';
import {
  mountMyChanges,
  myChangesPath,
  myChangesTabOf,
  myChangesVersionOf,
  type MyChangesController
} from './my-changes.js';
import type { PendingRequest } from './pending-requests.js';
import type { PendingRow } from './pending-rows.js';
import { press as pressAcross, pressDown } from './press.testing.js';
import { syncDisabledReason, type SyncReasonState } from './sync-reasons.js';
import {
  syncActionOf,
  type SpaceAccessState,
  type SyncAttentionOutcome,
  type SyncBranch,
  type SyncPushOutcome,
  type SyncPushRequest,
  type SyncWorkbenchState
} from './sync-workbench.js';
import { MemoryTeamDatabase } from './team.testing.js';
import { testPointsKey } from './test-points.js';
import { useTranslation } from './translate.js';
import { disposeUiSdkDom, installUiSdkDom } from './ui-sdk-dom.testing.js';

let window: Window;
beforeEach(async () => {
  window = new Window({ url: 'https://app.test/my-changes' });
  await installUiSdkDom(window);
  for (const name of ['document', 'HTMLElement', 'Node', 'KeyboardEvent'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
  useLabels(assetLabels);
});
/** 本条用例挂过的页面：用例结束时卸载，不留订阅着内核与控制器的页面。 */
const mounted: (() => void)[] = [];
afterEach(async () => {
  for (const dispose of mounted.splice(0)) dispose();
  useTranslation(undefined);
  useLabels(undefined);
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

type Unit = MemoryTeamDatabase['branches'] extends Map<string, { entries: (infer E)[] }> ? E : never;

/** 工作树里的一个条目（资产清单的命名空间）。 */
function entry(
  entity: string,
  entityId: string,
  operation: 'insert' | 'update' | 'delete',
  patch: object | null,
  inversePatch: object | null
): Unit {
  return {
    unitId: crypto.randomUUID(),
    transactionId: null,
    namespace: 'assets',
    entity,
    entityId,
    operation,
    origin: 'local',
    patch: patch as Record<string, unknown> | null,
    inversePatch: inversePatch as Record<string, unknown> | null
  } as Unit;
}

/** 新增 1 条、修改 1 条（先后保存了两个字段，平台合成一个条目）、删除 1 条（AC#3 的现场）。 */
const threeChanges = () => [
  entry('Asset', 'a1', 'insert', { name: '笔记本', purchasePrice: 5000 }, null),
  entry(
    'Asset',
    'a2',
    'update',
    { name: '显示器 27 寸', purchasePrice: 1800 },
    { name: '显示器', purchasePrice: 1500 }
  ),
  entry('AssetCategory', 'c1', 'delete', null, { name: '旧分类', description: '不用了' })
];

/** 内核快照的现场：停用原因的输入加 ↓N、分支、需要处理等。 */
interface Scene extends SyncReasonState {
  pullable: number | null;
  branch: SyncBranch | null;
  checkedAt: number | null;
  attention: readonly AttentionItem[];
  round: number;
  permissions: readonly Permission[];
  /** 持久存储的申请结果（ADMIN-US-234 AC#10）；还没申请过为 null */
  persisted: boolean | null;
  /** 超过阈值还没推送的修改（ADMIN-US-234 AC#8） */
  stale: { count: number; days: number; taskId: string } | null;
}

const baseScene: Scene = {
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
  pushed: true,
  pullable: 0,
  branch: { id: 'task-1', name: '调整报价', state: 'pushed', unpushed: 3, behind: 0 },
  checkedAt: Date.UTC(2026, 11, 2, 8, 0),
  attention: [],
  round: 0,
  permissions: ['read', 'edit'],
  persisted: null,
  stale: null
};

/** 内核替身：快照按现场算（动作与停用原因用内核同一组函数），页底推送与重试是可检查的替身。 */
function fakeWorkbench(initial: Partial<Scene> = {}) {
  let scene: Scene = { ...baseScene, ...initial };
  const listeners = new Set<() => void>();
  const commands = { push: vi.fn(async () => undefined), pull: vi.fn(async () => undefined), check: vi.fn() };
  const state = (): SyncWorkbenchState =>
    Object.freeze({
      space: { teamId: 't1', appId: 'assets', name: '工作台' },
      branch: scene.branch,
      online: scene.online,
      session: 'active',
      running: scene.running,
      round: scene.round,
      pushable: scene.pushable,
      pushableByEntity: {},
      pullable: scene.pullable,
      checkedAt: scene.checkedAt,
      lastResult: null,
      landing: null,
      uploadProgress: null,
      hint: null,
      branchUpdate: null,
      attention: scene.attention,
      action: syncActionOf(scene.pullable, scene.pushable, scene.diverged, scene.localCopy?.pull),
      pushDisabledReason: syncDisabledReason('push', scene),
      pullDisabledReason: syncDisabledReason('pull', scene),
      mainAction: null,
      quotaNearLimit: [],
      push: commands.push,
      pull: commands.pull,
      check: async () => undefined,
      dismissHint: () => undefined
    });
  const access = (): SpaceAccessState => ({
    space: null,
    status: scene.grants,
    permissions: scene.permissions,
    role: roleOf(scene.permissions),
    can: permission => scene.permissions.includes(permission as Permission),
    // 按功能判定（ADMIN-US-242）：与内核同一个纯函数
    feature: key => spaceFeatureState(key, { status: scene.grants, permissions: scene.permissions })
  });
  const workbench = {
    get state() {
      return state();
    },
    get access() {
      return access();
    },
    get persisted() {
      return scene.persisted;
    },
    get stale() {
      return scene.stale;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    pushWith: vi.fn<(request: SyncPushRequest) => Promise<SyncPushOutcome>>(async () => 'done'),
    retryUpload: vi.fn(async () => undefined),
    attend: vi.fn<(item: AttentionItem, action: string, input?: { name?: string }) => Promise<SyncAttentionOutcome>>(
      async () => ({ kind: 'success', message: '已完成' })
    ),
    /** 本机副本条目上动作的停用原因（ADMIN-US-236，已翻译）；缺省都可用 */
    localCopyBlocked: vi.fn<(item: AttentionItem, action: string) => string | null>(() => null)
  };
  return {
    workbench,
    commands,
    listeners,
    set(next: Partial<Scene>) {
      scene = { ...scene, ...next };
      for (const listener of [...listeners]) listener();
    }
  };
}

/** 控制器替身：团队库是内存桩，读取接口按范围给出版本。 */
/** Node 自带的 `Event`：假控制器是 Node 的 EventTarget，用例里全局的 `Event` 会被换成窗口的。 */
const NodeEvent = globalThis.Event;
class FakeController extends EventTarget {
  online = true;
  user = { id: 'u1', email: 'u1@example.com' };
  workspace = { teamId: 't1', appId: 'assets', name: '工作台' };
  database = new MemoryTeamDatabase({ userId: 'u1', teamId: 't1', appId: 'assets' });
  task: {
    context: { taskId: string };
    remoteHead: string;
    unpushed: number;
    saved: number;
    name?: string;
    nameSource?: string;
    registered?: boolean;
    base?: string;
  } | null = {
    context: { taskId: 'task-1' },
    remoteHead: 'remote-head',
    unpushed: 0,
    saved: 3
  };
  snapshot: {
    head: string;
    tasks: { id: string; head: string }[];
    members: { id: string; email: string }[];
  } | null = { head: 'main-head', tasks: [{ id: 'task-1', head: 'remote-head' }], members: [] };
  mainHead = 'main-head';
  readonly history = vi.fn(
    async (_workspace: unknown, range: { head: string; until: string }, query: { before?: string; limit?: number }) =>
      this.pages(range, query)
  );
  readonly reader = { history: this.history };
  /** 各范围的版本（新的在前），按 `before` 与 `limit` 分页。 */
  versions = new Map<string, CommitSummary[]>();
  readonly discardDraft = vi.fn(async () => undefined);
  readonly openTask = vi.fn<(id: string) => Promise<void>>(async () => undefined);
  spaceLoading = false;
  readonly ensureSaved = vi.fn();
  readonly branchRows = vi.fn<(taskId: string) => Promise<PendingRow[]>>(async () => []);
  readonly reloadCopy = vi.fn(() => ({
    prepare: vi.fn(() => new Promise(() => undefined)),
    run: vi.fn(() => new Promise(() => undefined)),
    release: vi.fn(),
    abandon: vi.fn(),
    cancel: vi.fn(),
    acknowledge: vi.fn()
  }));
  readonly failure = vi.fn(async () => undefined);
  expired = false;
  /** 本机的待确认请求（ADMIN-US-232） */
  requests: PendingRequest[] = [];
  /** 历史页签上已读到的本分支与主干版本。 */
  histories = new Map<string, { commits: CommitSummary[]; hasEarlier: boolean }>();
  contents = new Map<string, unknown>();
  /** 功能权限（恢复到此版本，ADMIN-US-242）：缺省有编辑权 */
  restorable = true;
  readonly loadEarlierCommits = vi.fn(async () => undefined);
  readonly changeRequestOf = vi.fn(async (candidateId: string) => `pr-of-${candidateId}`);
  readonly restoreVersion = vi.fn(async () => undefined);
  readonly createBranchAt = vi.fn(async () => undefined);
  pendingRequests() {
    return this.requests;
  }
  commitHistory(branch: { local: 'branch' | 'main' }) {
    return this.histories.get(branch.local) ?? { commits: [], hasEarlier: false };
  }
  versionFacts(commits: CommitSummary[]) {
    return new Map(commits.map(commit => [commit.id, { records: 1, origin: null }]));
  }
  commitContent(id: string) {
    return this.contents.get(id) ?? this.emptyContent(id);
  }
  feature(key: string) {
    return key === 'restore-version' && !this.restorable ?
        { state: 'hidden', reason: 'missing-permission' }
      : { state: 'available', reason: null };
  }
  loadedCommitContent(id: string) {
    return this.contents.get(id) ?? this.emptyContent(id);
  }
  schema() {
    return assetSchema;
  }
  teamDatabase() {
    return this.database;
  }
  localMainHead() {
    return this.mainHead;
  }
  uploadExpired() {
    return this.expired;
  }
  changed() {
    this.dispatchEvent(new NodeEvent('change'));
  }
  /** 没有专门给出内容的版本：按读到的摘要给一份没有改动的内容（历史页签默认选中最新的版本，详情会读它的内容） */
  private emptyContent(id: string) {
    const known = [...this.versions.values(), ...[...this.histories.values()].map(history => history.commits)]
      .flat()
      .find(commit => commit.id === id);
    return known ? { ...known, changes: [], records: {} } : undefined;
  }
  private pages(range: { head: string; until: string }, query: { before?: string; limit?: number }) {
    const all = this.versions.get(`${range.head}..${range.until}`) ?? [];
    const start = query.before ? all.findIndex(item => item.id === query.before) + 1 : 0;
    const commits = all.slice(start, start + (query.limit ?? 100));
    const more = start + commits.length < all.length;
    return { commits, nextBefore: more ? commits.at(-1)!.id : null };
  }
}

const version = (id: string, kind: 'merge' | 'normal', message: string, authorId = 'u2'): CommitSummary => ({
  id,
  parentIds: [],
  kind: kind as CommitSummary['kind'],
  authorId,
  message,
  createdAt: new Date(Date.UTC(2026, 11, 1, 9, 0)).toISOString()
});

function setup(
  options: {
    scene?: Partial<Scene>;
    entries?: Unit[];
    mobile?: boolean;
    tab?: 'changes' | 'history';
    controller?: (controller: FakeController) => void;
    /** 挂上三端路由桥的替身（站内跳转只换了查询时也通知） */
    route?: boolean;
    /** 挂在推送弹窗里（`embedded`）：`submit` 是弹窗的交回 */
    embedded?: { submit: (request: SyncPushRequest) => void };
  } = {}
) {
  const fake = fakeWorkbench(options.scene);
  const controller = new FakeController();
  controller.database.branches.get('main')!.entries.push(...(options.entries ?? threeChanges()));
  options.controller?.(controller);
  const host = document.createElement('div');
  document.body.append(host);
  const navigate = vi.fn<(path: string) => void>();
  const selectTab = vi.fn();
  const perform = vi.fn(async (work: () => Promise<unknown>) => {
    await work();
  });
  let compact = options.mobile ?? false;
  const mobileListeners = new Set<() => void>();
  const mobile = {
    get value() {
      return compact;
    },
    subscribe(listener: () => void) {
      mobileListeners.add(listener);
      return () => mobileListeners.delete(listener);
    }
  };
  // 路由桥的替身：位置是分区与查询（分区 `history` 是历史页签 `/my-changes/history`），`go()` 像三端的路由桥那样换位置并通知（站内跳转不发 popstate）
  let location = {
    section: window.location.pathname.replace(/\/+$/, '') === '/my-changes/history' ? 'history' : 'my-changes',
    search: window.location.search
  };
  const routeListeners = new Set<() => void>();
  const route = {
    current: () => location,
    subscribe(listener: () => void) {
      routeListeners.add(listener);
      return () => void routeListeners.delete(listener);
    }
  };
  const go = (section: string, search: string) => {
    location = { section, search };
    for (const listener of [...routeListeners]) listener();
  };
  const dispose = mountMyChanges(host, {
    workbench: fake.workbench,
    controller: controller as unknown as MyChangesController,
    perform,
    navigate,
    selectTab,
    tab: options.tab,
    mobile,
    ...(options.route ? { address: route } : {}),
    ...(options.embedded ? { embedded: options.embedded } : {})
  });
  mounted.push(dispose);
  const q = (testid: string) => host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  const all = (testid: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)];
  const settle = () => vi.waitFor(() => expect(host.querySelector('[data-loading]')).toBeNull());
  const setCompact = (next: boolean) => {
    compact = next;
    for (const listener of [...mobileListeners]) listener();
  };
  return {
    ...fake,
    controller,
    host,
    q,
    all,
    navigate,
    selectTab,
    perform,
    dispose,
    settle,
    setCompact,
    go,
    routeListeners
  };
}

/** 存成版本之后、上传确认之前读到的「上次未完成上传的版本」（里面是这几个条目）。 */
const unsentCommit = (units: Unit[]) =>
  ({
    commitId: 'v-unsent',
    parentIds: ['remote-head'],
    kind: 'normal',
    message: '调整报价',
    authorId: 'u1',
    createdAt: new Date(Date.UTC(2026, 11, 2, 7, 30)),
    units
  }) as unknown as CommitExchangeRecord;

/** 当前分支的分叉条目（ADMIN-US-232 的形状）。 */
function divergedItem(overrides: Partial<AttentionItem> = {}): AttentionItem {
  return {
    id: 'diverged:task-1',
    kind: 'diverged',
    branchId: 'task-1',
    branchName: '调整报价',
    createdAt: 1,
    reason: '这条分支在另一台设备上推送了 {v0} 个版本，本机也有 {v1} 项云端没有的修改',
    values: { v0: 1, v1: 3 },
    remote: { author: 'u2@example.com', at: Date.UTC(2026, 11, 1, 9, 0) },
    actions: [attentionActions.fork, attentionActions['discard-follow']],
    details: [{ label: '错误码', value: 'diverged' }],
    blocks: true,
    relatesTo: null,
    ...overrides
  };
}

/** 一条结果不确定的条目与它的待确认记录。 */
function uncertainOf(
  type: string,
  branchId: string | null,
  expired = false
): { item: AttentionItem; request: PendingRequest } {
  const operationId = `${type}-op`;
  const request: PendingRequest = {
    operationId,
    type,
    branchId,
    branchName: branchId ? '调整报价' : null,
    createdAt: 1,
    command: type === 'upload' ? null : { type, prId: 'pr-1', body: '看一下' },
    range: type === 'upload' ? { expectedHead: 'remote-head', head: 'v1' } : null,
    code: 'unavailable',
    missing: false
  };
  const item: AttentionItem = {
    id: `uncertain:${operationId}`,
    kind: 'uncertain',
    branchId,
    branchName: request.branchName,
    createdAt: 1,
    reason: '{v0}还没收到结果：可能已生效，也可能没有送到。确认结果，或按原请求重试',
    terms: { v0: type === 'upload' ? '推送' : '评论' },
    actions:
      expired ?
        [attentionActions.resend, attentionActions.abandon]
      : [attentionActions.confirm, attentionActions.retry],
    details: [{ label: '幂等键', value: operationId }],
    blocks: branchId !== null,
    relatesTo: null
  };
  return { item, request };
}

const press = (target: HTMLElement, key: string) =>
  target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }) as unknown as Event);

describe('「我的修改」页的结构（ADMIN-US-231）', () => {
  it('没有页头栏；需要处理在页签之上；默认在「修改」页签，左列表右详情；页底是说明框与按钮；没有勾选框与「提交」（AC#1）', async () => {
    const { q, all, host, settle } = setup({
      scene: {
        attention: [divergedItem()]
      }
    });
    await settle();
    const root = q('my-changes')!;
    expect(root.dataset['tab']).toBe('changes');
    expect(q('my-changes-header')).toBeNull();
    expect(q('my-changes-branch')).toBeNull();
    // 需要处理排在页签之上，数量等于条目数，逐条写明原因与出路
    const order = [...root.querySelectorAll('[data-testid="my-changes-attention"], [role="tablist"]')];
    expect(order.map(node => node.getAttribute('role') ?? 'attention')).toEqual(['attention', 'tablist']);
    expect(q('my-changes-attention-count')?.textContent).toBe('1');
    expect(q('attention-item')?.textContent).toContain('这条分支在另一台设备上推送了 1 个版本');
    expect(all('attention-action').map(node => node.dataset['action'])).toEqual(['fork', 'discard-follow']);
    expect(all('my-changes-tab').map(tab => [tab.dataset['tab'], tab.getAttribute('aria-selected')])).toEqual([
      ['changes', 'true'],
      ['history', 'false']
    ]);
    expect(all('my-changes-row')).toHaveLength(3);
    expect(q('my-changes-detail')).not.toBeNull();
    expect((q('my-changes-message') as HTMLTextAreaElement).value).toBe('资产：新增 1、修改 1；分类：删除 1');
    expect(q('my-changes-action')?.dataset['action']).toBe('push');
    // 推送按钮上只有「推送到 〈分支〉」，不写还有几项修改（2026-12-11 用户拍板）
    expect(q('my-changes-action')?.textContent).toBe('推送到 调整报价');
    expect(q('my-changes-pushable-count')).toBeNull();
    expect(q('my-changes-discard')).not.toBeNull();
    // 没有勾选框（「隐藏相同项」是开关，role="switch"）与「提交」
    expect(host.querySelector('input[type="checkbox"]:not([role="switch"])')).toBeNull();
    expect([...host.querySelectorAll('button')].some(node => node.textContent?.includes('提交'))).toBe(false);
  });

  it('没有需要处理的条目时整块不出现，不再有空态横幅（2026-12-08 用户拍板）', async () => {
    const { q, settle } = setup();
    await settle();
    expect(q('my-changes-attention')).toBeNull();
  });

  it('修改页签按实体分组（树形，每个实体一个文件夹）、一条记录一行，行上是记录显示名并标新增、修改或删除；文件夹写明条数（AC#3）', async () => {
    const { q, all, settle } = setup();
    await settle();
    const rows = all('my-changes-row');
    expect(rows.map(row => [row.dataset['entity'], row.dataset['recordId'], row.dataset['operation']])).toEqual([
      ['Asset', 'a1', 'insert'],
      ['Asset', 'a2', 'update'],
      ['AssetCategory', 'c1', 'delete']
    ]);
    expect(rows.map(row => row.textContent)).toEqual(['笔记本新增', '显示器 27 寸修改', '旧分类删除']);
    expect(q('my-changes-list')?.getAttribute('role')).toBe('tree');
    expect(
      all('my-changes-folder').map(folder => [
        folder.dataset['entity'],
        folder.textContent,
        folder.getAttribute('aria-expanded')
      ])
    ).toEqual([
      ['Asset', '资产（2）', 'true'],
      ['AssetCategory', '分类（1）', 'true']
    ]);
    // 树形里记录在文件夹下一层，位置与总数写在 aria 属性上（行不全在文档里时读屏也知道第几个）
    expect(
      rows.map(row => [
        row.getAttribute('aria-level'),
        row.getAttribute('aria-posinset'),
        row.getAttribute('aria-setsize')
      ])
    ).toEqual([
      ['2', '1', '2'],
      ['2', '2', '2'],
      ['2', '1', '1']
    ]);
  });
});

describe('标题逐级往下：外壳给页面一级标题，页里的区块从二级开始（弹窗里的提交视图在对话框的二级标题之下，从三级开始）', () => {
  /** 页里跳了级的标题；`above` 是这块内容之上那个标题的级别。 */
  const skipped = (host: HTMLElement, above: number) => {
    const headings = [...host.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
    const levels = [above, ...headings.map(node => Number(node.tagName.slice(1)))];
    return headings.filter((_, index) => levels[index + 1] > levels[index] + 1).map(node => node.outerHTML);
  };

  it('修改页签：需要处理、上次未完成上传的版本与记录详情', async () => {
    const { host, q, settle } = setup({
      scene: { attention: [divergedItem()] },
      controller: controller => {
        vi.spyOn(controller.database.tree, 'exportCommits').mockResolvedValue({
          branchId: 'main',
          headCommitId: 'v-unsent',
          commits: [unsentCommit(threeChanges())]
        });
        controller.task = { ...controller.task!, saved: 0, unpushed: 1 };
      }
    });
    await settle();
    await vi.waitFor(() => expect(q('my-changes-unfinished')).not.toBeNull());
    expect(q('my-changes-attention')).not.toBeNull();
    expect(q('my-changes-open')).not.toBeNull();
    expect(skipped(host, 1)).toEqual([]);
    for (const testid of ['my-changes-attention', 'my-changes-unfinished'])
      expect(q(testid)?.querySelector('h2'), testid).not.toBeNull();
    expect(q('my-changes-open')?.closest('h2')).not.toBeNull();
  });

  it('没有修改时的空态', async () => {
    const { host, settle } = setup({ entries: [] });
    await settle();
    expect(skipped(host, 1)).toEqual([]);
  });

  it('历史页签：待拉取一组与版本详情', async () => {
    const { host, q, all, settle } = setup({
      tab: 'history',
      scene: { pullable: 1, pushable: 0 },
      entries: [],
      controller: controller => {
        controller.mainHead = 'local-main';
        controller.versions.set('main-head..local-main', [version('m1', 'merge', 'Merge 新增分类')]);
      }
    });
    await vi.waitFor(() => expect(all('my-changes-incoming-row')).toHaveLength(1));
    await settle();
    all('my-changes-incoming-row')[0].click();
    expect(q('my-changes-incoming')?.querySelector('h2')).not.toBeNull();
    expect(q('history-detail')?.querySelector('h2')).not.toBeNull();
    // 右栏本身就是名为「版本详情」的区域：里面的版本不再是同名的第二个（axe 的 landmark-unique）
    expect([...host.querySelectorAll<HTMLElement>('[aria-label="版本详情"]')]).toEqual([q('my-changes-detail')]);
    expect(skipped(host, 1)).toEqual([]);
  });

  it('弹窗里的提交视图：记录详情仍是三级', async () => {
    const { host, q, settle } = setup({ embedded: { submit: vi.fn() } });
    await settle();
    expect(q('my-changes-open')?.closest('h3')).not.toBeNull();
    expect(skipped(host, 2)).toEqual([]);
  });
});

describe('按下与松开之间来了刷新：清单、详情、筛选栏与需要处理每次重绘都换成新的', () => {
  const nextTask = () => new Promise(resolve => setTimeout(resolve, 0));

  it('按住清单里的一条：照常选中；松开之后整页照新的现场补画', async () => {
    const page = setup();
    await page.settle();
    const row = () => page.all('my-changes-row')[1];
    const pressed = row();
    pressAcross(row, '第二条', () => page.set({ online: false }));
    expect(row()?.getAttribute('aria-selected')).toBe('true');
    await nextTask();
    expect(row()).not.toBe(pressed);
    expect(page.q('my-changes-action')?.getAttribute('aria-disabled')).toBe('true');
  });

  it('按住详情里的记录链接：照常跳转', async () => {
    const page = setup();
    await page.settle();
    pressAcross(page.q, 'my-changes-open', () => page.set({ online: false }));
    expect(page.navigate).toHaveBeenCalledOnce();
    await nextTask();
  });

  it('按住「放弃修改」时清单换成了新的：确认框列出的是此刻会丢掉的修改', async () => {
    const page = setup({ entries: threeChanges().slice(0, 1) });
    await page.settle();
    const release = pressDown(page.q, 'my-changes-discard');
    page.controller.database.branches.get('main')!.entries.push(...threeChanges().slice(1, 2));
    page.set({ pushable: 2 });
    await vi.waitFor(() =>
      expect(page.q('my-changes-message')).toHaveProperty('value', expect.stringContaining('修改'))
    );
    release();
    const dialog = document.querySelector('[data-testid="my-changes-discard-dialog"]');
    expect(dialog?.textContent).toContain('笔记本');
    expect(dialog?.textContent).toContain('显示器 27 寸');
    await nextTask();
  });

  it('触屏划过清单、抬起后还在等点击时清单换成了新的：点推送先画出新的清单，不推送没核对过的；再点一次才推送', async () => {
    const page = setup();
    await page.settle();
    const row = page.all('my-changes-row')[0]!;
    const touch = { bubbles: true, pointerType: 'touch' };
    row.dispatchEvent(new window.PointerEvent('pointerdown', touch) as unknown as Event);
    row.dispatchEvent(new window.PointerEvent('pointerup', touch) as unknown as Event);
    page.controller.database.branches
      .get('main')!
      .entries.push(entry('Asset', 'a3', 'insert', { name: '键盘', purchasePrice: 200 }, null));
    page.set({ pushable: 4 });
    await vi.waitFor(() =>
      expect(page.q('my-changes-message')).toHaveProperty('value', expect.stringContaining('新增 2'))
    );
    expect(page.all('my-changes-row')).toHaveLength(3);
    page.q('my-changes-action')!.click();
    expect(page.workbench.pushWith).not.toHaveBeenCalled();
    expect(page.all('my-changes-row')).toHaveLength(4);
    page.q('my-changes-action')!.click();
    await vi.waitFor(() => expect(page.workbench.pushWith).toHaveBeenCalledOnce());
  });
});

describe('左列表右详情（AC#11、AC#12）', () => {
  it('点修改那一行：右侧列出两个字段的标签与改前→改后，这一行标为选中，不跳转；点删除那一行：列出删除前的值，显示名不是链接（AC#11）', async () => {
    const { q, all, navigate, settle } = setup();
    await settle();
    all('my-changes-row')[1].click();
    const selected = all('my-changes-row').filter(row => row.getAttribute('aria-selected') === 'true');
    expect(selected.map(row => row.dataset['recordId'])).toEqual(['a2']);
    const fields = [...q('my-changes-detail')!.querySelectorAll<HTMLElement>('[data-testid="my-changes-field"]')];
    expect(fields.map(row => [...row.children].map(cell => cell.textContent))).toEqual([
      ['名称', '显示器', '显示器 27 寸'],
      ['购入价', '1500', '1800']
    ]);
    expect(q('my-changes-detail')?.querySelector('thead')?.textContent).toBe('字段改前改后');
    expect(navigate).not.toHaveBeenCalled();
    all('my-changes-row')[2].click();
    expect(q('my-changes-open')).toBeNull();
    expect(q('my-changes-detail')?.textContent).toContain('旧分类');
    const deleted = [...q('my-changes-detail')!.querySelectorAll('[data-testid="my-changes-field"]')];
    expect(deleted.map(row => [...row.children].map(cell => cell.textContent))).toEqual([
      ['说明', '不用了', '—'],
      ['名称', '旧分类', '—']
    ]);
  });

  it('新增与修改的记录显示名是链接：点它进入记录所在的实体页并只筛出这一条（AC#12）', async () => {
    const { q, all, navigate, settle } = setup();
    await settle();
    for (const [index, id] of [
      [0, 'a1'],
      [1, 'a2']
    ] as const) {
      all('my-changes-row')[index].click();
      const link = q('my-changes-open') as HTMLAnchorElement;
      expect(link.getAttribute('href')).toMatch(/^\/entities\/assets\/Asset\?filter=/);
      const newTab = new window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
      const calls = navigate.mock.calls.length;
      link.dispatchEvent(newTab as unknown as Event);
      // 按着修饰键时交给浏览器开新标签页（ADMIN-US-291 AC#20）
      expect([newTab.defaultPrevented, navigate.mock.calls.length]).toEqual([false, calls]);
      link.click();
      const path = navigate.mock.lastCall![0];
      const filter = JSON.parse(new URLSearchParams(path.split('?')[1]).get('filter')!);
      expect(filter.rules[0]).toEqual({ field: 'id', operator: 'in', value: [id] });
    }
    // 回到页面后清单不变
    expect(all('my-changes-row')).toHaveLength(3);
  });

  it('列表行可用方向键移动并选中，回车打开；只有一行在 Tab 序列里（AC#2、AC#16）', async () => {
    const { all, settle } = setup();
    await settle();
    expect(all('my-changes-row').map(row => row.tabIndex)).toEqual([0, -1, -1]);
    all('my-changes-row')[0].focus();
    press(all('my-changes-row')[0], 'ArrowDown');
    expect(document.activeElement?.getAttribute('data-record-id')).toBe('a2');
    expect(all('my-changes-row')[1].getAttribute('aria-selected')).toBe('true');
    press(all('my-changes-row')[1], 'End');
    expect(document.activeElement?.getAttribute('data-record-id')).toBe('c1');
    expect(all('my-changes-row').map(row => row.tabIndex)).toEqual([-1, -1, 0]);
  });
});

describe('页底的推送与拉取（ADMIN-US-229 落在本页；AC#2、AC#17）', () => {
  it('与顶栏同一个判定：有待拉取时是「拉取」并显示 ↓M（要拉取几个版本），点它执行拉取；拉取完成后变为推送，推送按钮上不写还有几项修改（AC#2，2026-12-11 用户拍板）', async () => {
    const { q, commands, set, settle } = setup({ scene: { pullable: 1, pushable: 2 } });
    await settle();
    const action = q('my-changes-action')!;
    expect(action.dataset['action']).toBe('pull');
    expect(q('my-changes-pullable-count')?.textContent).toBe('1');
    // 拉取按钮上也没有 ↑N：条数看页签、顶栏与侧栏上的徽标；读屏读出的名称仍带着两个数
    expect(q('my-changes-pushable-count')).toBeNull();
    // 读屏名称里先写要拉取的数：按钮上看得见的「拉取 ↓1」要按原来的顺序出现在名称里（WCAG 2.5.3）
    expect(action.getAttribute('aria-label')).toBe('拉取：待拉取 1 个版本，待推送 2 条记录');
    action.click();
    await vi.waitFor(() => expect(commands.pull).toHaveBeenCalledOnce());
    set({ pullable: 0, round: 1 });
    expect(q('my-changes-action')?.dataset['action']).toBe('push');
    expect(q('my-changes-action')?.textContent).toBe('推送到 调整报价');
    // 读屏名称以看得见的文字开头（WCAG 2.5.3 标签在名称里，axe 的 label-content-name-mismatch），后面仍带着两个数
    expect(q('my-changes-action')?.getAttribute('aria-label')).toBe(
      '推送到 调整报价：待推送 2 条记录，待拉取 0 个版本'
    );
    expect(q('my-changes-pullable-count')).toBeNull();
    expect(q('my-changes-pushable-count')).toBeNull();
  });

  it('没有修改、也没有待拉取的版本：推送保留、可聚焦，经 aria-describedby 读出没有可推送的修改（与原因表同一条）（AC#2、AC#17）', async () => {
    const { q, workbench, settle } = setup({ scene: { pullable: 0, pushable: 0 }, entries: [] });
    await settle();
    const action = q('my-changes-action') as HTMLButtonElement;
    expect(action.dataset['action']).toBe('push');
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(action.disabled).toBe(false);
    action.focus();
    expect(document.activeElement).toBe(action);
    const reason = document.getElementById(action.getAttribute('aria-describedby')!);
    expect(reason?.textContent).toBe('没有可推送的修改。保存修改后可推送');
    expect(reason?.dataset['code']).toBe('nothing-to-push');
    action.click();
    expect(workbench.pushWith).not.toHaveBeenCalled();
    expect(q('my-changes-empty')?.textContent).toContain('没有未推送的修改');
    expect(q('my-changes-discard')).toBeNull();
  });

  it('状态刷新落在按下与松开之间不吞掉点击：推送按钮仍是原来的元素，样子照新的更新，只推送一次', async () => {
    const { q, workbench, set, settle } = setup();
    await settle();
    const action = q('my-changes-action');
    set({ running: 'check' });
    expect(q('my-changes-action')).toBe(action);
    expect(action?.getAttribute('aria-busy')).toBe('true');
    set({ running: null });
    expect(action?.hasAttribute('aria-busy')).toBe(false);
    expect(action?.querySelector('.loading')).toBeNull();
    pressAcross(q, 'my-changes-action', () => set({ checkedAt: 1 }));
    await vi.waitFor(() => expect(workbench.pushWith).toHaveBeenCalledOnce());
    expect(action?.classList.contains('[&>*]:pointer-events-none')).toBe(true);
  });

  it('按下时是「拉取」、松开时已变成「推送」（反过来也一样）：不执行没有按过的那个动作', async () => {
    const { q, workbench, commands, set, settle } = setup({ scene: { pullable: 1, pushable: 2 } });
    await settle();
    pressAcross(q, 'my-changes-action', () => set({ pullable: 0 }));
    expect(q('my-changes-action')?.dataset['action']).toBe('push');
    pressAcross(q, 'my-changes-action', () => set({ pullable: 1 }));
    expect(q('my-changes-action')?.dataset['action']).toBe('pull');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(workbench.pushWith).not.toHaveBeenCalled();
    expect(commands.pull).not.toHaveBeenCalled();
  });

  it('按下之后清单换成了新的（另一个标签页刚保存了一条）：松开时不推送没核对过的清单，再点一次才推送', async () => {
    const { q, all, workbench, controller, settle } = setup();
    await settle();
    const release = pressDown(q, 'my-changes-action');
    controller.database.branches.get('main')!.entries.push(entry('Asset', 'a3', 'insert', { name: '键盘' }, null));
    controller.task = { ...controller.task!, saved: 4 };
    controller.changed();
    await vi.waitFor(() => expect(all('my-changes-row')).toHaveLength(4));
    release();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(workbench.pushWith).not.toHaveBeenCalled();
    q('my-changes-action')!.click();
    await vi.waitFor(() => expect(workbench.pushWith).toHaveBeenCalledOnce());
    expect(workbench.pushWith.mock.calls[0][0].captured).toMatchObject({ entryCount: 4 });
  });

  it('按下时清单还没读出来：松开时才读到的清单不推送', async () => {
    const { q, workbench, settle } = setup();
    const release = pressDown(q, 'my-changes-action');
    await settle();
    release();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(workbench.pushWith).not.toHaveBeenCalled();
  });

  it('按下之后断网：按钮就地停用并读出原因，这次点击不推送；联网后停用原因撤掉', async () => {
    const { q, workbench, set, settle } = setup();
    await settle();
    const action = q('my-changes-action');
    pressAcross(q, 'my-changes-action', () => set({ online: false }));
    expect(q('my-changes-action')).toBe(action);
    expect(action?.getAttribute('aria-disabled')).toBe('true');
    expect(action?.getAttribute('aria-describedby')).toBe(q('my-changes-action-reason')?.id);
    set({ online: true });
    expect(q('my-changes-action')).toBe(action);
    expect(q('my-changes-action-reason')).toBeNull();
    for (const name of ['aria-disabled', 'aria-describedby', 'title']) expect(action?.hasAttribute(name)).toBe(false);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(workbench.pushWith).not.toHaveBeenCalled();
  });

  it('用说明框里的说明与渲染清单时的捕获位推送；推送框只有说明框、推送按钮与停用原因，没有推送前的提示与目的地说明（AC#17，2026-12-10 简化）', async () => {
    const { q, workbench, settle } = setup();
    await settle();
    expect(q('my-changes-destination')).toBeNull();
    for (const retired of ['my-changes-review', 'my-changes-batches', 'my-changes-quota-hint'])
      expect(q(retired)).toBeNull();
    const message = q('my-changes-message') as HTMLTextAreaElement;
    message.value = '调整报价';
    message.dispatchEvent(new window.Event('input') as unknown as Event);
    q('my-changes-action')!.click();
    await vi.waitFor(() => expect(workbench.pushWith).toHaveBeenCalledOnce());
    const request = workbench.pushWith.mock.calls[0][0];
    expect(request.message).toBe('调整报价');
    expect(request.captured).toMatchObject({ entryCount: 3 });
    expect(document.querySelector('[data-testid="push-confirm"]')).toBeNull();
  });

  it('清单在核对之后有变化（捕获位过期）：这一轮不算，重读清单并提示再点一次（AC#17）', async () => {
    const { q, all, workbench, controller, settle } = setup();
    await settle();
    workbench.pushWith.mockImplementationOnce(async () => {
      controller.database.branches.get('main')!.entries.push(entry('Asset', 'a3', 'insert', { name: '键盘' }, null));
      return 'stale';
    });
    q('my-changes-action')!.click();
    await vi.waitFor(() => expect(q('my-changes-stale')).not.toBeNull());
    expect(q('my-changes-stale')?.textContent).toContain('核对后再点一次推送');
    await vi.waitFor(() => expect(all('my-changes-row')).toHaveLength(4));
    // 说明没改过：跟着清单换成新的自动摘要
    expect((q('my-changes-message') as HTMLTextAreaElement).value).toBe('资产：新增 2、修改 1；分类：删除 1');
  });

  it('推送成功、修改清空之后：修改页签是空态，页底推送停用并写明没有可推送的修改（AC#17）', async () => {
    const { q, all, workbench, controller, set, settle } = setup();
    await settle();
    workbench.pushWith.mockImplementationOnce(async () => {
      controller.database.branches.get('main')!.entries.length = 0;
      return 'done';
    });
    q('my-changes-action')!.click();
    await vi.waitFor(() => expect(workbench.pushWith).toHaveBeenCalledOnce());
    set({ pushable: 0, round: 1 });
    await vi.waitFor(() => expect(all('my-changes-row')).toHaveLength(0));
    expect(q('my-changes-empty')).not.toBeNull();
    expect(q('my-changes-action')?.getAttribute('aria-disabled')).toBe('true');
    expect(q('my-changes-action-reason')?.dataset['code']).toBe('nothing-to-push');
    expect((q('my-changes-message') as HTMLTextAreaElement).value).toBe('');
  });

  it('推送进行中清单停在推送前的样子：存成版本、上传与确认之间读到的中间状态（空清单、上次未完成上传的版本）不采用；这一轮结束时一次换成最终的，不先退回「推送完了、清单还是旧的」一帧（2026-12-11 推送时界面闪烁）', async () => {
    const { q, all, controller, set, settle } = setup();
    await settle();
    const detail = q('my-changes-detail')!;
    const paint = detail.replaceChildren.bind(detail);
    const painted: string[] = [];
    // 右栏每次重绘时记下此刻页面上看得见的：清单的行数（含「未完成上传的版本」）与推送按钮是不是转着圈
    vi.spyOn(detail, 'replaceChildren').mockImplementation((...nodes) => {
      const busy = q('my-changes-action')?.getAttribute('aria-busy') === 'true';
      painted.push(
        `${all('my-changes-row').length}${q('my-changes-unfinished') ? '+未完成' : ''}|${busy ? '推送中' : '空闲'}`
      );
      paint(...nodes);
    });
    set({ running: 'push' });
    // 存成版本：工作树清空，本机记下的未推送版本数还没跟上，读到的是空清单
    const saved = controller.database.branches.get('main')!.entries.splice(0);
    controller.task = { ...controller.task!, saved: 0 };
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 20));
    // 版本记下之后：读到的是「上次未完成上传的版本」
    const exportCommits = vi
      .spyOn(controller.database.tree, 'exportCommits')
      .mockResolvedValue({ branchId: 'main', headCommitId: 'v-unsent', commits: [unsentCommit(saved)] });
    controller.task = { ...controller.task!, unpushed: 1 };
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(all('my-changes-row')).toHaveLength(3);
    expect(q('my-changes-unfinished')).toBeNull();
    // 上传确认之后推送结束：清单与按钮一次换成最终的
    exportCommits.mockResolvedValue({ branchId: 'main', headCommitId: 'pushed-head', commits: [] });
    controller.task = { ...controller.task!, unpushed: 0, remoteHead: 'pushed-head' };
    set({ running: null, pushable: 0, round: 1 });
    await vi.waitFor(() => expect(all('my-changes-row')).toHaveLength(0));
    expect(painted.filter((state, index) => state !== painted[index - 1])).toEqual(['3|推送中', '0|空闲']);
  });

  it('推送失败（存成了版本、上传没成）：这一轮结束时照样读一次最终的清单，「上次未完成上传的版本」这时才出现，可以重试（2026-12-11 推送时界面闪烁）', async () => {
    const { q, all, controller, set, settle } = setup();
    await settle();
    set({ running: 'push' });
    const saved = controller.database.branches.get('main')!.entries.splice(0);
    vi.spyOn(controller.database.tree, 'exportCommits').mockResolvedValue({
      branchId: 'main',
      headCommitId: 'v-unsent',
      commits: [unsentCommit(saved)]
    });
    controller.task = { ...controller.task!, saved: 0, unpushed: 1 };
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(q('my-changes-unfinished')).toBeNull();
    set({ running: null, round: 1 });
    await vi.waitFor(() => expect(q('my-changes-unfinished')).not.toBeNull());
    expect(all('my-changes-row')).toHaveLength(3);
    expect(q('my-changes-retry')).not.toBeNull();
  });

  it('推送进行中才打开本页：还没有可停留的清单，照常读出来，不停在「读取中」；之后的变化才停住', async () => {
    const { all, controller, set, settle } = setup({ scene: { running: 'push' } });
    await settle();
    expect(all('my-changes-row')).toHaveLength(3);
    controller.database.branches.get('main')!.entries.length = 0;
    controller.task = { ...controller.task!, saved: 0 };
    controller.changed();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(all('my-changes-row')).toHaveLength(3);
    set({ running: null, pushable: 0, round: 1 });
    await vi.waitFor(() => expect(all('my-changes-row')).toHaveLength(0));
  });
});

describe('照 GitHub Desktop 的一页（2026-12-08）', () => {
  it('左栏是页签、筛选栏与列表，底部是推送框，没有「N 项修改」表头（2026-12-11 用户拍板）；宽屏默认选中第一行，右栏是它的字段差异；按钮写「推送到 〈分支〉」', async () => {
    const { q, all, settle } = setup();
    await settle();
    const sidebar = q('my-changes-sidebar')!;
    expect(sidebar.querySelector('[role="tablist"]')).not.toBeNull();
    expect(sidebar.contains(q('my-changes-filter'))).toBe(true);
    // 清单上面就是筛选栏，中间没有「N 项修改」一行；条数看页签上的徽标
    expect(q('my-changes-count')).toBeNull();
    expect(sidebar.textContent).not.toContain('3 项修改');
    expect(q('my-changes-filter')!.closest('label')!.parentElement!.nextElementSibling).toBe(
      q('my-changes-sidebar-list')
    );
    expect(sidebar.contains(q('my-changes-footer'))).toBe(true);
    // 列表不撑满左栏（收缩包裹、内部滚动）：提交没几条时推送框紧贴内容，多时封顶到底、列表内滚
    expect(q('my-changes-sidebar-list')?.className).toContain('shrink');
    expect(q('my-changes-sidebar-list')?.className).not.toContain('flex-1');
    expect(all('my-changes-row')[0].getAttribute('aria-selected')).toBe('true');
    expect(q('my-changes-detail')?.querySelectorAll('[data-testid="my-changes-field"]').length).toBeGreaterThan(0);
    expect(q('my-changes-action')?.textContent).toContain('推送到 调整报价');
    // 行上的状态是方块图标，读屏读出状态词
    expect(all('my-changes-row').map(row => row.querySelector('[data-operation]')?.textContent)).toEqual([
      '新增',
      '修改',
      '删除'
    ]);
  });

  it('筛选框按显示名过滤列表，过滤后输入框不重建（焦点与输入都在）；没有匹配时写明', async () => {
    const { q, all, settle } = setup();
    await settle();
    const filter = q('my-changes-filter') as HTMLInputElement;
    filter.value = '显示器';
    filter.dispatchEvent(new window.Event('input') as unknown as Event);
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a2']);
    expect(q('my-changes-filter')).toBe(filter);
    filter.value = '没有这条';
    filter.dispatchEvent(new window.Event('input') as unknown as Event);
    expect(all('my-changes-row')).toHaveLength(0);
    expect(q('my-changes-list')?.textContent).toContain('没有符合筛选的修改');
  });

  it('筛选框每输入一个字重绘一次，左栏的子元素不被摘下再插回：输入框的焦点与光标留在原处，可以连续输入（2026-12-10：筛选一次只能输入一个字就失焦）', async () => {
    const { q, all, settle, set } = setup();
    await settle();
    const sidebar = q('my-changes-sidebar')!;
    const moved = vi.spyOn(sidebar, 'replaceChildren');
    const filter = q('my-changes-filter') as HTMLInputElement;
    filter.focus();
    for (const text of ['显', '显示', '显示器']) {
      filter.value = text;
      filter.dispatchEvent(new window.Event('input') as unknown as Event);
      expect(document.activeElement).toBe(filter);
    }
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a2']);
    // 别处触发的重绘（内核快照变了）同样不摘下左栏的子元素：说明框与筛选框都不丢焦点
    set({ round: 1 });
    await settle();
    expect(moved).not.toHaveBeenCalled();
    expect(q('my-changes-filter')).toBe(filter);
    expect(sidebar.contains(filter)).toBe(true);
    expect(sidebar.contains(q('my-changes-message'))).toBe(true);
  });

  it('筛选栏：筛选框右边依次是「放弃修改」与树形 / 列表切换（排在最后一个），同高的图标按钮；没有导出修改清单的下载按钮（2026-12-10、2026-12-11 用户拍板）', async () => {
    const { q, settle } = setup();
    await settle();
    const filter = q('my-changes-filter')!;
    const discard = q('my-changes-discard')!;
    const viewMode = q('my-changes-view-mode')!;
    // 与筛选框在同一条筛选栏里（筛选框所在的 label 之外、同一个父元素下），按顺序排在筛选框之后
    const bar = filter.closest('label')!.parentElement!;
    expect(bar.contains(discard)).toBe(true);
    expect(bar.contains(viewMode)).toBe(true);
    expect(filter.compareDocumentPosition(discard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(discard.compareDocumentPosition(viewMode) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(discard.getAttribute('aria-label')).toBe('放弃修改');
    expect(viewMode.getAttribute('aria-label')).toBe('以列表形式查看');
    // 宽屏时筛选栏里只有这两个按钮：「隐藏相同项」在右栏顶部；也没有导出
    expect([...bar.querySelectorAll('button')].map(node => node.dataset['testid'])).toEqual([
      'my-changes-discard',
      'my-changes-view-mode'
    ]);
    expect(bar.contains(q('my-changes-hide-same'))).toBe(false);
    expect(q('unpushed-export')).toBeNull();
    // 两个图标按钮同一个尺寸（与筛选框同高）
    expect(discard.className).toContain('btn-sm');
    expect(viewMode.className).toContain('btn-sm');
  });

  it('没有未推送的修改：右栏是大标题与建议的下一步（有待拉取时拉取、打开概览、打开分支页），推送框照常在左栏底部', async () => {
    const { q, settle, navigate, commands } = setup({ entries: [], scene: { pushable: 0, pullable: 2 } });
    await settle();
    const empty = q('my-changes-empty')!;
    expect(empty.textContent).toContain('没有未推送的修改');
    expect(q('my-changes-suggest-pull')?.closest('article')?.textContent).toContain('拉取 2 个版本');
    q('my-changes-suggest-pull')!.click();
    await vi.waitFor(() => expect(commands.pull).toHaveBeenCalledOnce());
    q('my-changes-suggest-browse')!.click();
    expect(navigate).toHaveBeenLastCalledWith('/dashboard');
    q('my-changes-suggest-branches')!.click();
    expect(navigate).toHaveBeenLastCalledWith('/branches');
    expect(q('my-changes-footer')).not.toBeNull();
  });

  it('历史页签的地址带要定位的版本：不在列表里的版本照样按标识显示详情并写明；浏览器前进后退换了版本时跟着换', async () => {
    expect(myChangesPath('history', 'v9')).toBe('/my-changes/history?version=v9');
    expect(myChangesVersionOf('?version=v9')).toBe('v9');
    expect(myChangesVersionOf('')).toBeNull();
    window.history.replaceState(null, '', '/my-changes/history?version=m1');
    const page = setup({
      entries: [],
      controller: controller => {
        controller.mainHead = 'm2';
        controller.task = {
          context: { taskId: 'trunk' },
          remoteHead: 'm2',
          unpushed: 0,
          saved: 0,
          nameSource: 'unnamed'
        };
        // 两个版本的内容按摘要兜底可读（地址按标识打开时用）
        controller.versions.set('seed', [version('m2', 'merge', 'Merge 乙'), version('m1', 'merge', 'Merge 甲')]);
      }
    });
    await vi.waitFor(() => expect(page.q('history-detail')?.dataset['versionId']).toBe('m1'));
    await vi.waitFor(() => expect(page.q('history-outside')?.textContent).toBe('这个版本不在当前分支的历史里'));
    expect(page.all('history-row')).toHaveLength(0);
    expect(page.all('my-changes-history-group')).toHaveLength(0);
    window.history.replaceState(null, '', '/my-changes/history?version=m2');
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    await vi.waitFor(() => expect(page.q('history-detail')?.dataset['versionId']).toBe('m2'));
  });

  it('站内跳转只换了查询（经路由桥，不发 popstate）：历史页签上点侧栏「我的修改」回到修改页签，再点历史页签照常写进地址；带 version 的站内地址选中那个版本（不在列表里的照常显示详情）；离开本页的地址不动页签', async () => {
    window.history.replaceState(null, '', '/my-changes/history');
    const page = setup({
      route: true,
      entries: [],
      controller: controller => {
        controller.mainHead = 'm2';
        controller.task = {
          context: { taskId: 'trunk' },
          remoteHead: 'm2',
          unpushed: 0,
          saved: 0,
          nameSource: 'unnamed'
        };
        // 两个版本的内容按摘要兜底可读（地址按标识打开时用）
        controller.versions.set('seed', [version('m2', 'merge', 'Merge 乙'), version('m1', 'merge', 'Merge 甲')]);
      }
    });
    await vi.waitFor(() => expect(page.host.textContent).toContain('选一个版本，查看它改了哪些记录'));
    // 侧栏的「我的修改」链接：地址回到 /my-changes（分区 my-changes 是修改页签）
    page.go('my-changes', '');
    await vi.waitFor(() => expect(page.q('my-changes')?.dataset['tab']).toBe('changes'));
    const history = page.all('my-changes-tab').find(tab => tab.dataset['tab'] === 'history')!;
    expect(history.getAttribute('aria-selected')).toBe('false');
    history.click();
    expect(page.selectTab).toHaveBeenLastCalledWith('history');
    // 站内地址带要定位的版本（例如审计的合并追溯、变更请求页的版本行）：/my-changes/history?version=m1
    page.go('history', '?version=m1');
    await vi.waitFor(() => expect(page.q('history-detail')?.dataset['versionId']).toBe('m1'));
    expect(page.q('my-changes')?.dataset['tab']).toBe('history');
    await vi.waitFor(() => expect(page.q('history-outside')?.textContent).toBe('这个版本不在当前分支的历史里'));
    // 再换一个版本：详情跟着换
    page.go('history', '?version=m2');
    await vi.waitFor(() => expect(page.q('history-detail')?.dataset['versionId']).toBe('m2'));
    // 已经离开本页（卸载之前路由桥还会通知一次）：页签与选中的版本不动
    page.go('audit', '?category=branches');
    expect(page.q('my-changes')?.dataset['tab']).toBe('history');
    expect(page.q('history-detail')?.dataset['versionId']).toBe('m2');
    page.dispose();
    expect(page.routeListeners.size).toBe(0);
  });
});

describe('页签（AC#2）', () => {
  it('role="tablist"，左右方向键切换；当前页签交给地址（路径：/my-changes 是修改、/my-changes/history 是历史，2026-12-11 起不再用查询参数 tab），按地址打开历史页签', async () => {
    const { q, all, selectTab, settle } = setup();
    await settle();
    const changes = all('my-changes-tab')[0];
    changes.focus();
    press(changes, 'ArrowRight');
    expect(selectTab).toHaveBeenCalledWith('history');
    expect(q('my-changes')?.dataset['tab']).toBe('history');
    expect(document.activeElement?.getAttribute('data-tab')).toBe('history');
    expect(q('history-page')).not.toBeNull();
    expect(myChangesPath('history')).toBe('/my-changes/history');
    expect(myChangesPath('changes')).toBe('/my-changes');
    expect(myChangesTabOf('/my-changes/history')).toBe('history');
    expect(myChangesTabOf('/my-changes/history/')).toBe('history');
    expect(myChangesTabOf('/my-changes')).toBe('changes');
    expect(myChangesTabOf('')).toBe('changes');
    window.history.replaceState(null, '', '/my-changes/history');
    const reopened = setup();
    expect(reopened.q('my-changes')?.dataset['tab']).toBe('history');
  });
  it('状态刷新落在按下与松开之间不吞掉点击：页签仍是原来的元素，只更新计数与选中状态（merge-to-main.spec.ts react-en：合并后点「历史」地址没变）', async () => {
    const { q, all, set, selectTab, settle } = setup();
    await settle();
    const before = all('my-changes-tab');
    const historyTab = () => all('my-changes-tab').find(tab => tab.dataset['tab'] === 'history');
    pressAcross(historyTab, '历史页签', () => set({ online: false, pullable: 3 }));
    expect(selectTab.mock.calls).toEqual([['history']]);
    expect(q('my-changes')?.dataset['tab']).toBe('history');
    expect(all('my-changes-tab')).toEqual(before);
    expect(before.map(tab => [tab.getAttribute('aria-selected'), tab.tabIndex])).toEqual([
      ['false', -1],
      ['true', 0]
    ]);
    expect(historyTab()?.querySelector('.badge')?.textContent).toBe('3');
    expect(before.every(tab => tab.classList.contains('[&>*]:pointer-events-none'))).toBe(true);
  });
  it('有焦点的页签在状态刷新之后仍有焦点，中途不失去', async () => {
    const { all, set, settle } = setup();
    await settle();
    const changes = all('my-changes-tab')[0];
    changes.focus();
    const blurred = vi.fn();
    changes.addEventListener('blur', blurred);
    set({ online: false, pullable: 2 });
    expect(document.activeElement).toBe(changes);
    expect(blurred).not.toHaveBeenCalled();
  });
});

describe('页签从地址的路径读：长串斜杠不回溯（CodeQL js/polynomial-redos）', () => {
  it('三万个斜杠后跟一个别的字符也在毫秒内认出是修改页签', () => {
    const started = performance.now();
    expect(myChangesTabOf(`${'/'.repeat(30_000)}x`)).toBe('changes');
    expect(performance.now() - started).toBeLessThan(300);
  });
});

describe('历史页签：待拉取与最近活动（AC#5、AC#7）', () => {
  it('待拉取分主干与当前分支两组：主干写「合并：〈标题〉」并标合并人，没有英文前缀；分支版本标作者；组上写数量、不写上次检查时间；点一行详情显示说明、人物与时间（AC#5）', async () => {
    const { q, all, settle } = setup({
      tab: 'history',
      scene: { pullable: 3, pushable: 0 },
      entries: [],
      controller: controller => {
        controller.mainHead = 'local-main';
        controller.snapshot = {
          head: 'main-head',
          tasks: [{ id: 'task-1', head: 'remote-new' }],
          members: [
            { id: 'u2', email: 'merger@example.com' },
            { id: 'u1', email: 'u1@example.com' }
          ]
        };
        controller.versions.set('main-head..local-main', [
          version('m2', 'merge', 'Merge 调整报价'),
          version('m1', 'merge', 'Merge 新增分类')
        ]);
        controller.versions.set('remote-new..remote-head', [version('b1', 'normal', '另一台设备上的修改', 'u1')]);
      }
    });
    await vi.waitFor(() => expect(all('my-changes-incoming-row')).toHaveLength(3));
    await settle();
    const rows = all('my-changes-incoming-row');
    expect(rows.map(row => [row.dataset['group'], row.dataset['versionId']])).toEqual([
      ['main', 'm2'],
      ['main', 'm1'],
      ['branch', 'b1']
    ]);
    expect(rows[0].textContent).toContain('合并：调整报价');
    expect(rows[0].textContent).toContain('合并人：merger@example.com');
    expect(rows[0].textContent).not.toContain('Merge');
    expect(rows[2].textContent).toContain('作者：u1@example.com');
    expect(q('my-changes-incoming-count')?.textContent).toBe('3');
    expect(q('my-changes-incoming-checked-at')).toBeNull();
    rows[2].click();
    const detail = q('my-changes-detail')!;
    expect(detail.textContent).toContain('另一台设备上的修改');
    expect(detail.textContent).toContain('作者');
    expect(detail.textContent).toContain('u1@example.com');
    expect(detail.querySelector('code')?.title).toBe('b1');
  });

  it('从审计等处按标识跳来的版本（不在列表里）：照常显示详情并写明不在当前分支的历史里；本机主干头的版本恢复入口停用，合并版本可以查看变更请求（ADMIN-US-258）', async () => {
    window.history.replaceState(null, '', '/my-changes/history?version=m1');
    const { q, all, settle } = setup({
      tab: 'history',
      scene: { pullable: 0, pushable: 0 },
      entries: [],
      controller: controller => {
        controller.mainHead = 'm1';
        controller.snapshot = { head: 'm3', tasks: [], members: [{ id: 'u2', email: 'merger@example.com' }] };
        controller.contents.set('m1', {
          ...version('m1', 'merge', 'Merge 丙'),
          candidateId: 'k1',
          changes: [],
          records: {}
        });
      }
    });
    await settle();
    await vi.waitFor(() => expect(q('history-detail')?.dataset['versionId']).toBe('m1'));
    const detail = q('my-changes-detail')!;
    expect(detail.textContent).toContain('合并：丙');
    expect(detail.querySelector('code')?.title).toBe('m1');
    await vi.waitFor(() => expect(q('history-outside')?.textContent).toBe('这个版本不在当前分支的历史里'));
    expect(all('my-changes-history-group')).toHaveLength(0);
    expect(all('history-row')).toHaveLength(0);
    // 本机主干头那个版本的恢复入口停用（这就是最新版本）；合并版本可以查看变更请求
    expect(q('history-restore')?.dataset['disabledReason']).toBe('latest');
    expect(q('history-open-request')).not.toBeNull();
  });

  it('已同步时默认选中最新版本，点旧版本查看详情，切换分支后跟随新分支', async () => {
    const page = setup({
      tab: 'history',
      scene: { pullable: 0 },
      controller: controller => {
        controller.histories.set('main', {
          commits: [version('m2', 'merge', 'Merge 乙'), version('m1', 'merge', 'Merge 甲')],
          hasEarlier: false
        });
      }
    });
    await page.settle();
    expect(page.q('my-changes-incoming')).toBeNull();
    expect(page.q('history-detail')?.dataset['versionId']).toBe('m2');
    page.all('history-row')[1].click();
    expect(page.q('history-detail')?.dataset['versionId']).toBe('m1');
    expect(page.q('history-outside')).toBeNull();
    page.controller.task = { ...page.controller.task!, context: { taskId: 'task-2' } };
    page.controller.histories.set('branch', { commits: [version('x1', 'normal', '分支修改')], hasEarlier: false });
    page.controller.changed();
    await page.settle();
    expect(page.q('history-detail')?.dataset['versionId']).toBe('x1');
  });

  it('没有待拉取的版本和历史时提示当前分支还没有版本（AC#5）', async () => {
    const { q, settle } = setup({ tab: 'history', scene: { pullable: 0 } });
    await settle();
    expect(q('my-changes-up-to-date')).toBeNull();
    expect(q('my-changes-incoming')).toBeNull();
    expect(q('history-empty')?.textContent).toBe('这条分支还没有版本');
  });
});

describe('虚拟滚动与分批载入（AC#7）', () => {
  /** 一千条新增：同一实体，记录标识补零到四位，窗口里的行按标识就能认出是第几条。 */
  const thousand = () =>
    Array.from({ length: 1000 }, (_, index) =>
      entry('Asset', `a${String(index).padStart(4, '0')}`, 'insert', { name: `资产 ${index}` }, null)
    );
  /** 给左栏的列表区装上排版：视口 320px、列表紧贴列表区的顶边（上面没有表头）；列表元素的位置随滚动变。happy-dom 没有排版，几何量由用例给。 */
  const layOut = (q: (testid: string) => HTMLElement | null) => {
    const scroller = q('my-changes-sidebar-list')!;
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 320 });
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1001 * 32 });
    scroller.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
    const original = window.HTMLElement.prototype.getBoundingClientRect;
    window.HTMLElement.prototype.getBoundingClientRect = function () {
      return this.dataset['testid'] === 'my-changes-list' ?
          new window.DOMRect(0, -scroller.scrollTop)
        : original.call(this);
    };
    return {
      scroller,
      scrollTo(top: number) {
        scroller.scrollTop = top;
        scroller.dispatchEvent(new window.Event('scroll') as unknown as Event);
      },
      restore() {
        window.HTMLElement.prototype.getBoundingClientRect = original;
      }
    };
  };

  it('同一实体 1000 条修改：只渲染视口附近的行，文件夹仍写 1000，列表撑出全部行的高度，没有「继续载入」；滚动时窗口跟着走（2026-12-10 起虚拟滚动取代分批载入）', async () => {
    const { q, all, set, settle } = setup({ entries: thousand(), scene: { pushable: 1000 } });
    await settle();
    // 没有排版时视口按 960px 算：窗口里是几十行，不是一千行
    expect(all('my-changes-row').length).toBeGreaterThan(20);
    expect(all('my-changes-row').length).toBeLessThan(60);
    expect(q('my-changes-folder')?.textContent).toBe('资产（1000）');
    // 一个文件夹加一千条记录，每行 32px
    expect(q('my-changes-list')?.style.height).toBe(`${1001 * 32}px`);
    expect(q('my-changes-load-more')).toBeNull();
    const lay = layOut(q);
    try {
      set({ round: 1 });
      await settle();
      lay.scrollTo(3200);
      const ids = all('my-changes-row').map(row => row.dataset['recordId']!);
      // 滚动位置 3200：视口顶边在列表内 3200px，窗口是节点 94 到 116，即记录 a0093 到 a0115；选中的第一条一直留在文档里
      expect(ids[0]).toBe('a0000');
      expect(ids.slice(1)).toEqual(Array.from({ length: 23 }, (_, index) => `a${String(93 + index).padStart(4, '0')}`));
      expect(all('my-changes-row').find(row => row.dataset['recordId'] === 'a0050')).toBeUndefined();
    } finally {
      lay.restore();
    }
  });

  it('键盘走到很远的一行（End）：那一行被滚进视口并拿到焦点，选中它；窗口外的行不在文档里', async () => {
    const { q, all, settle } = setup({ entries: thousand(), scene: { pushable: 1000 } });
    await settle();
    const lay = layOut(q);
    try {
      all('my-changes-row')[0].focus();
      press(all('my-changes-row')[0], 'End');
      await vi.waitFor(() => expect(document.activeElement?.getAttribute('data-record-id')).toBe('a0999'));
      expect(
        all('my-changes-row')
          .find(row => row.dataset['recordId'] === 'a0999')
          ?.getAttribute('aria-selected')
      ).toBe('true');
      expect(all('my-changes-row').length).toBeLessThan(60);
      expect(lay.scroller.scrollTop).toBeGreaterThan(30000);
    } finally {
      lay.restore();
    }
  });

  it('用例可经测试时限 my-changes-overscan 调小视口外多渲染的行数（生产是 6）：浏览器用例用几条修改就能看到窗口', async () => {
    const normal = setup({ entries: thousand(), scene: { pushable: 1000 } });
    await normal.settle();
    const rendered = normal.all('my-changes-row').length;
    normal.dispose();
    document.body.replaceChildren();
    Object.assign(globalThis, { [testPointsKey]: { 'my-changes-overscan': 1 } });
    try {
      const small = setup({ entries: thousand(), scene: { pushable: 1000 } });
      await small.settle();
      // 窗口在列表顶部：只有下方有多渲染的行，少渲染 6 − 1 = 5 行
      expect(small.all('my-changes-row').length).toBe(rendered - 5);
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
  });

  it('待拉取 120 个：首批 100 行并写明另有 20 个更早的版本，继续载入往前读，之后 120 行', async () => {
    const versions = Array.from({ length: 120 }, (_, index) => version(`m${index}`, 'merge', `Merge 标题 ${index}`));
    const { q, all, controller, settle } = setup({
      tab: 'history',
      scene: { pullable: 120, pushable: 0 },
      entries: [],
      controller: fake => {
        fake.mainHead = 'local-main';
        fake.versions.set('main-head..local-main', versions);
      }
    });
    await vi.waitFor(() => expect(all('my-changes-incoming-row')).toHaveLength(100));
    await settle();
    expect(q('my-changes-incoming')?.textContent).toContain('另有 20 个更早的版本');
    const more = q('my-changes-load-more')!;
    expect(more.dataset['list']).toBe('incoming');
    more.click();
    await vi.waitFor(() => expect(all('my-changes-incoming-row')).toHaveLength(120));
    expect(controller.history.mock.lastCall?.[2]).toEqual({ before: 'm99', limit: 100 });
    expect(q('my-changes-load-more')).toBeNull();
  });

  it('用例可经测试时限 my-changes-page-size 调小待拉取每批的版本数（浏览器用例按比例复验 AC#7）：修改清单是虚拟滚动，不受它影响', async () => {
    Object.assign(globalThis, { [testPointsKey]: { 'my-changes-page-size': 2 } });
    try {
      const entries = Array.from({ length: 3 }, (_, index) =>
        entry('Asset', `a${index}`, 'insert', { name: `资产 ${index}` }, null)
      );
      const { q, all, settle } = setup({ entries, scene: { pushable: 3 } });
      await settle();
      expect(all('my-changes-row')).toHaveLength(3);
      expect(q('my-changes-load-more')).toBeNull();
      document.body.replaceChildren();
      const versions = Array.from({ length: 3 }, (_, index) => version(`m${index}`, 'merge', `Merge 标题 ${index}`));
      const history = setup({
        tab: 'history',
        scene: { pullable: 3, pushable: 0 },
        entries: [],
        controller: fake => {
          fake.mainHead = 'local-main';
          fake.versions.set('main-head..local-main', versions);
        }
      });
      await vi.waitFor(() => expect(history.all('my-changes-incoming-row')).toHaveLength(2));
      expect(history.q('my-changes-incoming')?.textContent).toContain('另有 1 个更早的版本');
      expect(history.controller.history.mock.lastCall?.[2]).toEqual({ limit: 2 });
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
  });
});

describe('修改清单：树形与列表、隐藏相同项（2026-12-10）', () => {
  /** 在三条修改之外多一条「改回了原值」的修改：折叠之后没有字段差异（相同项）。 */
  const withSame = () => [...threeChanges(), entry('Asset', 'a9', 'update', { name: '同名' }, { name: '同名' })];
  const focusKey = () => document.activeElement?.getAttribute('data-focus-key');
  /** 平台真实的单元：每次保存都带着这一刻的 updatedAt；名称改了又改回，业务字段没有差异，只剩 updatedAt 在变。 */
  const editedBack = () => [
    entry(
      'Asset',
      'a9',
      'update',
      { name: '乙', updatedAt: '2026-12-10T08:00:00Z' },
      { name: '甲', updatedAt: '2026-12-09T08:00:00Z' }
    ),
    entry(
      'Asset',
      'a9',
      'update',
      { name: '甲', updatedAt: '2026-12-10T08:05:00Z' },
      { name: '乙', updatedAt: '2026-12-10T08:00:00Z' }
    )
  ];

  it('树形：每个实体一个文件夹，点文件夹收起或展开它下面的记录；文件夹写的是这个实体全部的条数，不随筛选变', async () => {
    const { q, all, settle } = setup();
    await settle();
    const asset = all('my-changes-folder')[0];
    asset.click();
    expect(all('my-changes-folder')[0].getAttribute('aria-expanded')).toBe('false');
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['c1']);
    // 光标落在刚点的文件夹上；选中的记录仍是选中的，右栏不变
    expect(focusKey()).toBe('folder:Asset');
    expect(q('my-changes-detail')?.textContent).toContain('笔记本');
    all('my-changes-folder')[0].click();
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a1', 'a2', 'c1']);
    const filter = q('my-changes-filter') as HTMLInputElement;
    filter.value = '显示器';
    filter.dispatchEvent(new window.Event('input') as unknown as Event);
    expect(all('my-changes-folder').map(folder => folder.textContent)).toEqual(['资产（2）']);
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a2']);
  });

  it('树形的键盘：下一个节点可以是文件夹（只移光标、不换选中）；→ 展开、← 折叠或回到所在的文件夹；回车展开收起文件夹、打开记录', async () => {
    const { q, all, settle } = setup();
    await settle();
    // 点 a2：选中它，焦点也在它身上
    all('my-changes-row')[1].click();
    expect(document.activeElement?.getAttribute('data-record-id')).toBe('a2');
    press(document.activeElement as HTMLElement, 'ArrowDown');
    expect(focusKey()).toBe('folder:AssetCategory');
    // 选中的还是 a2：右栏不变，a2 仍是唯一选中的行
    expect(
      all('my-changes-row')
        .filter(row => row.getAttribute('aria-selected') === 'true')
        .map(row => row.dataset['recordId'])
    ).toEqual(['a2']);
    expect(q('my-changes-detail')?.textContent).toContain('显示器 27 寸');
    // 展开着的文件夹按 ←：收起；再按 →：展开；展开着再按 →：走到它的第一条记录
    press(document.activeElement as HTMLElement, 'ArrowLeft');
    expect(q('my-changes-folder') && all('my-changes-folder')[1].getAttribute('aria-expanded')).toBe('false');
    press(document.activeElement as HTMLElement, 'ArrowRight');
    expect(all('my-changes-folder')[1].getAttribute('aria-expanded')).toBe('true');
    press(document.activeElement as HTMLElement, 'ArrowRight');
    expect(document.activeElement?.getAttribute('data-record-id')).toBe('c1');
    // 记录上按 ←：回到它所在的文件夹；回车：文件夹收起
    press(document.activeElement as HTMLElement, 'ArrowLeft');
    expect(focusKey()).toBe('folder:AssetCategory');
    press(document.activeElement as HTMLElement, 'Enter');
    expect(all('my-changes-folder')[1].getAttribute('aria-expanded')).toBe('false');
    // 回车打开记录：窄屏才进入详情，宽屏只是选中
    press(document.activeElement as HTMLElement, 'Home');
    press(document.activeElement as HTMLElement, 'ArrowDown');
    press(document.activeElement as HTMLElement, 'Enter');
    expect(document.activeElement?.getAttribute('data-record-id')).toBe('a1');
  });

  it('切到列表视图：不再有文件夹，记录平铺，每行写实体名；按钮写的是点了之后的视图；选择记在本机，重新挂载仍是列表', async () => {
    const first = setup();
    await first.settle();
    expect(first.q('my-changes-view-mode')?.getAttribute('aria-label')).toBe('以列表形式查看');
    first.q('my-changes-view-mode')!.click();
    expect(first.q('my-changes-view-mode')?.getAttribute('aria-label')).toBe('以树形查看');
    expect(first.q('my-changes-view-mode')?.dataset['mode']).toBe('list');
    expect(first.all('my-changes-folder')).toHaveLength(0);
    expect(first.q('my-changes-list')?.getAttribute('role')).toBe('listbox');
    expect(first.all('my-changes-row').map(row => [row.getAttribute('role'), row.textContent])).toEqual([
      ['option', '笔记本资产新增'],
      ['option', '显示器 27 寸资产修改'],
      ['option', '旧分类分类删除']
    ]);
    expect(window.localStorage.getItem('rx-admin.my-changes.view')).toBe('list');
    // 列表里上下方向键直接在记录之间走
    first.all('my-changes-row')[0].focus();
    press(first.all('my-changes-row')[0], 'ArrowDown');
    expect(document.activeElement?.getAttribute('data-record-id')).toBe('a2');
    first.dispose();
    document.body.replaceChildren();
    const second = setup();
    await second.settle();
    expect(second.q('my-changes-view-mode')?.dataset['mode']).toBe('list');
    expect(second.all('my-changes-folder')).toHaveLength(0);
    second.q('my-changes-view-mode')!.click();
    expect(second.all('my-changes-folder')).toHaveLength(2);
    expect(window.localStorage.getItem('rx-admin.my-changes.view')).toBe('tree');
  });

  /** 「隐藏相同项」开关（ui-sdk 的 Switch，`role="switch"`）。 */
  const switchOf = (page: { q: (testid: string) => HTMLElement | null }) =>
    page.q('my-changes-hide-same') as CheckControl;
  /** 开关是 ui-sdk 元素：点一下之后勾选状态与随之而来的 change 事件异步到达，等一个定时任务。 */
  const tick = () => new Promise<void>(resolve => setTimeout(resolve, 20));
  /** 点开关：先等 ui-sdk 绑定好（绑定之前的点击没有效果），再点，再等 change 到达。 */
  const flip = async (get: () => HTMLElement | null) => {
    await vi.waitFor(() => expect(get()!.hasAttribute('role')).toBe(true));
    get()!.click();
    await tick();
  };

  it('隐藏相同项：把修改了却没有字段差异的记录收起，文件夹上的总数不变，清单底下写明收起了几项；选中的行被收起时右栏换到第一行；记在本机', async () => {
    const first = setup({ entries: withSame(), scene: { pushable: 4 } });
    await first.settle();
    await vi.waitFor(() => expect(switchOf(first).checked).toBe(false));
    expect(first.all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a1', 'a2', 'a9', 'c1']);
    expect(first.q('my-changes-hidden-note')).toBeNull();
    // 先选中那条相同项：它没有字段差异
    first.all('my-changes-row')[2].click();
    expect(first.q('my-changes-detail')?.textContent).toContain('没有字段差异');
    await flip(() => first.q('my-changes-hide-same'));
    await vi.waitFor(() => expect(switchOf(first).checked).toBe(true));
    expect(first.all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a1', 'a2', 'c1']);
    expect(first.q('my-changes-hidden-note')?.textContent).toBe('已隐藏 1 项相同的修改');
    // 文件夹仍写这个实体全部的条数（与侧栏徽标同口径）
    expect(first.all('my-changes-folder').map(folder => folder.textContent)).toEqual(['资产（3）', '分类（1）']);
    expect(first.all('my-changes-row')[0].getAttribute('aria-selected')).toBe('true');
    expect(first.q('my-changes-detail')?.textContent).toContain('笔记本');
    expect(window.localStorage.getItem('rx-admin.my-changes.hide-same')).toBe('1');
    first.dispose();
    document.body.replaceChildren();
    const second = setup({ entries: withSame(), scene: { pushable: 4 } });
    await second.settle();
    await vi.waitFor(() => expect(switchOf(second).checked).toBe(true));
    expect(second.all('my-changes-row')).toHaveLength(3);
    await flip(() => second.q('my-changes-hide-same'));
    expect(second.all('my-changes-row')).toHaveLength(4);
    expect(second.q('my-changes-hidden-note')).toBeNull();
    expect(window.localStorage.getItem('rx-admin.my-changes.hide-same')).toBe('0');
  });

  it('隐藏相同项认的是业务字段：平台的修改单元带着 updatedAt，名称改了又改回之后只剩系统字段在变，详情写没有字段差异、开关也能收起它', async () => {
    const { q, all, settle } = setup({ entries: [...threeChanges(), ...editedBack()], scene: { pushable: 4 } });
    await settle();
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a1', 'a2', 'a9', 'c1']);
    all('my-changes-row')[2].click();
    expect(q('my-changes-detail')?.textContent).toContain('没有字段差异');
    await flip(() => q('my-changes-hide-same'));
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a1', 'a2', 'c1']);
    expect(q('my-changes-hidden-note')?.textContent).toBe('已隐藏 1 项相同的修改');
    // 有业务字段差异的修改（a2）不会被当成相同项；文件夹上仍是这个实体全部的条数
    expect(all('my-changes-folder').map(folder => folder.textContent)).toEqual(['资产（3）', '分类（1）']);
  });

  it('隐藏相同项之后没有要显示的修改：写明有几项被收起；有筛选时仍写没有符合筛选的修改', async () => {
    const { q, all, settle } = setup({
      entries: [entry('Asset', 'a9', 'update', { name: '同名' }, { name: '同名' })],
      scene: { pushable: 1 }
    });
    await settle();
    await flip(() => q('my-changes-hide-same'));
    expect(all('my-changes-row')).toHaveLength(0);
    expect(q('my-changes-list')?.textContent).toBe('没有可显示的修改：1 项相同的修改已隐藏');
    expect(q('my-changes-detail')?.textContent).toContain('选一条修改');
    // 选中的记录全部被收起时右栏顶部仍有开关：再点一次放出来（没有记录可点，开关不能随详情一起消失）
    expect(q('my-changes-detail')?.contains(q('my-changes-hide-same'))).toBe(true);
    await vi.waitFor(() => expect(switchOf({ q }).checked).toBe(true));
    const filter = q('my-changes-filter') as HTMLInputElement;
    filter.value = '没有这条';
    filter.dispatchEvent(new window.Event('input') as unknown as Event);
    expect(q('my-changes-list')?.textContent).toBe('没有符合筛选的修改');
    filter.value = '';
    filter.dispatchEvent(new window.Event('input') as unknown as Event);
    await flip(() => q('my-changes-hide-same'));
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a9']);
    await vi.waitFor(() => expect(switchOf({ q }).checked).toBe(false));
  });

  it('隐藏相同项是右栏顶部最右边的开关（2026-12-11 用户拍板：不再是图标按钮）：role="switch"、文字是它的名称，与选中记录的名称、实体、操作同一行、排在最后，筛选栏里没有它；点开关后焦点仍在开关上', async () => {
    const { q, all, settle } = setup({ entries: withSame(), scene: { pushable: 4 } });
    await settle();
    const toggle = q('my-changes-hide-same') as CheckControl;
    expect(toggle.localName).toBe('ui-switch');
    await vi.waitFor(() => expect(toggle.getAttribute('role')).toBe('switch'));
    expect(q('my-changes-detail')?.contains(toggle)).toBe(true);
    expect(q('my-changes-sidebar')?.contains(toggle)).toBe(false);
    // 开关包在文字标签里（可以点文字），标签是这一行的最后一个；说明写在标签的悬停提示里
    const label = toggle.closest('label')!;
    expect(label.textContent).toBe('隐藏相同项');
    expect(label.title).toBe('隐藏没有字段差异的记录（字段改回了原值，或新增的记录没有填数据）');
    const head = q('my-changes-detail-head')!;
    expect(head.lastElementChild).toBe(label);
    expect(head.firstElementChild?.textContent).toContain('笔记本');
    expect(head.firstElementChild?.textContent).toContain('资产');
    expect(head.firstElementChild?.textContent).toContain('新增');
    // 换一条记录，开关仍是这一行的最后一个
    all('my-changes-row')[1].click();
    const next = q('my-changes-detail-head')!;
    expect(next.firstElementChild?.textContent).toContain('显示器 27 寸');
    expect(next.lastElementChild).toBe(q('my-changes-hide-same')!.closest('label'));
    // 点开关：清单里收起相同项；详情重绘之后焦点仍在开关上
    q('my-changes-hide-same')!.focus();
    const focus = vi.spyOn(Object.getPrototypeOf(HTMLInputElement.prototype) as HTMLElement, 'focus');
    await flip(() => q('my-changes-hide-same'));
    expect(document.activeElement).toBe(q('my-changes-hide-same'));
    // 重绘不把页面滚回有焦点的那一处（ADMIN-US-291 AC#23）
    expect(focus.mock.calls).not.toHaveLength(0);
    expect(focus.mock.calls.every(([options]) => options?.preventScroll === true)).toBe(true);
    focus.mockRestore();
    await vi.waitFor(() => expect(switchOf({ q }).checked).toBe(true));
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a1', 'a2', 'c1']);
    // 点文字也能切换（开关在 label 里，真浏览器里由 label 激活；happy-dom 不做 label 激活，这里直接点开关）：再放出来
    await flip(() => q('my-changes-hide-same'));
    await vi.waitFor(() => expect(switchOf({ q }).checked).toBe(false));
    expect(all('my-changes-row')).toHaveLength(4);
  });

  it('窄屏只有一栏（列表与详情不同屏）：隐藏相同项在筛选栏里，顺序是放弃修改、隐藏相同项、树形 / 列表切换；全部收起后仍能在列表屏点回来，详情顶部没有它', async () => {
    const { q, all, settle } = setup({
      mobile: true,
      entries: [entry('Asset', 'a9', 'update', { name: '同名' }, { name: '同名' })],
      scene: { pushable: 1 }
    });
    await settle();
    const bar = q('my-changes-filter')!.closest('label')!.parentElement!;
    expect([...bar.querySelectorAll<HTMLElement>('button, ui-switch')].map(node => node.dataset['testid'])).toEqual([
      'my-changes-discard',
      'my-changes-hide-same',
      'my-changes-view-mode'
    ]);
    await flip(() => q('my-changes-hide-same'));
    expect(all('my-changes-row')).toHaveLength(0);
    // 全部收起、没有记录可点：开关仍在筛选栏里，点一下放出来
    expect(bar.contains(q('my-changes-hide-same'))).toBe(true);
    await vi.waitFor(() => expect(switchOf({ q }).checked).toBe(true));
    await flip(() => q('my-changes-hide-same'));
    expect(all('my-changes-row')).toHaveLength(1);
    // 进入详情：详情顶部没有开关（它在列表屏的筛选栏里），只有「查看这个版本的完整数据」
    all('my-changes-row')[0].click();
    expect(q('my-changes-detail')).not.toBeNull();
    expect(q('my-changes-detail')!.querySelector('[data-testid="my-changes-hide-same"]')).toBeNull();
    expect(q('my-changes-detail')!.querySelector('[data-testid="my-changes-full-data"]')).not.toBeNull();
  });

  it('新建的记录没填数据（改前改后都是「—」）也是相同项（2026-12-11）：详情不再列出「— → —」的字段、写没有字段差异，开着隐藏相同项时收起它；有数据的字段照列', async () => {
    const stamp = '2026-12-11T08:00:00Z';
    const { q, all, settle } = setup({
      entries: [
        entry('Asset', 'a7', 'insert', { name: null, status: '', purchasePrice: null, updatedAt: stamp }, null),
        entry('AssetCategory', 'c7', 'insert', { name: '有名字', description: null, updatedAt: stamp }, null)
      ],
      scene: { pushable: 2 }
    });
    await settle();
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a7', 'c7']);
    // 默认选中第一行：没有数据的新记录，详情里没有「— → —」的行
    expect(q('my-changes-detail')?.textContent).toContain('没有字段差异');
    expect(q('my-changes-detail')?.querySelectorAll('[data-testid="my-changes-field"]')).toHaveLength(0);
    // 有名字的那条：只列有数据的字段，两边都是空的 description 不列
    all('my-changes-row')[1].click();
    const listed = [...q('my-changes-detail')!.querySelectorAll<HTMLElement>('[data-testid="my-changes-field"]')];
    expect(listed.map(row => row.dataset['field'])).toEqual(['name']);
    expect(q('my-changes-detail')?.textContent).not.toContain('没有字段差异');
    // 隐藏相同项：收起没有数据的那条，有名字的留着；两条仍都会推送，清单底下写明收起了几项
    await flip(() => q('my-changes-hide-same'));
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['c7']);
    expect(q('my-changes-hidden-note')?.textContent).toBe('已隐藏 1 项相同的修改');
    // 文件夹只在它下面有要显示的记录时出现：资产下面只有那条没有数据的，收起之后文件夹也不在了
    expect(all('my-changes-folder').map(folder => folder.textContent)).toEqual(['分类（1）']);
  });

  it('更新时空串与 null 互改也不算差异（界面上都是「—」）：详情写没有字段差异，隐藏相同项收起它', async () => {
    const { q, all, settle } = setup({
      entries: [entry('Asset', 'a8', 'update', { status: '', updatedAt: '2026-12-11T08:00:00Z' }, { status: null })],
      scene: { pushable: 1 }
    });
    await settle();
    expect(q('my-changes-detail')?.textContent).toContain('没有字段差异');
    await flip(() => q('my-changes-hide-same'));
    expect(all('my-changes-row')).toHaveLength(0);
    expect(q('my-changes-hidden-note')).toBeNull();
    expect(q('my-changes-list')?.textContent).toBe('没有可显示的修改：1 项相同的修改已隐藏');
  });

  it('没有修改时不出现这两个开关；弹窗里的提交视图同样有清单与开关（隐藏相同项在右栏顶部）', async () => {
    const empty = setup({ entries: [], scene: { pushable: 0 } });
    await empty.settle();
    expect(empty.q('my-changes-hide-same')).toBeNull();
    expect(empty.q('my-changes-view-mode')).toBeNull();
    document.body.replaceChildren();
    const embedded = setup({ embedded: { submit: vi.fn() } });
    await embedded.settle();
    expect(embedded.q('my-changes-view-mode')).not.toBeNull();
    expect(embedded.q('my-changes-detail')?.contains(embedded.q('my-changes-hide-same'))).toBe(true);
    expect(embedded.all('my-changes-folder')).toHaveLength(2);
    // 弹窗只负责核对与确认：右栏没有「查看这个版本的完整数据」
    expect(embedded.q('my-changes-full-data')).toBeNull();
  });
});

describe('修改页签右栏的「查看这个版本的完整数据」（2026-12-11 用户要求，与历史页签同一份呈现）', () => {
  /** 云端基线版本（本机记下的云端头 remote-head）的全部记录：资产 a2（显示器）、a3（键盘），分类 c1（旧分类）。 */
  const baseContent = () => ({
    id: 'remote-head',
    parentIds: [],
    kind: 'normal',
    authorId: 'u2',
    message: '基线',
    createdAt: '2026-12-01T09:00:00.000Z',
    changes: [],
    records: {
      a2: { entity: 'Asset', fields: { name: '显示器', purchasePrice: 1500 } },
      a3: { entity: 'Asset', fields: { name: '键盘' } },
      c1: { entity: 'AssetCategory', fields: { name: '旧分类', description: '不用了' } }
    }
  });

  it('右栏顶部有开关，按下后右栏是整份数据：云端基线叠上未推送的修改（新增放进去、修改覆盖字段、删除拿掉）；按钮写「查看改动的记录」，再点回到字段差异；选中另一条记录也回到字段差异', async () => {
    const { q, all, settle } = setup({
      controller: controller => controller.contents.set('remote-head', baseContent())
    });
    await settle();
    const toggle = () => q('my-changes-full-data')!;
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(toggle().textContent).toBe('查看这个版本的完整数据');
    // 在详情顶部、「隐藏相同项」开关之前
    expect(q('my-changes-detail-head')?.contains(toggle())).toBe(true);
    expect(toggle().nextElementSibling).toBe(q('my-changes-hide-same')!.closest('label'));
    toggle().click();
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(toggle().textContent).toBe('查看改动的记录');
    expect(q('my-changes-detail-head')?.firstElementChild?.textContent).toBe('完整数据');
    const full = q('my-changes-full')!;
    expect(q('my-changes-detail')?.contains(full)).toBe(true);
    // 新增的笔记本放进去、显示器改名并改价、键盘原样、删除的旧分类拿掉（分类一张表都没有了）
    expect(full.textContent).toContain('笔记本');
    expect(full.textContent).toContain('显示器 27 寸');
    expect(full.textContent).toContain('1800');
    expect(full.textContent).not.toContain('1500');
    expect(full.textContent).toContain('键盘');
    expect(full.textContent).not.toContain('旧分类');
    expect([...full.querySelectorAll<HTMLElement>('[data-entity]')].map(group => group.dataset['entity'])).toEqual([
      'Asset'
    ]);
    expect(full.querySelector('input, textarea')).toBeNull();
    // 清单与「隐藏相同项」照常；点开关回到选中记录的字段差异
    expect(all('my-changes-row')).toHaveLength(3);
    toggle().click();
    expect(q('my-changes-full')).toBeNull();
    expect(q('my-changes-field')).not.toBeNull();
    // 再按下之后选中另一条记录：回到那条记录的字段差异
    toggle().click();
    all('my-changes-row')[1].click();
    expect(q('my-changes-full')).toBeNull();
    expect(q('my-changes-record')?.textContent).toContain('显示器 27 寸');
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
  });

  it('基线还没读到：占位，读到后控制器通知变化、整份数据出来；清单变了（又保存了一条）整份数据跟着变', async () => {
    const { q, controller, set, settle } = setup();
    await settle();
    q('my-changes-full-data')!.click();
    expect(q('my-changes-full')).toBeNull();
    expect(q('my-changes-detail')?.querySelector('[data-loading]')).not.toBeNull();
    controller.contents.set('remote-head', baseContent());
    controller.changed();
    expect(q('my-changes-full')?.textContent).toContain('键盘');
    controller.database.branches
      .get('main')!
      .entries.push(entry('Asset', 'a9', 'insert', { name: '新增的鼠标' }, null));
    set({ pushable: 4 });
    await vi.waitFor(() => expect(q('my-changes-full')?.textContent).toContain('新增的鼠标'));
  });

  it('离线且没读过基线版本：写明需要联网，不读云端；读过的离线照常', async () => {
    const offline = setup({ controller: controller => (controller.online = false) });
    await offline.settle();
    offline.q('my-changes-full-data')!.click();
    expect(offline.q('my-changes-full')).toBeNull();
    expect(offline.q('my-changes-detail')?.textContent).toContain('需要联网才能读取这个版本的完整数据');
    document.body.replaceChildren();
    const readBefore = setup({
      controller: controller => {
        controller.online = false;
        controller.contents.set('remote-head', baseContent());
      }
    });
    await readBefore.settle();
    readBefore.q('my-changes-full-data')!.click();
    expect(readBefore.q('my-changes-full')?.textContent).toContain('键盘');
  });

  it('窄屏进入详情后详情顶部有它（开关在筛选栏里）；弹窗里的提交视图没有它', async () => {
    const narrow = setup({ mobile: true });
    await narrow.settle();
    narrow.all('my-changes-row')[0].click();
    expect(narrow.q('my-changes-detail')?.querySelector('[data-testid="my-changes-full-data"]')).not.toBeNull();
    document.body.replaceChildren();
    const dialog = setup({ embedded: { submit: vi.fn() } });
    await dialog.settle();
    expect(dialog.q('my-changes-full-data')).toBeNull();
  });
});

describe('两个页签共用改动清单与详情的状态（2026-12-11）', () => {
  /** 主干上有一个版本 m1（待拉取），改了一条资产：历史页签的版本详情里有「改动的记录」清单。 */
  const withVersion = (controller: FakeController) => {
    controller.mainHead = 'm1';
    controller.task = {
      context: { taskId: 'trunk' },
      remoteHead: 'm1',
      unpushed: 0,
      saved: 0,
      nameSource: 'unnamed'
    };
    controller.versions.set('main-head..m1', [version('m1', 'merge', 'Merge 甲')]);
    controller.contents.set('m1', {
      ...version('m1', 'merge', 'Merge 甲'),
      changes: unitsOf(
        [
          {
            namespace: 'assets',
            entity: 'Asset',
            entityId: 'a1',
            operation: 'insert',
            patch: { name: '版本里的资产' },
            inversePatch: null
          }
        ],
        'm1'
      ),
      records: { a1: { entity: 'Asset', fields: { name: '版本里的资产' } } }
    });
  };

  it('树形 / 列表是同一个选择：在修改页签切到列表，历史页签的改动清单也是列表；在历史页签切回树形，回到修改页签也是树形', async () => {
    const { q, all, settle } = setup({ controller: withVersion });
    await settle();
    expect(q('my-changes-view-mode')?.dataset['mode']).toBe('tree');
    q('my-changes-view-mode')!.click();
    expect(q('my-changes-view-mode')?.dataset['mode']).toBe('list');
    all('my-changes-tab')
      .find(tab => tab.dataset['tab'] === 'history')!
      .click();
    await vi.waitFor(() => expect(q('history-detail')).not.toBeNull());
    const inVersion = () => q('history-detail')!.querySelector<HTMLElement>('[data-testid="my-changes-view-mode"]')!;
    expect(inVersion().dataset['mode']).toBe('list');
    expect(q('history-detail')!.querySelector('[data-testid="my-changes-folder"]')).toBeNull();
    inVersion().click();
    expect(inVersion().dataset['mode']).toBe('tree');
    expect(q('history-detail')!.querySelector('[data-testid="my-changes-folder"]')).not.toBeNull();
    all('my-changes-tab')
      .find(tab => tab.dataset['tab'] === 'changes')!
      .click();
    expect(q('my-changes-view-mode')?.dataset['mode']).toBe('tree');
    expect(window.localStorage.getItem('rx-admin.my-changes.view')).toBe('tree');
  });

  it('修改都推送完了：「完整数据」不再占着右栏，之后再有修改回到字段差异', async () => {
    const { q, controller, set, settle } = setup({
      controller: fake =>
        fake.contents.set('remote-head', { ...version('remote-head', 'normal', '基线'), changes: [], records: {} })
    });
    await settle();
    q('my-changes-full-data')!.click();
    expect(q('my-changes-full')).not.toBeNull();
    // 推送完成：修改清空，右栏是空态
    controller.database.branches.get('main')!.entries.length = 0;
    set({ pushable: 0, round: 1 });
    await vi.waitFor(() => expect(q('my-changes-empty')).not.toBeNull());
    controller.database.branches.get('main')!.entries.push(entry('Asset', 'a5', 'insert', { name: '新的' }, null));
    set({ pushable: 1, round: 2 });
    await vi.waitFor(() => expect(q('my-changes-field')).not.toBeNull());
    expect(q('my-changes-full')).toBeNull();
    expect(q('my-changes-full-data')?.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('离线（AC#6）', () => {
  it('修改照常显示、放弃可用；历史页签是离线前读到的待拉取，不再发请求；页底按钮读出离线原因', async () => {
    const { q, all, controller, set, settle } = setup({
      scene: { pullable: 2 },
      controller: fake => {
        fake.mainHead = 'local-main';
        fake.versions.set('main-head..local-main', [
          version('m2', 'merge', 'Merge 二'),
          version('m1', 'merge', 'Merge 一')
        ]);
      }
    });
    await settle();
    await vi.waitFor(() => expect(controller.history).toHaveBeenCalled());
    const requests = controller.history.mock.calls.length;
    controller.online = false;
    set({ online: false });
    await settle();
    all('my-changes-row')[1].click();
    expect(q('my-changes-detail')?.textContent).toContain('购入价');
    expect(q('my-changes-discard')).not.toBeNull();
    const action = q('my-changes-action')!;
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(action.getAttribute('aria-describedby')!)?.textContent).toContain('当前离线');
    all('my-changes-tab')[1].click();
    await vi.waitFor(() => expect(all('my-changes-incoming-row')).toHaveLength(2));
    expect(q('my-changes-incoming')?.textContent).toContain('当前离线：显示的是离线前检查到的结果');
    expect(q('my-changes-load-more')).toBeNull();
    expect(controller.history.mock.calls.length).toBe(requests);
  });
});

describe('上次未完成上传的版本（AC#4）', () => {
  it('只在存在时出现：列出说明、存成时间与所含记录数；这些记录仍在清单里；「重试」调用内核的重试', async () => {
    const commit = {
      commitId: 'v-unsent',
      parentIds: ['remote-head'],
      kind: 'normal',
      message: '调整报价',
      authorId: 'u1',
      createdAt: new Date(Date.UTC(2026, 11, 2, 7, 30)),
      units: [
        { ...entry('Asset', 'a8', 'update', { name: '新名' }, { name: '旧名' }) },
        { ...entry('Asset', 'a9', 'insert', { name: '新增的' }, null) }
      ]
    } as unknown as CommitExchangeRecord;
    const { q, all, workbench, settle } = setup({
      entries: [],
      scene: { pushable: 2 },
      controller: fake => {
        fake.task = { ...fake.task!, unpushed: 1, saved: 0 };
        vi.spyOn(fake.database.tree, 'exportCommits').mockResolvedValue({
          branchId: 'main',
          headCommitId: 'v-unsent',
          commits: [commit]
        });
      }
    });
    await settle();
    const section = q('my-changes-unfinished')!;
    expect(section.textContent).toContain('上次未完成上传的版本');
    expect(section.textContent).toContain('调整报价');
    expect(section.textContent).toContain('2 条记录');
    expect(all('my-changes-row').map(row => row.dataset['recordId'])).toEqual(['a8', 'a9']);
    // 工作树里没有修改：没有放弃入口，说明随上次存成的版本固定
    expect(q('my-changes-discard')).toBeNull();
    expect((q('my-changes-message') as HTMLTextAreaElement).readOnly).toBe(true);
    q('my-changes-retry')!.click();
    await vi.waitFor(() => expect(workbench.retryUpload).toHaveBeenCalledOnce());
  });

  it('没有这类版本时该区不出现', async () => {
    const { q, settle } = setup();
    await settle();
    expect(q('my-changes-unfinished')).toBeNull();
  });
});

describe('放弃修改（AC#8、AC#14、AC#15）', () => {
  it('确认框写明将丢失几条记录的修改并逐条列出显示名，写明未完成上传的版本不受影响；在版本里也改过的写明仍计入待推送；取消零变化，确认才放弃（AC#8、AC#15）', async () => {
    const commit = {
      commitId: 'v-unsent',
      parentIds: ['remote-head'],
      kind: 'normal',
      message: '上一版',
      authorId: 'u1',
      createdAt: new Date(Date.UTC(2026, 11, 2, 7, 30)),
      units: [entry('Asset', 'a2', 'update', { purchasePrice: 1700 }, { purchasePrice: 1500 })]
    } as unknown as CommitExchangeRecord;
    const { q, all, controller, perform, settle } = setup({
      controller: fake => {
        fake.task = { ...fake.task!, unpushed: 1 };
        vi.spyOn(fake.database.tree, 'exportCommits').mockResolvedValue({
          branchId: 'main',
          headCommitId: 'v-unsent',
          commits: [commit]
        });
      }
    });
    await settle();
    q('my-changes-discard')!.click();
    const dialog = document.querySelector<HTMLElement>('[data-testid="my-changes-discard-dialog"]')!;
    expect(dialog.textContent).toContain('将丢失 3 条记录的修改');
    const listed = [...dialog.querySelectorAll<HTMLElement>('[data-testid="my-changes-discard-row"]')];
    expect(listed.map(item => item.dataset['recordId'])).toEqual(['a1', 'a2', 'c1']);
    expect(listed[1].textContent).toContain('显示器 27 寸');
    expect(listed[1].textContent).toContain('在上次未完成上传的版本里另有修改，放弃后仍计入待推送');
    expect(listed[0].textContent).not.toContain('另有修改');
    expect(dialog.textContent).toContain('上次未完成上传的版本不受影响');
    expect(dialog.textContent).toContain('放弃后不能恢复');
    dialog.querySelector<HTMLElement>('[data-testid="my-changes-discard-cancel"]')!.click();
    expect(document.querySelector('[data-testid="my-changes-discard-dialog"]')).toBeNull();
    expect(controller.discardDraft).not.toHaveBeenCalled();
    expect(all('my-changes-row')).toHaveLength(3);
    // 按钮在动作进行期间短暂不可用（`button()` 的写法）：等它恢复再点第二次
    await vi.waitFor(() => expect((q('my-changes-discard') as HTMLButtonElement).disabled).toBe(false));
    q('my-changes-discard')!.click();
    document.querySelector<HTMLElement>('[data-testid="my-changes-discard-confirm"]')!.click();
    await vi.waitFor(() => expect(controller.discardDraft).toHaveBeenCalledOnce());
    expect(perform).toHaveBeenCalledOnce();
  });

  it('工作树只改了说明、名称在未完成上传的版本里：确认框照样写记录显示名，不写记录标识（AC#8、AC#15）', async () => {
    const commit = {
      commitId: 'v-unsent',
      parentIds: ['remote-head'],
      kind: 'normal',
      message: '上一版',
      authorId: 'u1',
      createdAt: new Date(Date.UTC(2026, 11, 2, 7, 30)),
      units: [entry('AssetCategory', 'n1', 'insert', { name: '记录甲改名', description: null }, null)]
    } as unknown as CommitExchangeRecord;
    const { q, settle } = setup({
      entries: [entry('AssetCategory', 'n1', 'update', { description: '工作树里的说明' }, { description: null })],
      controller: fake => {
        fake.task = { ...fake.task!, unpushed: 1 };
        vi.spyOn(fake.database.tree, 'exportCommits').mockResolvedValue({
          branchId: 'main',
          headCommitId: 'v-unsent',
          commits: [commit]
        });
      }
    });
    await settle();
    q('my-changes-discard')!.click();
    const dialog = document.querySelector<HTMLElement>('[data-testid="my-changes-discard-dialog"]')!;
    const [row] = [...dialog.querySelectorAll<HTMLElement>('[data-testid="my-changes-discard-row"]')];
    expect(row.textContent).toContain('记录甲改名');
    expect(row.textContent).not.toContain('n1');
    expect(row.textContent).toContain('在上次未完成上传的版本里另有修改，放弃后仍计入待推送');
  });

  it('有未保存的输入时点「放弃修改」：不弹确认框，交给控制器提示（AC#14）', async () => {
    const { q, controller, settle } = setup();
    await settle();
    controller.ensureSaved.mockImplementation(() => {
      throw new Error('先在编辑界面里保存或取消未保存的输入');
    });
    q('my-changes-discard')!.click();
    expect(document.querySelector('[data-testid="my-changes-discard-dialog"]')).toBeNull();
    expect(controller.failure).toHaveBeenCalledOnce();
  });
});

describe('只读成员（AC#10）', () => {
  it('从未有过编辑权、没有修改：空态写明只读成员不能修改数据，没有放弃；页底推送读出没有编辑权', async () => {
    const { q, settle } = setup({
      entries: [],
      scene: { pushable: 0, canEdit: false, role: 'viewer', permissions: ['read'] }
    });
    await settle();
    expect(q('my-changes-empty')?.textContent).toContain('你在工作台是只读成员，不能修改数据');
    expect(q('my-changes-discard')).toBeNull();
    const action = q('my-changes-action')!;
    expect(action.getAttribute('aria-disabled')).toBe('true');
    // 保留、可聚焦但不可用，读屏读出没有编辑权；入口带原因码（ADMIN-US-242 AC#1）
    expect(action.dataset['disabledReason']).toBe('no-edit');
    expect(action.getAttribute('aria-describedby')).toBe(q('my-changes-action-reason')?.id);
    expect(q('my-changes-action-reason')?.dataset['code']).toBe('no-edit');
    expect(q('my-changes-action-reason')?.textContent).toContain('没有编辑权');
  });

  it('页面上不写「未推送 n 项，只存在于此设备」，浏览器没有准许持久存储时也不写可能被自动清理（2026-12-10 用户拍板：界面上的提示少一点）', async () => {
    const { q, host, settle, set } = setup({ scene: { pushable: 3, persisted: false } });
    await settle();
    expect(q('unpushed-device-only')).toBeNull();
    expect(q('storage-persistence')).toBeNull();
    expect(host.textContent).not.toContain('只存在于此设备');
    expect(host.textContent).not.toContain('自动清理');
    set({ persisted: true });
    await settle();
    expect(q('unpushed-device-only')).toBeNull();
    expect(q('storage-persistence')).toBeNull();
  });

  it('有修改长期未推送：常驻一条提醒，写明项数与停留天数，可导出；推送或放弃之后（内核不再给出）消失（ADMIN-US-234 AC#8）', async () => {
    const { q, settle, set } = setup({ scene: { stale: { count: 3, days: 9, taskId: 'task-1' } } });
    await settle();
    const reminder = q('stale-reminder')!;
    expect(reminder.textContent).toContain('有 3 项修改已在此设备上停留 9 天未推送');
    expect(reminder.querySelector('[data-testid="unpushed-export"]')).not.toBeNull();
    expect(reminder.querySelector('[data-testid="stale-reminder-later"]')).toBeNull();
    set({ stale: null, pushable: 0 });
    await settle();
    expect(q('stale-reminder')).toBeNull();
  });

  it('降权之前保存的修改照常列出，写明恢复编辑权后可以推送，放弃可用', async () => {
    const { q, all, settle } = setup({
      scene: { pushable: 3, canEdit: false, role: 'viewer', permissions: ['read'] }
    });
    await settle();
    expect(all('my-changes-row')).toHaveLength(3);
    expect(q('my-changes-readonly')?.textContent).toContain('恢复编辑权后可以推送');
    expect(q('my-changes-discard')).not.toBeNull();
    expect(q('my-changes-action-reason')?.dataset['code']).toBe('no-edit');
  });
});

describe('挂在推送弹窗里（embedded，顶栏的「推送」，ADMIN-US-229，2026-12-10）', () => {
  it('只有修改页签的提交视图：没有页签、没有需要处理区块；清单、详情、说明框与推送按钮照常', async () => {
    const { q, all, settle } = setup({
      embedded: { submit: vi.fn() },
      scene: { attention: [divergedItem()] }
    });
    await settle();
    expect(q('my-changes')?.dataset['tab']).toBe('changes');
    expect(all('my-changes-tab')).toHaveLength(0);
    expect(q('my-changes-attention')).toBeNull();
    expect(all('my-changes-row')).toHaveLength(3);
    expect(q('my-changes-detail')?.querySelectorAll('[data-testid="my-changes-field"]').length).toBeGreaterThan(0);
    expect((q('my-changes-message') as HTMLTextAreaElement).value).toBe('资产：新增 1、修改 1；分类：删除 1');
    expect(q('my-changes-action')?.textContent).toContain('推送到 调整报价');
  });

  it('点推送：不自己推送，把说明与渲染清单时的捕获位交给 submit（弹窗随即关闭，由内核推送）', async () => {
    const submit = vi.fn();
    const { q, workbench, settle } = setup({ embedded: { submit } });
    await settle();
    const message = q('my-changes-message') as HTMLTextAreaElement;
    message.value = '调整报价';
    message.dispatchEvent(new window.Event('input') as unknown as Event);
    q('my-changes-action')!.click();
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(submit.mock.calls[0][0]).toMatchObject({ message: '调整报价', captured: { entryCount: 3 } });
    expect(workbench.pushWith).not.toHaveBeenCalled();
  });

  it('有待拉取的版本时弹窗里的按钮仍是推送（用户明确要推送才打开的，联网提示里的「推送」就是不拉取直接推送，ADMIN-US-252 AC#4）：不替用户改成拉取；整页上同样的现场是「拉取」', async () => {
    const submit = vi.fn();
    const { q, commands, settle } = setup({ embedded: { submit }, scene: { pullable: 2 } });
    await settle();
    const action = q('my-changes-action')!;
    expect(action.dataset['action']).toBe('push');
    expect(action.textContent).toContain('推送到 调整报价');
    // 推送按钮上不写数（2026-12-11 用户拍板）：弹窗里的按钮是推送，也没有 ↓M
    expect(q('my-changes-pullable-count')).toBeNull();
    expect(q('my-changes-pushable-count')).toBeNull();
    action.click();
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(commands.pull).not.toHaveBeenCalled();
    document.body.replaceChildren();
    const whole = setup({ scene: { pullable: 2 } });
    await whole.settle();
    expect(whole.q('my-changes-action')?.dataset['action']).toBe('pull');
  });

  it('推送被停用原因拦下时点按钮不交回', async () => {
    const submit = vi.fn();
    const { q, settle } = setup({ embedded: { submit }, scene: { online: false } });
    await settle();
    expect(q('my-changes-action')?.getAttribute('aria-disabled')).toBe('true');
    q('my-changes-action')!.click();
    expect(submit).not.toHaveBeenCalled();
  });

  it('不是整页：不读退出确认记下的分支，不跟浏览器的前进后退，也不读待拉取的版本（历史页签的数据）', async () => {
    const key = 'admin-collaboration-goto-push:u1';
    window.sessionStorage.setItem(key, 'task-9');
    window.history.replaceState(null, '', '/my-changes/history');
    const { q, controller, settle } = setup({ embedded: { submit: vi.fn() } });
    await settle();
    expect(controller.openTask).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(key)).toBe('task-9');
    expect(q('my-changes')?.dataset['tab']).toBe('changes');
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    expect(q('my-changes')?.dataset['tab']).toBe('changes');
    expect(controller.history).not.toHaveBeenCalled();
  });
});

describe('窄屏与跨标签页（AC#13、AC#16）', () => {
  it('外壳判为移动端：先列表，点一行进入详情，详情上有返回列表，返回后焦点回到那一行（AC#16）', async () => {
    const { q, all, settle, setCompact } = setup({ mobile: true });
    await settle();
    expect(q('my-changes-detail')).toBeNull();
    all('my-changes-row')[1].click();
    expect(q('my-changes-list')).toBeNull();
    expect(q('my-changes-detail')?.textContent).toContain('购入价');
    expect(document.activeElement).toBe(q('my-changes-back'));
    q('my-changes-back')!.click();
    expect(q('my-changes-detail')).toBeNull();
    expect(document.activeElement?.getAttribute('data-record-id')).toBe('a2');
    // 回到宽屏：左右两栏
    setCompact(false);
    expect(q('my-changes-list')).not.toBeNull();
    expect(q('my-changes-detail')).not.toBeNull();
    expect(q('my-changes-back')).toBeNull();
  });

  it('另一个标签页保存了 1 条：内核的 ↑N 变化时不刷新即重读清单，多出一行（AC#13）', async () => {
    const { all, controller, set, settle } = setup();
    await settle();
    controller.database.branches
      .get('main')!
      .entries.push(entry('Asset', 'a4', 'insert', { name: '另一页存的' }, null));
    set({ pushable: 4 });
    await vi.waitFor(() => expect(all('my-changes-row')).toHaveLength(4));
  });

  it('卸载：清空容器，不再跟随内核', async () => {
    const { host, listeners, dispose, settle } = setup();
    await settle();
    dispose();
    expect(host.children).toHaveLength(0);
    expect(listeners.size).toBe(0);
  });
});

describe('需要处理的条目卡片与动作（ADMIN-US-232）', () => {
  const action = (host: HTMLElement, id: string) =>
    host.querySelector<HTMLButtonElement>(`[data-testid="attention-action"][data-action="${id}"]`)!;

  it('分叉条目挂在需要处理区块里：写明原因、分支名与云端新版本的作者，两条出路；数量等于条目数（AC#1）', async () => {
    const { q, all, settle } = setup({ scene: { attention: [divergedItem()], diverged: true } });
    await settle();
    expect(q('my-changes-attention-count')?.textContent).toBe('1');
    const card = q('attention-item')!;
    expect(card.dataset['kind']).toBe('diverged');
    expect(card.dataset['branchId']).toBe('task-1');
    expect(card.textContent).toContain('分支：调整报价');
    expect(card.textContent).toContain('云端新版本：u2@example.com');
    expect(all('attention-action').map(node => node.textContent)).toEqual(['另存为新分支', '放弃本机修改并跟上']);
    expect(q('attention-details')).not.toBeNull();
  });

  it('展开着的技术详情在刷新之后仍展开，收起之后仍收起，焦点留在它上面', async () => {
    const { q, set, settle } = setup({ scene: { attention: [divergedItem()], diverged: true } });
    await settle();
    const details = () => q('attention-details') as HTMLDetailsElement;
    for (const open of [true, false]) {
      const before = details();
      before.open = open;
      before.querySelector('summary')!.focus();
      set({ online: !open });
      expect(details()).not.toBe(before);
      expect(details().open).toBe(open);
      expect(document.activeElement).toBe(details().querySelector('summary'));
    }
  });

  it('另存为新分支：确认框写明会上传的修改项数与谁能看到，名称默认「原分支名（分叉）」；取消不执行，确认后交给内核并写出结果（AC#2）', async () => {
    const { host, q, workbench, settle } = setup({
      scene: { attention: [divergedItem()], diverged: true, pushable: 3 }
    });
    await settle();
    action(host, 'fork').click();
    const dialog = document.querySelector<HTMLElement>('[data-testid="attention-fork-dialog"]')!;
    expect(dialog.textContent).toContain('将把这条分支上 3 项未推送的修改上传成一条新分支');
    expect(dialog.textContent).toContain('工作台里有查看权的成员都能看到');
    const name = dialog.querySelector<HTMLInputElement>('[data-testid="attention-fork-name"]')!;
    expect(name.value).toBe('调整报价（分叉）');
    dialog.querySelector<HTMLButtonElement>('[data-testid="attention-fork-cancel"]')!.click();
    expect(workbench.attend).not.toHaveBeenCalled();
    action(host, 'fork').click();
    const again = document.querySelector<HTMLElement>('[data-testid="attention-fork-dialog"]')!;
    again.querySelector<HTMLInputElement>('[data-testid="attention-fork-name"]')!.value = '保留本机';
    again.querySelector<HTMLButtonElement>('[data-testid="attention-fork-confirm"]')!.click();
    await vi.waitFor(() =>
      expect(workbench.attend).toHaveBeenCalledWith(expect.objectContaining({ id: 'diverged:task-1' }), 'fork', {
        name: '保留本机'
      })
    );
    await vi.waitFor(() => expect(q('attention-result')?.textContent).toBe('已完成'));
    expect(q('attention-result')?.getAttribute('role')).toBe('status');
  });

  it('放弃按钮等待修改清单就绪，确认框只展示读到的记录', async () => {
    const reading = Promise.withResolvers<void>();
    const { host, settle } = setup({
      scene: { attention: [divergedItem()], diverged: true },
      controller(controller) {
        const tree = controller.database.tree;
        const status = tree.status.bind(tree);
        vi.spyOn(tree, 'status').mockImplementationOnce(async () => {
          await reading.promise;
          return status();
        });
      }
    });
    const current = () => action(host, 'discard-follow');
    expect(current().getAttribute('aria-disabled')).toBe('true');
    current().click();
    expect(document.querySelector('[data-testid="attention-discard-dialog"]')).toBeNull();
    reading.resolve();
    await settle();
    expect(current().getAttribute('aria-disabled')).toBeNull();
    current().click();
    expect(document.querySelectorAll('[data-testid="attention-discard-row"]')).toHaveLength(3);
  });

  it('放弃本机修改并跟上：确认框逐条列出将丢失的记录与字段的改前→改后，写明云端的版本保留；取消零变化（AC#3）', async () => {
    const { host, workbench, settle } = setup({ scene: { attention: [divergedItem()], diverged: true } });
    await settle();
    action(host, 'discard-follow').click();
    const dialog = document.querySelector<HTMLElement>('[data-testid="attention-discard-dialog"]')!;
    expect(dialog.textContent).toContain('云端这条分支上的版本保留');
    const rows = [...dialog.querySelectorAll<HTMLElement>('[data-testid="attention-discard-row"]')];
    expect(rows).toHaveLength(3);
    expect(dialog.textContent).toContain('将丢失 3 条记录的修改');
    // 字段的改前→改后：与详情区同一张表（字段、改前、改后）
    const updated = rows.find(row => row.dataset['recordId'] === 'a2')!;
    expect(
      [...updated.querySelectorAll('tr')].map(row => [...row.children].map(cell => cell.textContent))
    ).toContainEqual(['名称', '显示器', '显示器 27 寸']);
    dialog.querySelector<HTMLButtonElement>('[data-testid="attention-discard-cancel"]')!.click();
    expect(workbench.attend).not.toHaveBeenCalled();
    action(host, 'discard-follow').click();
    document.querySelector<HTMLButtonElement>('[data-testid="attention-discard-confirm"]')!.click();
    await vi.waitFor(() =>
      expect(workbench.attend).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'diverged:task-1' }),
        'discard-follow',
        {}
      )
    );
  });

  it('有未保存的输入时两个出路都被拦下、不弹确认框，焦点回到表单（AC#11）', async () => {
    const { host, controller, settle } = setup({ scene: { attention: [divergedItem()], diverged: true } });
    await settle();
    controller.ensureSaved.mockImplementation(() => {
      throw new Error('unsaved');
    });
    action(host, 'fork').click();
    action(host, 'discard-follow').click();
    await vi.waitFor(() => expect(controller.failure).toHaveBeenCalledTimes(2));
    expect(document.querySelector('[data-testid="attention-fork-dialog"]')).toBeNull();
    expect(document.querySelector('[data-testid="attention-discard-dialog"]')).toBeNull();
  });

  it('同一条分支有结果不确定的请求时两个出路照常可用、不读出「先确认结果」（D-29）；不在这条分支上时写明先切过去（AC#2）', async () => {
    const pending = uncertainOf('fork', 'task-1');
    const { host, settle, set } = setup({ scene: { attention: [divergedItem(), pending.item], diverged: true } });
    await settle();
    expect(action(host, 'fork').getAttribute('aria-disabled')).toBeNull();
    expect(action(host, 'discard-follow').getAttribute('aria-disabled')).toBeNull();
    expect(host.textContent).not.toContain('还没收到结果：先确认结果');
    set({ attention: [divergedItem({ branchId: 'task-2', branchName: '另一条' })] });
    expect(action(host, 'fork').getAttribute('aria-disabled')).toBe('true');
    expect(action(host, 'fork').title).toBe('先在分支菜单里切到分支「另一条」，再在这里处理');
  });

  it('已被接替的分支（ADMIN-US-256 AC#4）：两条出路是搬到更新后的分支与另存；都要在这条分支上做，同分支有结果不确定的请求时照常可用（D-29）；有未保存的输入时拦下；搬过去直接交给内核（有冲突时由内核开冲突处理）', async () => {
    const succeeded = divergedItem({
      id: 'succeeded:task-1',
      kind: 'succeeded',
      reason: '这条分支已在另一台设备更新，此设备还有 {v0} 项未推送的修改：可以搬到更新后的分支，或另存为新分支',
      values: { v0: 2 },
      remote: undefined,
      actions: [attentionActions['move-successor'], attentionActions.fork],
      details: [{ label: '更新后的分支', value: 's1' }],
      blocks: false
    });
    const { host, all, controller, workbench, settle, set } = setup({ scene: { attention: [succeeded] } });
    await settle();
    expect(all('attention-action').map(node => node.dataset['action'])).toEqual(['move-successor', 'fork']);
    expect(action(host, 'move-successor').textContent).toContain('把修改搬到更新后的分支');
    action(host, 'move-successor').click();
    await vi.waitFor(() => expect(workbench.attend).toHaveBeenCalledWith(succeeded, 'move-successor', {}));
    expect(document.querySelector('[data-testid="attention-discard-dialog"]')).toBeNull();
    set({ attention: [{ ...succeeded, branchId: 'task-2', branchName: '另一条' }] });
    expect(action(host, 'move-successor').getAttribute('aria-disabled')).toBe('true');
    expect(action(host, 'move-successor').title).toBe('先在分支菜单里切到分支「另一条」，再在这里处理');
    set({ attention: [succeeded, uncertainOf('upload', 'task-1').item] });
    expect(action(host, 'move-successor').getAttribute('aria-disabled')).toBeNull();
    set({ attention: [succeeded] });
    workbench.attend.mockClear();
    controller.ensureSaved.mockImplementation(() => {
      throw new Error('unsaved');
    });
    action(host, 'move-successor').click();
    await vi.waitFor(() => expect(controller.failure).toHaveBeenCalled());
    expect(workbench.attend).not.toHaveBeenCalled();
  });

  it('已合并分支上搬不动的修改（ADMIN-US-256 AC#7）：逐项选择后搬到新分支排在导出与放弃之前；不必先切到这条分支；有未保存的输入时拦下；点了直接交给内核（有冲突时由内核开冲突处理），不弹放弃的确认框；离线时停用并读出原因', async () => {
    const blocked = divergedItem({
      id: 'merged:task-2',
      kind: 'merged',
      subkind: 'blocked',
      branchId: 'task-2',
      branchName: '另一条',
      reason:
        '这条分支已合并，修改与主干新版本不一致，没有搬：{v0}。可以逐项选择后搬到新分支；或先导出清单，回到主干后重新录入需要保留的修改，再放弃这些修改',
      values: { v0: '「办公」的「说明」与本机主干不一致' },
      remote: undefined,
      actions: [attentionActions['move-resolve'], attentionActions.export, attentionActions.discard],
      details: [{ label: '变更请求', value: 'pr-1' }],
      blocks: false,
      relatesTo: 'pr-1'
    });
    const { host, all, controller, workbench, settle, set } = setup({ scene: { attention: [blocked] } });
    await settle();
    expect(all('attention-action').map(node => node.dataset['action'])).toEqual(['move-resolve', 'export', 'discard']);
    expect(action(host, 'move-resolve').textContent).toContain('逐项选择后搬到新分支');
    // 当前分支是 task-1：这条已合并的分支不是当前分支也可以做
    expect(action(host, 'move-resolve').getAttribute('aria-disabled')).not.toBe('true');
    action(host, 'move-resolve').click();
    await vi.waitFor(() => expect(workbench.attend).toHaveBeenCalledWith(blocked, 'move-resolve', {}));
    expect(document.querySelector('[data-testid="attention-discard-dialog"]')).toBeNull();
    workbench.attend.mockClear();
    controller.ensureSaved.mockImplementation(() => {
      throw new Error('unsaved');
    });
    action(host, 'move-resolve').click();
    await vi.waitFor(() => expect(controller.failure).toHaveBeenCalled());
    expect(workbench.attend).not.toHaveBeenCalled();
    controller.ensureSaved.mockReset();
    set({ attention: [blocked], online: false });
    expect(action(host, 'move-resolve').getAttribute('aria-disabled')).toBe('true');
    expect(action(host, 'move-resolve').title).toBe('当前离线。联网后可用；离线时不会发出请求');
    action(host, 'move-resolve').click();
    expect(workbench.attend).not.toHaveBeenCalled();
  });

  it('已合并分支不是当前分支时放弃修改（ADMIN-US-235 AC#4）：确认框逐条列出那条分支上将丢失的修改（读那条分支的清单），不是本页当前分支的', async () => {
    const blocked = divergedItem({
      id: 'merged:task-2',
      kind: 'merged',
      subkind: 'blocked',
      branchId: 'task-2',
      branchName: '另一条',
      reason: '这条分支已合并，修改与主干新版本不一致，没有搬：{v0}。',
      values: { v0: '「办公」的「说明」与本机主干不一致' },
      remote: undefined,
      actions: [attentionActions['move-resolve'], attentionActions.export, attentionActions.discard],
      details: [{ label: '变更请求', value: 'pr-1' }],
      blocks: false,
      relatesTo: 'pr-1'
    });
    const { host, controller, settle } = setup({ scene: { attention: [blocked] } });
    controller.branchRows.mockResolvedValue([
      {
        key: 'assets:AssetCategory:a',
        entity: 'AssetCategory',
        recordId: 'a',
        operation: 'update',
        before: { name: '办公' },
        after: { name: '办公室' },
        fields: ['name'],
        unchanged: false
      },
      {
        key: 'assets:AssetCategory:b',
        entity: 'AssetCategory',
        recordId: 'b',
        operation: 'insert',
        before: null,
        after: { name: '新增的' },
        fields: ['name'],
        unchanged: false
      }
    ]);
    await settle();
    action(host, 'discard').click();
    await vi.waitFor(() => expect(document.querySelectorAll('[data-testid="attention-discard-row"]').length).toBe(2));
    expect(controller.branchRows).toHaveBeenCalledWith('task-2');
    expect(
      [...document.querySelectorAll<HTMLElement>('[data-testid="attention-discard-row"]')].map(
        node => node.dataset['recordId']
      )
    ).toEqual(['a', 'b']);
  });

  it('离线时条目与计数照常，需要联网的动作保留、可聚焦并读出离线原因，点击不执行（AC#7）', async () => {
    const upload = uncertainOf('upload', 'task-1');
    const { host, q, workbench, settle } = setup({
      scene: { attention: [divergedItem(), upload.item], diverged: true, online: false }
    });
    await settle();
    expect(q('my-changes-attention-count')?.textContent).toBe('2');
    for (const id of ['fork', 'discard-follow', 'confirm', 'retry']) {
      const node = action(host, id);
      expect(node.getAttribute('aria-disabled'), id).toBe('true');
      expect(node.title, id).toBe('当前离线。联网后可用；离线时不会发出请求');
      node.click();
    }
    expect(workbench.attend).not.toHaveBeenCalled();
  });

  it('确认结果、重试与放弃直接交给内核；推送超过期限后的重新发送不再确认（送出的是同一个版本）（AC#5、AC#12、AC#13）', async () => {
    const upload = uncertainOf('upload', 'task-1', true);
    const fresh = uncertainOf('upload', 'task-1');
    const { host, workbench, controller, settle, set } = setup({ scene: { attention: [fresh.item] } });
    controller.requests = [upload.request];
    await settle();
    action(host, 'confirm').click();
    await vi.waitFor(() => expect(workbench.attend).toHaveBeenCalledWith(fresh.item, 'confirm', {}));
    action(host, 'retry').click();
    await vi.waitFor(() => expect(workbench.attend).toHaveBeenCalledWith(fresh.item, 'retry', {}));
    set({ attention: [upload.item] });
    action(host, 'resend').click();
    await vi.waitFor(() => expect(workbench.attend).toHaveBeenCalledWith(upload.item, 'resend', {}));
    expect(document.querySelector('[data-testid="attention-resend-dialog"]')).toBeNull();
    action(host, 'abandon').click();
    await vi.waitFor(() => expect(workbench.attend).toHaveBeenCalledWith(upload.item, 'abandon', {}));
  });

  it('不带版本的请求重新发送先确认：写明可能重复发表，给出查看该讨论的入口；取消零变化，确认后才发出（AC#13）', async () => {
    const comment = uncertainOf('thread', null, true);
    const { host, workbench, controller, navigate, settle } = setup({ scene: { attention: [comment.item] } });
    controller.requests = [comment.request];
    await settle();
    action(host, 'resend').click();
    const dialog = document.querySelector<HTMLElement>('[data-testid="attention-resend-dialog"]')!;
    expect(dialog.textContent).toContain('重新发送可能让它重复生效（例如重复发表同一条评论）');
    dialog.querySelector<HTMLButtonElement>('[data-testid="attention-resend-cancel"]')!.click();
    expect(workbench.attend).not.toHaveBeenCalled();
    action(host, 'resend').click();
    document.querySelector<HTMLButtonElement>('[data-testid="attention-resend-view"]')!.click();
    expect(navigate).toHaveBeenCalledWith('/pull/pr-1');
    action(host, 'resend').click();
    document.querySelector<HTMLButtonElement>('[data-testid="attention-resend-confirm"]')!.click();
    await vi.waitFor(() => expect(workbench.attend).toHaveBeenCalledWith(comment.item, 'resend', {}));
  });
});

describe('本机副本需要修复的条目（ADMIN-US-236）', () => {
  const action = (host: HTMLElement, id: string) =>
    host.querySelector<HTMLButtonElement>(`[data-testid="attention-action"][data-action="${id}"]`)!;
  const dialogOf = () => document.querySelector<HTMLElement>('[data-testid="attention-move-mirror-dialog"]');
  const mirrorItem = localCopyItem({ subkind: 'mirror', cause: 'mirror-write', at: 1, count: 2 });
  const reloadItem = localCopyItem({
    subkind: 'reload',
    unfinished: false,
    cause: 'precondition_mismatch',
    at: 2,
    unpushed: 3,
    branches: ['调整报价'],
    current: null,
    branchId: null,
    commitId: null
  });

  it('「搬到新分支」先开确认框：写明搬几条、新分支名是「找回」加日期时间、搬完回到原来的位置；返回不执行；确认后带着确认框里的名称交给内核并写出结果', async () => {
    const { host, q, workbench, settle } = setup({ scene: { attention: [mirrorItem] } });
    await settle();
    const card = q('attention-item')!;
    expect(card.dataset['kind']).toBe('local-copy');
    expect(card.dataset['subkind']).toBe('mirror');
    expect(card.textContent).toContain('有 2 条修改存到了不该存的位置，修改没有丢');
    action(host, 'move-mirror').click();
    const dialog = dialogOf()!;
    const name = dialog.querySelector('[data-testid="mirror-move-confirm"] [data-user-content]')!.textContent!;
    expect(name).toMatch(/^找回 \S/);
    expect(dialog.querySelector('[data-testid="mirror-move-confirm"]')?.textContent).toBe(
      `把这 2 条修改搬到新分支「${name}」？搬完回到原来的位置；全程在此设备上完成，不需要联网`
    );
    expect(dialog.querySelector('[data-testid="mirror-move-unsaved"]')).toBeNull();
    dialog.querySelector<HTMLButtonElement>('[data-testid="mirror-move-cancel"]')!.click();
    await vi.waitFor(() => expect(dialogOf()).toBeNull());
    expect(workbench.attend).not.toHaveBeenCalled();
    action(host, 'move-mirror').click();
    const again = dialogOf()!;
    const shown = again.querySelector('[data-testid="mirror-move-confirm"] [data-user-content]')!.textContent;
    again.querySelector<HTMLButtonElement>('[data-testid="mirror-move-accept"]')!.click();
    await vi.waitFor(() => expect(workbench.attend).toHaveBeenCalledWith(mirrorItem, 'move-mirror', { name: shown }));
    await vi.waitFor(() => expect(q('attention-result')?.textContent).toBe('已完成'));
    expect(dialogOf()).toBeNull();
  });

  it('有未保存的输入时「搬到新分支」被拦下、不开确认框，交给控制器提示', async () => {
    const { host, controller, workbench, settle } = setup({ scene: { attention: [mirrorItem] } });
    await settle();
    controller.ensureSaved.mockImplementation(() => {
      throw new Error('unsaved');
    });
    action(host, 'move-mirror').click();
    await vi.waitFor(() => expect(controller.failure).toHaveBeenCalledOnce());
    expect(dialogOf()).toBeNull();
    expect(workbench.attend).not.toHaveBeenCalled();
  });

  it('动作的停用原因读内核给的：搬到新分支没有编辑权时停用并读出原因，重新载入写明本页不能移除副本，点了都不执行；离线时内核的原因仍先读出、不写联网后可用，内核放行时重新载入写离线，搬到新分支不需要联网', async () => {
    const { host, workbench, settle, set } = setup({ scene: { attention: [mirrorItem, reloadItem] } });
    workbench.localCopyBlocked.mockImplementation((_item, id) =>
      id === 'move-mirror' ?
        '没有编辑权，修改放不回分支：重新载入本机副本时可以先导出再放弃'
      : '此页面不能移除工作台副本，无法重新载入本机副本'
    );
    set({});
    await settle();
    expect(workbench.localCopyBlocked).toHaveBeenCalledWith(mirrorItem, 'move-mirror');
    expect(action(host, 'move-mirror').getAttribute('aria-disabled')).toBe('true');
    expect(action(host, 'move-mirror').title).toBe('没有编辑权，修改放不回分支：重新载入本机副本时可以先导出再放弃');
    expect(action(host, 'reload').getAttribute('aria-disabled')).toBe('true');
    expect(action(host, 'reload').title).toBe('此页面不能移除工作台副本，无法重新载入本机副本');
    action(host, 'move-mirror').click();
    action(host, 'reload').click();
    expect(dialogOf()).toBeNull();
    expect(workbench.attend).not.toHaveBeenCalled();
    // 离线：内核的原因联网之后照旧成立，仍先读出它，不写「联网后可用」
    set({ online: false });
    expect(action(host, 'reload').title).toBe('此页面不能移除工作台副本，无法重新载入本机副本');
    expect(action(host, 'reload').title).not.toContain('联网后可用');
    // 内核放行时需要联网的重新载入离线写离线；搬到新分支不需要联网
    workbench.localCopyBlocked.mockReturnValue(null);
    set({ online: false });
    expect(action(host, 'reload').title).toBe('当前离线。联网后可用；离线时不会发出请求');
    expect(action(host, 'move-mirror').getAttribute('aria-disabled')).toBeNull();
  });

  it('重新载入本机副本（ADMIN-US-236 步骤二）：点它开修复对话框、不经内核的 attend；本页有未保存的输入时不开、交给控制器提示', async () => {
    const { host, workbench, controller, settle, set } = setup({ scene: { attention: [reloadItem] } });
    workbench.localCopyBlocked.mockReturnValue(null);
    set({});
    await settle();
    action(host, 'reload').click();
    await settle();
    expect(controller.reloadCopy).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-testid="repair-dialog"]')).not.toBeNull();
    expect(workbench.attend).not.toHaveBeenCalled();
    document.querySelector('[data-testid="repair-dialog"]')!.remove();
    const refused = new CollaborationError('unsaved', '有未保存的输入');
    controller.reloadCopy.mockImplementationOnce(() => {
      throw refused;
    });
    action(host, 'reload').click();
    await settle();
    expect(controller.failure).toHaveBeenCalledWith(refused);
    expect(document.querySelector('[data-testid="repair-dialog"]')).toBeNull();
  });
});

describe('退出确认里「先去推送」落在本页（ADMIN-US-234 AC#1）', () => {
  const key = 'admin-collaboration-goto-push:u1';

  it('已在工作台里时，页面挂载就切到记下的那条分支，读一次即清；已在那条分支上时不切', () => {
    window.sessionStorage.setItem(key, 'task-2');
    const first = setup();
    expect(first.controller.openTask).toHaveBeenCalledExactlyOnceWith('task-2');
    expect(window.sessionStorage.getItem(key)).toBeNull();
    first.dispose();
    window.sessionStorage.setItem(key, 'task-1');
    const second = setup();
    expect(second.controller.openTask).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(key)).toBeNull();
  });

  it('工作台还在首次载入时不取，留给内核进入工作台之后读', () => {
    window.sessionStorage.setItem(key, 'task-2');
    const { controller } = setup({
      controller: loading => {
        loading.spaceLoading = true;
      }
    });
    expect(controller.openTask).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(key)).toBe('task-2');
  });

  it('没有记下分支时什么都不做', () => {
    const { controller } = setup();
    expect(controller.openTask).not.toHaveBeenCalled();
  });
});
