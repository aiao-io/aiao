import { AiaoRxUniqueViolationError } from '@aiao/rx';
import { renewEntityWriteExpectations } from '@aiao/rx-model';
import { computeCommitExchangeRecordFingerprint } from '@aiao/rx-plugin-working-tree/exchange';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commitBatchLimit } from '../commit.js';
import { taskCommit } from '../commit.testing.js';
import {
  CollaborationError,
  type Audit,
  type Command,
  type Commit,
  type CommitContent,
  type CommitPage,
  type CommitSummary,
  type Identity,
  type Permission,
  type PullRequest,
  type PullRequestDetail,
  type Records,
  type WorkspaceSignal,
  type WorkspaceSummary
} from '../model.js';
import { CollaborationReader, type WorkspaceEntry } from '../reader.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from '../server/admin-stack.testing.js';
import { legacyMerge } from '../server/legacy-merge.testing.js';
import { teamSignalPayload } from '../team-signal.js';
import { answerTabs } from './account-channel.js';
import { BranchManagement } from './branch-management.js';
import type { UpdatePlan } from './branch-update.js';
import { carryRefusal } from './carry.js';
import { draftKey } from './conflict-plan.js';
import { CollaborationController } from './controller.js';
import { registerWorkbenchDropper, workbenchCopy } from './device-copy.js';
import { tokenDigest } from './invitation-link.js';
import { mergedItems } from './merged-branch.js';
import { uncertainItem } from './pending-requests.js';
import { memoryRepairStore } from './repair-store.js';
import { ShellLocationSignal } from './shell-location.js';
import { unpushedBranches } from './sign-out-confirm.js';
import { SpaceLock, type SpaceLocks } from './space-lock.js';
import { MemoryChannelHub, MemoryLocks } from './space-lock.testing.js';
import type { SuccessorMovePlan } from './succeeded-branch.js';
import { SyncWorkbench } from './sync-workbench.js';
import { autoRetryWindowMs, pendingPrefix, TaskLedger, type Context } from './task-ledger.js';
import type { RecordChange, TeamScope } from './team-database.js';
import { browserServer, memoryDownload, stackReads } from './team-server.testing.js';
import { sharedBranchId, type SpaceCoordinator } from './team-tasks.js';
import { accountHub, memoryStorage, MemoryTeamDatabase, seedTaskBranch } from './team.testing.js';
import { testPointsKey } from './test-points.js';
import { teamPageOf, teamSummary } from './view.testing.js';
import { writeOrder } from './write-order.js';
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }));
vi.mock('@aiao/rx-model', async importOriginal => {
  const original = await importOriginal<typeof import('@aiao/rx-model')>();
  return { ...original, renewEntityWriteExpectations: vi.fn(original.renewEntityWriteExpectations) };
});
const controllers: CollaborationController[] = [];
/** 另存落地之后的两种结果提示：原分支已跟上云端；之后又存的修改留在原分支上。 */
const forkFollowed = '已另存为新分支，原分支已跟上云端，原变更请求仍对应原分支；下一步是为新分支创建变更请求';
const forkKept = '已另存为新分支；之后在原分支上保存的修改没有带走，仍留在原分支。下一步是为新分支创建变更请求';
/** 夹具工作区的共享分支根（共享头的初值）：初始化时的标识生成器恒给 'id'。 */
const root = 'id';
const alice: Identity = { id: 'alice', email: 'alice@example.test', verified: true };
const aliceTask: Context = { userId: 'alice', teamId: 'team', appId: 'assets', taskId: 'task' };
function browserStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
    removeItem: (key: string) => map.delete(key)
  };
}
/** 每个作用域一个内存团队库：同一作用域重开拿到同一个（像浏览器里同名的 IndexedDB 库），关闭只做记号。 */
function teamDatabases() {
  const opened = new Map<string, MemoryTeamDatabase>();
  const open = async (scope: TeamScope) => {
    const key = JSON.stringify([scope.userId, scope.teamId, scope.appId]);
    const database = opened.get(key) ?? new MemoryTeamDatabase(scope);
    database.closed = false;
    opened.set(key, database);
    return database;
  };
  const of = (userId = 'alice', teamId = 'team') => opened.get(JSON.stringify([userId, teamId, 'assets']))!;
  /** 删掉一个作用域的库（像 `dropStorage()`）：之后再开拿到一份全新的。 */
  const drop = (scope: TeamScope) => void opened.delete(JSON.stringify([scope.userId, scope.teamId, scope.appId]));
  return { open, of, drop };
}
/**
 * 已登录、选中团队并打开了自己的任务 `task` 的控制器。服务端是内存里的整套服务端（平台的命令入口加 Admin 的引擎），下发接口经
 * {@link memoryDownload}；团队页、回执与数据模式的读取各有替身；团队库是内存桩，任务分支从共享分支根建出。
 */
async function setup(coordinate?: SpaceCoordinator, opts: { readonly noDocument?: boolean } = {}) {
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('localStorage', browserStorage());
  vi.stubGlobal('sessionStorage', browserStorage());
  if (!opts.noDocument) {
    // 最小 document 桩：控制器在进入工作台后监听 visibilitychange（ADMIN-US-263 AC#4），用例经 dispatchEvent 驱动它
    const documentListeners = new Map<string, Array<(event: Event) => void>>();
    vi.stubGlobal('document', {
      visibilityState: 'visible',
      addEventListener: (type: string, fn: (event: Event) => void) => {
        const list = documentListeners.get(type) ?? [];
        list.push(fn);
        documentListeners.set(type, list);
      },
      removeEventListener: (type: string, fn: (event: Event) => void) => {
        documentListeners.set(
          type,
          (documentListeners.get(type) ?? []).filter(listener => listener !== fn)
        );
      },
      dispatchEvent: (event: Event) => {
        for (const fn of documentListeners.get(event.type) ?? []) fn(event);
        return true;
      }
    });
  }
  const storage = memoryStorage();
  const databases = teamDatabases();
  const ledger = new TaskLedger(storage);
  const controller = new CollaborationController(
    '/test',
    databases.open,
    ledger,
    undefined,
    coordinate,
    memoryRepairStore()
  );
  controllers.push(controller);
  // 标识生成器恒给 'id'：共享分支根（也是共享头）就是 'id'
  const space = AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin: alice, schema: assetSchema },
    { now: 1, id: () => 'id' }
  );
  space.state.tasks['task'] = {
    id: 'task',
    name: 'Task',
    ownerId: 'alice',
    base: root,
    head: root,
    originTaskId: null,
    succeededFrom: null,
    originBase: null,
    archivedAt: null,
    deletedAt: null,
    stateRevision: 0,
    stateChangedAt: null,
    stateChangedBy: null,
    pastOwners: [],
    versionAuthors: [],
    transfer: null
  };
  controller.user = alice;
  controller.workspace = { teamId: 'team', appId: 'assets', name: 'Team' };
  controller.snapshot = teamSummary(space.state, alice);
  await controller.tasks.login('alice');
  vi.spyOn(controller.reader, 'team').mockResolvedValue(teamPageOf(controller.snapshot));
  vi.spyOn(controller.reader, 'receipt').mockResolvedValue({ status: 'unknown' });
  receiptsFromReader(controller);
  readsFrom(controller, space);
  vi.spyOn(controller.reader, 'schema').mockResolvedValue(assetSchema);
  const download = memoryDownload(space);
  const exchange = vi
    .spyOn(controller.downloads, 'page')
    .mockImplementation(async (_workspace, branch, after) => download(branch, after));
  await controller.openTask('task');
  return { controller, storage, ledger, space, exchange, databases, database: databases.of() };
}
// 待我审核（ADMIN-US-265）随每份团队页重读：多数用例的团队页是替身，读取函数同样给替身（空），专门的用例另行改写
beforeEach(() => {
  vi.spyOn(CollaborationReader.prototype, 'reviewInbox').mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
  controllers.splice(0).forEach(c => c.dispose());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
/**
 * 回执只有一份替身，挂在 Admin 的回执上：走平台的命令查的是平台的回执（ADMIN-US-290 阶段 E2），这里也由那一份替身回答。到哪一边查由
 * `command-route.spec.ts` 与 `controller-commands.spec.ts` 核对。
 */
function receiptsFromReader(controller: CollaborationController): void {
  vi.spyOn(controller.commands, 'receipt').mockImplementation((workspace, { operationId }) =>
    controller.reader.receipt(workspace, operationId)
  );
}
/** 翻译命令、写明拒绝的原因要按标识读的几项：取自服务端此刻的状态。 */
function readsFrom(controller: CollaborationController, space: AdminTestStack): void {
  const reads = stackReads(space);
  vi.spyOn(controller.reader, 'refHead').mockImplementation(reads.refHead);
  vi.spyOn(controller.reader, 'pullRequest').mockImplementation(reads.pullRequest);
  vi.spyOn(controller.reader, 'candidateSummary').mockImplementation(reads.candidateSummary);
  vi.spyOn(controller.reader, 'reviewBranch').mockImplementation(reads.reviewBranch);
  vi.spyOn(controller.reader, 'issueRecords').mockImplementation(reads.issueRecords);
}
let serial = 0;
/**
 * 让命令与团队页都走内存服务端：命令照浏览器的写法经 HTTP 发到组合入口（{@link browserServer}），走平台的由平台的命令入口与常设扩展裁决，
 * Admin 自己的由引擎裁决，回执到执行它的那一边查；团队页每次从服务端状态重新算出。用于新建任务、恢复、导入与分叉这类要服务端配合的流程。
 * 交回只作记录的 `commands.send`。
 */
function live(controller: CollaborationController, space: AdminTestStack) {
  vi.stubGlobal('fetch', browserServer(space, '/test').fetch);
  const session = { access_token: space.server.tokenOf(alice.id), user: { id: alice.id } };
  const auth = { getSession: async () => ({ data: { session }, error: null }) };
  vi.spyOn(controller.session, 'auth', 'get').mockReturnValue({ auth } as unknown as SupabaseClient);
  vi.mocked(controller.commands.receipt).mockRestore();
  vi.mocked(controller.reader.receipt).mockImplementation(stackReads(space).receipt);
  vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
  return vi.spyOn(controller.commands, 'send');
}
/** 以另一台设备的身份直接向服务端上传任务 `task` 的一个提交（改分类名），返回提交 ID。 */
async function uploadFromAnotherDevice(space: AdminTestStack, taskId = 'task', name = '另一台设备') {
  const parent = space.state.tasks[taskId].head;
  const commit = taskCommit({
    id: `remote-${++serial}`,
    parent,
    authorId: 'alice',
    message: name,
    changes: diffAssets({}, { [`category-${serial}`]: { entity: 'AssetCategory', fields: { name } } })
  });
  await space.run(
    alice,
    {
      type: 'upload',
      register: null,
      taskId,
      expectedHead: parent,
      commits: [commit],
      operationId: `op-${serial}`
    } as Command,
    {
      now: Date.now(),
      id: () => `server-${++serial}`
    }
  );
  return commit.commitId;
}
function authFixture(userId = 'alice') {
  const session: Session = {
    access_token: 'access',
    refresh_token: 'refresh',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: {
      id: userId,
      email: `${userId}@example.test`,
      email_confirmed_at: '2026-11-16',
      app_metadata: {},
      user_metadata: {},
      aud: 'authenticated',
      created_at: '2026-11-16'
    }
  };
  let listener: (event: string, session: Session | null) => void = () => undefined;
  const auth = {
    getSession: vi.fn().mockResolvedValue({ data: { session }, error: null }),
    getUser: vi.fn().mockResolvedValue({ data: { user: session.user }, error: null }),
    signInWithOtp: vi.fn().mockResolvedValue({ error: null }),
    verifyOtp: vi.fn().mockResolvedValue({ data: { session }, error: null }),
    refreshSession: vi.fn().mockResolvedValue({ data: { session }, error: null }),
    signOut: vi.fn().mockResolvedValue({ error: null }),
    onAuthStateChange: vi.fn((callback: (event: string, session: Session | null) => void) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    })
  };
  const channel = {
    on: vi.fn().mockReturnThis(),
    subscribe: vi.fn().mockReturnThis(),
    presenceState: vi.fn(() => ({})),
    track: vi.fn().mockResolvedValue('ok')
  };
  vi.mocked(createClient).mockReturnValue({
    auth,
    channel: vi.fn().mockReturnValue(channel),
    removeChannel: vi.fn().mockResolvedValue('ok')
  } as unknown as ReturnType<typeof createClient>);
  return { session, auth, channel, emit: (event: string, value: Session | null) => listener(event, value) };
}
async function initialized(userId = 'alice', opts: { readonly noDocument?: boolean } = {}) {
  const setupValue = await setup(undefined, opts);
  const fixture = authFixture(userId);
  vi.spyOn(setupValue.controller.api, 'config').mockResolvedValue({
    supabaseUrl: 'http://auth.test',
    supabaseKey: 'public-key',
    quota: { versions: 100_000, storage: 1_000_000_000, share: 100, historyHint: 10_000 }
  });
  vi.spyOn(setupValue.controller.reader, 'workspaces').mockResolvedValue([
    { teamId: 'team', appId: 'assets', name: 'Team' }
  ]);
  await setupValue.controller.initialize();
  return { ...setupValue, ...fixture };
}
/**
 * 刷新页面：释放原控制器，以同一批团队库与给定账本新建控制器——新会话里任务都还没解锁、团队库也没打开；
 * 团队页、数据模式与下发接口照常走内存服务端，回执由用例自己给。
 */
async function reload(
  previous: CollaborationController,
  space: AdminTestStack,
  open: (scope: TeamScope) => Promise<MemoryTeamDatabase>,
  ledger: TaskLedger
) {
  previous.dispose();
  const controller = new CollaborationController('/test', open, ledger);
  controllers.push(controller);
  controller.user = alice;
  await controller.tasks.login('alice');
  vi.spyOn(controller.reader, 'team').mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
  receiptsFromReader(controller);
  vi.spyOn(controller.reader, 'schema').mockResolvedValue(assetSchema);
  const download = memoryDownload(space);
  vi.spyOn(controller.downloads, 'page').mockImplementation(async (_workspace, branch, after) =>
    download(branch, after)
  );
  return controller;
}
/** 待确认的上传（账本里任务 `task` 的那一条）。 */
const pendingUpload = (ledger: TaskLedger) => ledger.read(aliceTask)!.uploads[0];

/** 推送（ADMIN-US-229）：工作树有条目时按当前捕获位存成一个版本，再上传本机未确认的版本——内核在确认条确认之后做的两步。 */
async function push(controller: CollaborationController, confirmExpired = false): Promise<void> {
  await saveVersion(controller);
  await controller.uploadVersions(confirmExpired);
}
/** 下一次另存由服务端接受：存下版本、登记新分支，团队页随之读得到它。 */
function acceptFork(controller: CollaborationController, space: AdminTestStack, lost?: Error) {
  vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
  return vi.spyOn(controller.commands, 'send').mockImplementationOnce(async (_workspace, command) => {
    const fork = command as unknown as { id: string; name: string; commits: Commit[] };
    const head = fork.commits.at(-1)!.commitId;
    const { id, name } = fork;
    for (const record of fork.commits) space.store.add({ record, candidateId: null });
    space.state.tasks[id] = {
      ...space.state.tasks['task'],
      id,
      name,
      ownerId: 'alice',
      base: root,
      head,
      originTaskId: 'task',
      deletedAt: null,
      pastOwners: []
    };
    if (lost) throw lost;
    return { taskId: id, head };
  });
}
/** 另存已被服务端接受、回执却丢了：待确认记录在，新分支在云端，「确认结果」查得到回执。`edit` 为 false 时带走的是已有的修改。 */
async function lostFork(context: Awaited<ReturnType<typeof setup>>, edit = true) {
  const { controller, space, database } = context;
  if (edit) database.edit('preserved');
  acceptFork(controller, space, new TypeError('network'));
  await expect(controller.fork('Saved fork')).rejects.toThrow('network');
  const [request] = controller.pendingRequests();
  const value = { taskId: request.command!['id'], head: request.range!.head };
  vi.mocked(controller.reader.receipt).mockImplementation(async (_workspace, id) =>
    id === request.operationId ? { status: 'accepted', value } : { status: 'unknown' }
  );
  return request;
}
/** 接上真实的同步工作台：控制器每次变化都重算 ↑N，数出来的记进本机记录。 */
function workbenchOn(controller: CollaborationController): SyncWorkbench {
  vi.spyOn(controller, 'initialize').mockResolvedValue();
  const session = Object.assign(new EventTarget(), {
    user: alice,
    online: true,
    expiresAt: Date.now() + 3_600_000,
    guardLogout: () => () => undefined
  });
  const workbench = new SyncWorkbench({
    session: session as never,
    createController: () => controller,
    storage: memoryStorage(),
    events: new EventTarget(),
    schedule: callback => callback(),
    location: new ShellLocationSignal()
  });
  workbench.registerTeamDatabaseFactory((() => undefined) as never);
  workbench.controller();
  return workbench;
}
/** 已排上的重算都读完、记完。 */
const settled = () => new Promise(resolve => setTimeout(resolve));
/** 之后的重算都读得慢：切走时还没读完，改不回先前记错的数，也来不及补上漏记的。 */
function slowCounts(database: MemoryTeamDatabase): void {
  const diff = database.tree.diff;
  vi.spyOn(database.tree, 'diff').mockImplementation(async options => {
    await new Promise(resolve => setTimeout(resolve, 20));
    return diff(options);
  });
}
/**
 * 停在「Task」上的两个标签页，共用一个团队库与一份本机记录；第二个带着算 ↑N 的工作台。
 * @param busy 第二个标签页每拿到一次共享锁（轮到它跟随）时问一次；答是时它正忙着重绘，过一会儿才执行、放开
 */
async function twoTabs(busy: () => boolean = () => false) {
  const locks = new MemoryLocks();
  const hub = new MemoryChannelHub();
  const following: SpaceLocks = {
    request: (name, options, callback) =>
      locks.request(name, options, async lock => {
        const turn = lock && options.mode === 'shared' && name.startsWith('admin-collaboration-space:');
        if (turn && busy()) await new Promise(resolve => setTimeout(resolve, 40));
        return callback(lock);
      })
  };
  const tab =
    (id: string, held: SpaceLocks = locks): SpaceCoordinator =>
    scope =>
      new SpaceLock(JSON.stringify([scope.userId, scope.teamId, scope.appId]), id, held, hub.open());
  const { controller: a, space, storage, databases, ledger } = await setup(tab('tab-a'));
  ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
  const b = new CollaborationController(
    '/test',
    databases.open,
    new TaskLedger(storage),
    undefined,
    tab('tab-b', following)
  );
  controllers.push(b);
  b.user = alice;
  b.snapshot = teamSummary(space.state, alice);
  await b.tasks.login('alice');
  vi.spyOn(b.reader, 'team').mockResolvedValue(teamPageOf(b.snapshot));
  await b.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
  return { a, b, space, database: databases.of(), ledger, storage, workbench: workbenchOn(b) };
}
/** 只存版本、不上传：按当前捕获位，说明是分支名（同旧版的固定说明）。 */
async function saveVersion(controller: CollaborationController): Promise<void> {
  controller.ensureSaved();
  const status = await controller.teamDatabase()?.tree.status();
  if (status?.entryCount) await controller.commitConfirmed(controller.task!.name, status);
}

describe('session verification and access recovery', () => {
  it('verifies online identity, caches a bounded offline grant and uses provider OTP APIs', async () => {
    const { controller, auth } = await initialized();
    expect(auth.getUser).toHaveBeenCalledWith('access');
    expect(controller.workspaces).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem('admin-collaboration-session:/test:identity')!).user.id).toBe('alice');
    await controller.sendCode('alice@example.test');
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'alice@example.test',
      options: { shouldCreateUser: true }
    });
    await controller.verify('alice@example.test', '123456');
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: 'alice@example.test', token: '123456', type: 'email' });
    await controller.logout();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(localStorage.getItem('admin-collaboration-session:/test:identity')).toBeNull();
  });
  it('退出时清掉上一个账号留下的提示：未登录面板也渲染提示条，不能把退出前的成功提示带过去', async () => {
    const { controller } = await initialized();
    controller.notify('已复制到分支，尚未推送', 'success');
    await controller.logout();
    expect(controller.message).toBe('');
  });
  it('keeps token refresh enabled after an offline cold start and refreshes on reconnect', async () => {
    vi.mocked(createClient).mockClear();
    const { controller, auth } = await initialized();
    const options = vi.mocked(createClient).mock.calls.at(-1)?.[2];
    expect(options).toMatchObject({ auth: { autoRefreshToken: true } });
    vi.stubGlobal('navigator', { onLine: false });
    controller.online = false;
    vi.stubGlobal('navigator', { onLine: true });
    await controller.reconnect();
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(controller.online).toBe(true);
  });

  it('keeps failed OTP requests unauthenticated and never trusts an unconfirmed email', async () => {
    const { controller, auth } = await initialized();
    await controller.lock();
    auth.verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: new Error('invalid code') });
    await expect(controller.verify('alice@example.test', 'bad')).rejects.toThrow('登录失败，请稍后重试');
    auth.signInWithOtp.mockResolvedValueOnce({ error: new Error('rate limited') });
    await expect(controller.sendCode('alice@example.test')).rejects.toThrow('登录失败，请稍后重试');
    auth.getUser.mockResolvedValueOnce({ data: { user: { id: 'alice', email: 'alice@example.test' } }, error: null });
    await expect(controller.verify('alice@example.test', '123456')).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(controller.user).toBeNull();
  });
  it('把 Supabase Auth 的错误换成产品词条：GoTrue 的英文原文不直接显示给用户，也不锁会话', async () => {
    const { controller, auth } = await initialized();
    await controller.lock();
    const authError = (message: string, code: string, status: number) =>
      Object.assign(new Error(message), { code, status });
    auth.verifyOtp.mockResolvedValueOnce({
      data: { session: null },
      error: authError('Token has expired or is invalid', 'otp_expired', 403)
    });
    await expect(controller.verify('alice@example.test', '000000')).rejects.toMatchObject({
      code: 'invalid',
      message: '验证码已过期或无效，请重新获取',
      details: { authCode: 'otp_expired', status: 403 }
    });
    auth.signInWithOtp.mockResolvedValueOnce({
      error: authError('email rate limit exceeded', 'over_email_send_rate_limit', 429)
    });
    await expect(controller.sendCode('alice@example.test')).rejects.toMatchObject({
      code: 'limit',
      message: '发送过于频繁，请稍后再试'
    });
    auth.verifyOtp.mockResolvedValueOnce({
      data: { session: null },
      error: authError('brand new', 'brand_new_code', 400)
    });
    await expect(controller.verify('alice@example.test', '000000')).rejects.toMatchObject({
      code: 'unavailable',
      message: '登录失败，请稍后重试',
      details: { authCode: 'brand_new_code', status: 400 }
    });
  });
  it('keeps a verified warm task editable when the provider expires its offline session, but explicit logout locks it', async () => {
    const { controller, emit, database } = await initialized();
    await controller.openTask('task');
    vi.stubGlobal('navigator', { onLine: false });
    emit('SIGNED_OUT', null);
    database.edit();
    await saveVersion(controller);
    expect(controller.user?.id).toBe('alice');
    expect(controller.task).toMatchObject({ saved: 0, unpushed: 1 });
    await controller.logout();
    expect(controller.user).toBeNull();
    expect(controller.task).toBeNull();
    expect(database.closed).toBe(true);
  });
  it('locks original user data and closes its team database before adopting another verified session', async () => {
    const { controller, ledger, database } = await initialized('bob');
    expect(controller.user?.id).toBe('bob');
    expect(controller.task).toBeNull();
    expect(ledger.list('alice')[0].locked).toBe(true);
    expect(database.closed).toBe(true);
    expect(controller.tasks.database).toBeUndefined();
    expect(() => controller.tasks.assert(aliceTask)).toThrow('工作台里的修改已锁定');
  });
  it('restores a cached offline context without issuing requests and rejects an expired grant', async () => {
    const { controller, storage, databases, database } = await initialized();
    database.edit();
    controller.dispose();
    vi.stubGlobal('navigator', { onLine: false });
    const cold = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(cold);
    const workspaces = vi.spyOn(cold.reader, 'workspaces');
    await cold.initialize();
    expect(vi.mocked(createClient).mock.calls.at(-1)?.[2]).toMatchObject({ auth: { autoRefreshToken: true } });
    expect(cold.user?.id).toBe('alice');
    expect(cold.offlineDrafts.map(entry => entry.context.taskId)).toEqual(['task']);
    expect(workspaces).not.toHaveBeenCalled();
    await cold.refresh();
    expect(cold.online).toBe(false);
    const grant = JSON.parse(localStorage.getItem('admin-collaboration-session:/test:identity')!);
    localStorage.setItem('admin-collaboration-session:/test:identity', JSON.stringify({ ...grant, expiresAt: 1 }));
    const expired = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(expired);
    await expect(expired.initialize()).rejects.toMatchObject({ code: 'locked' });
    expect(expired.user).toBeNull();
    expect(expired.offlineDrafts).toEqual([]);
  });
  it('云端目录和团队页仍未返回时打开本机副本，云端响应回来后保留已打开的分支', async () => {
    const { controller, storage, space, databases, database, ledger } = await initialized();
    const workspace = { teamId: 'team', appId: 'assets', name: 'Team' };
    ledger.markSpaceLoaded({ userId: alice.id, teamId: 'team', appId: 'assets' });
    ledger.rememberWorkbench(alice.id, workspace);
    database.edit();
    controller.dispose();
    const local = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(local);
    vi.spyOn(local.api, 'config').mockImplementation(() => controller.api.config());
    const directory = Promise.withResolvers<WorkspaceEntry[]>();
    const team = Promise.withResolvers<ReturnType<typeof teamPageOf>>();
    vi.spyOn(local.reader, 'workspaces').mockReturnValue(directory.promise);
    vi.spyOn(local.reader, 'team').mockReturnValue(team.promise);
    const exchange = vi.spyOn(local.downloads, 'page');
    const opening = local.initialize();
    void opening.catch(() => undefined);
    await vi.waitFor(() => expect(local.cachedWorkbench()).toEqual(workspace));
    await local.selectWorkspace(workspace, { localFirst: true });
    expect(local.directoryLoaded).toBe(false);
    expect(local.snapshot).toBeNull();
    expect(local.teamDatabase()).toBe(database);
    expect(local.task).toMatchObject({ saved: 1, branchId: database.active });
    const branch = local.task?.branchId;
    directory.resolve([workspace]);
    team.resolve(teamPageOf(teamSummary(space.state, alice)));
    await opening;
    await vi.waitFor(() => expect(local.snapshot).not.toBeNull());
    expect(local.directoryLoaded).toBe(true);
    expect(local.teamDatabase()).toBe(database);
    expect(local.task?.branchId).toBe(branch);
    expect(exchange).not.toHaveBeenCalled();
  });

  it('后台目录确认权限被撤销时清除已打开的副本，忽略迟到的团队页', async () => {
    const { controller, storage, space, databases, database, ledger } = await initialized();
    const workspace = { teamId: 'team', appId: 'assets', name: 'Team' };
    ledger.markSpaceLoaded({ userId: alice.id, teamId: 'team', appId: 'assets' });
    ledger.rememberWorkbench(alice.id, workspace);
    controller.dispose();
    const local = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(local);
    vi.spyOn(local.api, 'config').mockImplementation(() => controller.api.config());
    const directory = Promise.withResolvers<WorkspaceEntry[]>();
    const team = Promise.withResolvers<ReturnType<typeof teamPageOf>>();
    vi.spyOn(local.reader, 'workspaces').mockReturnValue(directory.promise);
    vi.spyOn(local.reader, 'team').mockReturnValue(team.promise);
    const opening = local.initialize();
    void opening.catch(() => undefined);
    await vi.waitFor(() => expect(local.cachedWorkbench()).toEqual(workspace));
    await local.selectWorkspace(workspace, { localFirst: true });
    expect(local.teamDatabase()).toBe(database);
    directory.resolve([]);
    await opening;
    team.resolve(teamPageOf(teamSummary(space.state, alice)));
    await vi.waitFor(() => expect(database.closed).toBe(true));
    expect(ledger.list(alice.id)[0].locked).toBe(true);
    expect(local.cachedWorkbench()).toBeNull();
    expect(local.teamDatabase()).toBeUndefined();
    expect(local.snapshot).toBeNull();
  });

  it('冷启动时 Auth 拒绝了本机会话（邮箱已改成未验证）：没有身份、不读工作台，此设备上这个账号的分支记录全部锁定，「此设备上的数据」里的副本为已锁定（契约 C01，ADMIN-US-280 AC#6）', async () => {
    const { controller, storage, databases, ledger, auth } = await initialized();
    await controller.selectWorkspace(controller.workbench()!);
    expect(ledger.list('alice').map(entry => entry.locked)).toEqual([false]);
    controller.dispose();
    auth.getUser.mockResolvedValue({
      data: { user: { id: 'alice', email: 'alice@example.test', email_confirmed_at: null } },
      error: null
    } as never);
    const cold = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(cold);
    vi.spyOn(cold.api, 'config').mockImplementation(() => controller.api.config());
    const workspaces = vi.spyOn(cold.reader, 'workspaces');
    await cold.initialize();
    expect(cold.user).toBeNull();
    expect(workspaces).not.toHaveBeenCalled();
    expect(ledger.list('alice').map(entry => entry.locked)).toEqual([true]);
    expect(workbenchCopy(storage, 'alice')?.locked).toBe(true);
  });
  it('会话失效时锁上的分支记录：同一账号用验证码重新登录之后仍锁着，联网读到工作台的团队页（确认仍有权限）才全部解锁、不只是落脚的那一条，「此设备上的数据」里的副本恢复正常（契约 C01，ADMIN-US-280 AC#6）', async () => {
    const { controller, ledger, storage } = await initialized();
    await controller.selectWorkspace(controller.workbench()!);
    await controller.createBranch('盘点', 'stay');
    const locks = () => ledger.list('alice').map(entry => entry.locked);
    expect(locks()).toEqual([false, false]);
    await controller.failure(new CollaborationError('unauthenticated', '会话已失效，请重新登录'));
    expect(controller.user).toBeNull();
    expect(locks()).toEqual([true, true]);
    await controller.verify('alice@example.test', '123456');
    expect(controller.user?.id).toBe('alice');
    expect(locks()).toEqual([true, true]);
    expect(workbenchCopy(storage, 'alice')?.locked).toBe(true);
    await controller.selectWorkspace(controller.workbench()!);
    expect(locks()).toEqual([false, false]);
    expect(workbenchCopy(storage, 'alice')?.locked).toBe(false);
  });
  it('工作台开着时联网重读到团队页：此前锁着、还没联网重新验证的分支记录一起解锁；离线时不重读，锁着的仍锁着（契约 C01）', async () => {
    const { controller, ledger } = await initialized();
    await controller.selectWorkspace(controller.workbench()!);
    await controller.createBranch('盘点', 'stay');
    ledger.write(aliceTask, entry => ({ ...entry!, locked: true }));
    vi.stubGlobal('navigator', { onLine: false });
    await controller.refresh();
    expect(ledger.read(aliceTask)?.locked).toBe(true);
    vi.stubGlobal('navigator', { onLine: true });
    await controller.refresh();
    expect(ledger.read(aliceTask)?.locked).toBe(false);
  });
  it('重读到的团队页比手上的旧、被丢弃：不算确认仍有权限，锁着的分支记录仍锁着（契约 C01 修订第 ⑥ 项）', async () => {
    const { controller, ledger } = await initialized();
    await controller.selectWorkspace(controller.workbench()!);
    await controller.createBranch('盘点', 'stay');
    const snapshot = controller.snapshot!;
    vi.mocked(controller.reader.team).mockResolvedValueOnce(
      teamPageOf({ ...snapshot, revision: snapshot.revision - 1 })
    );
    ledger.lock('alice');
    await controller.refresh();
    expect(controller.snapshot?.revision).toBe(snapshot.revision);
    expect(ledger.list('alice').map(entry => entry.locked)).toEqual([true, true]);
  });
  it('重读团队页在途期间另一个标签页锁上了副本（退出工作台、被移出、退出账号）：迟到的读取不解锁，在途时再刷新共用的那一次同样不解锁；之后再发出的读取照常解锁（契约 C01 修订第 ⑥ 项）', async () => {
    const { controller, ledger, storage } = await initialized();
    await controller.selectWorkspace(controller.workbench()!);
    await controller.createBranch('盘点', 'stay');
    const locks = () => ledger.list('alice').map(entry => entry.locked);
    const page = teamPageOf(controller.snapshot!);
    const gate = Promise.withResolvers<void>();
    vi.mocked(controller.reader.team).mockImplementationOnce(async () => {
      await gate.promise;
      return page;
    });
    const reads = vi.mocked(controller.reader.team).mock.calls.length;
    const first = controller.refresh();
    new TaskLedger(storage).lock('alice');
    const joined = controller.refresh();
    gate.resolve();
    await Promise.all([first, joined]);
    expect(vi.mocked(controller.reader.team).mock.calls.length - reads).toBe(1);
    expect(locks()).toEqual([true, true]);
    await controller.refresh();
    expect(locks()).toEqual([false, false]);
  });
  it('进入工作台时团队页的读取在途期间另一个标签页锁上了副本：读到之后不按它解锁整个工作台，没落脚的分支记录仍锁着（契约 C01 修订第 ⑥ 项）', async () => {
    const { controller, ledger, storage } = await initialized();
    await controller.selectWorkspace(controller.workbench()!);
    await controller.createBranch('盘点', 'stay');
    const page = teamPageOf(controller.snapshot!);
    const gate = Promise.withResolvers<void>();
    vi.mocked(controller.reader.team).mockImplementationOnce(async () => {
      await gate.promise;
      return page;
    });
    const entering = controller.selectWorkspace(controller.workbench()!);
    new TaskLedger(storage).lock('alice');
    gate.resolve();
    await entering;
    // 落脚的那一条由进入之后的定位置另行处理；这里核对的是整个工作台的解锁（unlockConfirmed）没有按这份读取发生
    const others = ledger.list('alice').filter(entry => entry.branchId !== controller.task?.branchId);
    expect(others.map(entry => entry.locked)).toEqual([true]);
  });
  it('进入工作台时团队页的读取在途期间另一个标签页锁上了副本：进入之后定位置停到的那一条同样仍锁着（按读取发出之前的锁定戳确认）；之后再进入照常解锁（契约 C01 修订第 ⑥ 项）', async () => {
    const { controller, ledger, storage } = await initialized();
    await controller.selectWorkspace(controller.workbench()!);
    await controller.createBranch('盘点', 'stay');
    const locks = () => ledger.list('alice').map(entry => entry.locked);
    const page = teamPageOf(controller.snapshot!);
    const gate = Promise.withResolvers<void>();
    vi.mocked(controller.reader.team).mockImplementationOnce(async () => {
      await gate.promise;
      return page;
    });
    const entering = controller.selectWorkspace(controller.workbench()!);
    new TaskLedger(storage).lock('alice');
    gate.resolve();
    await entering;
    expect(controller.task).not.toBeNull();
    expect(locks()).toEqual([true, true]);
    await controller.selectWorkspace(controller.workbench()!);
    expect(locks()).toEqual([false, false]);
  });
  it('打开分支之前重读团队页，读取在途期间另一个标签页锁上了副本：迟到的读取不算确认，打开的这条分支记录仍锁着（契约 C01 修订第 ⑥ 项）', async () => {
    const { controller, ledger, storage } = await setup();
    await controller.switchBranch(null);
    const page = teamPageOf(controller.snapshot!);
    const gate = Promise.withResolvers<void>();
    vi.mocked(controller.reader.team).mockImplementationOnce(async () => {
      await gate.promise;
      return page;
    });
    const opening = controller.openTask('task');
    new TaskLedger(storage).lock('alice');
    gate.resolve();
    await opening;
    expect(controller.task?.context).toEqual(aliceTask);
    expect(ledger.read(aliceTask)?.locked).toBe(true);
  });

  it('离线进入载入过的工作台：不发请求打开团队库、回到库里当前的分支，工作台名取在线进入时记下的；没载入过的要求联网（ADMIN-US-237 AC#5）', async () => {
    const { controller, storage, databases, database, ledger } = await initialized();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    ledger.rememberWorkbench('alice', { teamId: 'team', appId: 'assets', name: '团队甲' });
    database.edit();
    controller.dispose();
    vi.stubGlobal('navigator', { onLine: false });
    const cold = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(cold);
    await cold.initialize();
    const exchange = vi.spyOn(cold.downloads, 'page');
    const team = vi.spyOn(cold.reader, 'team');
    await expect(cold.enterSpaceOffline({ teamId: 'other', appId: 'assets' })).rejects.toMatchObject({
      code: 'offline'
    });
    expect(cold.spaceLoadedOnDevice({ teamId: 'team', appId: 'assets' })).toBe(true);
    expect(cold.spaceLoadedOnDevice({ teamId: 'other', appId: 'assets' })).toBe(false);
    await cold.enterSpaceOffline({ teamId: 'team', appId: 'assets' });
    expect(cold.workspace).toEqual({ teamId: 'team', appId: 'assets', name: '团队甲' });
    expect(cold.snapshot).toBeNull();
    expect(cold.teamDatabase()).toBe(database);
    expect(cold.task).toMatchObject({ saved: 1, branchId: database.active });
    expect(exchange).not.toHaveBeenCalled();
    expect(team).not.toHaveBeenCalled();
  });
  it('读过的数据模式清单随本机副本落盘：离线进入时按上次在线读到的版本从本机取清单，不发请求（ADMIN-US-239）', async () => {
    const { controller, storage, databases, ledger } = await initialized();
    await controller.selectWorkspace(controller.workbench()!);
    const online = await controller.loadSchema();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    controller.dispose();
    vi.stubGlobal('navigator', { onLine: false });
    const cold = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(cold);
    await cold.initialize();
    const read = vi.spyOn(cold.reader, 'schema');
    await cold.enterSpaceOffline({ teamId: 'team', appId: 'assets' });
    expect(cold.snapshot).toBeNull();
    await expect(cold.loadSchema()).resolves.toEqual(online);
    expect(read).not.toHaveBeenCalled();
  });
  it('在线读到团队页时就取回当前版本的数据模式清单并落盘：在线期间没打开过要清单的页面，离线时照样从本机取到，不发请求（ADMIN-US-239、ADMIN-US-256 AC#2 仅在此设备的分支离线更新）', async () => {
    const { controller, storage, databases, ledger } = await initialized();
    const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
    await controller.selectWorkspace(controller.workbench()!);
    const version = controller.snapshot!.schemaVersion;
    await vi.waitFor(() => expect(ledger.schemaManifest(scope, version)).toEqual(assetSchema));
    ledger.markSpaceLoaded(scope);
    controller.dispose();
    vi.stubGlobal('navigator', { onLine: false });
    const cold = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(cold);
    await cold.initialize();
    const read = vi.spyOn(cold.reader, 'schema');
    await cold.enterSpaceOffline({ teamId: 'team', appId: 'assets' });
    await expect(cold.loadSchema()).resolves.toEqual(assetSchema);
    expect(read).not.toHaveBeenCalled();
  });
  it('部署里唯一的工作区：在线进入时记下这个身份进入的工作台，此设备留有副本；读到的清单里没有时为 null（ADMIN-US-237）', async () => {
    const { controller, ledger } = await initialized();
    expect(controller.workbench()).toEqual({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(controller.rememberedWorkbench()).toBeNull();
    expect(controller.hasDeviceCopy()).toBe(false);
    await controller.selectWorkspace(controller.workbench()!);
    expect(ledger.workbench('alice')).toEqual({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(controller.rememberedWorkbench()).toEqual({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(controller.hasDeviceCopy()).toBe(true);
    controller.workspaces = [];
    expect(controller.workbench()).toBeNull();
  });
  it('同步工作台在身份变化时释放控制器并锁定本机任务；普通释放（页面卸载）不锁', async () => {
    const { controller, ledger, database } = await initialized();
    database.edit();
    controller.dispose({ lockTasks: true });
    expect(ledger.list('alice').map(entry => entry.locked)).toEqual([true]);
  });
  it('同步工作台在退出时释放控制器：删掉该用户在这个浏览器会话里的冲突选择草稿，别的账号的不动；普通释放（页面卸载）都保留（ADMIN-US-255 AC#6）', async () => {
    const { controller, databases, storage } = await setup();
    const drafts = memoryStorage();
    vi.stubGlobal('sessionStorage', drafts);
    const mine = draftKey({ userId: 'alice', teamId: 'team', appId: 'assets', scenario: 'pr:1' });
    const other = draftKey({ userId: 'bob', teamId: 'team', appId: 'assets', scenario: 'pr:1' });
    drafts.setItem(mine, '{}');
    drafts.setItem(other, '{}');
    controller.dispose();
    expect([drafts.getItem(mine), drafts.getItem(other)]).toEqual(['{}', '{}']);
    const signedOut = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(signedOut);
    signedOut.user = alice;
    signedOut.dispose({ lockTasks: true });
    expect([drafts.getItem(mine), drafts.getItem(other)]).toEqual([null, '{}']);
  });
  it('工作台副本被移除（ADMIN-US-234 AC#5、AC#6）：离开工作台、关闭团队库，停在说明页；本机记录不锁，修改仍在库里（删库由调用方随后进行）', async () => {
    const { controller, ledger, database } = await setup();
    database.edit();
    controller.unsavedInput = true;
    await controller.leaveRemoved();
    expect(controller.removedCopy).toBe(true);
    expect(controller.workspace).toBeNull();
    expect(controller.snapshot).toBeNull();
    expect(controller.task).toBeNull();
    expect(controller.unsavedInput).toBe(false);
    expect(database.closed).toBe(true);
    expect(ledger.read(aliceTask)?.locked).toBe(false);
  });
  it('失去编辑权（仍能读工作台）：分支保持打开、本机修改原样保留，本机记录不锁、库不关（ADMIN-US-233 AC#1）', async () => {
    const { controller, ledger, database } = await setup();
    database.edit();
    const branchId = controller.task!.branchId;
    const demoted = structuredClone(controller.snapshot!);
    demoted.members[0].permissions = ['read'];
    vi.mocked(controller.reader.team).mockResolvedValue(teamPageOf(demoted));
    await controller.refresh();
    expect(controller.task?.branchId).toBe(branchId);
    expect(database.branches.get(branchId)?.entries).toHaveLength(1);
    expect(ledger.read(aliceTask)?.locked).toBe(false);
    expect(database.closed).toBe(false);
  });
});
describe('client concurrency and recovery', () => {
  it('closes the team database only after the editor has been told to unmount when the session locks', async () => {
    const { controller, database } = await setup();
    const seen: { task: unknown; closed: boolean }[] = [];
    controller.addEventListener('change', () => seen.push({ task: controller.task, closed: database.closed }));
    await controller.lock();
    expect(seen[0]).toEqual({ task: null, closed: false });
    expect(database.closed).toBe(true);
    expect(controller.user).toBeNull();
  });

  it('accepts an invitation through the platform RPC without the command entry or a receipt (ADMIN-US-290 phase M)', async () => {
    const { controller } = await setup();
    const workspace = { teamId: 'new-team', appId: 'assets', name: 'new-team' };
    controller.workspace = null;
    controller.snapshot = null;
    const command = vi.spyOn(controller.commands, 'send');
    const accept = vi
      .spyOn(controller.members, 'acceptInvitation')
      .mockResolvedValue({ teamId: 'new-team', userId: 'alice' });
    vi.spyOn(controller.reader, 'workspaces').mockResolvedValue([workspace]);
    await controller.acceptInvitation('new-team', 'assets', 'invite', 'token');
    expect(accept).toHaveBeenCalledWith('new-team', 'invite', 'token');
    expect(command).not.toHaveBeenCalled();
    expect(controller.reader.receipt).not.toHaveBeenCalled();
    expect(controller.workspace).toEqual(workspace);
    expect(controller.pendingRequests()).toEqual([]);
  });

  it('阶段 M 之前留在本机的成员调整与撤回邀请记录：进入工作台之后清掉并提示一次，不出现在需要处理里；已有提示时不盖掉它（ADMIN-US-290）', async () => {
    const { controller, storage } = await setup();
    // 记录在进入之前就在本机（升级之前留下的）：换到另一个工作台模拟带着旧记录进入
    const scope = { userId: 'alice', teamId: 'team', appId: 'orders' };
    const retired = (operationId: string, type: string) =>
      JSON.stringify({
        operationId,
        type,
        branchId: null,
        branchName: null,
        createdAt: 1,
        command: { type },
        range: null,
        code: 'unavailable',
        missing: false
      });
    storage.setItem(`${pendingPrefix(scope)}member-op`, retired('member-op', 'member'));
    storage.setItem(`${pendingPrefix(scope)}revoke-op`, retired('revoke-op', 'revoke_invite'));
    controller.notify('别的提示', 'error');
    controller.workspace = { teamId: 'team', appId: 'orders', name: 'Orders' };
    controller.changed();
    expect(controller.message).toBe('别的提示');
    expect(controller.pendingRequests()).toEqual([]);
    controller.notify('');
    controller.changed();
    expect(controller.message).toBe(
      '此设备上有升级之前没确认结果的成员或邀请操作：成员与邀请改由平台处理之后已无法确认，记录已清除，请到「成员与权限」与「邀请记录」页核对现状'
    );
    expect(storage.getItem(`${pendingPrefix(scope)}member-op`)).toBeNull();
    expect(storage.getItem(`${pendingPrefix(scope)}revoke-op`)).toBeNull();
    controller.notify('');
    controller.changed();
    expect(controller.message).toBe('');
  });

  it('clears malformed pending data instead of blocking future commands', async () => {
    const { controller, storage } = await setup();
    const key = `${pendingPrefix({ userId: 'alice', teamId: 'team', appId: 'assets' })}broken`;
    storage.setItem(key, '{malformed');
    expect(controller.pendingRequests()).toEqual([]);
    expect(storage.getItem(key)).toBeNull();
  });

  it('serializes durable actions until their previous receipt and snapshot are confirmed', async () => {
    const { controller } = await setup();
    const delayed = Promise.withResolvers<NonNullable<typeof controller.snapshot>>();
    vi.mocked(controller.reader.team).mockReturnValueOnce(delayed.promise.then(teamPageOf));
    const send = vi.spyOn(controller.commands, 'send').mockResolvedValue({});
    const first = controller.run({ type: 'policy', stages: [], expectedVersion: 1 }, 'first');
    await vi.waitFor(() => expect(controller.reader.team).toHaveBeenCalledTimes(2));
    const second = controller.run({ type: 'policy', stages: [], expectedVersion: 2 }, 'second');
    const completed = Promise.all([first, second]);
    delayed.resolve(controller.snapshot!);
    await completed;
    expect(send.mock.calls.map(([, command]) => command.operationId)).toEqual(['first', 'second']);
    expect(controller.pendingRequests()).toEqual([]);
  });
  it('cancels queued durable actions when their original identity or workspace is locked', async () => {
    const { controller } = await setup();
    const delayed = Promise.withResolvers<Record<string, unknown>>();
    const send = vi.spyOn(controller.commands, 'send').mockReturnValueOnce(delayed.promise);
    const first = controller.run({ type: 'policy', stages: [], expectedVersion: 1 }, 'first');
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const second = controller.run({ type: 'policy', stages: [], expectedVersion: 2 }, 'second');
    const outcomes = Promise.allSettled([first, second]);
    await controller.logout();
    delayed.resolve({});
    expect(await outcomes).toEqual([
      { status: 'rejected', reason: expect.objectContaining({ code: 'cancelled' }) },
      { status: 'rejected', reason: expect.objectContaining({ code: 'cancelled' }) }
    ]);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('retains the original request ID after an unknown outcome and queries its receipt before retrying', async () => {
    const { controller } = await setup();
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.run({ type: 'policy', stages: [], expectedVersion: 1 }, 'operation')).rejects.toThrow(
      'network'
    );
    expect(controller.pendingRequests().map(request => request.operationId)).toEqual(['operation']);
    vi.mocked(controller.reader.receipt).mockResolvedValue({ status: 'accepted', value: { policyVersion: 2 } });
    await controller.retryRequest('operation');
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.pendingRequests()).toEqual([]);
  });
  it('does not assign a late upload receipt to the next user or erase the original upload', async () => {
    const { controller, ledger, database } = await setup();
    database.edit();
    let finish: (value: Record<string, unknown>) => void = () => undefined;
    const send = vi.spyOn(controller.commands, 'send').mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const syncing = push(controller);
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    const { head } = pendingUpload(ledger);
    await controller.logout();
    controller.user = { id: 'bob', email: 'bob@example.test', verified: true };
    await controller.tasks.login('bob');
    finish({ head });
    await expect(syncing).rejects.toMatchObject({ code: 'cancelled' });
    expect(controller.user.id).toBe('bob');
    expect(controller.task).toBeNull();
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: root, uploads: [{ head }] });
  });
  it('preserves saved edits made while an upload is in flight in the next working tree', async () => {
    const { controller, ledger, database } = await setup();
    database.edit('original');
    let finish: (value: Record<string, unknown>) => void = () => undefined;
    const send = vi.spyOn(controller.commands, 'send').mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const syncing = push(controller);
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    const { head } = pendingUpload(ledger);
    database.edit('newer');
    finish({ head });
    await syncing;
    expect(controller.task).toMatchObject({ saved: 1, unpushed: 0, remoteHead: head, localHead: head });
    expect(database.branch().entries.map(unit => unit.entityId)).toEqual(['newer']);
    expect(database.commits.get(head)?.units.map(unit => unit.entityId)).toEqual(['original']);
  });
  it('commits the whole working tree as one normal commit authored by the user and resends the very same commit on retry', async () => {
    const { controller, database } = await setup();
    database.edit('c');
    database.edit('d');
    const units = structuredClone(database.branch().entries);
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(push(controller)).rejects.toThrow('network');
    const first = send.mock.calls[0][1];
    if (first.type !== 'upload') throw new Error('expected an upload');
    expect(first).toMatchObject({ taskId: 'task', expectedHead: root });
    expect(first.commits).toHaveLength(1);
    const [commit] = first.commits;
    expect(commit).toMatchObject({ kind: 'normal', parentIds: [root], authorId: 'alice', message: 'Task' });
    expect(commit.units).toEqual(units);
    expect(commit.contentFingerprint).toBe(computeCommitExchangeRecordFingerprint(commit));
    expect(controller.task).toMatchObject({ saved: 0, unpushed: 1 });
    send.mockResolvedValueOnce({ head: commit.commitId });
    await push(controller);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1]).toEqual(first);
    expect(controller.task).toMatchObject({ uploads: [], remoteHead: commit.commitId, unpushed: 0 });
  });
  it('uploads every unsynced local version in order, not only the latest', async () => {
    const { controller, database } = await setup();
    database.edit('a');
    await saveVersion(controller);
    database.edit('b');
    await saveVersion(controller);
    expect(controller.task?.unpushed).toBe(2);
    const send = vi.spyOn(controller.commands, 'send').mockImplementation(async (_workspace, command) => ({
      head: command.type === 'upload' ? command.commits.at(-1)?.commitId : undefined
    }));
    await push(controller);
    const [upload] = send.mock.calls.map(([, command]) => command);
    if (upload.type !== 'upload') throw new Error('expected an upload');
    expect(upload.commits.map(commit => commit.parentIds[0])).toEqual([root, upload.commits[0].commitId]);
    expect(controller.task).toMatchObject({ unpushed: 0, remoteHead: upload.commits[1].commitId });
  });
  it('syncs nothing for an empty working tree without unsynced commits and never forms an empty commit', async () => {
    const { controller, database } = await setup();
    const send = vi.spyOn(controller.commands, 'send');
    await push(controller);
    expect(send).not.toHaveBeenCalled();
    expect(database.log.filter(entry => entry.startsWith('commit:'))).toEqual([]);
  });
  it('ignores an old upload rejection after changing accounts', async () => {
    const { controller, database } = await setup();
    database.edit();
    let reject: (reason: unknown) => void = () => undefined;
    const send = vi.spyOn(controller.commands, 'send').mockImplementation(
      () =>
        new Promise((_resolve, failure) => {
          reject = failure;
        })
    );
    const syncing = push(controller).catch(error => controller.failure(error));
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    await controller.logout();
    controller.user = { id: 'bob', email: 'bob@example.test', verified: true };
    await controller.tasks.login('bob');
    reject(new CollaborationError('forbidden', 'old account revoked'));
    await syncing;
    expect(controller.user?.id).toBe('bob');
    expect(controller.message).not.toBe('old account revoked');
  });
  it('另存的回执丢失：记下按分支的待确认记录（不存版本内容、只存版本范围）；「确认结果」查到已接受后在本机落地、原分支跟上云端、切到新分支（ADMIN-US-232 AC#2）', async () => {
    const { controller, ledger, space, database } = await setup();
    database.edit('preserved');
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.fork('Saved fork')).rejects.toThrow('network');
    const [request] = controller.pendingRequests();
    expect(request).toMatchObject({ type: 'fork', branchId: 'task', code: 'network', missing: false });
    expect(request.command).toMatchObject({ type: 'fork', taskId: 'task', expectedHead: root, name: 'Saved fork' });
    expect(request.command).not.toHaveProperty('commits');
    const sent = send.mock.calls[0][1] as Extract<Command, { type: 'fork' }>;
    expect(sent.commits).toHaveLength(1);
    expect(sent.commits[0]).toMatchObject({ parentIds: [root], authorId: 'alice' });
    expect(sent.commits[0].contentFingerprint).toBe(computeCommitExchangeRecordFingerprint(sent.commits[0]));
    const head = sent.commits.at(-1)!.commitId;
    expect(request.range).toEqual({ expectedHead: root, head });
    // 回执丢失期间：条目只作提示，不停用原分支的推送与再次另存（D-29，C13）
    expect(uncertainItem(request).blocks).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    // 服务端其实已经接受了这次另存：回执查得到，新任务在团队页里
    const forkId = request.command!['id'] as string;
    space.state.tasks[forkId] = {
      id: forkId,
      name: 'Saved fork',
      ownerId: 'alice',
      base: root,
      head,
      originTaskId: 'task',
      succeededFrom: null,
      originBase: null,
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      pastOwners: [],
      versionAuthors: [],
      transfer: null
    };
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    vi.mocked(controller.reader.receipt).mockResolvedValue({ status: 'accepted', value: { taskId: forkId, head } });
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.task).toMatchObject({
      context: { taskId: forkId },
      localHead: head,
      remoteHead: head,
      unpushed: 0
    });
    // 原分支已在本机跟上云端分支头：没有本机版本、没有待确认的上传，另存标记清掉
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: root, uploads: [] });
    expect(ledger.read(aliceTask)?.forkArchive).toBeUndefined();
    await controller.openTask('task');
    expect(controller.task).toMatchObject({ localHead: root, remoteHead: root, unpushed: 0, saved: 0 });
  });
  it('另存的回执丢失后「重试」：重新导出同一段版本、沿用原幂等键，服务端按幂等返回；之后原分支跟上、切到新分支（ADMIN-US-232 AC#2）', async () => {
    const { controller, space, database } = await setup();
    database.edit('preserved');
    const send = vi
      .spyOn(controller.commands, 'send')
      .mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试'));
    await expect(controller.fork('Saved fork')).rejects.toMatchObject({ code: 'unavailable' });
    const [request] = controller.pendingRequests();
    const forkId = request.command!['id'] as string;
    const head = request.range!.head;
    // 重试按原幂等键送达：服务端登记了新分支（只多出这一条）
    send.mockImplementationOnce(async () => {
      space.state.tasks[forkId] = {
        id: forkId,
        name: 'Saved fork',
        ownerId: 'alice',
        base: root,
        head,
        originTaskId: 'task',
        succeededFrom: null,
        originBase: null,
        archivedAt: null,
        deletedAt: null,
        stateRevision: 0,
        stateChangedAt: null,
        stateChangedBy: null,
        pastOwners: [],
        versionAuthors: [],
        transfer: null
      };
      return { taskId: forkId, head };
    });
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    await controller.retryRequest(request.operationId);
    expect(send.mock.calls.map(([, command]) => command.operationId)).toEqual([
      request.operationId,
      request.operationId
    ]);
    expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1]);
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.task).toMatchObject({ context: { taskId: forkId }, localHead: head, remoteHead: head });
    expect(Object.values(space.state.tasks).filter(task => task.originTaskId === 'task')).toHaveLength(1);
  });
  it('工作台已登记新的数据模式、应用还没发布：分叉的修改照样能另存到云端并切过去，不下载版本；原分支回到云端已确认的头，等应用更新后点「拉取」跟上（ADMIN-US-292）', async () => {
    const { controller, space, database, ledger } = await setup();
    database.edit('preserved');
    const send = acceptFork(controller, space);
    const page = vi.mocked(controller.downloads.page).mockClear();
    const version = controller.snapshot!.schemaVersion;
    controller.appSchemaVersion = version - 1;
    expect(controller.schemaDirection()).toBe('app-older');
    expect(controller.copySuperseded()).toBe(false);
    await controller.fork('Saved fork');
    expect(send).toHaveBeenCalledTimes(1);
    expect(page).not.toHaveBeenCalled();
    expect(controller.task).toMatchObject({ name: 'Saved fork', unpushed: 0, saved: 0 });
    expect(controller.message).toContain('应用更新之后在原分支点「拉取」跟上云端');
    // 修改已另存走：原分支不再有未推送的，也不会再另存一次
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: root, unpushed: 0, uploads: [] });
    expect(ledger.read(aliceTask)?.forkArchive).toBeUndefined();
    // 应用更新之后回到原分支，照常跟上云端
    const remote = await uploadFromAnotherDevice(space);
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    controller.appSchemaVersion = version;
    await controller.openTask('task');
    await controller.fetchRemote();
    expect(controller.task).toMatchObject({ localHead: remote, unpushed: 0, saved: 0 });
  });
  it('应用比工作台旧时，在「分支已删除」条目上把已存成版本的修改另存走：条目随之消失，不能再另存出第二条（ADMIN-US-292 AC#5）', async () => {
    const { controller, space, database } = await setup();
    database.edit('preserved');
    await saveVersion(controller);
    expect(controller.task).toMatchObject({ unpushed: 1, saved: 0 });
    space.state.tasks['task'].deletedAt = 1;
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    await controller.refresh(true);
    controller.appSchemaVersion = controller.snapshot!.schemaVersion - 1;
    const send = acceptFork(controller, space);
    const management = new BranchManagement(controller, () => controller.task?.unpushed ?? 0);
    expect(management.deletedBranches()).toMatchObject([{ entry: { context: aliceTask }, unpushed: 1 }]);
    await management.attend('task', 'fork', 'Saved fork');
    expect(controller.task).toMatchObject({ name: 'Saved fork', unpushed: 0, saved: 0 });
    expect(await controller.tasks.branchRows(aliceTask)).toEqual([]);
    expect(management.deletedBranches().filter(branch => branch.unpushed > 0)).toEqual([]);
    // 原分支已经打不开，不叫用户回去拉取
    expect(controller.message).toBe('已另存为新分支；下一步是为新分支创建变更请求');
    await expect(management.attend('task', 'fork', 'Saved again')).rejects.toMatchObject({ code: 'empty' });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('分支已移交给别人、此设备还有修改：原所有者另存为新分支之后在本机落地并切过去，原分支不再有未推送的修改（ADMIN-US-254 AC#9）', async () => {
    const { controller, space, database, ledger } = await setup();
    database.edit('preserved');
    Object.assign(space.state.tasks['task'], { ownerId: 'bob', pastOwners: ['alice'] });
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    await controller.refresh(true);
    acceptFork(controller, space);
    await controller.fork('Saved fork');
    expect(controller.task).toMatchObject({ name: 'Saved fork', unpushed: 0, saved: 0 });
    expect(controller.message).toBe('已另存为新分支；下一步是为新分支创建变更请求');
    expect(await controller.tasks.branchRows(aliceTask)).toEqual([]);
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0, uploads: [] });
  });
  it('移交走的分支不是当前分支时，条目上的「另存为新分支」先停到它再另存；没有本机副本的不能取回（ADMIN-US-254 AC#9）', async () => {
    const { controller, space, database, ledger } = await setup();
    database.edit('preserved');
    await controller.switchBranch(null);
    Object.assign(space.state.tasks['task'], { ownerId: 'bob', pastOwners: ['alice'] });
    space.state.tasks['gone'] = { ...space.state.tasks['task'], id: 'gone', name: 'Gone' };
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    await controller.refresh(true);
    acceptFork(controller, space);
    const management = new BranchManagement(controller, () => controller.task?.unpushed ?? 0);
    expect(management.transferredBranches()).toMatchObject([{ ownerId: 'bob', unpushed: 1 }]);
    await management.attend('task', 'fork', 'Saved fork');
    expect(controller.task).toMatchObject({ name: 'Saved fork', unpushed: 0, saved: 0 });
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0, uploads: [] });
    await expect(controller.openTask('gone')).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('另存的回执丢失之后副本换了更新的应用：重试在发出之前就拒绝，待确认的记录留着（ADMIN-US-292 AC#8）', async () => {
    const { controller, ledger, database } = await setup();
    database.edit('preserved');
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.fork('Saved fork')).rejects.toThrow('network');
    const [request] = controller.pendingRequests();
    controller.appSchemaVersion = controller.snapshot!.schemaVersion;
    vi.spyOn(ledger, 'copySchemaVersion').mockReturnValue(controller.appSchemaVersion + 1);
    await expect(controller.retryRequest(request.operationId)).rejects.toMatchObject({ code: 'schema-mismatch' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.pendingRequests()).toHaveLength(1);
  });
  it('「确认结果」查到另存已被接受、副本却已由更新的应用打开过：提示刷新页面，待确认的记录与原分支上的修改都留着；换上新应用之后再确认即落地，云端只有一条新分支（ADMIN-US-292 AC#8）', async () => {
    const context = await setup();
    const { controller, ledger, space } = context;
    const request = await lostFork(context);
    controller.appSchemaVersion = controller.snapshot!.schemaVersion;
    const newer = vi.spyOn(ledger, 'copySchemaVersion').mockReturnValue(controller.appSchemaVersion + 1);
    await expect(controller.confirmRequest(request.operationId)).rejects.toMatchObject({ code: 'schema-mismatch' });
    expect(controller.pendingRequests()).toMatchObject([
      { operationId: request.operationId, code: 'schema-mismatch', missing: false }
    ]);
    expect(controller.task).toMatchObject({ context: aliceTask });
    expect((await controller.tasks.branchRows(aliceTask)).map(row => row.recordId)).toEqual(['preserved']);
    newer.mockRestore();
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.task).toMatchObject({ name: 'Saved fork', unpushed: 0, saved: 0 });
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0, uploads: [] });
    expect(Object.values(space.state.tasks).filter(task => task.originTaskId === 'task')).toHaveLength(1);
  });
  it('「确认结果」查到另存已被接受、落地时却切不了分支（另一个标签页正占着）：记录留着，再点一次接着落地（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, ledger } = context;
    const request = await lostFork(context);
    vi.spyOn(controller.tasks, 'adoptFork').mockRejectedValueOnce(
      new CollaborationError('running', '另一个标签页正在进入工作台', { operation: 'enter' })
    );
    await expect(controller.confirmRequest(request.operationId)).rejects.toMatchObject({ code: 'running' });
    expect(controller.pendingRequests()).toMatchObject([
      { operationId: request.operationId, code: 'running', missing: false }
    ]);
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.task).toMatchObject({ name: 'Saved fork', unpushed: 0, saved: 0 });
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0, uploads: [] });
  });
  it('修改已落到新分支、只是最后没切过去：记录已清，不会再确认一遍，也没有可再另存的（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, ledger } = context;
    const request = await lostFork(context);
    vi.spyOn(controller, 'openTask').mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂时不可用'));
    await expect(controller.confirmRequest(request.operationId)).rejects.toMatchObject({ code: 'unavailable' });
    expect(controller.pendingRequests()).toEqual([]);
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0, uploads: [] });
    await controller.openTask(String(request.command!['id']));
    expect(controller.task).toMatchObject({ name: 'Saved fork', unpushed: 0, saved: 0 });
  });
  it.each([
    ['应用与工作台同一版', 0],
    ['应用比工作台旧（ADMIN-US-292 AC#5）', 1]
  ])('另存发出之后、确认之前又存的修改随新分支走，一项都不丢：%s（ADMIN-US-232 AC#2）', async (_name, older) => {
    const context = await setup();
    const { controller, database, ledger } = context;
    const request = await lostFork(context);
    database.edit('later');
    controller.appSchemaVersion = controller.snapshot!.schemaVersion - older;
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    const forkId = String(request.command!['id']);
    // 后存的那一项还没到云端：新分支上算未推送，本机记录同样记着（退出账号之前据它提醒）
    expect(controller.task).toMatchObject({ context: { taskId: forkId }, name: 'Saved fork', unpushed: 1, saved: 0 });
    const fork = { ...aliceTask, taskId: forkId };
    expect((await controller.tasks.branchRows(fork)).map(row => row.recordId)).toEqual(['later']);
    expect(ledger.read(fork)).toMatchObject({ remoteHead: request.range!.head, unpushed: 1 });
    expect(await controller.tasks.branchRows(aliceTask)).toEqual([]);
    expect(ledger.read(aliceTask)?.forkArchive).toBeUndefined();
  });
  it('回执丢失之后离线放弃了原分支上的修改、又存了新的，联网再确认另存：新分支从云端打开，内容是当时发出的；新存的留在原分支上（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, database } = context;
    await uploadFromAnotherDevice(context.space);
    const request = await lostFork(context);
    controller.online = false;
    await controller.discardUnpushed();
    database.edit('fresh');
    controller.online = true;
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    expect(controller.message).toBe(forkKept);
    expect(controller.forkedFrom('task')).toBe('kept');
    const forkId = String(request.command!['id']);
    expect(controller.task).toMatchObject({
      context: { taskId: forkId },
      name: 'Saved fork',
      remoteHead: request.range!.head,
      unpushed: 0,
      saved: 0
    });
    expect(await controller.tasks.branchRows({ ...aliceTask, taskId: forkId })).toEqual([]);
    expect((await controller.tasks.branchRows(aliceTask)).map(row => row.recordId)).toEqual(['fresh']);
    expect(controller.pendingRequests()).toEqual([]);
  });
  it('新分支已建好、原分支还没跟上时又存了修改（别的标签页）：再带一次，一项都不留在原分支上（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, database, ledger, space } = context;
    const cloudHead = await uploadFromAnotherDevice(space);
    const request = await lostFork(context);
    const adopt = controller.tasks.adoptFork.bind(controller.tasks);
    vi.spyOn(controller.tasks, 'adoptFork').mockImplementationOnce(async (...landing) => {
      const carried = await adopt(...landing);
      database.edit('last-moment');
      return carried;
    });
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    const fork = { ...aliceTask, taskId: String(request.command!['id']) };
    expect(controller.task).toMatchObject({ name: 'Saved fork', unpushed: 1, saved: 0 });
    expect(controller.message).toBe(forkFollowed);
    expect((await controller.tasks.branchRows(fork)).map(row => row.recordId)).toEqual(['last-moment']);
    expect(await controller.tasks.branchRows(aliceTask)).toEqual([]);
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: cloudHead, unpushed: 0 });
  });
  it('确认之前已从分支菜单打开过新分支：之后又存的修改照样带过去，原分支跟上云端（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, database, ledger, space } = context;
    const cloudHead = await uploadFromAnotherDevice(space);
    const request = await lostFork(context);
    database.edit('later');
    const fork = { ...aliceTask, taskId: String(request.command!['id']) };
    await controller.openTask(fork.taskId);
    expect(controller.task).toMatchObject({ context: fork, unpushed: 0, saved: 0 });
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    expect(controller.task).toMatchObject({ context: fork, unpushed: 1, saved: 0 });
    expect(controller.message).toBe(forkFollowed);
    expect((await controller.tasks.branchRows(fork)).map(row => row.recordId)).toEqual(['later']);
    expect(ledger.read(fork)).toMatchObject({ remoteHead: request.range!.head, unpushed: 1 });
    expect(await controller.tasks.branchRows(aliceTask)).toEqual([]);
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: cloudHead, unpushed: 0 });
    expect(ledger.read(aliceTask)?.forkArchive).toBeUndefined();
  });
  it('新分支已建好、原分支跟上云端时断网：接着存的修改在下一次确认时一并带走（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, database, exchange, ledger, space } = context;
    const cloudHead = await uploadFromAnotherDevice(space);
    const request = await lostFork(context);
    exchange.mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.confirmRequest(request.operationId)).rejects.toThrow('network');
    expect(controller.pendingRequests()).toMatchObject([{ operationId: request.operationId, code: 'network' }]);
    expect(controller.task).toMatchObject({ context: aliceTask });
    database.edit('after-interruption');
    await controller.confirmPendingRequests();
    const fork = { ...aliceTask, taskId: String(request.command!['id']) };
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.task).toMatchObject({ context: fork, unpushed: 1, saved: 0 });
    expect((await controller.tasks.branchRows(fork)).map(row => row.recordId)).toEqual(['after-interruption']);
    expect(await controller.tasks.branchRows(aliceTask)).toEqual([]);
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: cloudHead, unpushed: 0 });
    expect(controller.message).toBe(forkFollowed);
  });
  it('新分支在此设备上已有自己的修改：之后又存在原分支上的不硬接过去，留在原分支并写明，仍可带到另一条新分支（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, database, space } = context;
    await controller.loadSchema();
    await uploadFromAnotherDevice(space);
    const request = await lostFork(context);
    const later = { operation: 'insert', entity: 'AssetCategory', id: 'later', fields: { name: '后来的' } } as const;
    await database.writeChanges([later], ['AssetCategory']);
    const fork = { ...aliceTask, taskId: String(request.command!['id']) };
    await controller.openTask(fork.taskId);
    database.edit('own');
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    expect(controller.message).toBe(forkKept);
    expect((await controller.tasks.branchRows(fork)).map(row => row.recordId)).toEqual(['own']);
    await controller.openTask('task');
    expect(controller.task).toMatchObject({ saved: 1 });
    // 再点「另存为新分支」：服务端不会收，先拒绝并指向能用的那条路，修改不存成版本，仍带得走
    await expect(controller.fork('再另存一条')).rejects.toMatchObject({ code: 'state' });
    expect(controller.task).toMatchObject({ saved: 1 });
    expect(controller.carryBlocker()).toBeNull();
    await controller.createBranch('另放一处', 'carry');
    expect(controller.task).toMatchObject({ name: '另放一处', saved: 1 });
    expect((await controller.tasks.branchRows(controller.task!.context)).map(row => row.recordId)).toEqual(['later']);
    // 原分支上只剩已随新分支到了云端的版本：照常跟上
    await controller.openTask('task');
    await controller.fetchRemote();
    expect(controller.task).toMatchObject({ unpushed: 0, saved: 0 });
  });
  it('另存的回执丢了、新分支上又有了自己的修改时再点「另存为新分支」：先核对上一次再存版本，留在原分支上的修改仍带得走（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, database } = context;
    const request = await lostFork(context);
    database.edit('later');
    await controller.openTask(String(request.command!['id']));
    database.edit('own');
    await controller.openTask('task');
    await expect(controller.fork('再另存一条')).rejects.toMatchObject({ code: 'cancelled' });
    expect(controller.pendingRequests()).toEqual([]);
    await controller.openTask('task');
    expect(controller.task).toMatchObject({ saved: 1 });
    expect(controller.carryBlocker()).toBeNull();
  });
  it('落地时另一个标签页已做完并清掉记录：不把记录写回来，按已确认处理（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, ledger, space } = context;
    await uploadFromAnotherDevice(space);
    const request = await lostFork(context);
    const { tasks } = controller;
    const adopt = tasks.adoptFork.bind(tasks);
    vi.spyOn(tasks, 'adoptFork').mockImplementationOnce(async (original, fork, head) => {
      await adopt(original, fork, head);
      await tasks.followForked(original, memoryDownload(space));
      ledger.removePending({ userId: 'alice', teamId: 'team', appId: 'assets' }, request.operationId);
      throw new CollaborationError('running', '另一个标签页正在进入工作台', { operation: 'enter' });
    });
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.task).toMatchObject({ name: 'Saved fork', unpushed: 0, saved: 0 });
  });
  it('读回执期间另一个标签页已做完并清掉记录，这一页随后被它的独占段挡住：同样不把记录写回来（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, ledger, space } = context;
    await uploadFromAnotherDevice(space);
    const request = await lostFork(context);
    const { tasks } = controller;
    const { head } = request.range!;
    const id = String(request.command!['id']);
    const adopt = tasks.adoptFork.bind(tasks);
    vi.mocked(controller.reader.receipt).mockImplementationOnce(async () => {
      await adopt(aliceTask, { id, name: 'Saved fork' }, head);
      await tasks.followForked(aliceTask, memoryDownload(space));
      ledger.removePending({ userId: 'alice', teamId: 'team', appId: 'assets' }, request.operationId);
      return { status: 'accepted', value: { taskId: id, head } };
    });
    vi.spyOn(tasks, 'adoptFork').mockRejectedValueOnce(
      new CollaborationError('running', '另一个标签页正在进入工作台', { operation: 'enter' })
    );
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.task).toMatchObject({ name: 'Saved fork', unpushed: 0, saved: 0 });
  });
  it('每一轮跟上之前别的标签页都又存了修改：最后一次带走之后再跟上一次，不写成没有带走（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, database, ledger, space } = context;
    const cloudHead = await uploadFromAnotherDevice(space);
    const request = await lostFork(context);
    const adopt = controller.tasks.adoptFork.bind(controller.tasks);
    const later = ['later-1', 'later-2', 'later-3'];
    const waiting = [...later];
    vi.spyOn(controller.tasks, 'adoptFork').mockImplementation(async (...landing) => {
      const carried = await adopt(...landing);
      const next = waiting.shift();
      if (next) database.edit(next);
      return carried;
    });
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    const fork = { ...aliceTask, taskId: String(request.command!['id']) };
    expect(controller.message).toBe(forkFollowed);
    expect((await controller.tasks.branchRows(fork)).map(row => row.recordId).sort()).toEqual(later);
    expect(await controller.tasks.branchRows(aliceTask)).toEqual([]);
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: cloudHead, unpushed: 0 });
  });
  /** 当前分支在云端已前进：保存一项再推送，被以分叉拒绝，留下一批待确认的上传，没有结果不确定的请求。 */
  async function refusedPush(
    { controller, database, ledger, space }: Awaited<ReturnType<typeof setup>>,
    save: () => unknown = () => database.edit('refused')
  ) {
    await controller.loadSchema();
    await uploadFromAnotherDevice(space);
    await save();
    vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(
      new CollaborationError('diverged', '此分支已分叉，请另存为新分支')
    );
    await expect(push(controller)).rejects.toMatchObject({ code: 'diverged' });
    expect(ledger.read(aliceTask)?.uploads).toHaveLength(1);
    expect(controller.pendingRequests()).toEqual([]);
  }
  describe.each([
    ['直接另存', 'fork'],
    ['回执丢失后「确认结果」', 'confirmRequest'],
    ['回执丢失后「重试」', 'retryRequest']
  ] as const)('推送被以分叉拒绝之后另存，切到新分支之前重算了 ↑N：%s（ADMIN-US-232 AC#2）', (_name, way) => {
    it.each([
      ['原分支跟上云端之后才开始数', false],
      ['跟上之前开始数、跟上之后才读完', true]
    ])('%s：数到的不记进原分支，结果写明原分支已跟上云端', async (_timing, early) => {
      const context = await setup();
      const { controller, database, ledger, space } = context;
      const workbench = workbenchOn(controller);
      database.edit('first');
      await refusedPush(context);
      await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
      const follow = controller.tasks.followForked.bind(controller.tasks);
      vi.spyOn(controller.tasks, 'followForked').mockImplementationOnce(async (...landing) => {
        const read = Promise.withResolvers<void>();
        const exported = database.tree.exportCommits;
        const count = vi.spyOn(database.tree, 'exportCommits');
        if (early) {
          // 两次读到的都是跟上之前的那条平台分支，结果在跟上之后才交回来
          count.mockImplementationOnce(async options => {
            const page = await exported(options);
            await read.promise;
            return page;
          });
          controller.changed();
          await vi.waitFor(() => expect(count).toHaveBeenCalledTimes(1));
        }
        const view = await follow(...landing);
        if (early) read.resolve();
        else controller.changed();
        await settled();
        slowCounts(database);
        return view;
      });
      if (way === 'fork') {
        acceptFork(controller, space);
        await controller.fork('Saved fork');
      } else {
        const request = await lostFork(context, false);
        await controller[way](request.operationId);
      }
      expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: space.state.tasks['task'].head, unpushed: 0 });
      expect(controller.forkedFrom('task')).toBe('followed');
      expect(controller.message).toBe(forkFollowed);
      expect(controller.task).toMatchObject({ name: 'Saved fork', unpushed: 0, saved: 0 });
      await vi.waitFor(() => expect(workbench.state.pushable).toBe(0));
      // 切回原分支：在云端分支头上，另存走的修改一项都不在
      await controller.openTask('task');
      const { head } = space.state.tasks['task'];
      expect(controller.task).toMatchObject({ remoteHead: head, localHead: head, unpushed: 0, saved: 0 });
      workbench.dispose();
    });
  });
  it('推送被以分叉拒绝之后另存，两边各改了一条：跟上途中（库在新的平台分支上，工作树是空的）与跟上之后都重算过，同样不写成没有带走（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, database, exchange, ledger, space } = context;
    const workbench = workbenchOn(controller);
    await refusedPush(context);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    acceptFork(controller, space);
    const page = memoryDownload(space);
    let during: number | undefined;
    // 原分支的新平台分支刚从旧的云端头建出、云端的版本还没导入
    exchange.mockImplementationOnce(async (_workspace, branch, after) => {
      controller.changed();
      await settled();
      during = workbench.state.pushable;
      return page(branch, after);
    });
    const follow = controller.tasks.followForked.bind(controller.tasks);
    vi.spyOn(controller.tasks, 'followForked').mockImplementationOnce(async (...landing) => {
      const view = await follow(...landing);
      controller.changed();
      await settled();
      slowCounts(database);
      return view;
    });
    await controller.fork('Saved fork');
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: space.state.tasks['task'].head, unpushed: 0 });
    expect(controller.forkedFrom('task')).toBe('followed');
    // 途中读到的是新平台分支，不采用，↑N 不闪成 0
    expect(during).toBe(1);
    workbench.dispose();
  });
  it('推送被以分叉拒绝之后另存，原分支已跟上云端、新分支却没切过去：仍开着的原分支换成跟上之后的位置，↑N 随之归零（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, database, ledger, space } = context;
    const workbench = workbenchOn(controller);
    database.edit('first');
    await refusedPush(context);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
    acceptFork(controller, space);
    vi.spyOn(controller, 'openTask').mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂时不可用'));
    await expect(controller.fork('Saved fork')).rejects.toMatchObject({ code: 'unavailable' });
    const { head } = space.state.tasks['task'];
    expect(controller.task).toMatchObject({ context: aliceTask, remoteHead: head, unpushed: 0, saved: 0 });
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(0));
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: head, unpushed: 0 });
    workbench.dispose();
  });
  it('另一个标签页让这条分支跟上了云端、本页还没跟随时重算 ↑N：不把按旧位置数到的记进共用的本机记录；跟随之后照常重算（ADMIN-US-232 AC#11）', async () => {
    const context = await setup();
    const { controller, database, ledger, space } = context;
    const workbench = workbenchOn(controller);
    database.edit('first');
    await refusedPush(context);
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(2));
    await controller.tasks.follow(aliceTask, memoryDownload(space));
    controller.changed();
    await settled();
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0 });
    await controller.refreshTask();
    database.edit('after');
    await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 1 });
    workbench.dispose();
  });
  describe('保存之后马上离开这条分支，内核还没重算完 ↑N（ADMIN-US-234）', () => {
    /** 停在「Task」上，另有一条仅在此设备的「补货」；之后的重算都读得慢，离开时还没读完。 */
    async function savedJustNow() {
      const context = await setup();
      const { controller, database, storage } = context;
      const workbench = workbenchOn(controller);
      await controller.createTask('补货');
      const other = controller.task!.context.taskId;
      await controller.switchBranch('task');
      await settled();
      slowCounts(database);
      database.edit('just-saved');
      expect(workbench.state.pushable).toBe(0);
      const listed = () => unpushedBranches(storage, 'alice').map(branch => [branch.name, branch.unpushed]);
      return { ...context, workbench, other, listed };
    }
    it.each([
      ['切到另一条分支', (controller: CollaborationController, other: string) => controller.switchBranch(other)],
      ['回到「主干」', (controller: CollaborationController) => controller.switchBranch(null)],
      ['新建分支、修改留在原分支', (controller: CollaborationController) => controller.createBranch('盘点', 'stay')],
      ['从主干上的版本新建分支', (controller: CollaborationController) => controller.createBranchAt(root, '热修复')],
      [
        '离线切到另一条',
        async (controller: CollaborationController, other: string) => {
          controller.online = false;
          await controller.switchBranch(other);
        }
      ]
    ] as const)('%s：这次保存照样记进原分支的本机记录，退出确认列得出它', async (_way, leave) => {
      const { controller, ledger, workbench, other, listed } = await savedJustNow();
      await leave(controller, other);
      expect(controller.task?.context.taskId).not.toBe('task');
      expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 1, unpushedSince: expect.any(Number) });
      expect(listed()).toEqual([['Task', 1]]);
      // 迟到的那次重算不改它
      await new Promise(resolve => setTimeout(resolve, 60));
      expect(listed()).toEqual([['Task', 1]]);
      workbench.dispose();
    });
    it('撤销、放弃之后马上离开：按库里的数记成 0，不留着先前的数', async () => {
      const { controller, database, ledger } = await setup();
      database.edit('undone');
      controller.recordUnpushed(1, 1);
      await controller.tasks.discard(aliceTask);
      await controller.switchBranch(null);
      expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0 });
      expect(ledger.read(aliceTask)?.unpushedSince).toBeUndefined();
    });
  });
  describe('本机记录里的 ↑N 跟得上库里的修改：记少了，退出时就不确认、直接清掉（ADMIN-US-234）', () => {
    it.each([
      ['回执丢失', new TypeError('network')],
      ['被服务端拒绝', new CollaborationError('limit', '工作台已满')]
    ] as const)(
      '另存没有成功（%s）：修改已存成本机版本，↑N 与本机记录仍是 2 项，两个标签页都是；再点另存带得走它们',
      async (_why, failure) => {
        const { a, b, space, database, ledger, storage, workbench } = await twoTabs();
        database.edit('one');
        database.edit('two');
        await vi.waitFor(() => expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 2 }));
        const send = vi.spyOn(a.commands, 'send').mockRejectedValueOnce(failure);
        await expect(a.fork('另存')).rejects.toThrow(failure.message);
        expect(a.task).toMatchObject({ saved: 0, unpushed: 1 });
        await vi.waitFor(() => expect(b.task).toMatchObject({ saved: 0, unpushed: 1 }));
        b.changed();
        await settled();
        expect(workbench.state.pushable).toBe(2);
        expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 2, unpushedSince: expect.any(Number) });
        expect(unpushedBranches(storage, 'alice')).toMatchObject([{ name: 'Task', unpushed: 2 }]);
        expect(send).toHaveBeenCalledTimes(1);
        const again = acceptFork(a, space);
        await a.fork('再点一次');
        expect(a.task).toMatchObject({ name: '再点一次', unpushed: 0, saved: 0 });
        const { commits } = again.mock.lastCall![1] as unknown as { commits: Commit[] };
        const carried = commits.flatMap(commit => commit.units.map(unit => unit.entityId));
        expect(carried.sort()).toEqual(['one', 'two']);
        workbench.dispose();
      }
    );
    it.each([
      ['先前没有', 0, 1],
      ['先前记下的更多', 5, 5]
    ])(
      '当前分支的版本图损坏、没传完的版本读不出来：之后保存的照样计入 ↑N 与本机记录（%s，ADMIN-US-236）',
      async (_what, noted, unpushed) => {
        const { controller, database, ledger, storage } = await setup();
        const workbench = workbenchOn(controller);
        await settled();
        database.corrupt(ledger.read(aliceTask)!.branchId);
        controller.recordUnpushed(noted, noted);
        database.edit('just-saved');
        await settled();
        expect(workbench.state.pushable).toBe(unpushed);
        expect(unpushedBranches(storage, 'alice')).toMatchObject([{ name: 'Task', unpushed }]);
        workbench.dispose();
      }
    );
    it('推送途中又改了同一条记录、回执丢失：总数没变也记下只在工作树里的条数，查到已被接受之后仍是 ↑1', async () => {
      const { controller, database, ledger, storage } = await setup();
      const workbench = workbenchOn(controller);
      database.edit('same');
      await settled();
      vi.spyOn(controller.commands, 'send').mockImplementationOnce(async () => {
        database.edit('same');
        throw new TypeError('network');
      });
      expect(await workbench.pushWith({ message: '', captured: await database.tree.status() })).toBe('done');
      expect(workbench.state).toMatchObject({ pushable: 1, lastResult: { kind: 'failure' } });
      expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 1, unpushedSaved: 1 });
      const [request] = controller.pendingRequests();
      vi.mocked(controller.reader.receipt).mockResolvedValue({
        status: 'accepted',
        value: { taskId: 'task', head: request.range!.head }
      });
      controller['closeTask']();
      await controller.confirmRequest(request.operationId);
      expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 1, uploads: [], remoteHead: request.range!.head });
      expect(unpushedBranches(storage, 'alice')).toMatchObject([{ name: 'Task', unpushed: 1 }]);
      workbench.dispose();
    });
    it('确认推送、页面写明正在推送之后马上又存了一条：确认过的那条照常推上去，后存的留作 ↑1，不按清单过期作废（ADMIN-US-229、ADMIN-US-237 AC#3）', async () => {
      const { controller, database, ledger } = await setup();
      const workbench = workbenchOn(controller);
      const send = vi.spyOn(controller.commands, 'send').mockImplementation(async (_workspace, command) => ({
        head: command.type === 'upload' ? command.commits.at(-1)?.commitId : undefined
      }));
      database.edit('confirmed');
      await settled();
      const captured = await database.tree.status();
      // 库的每次读取都要一点时间：正在推送之后、存成版本之前每多读一次，用户后存的那条就越可能赶在前面
      const { diff, exportCommits } = database.tree;
      const pause = () => new Promise(resolve => setTimeout(resolve, 50));
      vi.spyOn(database.tree, 'diff').mockImplementation(options => pause().then(() => diff(options)));
      vi.spyOn(database.tree, 'exportCommits').mockImplementation(options =>
        pause().then(() => exportCommits(options))
      );
      const pushing = workbench.pushWith({ message: '', captured });
      await vi.waitFor(() => expect(workbench.state.running).toBe('push'), { interval: 1 });
      await new Promise(resolve => setTimeout(resolve, 25));
      database.edit('later');
      expect(await pushing).toBe('done');
      expect(send).toHaveBeenCalledTimes(1);
      const { commits } = send.mock.calls[0]![1] as unknown as { commits: Commit[] };
      expect(commits.flatMap(commit => commit.units.map(unit => unit.entityId))).toEqual(['confirmed']);
      await vi.waitFor(() => expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 1, uploads: [] }));
      workbench.dispose();
    });
    it('推送回执丢失之后又存成了一个版本，离开之后才查到前一批已被接受：后一个版本里的修改仍算没推送', async () => {
      const { controller, database, ledger } = await setup();
      const workbench = workbenchOn(controller);
      vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
      database.edit('first');
      await expect(push(controller)).rejects.toThrow('network');
      database.edit('second');
      await saveVersion(controller);
      await settled();
      expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 2, unpushedSaved: 1 });
      await controller.switchBranch(null);
      const [request] = controller.pendingRequests();
      vi.mocked(controller.reader.receipt).mockResolvedValue({
        status: 'accepted',
        value: { taskId: 'task', head: request.range!.head }
      });
      expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
      expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 1, uploads: [], unpushedSince: expect.any(Number) });
      workbench.dispose();
    });
    it('恢复到某个版本，恢复出的项数恰好与原分支的 ↑N 相同：新分支的本机记录照样记下', async () => {
      const { controller, database, ledger, space } = await setup();
      live(controller, space);
      await mergedShared(space);
      await controller.refresh();
      await controller.pullMain();
      const workbench = workbenchOn(controller);
      database.edit('mine');
      await settled();
      expect(workbench.state.pushable).toBe(1);
      await controller.restoreVersion(root, '合并：起点');
      await settled();
      expect(workbench.state.pushable).toBe(1);
      expect(ledger.read(controller.task!.context)).toMatchObject({ nameSource: 'system', unpushed: 1 });
      workbench.dispose();
    });
    it.each([
      ['离开工作台', (controller: CollaborationController) => controller.leaveWorkspace()],
      ['锁定会话（退出账号、会话失效）', (controller: CollaborationController) => controller.lock()]
    ] as const)('保存之后马上%s：关库之前照样记上', async (_way, leave) => {
      const { controller, database, storage } = await setup();
      const workbench = workbenchOn(controller);
      await settled();
      slowCounts(database);
      database.edit('just-saved');
      await leave(controller);
      expect(database.closed).toBe(true);
      expect(unpushedBranches(storage, 'alice')).toMatchObject([{ name: 'Task', unpushed: 1 }]);
      workbench.dispose();
    });
    it('库里的修改读不出来时照样离得开工作台：库关上，本机记录留着先前记下的数', async () => {
      const { controller, database, ledger } = await setup();
      controller.recordUnpushed(3, 3);
      vi.spyOn(database.tree, 'diff').mockRejectedValue(new Error('disk I/O error'));
      await controller.leaveWorkspace();
      expect(database.closed).toBe(true);
      expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 3 });
    });
  });
  it('放弃已在别处删除的当前分支：页面在每次变化时自动清理，也不会在切到主干之后抢先占锁、把做成的放弃报成失败（ADMIN-US-253 AC#16）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const { controller, space, database, ledger } = await setup(
      scope => new SpaceLock(JSON.stringify([scope.userId, scope.teamId, scope.appId]), 'tab-a', locks, hub.open())
    );
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    const workbench = workbenchOn(controller);
    database.edit('unwanted');
    await settled();
    space.state.tasks['task'].deletedAt = 1;
    controller.snapshot = teamSummary(space.state, alice);
    const management = workbench.branchManagement(controller);
    const failed = vi.fn();
    controller.addEventListener('change', () => void management.sweep().catch(failed));
    await management.attend('task', 'discard');
    expect(ledger.read(aliceTask)).toBeUndefined();
    expect(controller.task).toMatchObject({ nameSource: 'unnamed' });
    expect(failed).not.toHaveBeenCalled();
    workbench.dispose();
  });
  it('删掉一条首次推送结果没确认的本机分支之后联网：查到已被接受也没有要记账的，后面几条照常确认（ADMIN-US-232、ADMIN-US-253）', async () => {
    const { controller, database, ledger } = await setup();
    vi.spyOn(controller.commands, 'send').mockRejectedValue(new TypeError('network'));
    await controller.createBranch('补货', 'stay');
    const gone = controller.task!.context;
    database.edit('a');
    await expect(push(controller)).rejects.toThrow('network');
    await controller.switchBranch('task');
    database.edit('b');
    await expect(push(controller)).rejects.toThrow('network');
    await controller.tasks.removeLocal(gone);
    vi.mocked(controller.reader.receipt).mockImplementation(async (_workspace, operationId) => {
      const request = controller.pendingRequests().find(item => item.operationId === operationId);
      return { status: 'accepted', value: { taskId: request?.branchId, head: request?.range?.head } };
    });
    expect(controller.pendingRequests().map(request => request.branchId)).toEqual([gone.taskId, 'task']);
    await controller.confirmPendingRequests();
    expect(controller.pendingRequests()).toEqual([]);
    expect(ledger.read(gone)).toBeUndefined();
    expect(ledger.read(aliceTask)).toMatchObject({ uploads: [] });
  });
  describe('存成了却推不上去的版本：旧应用没有核对，把过长的字段存进了版本（ADMIN-US-229 AC#7）', () => {
    const long = { description: 'x'.repeat(10_001) };
    const category = { entity: 'AssetCategory', id: 'c1' } as const;
    const added: RecordChange = { ...category, operation: 'insert', fields: { name: '办公', ...long } };
    /** 像旧应用那样不核对就存成版本：「办公」的说明过长。交回版本 ID。 */
    async function storeLong(database: MemoryTeamDatabase, change = added): Promise<string> {
      await database.writeChanges([change], writeOrder(assetSchema));
      const status = await database.tree.status();
      const saved = await database.tree.commit('旧应用存下的', {
        expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
        expectedHeadRevision: status.headRevision,
        expectedWorkingTreeRevision: status.workingTreeRevision,
        authorId: 'alice',
        operationId: crypto.randomUUID()
      });
      if (!saved.ok) throw new Error('没有存成版本');
      return saved.commitId;
    }
    /** 服务端照单全收。 */
    const accepting = (controller: CollaborationController) =>
      vi.spyOn(controller.commands, 'send').mockImplementation(async (_workspace, command) => {
        const { commits } = command as unknown as { commits: Commit[] };
        return { head: commits.at(-1)!.commitId };
      });
    /** 停在「Task」上，「办公」的说明过长，已存成版本、记成待确认的上传：原样重发永远不会被接受。 */
    async function stuck() {
      const scene = await setup();
      const { controller, database, ledger } = scene;
      vi.spyOn(controller.reader, 'schema').mockResolvedValue(assetSchema);
      await controller.loadSchema();
      const upload = {
        operationId: 'stuck',
        expectedHead: root,
        head: await storeLong(database),
        createdAt: Date.now(),
        register: null
      };
      ledger.write(aliceTask, entry => ({ ...entry!, uploads: [upload], unpushed: 1 }));
      await controller.refreshTask();
      const send = accepting(controller);
      /** 把说明改短（桩不折叠同一条记录的条目，直接改这一条）。 */
      const shorten = () => {
        const entry = database.branch().entries[0]!;
        Object.assign(entry, { patch: { ...entry.patch, description: '改短了' } });
      };
      return { ...scene, send, shorten };
    }
    const back = { saved: 1, unpushed: 0, uploads: [] };

    /** 用户在界面里把说明改短：多一条工作树修改，存进版本的那条不变。 */
    const shortened = {
      operation: 'update',
      entity: 'AssetCategory',
      id: 'c1',
      fields: { description: '改短了' }
    } as const;

    it('推送：没改短时把修改放回待推送的清单，写明是哪条记录的哪个字段；改短之后推得上去', async () => {
      const { controller, database, ledger, send, shorten } = await stuck();
      await expect(controller.pushConfirmed('说明', await database.tree.status())).rejects.toMatchObject({
        code: 'limit',
        message: expect.stringContaining('「办公」的「说明」有 10001 个字符')
      });
      expect(controller.task).toMatchObject(back);
      expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 1, uploads: [] });
      expect(send).not.toHaveBeenCalled();
      shorten();
      expect(await controller.pushConfirmed('说明', await database.tree.status())).toBe('pushed');
      expect(send).toHaveBeenCalledTimes(1);
      expect(ledger.read(aliceTask)).toMatchObject({ uploads: [] });
    });
    it('推送：已经改短的，用户核对过的清单就是放回之后的内容，点一次就推上去，云端收到的版本里没有过长的那一版', async () => {
      const { controller, database, ledger, send } = await stuck();
      await database.writeChanges([shortened], writeOrder(assetSchema));
      expect(await controller.pushConfirmed('说明', await database.tree.status())).toBe('pushed');
      expect(send).toHaveBeenCalledTimes(1);
      const { commits } = send.mock.calls[0]![1] as unknown as { commits: Commit[] };
      expect(commits).toHaveLength(1);
      expect(commits[0]!.units).toMatchObject([{ operation: 'insert', patch: { description: '改短了' } }]);
      expect(ledger.read(aliceTask)).toMatchObject({ uploads: [] });
      expect(controller.task).toMatchObject({ saved: 0, unpushed: 0 });
    });
    it('推送：过长的那条是新增的、之后又删掉了，放回之后没有要推送的：交回 empty，一批也不发', async () => {
      const { controller, database, ledger, send } = await stuck();
      await database.writeChanges([{ ...category, operation: 'delete' }], writeOrder(assetSchema));
      expect(await controller.pushConfirmed('说明', await database.tree.status())).toBe('empty');
      expect(send).not.toHaveBeenCalled();
      expect(controller.task).toMatchObject({ saved: 0, unpushed: 0, uploads: [] });
      expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0, uploads: [] });
    });
    it('推送：过长的字段之后改回了云端原来的内容，同样交回 empty', async () => {
      const { controller, database, ledger } = await setup();
      vi.spyOn(controller.reader, 'schema').mockResolvedValue(assetSchema);
      await controller.loadSchema();
      const send = accepting(controller);
      const write = (change: RecordChange) => database.writeChanges([change], writeOrder(assetSchema));
      const original = { description: '原来的' };
      await write({ ...category, operation: 'insert', fields: { name: '办公', ...original } });
      expect(await controller.pushConfirmed('说明', await database.tree.status())).toBe('pushed');
      send.mockClear();
      await storeLong(database, { ...category, operation: 'update', fields: long });
      await write({ ...category, operation: 'update', fields: original });
      expect(await controller.pushConfirmed('说明', await database.tree.status())).toBe('empty');
      expect(send).not.toHaveBeenCalled();
      expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0, uploads: [] });
    });
    it('推送：核对清单之后又保存过，交回 stale，版本先不放回', async () => {
      const { controller, database, ledger, send } = await stuck();
      const captured = await database.tree.status();
      await database.writeChanges([shortened], writeOrder(assetSchema));
      const { branchId } = ledger.read(aliceTask)!;
      expect(await controller.pushConfirmed('说明', captured)).toBe('stale');
      expect(ledger.read(aliceTask)).toMatchObject({ branchId, uploads: [{ operationId: 'stuck' }] });
      expect(send).not.toHaveBeenCalled();
    });
    it('另存：上次推送被以分叉拒绝的那一批自己合格、它之后的版本推不上去，那一批不会再有结果，照样放回；改短之后另存得出去', async () => {
      const context = await setup();
      const { controller, space, database, ledger } = context;
      vi.spyOn(controller.reader, 'schema').mockResolvedValue(assetSchema);
      const first = { operation: 'insert', entity: 'AssetCategory', id: 'c0', fields: { name: '第一批' } } as const;
      await refusedPush(context, () => database.writeChanges([first], writeOrder(assetSchema)));
      await storeLong(database);
      await database.writeChanges([shortened], writeOrder(assetSchema));
      const send = acceptFork(controller, space);
      await controller.fork('另存');
      expect(send).toHaveBeenCalled();
      expect(controller.task).toMatchObject({ name: '另存', unpushed: 0, saved: 0 });
      expect(ledger.read(controller.task!.context)).toMatchObject({ uploads: [] });
    });
    it('重试上次没传完的：不再原样重发，修改放回待推送的清单并写明', async () => {
      const { controller, send } = await stuck();
      await expect(controller.uploadVersions()).rejects.toMatchObject({
        code: 'limit',
        message: '之前存成的版本里有云端存不下的内容，推送不上去：修改已放回待推送的清单，改好之后再推送'
      });
      expect(controller.task).toMatchObject(back);
      expect(send).not.toHaveBeenCalled();
    });
    it('重试上次没传完的：过长的那条之后又删掉了，放回之后一项也不剩：写明没有要推送的内容，不说改好之后再推送', async () => {
      const { controller, database, send } = await stuck();
      await database.writeChanges([{ ...category, operation: 'delete' }], writeOrder(assetSchema));
      await expect(controller.uploadVersions()).rejects.toMatchObject({
        code: 'limit',
        message: '这些修改已互相抵消，没有要推送的内容'
      });
      expect(controller.task).toMatchObject({ saved: 0, unpushed: 0, uploads: [] });
      expect(send).not.toHaveBeenCalled();
    });
    it.each(['推送', '重试'])(
      '%s：放回之后一项也不剩，系统起名、从没推送过的分支回到主干，不留一条空分支（ADMIN-US-249 AC#5）',
      async what => {
        const { controller, database, ledger } = await stuck();
        ledger.write(aliceTask, entry => ({ ...entry!, nameSource: 'system', registered: false }));
        await controller.refreshTask();
        await database.writeChanges([{ ...category, operation: 'delete' }], writeOrder(assetSchema));
        if (what === '推送') expect(await controller.pushConfirmed('说明', await database.tree.status())).toBe('empty');
        else await expect(controller.uploadVersions()).rejects.toMatchObject({ code: 'limit' });
        expect(controller.task).toMatchObject({ nameSource: 'unnamed' });
      }
    );
    it('从需要处理里重试这一批：同样放回并写明，它的待确认记录一并清掉——原样重发永远不会被接受', async () => {
      const { controller, ledger, send } = await stuck();
      ledger.writePending(aliceTask, {
        operationId: 'stuck',
        type: 'upload',
        branchId: 'task',
        branchName: 'Task',
        createdAt: Date.now(),
        command: null,
        range: null,
        code: 'network',
        missing: false
      });
      await expect(controller.retryRequest('stuck')).rejects.toMatchObject({
        code: 'limit',
        message: expect.stringContaining('修改已放回待推送的清单')
      });
      expect(controller.pendingRequests()).toEqual([]);
      expect(controller.task).toMatchObject(back);
      expect(send).not.toHaveBeenCalled();
    });
    it('另存：没改短时不发命令、写明字段；改短之后照常另存', async () => {
      const { controller, space, database, send, shorten } = await stuck();
      await expect(controller.fork('另存')).rejects.toMatchObject({
        code: 'limit',
        message: expect.stringContaining('「办公」的「说明」有 10001 个字符')
      });
      expect(controller.task).toMatchObject(back);
      expect(send).not.toHaveBeenCalled();
      shorten();
      acceptFork(controller, space);
      await controller.fork('另存');
      expect(send).toHaveBeenCalledTimes(1);
      expect(controller.task).toMatchObject({ name: '另存', unpushed: 0, saved: 0 });
      expect(database.branch().entries).toEqual([]);
    });
  });
  it('上传途中同一页的另一轮推送清掉了进度：这一批照常记下已被接受（ADMIN-US-229 AC#7）', async () => {
    const { controller, database, ledger } = await setup();
    vi.spyOn(controller.reader, 'schema').mockResolvedValue(assetSchema);
    await controller.loadSchema();
    const change = { operation: 'insert', entity: 'AssetCategory', id: 'c1', fields: { name: '办公' } } as const;
    await database.writeChanges([change], writeOrder(assetSchema));
    const send = vi.spyOn(controller.commands, 'send').mockImplementation(async (_workspace, command) => {
      controller.uploadProgress = null;
      return { head: (command as unknown as { commits: Commit[] }).commits.at(-1)!.commitId };
    });
    expect(await controller.pushConfirmed('说明', await database.tree.status())).toBe('pushed');
    expect(send).toHaveBeenCalledOnce();
    expect(ledger.read(aliceTask)).toMatchObject({ uploads: [] });
    expect(controller.uploadProgress).toEqual({ done: 1, total: 1 });
  });
  it('读到的 ↑N 作不作数：换了分支、本机记录改指了平台分支或云端头、读的是别的平台分支都不作数；没有本机记录、没有打开分支时照常（ADMIN-US-232 AC#11）', async () => {
    const { controller, ledger } = await setup();
    const view = controller.task!;
    expect(controller.stillAt(view, view.branchId)).toBe(true);
    expect(controller.stillAt(view, 'elsewhere')).toBe(false);
    expect(controller.stillAt(view, undefined)).toBe(false);
    expect(controller.stillAt(null, undefined)).toBe(false);
    const other = { ...view, context: { ...view.context, taskId: 'other' } };
    expect(controller.stillAt(other, other.branchId)).toBe(false);
    ledger.write(aliceTask, entry => ({ ...entry!, branchId: 'rebuilt' }));
    expect(controller.stillAt(view, view.branchId)).toBe(false);
    ledger.write(aliceTask, entry => ({ ...entry!, branchId: view.branchId, remoteHead: 'newer' }));
    expect(controller.stillAt(view, view.branchId)).toBe(false);
    ledger.remove(aliceTask);
    expect(controller.stillAt(view, view.branchId)).toBe(true);
    controller.task = null;
    expect(controller.stillAt(null, undefined)).toBe(true);
  });
  const laterChange = {
    operation: 'insert',
    entity: 'AssetCategory',
    id: 'later',
    fields: { name: '后来的' }
  } as const;
  it('推送被以分叉拒绝之后另存成功、跟上云端时断网，又改了一项：那批上传已随新分支走了，不再算没确认，留下的修改带得走（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, database, exchange, ledger, space } = context;
    await refusedPush(context);
    acceptFork(controller, space);
    exchange.mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.fork('Saved fork')).rejects.toThrow('network');
    await database.writeChanges([laterChange], ['AssetCategory']);
    expect(ledger.read(aliceTask)).toMatchObject({ uploads: [], forkArchive: {} });
    await controller.openTask('task');
    await expect(controller.fork('再另存一条')).rejects.toMatchObject({ code: 'state' });
    expect(controller.carryBlocker()).toBeNull();
    await controller.createBranch('另放一处', 'carry');
    expect((await controller.tasks.branchRows(controller.task!.context)).map(row => row.recordId)).toEqual(['later']);
  });
  it('推送被以分叉拒绝之后另存、回执丢失，新分支又有了自己的修改：确认之后留在原分支上的修改带得走（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, database } = context;
    await refusedPush(context);
    const request = await lostFork(context, false);
    await database.writeChanges([laterChange], ['AssetCategory']);
    await controller.openTask(String(request.command!['id']));
    database.edit('own');
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    expect(controller.message).toBe(forkKept);
    await controller.openTask('task');
    expect(controller.task).toMatchObject({ saved: 1 });
    expect(controller.carryBlocker()).toBeNull();
    await controller.createBranch('另放一处', 'carry');
    expect((await controller.tasks.branchRows(controller.task!.context)).map(row => row.recordId)).toEqual(['later']);
  });
  it('没推送的版本超过一批、另存的回执丢失，新分支又有了自己的修改：第一批之后的留在原分支，再另存时写明在新分支上重做，不指向停用的选项', async () => {
    const context = await setup();
    const { controller, database } = context;
    for (let index = 0; index <= commitBatchLimit; index++) {
      database.edit(`version-${index}`);
      await controller.tasks.commit(aliceTask, `第 ${index} 个`);
    }
    await controller.openTask('task');
    const request = await lostFork(context, false);
    await controller.openTask(String(request.command!['id']));
    database.edit('own');
    expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    expect(controller.message).toBe(forkKept);
    await controller.openTask('task');
    expect(controller.carryBlocker()).not.toBeNull();
    await expect(controller.fork('再另存一条')).rejects.toMatchObject({
      code: 'state',
      message: expect.stringContaining('请在新分支上重做')
    });
  });
  it('落地没做成、期间另一个标签页清掉了记录，但不是因为它占着独占段：原样抛出，不把记录写回来', async () => {
    const context = await setup();
    const { controller, ledger, space } = context;
    const request = await lostFork(context);
    vi.spyOn(controller.tasks, 'adoptFork').mockImplementationOnce(async () => {
      ledger.removePending({ userId: 'alice', teamId: 'team', appId: 'assets' }, request.operationId);
      throw new CollaborationError('stale', '其他页面已改动这条分支，请保留输入后重新打开');
    });
    await expect(controller.confirmRequest(request.operationId)).rejects.toMatchObject({ code: 'stale' });
    expect(controller.pendingRequests()).toEqual([]);
    expect(Object.values(space.state.tasks).filter(task => task.originTaskId === 'task')).toHaveLength(1);
  });
  /** 团队页里收回我的编辑权。 */
  function revokeEdit({ controller, space }: Awaited<ReturnType<typeof setup>>): void {
    vi.mocked(controller.reader.team).mockImplementation(async () => {
      const page = teamSummary(space.state, alice);
      page.members.find(member => member.id === 'alice')!.permissions = ['read', 'review'];
      return teamPageOf(page);
    });
  }
  it('服务端已接受的另存在本机落不了地（编辑权被收回）：其余待确认的照常确认，拉取照常，「放弃修改」照常做完并撤下这条记录（ADMIN-US-232 AC#2）', async () => {
    const context = await setup();
    const { controller, ledger, space } = context;
    const request = await lostFork(context);
    const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
    const comment = { type: 'comment', branchId: null, branchName: null, range: null, command: { type: 'comment' } };
    ledger.writePending(scope, { ...request, ...comment, operationId: 'later', createdAt: request.createdAt + 1 });
    revokeEdit(context);
    await expect(controller.confirmPendingRequests()).rejects.toMatchObject({ code: 'forbidden' });
    expect(controller.pendingRequests()).toMatchObject([
      { operationId: request.operationId, code: 'forbidden', missing: false },
      { operationId: 'later', missing: true }
    ]);
    await expect(controller.pullMain()).resolves.toMatchObject({ versions: [] });
    expect(controller.pendingRequests()).toHaveLength(2);
    await controller.discardUnpushed();
    expect(controller.task).toMatchObject({ context: aliceTask, unpushed: 0, saved: 0 });
    expect(controller.pendingRequests()).toMatchObject([{ operationId: 'later' }]);
    expect(Object.values(space.state.tasks).filter(task => task.originTaskId === 'task')).toHaveLength(1);
  });
  it.each([
    ['副本已由更新的应用打开过', 'newer'],
    ['编辑界面里有没保存的输入', 'unsaved']
  ] as const)(
    '恢复联网后自动确认：%s时，要切分支才能落地的另存先不确认、记录留着，其余的照常确认（ADMIN-US-292 AC#8）',
    async (_name, reason) => {
      const context = await setup();
      const { controller, ledger } = context;
      const request = await lostFork(context);
      const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
      const other = {
        ...request,
        operationId: 'later',
        type: 'comment',
        branchId: null,
        branchName: null,
        range: null
      };
      ledger.writePending(scope, { ...other, createdAt: request.createdAt + 1, command: { type: 'comment' } });
      if (reason === 'unsaved') controller.unsavedInput = true;
      else {
        controller.appSchemaVersion = controller.snapshot!.schemaVersion;
        vi.spyOn(ledger, 'copySchemaVersion').mockReturnValue(controller.appSchemaVersion + 1);
      }
      await controller.confirmPendingRequests();
      expect(controller.pendingRequests()).toMatchObject([
        { operationId: request.operationId, code: 'network', missing: false },
        { operationId: 'later', missing: true }
      ]);
      expect(controller.task?.context.taskId).toBe('task');
    }
  );
  it.each([
    ['原分支跟上云端', 1, 0],
    ['切到新分支', 2, 0],
    ['跟上之前又存了修改、再带一次', 2, 1]
  ])(
    '另存已被接受，本页「%s」时另一个标签页正在跟随、占着锁：排队等它，不按「另一个标签页正在切换分支」失败，两页都停到新分支，原分支不再有没推送的修改（ADMIN-US-232 AC#11，ADMIN-US-253 AC#16）',
    async (_step, nth, later) => {
      const held: string[] = [];
      const { a, b, space, database, ledger, workbench } = await twoTabs(() => held.push('turn') >= nth);
      const attention = workbenchOn(a);
      database.edit('one');
      database.edit('two');
      await vi.waitFor(() => expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 2 }));
      space.state.tasks['task'] = { ...space.state.tasks['task'], deletedAt: 1 };
      const send = acceptFork(a, space);
      vi.mocked(b.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
      await Promise.all([a.refresh(true), b.refresh(true)]);
      const deleted = () =>
        [attention.branchManagement(a), workbench.branchManagement(b)].map(management =>
          management.deletedBranches().map(({ unpushed }) => unpushed)
        );
      expect(deleted()).toEqual([[2], [2]]);
      const follow = a.tasks.followForked.bind(a.tasks);
      vi.spyOn(a.tasks, 'followForked').mockImplementationOnce((...landing) => {
        if (later) database.edit('later');
        return follow(...landing);
      });
      held.length = 0;
      await attention.branchManagement(a).attend('task', 'fork', '救回来');
      expect(send).toHaveBeenCalledTimes(1);
      expect(a.task).toMatchObject({ name: '救回来', unpushed: later, saved: 0 });
      await vi.waitFor(() => expect(b.task).toMatchObject({ name: '救回来' }));
      expect(deleted()).toEqual([[0], [0]]);
      expect(ledger.read(aliceTask)?.forkArchive).toBeUndefined();
      attention.dispose();
      workbench.dispose();
    }
  );
  it('刷新页面之后待确认的另存仍在（本机记录在 localStorage）：进入工作台后确认结果，原分支先解锁再落地新分支（ADMIN-US-232 AC#5）', async () => {
    const { controller, storage, space, database, databases } = await setup();
    database.edit('preserved');
    vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.fork('Saved fork')).rejects.toThrow('network');
    const [request] = controller.pendingRequests();
    const forkId = request.command!['id'] as string;
    const head = request.range!.head;
    space.state.tasks[forkId] = {
      id: forkId,
      name: 'Saved fork',
      ownerId: 'alice',
      base: root,
      head,
      originTaskId: 'task',
      succeededFrom: null,
      originBase: null,
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      pastOwners: [],
      versionAuthors: [],
      transfer: null
    };
    const ledger = new TaskLedger(storage);
    const reloaded = await reload(controller, space, databases.open, ledger);
    vi.spyOn(reloaded.reader, 'receipt').mockResolvedValue({ status: 'accepted', value: { taskId: forkId, head } });
    await reloaded.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(reloaded.pendingRequests().map(item => item.operationId)).toEqual([request.operationId]);
    const send = vi.spyOn(reloaded.commands, 'send');
    expect(await reloaded.confirmRequest(request.operationId)).toBe('accepted');
    expect(send).not.toHaveBeenCalled();
    expect(reloaded.pendingRequests()).toEqual([]);
    expect(reloaded.task).toMatchObject({ context: { taskId: forkId }, localHead: head, remoteHead: head });
  });
  it('keeps the original operation when the transport result is uncertain', async () => {
    const { controller } = await setup();
    vi.spyOn(controller.commands, 'send').mockRejectedValue(new CollaborationError('uncertain', '请求结果不确定'));
    await expect(
      controller.run({ type: 'task', id: 'uncertain', name: 'Uncertain', expectedHead: root }, 'uncertain-op')
    ).rejects.toThrow('请求结果不确定');
    expect(controller.pendingRequests().map(request => request.operationId)).toEqual(['uncertain-op']);
  });
  it('keeps the original operation when the command was accepted but refresh failed', async () => {
    const { controller } = await setup();
    vi.spyOn(controller.commands, 'send').mockResolvedValue({ taskId: 'accepted' });
    vi.spyOn(controller.reader, 'team').mockRejectedValue(new CollaborationError('forbidden', '刷新失败'));
    await expect(
      controller.run({ type: 'task', id: 'accepted', name: 'Accepted', expectedHead: root }, 'accepted-op')
    ).rejects.toThrow('刷新失败');
    expect(controller.pendingRequests().map(request => request.operationId)).toEqual(['accepted-op']);
  });
});
const records = (name: string): Records => ({ c: { entity: 'AssetCategory', fields: { name } } });
/** 一个提交的内容：父为 null 时是从共享分支根起步的第一个提交。 */
const commitOf = (id: string, parent: string | null, name: string): CommitContent => ({
  id,
  parentIds: [parent ?? root],
  kind: 'normal',
  authorId: 'alice',
  message: id,
  createdAt: '2026-11-18T00:00:00.000Z',
  changes: [],
  records: records(name)
});
const metadata = ({ id, parentIds, kind, authorId, message, createdAt }: CommitContent) => ({
  id,
  parentIds,
  kind,
  authorId,
  message,
  createdAt
});
/** 在当前团队页上叠加改动并让读取返回它（修订号加一），模拟别人推进了工作区。 */
function publish(controller: CollaborationController, change: (summary: WorkspaceSummary) => void) {
  const next = structuredClone(controller.snapshot!);
  change(next);
  next.revision += 1;
  vi.mocked(controller.reader.team).mockResolvedValue(teamPageOf(next));
  return next;
}
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe('on-demand content', () => {
  it('serves commit content on a miss with one request, announces the arrival and then answers from the cache', async () => {
    const { controller } = await setup();
    const request = vi.spyOn(controller.reader, 'commit').mockResolvedValue(commitOf('c1', null, 'One'));
    const changed = vi.fn();
    controller.addEventListener('change', changed);
    expect(controller.commitContent('c1')).toBeUndefined();
    expect(controller.commitContent('c1')).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(controller.workspace, { head: root, root }, 'c1');
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(controller.commitContent('c1')?.records).toEqual(records('One'));
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('shares one request between background reads and awaited loads of the same id, but not across ids', async () => {
    const { controller } = await setup();
    const reply = Promise.withResolvers<CommitContent>();
    const request = vi.spyOn(controller.reader, 'commit').mockReturnValue(reply.promise);
    const candidate = vi.spyOn(controller.reader, 'candidate');
    controller.commitContent('c1');
    const loading = [controller.loadCommit('c1'), controller.loadCommit('c1')];
    controller.commitContent('c1');
    expect(request).toHaveBeenCalledTimes(1);
    reply.resolve(commitOf('c1', null, 'One'));
    expect((await Promise.all(loading)).map(commit => commit.id)).toEqual(['c1', 'c1']);
    controller.commitContent('c2');
    expect(request).toHaveBeenCalledTimes(2);
    expect(candidate).not.toHaveBeenCalled();
  });
  it('caches candidates by id the same way', async () => {
    const { controller } = await setup();
    const content = { id: 'k1', prId: 'pr', records: records('Final') } as never;
    const request = vi.spyOn(controller.reader, 'candidate').mockResolvedValue(content);
    expect(controller.candidateContent('k1')).toBeUndefined();
    await expect(controller.loadCandidate('k1')).resolves.toBe(content);
    expect(controller.candidateContent('k1')).toBe(content);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(controller.workspace, { head: root, root }, 'k1');
  });
  it('keeps immutable commits across refreshes', async () => {
    const { controller } = await setup();
    const request = vi.spyOn(controller.reader, 'commit').mockResolvedValue(commitOf('c1', null, 'One'));
    await controller.loadCommit('c1');
    publish(controller, () => undefined);
    await controller.refresh();
    expect(controller.commitContent('c1')?.id).toBe('c1');
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('records a failed read once, shows the error, does not retry by itself and tries again after a refresh', async () => {
    const { controller } = await setup();
    const request = vi
      .spyOn(controller.reader, 'commit')
      .mockRejectedValueOnce(new CollaborationError('internal', '服务暂时不可用，请稍后按原请求重试'))
      .mockResolvedValue(commitOf('c1', null, 'One'));
    expect(controller.commitContent('c1')).toBeUndefined();
    await vi.waitFor(() => expect(controller.message).toBe('服务暂时不可用，请稍后按原请求重试'));
    for (let index = 0; index < 5; index++) expect(controller.commitContent('c1')).toBeUndefined();
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    publish(controller, () => undefined);
    await controller.refresh();
    expect(controller.commitContent('c1')).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(controller.commitContent('c1')?.id).toBe('c1'));
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('lets a user operation retry a failed read immediately and reports its failure to the caller', async () => {
    const { controller } = await setup();
    const request = vi
      .spyOn(controller.reader, 'commit')
      .mockRejectedValueOnce(new CollaborationError('internal', 'first'))
      .mockRejectedValueOnce(new CollaborationError('internal', 'second'))
      .mockResolvedValue(commitOf('c1', null, 'One'));
    controller.commitContent('c1');
    await vi.waitFor(() => expect(controller.message).toBe('first'));
    await expect(controller.loadCommit('c1')).rejects.toMatchObject({ message: 'second' });
    expect(controller.message).toBe('first');
    await expect(controller.loadCommit('c1')).resolves.toMatchObject({ id: 'c1' });
    expect(request).toHaveBeenCalledTimes(3);
  });
  it('answers a read without a selected team with undefined and an error message, never a throw or a lock', async () => {
    const { controller } = await setup();
    controller.workspace = null;
    const request = vi.spyOn(controller.reader, 'commit');
    expect(controller.commitContent('c1')).toBeUndefined();
    expect(controller.candidateContent('k1')).toBeUndefined();
    await vi.waitFor(() => expect(controller.message).toBe('先进入工作台'));
    expect(controller.user?.id).toBe('alice');
    expect(request).not.toHaveBeenCalled();
  });
  it('serves the empty shared branch without a request', async () => {
    const { controller } = await setup();
    const request = vi.spyOn(controller.reader, 'records');
    // 头还是共享分支根：没有任何合并，不发请求
    expect(controller.snapshot!.head).toBe(controller.snapshot!.root);
    expect(controller.sharedRecords()).toEqual({});
    await expect(controller.loadSharedRecords()).resolves.toEqual({});
    expect(request).not.toHaveBeenCalled();
  });
  it('caches shared records by the summary head and drops them as soon as the head changes', async () => {
    const { controller } = await setup();
    const request = vi
      .spyOn(controller.reader, 'records')
      .mockResolvedValueOnce({ head: 'h1', records: records('First') })
      .mockResolvedValueOnce({ head: 'h2', records: records('Second') });
    publish(controller, summary => {
      summary.head = 'h1';
    });
    await controller.refresh();
    expect(controller.sharedRecords()).toBeUndefined();
    await vi.waitFor(() => expect(controller.sharedRecords()).toEqual(records('First')));
    publish(controller, summary => {
      summary.head = 'h1';
      summary.name = 'Renamed';
    });
    await controller.refresh();
    expect(controller.sharedRecords()).toEqual(records('First'));
    expect(request).toHaveBeenCalledTimes(1);
    publish(controller, summary => {
      summary.head = 'h2';
    });
    await controller.refresh();
    expect(controller.sharedRecords()).toBeUndefined();
    await vi.waitFor(() => expect(controller.sharedRecords()).toEqual(records('Second')));
    expect(request).toHaveBeenCalledTimes(2);
    await expect(controller.loadSharedRecords()).resolves.toEqual(records('Second'));
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('does not show or retry a shared read that was overtaken by a newer head, and recovers on the next refresh', async () => {
    const { controller } = await setup();
    // 读取接口核对服务端的共享头：已不是请求里的头时报 stale（见 reader.ts），这里的替身照此行为
    const request = vi.spyOn(controller.reader, 'records').mockImplementation(async (_workspace, head) => {
      if (head !== 'h2') throw new CollaborationError('stale', '版本已变化，请刷新后重试');
      return { head: 'h2', records: records('Second') };
    });
    publish(controller, summary => {
      summary.head = 'h1';
    });
    await controller.refresh();
    expect(controller.sharedRecords()).toBeUndefined();
    await settle();
    for (let index = 0; index < 3; index++) expect(controller.sharedRecords()).toBeUndefined();
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    expect(controller.message).toBe('');
    publish(controller, summary => {
      summary.head = 'h2';
    });
    await controller.refresh();
    expect(controller.sharedRecords()).toBeUndefined();
    await vi.waitFor(() => expect(controller.sharedRecords()).toEqual(records('Second')));
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('discards content that arrives after switching team and starts over in the new one', async () => {
    const { controller } = await setup();
    const late = Promise.withResolvers<CommitContent>();
    const request = vi
      .spyOn(controller.reader, 'commit')
      .mockReturnValueOnce(late.promise)
      .mockResolvedValue(commitOf('c1', null, 'Other team'));
    controller.commitContent('c1');
    await controller.selectWorkspace({ teamId: 'other', appId: 'assets', name: 'Other' });
    late.resolve(commitOf('c1', null, 'Old team'));
    await settle();
    expect(controller.commitContent('c1')).toBeUndefined();
    await vi.waitFor(() => expect(controller.commitContent('c1')?.records).toEqual(records('Other team')));
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith(
      { teamId: 'other', appId: 'assets', name: 'Other' },
      { head: root, root },
      'c1'
    );
  });
  it('forgets all content when the session locks', async () => {
    const { controller } = await setup();
    vi.spyOn(controller.reader, 'commit').mockResolvedValue(commitOf('c1', null, 'One'));
    await controller.loadCommit('c1');
    await controller.lock();
    expect(controller.snapshot).toBeNull();
    controller.workspace = { teamId: 'team', appId: 'assets', name: 'Team' };
    expect(controller.commitContent('c1')).toBeUndefined();
  });
});

describe('团队任务落在团队库的 working-tree 上（ADMIN-US-221）', () => {
  it('新设备打开分支：镜像共享分支、从共同起点建分支，再导入任务已有的提交，提交 ID、父链与作者与服务端一致（AC#1）', async () => {
    const { controller, ledger, space, exchange, databases } = await setup();
    // `setup()` 不经首次载入：补记首次载入时记下的本机主干头，主干从它之后接着读
    ledger.setMainHead({ userId: 'alice', teamId: 'team', appId: 'assets' }, root);
    const remote = await uploadFromAnotherDevice(space);
    space.state.tasks['task2'] = {
      id: 'task2',
      name: 'Second',
      ownerId: 'alice',
      base: root,
      head: root,
      originTaskId: null,
      succeededFrom: null,
      originBase: null,
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      pastOwners: [],
      versionAuthors: [],
      transfer: null
    };
    const second = await uploadFromAnotherDevice(space, 'task2', '第二个任务');
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    exchange.mockClear();
    await controller.openTask('task2');
    expect(controller.task).toMatchObject({ localHead: second, remoteHead: second, saved: 0, unpushed: 0 });
    expect(controller.task!.commits).toEqual([
      { id: second, parentId: root, authorId: 'alice', message: '第二个任务', synced: true }
    ]);
    expect(exchange.mock.calls.map(([, branch, after]) => [branch, after])).toEqual([
      [{ branch: 'shared' }, root],
      [{ taskId: 'task2' }, root]
    ]);
    const log = databases.of().log;
    expect(log.slice(-3)).toEqual([
      `branch:${controller.task!.branchId}@${root}`,
      `switch:${controller.task!.branchId}`,
      `import:${second}`
    ]);
    expect(remote).not.toBe(second);
  });
  it('取回此设备还没有的分支：它建在比本机主干更新的版本上时拒绝并写明先拉取几个版本，位置不变（ADMIN-US-249 AC#14）', async () => {
    const { controller, space, ledger } = await setup();
    space.state.tasks['task3'] = {
      id: 'task3',
      name: '丁',
      ownerId: 'alice',
      base: 'newer',
      head: 'newer',
      originTaskId: null,
      succeededFrom: null,
      originBase: null,
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      pastOwners: [],
      versionAuthors: [],
      transfer: null
    };
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
    ledger.setMainHead(scope, 'older');
    vi.spyOn(controller.reader, 'history').mockResolvedValue({
      commits: [{ id: 'newest' }, { id: 'newer' }] as never,
      nextBefore: null
    });
    const before = controller.task!.branchId;
    await expect(controller.openTask('task3')).rejects.toMatchObject({
      code: 'behind',
      message: '这条分支建在更新的主干版本上：先点「拉取」拉取 1 个主干版本，再打开它'
    });
    expect(controller.task!.branchId).toBe(before);
  });
  it('已有本机分支的任务只切过去，内容原样保留，不下发也不覆盖', async () => {
    const { controller, exchange, database } = await setup();
    database.edit('kept');
    const branchId = controller.task!.branchId;
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    exchange.mockClear();
    await controller.openTask('task');
    expect(exchange).not.toHaveBeenCalled();
    expect(controller.task).toMatchObject({ branchId, saved: 1 });
  });
  it('下发失败时回到取回之前的位置，账本里没有它（ADMIN-US-249 AC#15）', async () => {
    const { controller, space, exchange, ledger, database } = await setup();
    const before = controller.task!.branchId;
    space.state.tasks['task2'] = {
      id: 'task2',
      name: 'Second',
      ownerId: 'alice',
      base: root,
      head: root,
      originTaskId: null,
      succeededFrom: null,
      originBase: null,
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      pastOwners: [],
      versionAuthors: [],
      transfer: null
    };
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    exchange.mockRejectedValue(new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试'));
    await expect(controller.openTask('task2')).rejects.toMatchObject({ message: '读取工作台数据失败，请稍后重试' });
    // 位置不变：原分支重新挂上，团队库也回到原分支（不停在主干镜像上）
    expect(controller.task).toMatchObject({ branchId: before });
    expect(await database.currentBranch()).toBe(before);
    expect(ledger.list('alice').map(entry => entry.context.taskId)).toEqual(['task']);
  });
  it('拉取远端版本：本机干净时快进到另一台设备上传的提交；本机有已保存或未同步的改动时拒绝（ADMIN-US-206 AC#6）', async () => {
    const { controller, space, database } = await setup();
    const remote = await uploadFromAnotherDevice(space);
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    database.edit();
    await expect(controller.fetchRemote()).rejects.toMatchObject({ code: 'dirty' });
    expect(controller.task).toMatchObject({ remoteHead: root, saved: 1 });
    await controller.discardDraft();
    await controller.fetchRemote();
    expect(controller.task).toMatchObject({ localHead: remote, remoteHead: remote, saved: 0, unpushed: 0 });
  });
  it('拉取远端版本下发失败时保留本机任务', async () => {
    const { controller, space, exchange } = await setup();
    await uploadFromAnotherDevice(space);
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    exchange.mockRejectedValue(new CollaborationError('internal', 'down'));
    await expect(controller.fetchRemote()).rejects.toMatchObject({ message: 'down' });
    expect(controller.task).toMatchObject({ remoteHead: root, localHead: root });
  });
  it('放弃草稿：工作树退回任务头，界面随即显示没有已保存未提交的改动（AC#3）', async () => {
    const { controller, database } = await setup();
    database.edit();
    database.edit();
    await controller.refreshTask();
    expect(controller.task?.saved).toBe(2);
    await controller.discardDraft();
    expect(database.log.at(-1)).toBe('discard');
    expect(controller.task).toMatchObject({ saved: 0, restoring: false });
    expect(controller.message).toBe('已放弃修改，分支回到上一个版本');
  });
  it('保存之后自动重读任务状态：团队库的本地写入触发一次重读，同一轮里的多次写入合并成一次', async () => {
    const { controller, database } = await setup();
    const view = vi.spyOn(controller.tasks, 'view');
    database.edit();
    database.edit();
    await vi.waitFor(() => expect(controller.task?.saved).toBe(2));
    expect(view).toHaveBeenCalledTimes(1);
  });
  it('恢复到主干上的某个版本（ADMIN-US-258 AC#4、AC#5）：纯本机、不发任何云端命令；新分支仅在此设备、系统起名「恢复到 〈标题〉」，修改是目标与本机主干头之间的差异；提示写明新分支名、修改条数与下一步；没有可恢复的改动时零变化并按成因提示', async () => {
    const { controller, space } = await setup();
    const send = live(controller, space);
    const merged = await mergedShared(space);
    await controller.refresh();
    await controller.pullMain();
    send.mockClear();
    const before = controller.task!.context.taskId;
    await controller.restoreVersion(root, '合并：起点');
    expect(controller.task).toMatchObject({
      name: '恢复到 合并：起点',
      nameSource: 'system',
      registered: false,
      base: merged,
      saved: 1,
      restoring: true
    });
    expect(controller.task!.context.taskId).not.toBe(before);
    expect(controller.message).toBe('已恢复到新分支「恢复到 合并：起点」：1 项修改，下一步是推送');
    expect(controller.messageTone).toBe('success');
    expect(space.state.head).toBe(merged);
    expect(send).not.toHaveBeenCalled();
    const current = controller.task!.context.taskId;
    await expect(controller.restoreVersion(merged, '合并：merged')).rejects.toMatchObject({
      code: 'restore',
      message: '这就是此设备主干的最新版本，没有需要恢复的改动',
      details: { reason: 'nothing' }
    });
    expect(controller.task!.context.taskId).toBe(current);
    expect(send).not.toHaveBeenCalled();
  });
  it('在「主干」位置上保存之后、得名之前就切走，之后拉取过：回到「主干」时停回这条分支并得名，修改还在（ADMIN-US-249）', async () => {
    const { controller, space, database, ledger } = await setup();
    live(controller, space);
    await controller.switchBranch(null);
    const position = controller.task!.context;
    controller.online = false;
    database.edit('kept');
    await controller.switchBranch('task');
    expect(ledger.read(position)).toMatchObject({ nameSource: 'unnamed', unpushed: 1 });
    controller.online = true;
    const merged = await mergedShared(space);
    await controller.refresh();
    await controller.pullMain();
    expect(ledger.mainHead(aliceTask)).toBe(merged);
    await controller.switchBranch(null);
    expect(controller.task).toMatchObject({ context: position, saved: 1 });
    await vi.waitFor(() => expect(ledger.read(position)).toMatchObject({ nameSource: 'system', unpushed: 1 }));
  });
  it('新建分支没有建成（另一个标签页占着、读库出错）：停回原来的分支，再点一次照常（ADMIN-US-249、ADMIN-US-250 AC#5）', async () => {
    const { controller } = await setup();
    for (const failure of [new CollaborationError('running', '另一个标签页正在推送'), new Error('disk I/O error')]) {
      vi.spyOn(controller.tasks, 'createLocal').mockRejectedValueOnce(failure);
      await expect(controller.createBranch('补货', 'stay')).rejects.toBe(failure);
      expect(controller.task).toMatchObject({ context: aliceTask });
    }
    await controller.createBranch('补货', 'stay');
    expect(controller.task).toMatchObject({ name: '补货', nameSource: 'user' });
  });
  it('从主干上的某个版本新建分支：纯本机、不发云端命令；新分支以这个版本为起点、没有修改、名称由用户起；重名与空白被拒、零变化', async () => {
    const { controller, space } = await setup();
    const send = live(controller, space);
    const merged = await mergedShared(space);
    await controller.refresh();
    await controller.pullMain();
    send.mockClear();
    const before = controller.task!.context.taskId;
    await controller.createBranchAt(root, '热修复');
    expect(controller.task).toMatchObject({
      name: '热修复',
      nameSource: 'user',
      registered: false,
      base: root,
      saved: 0
    });
    expect(controller.task!.context.taskId).not.toBe(before);
    expect(controller.messageTone).toBe('success');
    expect(space.state.head).toBe(merged);
    expect(send).not.toHaveBeenCalled();
    const current = controller.task!.context.taskId;
    await expect(controller.createBranchAt(root, '  ')).rejects.toMatchObject({ code: 'invalid' });
    await expect(controller.createBranchAt(root, '热修复')).rejects.toMatchObject({ code: 'conflict' });
    expect(controller.task!.context.taskId).toBe(current);
  });
  it('恢复只在合并带进来的侧枝上的提交被拒（升级前的双父合并版本才有侧枝）：写明只能恢复到主干上的版本，不改任何东西', async () => {
    const { controller, space } = await setup();
    live(controller, space);
    await mergedShared(space, 'legacy');
    await controller.refresh();
    await controller.pullMain();
    const current = controller.task!.context.taskId;
    const side = space.store.record(space.state.head)!.parentIds[1];
    await expect(controller.restoreVersion(side, '侧枝')).rejects.toMatchObject({
      code: 'restore',
      message: '只能恢复到主干上的版本：分支上的版本不能恢复',
      details: { reason: 'side_branch_target' }
    });
    expect(controller.task).toMatchObject({ saved: 0, restoring: false });
    expect(controller.task!.context.taskId).toBe(current);
  });
  it('历史页的读取（ADMIN-US-258 AC#2、AC#3）：位置选择器的分支清单在后台读、读完通知，团队页之外的同事分支按读到的头与起点列版本；分支上的两个版本从分支起点对比，主干的不带起点；离线时不读清单、对比被拒', async () => {
    const { controller } = await setup();
    const colleague = {
      id: 'p',
      name: 'P',
      ownerId: 'bob',
      base: root,
      head: 'p2',
      originTaskId: null,
      succeededFrom: null,
      originBase: null,
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      pastOwners: [],
      versionAuthors: [],
      transfer: null
    };
    const branches = vi.spyOn(controller.reader, 'branches').mockResolvedValue({ tasks: [colleague], earlier: false });
    const compare = vi.spyOn(controller.reader, 'compare').mockResolvedValue({ before: {}, after: {}, changed: 0 });
    const history = vi.spyOn(controller.reader, 'history').mockResolvedValue({ commits: [], nextBefore: null });
    const changed = vi.fn();
    controller.addEventListener('change', changed);
    expect(controller.historyBranches('p')).toBeUndefined();
    await vi.waitFor(() => expect(controller.historyBranches('p')).toEqual({ tasks: [colleague], earlier: false }));
    expect(branches).toHaveBeenCalledWith(controller.workspace, { limit: 200, ids: ['p'] });
    expect(changed).toHaveBeenCalled();
    controller.commitHistory({ taskId: 'p' });
    await vi.waitFor(() =>
      expect(history).toHaveBeenCalledWith(controller.workspace, { head: 'p2', until: root }, expect.anything())
    );
    await controller.compareVersions({ taskId: 'p' }, 'p1', 'p2');
    expect(compare).toHaveBeenLastCalledWith(
      controller.workspace,
      expect.anything(),
      { older: 'p1', newer: 'p2', base: root },
      undefined
    );
    await controller.compareVersions({ branch: 'shared' }, 'a', 'b', 5);
    expect(compare).toHaveBeenLastCalledWith(controller.workspace, expect.anything(), { older: 'a', newer: 'b' }, 5);
    await expect(controller.compareVersions({ taskId: 'missing' }, 'a', 'b')).rejects.toMatchObject({ code: 'stale' });
    controller.online = false;
    expect(controller.historyBranches('q')).toBeUndefined();
    await expect(controller.compareVersions({ branch: 'shared' }, 'a', 'b')).rejects.toMatchObject({ code: 'offline' });
    expect(branches).toHaveBeenCalledTimes(1);
    expect(compare).toHaveBeenCalledTimes(2);
  });
  it('历史行的两项（ADMIN-US-258 AC#1）：联网时按一批读记录数与来源，读完通知；离线时只交回已读到的、不发读取', async () => {
    const { controller } = await setup();
    const counts = vi.spyOn(controller.reader, 'changeCounts').mockResolvedValue(new Map([['v1', 2]]));
    const origin = { candidateId: 'c1', prId: 'pr', title: '调价', taskId: 't', branch: '调价' };
    const origins = vi.spyOn(controller.reader, 'versionOrigins').mockResolvedValue(new Map([['c1', origin]]));
    const commits: CommitSummary[] = [
      {
        id: 'v1',
        parentIds: [root],
        kind: 'normal',
        message: 'Merge 调价',
        authorId: 'alice',
        createdAt: '',
        candidateId: 'c1'
      },
      { id: 'v2', parentIds: ['v1'], kind: 'normal', message: '说明', authorId: 'alice', createdAt: '' }
    ];
    expect(controller.versionFacts(commits).get('v1')).toEqual({ records: undefined, origin: undefined });
    await vi.waitFor(() => expect(controller.versionFacts(commits).get('v1')).toEqual({ records: 2, origin }));
    expect(controller.versionFacts(commits).get('v2')).toEqual({ records: 0, origin: null });
    expect(counts).toHaveBeenCalledTimes(1);
    expect(counts).toHaveBeenCalledWith(controller.workspace, ['v1', 'v2']);
    expect(origins).toHaveBeenCalledWith(controller.workspace, ['c1']);
    controller.online = false;
    const later: CommitSummary[] = [
      { id: 'v3', parentIds: ['v2'], kind: 'normal', message: '后来', authorId: 'alice', createdAt: '' }
    ];
    expect(controller.versionFacts(later).get('v3')).toEqual({ records: undefined, origin: null });
    expect(counts).toHaveBeenCalledTimes(1);
  });
  it('从主干上的合并版本找回变更请求：经合并预览读出变更请求，读进团队页后交回它的标识（ADMIN-US-275 AC#2）', async () => {
    const { controller, space } = await setup();
    live(controller, space);
    await mergedShared(space);
    const candidateId = space.state.prs['merged-pr'].candidateId!;
    expect(space.store.record(space.state.head)).toMatchObject({ kind: 'normal' });
    const candidatePr = vi.spyOn(controller.reader, 'candidatePr').mockResolvedValue('merged-pr');
    expect(controller.snapshot?.prs.some(pr => pr.id === 'merged-pr')).toBe(false);
    await expect(controller.changeRequestOf(candidateId)).resolves.toBe('merged-pr');
    expect(candidatePr).toHaveBeenCalledWith(controller.workspace, candidateId);
    expect(controller.snapshot?.prs.find(pr => pr.id === 'merged-pr')).toMatchObject({ status: 'merged' });
    candidatePr.mockRejectedValueOnce(new CollaborationError('not_found', '合并预览不存在'));
    await expect(controller.changeRequestOf('missing')).rejects.toMatchObject({ code: 'not_found' });
  });
  it('切换到另一个团队：先关闭任务（编辑界面卸载），再关上一个团队库，停在新空间的「主干」位置', async () => {
    const { controller, database } = await setup();
    vi.mocked(controller.reader.team).mockResolvedValue({
      ...teamPageOf(controller.snapshot!),
      teamId: 'other',
      name: 'Other'
    });
    const previous = controller.task!.context.taskId;
    await controller.selectWorkspace({ teamId: 'other', appId: 'assets', name: 'Other' });
    expect(database.closed).toBe(true);
    // 进入新空间即停在它的「主干」位置（未命名的工作分支，ADMIN-US-249），不是原空间的分支
    expect(controller.task).toMatchObject({ nameSource: 'unnamed', context: { teamId: 'other' } });
    expect(controller.task!.context.taskId).not.toBe(previous);
    // 进入空间即开库（ADMIN-US-237）：换到的空间的库随即打开，此设备首次进入时载入它的主干
    expect(controller.tasks.database?.scope).toMatchObject({ teamId: 'other', appId: 'assets' });
    expect(controller.spaceLoading).toBe(false);
  });
});

describe('进入空间即开库（ADMIN-US-237）', () => {
  it('刷新后回到原位：空间库当前的分支承载本人的分支时，进入空间即停在它上面，内容原样、不下发；当前是主干镜像时停在「主干」位置', async () => {
    const { controller, exchange, database, ledger } = await setup();
    // 此设备早已完成过这个空间的首次载入（真实流程里先进空间、再打开分支）
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    database.edit('kept');
    const branchId = controller.task!.branchId;
    exchange.mockClear();
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(controller.task).toMatchObject({ branchId, saved: 1 });
    expect(exchange).not.toHaveBeenCalled();
    // 库里激活的是主干镜像：停到「主干」位置（新建未命名的工作分支），不打开原分支
    await database.switchBranch(sharedBranchId);
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(controller.task).toMatchObject({ nameSource: 'unnamed', saved: 0 });
    expect(controller.task!.branchId).not.toBe(branchId);
  });
  it('保存即得名：「主干」位置有了修改就写上「<邮箱 @ 之前的部分>的修改」（系统起名），不发任何命令（ADMIN-US-249 AC#2）', async () => {
    const { controller, space, database, ledger } = await setup();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    const send = live(controller, space);
    await database.switchBranch(sharedBranchId);
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(controller.task).toMatchObject({ name: '', nameSource: 'unnamed', registered: false });
    database.edit('first');
    await vi.waitFor(() =>
      expect(controller.task).toMatchObject({
        name: `${alice.email.split('@')[0]}的修改`,
        nameSource: 'system',
        saved: 1
      })
    );
    expect(send).not.toHaveBeenCalled();
  });
  it('保存写入之后、得名之前页面被关：重新进入时补上得名，芯片不停在「主干」，修改都在（ADMIN-US-249 AC#8）', async () => {
    const { controller, space, database, ledger } = await setup();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    const send = live(controller, space);
    await database.switchBranch(sharedBranchId);
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    database.edit('first');
    await vi.waitFor(() => expect(controller.task).toMatchObject({ nameSource: 'system', saved: 1 }));
    // 注入：保存已写进工作树，得名却没有落进本机记录（页面在得名之前被关）
    const context = controller.task!.context;
    ledger.write(context, current => ({ ...current!, name: '', nameSource: 'unnamed' }));
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    await vi.waitFor(() =>
      expect(controller.task).toMatchObject({
        context: { taskId: context.taskId },
        name: `${alice.email.split('@')[0]}的修改`,
        nameSource: 'system',
        saved: 1
      })
    );
    expect(send).not.toHaveBeenCalled();
  });
  it('新建分支只在本机建、不发命令；我的分支里本机未登记的排在前面，然后是云端本人的分支，「主干」位置不列出（ADMIN-US-249）', async () => {
    const { controller, space } = await setup();
    const send = live(controller, space);
    await controller.createTask('  本机的分支  ');
    expect(controller.task).toMatchObject({ name: '本机的分支', nameSource: 'user', registered: false, saved: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(controller.branchMenu()).toEqual([
      { id: controller.task!.context.taskId, name: '本机的分支', state: 'local', unpushed: 0, fetched: true },
      { id: 'task', name: 'Task', state: 'pushed', unpushed: 0, fetched: true }
    ]);
    await expect(controller.createTask('   ')).rejects.toMatchObject({ code: 'invalid' });
  });
  it('本机分支记录里有形状不对的条目（旧版本遗留、被改写：缺 context、缺未推送数）：芯片下拉与离线可打开的判定按没有这条处理，不抛出，其余分支照常', async () => {
    const { controller, storage, ledger } = await setup();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    const workspace = { teamId: 'team', appId: 'assets', name: 'Team' };
    ledger.rememberWorkbench('alice', workspace);
    await controller.createTask('本机的分支');
    const local = controller.task!.context.taskId;
    const valid = ledger.read(controller.task!.context)!;
    const keyOf = (taskId: string) =>
      `admin-collaboration-branch-v1:${JSON.stringify(['alice', 'team', 'assets', taskId])}`;
    // createdAt 取 0：损坏的条目在列表里排在最前，没有形状校验时第一个读到的就是它们
    storage.setItem(
      keyOf('no-context'),
      JSON.stringify({ ...valid, context: undefined, name: '缺 context', createdAt: 0 })
    );
    storage.setItem(
      keyOf('no-unpushed'),
      JSON.stringify({
        ...valid,
        context: { ...valid.context, taskId: 'no-unpushed' },
        name: '缺未推送数',
        unpushed: undefined,
        createdAt: 0
      })
    );
    expect(() => controller.branchMenu()).not.toThrow();
    expect(controller.branchMenu().map(item => item.id)).toEqual([local, 'task']);
    expect(() => controller.cachedWorkbench()).not.toThrow();
    expect(controller.cachedWorkbench()).toEqual(workspace);
  });
  it('修改清零：系统起名的分支放弃修改之后回到「主干」位置（ADMIN-US-249 AC#5）', async () => {
    const { controller, database, ledger } = await setup();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    await database.switchBranch(sharedBranchId);
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    database.edit('first');
    await vi.waitFor(() => expect(controller.task).toMatchObject({ nameSource: 'system', saved: 1 }));
    await controller.discardDraft();
    expect(controller.task).toMatchObject({ name: '', nameSource: 'unnamed', saved: 0 });
  });
  it('芯片下拉：我的分支带状态、未推送数与有没有在此设备；切回主干记下离开的分支的未推送数，再切回原分支修改都在；改名只改本机（ADMIN-US-249 AC#4、AC#12、AC#13）', async () => {
    const { controller, space, database } = await setup();
    const send = live(controller, space);
    database.edit('kept');
    await controller.createTask('调价');
    const local = controller.task!.context.taskId;
    expect(controller.branchMenu()).toEqual([
      { id: local, name: '调价', state: 'local', unpushed: 0, fetched: true },
      { id: 'task', name: 'Task', state: 'pushed', unpushed: 1, fetched: true }
    ]);
    await controller.renameBranch('补货');
    expect(controller.task).toMatchObject({ name: '补货', nameSource: 'user' });
    await expect(controller.renameBranch('Task')).rejects.toMatchObject({ code: 'conflict' });
    await controller.switchBranch(null);
    expect(controller.task).toMatchObject({ nameSource: 'unnamed' });
    await controller.switchBranch('task');
    expect(controller.task).toMatchObject({ context: { taskId: 'task' }, saved: 1 });
    await controller.switchBranch(local);
    expect(controller.branchMenu().find(item => item.id === 'task')?.unpushed).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });
  it('新建分支：主干位置只给工作分支写上名称；有修改时留在原分支或带到新分支，重名拦下；都不发命令（ADMIN-US-249 AC#20～#24）', async () => {
    const { controller, space, database, ledger } = await setup();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    const send = live(controller, space);
    await database.switchBranch(sharedBranchId);
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    const trunk = controller.task!.context.taskId;
    await controller.createBranch('调价', 'stay');
    expect(controller.task).toMatchObject({ context: { taskId: trunk }, name: '调价', nameSource: 'user' });
    database.edit('a');
    await vi.waitFor(() => expect(controller.task).toMatchObject({ saved: 1 }));
    await expect(controller.createBranch('Task', 'stay')).rejects.toMatchObject({ code: 'conflict' });
    await controller.createBranch('补货', 'stay');
    expect(controller.task).toMatchObject({ name: '补货', saved: 0 });
    expect(controller.branchMenu().find(item => item.name === '调价')?.unpushed).toBe(1);
    await controller.switchBranch(trunk);
    await controller.createBranch('盘点', 'carry');
    expect(controller.task).toMatchObject({ name: '盘点', saved: 1 });
    expect(controller.branchMenu().map(item => item.name)).toEqual(expect.arrayContaining(['调价', '盘点', '补货']));
    // 已推送分支上的修改也能带到新分支（ADMIN-US-273 接替 AC#23）：整组搬到本机主干头上的新分支，仍不发命令
    await controller.switchBranch('task');
    await controller.createBranch('另一个', 'carry');
    expect(controller.task).toMatchObject({ name: '另一个', nameSource: 'user', registered: false });
    expect(controller.branchMenu().find(item => item.id === 'task')).toMatchObject({ state: 'pushed', unpushed: 0 });
    expect(send).not.toHaveBeenCalled();
  });
  it('已推送分支上「带到新分支」交给内核的三方判定（带上数据模式清单）；带不走时重挂原分支、把原因交回对话框（ADMIN-US-273）', async () => {
    const { controller, space } = await setup();
    const send = live(controller, space);
    const original = controller.task!;
    expect(original).toMatchObject({ context: { taskId: 'task' }, registered: true });
    const refusal = carryRefusal([{ kind: 'depends', entity: 'AssetCategory', recordId: 'a', name: '乙的分类' }]);
    const carried = vi.spyOn(controller.tasks, 'carryPushed').mockRejectedValueOnce(refusal);
    await expect(controller.createBranch(' 调价 ', 'carry')).rejects.toBe(refusal);
    expect(carried).toHaveBeenCalledWith(original.context, '调价', ['Task'], assetSchema, { merged: false });
    expect(controller.task).toMatchObject({ context: { taskId: 'task' }, branchId: original.branchId });
    await controller.createBranch('调价', 'carry');
    expect(controller.task).toMatchObject({ name: '调价', nameSource: 'user', registered: false });
    expect(controller.task!.branchId).not.toBe(original.branchId);
    expect(send).not.toHaveBeenCalled();
  });
  it('「带到新分支」的停用原因（ADMIN-US-273 AC#5）：已推送的分支上有待确认的上传时写明原因，没有时可以选', async () => {
    const { controller } = await setup();
    expect(controller.carryBlocker()).toBeNull();
    const upload = { operationId: 'o', expectedHead: 'h', head: 'h2', createdAt: 1, register: null };
    controller.task = { ...controller.task!, uploads: [upload] };
    expect(controller.carryBlocker()).toBe('上次推送的结果尚未确认，先重试或确认上次推送');
  });
  it('↓N 加上当前分支在云端领先本机的版本数（另一台设备推送的）；云端头是本机自己还没确认的版本时不算（ADMIN-US-230 AC#5、AC#10）', async () => {
    const { controller, ledger } = await setup();
    const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
    ledger.setMainHead(scope, controller.snapshot!.head);
    const task = controller.task!;
    const history = vi
      .spyOn(controller.reader, 'history')
      .mockResolvedValue({ commits: [{}] as never, nextBefore: null });
    const withRemote = (head: string) => {
      controller.snapshot = {
        ...controller.snapshot!,
        tasks: controller.snapshot!.tasks.map(item => (item.id === task.context.taskId ? { ...item, head } : item))
      };
    };
    withRemote(task.remoteHead!);
    expect(await controller.pendingPull()).toBe(0);
    withRemote('from-other-device');
    expect(await controller.pendingPull()).toBe(1);
    expect(history).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: 'team' }),
      { head: 'from-other-device', until: task.remoteHead },
      { limit: 100 }
    );
    controller.task = { ...task, commits: [{ id: 'mine-unconfirmed' } as never] };
    withRemote('mine-unconfirmed');
    expect(await controller.pendingPull()).toBe(0);
  });
  it('↓N：没记下本机主干头时未知；与云端主干头相同为 0；不同时沿第一父链数到本机主干头（ADMIN-US-230 AC#1）', async () => {
    const { controller, ledger } = await setup();
    const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
    expect(await controller.pendingPull()).toBeNull();
    ledger.setMainHead(scope, controller.snapshot!.head);
    expect(await controller.pendingPull()).toBe(0);
    ledger.setMainHead(scope, 'older');
    const history = vi
      .spyOn(controller.reader, 'history')
      // 沿第一父链从云端主干头走到本机主干头之前：最旧的一个的第一父就是本机主干头
      .mockResolvedValue({
        commits: [{ parentIds: ['m1'] }, { parentIds: ['older'] }] as never,
        nextBefore: null
      });
    expect(await controller.pendingPull()).toBe(2);
    expect(history).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: 'team' }),
      { head: controller.snapshot!.head, until: 'older' },
      { limit: 100 }
    );
  });
  it('当前分支的本机记录缺失且不在本人最近一窗：按标识查回登记状态和名称，后续重读保留这条分支（ADMIN-US-249）', async () => {
    const { controller, space, database, ledger } = await setup();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    space.state.tasks['old'] = {
      id: 'old',
      name: '很早的分支',
      ownerId: 'alice',
      base: root,
      head: root,
      originTaskId: null,
      succeededFrom: null,
      originBase: null,
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      pastOwners: [],
      versionAuthors: [],
      transfer: null
    };
    // 团队页只带本人最近的一窗：「很早的分支」在窗口之外，只有按标识要它时才带上
    const team = vi.mocked(controller.reader.team).mockImplementation(async (_workspace, _userId, window) => {
      const page = teamPageOf(teamSummary(space.state, alice));
      return { ...page, tasks: page.tasks.filter(task => task.id !== 'old' || window.taskIds.includes('old')) };
    });
    const branchId = await seedTaskBranch(database, space.state.tasks['old'], memoryDownload(space));
    database.edit('旧版本里没推送的修改');
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(controller.task).toMatchObject({
      context: { taskId: 'old' },
      name: '很早的分支',
      registered: true,
      branchId,
      saved: 1
    });
    expect(controller.branchMenu().filter(item => item.id === 'old')).toEqual([
      { id: 'old', name: '很早的分支', state: 'pushed', unpushed: 0, fetched: true }
    ]);
    await controller.switchBranch(null);
    team.mockClear();
    await controller.refresh();
    expect(team.mock.calls.at(-1)?.[2].taskIds).toContain('old');
  });
  it('没有编辑权限（被降权）时不停在原来的分支上，停在「主干」位置，进入空间照常完成', async () => {
    const { controller, database, ledger } = await setup();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    const branchId = controller.task!.branchId;
    const revoked = structuredClone(controller.snapshot!);
    revoked.members[0]!.permissions = ['read'];
    vi.mocked(controller.reader.team).mockResolvedValue(teamPageOf(revoked));
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    // 没有编辑权：只停在「主干」位置，不停在自己以前的分支上（ADMIN-US-249 AC#11），原分支留在库里
    expect(controller.task).toMatchObject({ nameSource: 'unnamed' });
    expect(controller.task!.branchId).not.toBe(branchId);
    expect(controller.teamDatabase()).toBe(database);
  });
  it('首次载入失败：记下失败并提示原因，库不交给页面；用户点重试再载入，成功后交出这个空间的库', async () => {
    const { controller, exchange } = await setup();
    vi.mocked(controller.reader.team).mockResolvedValue({
      ...teamPageOf(controller.snapshot!),
      teamId: 'other',
      name: 'Other'
    });
    exchange.mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试'));
    await controller.selectWorkspace({ teamId: 'other', appId: 'assets', name: 'Other' });
    expect(controller.spaceLoadFailed).toBe(true);
    expect(controller.spaceLoading).toBe(false);
    expect(controller.teamDatabase()).toBeUndefined();
    expect(controller.message).toBe('服务暂时不可用，请稍后按原请求重试');
    await controller.retrySpaceLoad();
    expect(controller.spaceLoadFailed).toBe(false);
    expect(controller.teamDatabase()?.scope).toMatchObject({ teamId: 'other', appId: 'assets' });
  });
  /** 换回控制器自己的下载（不经内存服务端的替身），平台的下载函数一律以这个响应回答。 */
  function answering(exchange: { mockRestore(): void }, answer: { status: number; error: { message: string } }) {
    exchange.mockRestore();
    const client = vi.mocked(createClient).mock.results.at(-1)!.value as { rpc?: unknown };
    client.rpc = vi.fn(async () => ({ data: null, ...answer }));
  }
  it('首次载入时网关回 502 的 HTML 页：载入页与提示写「读取工作台数据失败，请稍后重试」，不写网关的原文（ADMIN-US-290 阶段 E2）', async () => {
    const { controller, exchange } = await initialized();
    answering(exchange, { status: 502, error: { message: '<html>502 Bad Gateway</html>' } });
    vi.mocked(controller.reader.team).mockResolvedValue({
      ...teamPageOf(controller.snapshot!),
      teamId: 'other',
      name: 'Other'
    });
    await controller.selectWorkspace({ teamId: 'other', appId: 'assets', name: 'Other' });
    expect(controller.spaceLoad).toMatchObject({ state: 'failed', reason: '读取工作台数据失败，请稍后重试' });
    expect(controller.message).toBe('读取工作台数据失败，请稍后重试');
  });
  it('拉取时网关回 401、没有错误码：退出登录并提示重新登录（ADMIN-US-290 阶段 E2）', async () => {
    const { controller, exchange } = await initialized();
    await controller.selectWorkspace(controller.workbench()!);
    answering(exchange, { status: 401, error: { message: 'Unauthorized' } });
    const error: unknown = await controller.pullMain().catch((failure: unknown) => failure);
    await controller.failure(error);
    expect(controller.user).toBeNull();
    expect(controller.message).toBe('会话已失效，请重新登录');
  });
});

describe('应用与工作台的数据模式比对（ADMIN-US-246 步骤二）', () => {
  it('内置编号对工作台当前的编号：没交内置编号时不比对；较大为应用较新、较小为应用较旧；离开工作台后不比对', async () => {
    const { controller } = await setup();
    const workbench = controller.currentSchemaVersion()!;
    expect(workbench).toBe(controller.snapshot!.schemaVersion);
    expect(controller.schemaDirection()).toBe('ok');
    controller.appSchemaVersion = workbench + 1;
    expect(controller.schemaDirection()).toBe('app-newer');
    controller.appSchemaVersion = workbench - 1;
    expect(controller.schemaDirection()).toBe('app-older');
    controller.appSchemaVersion = workbench;
    expect(controller.schemaDirection()).toBe('ok');
    controller.appSchemaVersion = workbench + 1;
    await controller.leaveWorkspace();
    expect(controller.schemaDirection()).toBe('ok');
    // 打开副本时按作用域比对：没有团队页（离线进入、库在工作台写入之前打开）时取此设备上次在线读到的编号
    expect(controller.schemaDirectionFor({ userId: 'alice', teamId: 'team', appId: 'assets' })).toBe('app-newer');
    expect(controller.schemaDirectionFor({ userId: 'alice', teamId: 'never', appId: 'assets' })).toBe('ok');
  });

  it('应用较旧时首次载入停下、不导入任何版本，载入页写明刷新后可用；本机已载入过的工作台照常进入（AC#7）', async () => {
    const { controller, exchange } = await setup();
    controller.appSchemaVersion = controller.snapshot!.schemaVersion - 1;
    vi.mocked(controller.reader.team).mockResolvedValue({
      ...teamPageOf(controller.snapshot!),
      teamId: 'other',
      name: 'Other'
    });
    exchange.mockClear();
    await controller.selectWorkspace({ teamId: 'other', appId: 'assets', name: 'Other' });
    expect(controller.spaceLoad).toMatchObject({ state: 'failed', reason: '应用有更新，刷新页面后可用' });
    expect(controller.teamDatabase()).toBeUndefined();
    expect(exchange).not.toHaveBeenCalled();
  });

  /** 工作台在这个页面打开之后升级了：团队页的编号比应用内置的大。 */
  async function upgradedUnderneath() {
    const fixture = await setup();
    const { controller, exchange, ledger } = fixture;
    ledger.setMainHead({ userId: 'alice', teamId: 'team', appId: 'assets' }, controller.snapshot!.head);
    const version = controller.snapshot!.schemaVersion;
    controller.appSchemaVersion = version;
    const page = teamPageOf(controller.snapshot!);
    const other = { ...page.tasks[0]!, id: 'elsewhere', name: '另一台设备的分支' };
    vi.mocked(controller.reader.team).mockResolvedValue({
      ...page,
      tasks: [...page.tasks, other],
      revision: page.revision + 1,
      schemaVersion: version + 1
    });
    exchange.mockClear();
    return fixture;
  }
  const stale = { code: 'schema-mismatch', message: '应用有更新，刷新页面后可用' };

  it('应用较旧时拉取：重读团队页才知道工作台升级了，照样不下载、不导入（ADMIN-US-292 AC#5）', async () => {
    const { controller, exchange } = await upgradedUnderneath();
    await controller.refresh(true);
    await expect(controller.pullMain()).rejects.toMatchObject(stale);
    expect(exchange).not.toHaveBeenCalled();
    expect(controller.task).toMatchObject({ context: { taskId: 'task' } });
  });

  it('应用较旧时打开此设备上没有的分支：拒绝并提示刷新，当前分支与编辑界面不动；此设备上已有的照常打开（ADMIN-US-292 AC#5）', async () => {
    const { controller, exchange } = await upgradedUnderneath();
    const before = controller.task;
    await expect(controller.openTask('elsewhere')).rejects.toMatchObject(stale);
    expect(controller.task).toBe(before);
    expect(exchange).not.toHaveBeenCalled();
    await controller.openTask('task');
    expect(controller.task).toMatchObject({ context: { taskId: 'task' } });
  });

  it('应用较旧时合并之后不落地：合并照常成功，本机主干头不动，留给刷新之后的拉取（ADMIN-US-292 AC#5）', async () => {
    const { controller, exchange, ledger } = await upgradedUnderneath();
    const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
    const head = ledger.mainHead(scope);
    await controller.refresh(true);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(controller.commands, 'send').mockResolvedValue({ head: 'merged', taskId: 'other' });
    const merge = { type: 'merge', prId: 'pr', candidateId: 'c', expectedSource: 's', expectedTarget: 't' };
    await expect(controller.run(merge, 'op-stale')).resolves.toMatchObject({ head: 'merged' });
    expect(controller.landingSkip).toEqual({ operationId: 'op-stale', reason: 'failed', code: 'schema-mismatch' });
    expect(exchange).not.toHaveBeenCalled();
    expect(ledger.mainHead(scope)).toBe(head);
    expect(controller.takeLocalCopyReports()).toEqual([]);
  });

  it('重开工作台副本：关掉团队库再按原位置进入，回到原分支、修改都在，不重新下发（AC#6 登记完成后恢复写入口）', async () => {
    const { controller, exchange, database, ledger } = await setup();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    database.edit('kept');
    await vi.waitFor(() => expect(controller.task).toMatchObject({ saved: 1 }));
    const branchId = controller.task!.branchId;
    exchange.mockClear();
    const close = vi.spyOn(database, 'close');
    await controller.reopenSpace();
    expect(close).toHaveBeenCalledOnce();
    expect(controller.teamDatabase()).toBe(database);
    expect(controller.task).toMatchObject({ branchId, saved: 1 });
    expect(exchange).not.toHaveBeenCalled();
  });
  it('重开工作台副本、关库之前还在数条数时团队页重读：不去连马上要关掉的那个库，重读不报错，重开之后停回原来的分支（ADMIN-US-246 AC#6，ADMIN-US-234）', async () => {
    const { controller, database, ledger } = await setup();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    database.edit('one');
    const { diff } = database.tree;
    const counting = Promise.withResolvers<void>();
    const reading = vi
      .spyOn(database.tree, 'diff')
      .mockImplementationOnce(options => counting.promise.then(() => diff(options)));
    const grants = vi.spyOn(database, 'refreshGrants');
    const reopened = controller.reopenSpace();
    await vi.waitFor(() => expect(reading).toHaveBeenCalled());
    await controller.refresh(true);
    expect(grants).not.toHaveBeenCalled();
    counting.resolve();
    await reopened;
    expect(controller.task).toMatchObject({ name: 'Task' });
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 1 });
  });

  describe('此设备上的副本由更新的应用可写地打开过（ADMIN-US-292 AC#8）', () => {
    const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
    /** 分支上有一条没推送的修改；内置编号与工作台相同，另一个标签页的新应用随后打开了这份副本。 */
    async function superseded() {
      const fixture = await setup();
      const { controller, database, ledger } = fixture;
      ledger.markSpaceLoaded(scope);
      await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
      const version = controller.snapshot!.schemaVersion;
      controller.appSchemaVersion = version;
      database.edit('kept');
      await vi.waitFor(() => expect(controller.task).toMatchObject({ saved: 1 }));
      ledger.setCopySchemaVersion(scope, version + 1);
      return { ...fixture, version };
    }

    it('记下编号：以可写方式打开就记；工作台还没升级（只能浏览）或没交内置编号时不记，应用回退到旧版后照常可写', async () => {
      const { controller, ledger } = await setup();
      const version = controller.snapshot!.schemaVersion;
      controller.claimCopy(scope);
      controller.appSchemaVersion = version + 1;
      controller.claimCopy(scope);
      expect(ledger.copySchemaVersion(scope)).toBeNull();
      controller.appSchemaVersion = version;
      expect(controller.copySuperseded(scope)).toBe(false);
      controller.claimCopy(scope);
      expect(ledger.copySchemaVersion(scope)).toBe(version);
      expect(controller.copySuperseded(scope)).toBe(false);
    });

    it('同一台设备上有三个版本：比工作台旧、比别的标签页新的应用可写地打开过，也记；更旧的那页转为只读，记下的编号只升不降', async () => {
      const { controller, ledger } = await setup();
      const version = 5;
      controller.snapshot = { ...controller.snapshot!, schemaVersion: version };
      controller.appSchemaVersion = version - 1;
      controller.claimCopy(scope);
      expect(ledger.copySchemaVersion(scope)).toBe(version - 1);
      expect(controller.copyReadOnly(scope)).toBe(false);
      controller.appSchemaVersion = version - 2;
      controller.claimCopy(scope);
      expect(controller.copyReadOnly(scope)).toBe(true);
      expect(ledger.copySchemaVersion(scope)).toBe(version - 1);
    });

    it('本页还没读到新的编号也按应用较旧处理，副本只读；没交内置编号时不判定', async () => {
      const { controller } = await superseded();
      expect(controller.schemaDirection()).toBe('app-older');
      expect(controller.schemaDirectionFor(scope)).toBe('app-older');
      expect(controller.copySuperseded()).toBe(true);
      expect(controller.copyReadOnly(scope)).toBe(true);
      controller.appSchemaVersion = null;
      expect(controller.copyReadOnly(scope)).toBe(false);
    });

    it('放弃修改、恢复旧版本、切分支、新建分支都拒绝并提示刷新：分支照常打开着，修改一条不少', async () => {
      const { controller, database } = await superseded();
      const before = controller.task!;
      const log = [...database.log];
      const refused = { code: 'schema-mismatch', message: '应用有更新，刷新页面后可用' };
      for (const attempt of [
        () => controller.discardDraft(),
        () => controller.discardUnpushed(),
        () => controller.discardAndFollow(),
        () => controller.restoreVersion(root, '起点'),
        () => controller.switchBranch(null),
        () => controller.switchBranch('elsewhere'),
        () => controller.createBranch('新分支', 'stay'),
        () => controller.fork('另存的分支')
      ])
        await expect(attempt()).rejects.toMatchObject(refused);
      expect(controller.task).toMatchObject({ branchId: before.branchId, saved: 1 });
      expect(database.log).toEqual(log);
    });

    it('以只读重开后停在原来的分支上，修改都在；推送照常', async () => {
      const { controller, database } = await superseded();
      const { branchId } = controller.task!;
      await controller.reopenSpace();
      expect(controller.teamDatabase()).toBe(database);
      expect(controller.task).toMatchObject({ branchId, saved: 1 });
      const send = vi.spyOn(controller.commands, 'send').mockImplementation(async (_workspace, command) => ({
        head: command.type === 'upload' ? command.commits.at(-1)?.commitId : undefined
      }));
      await push(controller);
      expect(send).toHaveBeenCalledOnce();
      expect(controller.task).toMatchObject({ saved: 0, unpushed: 0, uploads: [] });
    });
  });

  it('离线进入之后重开：还没有团队页时按离线进入的路径重开，不读团队页、不下发', async () => {
    const { controller, storage, databases, ledger } = await initialized();
    await controller.selectWorkspace(controller.workbench()!);
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    controller.dispose();
    vi.stubGlobal('navigator', { onLine: false });
    const cold = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(cold);
    await cold.initialize();
    await cold.enterSpaceOffline({ teamId: 'team', appId: 'assets' });
    const database = cold.teamDatabase()!;
    const close = vi.spyOn(database, 'close');
    const team = vi.spyOn(cold.reader, 'team');
    const exchange = vi.spyOn(cold.downloads, 'page');
    await cold.reopenSpace();
    expect(close).toHaveBeenCalledOnce();
    expect(cold.teamDatabase()).toBe(database);
    expect(cold.snapshot).toBeNull();
    expect(team).not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
  });
});

describe('首次载入的进度页状态（ADMIN-US-239 步骤一）', () => {
  /** 进入另一个从未载入过的工作台（团队页换成它）。 */
  async function enterOther(controller: Awaited<ReturnType<typeof setup>>['controller']) {
    vi.mocked(controller.reader.team).mockResolvedValue({
      ...teamPageOf(controller.snapshot!),
      teamId: 'other',
      name: 'Other'
    });
    await controller.selectWorkspace({ teamId: 'other', appId: 'assets', name: 'Other' });
  }

  it('载入中按页报告已载入与总数；完成后没有进度', async () => {
    const { controller } = await setup();
    const seen: unknown[] = [];
    controller.addEventListener('change', () => {
      if (controller.spaceLoad) seen.push(controller.spaceLoad);
    });
    await enterOther(controller);
    expect(seen[0]).toEqual({ state: 'running', loaded: 0, total: null, reason: null });
    expect(seen.at(-1)).toMatchObject({ state: 'running', total: expect.any(Number) });
    expect(controller.spaceLoad).toBeNull();
    expect(controller.spaceLoadFailed).toBe(false);
  });

  it('断网：已暂停并写明原因，库不交给页面；恢复联网不续传，点重试才续传', async () => {
    const { controller, exchange } = await setup();
    exchange.mockRejectedValueOnce(new CollaborationError('network', '网络已断开'));
    await enterOther(controller);
    expect(controller.spaceLoad).toMatchObject({ state: 'paused', reason: '网络已断开' });
    expect(controller.spaceLoadFailed).toBe(true);
    expect(controller.teamDatabase()).toBeUndefined();
    controller.online = true;
    controller.changed();
    expect(controller.spaceLoad?.state).toBe('paused');
    await controller.retrySpaceLoad();
    expect(controller.spaceLoad).toBeNull();
    expect(controller.spaceLoadFailed).toBe(false);
    expect(controller.teamDatabase()?.scope).toMatchObject({ teamId: 'other' });
  });

  it('载入途中断网：读取源报的是 unavailable（请求没有送到、状态码为 0），浏览器已离线时照样按已暂停、写明网络中断；在线时的 unavailable 按失败（ADMIN-US-239 AC#2）', async () => {
    const { controller, exchange, auth } = await initialized();
    exchange.mockImplementationOnce(async () => {
      vi.stubGlobal('navigator', { onLine: false });
      throw new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试');
    });
    await enterOther(controller);
    expect(controller.spaceLoad).toMatchObject({ state: 'paused', reason: '网络中断：请求没有送到，联网后可以重试' });
    expect(controller.spaceLoadFailed).toBe(true);
    expect(controller.teamDatabase()).toBeUndefined();
    const stopped = controller.spaceLoad;
    // 恢复联网本身不续传（C07）：走真实的恢复联网（同步工作台的 online 监听调用的那条）——会话刷新、团队页重读、查回执之后
    // 仍是已暂停，不再下载；点重试才续传
    vi.stubGlobal('navigator', { onLine: true });
    exchange.mockClear();
    auth.refreshSession.mockClear();
    await controller.reconnect();
    expect(auth.refreshSession).toHaveBeenCalledOnce();
    expect(controller.online).toBe(true);
    expect(exchange).not.toHaveBeenCalled();
    expect(controller.spaceLoad).toEqual(stopped);
    expect(controller.spaceLoadFailed).toBe(true);
    expect(controller.teamDatabase()).toBeUndefined();
    exchange.mockRejectedValueOnce(new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试'));
    await controller.retrySpaceLoad();
    expect(controller.spaceLoad).toMatchObject({ state: 'failed', reason: '读取工作台数据失败，请稍后重试' });
  });

  it('本机存储写不下：失败并写明原因与下一步，不自动重试', async () => {
    const { controller, exchange } = await setup();
    exchange.mockRejectedValueOnce(new DOMException('The quota has been exceeded.', 'QuotaExceededError'));
    await enterOther(controller);
    expect(controller.spaceLoad).toMatchObject({
      state: 'failed',
      reason: '此设备的存储空间不足，载入停在这里：释放此设备的存储空间后点「重试」，从已载入的版本继续'
    });
    expect(controller.spaceLoadFailed).toBe(true);
  });

  it('没有料到的失败：载入页与提示条写可读的原因，浏览器或数据库的英文原文只进技术详情；网络异常按已暂停写网络中断', async () => {
    const { controller, exchange } = await setup();
    exchange.mockRejectedValueOnce(new Error('relation "x" does not exist'));
    await enterOther(controller);
    const reason = '操作没有完成：发生了未预期的错误，可以再试一次';
    expect(controller.spaceLoad).toMatchObject({ state: 'failed', reason });
    expect(controller).toMatchObject({
      message: reason,
      messageTone: 'error',
      messageDetail: { code: 'unknown', raw: 'Error: relation "x" does not exist' }
    });
    exchange.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await controller.retrySpaceLoad();
    expect(controller.spaceLoad).toMatchObject({
      state: 'paused',
      reason: '网络中断：请求没有送到，联网后可以重试'
    });
    expect(controller.messageDetail).toEqual({ code: 'network', raw: 'TypeError: Failed to fetch' });
  });

  it('主干里有两条记录在唯一字段上重复，首次载入写不进此设备：写明是哪种记录的哪个字段，不说可以再试一次', async () => {
    const { controller, exchange } = await setup();
    exchange.mockRejectedValueOnce(
      new AiaoRxUniqueViolationError('assets', 'Asset', 'name', new Error('duplicate key value'))
    );
    await enterOther(controller);
    expect(controller.spaceLoad).toMatchObject({
      state: 'failed',
      reason: expect.stringMatching(/^有两条「.+」的「.+」重复，没有写进此设备，再试一次也没有用/)
    });
    expect(controller.message).toBe(controller.spaceLoad?.reason);
    expect(controller.messageDetail).toEqual({
      code: 'duplicate',
      raw: 'AiaoRxUniqueViolationError: duplicate key value'
    });
  });

  it('提示条与载入页写同一个原因：本机存储写不下的同时浏览器已离线，两处都写存储空间不足（存储写不下优先于断网）', async () => {
    const { controller, exchange } = await setup();
    const full = '此设备的存储空间不足，载入停在这里：释放此设备的存储空间后点「重试」，从已载入的版本继续';
    exchange.mockImplementationOnce(async () => {
      vi.stubGlobal('navigator', { onLine: false });
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });
    await enterOther(controller);
    expect(controller.spaceLoad).toMatchObject({ state: 'failed', reason: full });
    expect(controller).toMatchObject({ message: full, messageTone: 'error' });
    // 在线时也一样：提示条写产品原因，不写浏览器的英文原文
    vi.stubGlobal('navigator', { onLine: true });
    exchange.mockRejectedValueOnce(new DOMException('The quota has been exceeded.', 'QuotaExceededError'));
    await controller.retrySpaceLoad();
    expect(controller.spaceLoad).toMatchObject({ state: 'failed', reason: full });
    expect(controller).toMatchObject({ message: full, messageTone: 'error' });
  });
});

describe('编辑界面里有未保存的输入时，会卸载编辑界面或改写任务的动作一律拦下（ADMIN-US-205 AC#5）', () => {
  const unsaved = { code: 'unsaved', message: '先在编辑界面里保存或取消未保存的输入' };
  it('同步、另存为新任务、拉取远端版本与放弃草稿被拒：不形成提交、不发请求，工作树原样保留', async () => {
    const { controller, space, database } = await setup();
    const send = live(controller, space);
    database.edit();
    await controller.refreshTask();
    controller.unsavedInput = true;
    await expect(push(controller)).rejects.toMatchObject(unsaved);
    await expect(push(controller, true)).rejects.toMatchObject(unsaved);
    await expect(controller.pushConfirmed('推送', await database.tree.status())).rejects.toMatchObject(unsaved);
    await expect(controller.fork('保留本机')).rejects.toMatchObject(unsaved);
    await expect(controller.fetchRemote()).rejects.toMatchObject(unsaved);
    await expect(controller.discardDraft()).rejects.toMatchObject(unsaved);
    expect(send).not.toHaveBeenCalled();
    expect(database.log).not.toContain('discard');
    expect(controller.task).toMatchObject({ context: aliceTask, saved: 1, unpushed: 0 });
  });
  it('切换团队、打开或新建任务、恢复、重放上次请求与退出被拒：任务保持打开，编辑界面不卸载', async () => {
    const { controller, space, databases } = await setup();
    const send = live(controller, space);
    controller.unsavedInput = true;
    const other = { teamId: 'other', appId: 'assets', name: 'Other' };
    await expect(controller.selectWorkspace(other)).rejects.toMatchObject(unsaved);
    await expect(controller.acceptInvitation('other', 'assets', 'invite', 'token')).rejects.toMatchObject(unsaved);
    await expect(controller.createTask('新任务')).rejects.toMatchObject(unsaved);
    await expect(controller.openTask('task')).rejects.toMatchObject(unsaved);
    await expect(controller.restoreVersion(root, '恢复')).rejects.toMatchObject(unsaved);
    await expect(controller.retryRequest('operation')).rejects.toMatchObject(unsaved);
    await expect(controller.resendRequest('operation')).rejects.toMatchObject(unsaved);
    await expect(controller.discardAndFollow()).rejects.toMatchObject(unsaved);
    await expect(controller.logout()).rejects.toMatchObject(unsaved);
    expect(send).not.toHaveBeenCalled();
    expect(controller.user).toEqual(alice);
    expect(controller.workspace).toMatchObject({ teamId: 'team' });
    expect(controller.task).toMatchObject({ context: aliceTask });
    expect(databases.of().closed).toBe(false);
  });
  it('会话失效引起的锁定不受它拦：照常锁定并关闭任务（安全优先，输入随编辑界面一起丢弃）', async () => {
    const { controller } = await setup();
    controller.unsavedInput = true;
    await controller.lock();
    expect(controller.user).toBeNull();
    expect(controller.task).toBeNull();
  });
  it('输入保存或取消之后照常执行', async () => {
    const { controller, database } = await setup();
    database.edit();
    await controller.refreshTask();
    controller.unsavedInput = true;
    await expect(controller.discardDraft()).rejects.toMatchObject(unsaved);
    controller.unsavedInput = false;
    await controller.discardDraft();
    expect(controller.task).toMatchObject({ saved: 0 });
  });
});

/**
 * 服务端合并一个任务（免审批）：任务从当前共享头起步、上传一个新增分类的提交、建 PR、生成候选并合并；返回新的共享头。
 * `legacy` 写升级前形状的双父合并版本（ADMIN-US-275 AC#6），默认是压缩合并。
 */
async function mergedShared(space: AdminTestStack, shape: 'squash' | 'legacy' = 'squash') {
  const env = () => ({ now: Date.now(), id: () => `server-${++serial}` });
  const run = (command: Record<string, unknown>) =>
    space.run(alice, { operationId: `op-${++serial}`, ...command } as Command, env());
  await run({ type: 'policy', stages: [], expectedVersion: 1 });
  const base = space.state.head;
  await run({ type: 'task', id: 'merged', name: 'merged', expectedHead: base });
  const commit = taskCommit({
    id: `merged-${++serial}`,
    parent: base,
    authorId: 'alice',
    message: 'merged',
    changes: diffAssets({}, { mergedCategory: { entity: 'AssetCategory', fields: { name: '已合并' } } })
  });
  await run({ type: 'upload', register: null, taskId: 'merged', expectedHead: base, commits: [commit] });
  await run({ type: 'pr', id: 'merged-pr', taskId: 'merged', title: 'merged', description: '', target: 'shared' });
  await run({ type: 'pr_state', prId: 'merged-pr', status: 'review', expectedRevision: 0 });
  const candidate = await run({ type: 'candidate', prId: 'merged-pr', expectedRevision: 1, resolutions: [] });
  if (shape === 'legacy') return legacyMerge(space, 'merged-pr', alice, env());
  await run({
    type: 'merge',
    prId: 'merged-pr',
    candidateId: candidate['candidateId'],
    expectedSource: commit.commitId,
    expectedTarget: base
  });
  return space.state.head;
}
describe('审计时间线按筛选条件（ADMIN-US-259）', () => {
  const event = (id: number, action = 'task'): Audit => ({
    id: `e${id}`,
    actorId: 'alice',
    action,
    operationId: `op${id}`,
    at: id,
    details: {}
  });
  /** 一页（从新到旧）：[from, to) 的事件倒过来，还有更早时游标是本页最旧事件。 */
  const page = (from: number, to: number, action = 'task') => ({
    events: Array.from({ length: to - from }, (_, index) => event(to - 1 - index, action)),
    nextBefore: from > 0 ? `e${from}` : null
  });
  const ids = (events: readonly Audit[] | undefined) => events?.map(item => item.id);
  const branches = { actions: ['task', 'upload'], actorId: null, prId: null };
  const everything = { actions: null, actorId: null, prId: null };
  it('第一次读才读第一页（带上筛选条件），游标读更早的一页；是否还有更早的看游标，记下读到的时刻', async () => {
    const { controller } = await setup();
    const request = vi.spyOn(controller.reader, 'audit').mockResolvedValue(page(3, 6));
    expect(request).not.toHaveBeenCalled();
    expect(controller.auditFeed(branches)).toBeUndefined();
    await vi.waitFor(() => expect(ids(controller.auditFeed(branches)?.events)).toEqual(['e3', 'e4', 'e5']));
    expect(request).toHaveBeenCalledWith(controller.workspace, { limit: 50, actions: ['task', 'upload'] });
    const feed = controller.auditFeed(branches)!;
    expect(feed.hasEarlier).toBe(true);
    expect(feed.readAt).toEqual(expect.any(Number));
    request.mockResolvedValue(page(0, 3));
    await controller.loadEarlierAuditFeed(branches);
    expect(request).toHaveBeenLastCalledWith(controller.workspace, {
      limit: 50,
      actions: ['task', 'upload'],
      before: 'e3'
    });
    expect(ids(controller.auditFeed(branches)?.events)).toEqual(['e0', 'e1', 'e2', 'e3', 'e4', 'e5']);
    expect(controller.auditFeed(branches)?.hasEarlier).toBe(false);
    // 按操作者筛选：只带操作者
    request.mockResolvedValue({ events: [event(9)], nextBefore: null });
    controller.auditFeed({ ...everything, actorId: 'alice' });
    expect(request).toHaveBeenLastCalledWith(controller.workspace, { limit: 50, actorId: 'alice' });
  });
  it('修订号变化后只重读正在看的那组筛选条件的第一页，按事件标识并入、不重复；别的筛选条件留着上次的，回到它时才重读', async () => {
    const { controller } = await setup();
    const request = vi
      .spyOn(controller.reader, 'audit')
      .mockImplementation(async (_workspace, query) => (query.actions ? page(3, 6) : page(10, 14, 'reply')));
    controller.auditFeed(everything);
    controller.auditFeed(branches);
    await vi.waitFor(() => expect(controller.auditFeed(branches)?.events).toHaveLength(3));
    await vi.waitFor(() => expect(controller.auditFeed(everything)?.events).toHaveLength(4));
    expect(request).toHaveBeenCalledTimes(2);
    // 别人做了一次操作（分支类的 e6 与一条评论 e14）：修订号变化
    request.mockImplementation(async (_workspace, query) =>
      query.actions ?
        page(4, 7)
      : { events: [event(14, 'reply'), event(6), ...page(10, 14, 'reply').events], nextBefore: 'e10' }
    );
    publish(controller, () => undefined);
    await controller.refresh();
    expect(request).toHaveBeenCalledTimes(2);
    // 页面正在看「分支」：只重读它的第一页；读到之前照常交回上次读到的
    expect(ids(controller.auditFeed(branches)?.events)).toEqual(['e3', 'e4', 'e5']);
    await vi.waitFor(() => expect(ids(controller.auditFeed(branches)?.events)).toEqual(['e3', 'e4', 'e5', 'e6']));
    expect(request).toHaveBeenCalledTimes(3);
    expect(request).toHaveBeenLastCalledWith(controller.workspace, { limit: 50, actions: ['task', 'upload'] });
    // 回到不带筛选的视图：这时才重读，两条新事件各出现一次
    controller.auditFeed(everything);
    await vi.waitFor(() =>
      expect(ids(controller.auditFeed(everything)?.events)).toEqual(['e10', 'e11', 'e12', 'e13', 'e6', 'e14'])
    );
    expect(request).toHaveBeenCalledTimes(4);
  });
  it('离线时不发请求：交回本次已读到的时间线，从没读到过的为 undefined；加载更早被拒并写明离线', async () => {
    const { controller } = await setup();
    const request = vi.spyOn(controller.reader, 'audit').mockResolvedValue(page(3, 6));
    controller.auditFeed(branches);
    await vi.waitFor(() => expect(controller.auditFeed(branches)?.events).toHaveLength(3));
    publish(controller, () => undefined);
    await controller.refresh();
    controller.online = false;
    expect(ids(controller.auditFeed(branches)?.events)).toEqual(['e3', 'e4', 'e5']);
    expect(controller.auditFeed(everything)).toBeUndefined();
    await expect(controller.loadEarlierAuditFeed(branches)).rejects.toMatchObject({ code: 'offline' });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('读更早一页期间时间线已重新开始（期间新增超过一页）：这一页不再相接，丢弃且不通知', async () => {
    const { controller } = await setup();
    const request = vi.spyOn(controller.reader, 'audit').mockResolvedValue(page(3, 6));
    controller.auditFeed(branches);
    await vi.waitFor(() => expect(controller.auditFeed(branches)?.events).toHaveLength(3));
    const reply = Promise.withResolvers<{ events: Audit[]; nextBefore: string | null }>();
    request.mockReturnValueOnce(reply.promise);
    const loading = controller.loadEarlierAuditFeed(branches);
    request.mockResolvedValue(page(40, 90));
    publish(controller, () => undefined);
    await controller.refresh();
    controller.auditFeed(branches);
    await vi.waitFor(() => expect(controller.auditFeed(branches)?.events).toHaveLength(50));
    const changed = vi.fn();
    controller.addEventListener('change', changed);
    reply.resolve(page(0, 3));
    await loading;
    expect(ids(controller.auditFeed(branches)?.events)).toEqual(ids(page(40, 90).events.toReversed()));
    expect(changed).not.toHaveBeenCalled();
  });
});
describe('audit timeline', () => {
  const event = (id: number): Audit => ({
    id: `e${id}`,
    actorId: 'alice',
    action: 'task',
    operationId: `op${id}`,
    at: id,
    details: {}
  });
  const events = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => event(from + index));
  it('reads the latest window only when the timeline is read, earlier events through the cursor, and keeps them across overlapping refreshes', async () => {
    const { controller } = await setup();
    const latest = vi.spyOn(controller.reader, 'recentAudit').mockResolvedValue(events(3, 6));
    publish(controller, summary => {
      summary.auditCount = 6;
    });
    await controller.refresh();
    // 团队页只带审计总数，事件在时间线展开（第一次读取）时才读
    expect(latest).not.toHaveBeenCalled();
    expect(controller.auditEvents()).toBeUndefined();
    await vi.waitFor(() => expect(controller.auditEvents()?.map(item => item.id)).toEqual(['e3', 'e4', 'e5']));
    expect(controller.hasEarlierAudit()).toBe(true);
    const request = vi
      .spyOn(controller.reader, 'audit')
      .mockResolvedValue({ events: events(0, 3).reverse(), nextBefore: null });
    await controller.loadEarlierAudit();
    expect(request).toHaveBeenCalledWith(controller.workspace, { before: 'e3' });
    expect(controller.auditEvents()?.map(item => item.id)).toEqual(['e0', 'e1', 'e2', 'e3', 'e4', 'e5']);
    expect(controller.hasEarlierAudit()).toBe(false);
    latest.mockResolvedValue(events(4, 8));
    publish(controller, summary => {
      summary.auditCount = 8;
    });
    await controller.refresh();
    await vi.waitFor(() =>
      expect(controller.auditEvents()?.map(item => item.id)).toEqual(['e0', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7'])
    );
    expect(controller.hasEarlierAudit()).toBe(false);
    expect(latest).toHaveBeenCalledTimes(2);
  });
  it('announces loaded earlier events and ignores a page that no longer lines up', async () => {
    const { controller } = await setup();
    const latest = vi.spyOn(controller.reader, 'recentAudit').mockResolvedValue(events(3, 6));
    publish(controller, summary => {
      summary.auditCount = 6;
    });
    await controller.refresh();
    controller.auditEvents();
    await vi.waitFor(() => expect(controller.auditEvents()).toHaveLength(3));
    const reply = Promise.withResolvers<{ events: Audit[]; nextBefore: string | null }>();
    vi.spyOn(controller.reader, 'audit').mockReturnValue(reply.promise);
    const loading = controller.loadEarlierAudit();
    latest.mockResolvedValue(events(40, 90));
    publish(controller, summary => {
      summary.auditCount = 90;
    });
    await controller.refresh();
    await vi.waitFor(() => expect(controller.auditEvents()).toHaveLength(50));
    const changed = vi.fn();
    controller.addEventListener('change', changed);
    reply.resolve({ events: events(0, 3).reverse(), nextBefore: null });
    await loading;
    expect(controller.auditEvents()?.map(item => item.id)).toEqual(events(40, 90).map(item => item.id));
    expect(changed).not.toHaveBeenCalled();
  });
  it('loadedAuditEvents（ADMIN-US-259 AC#7）：只交回本次已读到的时间线，没读过时为 undefined 且不发请求；读到之后与 auditEvents 相同', async () => {
    const { controller } = await setup();
    const latest = vi.spyOn(controller.reader, 'recentAudit').mockResolvedValue(events(3, 6));
    publish(controller, summary => {
      summary.auditCount = 6;
    });
    await controller.refresh();
    expect(controller.loadedAuditEvents()).toBeUndefined();
    expect(latest).not.toHaveBeenCalled();
    controller.auditEvents();
    await vi.waitFor(() => expect(controller.auditEvents()).toHaveLength(3));
    expect(controller.loadedAuditEvents()?.map(item => item.id)).toEqual(['e3', 'e4', 'e5']);
    expect(controller.loadedAuditEvents()).toBe(controller.auditEvents());
    expect(latest).toHaveBeenCalledTimes(1);
  });
  it('loadedAuditEvents（ADMIN-US-259 AC#7）：修订号变化后最近一窗被丢弃、还没重读时，仍交回此前已读到的条目（含加载的更早一页），且不发请求', async () => {
    const { controller } = await setup();
    const latest = vi.spyOn(controller.reader, 'recentAudit').mockResolvedValue(events(3, 6));
    publish(controller, summary => {
      summary.auditCount = 6;
    });
    await controller.refresh();
    controller.auditEvents();
    await vi.waitFor(() => expect(controller.auditEvents()).toHaveLength(3));
    vi.spyOn(controller.reader, 'audit').mockResolvedValue({ events: events(1, 3).reverse(), nextBefore: 'e1' });
    await controller.loadEarlierAudit();
    // 别人做了一次操作：修订号变化，最近一窗被丢弃；此后没人读审计页
    publish(controller, summary => {
      summary.auditCount = 7;
    });
    await controller.refresh();
    expect(controller.loadedAuditEvents()?.map(item => item.id)).toEqual(['e1', 'e2', 'e3', 'e4', 'e5']);
    expect(controller.hasEarlierAudit()).toBe(true);
    expect(latest).toHaveBeenCalledTimes(1);
  });
  it('reads a thread history completely, oldest first, and refreshes it when the workspace revision changes', async () => {
    const { controller } = await setup();
    const request = vi
      .spyOn(controller.reader, 'audit')
      .mockResolvedValueOnce({ events: [event(3), event(2)], nextBefore: 'e2' })
      .mockResolvedValueOnce({ events: [event(1)], nextBefore: null })
      .mockResolvedValue({ events: [event(4), event(3), event(2), event(1)], nextBefore: null });
    expect(controller.threadEvents('t1')).toBeUndefined();
    await vi.waitFor(() => expect(controller.threadEvents('t1')?.map(item => item.id)).toEqual(['e1', 'e2', 'e3']));
    expect(request).toHaveBeenNthCalledWith(1, controller.workspace, { threadId: 't1', limit: 100 });
    expect(request).toHaveBeenNthCalledWith(2, controller.workspace, { threadId: 't1', limit: 100, before: 'e2' });
    publish(controller, summary => {
      summary.name = 'Same revision data';
      summary.revision -= 1;
    });
    await controller.refresh();
    expect(controller.threadEvents('t1')?.map(item => item.id)).toEqual(['e1', 'e2', 'e3']);
    expect(request).toHaveBeenCalledTimes(2);
    publish(controller, () => undefined);
    await controller.refresh();
    expect(controller.threadEvents('t1')).toBeUndefined();
    await vi.waitFor(() => expect(controller.threadEvents('t1')).toHaveLength(4));
    expect(request).toHaveBeenCalledTimes(3);
  });
});

describe('commit history pages', () => {
  const page = (ids: string[], nextBefore: string | null): CommitPage => ({
    commits: ids.map((id, index) => metadata(commitOf(id, ids[index + 1] ?? null, id))),
    nextBefore
  });
  const pullRequest = (id: string, taskId: string) => ({
    id,
    taskId,
    authorId: 'alice',
    title: id,
    description: '',
    target: 'shared' as const,
    status: 'review' as const,
    revision: 1,
    candidateId: null,
    subscribers: [],
    autoMerge: null
  });
  const shared = { branch: 'shared' } as const;
  const ids = (controller: CollaborationController, branch: Parameters<CollaborationController['commitHistory']>[0]) =>
    controller.commitHistory(branch)?.commits.map(commit => commit.id);
  it('serves the empty shared branch and a PR whose task has no commits of its own without a request', async () => {
    const { controller } = await setup();
    const request = vi.spyOn(controller.reader, 'history');
    expect(controller.commitHistory(shared)).toEqual({ commits: [], hasEarlier: false });
    publish(controller, summary => {
      summary.tasks[0] = { ...summary.tasks[0], base: 'c1', head: 'c1' };
      summary.prs.push(pullRequest('pr', 'task'));
    });
    await controller.refresh();
    expect(controller.commitHistory({ prId: 'pr' })).toEqual({ commits: [], hasEarlier: false });
    expect(request).not.toHaveBeenCalled();
  });
  it('本机历史只读当前分支已确认的版本和分叉点之前的主干，离线只读缓存', async () => {
    const { controller } = await setup();
    const request = vi
      .spyOn(controller.reader, 'history')
      .mockImplementation(async (_, range) => page([range.head], null));
    const branch = { local: 'branch' } as const;
    const main = { local: 'main' } as const;
    controller.task = { ...controller.task!, remoteHead: 'x2', base: 'v1', localHead: 'unconfirmed' };
    vi.spyOn(controller, 'localMainHead').mockReturnValue('v2');
    controller.online = false;
    expect(controller.commitHistory(branch)).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
    controller.online = true;
    await vi.waitFor(() => expect(ids(controller, branch)).toEqual(['x2']));
    await vi.waitFor(() => expect(ids(controller, main)).toEqual(['v1']));
    expect(request.mock.calls.map(call => call[1])).toEqual([
      { head: 'x2', until: 'v1' },
      { head: 'v1', until: root }
    ]);
    controller.online = false;
    expect(ids(controller, branch)).toEqual(['x2']);
    controller.task = { ...controller.task, nameSource: 'unnamed' };
    expect(ids(controller, branch)).toEqual([]);
    expect(controller.commitHistory(main)).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(2);
    controller.online = true;
    await vi.waitFor(() => expect(ids(controller, main)).toEqual(['v2']));
    expect(request).toHaveBeenLastCalledWith(controller.workspace, { head: 'v2', until: root }, {});
  });
  it('reads the first page of the shared history once, announces it and keys it by the summary head', async () => {
    const { controller } = await setup();
    publish(controller, summary => {
      summary.head = 'm2';
    });
    await controller.refresh();
    const request = vi
      .spyOn(controller.reader, 'history')
      .mockResolvedValueOnce(page(['m2', 'm1'], null))
      .mockResolvedValueOnce(page(['m3', 'm2', 'm1'], null));
    const changed = vi.fn();
    controller.addEventListener('change', changed);
    expect(controller.commitHistory(shared)).toBeUndefined();
    expect(controller.commitHistory(shared)).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(controller.workspace, { head: 'm2', until: root }, {});
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(controller.commitHistory(shared)).toEqual({ commits: page(['m2', 'm1'], null).commits, hasEarlier: false });
    publish(controller, summary => {
      summary.name = 'Same head';
    });
    await controller.refresh();
    expect(ids(controller, shared)).toEqual(['m2', 'm1']);
    expect(request).toHaveBeenCalledTimes(1);
    publish(controller, summary => {
      summary.head = 'm3';
    });
    await controller.refresh();
    expect(controller.commitHistory(shared)).toBeUndefined();
    await vi.waitFor(() => expect(ids(controller, shared)).toEqual(['m3', 'm2', 'm1']));
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('reads a PR history from the head of its source task and loads earlier pages through the cursor', async () => {
    const { controller } = await setup();
    publish(controller, summary => {
      summary.tasks[0] = { ...summary.tasks[0], head: 't3' };
      summary.prs.push(pullRequest('pr', 'task'));
    });
    await controller.refresh();
    const request = vi
      .spyOn(controller.reader, 'history')
      .mockResolvedValueOnce(page(['t3', 't2'], 't2'))
      .mockResolvedValueOnce(page(['t1'], null));
    expect(controller.commitHistory({ prId: 'pr' })).toBeUndefined();
    await vi.waitFor(() => expect(controller.commitHistory({ prId: 'pr' })?.hasEarlier).toBe(true));
    expect(request).toHaveBeenCalledWith(controller.workspace, { head: 't3', until: root }, {});
    await controller.loadEarlierCommits({ prId: 'pr' });
    expect(request).toHaveBeenLastCalledWith(controller.workspace, { head: 't3', until: root }, { before: 't2' });
    expect(ids(controller, { prId: 'pr' })).toEqual(['t3', 't2', 't1']);
    expect(controller.commitHistory({ prId: 'pr' })?.hasEarlier).toBe(false);
    await controller.loadEarlierCommits({ prId: 'pr' });
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('loadCommitHistory waits for the first page of the shared history and serves it, a hit comes back at once, and no summary yet is undefined', async () => {
    const { controller } = await setup();
    publish(controller, summary => {
      summary.head = 'm2';
    });
    await controller.refresh();
    const request = vi.spyOn(controller.reader, 'history').mockResolvedValueOnce(page(['m2', 'm1'], null));
    const loaded = await controller.loadCommitHistory(shared);
    expect(loaded).toEqual({ commits: page(['m2', 'm1'], null).commits, hasEarlier: false });
    expect(await controller.loadCommitHistory(shared)).toEqual(controller.commitHistory(shared));
    expect(request).toHaveBeenCalledTimes(1);
    expect(await controller.loadCommitHistory({ prId: 'no-such-pr' })).toBeUndefined();
  });
  it('reports a failed history read once, does not retry by itself and tries again after a refresh', async () => {
    const { controller } = await setup();
    publish(controller, summary => {
      summary.head = 'm1';
    });
    await controller.refresh();
    const request = vi
      .spyOn(controller.reader, 'history')
      .mockRejectedValueOnce(new CollaborationError('internal', '服务暂时不可用，请稍后按原请求重试'))
      .mockResolvedValue(page(['m1'], null));
    expect(controller.commitHistory(shared)).toBeUndefined();
    await vi.waitFor(() => expect(controller.message).toBe('服务暂时不可用，请稍后按原请求重试'));
    for (let index = 0; index < 3; index++) expect(controller.commitHistory(shared)).toBeUndefined();
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    publish(controller, () => undefined);
    await controller.refresh();
    expect(controller.commitHistory(shared)).toBeUndefined();
    await vi.waitFor(() => expect(ids(controller, shared)).toEqual(['m1']));
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('does not show a first page that starts above the summary head, and reads it again silently after the next refresh', async () => {
    const { controller } = await setup();
    publish(controller, summary => {
      summary.head = 'm1';
    });
    await controller.refresh();
    // 读摘要之后共享分支又合并了一次：服务端返回的第一页从 m2 开始，与摘要的头对不上
    const request = vi
      .spyOn(controller.reader, 'history')
      .mockResolvedValueOnce(page(['m2', 'm1'], null))
      .mockResolvedValue(page(['m2', 'm1'], null));
    expect(controller.commitHistory(shared)).toBeUndefined();
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    expect(controller.commitHistory(shared)).toBeUndefined();
    expect(controller.message).toBe('');
    publish(controller, summary => {
      summary.head = 'm2';
    });
    await controller.refresh();
    expect(controller.commitHistory(shared)).toBeUndefined();
    await vi.waitFor(() => expect(ids(controller, shared)).toEqual(['m2', 'm1']));
  });
  it('forgets loaded history when switching team or locking the session', async () => {
    const { controller } = await setup();
    publish(controller, summary => {
      summary.head = 'm1';
    });
    await controller.refresh();
    const request = vi.spyOn(controller.reader, 'history').mockResolvedValue(page(['m1'], null));
    controller.commitHistory(shared);
    await vi.waitFor(() => expect(controller.commitHistory(shared)).toBeDefined());
    const other = { teamId: 'other', appId: 'assets', name: 'Other' };
    await controller.selectWorkspace(other);
    expect(controller.commitHistory(shared)).toBeUndefined();
    await vi.waitFor(() => expect(request).toHaveBeenLastCalledWith(other, { head: 'm1', until: root }, {}));
    await controller.lock();
    expect(controller.commitHistory(shared)).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe('requests older than the receipt retention period', () => {
  const day = 86_400_000;
  const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
  /** 把待确认请求的首次发出时间改成 `ms` 毫秒之前。 */
  const age = (ledger: TaskLedger, ms: number) => {
    const record = ledger.pendingRequest(scope, 'operation')!;
    ledger.writePending(scope, { ...record, createdAt: Date.now() - ms });
  };
  /** 发一个结果未知的命令，留下待确认请求。 */
  async function unconfirmed(controller: CollaborationController) {
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.run({ type: 'policy', stages: [], expectedVersion: 1 }, 'operation')).rejects.toThrow(
      'network'
    );
    return send;
  }
  const expiredMessage = '上次请求已超过回执保留期，无法确认是否已生效，请核对工作台状态后重新发送或放弃';
  it('records when a pending request was first sent, keeps that time across retries and out of the command', async () => {
    const { controller, ledger } = await setup();
    const before = Date.now();
    const send = await unconfirmed(controller);
    expect(controller.pendingRequests()[0].createdAt).toBeGreaterThanOrEqual(before);
    age(ledger, 5 * day);
    const aged = controller.pendingRequests()[0].createdAt;
    send.mockRejectedValueOnce(new TypeError('network again'));
    await expect(controller.retryRequest('operation')).rejects.toThrow('network again');
    expect(controller.pendingRequests()[0].createdAt).toBe(aged);
    expect(controller.pendingRequests()[0].command).not.toHaveProperty('createdAt');
    expect(controller.pendingRequests()[0].command).not.toHaveProperty('operationId');
    expect(send.mock.calls[1][1]).not.toHaveProperty('createdAt');
  });
  it('does not resend an expired request whose receipt is unknown and keeps it for the user to decide; other cloud commands are not blocked', async () => {
    const { controller, ledger } = await setup();
    const send = await unconfirmed(controller);
    age(ledger, 31 * day);
    await expect(controller.retryRequest('operation')).rejects.toMatchObject({
      code: 'expired',
      message: expiredMessage
    });
    expect(controller.reader.receipt).toHaveBeenLastCalledWith(controller.workspace, 'operation');
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.pendingRequests().map(request => request.operationId)).toEqual(['operation']);
    // 不带分支的记录不拦任何命令（ADMIN-US-232 AC#4）：先后由服务端的预期修订号裁决
    send.mockResolvedValueOnce({ policyVersion: 2 });
    await controller.run({ type: 'policy', stages: [], expectedVersion: 1 }, 'other');
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('still confirms an expired request from its receipt when the server has kept it', async () => {
    const { controller, ledger } = await setup();
    const send = await unconfirmed(controller);
    age(ledger, 40 * day);
    vi.mocked(controller.reader.receipt).mockResolvedValue({ status: 'accepted', value: { policyVersion: 2 } });
    expect(await controller.confirmRequest('operation')).toBe('accepted');
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.pendingRequests()).toEqual([]);
  });
  it('「确认结果」只查回执、不重发：查不到时记录保留并写明服务端没有收到（ADMIN-US-232 AC#12）', async () => {
    const { controller } = await setup();
    const send = await unconfirmed(controller);
    expect(await controller.confirmRequest('operation')).toBe('missing');
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.pendingRequests()).toEqual([
      expect.objectContaining({ operationId: 'operation', missing: true })
    ]);
  });
  it('resends an expired request only on explicit confirmation, with its original operation ID', async () => {
    const { controller, ledger } = await setup();
    const send = await unconfirmed(controller);
    age(ledger, 31 * day);
    send.mockResolvedValueOnce({ policyVersion: 2 });
    await controller.resendRequest('operation');
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1]).toEqual({ type: 'policy', stages: [], expectedVersion: 1, operationId: 'operation' });
    expect(controller.pendingRequests()).toEqual([]);
  });
  it('discards an expired request at the user’s request: only the local record goes, nothing is sent', async () => {
    const { controller, ledger } = await setup();
    const send = await unconfirmed(controller);
    age(ledger, 31 * day);
    await controller.abandonRequest('operation');
    expect(controller.pendingRequests()).toEqual([]);
    expect(ledger.pendingRequest(scope, 'operation')).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('treats a pending record without a valid creation time as corrupted', async () => {
    const { controller, storage } = await setup();
    const key = `${pendingPrefix(scope)}old`;
    for (const createdAt of [undefined, 'yesterday', null]) {
      storage.setItem(
        key,
        JSON.stringify({ operationId: 'old', type: 'policy', branchId: null, createdAt, code: 'x', missing: false })
      );
      expect(controller.pendingRequests()).toEqual([]);
      expect(storage.getItem(key)).toBeNull();
    }
  });
});

describe('合并之后的本机落地（ADMIN-US-235 步骤一）', () => {
  /** 合并命令：来源分支是 `taskId`；服务端回执带新的主干头。 */
  const merge = { type: 'merge', prId: 'pr', candidateId: 'c', expectedSource: 's', expectedTarget: 't' };
  /** 任务层的落地换成桩：交回落地后的位置（同 `pullMain`）。 */
  function landing(controller: CollaborationController) {
    return vi.spyOn(controller.tasks, 'landMerge').mockImplementation(async context => ({
      summary: { versions: [], added: 0, modified: 0, removed: 0, updated: new Map() },
      view: { ...(await controller.tasks.view(context)), behind: 1 }
    }));
  }
  it('本页发出的合并成功：从发出时的本机主干头落地到回执的主干头，记下落地结果；当前分支不是来源分支时位置不变（AC#1）', async () => {
    const { controller, ledger } = await setup();
    const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
    ledger.setMainHead(scope, 'main-1');
    vi.spyOn(controller.commands, 'send').mockResolvedValue({ head: 'merged', taskId: 'other' });
    const land = landing(controller);
    const switching = vi.spyOn(controller.tasks, 'trunk');
    await controller.run(merge);
    expect(land).toHaveBeenCalledWith(controller.task!.context, expect.any(Function), {
      head: 'merged',
      from: 'main-1'
    });
    expect(controller.landing).toMatchObject({ head: 'merged' });
    expect(controller.task).toMatchObject({ behind: 1 });
    expect(switching).not.toHaveBeenCalled();
  });
  it('来源分支正是当前分支、且没有未推送的修改：落地之后回到「主干」；有未推送的修改时留在分支上（AC#10）', async () => {
    const { controller, ledger, database } = await setup();
    ledger.setMainHead({ userId: 'alice', teamId: 'team', appId: 'assets' }, 'main-1');
    vi.spyOn(controller.commands, 'send').mockResolvedValue({ head: 'merged', taskId: 'task' });
    landing(controller);
    const switching = vi.spyOn(controller.tasks, 'trunk');
    database.edit('kept');
    await controller.run(merge);
    expect(switching).not.toHaveBeenCalled();
    await controller.discardDraft();
    await controller.run(merge);
    expect(switching).toHaveBeenCalledOnce();
    expect(controller.task).toMatchObject({ nameSource: 'unnamed' });
  });
  it('落地回到「主干」时清掉来源分支账本里的陈旧 ↑N：分支下拉才按「已合并」过滤进「已归档」（AC#10）', async () => {
    const { controller, ledger } = await setup();
    ledger.setMainHead({ userId: 'alice', teamId: 'team', appId: 'assets' }, 'main-1');
    vi.spyOn(controller.commands, 'send').mockResolvedValue({ head: 'merged', taskId: 'task' });
    landing(controller);
    // 合并前账本里留着没清掉的陈旧 ↑N（例如推送之后重算还没写回）
    const context = controller.task!.context;
    ledger.write(context, current => ({ ...current!, unpushed: 2, unpushedSince: 1 }));
    await controller.run(merge);
    expect(ledger.read(context)).toMatchObject({ unpushed: 0 });
    expect(ledger.read(context)?.unpushedSince).toBeUndefined();
  });
  it('不落地：有未保存的输入、或落地没有完成时合并照常成功，不留待确认记录，这次合并留给 ↓N（AC#6）', async () => {
    const { controller, ledger } = await setup();
    ledger.setMainHead({ userId: 'alice', teamId: 'team', appId: 'assets' }, 'main-1');
    vi.spyOn(controller.commands, 'send').mockResolvedValue({ head: 'merged', taskId: 'other' });
    const land = landing(controller);
    controller.unsavedInput = true;
    await expect(controller.run(merge)).resolves.toMatchObject({ head: 'merged' });
    expect(land).not.toHaveBeenCalled();
    controller.unsavedInput = false;
    land.mockRejectedValueOnce(new CollaborationError('busy', '另一个标签页正在拉取'));
    await expect(controller.run(merge)).resolves.toMatchObject({ head: 'merged' });
    expect(controller.landing).toBeNull();
    expect(controller.pendingRequests()).toEqual([]);
  });
  /** 等 `work` 结束，读取的退避等待用假时钟跳过。 */
  async function skipBackoff<T>(work: () => Promise<T>): Promise<T> {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let done = false;
    try {
      const outcome = work().finally(() => (done = true));
      outcome.catch(() => undefined);
      while (!done) {
        await vi.advanceTimersByTimeAsync(250);
        await new Promise(resolve => setImmediate(resolve));
      }
      return await outcome;
    } finally {
      vi.useRealTimers();
    }
  }
  const grantReads = (log: readonly string[]) => log.filter(entry => entry.startsWith('grants:'));
  const unanswered = () => new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试');
  it('合并已被接受、紧接着读授权时网关回了一次 502：重读一次就读到，合并照常成功并落地，不留待确认记录、不提示失败', async () => {
    const { controller, ledger, database } = await setup();
    ledger.setMainHead({ userId: 'alice', teamId: 'team', appId: 'assets' }, 'main-1');
    const send = vi.spyOn(controller.commands, 'send').mockResolvedValue({ head: 'merged', taskId: 'other' });
    landing(controller);
    database.remoteGrants = ['read'];
    database.grantsFailures.push(unanswered());
    database.log.length = 0;
    await expect(skipBackoff(() => controller.run(merge, 'op-merge'))).resolves.toMatchObject({ head: 'merged' });
    expect(grantReads(database.log)).toEqual(['grants:failed', 'grants:read']);
    expect(database.permits('edit')).toBe(false);
    expect(send).toHaveBeenCalledOnce();
    expect(controller.landing).toMatchObject({ head: 'merged' });
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.message).toBe('');
  });
  it('合并已被接受、授权一直读不到：与团队页读不到同一组有限重试，用完之后照旧记成待确认，不当成读到了', async () => {
    const { controller, ledger, database } = await setup();
    ledger.setMainHead({ userId: 'alice', teamId: 'team', appId: 'assets' }, 'main-1');
    vi.spyOn(controller.commands, 'send').mockResolvedValue({ head: 'merged', taskId: 'other' });
    const land = landing(controller);
    database.grantsFailures.push(...Array.from({ length: 4 }, unanswered));
    database.log.length = 0;
    await expect(skipBackoff(() => controller.run(merge, 'op-merge'))).rejects.toMatchObject({ code: 'unavailable' });
    expect(grantReads(database.log)).toHaveLength(4);
    expect(land).not.toHaveBeenCalled();
    expect(controller.pendingRequests()).toEqual([
      expect.objectContaining({ operationId: 'op-merge', code: 'unavailable' })
    ]);
  });
  it('授权读取被明确拒绝（不是暂时不可用）：不重试，原样抛出', async () => {
    const { controller, database } = await setup();
    const refused = new Error('permission denied for function rx_caller_grants');
    database.grantsFailures.push(refused);
    database.log.length = 0;
    await expect(controller.refresh()).rejects.toBe(refused);
    expect(database.log).toEqual(['grants:failed']);
  });
  it('等待重读授权期间换了上下文：不再向原来的团队库发读取，按已切换静默结束', async () => {
    const { controller, database } = await setup();
    database.grantsFailures.push(unanswered());
    database.log.length = 0;
    await expect(
      skipBackoff(async () => {
        const reading = controller.refresh();
        reading.catch(() => undefined);
        while (!grantReads(database.log).length) await new Promise(resolve => setImmediate(resolve));
        await controller.lockTeam();
        return reading;
      })
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(grantReads(database.log)).toEqual(['grants:failed']);
  });
  it('不落地时记下原因并在控制台留一行（诊断）：有未保存的输入、另一个标签页占着独占段、本机主干头已变、落地失败；落地成功时清掉', async () => {
    const { controller, ledger } = await setup();
    ledger.setMainHead({ userId: 'alice', teamId: 'team', appId: 'assets' }, 'main-1');
    vi.spyOn(controller.commands, 'send').mockResolvedValue({ head: 'merged', taskId: 'other' });
    const land = landing(controller);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    controller.unsavedInput = true;
    await controller.run(merge, 'op-unsaved');
    expect(controller.landingSkip).toEqual({ operationId: 'op-unsaved', reason: 'unsaved' });
    controller.unsavedInput = false;
    land.mockRejectedValueOnce(new CollaborationError('running', '另一个标签页正在进入工作台'));
    await controller.run(merge, 'op-busy');
    expect(controller.landingSkip).toEqual({ operationId: 'op-busy', reason: 'busy' });
    land.mockResolvedValueOnce(null);
    await controller.run(merge, 'op-moved');
    expect(controller.landingSkip).toEqual({ operationId: 'op-moved', reason: 'moved' });
    land.mockRejectedValueOnce(new CollaborationError('invalid', '响应格式不正确'));
    await controller.run(merge, 'op-failed');
    expect(controller.landingSkip).toEqual({ operationId: 'op-failed', reason: 'failed', code: 'invalid' });
    expect(warn).toHaveBeenCalledTimes(4);
    expect(warn).toHaveBeenLastCalledWith('[merge-landing] skipped', controller.landingSkip);
    await controller.run(merge, 'op-landed');
    expect(controller.landingSkip).toBeNull();
    expect(controller.landing).toMatchObject({ head: 'merged' });
  });
  it('结果不确定：在发出它的那次页面载入里确认成功时按发出时的本机主干头落地；换一个页面载入确认的不落地（AC#6）', async () => {
    const { controller, ledger, storage } = await setup();
    const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
    ledger.setMainHead(scope, 'main-1');
    vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    const land = landing(controller);
    await expect(controller.run(merge, 'op-merge')).rejects.toThrow('network');
    expect(land).not.toHaveBeenCalled();
    const record = ledger.pendingRequest(scope, 'op-merge')!;
    // 另一个页面载入（同一份本机记录）：确认成功也不落地
    const reloaded = new CollaborationController('/test', teamDatabases().open, new TaskLedger(storage));
    controllers.push(reloaded);
    Object.assign(reloaded, { user: alice, workspace: controller.workspace, snapshot: controller.snapshot });
    vi.spyOn(reloaded.reader, 'team').mockResolvedValue(teamPageOf(controller.snapshot!));
    vi.spyOn(reloaded.reader, 'receipt').mockResolvedValue({
      status: 'accepted',
      value: { head: 'merged', taskId: 'other' }
    });
    receiptsFromReader(reloaded);
    const elsewhere = vi.spyOn(reloaded.tasks, 'landMerge');
    expect(await reloaded.confirmRequest('op-merge')).toBe('accepted');
    expect(elsewhere).not.toHaveBeenCalled();
    // 发出它的那次页面载入：确认成功时落地一次，起点是发出时的本机主干头
    ledger.writePending(scope, record);
    ledger.setMainHead(scope, 'main-1');
    vi.mocked(controller.reader.receipt).mockResolvedValue({
      status: 'accepted',
      value: { head: 'merged', taskId: 'other' }
    });
    expect(await controller.confirmRequest('op-merge')).toBe('accepted');
    expect(land).toHaveBeenCalledWith(controller.task!.context, expect.any(Function), {
      head: 'merged',
      from: 'main-1'
    });
  });
});
describe('已合并的分支：遮罩与拉取回到主干（ADMIN-US-235 步骤二）', () => {
  /** 团队页里 `task` 名下一条已合并的变更请求。 */
  const mergedPr = {
    id: 'pr',
    taskId: 'task',
    authorId: 'bob',
    title: '调价',
    description: '',
    target: 'shared' as const,
    status: 'merged' as const,
    revision: 2,
    candidateId: 'c',
    subscribers: [],
    autoMerge: null
  };
  /** 停在已命名的分支 `task` 上（芯片里的分支，不是「主干」位置）。 */
  async function onBranch() {
    const scene = await setup();
    scene.ledger.write(scene.controller.task!.context, current => ({ ...current!, name: '调价', nameSource: 'user' }));
    scene.controller.task = await scene.controller.tasks.view(scene.controller.task!.context);
    return scene;
  }
  it('当前分支被别人合并：起一次 merged 遮罩写明有没有未推送的修改；继续编辑后撤下并记下，这台设备不再为它起（AC#2）', async () => {
    const { controller, ledger, database } = await onBranch();
    database.edit('kept');
    controller.task = await controller.tasks.view(controller.task!.context);
    controller.snapshot = { ...controller.snapshot!, prs: [mergedPr] };
    controller.changed();
    expect(controller.gate).toEqual({ reason: 'merged', branchId: 'task', branch: '调价', unpushed: true });
    controller.acknowledgeMergedGate();
    expect(controller.gate).toBeNull();
    expect(ledger.read(controller.task!.context)?.mergedSeen).toBe(true);
    controller.changed();
    expect(controller.gate).toBeNull();
  });
  it('遮罩起时还没有未推送的修改、之后在这条分支上存了一项：遮罩的去向随之改写为拉取时搬走（AC#5、AC#7）', async () => {
    const { controller, database } = await onBranch();
    controller.snapshot = { ...controller.snapshot!, prs: [mergedPr] };
    controller.changed();
    expect(controller.gate).toEqual({ reason: 'merged', branchId: 'task', branch: '调价', unpushed: false });
    database.edit('saved-under-gate');
    controller.task = await controller.tasks.view(controller.task!.context);
    controller.changed();
    expect(controller.gate).toEqual({ reason: 'merged', branchId: 'task', branch: '调价', unpushed: true });
  });
  it('一键合并到主干的结果还没确认、或在「主干」位置时不起遮罩；遮罩在的期间离开这条分支，遮罩随之撤下', async () => {
    const { controller, ledger } = await onBranch();
    const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
    ledger.writePending(scope, {
      operationId: 'op',
      type: 'merge_branch',
      branchId: 'task',
      branchName: '调价',
      command: { type: 'merge_branch', taskId: 'task' },
      range: null,
      createdAt: 1,
      code: 'network',
      missing: false,
      team: { client: 'pulls', call: 'mergeBranch', path: 'pulls/merge-branch', body: { operationId: 'op' } }
    });
    controller.snapshot = { ...controller.snapshot!, prs: [mergedPr] };
    controller.changed();
    expect(controller.gate).toBeNull();
    ledger.removePending(scope, 'op');
    controller.changed();
    expect(controller.gate).toMatchObject({ reason: 'merged' });
    await controller.switchBranch(null);
    expect(controller.task).toMatchObject({ nameSource: 'unnamed' });
    expect(controller.gate).toBeNull();
  });
  it('本页发起的合并：命令进行中与之后都不为来源分支起遮罩，记为已确认（AC#10）', async () => {
    const { controller, ledger } = await onBranch();
    controller.snapshot = { ...controller.snapshot!, prs: [{ ...mergedPr, status: 'review' }] };
    vi.spyOn(controller.commands, 'send').mockImplementation(async () => {
      controller.snapshot = { ...controller.snapshot!, prs: [mergedPr] };
      controller.changed();
      return { head: 'merged', taskId: 'task' };
    });
    vi.mocked(controller.reader.team).mockImplementation(async () =>
      teamPageOf({ ...controller.snapshot!, prs: [mergedPr] })
    );
    vi.spyOn(controller.tasks, 'landMerge').mockResolvedValue(null);
    await controller.run({ type: 'merge', prId: 'pr', candidateId: 'c', expectedSource: 's', expectedTarget: 't' });
    expect(controller.gate).toBeNull();
    expect(ledger.read(controller.task!.context)?.mergedSeen).toBe(true);
  });
  it('拉取：已合并、没有未推送修改的分支落地之后回到「主干」；有未推送的修改时搬到新分支，搬过一次（或搬不动）之后不再搬（AC#2、AC#3）', async () => {
    const { controller, database } = await onBranch();
    controller.snapshot = { ...controller.snapshot!, prs: [mergedPr] };
    vi.spyOn(controller.tasks, 'pullMain').mockImplementation(async context => ({
      summary: { versions: [], added: 0, modified: 0, removed: 0, updated: new Map() },
      view: await controller.tasks.view(context)
    }));
    const switching = vi.spyOn(controller.tasks, 'trunk');
    const moving = vi.spyOn(controller, 'moveMerged').mockResolvedValue({ state: 'blocked', problems: [] });
    database.edit('kept');
    controller.task = await controller.tasks.view(controller.task!.context);
    await controller.pullMain();
    expect(moving).toHaveBeenCalledWith('task');
    expect(switching).not.toHaveBeenCalled();
    moving.mockRestore();
    await controller.discardDraft();
    await controller.pullMain();
    expect(switching).toHaveBeenCalledOnce();
    expect(controller.task).toMatchObject({ nameSource: 'unnamed' });
  });
  it('搬到新分支：先要拉取到最新；带得走就带到「原分支名（合并后的修改）」并记下去向，带不走时记下不一致的那几项；不是当前分支时结束后回到原位置（AC#3、AC#4）', async () => {
    const { controller, ledger } = await onBranch();
    controller.snapshot = { ...controller.snapshot!, prs: [mergedPr] };
    const context = controller.task!.context;
    // 只看本机主干是否最新（↓N 的主干部分）：当前分支在云端领先的、已被接替时接替分支的版本（ADMIN-US-256）拉取也带不过来，不拦
    const pull = vi.spyOn(controller, 'pendingPull').mockResolvedValue(3);
    const behind = vi.spyOn(controller, 'pendingMain').mockResolvedValue(1);
    await expect(controller.moveMerged('task')).rejects.toMatchObject({ code: 'behind' });
    expect(pull).not.toHaveBeenCalled();
    behind.mockResolvedValue(0);
    // 上次没传完的上传先确认结果
    const confirming = vi.spyOn(controller, 'confirmRequest').mockResolvedValue('accepted');
    ledger.writePending(
      { userId: 'alice', teamId: 'team', appId: 'assets' },
      {
        operationId: 'op-upload',
        type: 'upload',
        branchId: 'task',
        branchName: '调价',
        command: null,
        range: { expectedHead: 'a', head: 'b' },
        createdAt: 1,
        code: 'network',
        missing: false
      }
    );
    const problem = {
      kind: 'field' as const,
      entity: 'AssetCategory',
      recordId: 'r1',
      name: '办公用品',
      label: '分类名'
    };
    const carry = vi
      .spyOn(controller, 'createBranch')
      .mockRejectedValueOnce(new CollaborationError('carry', '带不走', { problems: [problem] }));
    expect(await controller.moveMerged('task')).toEqual({ state: 'blocked', problems: [problem] });
    expect(confirming).toHaveBeenCalledWith('op-upload');
    ledger.removePending({ userId: 'alice', teamId: 'team', appId: 'assets' }, 'op-upload');
    expect(ledger.read(context)?.mergedMove).toEqual({ state: 'blocked', problems: [problem] });
    expect(controller.task?.context.taskId).toBe('task');
    // 不是当前分支：先停过去，带走之后回到「主干」
    await controller.switchBranch(null);
    ledger.write(context, current => ({ ...current!, mergedMove: undefined, unpushed: 2 }));
    carry.mockImplementationOnce(async name => {
      expect(name).toBe('调价（合并后的修改）');
      controller.task = { ...controller.task!, context: { ...context, taskId: 'moved' }, name };
    });
    expect(await controller.moveMerged('task')).toEqual({
      state: 'moved',
      taskId: 'moved',
      name: '调价（合并后的修改）',
      count: 2
    });
    expect(ledger.read(context)?.mergedMove).toMatchObject({ state: 'moved', taskId: 'moved' });
    expect(controller.task).toMatchObject({ nameSource: 'unnamed' });
  });
  it('关闭已搬走的条目记下已关闭；放弃修改把原分支标为已放弃、不再计入未推送，停在它上面时回到「主干」（AC#3、AC#4）', async () => {
    const { controller, ledger } = await onBranch();
    controller.snapshot = { ...controller.snapshot!, prs: [mergedPr] };
    const context = controller.task!.context;
    expect(() => controller.dismissMerged('task')).toThrow(CollaborationError);
    ledger.write(context, current => ({
      ...current!,
      mergedMove: { state: 'moved', taskId: 'moved', name: 'x', count: 1 }
    }));
    controller.dismissMerged('task');
    expect(ledger.read(context)?.mergedMove).toMatchObject({ dismissed: true });
    ledger.write(context, current => ({ ...current!, mergedMove: undefined, unpushed: 2, unpushedSince: 1 }));
    // 副本已由更新的应用打开过：放弃之后回不到主干，整个拒绝，条目与「搬到新分支」的出路都留着（ADMIN-US-292 AC#8）
    controller.appSchemaVersion = controller.snapshot!.schemaVersion;
    const superseded = vi.spyOn(ledger, 'copySchemaVersion').mockReturnValue(controller.appSchemaVersion + 1);
    await expect(controller.discardMerged('task')).rejects.toMatchObject({ code: 'schema-mismatch' });
    expect(ledger.read(context)).toMatchObject({ unpushed: 2, unpushedSince: 1 });
    expect(ledger.read(context)?.mergedMove).toBeUndefined();
    superseded.mockRestore();
    controller.appSchemaVersion = null;
    await controller.discardMerged('task');
    expect(ledger.read(context)).toMatchObject({ mergedMove: { state: 'discarded' }, unpushed: 0 });
    expect(ledger.read(context)?.unpushedSince).toBeUndefined();
    expect(controller.task).toMatchObject({ nameSource: 'unnamed' });
    expect(controller.mergedBranches().map(branch => branch.entry.context.taskId)).toEqual(['task']);
  });
  it('停在已合并的分支上点「放弃修改」：库里的修改按设计留着，本机记录不再计入；另一个标签页占着时整个拒绝、什么都不标（ADMIN-US-235 AC#4、ADMIN-US-234）', async () => {
    const { controller, database, ledger, storage } = await onBranch();
    const workbench = workbenchOn(controller);
    controller.snapshot = { ...controller.snapshot!, prs: [mergedPr] };
    const context = controller.task!.context;
    database.edit('dropped');
    await settled();
    expect(ledger.read(context)).toMatchObject({ unpushed: 1 });
    const busy = new CollaborationError('running', '另一个标签页正在切换分支');
    vi.spyOn(controller.tasks, 'trunk').mockRejectedValueOnce(busy);
    await expect(controller.discardMerged('task')).rejects.toBe(busy);
    expect(ledger.read(context)).toMatchObject({ unpushed: 1 });
    expect(ledger.read(context)?.mergedMove).toBeUndefined();
    await controller.discardMerged('task');
    await settled();
    expect(controller.task).toMatchObject({ nameSource: 'unnamed' });
    expect(ledger.read(context)).toMatchObject({ mergedMove: { state: 'discarded' }, unpushed: 0 });
    expect(ledger.read(context)?.unpushedSince).toBeUndefined();
    expect(unpushedBranches(storage, 'alice')).toEqual([]);
    workbench.dispose();
  });
  /**
   * 已合并分支上搬不动的修改（ADMIN-US-256 AC#7）：`task`（调价）已推送的那个版本里有「办公」「仓储」（本机记下的云端已确认头），之后此设备
   * 把两者的说明各改了一次（2 项未推送）；本机主干上合并进来的是主干的说明（与我的办公说明同字段不一致）。整批搬不动已记在本机记录里。
   */
  async function blockedOnBranch() {
    const scene = await onBranch();
    const { controller, ledger, database } = scene;
    const context = controller.task!.context;
    const order = ['AssetCategory', 'Asset', 'AssetEvent'];
    const credentialsOf = async () => {
      const status = await database.tree.status();
      return {
        expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
        expectedHeadRevision: status.headRevision,
        expectedWorkingTreeRevision: status.workingTreeRevision,
        authorId: 'alice',
        operationId: 'merged-main'
      };
    };
    const seeded = (office: string, store: string) => [
      {
        operation: 'insert' as const,
        entity: 'AssetCategory',
        id: 'office',
        fields: { name: '办公', description: office }
      },
      {
        operation: 'insert' as const,
        entity: 'AssetCategory',
        id: 'store',
        fields: { name: '仓储', description: store }
      }
    ];
    await database.writeChanges(seeded('旧说明', '旧仓储'), order);
    const pushed = await controller.tasks.commit(context, '调价');
    ledger.write(context, current => ({ ...current!, remoteHead: pushed! }));
    // 本机主干镜像：合并进来的办公是主干的说明
    const branchId = await database.currentBranch();
    await database.switchBranch(sharedBranchId);
    await database.writeChanges(seeded('主干的说明', '旧仓储'), order);
    await database.tree.commit('合并', await credentialsOf());
    const mainHead = database.branch().head;
    await database.switchBranch(branchId);
    await database.writeChanges(
      [
        { operation: 'update', entity: 'AssetCategory', id: 'office', fields: { description: '我的说明' } },
        { operation: 'update', entity: 'AssetCategory', id: 'store', fields: { description: '我的仓储' } }
      ],
      order
    );
    controller.snapshot = { ...controller.snapshot!, prs: [mergedPr] };
    const problem = {
      kind: 'field' as const,
      entity: 'AssetCategory',
      recordId: 'office',
      name: '办公',
      label: '说明'
    };
    ledger.write(context, current => ({ ...current!, mergedMove: { state: 'blocked', problems: [problem] } }));
    controller.task = await controller.tasks.view(context);
    await controller.loadSchema();
    return { ...scene, context, mainHead, pushed: pushed! };
  }
  it('逐项选择后搬：取消零变化；确认后修改在以本机主干头为起点的仅在此设备新分支上，条目消失，不发云端命令（ADMIN-US-256 AC#7）', async () => {
    const { controller, ledger, database, space, context, mainHead, pushed } = await blockedOnBranch();
    const send = vi.spyOn(controller.commands, 'send');
    const cloud = structuredClone(space.state);
    const behind = vi.spyOn(controller, 'pendingMain').mockResolvedValue(1);
    // 前置同搬到新分支：本机主干先要拉取到最新、要联网
    await expect(controller.prepareMergedMove('task')).rejects.toMatchObject({ code: 'behind' });
    behind.mockResolvedValue(null);
    await expect(controller.prepareMergedMove('task')).rejects.toMatchObject({ code: 'offline' });
    behind.mockResolvedValue(0);
    const state = async () => ({
      entries: ledger.list('alice'),
      branches: (await database.branchIds()).sort(),
      current: await database.currentBranch(),
      task: controller.task,
      writes: database.changes.length,
      records: await database.readRecords('AssetCategory', ['office', 'store'], ['name', 'description'])
    });
    const before = await state();
    const plan = await controller.prepareMergedMove('task');
    expect(plan).toMatchObject({ taskId: 'task', name: '调价', count: 2, signature: { mainHead, branchHead: pushed } });
    expect(plan.conflicts.map(conflict => conflict.key)).toEqual(['office/description']);
    expect(plan.records.base['office']?.fields['description']).toBe('旧说明');
    expect(plan.records.target['office']?.fields['description']).toBe('主干的说明');
    // 取消（在冲突处理里关掉面板，不交第二段）：零变化
    expect(await state()).toEqual(before);
    const move = await controller.applyMergedMove(plan, [{ key: 'office/description', choice: 'source' }]);
    expect(move).toEqual({
      state: 'moved',
      taskId: controller.task!.context.taskId,
      name: '调价（合并后的修改）',
      count: 2,
      dismissed: true
    });
    // 停在新分支上：以本机主干头为起点、仅在此设备，2 项修改未推送；列表是主干加我的这 2 项
    expect(controller.task).toMatchObject({
      name: '调价（合并后的修改）',
      nameSource: 'user',
      registered: false,
      base: mainHead,
      remoteHead: mainHead,
      saved: 2
    });
    expect(await database.readRecords('AssetCategory', ['office', 'store'], ['description'])).toEqual({
      office: { entity: 'AssetCategory', fields: { description: '我的说明' } },
      store: { entity: 'AssetCategory', fields: { description: '我的仓储' } }
    });
    // 条目消失：已合并分支记为已搬走且已关闭，不再计未推送
    expect(ledger.read(context)).toMatchObject({ unpushed: 0, mergedMove: move });
    expect(mergedItems(controller.mergedBranches(), { id: controller.task!.context.taskId, pushable: 2 })).toEqual([]);
    // 不发云端命令：已合并的分支与它的变更请求都不变，云端没有新分支
    expect(send).not.toHaveBeenCalled();
    expect(space.state).toEqual(cloud);
    // 再来一次：已搬走，不再搬
    await expect(controller.prepareMergedMove('task')).rejects.toMatchObject({ code: 'stale' });
  });
});
describe('待确认记录按分支（ADMIN-US-232）', () => {
  it('离线时不发出云端命令、不留待确认记录（AC#7）', async () => {
    const { controller } = await setup();
    const send = vi.spyOn(controller.commands, 'send');
    controller.online = false;
    await expect(controller.run({ type: 'policy', stages: [], expectedVersion: 1 })).rejects.toMatchObject({
      code: 'offline'
    });
    await expect(controller.uploadVersions()).rejects.toMatchObject({ code: 'offline' });
    await expect(controller.confirmRequest('missing-op')).rejects.toMatchObject({ code: 'missing' });
    expect(send).not.toHaveBeenCalled();
    expect(controller.pendingRequests()).toEqual([]);
  });
  it('推送结果不确定：记成这条分支的一条待确认请求（幂等键与版本范围，不存版本内容），只作提示、不拦命令（D-29）；明确的拒绝不留记录（AC#4）', async () => {
    const { controller, database, ledger } = await setup();
    database.edit('a');
    const send = vi
      .spyOn(controller.commands, 'send')
      .mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试'));
    await expect(push(controller)).rejects.toMatchObject({ code: 'unavailable' });
    const upload = pendingUpload(ledger);
    expect(controller.pendingRequests()).toEqual([
      expect.objectContaining({
        operationId: upload.operationId,
        type: 'upload',
        branchId: 'task',
        command: null,
        range: { expectedHead: upload.expectedHead, head: upload.head },
        code: 'unavailable'
      })
    ]);
    expect(uncertainItem(controller.pendingRequests()[0]).blocks).toBe(false);
    // 「重试」：按原幂等键再发同一批版本，成功后记录清掉
    send.mockResolvedValueOnce({ taskId: 'task', head: upload.head });
    await controller.retryRequest(upload.operationId);
    expect(send.mock.calls.map(([, command]) => command.operationId)).toEqual([upload.operationId, upload.operationId]);
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.task).toMatchObject({ remoteHead: upload.head, unpushed: 0 });
    // 明确的拒绝（会话失效）不留记录
    database.edit('b');
    send.mockRejectedValueOnce(new CollaborationError('unauthenticated', '请重新登录'));
    await expect(push(controller)).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(controller.pendingRequests()).toEqual([]);
  });
  it('「重试」结果不确定的上传：重发在途时这条待确认记录仍在、不按「服务端没有收到」先清掉，收到回复之后才清（AC#12）', async () => {
    const { controller, database, ledger } = await setup();
    database.edit('a');
    const send = vi
      .spyOn(controller.commands, 'send')
      .mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试'));
    await expect(push(controller)).rejects.toMatchObject({ code: 'unavailable' });
    const upload = pendingUpload(ledger);
    const reply = Promise.withResolvers<Record<string, unknown>>();
    send.mockReturnValueOnce(reply.promise);
    const retry = controller.retryRequest(upload.operationId);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    // 重试的正是这条记录：发出之前的核对（D-29）不核对它自己，记录留到回复到达
    expect(controller.pendingRequests().map(request => request.operationId)).toEqual([upload.operationId]);
    expect(controller.message).not.toBe('服务端没有收到上次的推送：修改仍在这条分支上，这次照常发出');
    reply.resolve({ taskId: 'task', head: upload.head });
    await retry;
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.task).toMatchObject({ remoteHead: upload.head, unpushed: 0 });
  });
  it('「确认结果」查到推送已被接受：按已推送记账，云端这个版本只有一份（AC#5）', async () => {
    const { controller, database, ledger } = await setup();
    database.edit('a');
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(push(controller)).rejects.toThrow('network');
    const upload = pendingUpload(ledger);
    vi.mocked(controller.reader.receipt).mockResolvedValue({
      status: 'accepted',
      value: { taskId: 'task', head: upload.head }
    });
    expect(await controller.confirmRequest(upload.operationId)).toBe('accepted');
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.pendingRequests()).toEqual([]);
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: upload.head, uploads: [] });
  });
  it('D-29：推送不因结果不确定的上一次推送停用，发出之前先按原幂等键核对——服务端没有收到时条目消失并写明这一点，送出的仍是原来那个版本；不带分支的评论不被核对（ADMIN-US-232 AC#4、AC#15 第二种）', async () => {
    const { controller, database, ledger } = await setup();
    database.edit('a');
    const send = vi
      .spyOn(controller.commands, 'send')
      .mockRejectedValueOnce(new TypeError('network'))
      .mockRejectedValueOnce(new TypeError('network'));
    await expect(push(controller)).rejects.toThrow('network');
    const upload = pendingUpload(ledger);
    await expect(controller.run({ type: 'thread', prId: 'pr-1', body: '看一下' }, 'op-comment')).rejects.toThrow(
      'network'
    );
    expect(controller.pendingRequests().map(request => request.operationId)).toEqual([
      upload.operationId,
      'op-comment'
    ]);
    send.mockResolvedValueOnce({ taskId: 'task', head: upload.head });
    await controller.uploadVersions();
    const uploads = send.mock.calls.filter(([, command]) => command.type === 'upload');
    expect(uploads.map(([, command]) => command.operationId)).toEqual([upload.operationId, upload.operationId]);
    expect(
      uploads.map(([, command]) => (command as { commits: { commitId: string }[] }).commits.at(-1)?.commitId)
    ).toEqual([upload.head, upload.head]);
    expect(controller.message).toBe('服务端没有收到上次的推送：修改仍在这条分支上，这次照常发出');
    expect(controller.pendingRequests().map(request => request.operationId)).toEqual(['op-comment']);
    expect(controller.task).toMatchObject({ remoteHead: upload.head, unpushed: 0 });
  });
  it('D-29：发出之前核对到上一次推送其实已被接受（只是回执丢失）：按成功处理，不再上传，云端这个版本只有一份（ADMIN-US-232 AC#15 第一种）', async () => {
    const { controller, database, ledger } = await setup();
    database.edit('a');
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(push(controller)).rejects.toThrow('network');
    const upload = pendingUpload(ledger);
    vi.mocked(controller.reader.receipt).mockResolvedValue({
      status: 'accepted',
      value: { taskId: 'task', head: upload.head }
    });
    await controller.uploadVersions();
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.pendingRequests()).toEqual([]);
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: upload.head, uploads: [] });
  });
  it('D-29：发出之前的核对因网络失败做不成：这次推送按网络失败处理，本机什么都不改，条目与版本都在（ADMIN-US-232 AC#15 第三种）', async () => {
    const { controller, database, ledger } = await setup();
    database.edit('a');
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(push(controller)).rejects.toThrow('network');
    const upload = pendingUpload(ledger);
    // 浏览器里 fetch 抛 TypeError；经 supabase-js 读回执时断网是读取失败（unavailable）：两种都按「这次没有发出」报出，不说结果未确认
    vi.mocked(controller.reader.receipt)
      .mockRejectedValueOnce(new TypeError('network'))
      .mockRejectedValueOnce(new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试'));
    for (let attempt = 0; attempt < 2; attempt++)
      await expect(controller.uploadVersions()).rejects.toMatchObject({
        code: 'unreachable',
        message: '核对上次请求的结果时连不上服务端：这次没有发出，本机什么都没改'
      });
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.pendingRequests()).toEqual([expect.objectContaining({ operationId: upload.operationId })]);
    expect(ledger.read(aliceTask)?.uploads).toEqual([expect.objectContaining({ operationId: upload.operationId })]);
  });
  it('D-29：同分支上结果不确定的一键合并不停用推送与再次合并；下一条云端命令发出之前先核对它，服务端没有收到时写明并照常发出新命令', async () => {
    const { controller } = await setup();
    const command = { type: 'merge_branch', taskId: 'task', title: '调价', description: '', expectedSource: 'h2' };
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.run(command, 'op-merge')).rejects.toThrow('network');
    send.mockResolvedValueOnce({ prId: 'cr-9', head: 'main-2' });
    await controller.run(command, 'op-merge-2');
    expect(send.mock.calls.map(([, sent]) => sent.operationId)).toEqual(['op-merge', 'op-merge-2']);
    expect(controller.message).toBe('服务端没有收到上次的合并到主干：修改仍在这条分支上，这次照常发出');
    expect(controller.pendingRequests()).toEqual([]);
  });
  it('「确认结果」查到不在当前分支上的推送已被接受：本机记录里它的未推送项数只剩推送之后才保存的记录，没有就归零，退出确认不再多算（ADMIN-US-272 AC#4、ADMIN-US-234）', async () => {
    const { controller, database, ledger } = await setup();
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValue(new TypeError('network'));
    // 「Task」的推送回执丢失：内核重算记下 ↑N 1、工作树里没有推送之后保存的记录，修改留在原分支、新建「调价」
    database.edit('a');
    await expect(push(controller)).rejects.toThrow('network');
    controller.recordUnpushed(1, 0);
    await controller.createBranch('调价', 'stay');
    // 「调价」的推送回执也丢失，之后又保存了一条：↑N 2，其中 1 条只在工作树里
    database.edit('b');
    await expect(push(controller)).rejects.toThrow('network');
    database.edit('c');
    controller.recordUnpushed(2, 1);
    const restock = controller.task!.context;
    await controller.switchBranch(null);
    expect([ledger.read(aliceTask)?.unpushed, ledger.read(restock)?.unpushed]).toEqual([1, 2]);
    // 两次推送其实都已被服务端接受
    vi.mocked(controller.reader.receipt).mockImplementation(async (_workspace, operationId) => {
      const request = controller.pendingRequests().find(item => item.operationId === operationId);
      return { status: 'accepted', value: { taskId: request?.branchId, head: request?.range?.head } };
    });
    for (const request of controller.pendingRequests())
      expect(await controller.confirmRequest(request.operationId)).toBe('accepted');
    expect(send).toHaveBeenCalledTimes(2);
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0, uploads: [] });
    expect(ledger.read(aliceTask)?.unpushedSince).toBeUndefined();
    expect(ledger.read(restock)).toMatchObject({ unpushed: 1, uploads: [], registered: true });
    expect(ledger.read(restock)?.unpushedSince).toEqual(expect.any(Number));
  });
  it('内核重算出 0（推送回执、放弃修改之后）：本机记录里的 ↑N 与最早保存时间照记归零（ADMIN-US-234）', async () => {
    const { controller, ledger } = await setup();
    controller.recordUnpushed(2, 0);
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 2, uploads: [] });
    expect(ledger.read(aliceTask)?.unpushedSince).toEqual(expect.any(Number));
    // 修改都推送或放弃了：内核重算出 0，没有待确认上传也照记（长期未推送提醒与分支菜单随之不再读到 ↑N）
    controller.recordUnpushed(0, 0);
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0, uploads: [] });
    expect(ledger.read(aliceTask)?.unpushedSince).toBeUndefined();
  });
  it('放弃之后再重试一个其实已被接受的推送：服务端以 diverged 拒绝而云端头就是这个版本，按已推送记账、不登记分叉（AC#13）', async () => {
    const { controller, database, ledger } = await setup();
    database.edit('a');
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(push(controller)).rejects.toThrow('network');
    const upload = pendingUpload(ledger);
    await controller.abandonRequest(upload.operationId);
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.task).toMatchObject({ unpushed: 1 });
    send.mockRejectedValueOnce(
      new CollaborationError('diverged', '此分支已分叉，请另存为新分支', { remoteHead: upload.head })
    );
    await controller.uploadVersions();
    expect(controller.task).toMatchObject({ remoteHead: upload.head, unpushed: 0, uploads: [] });
  });
  it('一键合并到主干的响应丢失（ADMIN-US-262 步骤四，AC#12）：按调用方给的幂等键记成这条分支的待确认请求（请求体原样，不带版本），不拦命令（D-29）；「重试」按原幂等键再发同一个请求', async () => {
    const { controller } = await setup();
    const command = { type: 'merge_branch', taskId: 'task', title: '调价', description: '', expectedSource: 'h2' };
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.run(command, 'op-merge')).rejects.toThrow('network');
    expect(controller.pendingRequests()).toEqual([
      expect.objectContaining({
        operationId: 'op-merge',
        type: 'merge_branch',
        branchId: 'task',
        command,
        range: null,
        code: 'network'
      })
    ]);
    send.mockResolvedValueOnce({ prId: 'cr-9', head: 'main-2' });
    await controller.retryRequest('op-merge');
    expect(send.mock.calls.map(([, sent]) => sent)).toEqual([
      { ...command, operationId: 'op-merge' },
      { ...command, operationId: 'op-merge' }
    ]);
    expect(controller.pendingRequests()).toEqual([]);
  });
  it('一键合并到主干的结果还没确认时（ADMIN-US-262 AC#12），芯片下拉里这条分支不显示已合并：云端已合并的那条变更请求经实时先到也不算；放弃确认之后按云端显示', async () => {
    const { controller } = await setup();
    const command = { type: 'merge_branch', taskId: 'task', title: '调价', description: '', expectedSource: 'h2' };
    vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.run(command, 'op-merge')).rejects.toThrow('network');
    const merged: PullRequest = {
      id: 'cr-9',
      taskId: 'task',
      authorId: 'alice',
      title: '调价',
      description: '',
      target: 'shared',
      status: 'merged',
      revision: 1,
      candidateId: null,
      subscribers: ['alice'],
      autoMerge: null
    };
    controller.snapshot = { ...controller.snapshot!, prs: [...controller.snapshot!.prs, merged] };
    expect(controller.branchMenu().find(item => item.id === 'task')).toMatchObject({ state: 'pushed' });
    await controller.abandonRequest('op-merge');
    expect(controller.branchMenu().find(item => item.id === 'task')).toMatchObject({ state: 'merged' });
  });
  it('联网恢复后按原幂等键自动查一次每条待确认请求的回执，不自动重发：查不到的保留并写明服务端没有收到（AC#7）', async () => {
    const { controller } = await setup();
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.run({ type: 'policy', stages: [], expectedVersion: 1 }, 'operation')).rejects.toThrow(
      'network'
    );
    await controller.confirmPendingRequests();
    expect(controller.reader.receipt).toHaveBeenLastCalledWith(controller.workspace, 'operation');
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.pendingRequests()).toEqual([expect.objectContaining({ missing: true })]);
  });
  it('成员与邀请动作不进待确认记录（ADMIN-US-290 阶段 M）：结果不确定时没有记录、不经命令入口', async () => {
    const { controller } = await setup();
    const command = vi.spyOn(controller.commands, 'send');
    vi.spyOn(controller.members, 'invite').mockRejectedValue(
      new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试')
    );
    await expect(
      controller.inviteMember({
        id: 'invite',
        email: 'b@example.test',
        permissions: ['read'],
        expiresAt: 1,
        expectedVersion: 0
      })
    ).rejects.toMatchObject({ code: 'unavailable' });
    expect(controller.pendingRequests()).toEqual([]);
    expect(command).not.toHaveBeenCalled();
  });
  it('放弃本机修改并跟上：不发任何变更命令；本机分支在云端头另起、导入云端新版本，修改与未推送的版本都不在了（AC#3）', async () => {
    const { controller, database, space, ledger } = await setup();
    const remote = await uploadFromAnotherDevice(space);
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    database.edit('mine');
    await saveVersion(controller);
    database.edit('mine-2');
    const send = vi.spyOn(controller.commands, 'send');
    const before = ledger.read(aliceTask)!.branchId;
    await controller.discardAndFollow();
    expect(send).not.toHaveBeenCalled();
    expect(controller.task).toMatchObject({
      localHead: remote,
      remoteHead: remote,
      unpushed: 0,
      saved: 0,
      uploads: []
    });
    expect(ledger.read(aliceTask)!.branchId).not.toBe(before);
    expect(ledger.list('alice').map(entry => entry.branchId)).not.toContain(before);
  });
});

describe('queued uploads older than the receipt retention period', () => {
  const day = 86_400_000;
  const uploadMessage = '待上传版本已超过回执保留期，请核对云端版本后确认推送';
  /** 任务里留下一个上传结果未知的提交。 */
  async function queued(controller: CollaborationController, database: MemoryTeamDatabase) {
    database.edit('queued');
    const send = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(push(controller)).rejects.toThrow('network');
    return send;
  }
  /** 把待确认上传的形成时间改成 `ms` 毫秒之前；`undefined` 模拟没有有效形成时间的记录。 */
  async function ageUpload(controller: CollaborationController, ledger: TaskLedger, ms: number | undefined) {
    const entry = ledger.write(aliceTask, current => {
      const [first] = current!.uploads;
      const aged = { ...first, createdAt: ms === undefined ? Number.NaN : Date.now() - ms };
      return { ...current!, uploads: [aged] };
    });
    await controller.refreshTask();
    return entry.uploads[0];
  }
  it('acknowledges an expired upload locally when the remote task head already is its last commit', async () => {
    const { controller, ledger, database } = await setup();
    const send = await queued(controller, database);
    const item = await ageUpload(controller, ledger, 31 * day);
    publish(controller, summary => {
      summary.tasks[0].head = item.head;
    });
    await push(controller);
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.task).toMatchObject({ uploads: [], remoteHead: item.head, unpushed: 0 });
    expect(controller.uploadExpired()).toBe(false);
  });
  it('does not resend an expired upload whose outcome is unknown and hands it to the user', async () => {
    const { controller, ledger, database } = await setup();
    const send = await queued(controller, database);
    await ageUpload(controller, ledger, 31 * day);
    expect(controller.uploadExpired()).toBe(true);
    await expect(push(controller)).rejects.toMatchObject({ code: 'expired', message: uploadMessage });
    expect(send).toHaveBeenCalledTimes(1);
    expect(controller.task?.uploads).toHaveLength(1);
  });
  it('treats a queued upload without a valid creation time as expired', async () => {
    const { controller, ledger, database } = await setup();
    const send = await queued(controller, database);
    await ageUpload(controller, ledger, undefined);
    expect(controller.uploadExpired()).toBe(true);
    await expect(push(controller)).rejects.toMatchObject({ code: 'expired' });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('sends an expired upload on confirmation with the same operation and commits, never its creation time', async () => {
    const { controller, ledger, database } = await setup();
    const send = await queued(controller, database);
    const first = send.mock.calls[0][1];
    const item = await ageUpload(controller, ledger, 31 * day);
    send.mockResolvedValueOnce({ head: item.head });
    await push(controller, true);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1]).toEqual(first);
    expect(send.mock.calls[1][1]).not.toHaveProperty('createdAt');
    expect(send.mock.calls[1][1]).not.toHaveProperty('head');
    expect(controller.task?.uploads).toEqual([]);
  });
  it('keeps uploading fresh queued commits automatically', async () => {
    const { controller, ledger, database } = await setup();
    const send = await queued(controller, database);
    expect(controller.uploadExpired()).toBe(false);
    send.mockResolvedValueOnce({ head: pendingUpload(ledger).head });
    await push(controller);
    expect(send).toHaveBeenCalledTimes(2);
    expect(controller.task?.uploads).toEqual([]);
  });
});
type Listener = (message: Record<string, unknown>) => void;
/**
 * 已登录并加入了团队频道的控制器：从假频道上取出 Broadcast、Presence 与状态回调，用例直接驱动它们，
 * 就像 Realtime 推来了失效通知、撤权事件、在线状态与连接状态变化。
 */
async function joined(opts: { readonly noDocument?: boolean } = {}) {
  const value = await initialized('alice', opts);
  const { controller, channel } = value;
  await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
  const handler = (type: string, event: string) =>
    channel.on.mock.calls.find(
      call => call[0] === type && (call[1] as { event: string }).event === event
    )![2] as Listener;
  const status = channel.subscribe.mock.calls.at(-1)![0] as (value: string) => void;
  const team = vi.mocked(controller.reader.team);
  team.mockClear();
  const revision = controller.snapshot!.revision;
  return {
    ...value,
    revision,
    team,
    status,
    // 服务端在团队频道上发的 Admin 失效通知（ADMIN-US-290 阶段 E1，编码见 team-signal.ts）
    signal: (payload: Record<string, unknown>) =>
      handler(
        'broadcast',
        'changed'
      )({
        event: 'changed',
        payload: teamSignalPayload(
          { kinds: [], prIds: [], noticeUserIds: [], ...payload } as unknown as WorkspaceSignal,
          'assets'
        )
      }),
    revoke: (userIds: string[]) =>
      handler('broadcast', 'revoked')({ event: 'revoked', payload: { revision: revision + 1, userIds } }),
    // 在线状态按平台的形状上报（记录用平台自带的 recordId，变更请求与所在分支是 Admin 登记的在线字段）
    presence: (state: Record<string, Record<string, unknown>[]>) => {
      const platform = Object.fromEntries(
        Object.entries(state).map(([key, metas]) => [
          key,
          metas.map(({ prId, branchId, ...rest }) =>
            prId === undefined && branchId === undefined ?
              rest
            : { ...rest, fields: { appId: 'assets', prId, branchId } }
          )
        ])
      );
      channel.presenceState.mockReturnValue(platform as never);
      handler('presence', 'sync')({});
    }
  };
}
const detailFor = (prId: string, candidates: string[] = []): PullRequestDetail => ({
  prId,
  candidates: Object.fromEntries(
    candidates.map(id => [
      id,
      {
        id,
        prId,
        base: root,
        source: 's',
        target: root,
        schemaVersion: 1,
        policyVersion: 1,
        resolutions: [],
        conflicts: [],
        checks: [],
        actorId: 'alice',
        at: 1,
        overrides: []
      }
    ])
  ),
  reviews: [],
  threads: [],
  comparisons: [],
  governance: {
    prId,
    blockers: [],
    threads: [],
    requests: [],
    stages: [],
    branch: { ownerId: 'alice', pastOwners: ['alice'], versionAuthors: ['alice'] }
  }
});
const openPr = (id: string, candidateId: string | null = null) => ({
  id,
  taskId: 'task',
  authorId: 'alice',
  title: id,
  description: '',
  target: 'shared' as const,
  status: 'review' as const,
  revision: 1,
  candidateId,
  subscribers: [],
  autoMerge: null
});

describe('Realtime 失效通知按修订号推进，只重读变化的部分（ADMIN-US-219 AC#2、AC#7）', () => {
  it('连续的通知只点到讨论时只读工作区行与这个 PR 的详情，不重读团队页', async () => {
    const { controller, signal, revision, team } = await joined();
    const version = vi
      .spyOn(controller.reader, 'version')
      .mockResolvedValue({ revision: revision + 1, auditCount: 9, head: root });
    signal({ revision: revision + 1, kinds: ['details', 'audit'], prIds: ['pr'] });
    await vi.waitFor(() => expect(controller.snapshot!.revision).toBe(revision + 1));
    expect(controller.snapshot!.auditCount).toBe(9);
    expect(version).toHaveBeenCalledTimes(1);
    expect(team).not.toHaveBeenCalled();
  });
  it('成员、策略、任务、PR 或共享头有变化时重读团队页；修订号取通知里的而不是读到的', async () => {
    const { controller, signal, revision, team } = await joined();
    const ahead = teamPageOf({ ...controller.snapshot!, revision: revision + 5, name: 'Renamed' });
    team.mockResolvedValue(ahead);
    signal({ revision: revision + 1, kinds: ['members', 'audit'] });
    await vi.waitFor(() => expect(controller.snapshot!.name).toBe('Renamed'));
    expect(controller.snapshot!.revision).toBe(revision + 1);
    expect(team).toHaveBeenCalledTimes(1);
  });
  it('团队页暂不可用时有限重试读取', async () => {
    const { controller, team } = await joined();
    team
      .mockRejectedValueOnce(new CollaborationError('unavailable', '读取团队数据失败'))
      .mockResolvedValueOnce(teamPageOf(controller.snapshot!));

    await controller.refresh(true);

    expect(team).toHaveBeenCalledTimes(2);
  });
  it('命令刷新与实时通知同时到达时共享同一份团队页读取', async () => {
    const { controller, signal, revision, team } = await joined();
    let resolveTeam!: (value: ReturnType<typeof teamPageOf>) => void;
    const pending = new Promise<ReturnType<typeof teamPageOf>>(resolve => {
      resolveTeam = resolve;
    });
    team.mockReturnValue(pending);
    const refresh = controller.refresh();
    signal({ revision: revision + 1, kinds: ['prs'] });
    expect(team).toHaveBeenCalledTimes(1);
    resolveTeam(teamPageOf({ ...controller.snapshot!, revision: revision + 1 }));
    await refresh;
    await vi.waitFor(() => expect(controller.snapshot!.revision).toBe(revision + 1));
    expect(team).toHaveBeenCalledTimes(1);
  });
  it('命令刷新不复用命令发出前已经在途的团队页读取', async () => {
    const { controller, team, revision } = await joined();
    let resolveOld!: (value: ReturnType<typeof teamPageOf>) => void;
    let resolveFresh!: (value: ReturnType<typeof teamPageOf>) => void;
    const oldRequest = new Promise<ReturnType<typeof teamPageOf>>(resolve => {
      resolveOld = resolve;
    });
    const freshRequest = new Promise<ReturnType<typeof teamPageOf>>(resolve => {
      resolveFresh = resolve;
    });
    team.mockReturnValueOnce(oldRequest).mockReturnValueOnce(freshRequest);
    const oldRefresh = controller.refresh();
    await vi.waitFor(() => expect(team).toHaveBeenCalledTimes(1));
    vi.spyOn(controller.commands, 'send').mockResolvedValue({});
    const command = controller.run({ type: 'task', id: 'created', name: 'Created', expectedHead: root }, 'created-op');
    await vi.waitFor(() => expect(team).toHaveBeenCalledTimes(2));
    resolveOld(teamPageOf(controller.snapshot!));
    resolveFresh(teamPageOf({ ...controller.snapshot!, revision: revision + 1 }));
    await Promise.all([oldRefresh, command]);
  });
  it('并发强制刷新共享同一份团队页读取', async () => {
    const { controller, team } = await joined();
    let resolveTeam!: (value: ReturnType<typeof teamPageOf>) => void;
    const pending = new Promise<ReturnType<typeof teamPageOf>>(resolve => {
      resolveTeam = resolve;
    });
    team.mockReturnValue(pending);
    const first = controller.refresh(true);
    await vi.waitFor(() => expect(team).toHaveBeenCalledTimes(1));
    const second = controller.refresh(true);
    expect(team).toHaveBeenCalledTimes(1);
    resolveTeam(teamPageOf(controller.snapshot!));
    await Promise.all([first, second]);
  });
  it('只有被点名的成员重读通知窗口', async () => {
    const { controller, signal, revision, team } = await joined();
    vi.spyOn(controller.reader, 'version').mockResolvedValue({ revision: revision + 2, auditCount: 3, head: root });
    const notices = vi.spyOn(controller.reader, 'notices').mockResolvedValue({
      notices: [
        {
          id: 'n1',
          userId: 'alice',
          kind: 'change-request',
          prId: 'pr',
          threadId: null,
          candidateId: null,
          read: false,
          at: 1,
          details: {}
        }
      ],
      earlier: false,
      unread: 1
    });
    signal({ revision: revision + 1, kinds: ['details', 'notices', 'audit'], noticeUserIds: ['bob'] });
    await vi.waitFor(() => expect(controller.snapshot!.revision).toBe(revision + 1));
    expect(notices).not.toHaveBeenCalled();
    signal({ revision: revision + 2, kinds: ['details', 'notices', 'audit'], noticeUserIds: ['alice'] });
    await vi.waitFor(() => expect(controller.snapshot!.unread).toBe(1));
    expect(notices).toHaveBeenCalledTimes(1);
    expect(team).not.toHaveBeenCalled();
  });
  it('已反映的通知忽略；修订号跳号说明漏了通知，整页重读', async () => {
    const { controller, signal, revision, team } = await joined();
    const version = vi.spyOn(controller.reader, 'version');
    signal({ revision, kinds: ['prs', 'audit'] });
    await settle();
    expect(team).not.toHaveBeenCalled();
    expect(version).not.toHaveBeenCalled();
    team.mockResolvedValue(teamPageOf({ ...controller.snapshot!, revision: revision + 3 }));
    signal({ revision: revision + 3, kinds: ['details', 'audit'], prIds: ['pr'] });
    await vi.waitFor(() => expect(controller.snapshot!.revision).toBe(revision + 3));
    expect(team).toHaveBeenCalledTimes(1);
    expect(version).not.toHaveBeenCalled();
  });
  it('通知点到的 PR 详情照常显示旧内容并在后台重读；列表已指向详情里没有的候选时按未加载处理', async () => {
    const { controller, signal, revision, team } = await joined();
    controller.snapshot = { ...controller.snapshot!, prs: [openPr('pr')] };
    const detail = vi
      .spyOn(controller.reader, 'prDetail')
      .mockResolvedValueOnce(detailFor('pr'))
      .mockResolvedValueOnce(detailFor('pr', ['cand']))
      .mockResolvedValue(detailFor('pr', ['cand']));
    expect(controller.prDetail('pr')).toBeUndefined();
    await vi.waitFor(() => expect(controller.prDetail('pr')).toEqual(detailFor('pr')));
    vi.spyOn(controller.reader, 'version').mockResolvedValue({ revision: revision + 1, auditCount: 1, head: root });
    signal({ revision: revision + 1, kinds: ['details', 'audit'], prIds: ['pr'] });
    await vi.waitFor(() => expect(controller.snapshot!.revision).toBe(revision + 1));
    expect(controller.prDetail('pr')).toEqual(detailFor('pr'));
    await vi.waitFor(() => expect(controller.prDetail('pr')).toEqual(detailFor('pr', ['cand'])));
    expect(detail).toHaveBeenCalledTimes(2);
    team.mockResolvedValue(
      teamPageOf({ ...controller.snapshot!, revision: revision + 2, prs: [openPr('pr', 'newer')] })
    );
    signal({ revision: revision + 2, kinds: ['prs', 'details', 'audit'], prIds: ['pr'] });
    await vi.waitFor(() => expect(controller.snapshot!.prs[0].candidateId).toBe('newer'));
    expect(controller.prDetail('pr')).toBeUndefined();
    detail.mockResolvedValue(detailFor('pr', ['cand', 'newer']));
    await vi.waitFor(() => expect(controller.prDetail('pr')?.candidates).toHaveProperty('newer'));
  });
  it('成员变化时，团队页重读期间按旧成员读到的详情在新团队页落地后再过期一次，审批进度按新成员重算（ADMIN-US-272 AC#2：退出者此前的批准不再计数）', async () => {
    const { controller, signal, revision, team } = await joined();
    const alice = controller.snapshot!.members[0];
    controller.snapshot = {
      ...controller.snapshot!,
      prs: [openPr('pr')],
      members: [alice, { ...alice, id: 'bob', email: 'bob@example.com' }]
    };
    const memberIds: string[][] = [];
    vi.spyOn(controller.reader, 'prDetail').mockImplementation(async (_, pr, data) => {
      memberIds.push(data.members.map(member => member.id));
      return detailFor(pr.id);
    });
    controller.prDetail('pr');
    await vi.waitFor(() => expect(memberIds).toHaveLength(1));
    await vi.waitFor(() => expect(controller.prDetail('pr')).toBeDefined());
    const leaver = 'bob';
    // 团队页晚到：通知到达后、新团队页落地之前，界面重绘读到的详情仍按旧成员推导
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    team.mockImplementation(async () => {
      await gate;
      return teamPageOf({
        ...controller.snapshot!,
        revision: revision + 1,
        members: controller.snapshot!.members.filter(member => member.id !== leaver)
      });
    });
    signal({ revision: revision + 1, kinds: ['members', 'audit'] });
    await vi.waitFor(() => expect(team).toHaveBeenCalled());
    controller.prDetail('pr');
    await vi.waitFor(() => expect(memberIds).toHaveLength(2));
    expect(memberIds[1]).toContain(leaver);
    release();
    await vi.waitFor(() => expect(controller.snapshot!.revision).toBe(revision + 1));
    // 新团队页落地之后：详情按新成员重读一次（界面重绘时读取）
    await vi.waitFor(() => {
      controller.prDetail('pr');
      expect(memberIds.at(-1)).not.toContain(leaver);
    });
  });
  it('通知点到一条变更请求时，同一条分支上其余各条的详情一并过期、下次读取时在后台重读（ADMIN-US-262 AC#13：拦截项按分支判定）；别的分支上的不动', async () => {
    const { controller, signal, revision } = await joined();
    controller.snapshot = {
      ...controller.snapshot!,
      prs: [{ ...openPr('a'), status: 'closed' }, openPr('b'), { ...openPr('x'), taskId: 'other' }]
    };
    const detail = vi.spyOn(controller.reader, 'prDetail').mockImplementation(async (_, pr) => detailFor(pr.id));
    for (const id of ['a', 'b', 'x']) controller.prDetail(id);
    await vi.waitFor(() => expect(detail).toHaveBeenCalledTimes(3));
    vi.spyOn(controller.reader, 'version').mockResolvedValue({ revision: revision + 1, auditCount: 1, head: root });
    signal({ revision: revision + 1, kinds: ['details', 'audit'], prIds: ['a'] });
    await vi.waitFor(() => expect(controller.snapshot!.revision).toBe(revision + 1));
    for (const id of ['a', 'b', 'x']) expect(controller.prDetail(id)).toEqual(detailFor(id));
    await vi.waitFor(() => expect(detail).toHaveBeenCalledTimes(5));
    expect(detail.mock.calls.slice(3).map(([, pr]) => pr.id)).toEqual(['a', 'b']);
  });
  it('另存出的分支上的变更请求同样随来源分支上的变化过期（ADMIN-US-262 AC#14：拦截项沿来源链推导，隔两层也算）；与它无关的分支不动', async () => {
    const { controller, signal, revision } = await joined();
    const branch = (id: string, originTaskId: string | null) => ({
      id,
      name: id,
      ownerId: 'alice',
      base: root,
      head: root,
      originTaskId,
      succeededFrom: null,
      originBase: null,
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      pastOwners: [],
      versionAuthors: [],
      transfer: null
    });
    controller.snapshot = {
      ...controller.snapshot!,
      tasks: [branch('task', null), branch('copy', 'task'), branch('third', 'copy'), branch('other', null)],
      prs: [openPr('a'), { ...openPr('c'), taskId: 'third' }, { ...openPr('x'), taskId: 'other' }]
    };
    const detail = vi.spyOn(controller.reader, 'prDetail').mockImplementation(async (_, pr) => detailFor(pr.id));
    for (const id of ['a', 'c', 'x']) controller.prDetail(id);
    await vi.waitFor(() => expect(detail).toHaveBeenCalledTimes(3));
    vi.spyOn(controller.reader, 'version').mockResolvedValue({ revision: revision + 1, auditCount: 1, head: root });
    signal({ revision: revision + 1, kinds: ['details', 'audit'], prIds: ['a'] });
    await vi.waitFor(() => expect(controller.snapshot!.revision).toBe(revision + 1));
    for (const id of ['a', 'c', 'x']) expect(controller.prDetail(id)).toEqual(detailFor(id));
    await vi.waitFor(() => expect(detail).toHaveBeenCalledTimes(5));
    expect(detail.mock.calls.slice(3).map(([, pr]) => pr.id)).toEqual(['a', 'c']);
  });
  it('Supabase 查询暂不可用时提示并保留会话、任务与待上传的提交，恢复后补齐，不伪报同步成功', async () => {
    const { controller, team, ledger, database } = await joined();
    await controller.openTask('task');
    team.mockRejectedValue(new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试'));
    const send = vi.spyOn(controller.commands, 'send');
    database.edit();
    // 团队页读取按退避有限重试（500 + 1000 + 2000 毫秒）：假时钟一次走完，用例不真的等 3.5 秒
    const reads = team.mock.calls.length;
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const failed = push(controller).catch(error => controller.failure(error));
    await vi.advanceTimersByTimeAsync(3500);
    await failed;
    vi.useRealTimers();
    expect(team).toHaveBeenCalledTimes(reads + 4);
    expect(controller.message).toBe('读取工作台数据失败，请稍后重试');
    expect(controller.user?.id).toBe('alice');
    expect(controller.task).toMatchObject({ saved: 0, unpushed: 1 });
    expect(send).not.toHaveBeenCalled();
    team.mockResolvedValue(teamPageOf(controller.snapshot!));
    send.mockImplementation(async () => ({ taskId: 'task', head: pendingUpload(ledger).head }));
    await push(controller);
    expect(controller.task).toMatchObject({ uploads: [], unpushed: 0 });
  });
  it('进入工作台后周期核对修订号：频道掉线也不停，落后即整页重读（ADMIN-US-263 AC#4：观察页不依赖单条信号）', async () => {
    const ticks: Array<() => void> = [];
    const interval = vi.spyOn(globalThis, 'setInterval').mockImplementation(fn => {
      ticks.push(fn as () => void);
      return 1 as never;
    });
    try {
      const { controller, status, revision } = await joined();
      const version = vi
        .spyOn(controller.reader, 'version')
        .mockResolvedValue({ revision: revision + 1, auditCount: 2, head: root });
      const refresh = vi.spyOn(controller, 'refresh').mockResolvedValue();
      status('LOST');
      expect(ticks.length).toBeGreaterThan(0);
      for (const tick of ticks) await tick();
      expect(version).toHaveBeenCalled();
      expect(refresh).toHaveBeenCalled();
    } finally {
      interval.mockRestore();
    }
  });
  it('页面回到前台立即核对修订号：隐藏时不读，可见且落后即整页重读（ADMIN-US-263 AC#4）', async () => {
    const { controller, revision } = await joined();
    const version = vi
      .spyOn(controller.reader, 'version')
      .mockResolvedValue({ revision: revision + 1, auditCount: 2, head: root });
    const refresh = vi.spyOn(controller, 'refresh').mockResolvedValue();
    const show = (value: string) => Object.defineProperty(document, 'visibilityState', { configurable: true, value });
    show('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(version).not.toHaveBeenCalled();
    show('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(version).toHaveBeenCalled();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
  });
  it('加入之后频道被服务端关闭：平台的 TeamChannel 换一个新频道重新加入（realtime-js 不会自动重订阅已关闭的频道），订阅成功照常上报在线状态（ADMIN-US-263 AC#4、ADMIN-US-290 阶段 E1）', async () => {
    const { controller, status, channel } = await joined();
    const client = vi.mocked(createClient).mock.results.at(-1)!.value as {
      channel: ReturnType<typeof vi.fn>;
    };
    vi.spyOn(controller.reader, 'version').mockResolvedValue({
      revision: controller.snapshot!.revision,
      auditCount: 1,
      head: root
    });
    expect(client.channel).toHaveBeenCalledTimes(1);
    status('SUBSCRIBED');
    status('CLOSED');
    expect(client.channel).toHaveBeenCalledTimes(2);
    expect(channel.subscribe).toHaveBeenCalledTimes(2);
    const resubscribed = channel.subscribe.mock.calls.at(-1)![0] as (value: string) => void;
    resubscribed('SUBSCRIBED');
    expect(channel.track).toHaveBeenCalled();
  });
  it('没有 document 的环境（Node）：周期核对照常挂、不监听 visibilitychange，dispose 不抛（ADMIN-US-263 AC#4）', async () => {
    const ticks: Array<() => void> = [];
    const interval = vi.spyOn(globalThis, 'setInterval').mockImplementation(fn => {
      ticks.push(fn as () => void);
      return 1 as never;
    });
    try {
      const { controller } = await joined({ noDocument: true });
      expect(ticks.length).toBeGreaterThan(0);
      expect(() => controller.dispose()).not.toThrow();
    } finally {
      interval.mockRestore();
    }
  });
});

describe('Realtime Presence 与撤权（ADMIN-US-219 AC#3、AC#4）', () => {
  it('在线状态来自频道 Presence：只显示当前有效成员，订阅成功后才上报本页面的查看位置', async () => {
    const { controller, presence, status, channel } = await joined();
    controller.trackPresence('pr', null);
    expect(channel.track).not.toHaveBeenCalled();
    vi.spyOn(controller.reader, 'version').mockResolvedValue({
      revision: controller.snapshot!.revision,
      auditCount: 1,
      head: root
    });
    status('SUBSCRIBED');
    expect(channel.track).toHaveBeenCalledWith({
      userId: 'alice',
      recordId: null,
      fields: { appId: 'assets', prId: 'pr', branchId: 'task' }
    });
    presence({
      s1: [{ userId: 'alice', prId: 'pr', recordId: null, branchId: null }],
      s2: [{ userId: 'stranger', prId: null, recordId: null, branchId: null }]
    });
    expect(controller.snapshot!.presence).toEqual([
      { userId: 'alice', sessionId: 's1', prId: 'pr', recordId: null, branchId: null }
    ]);
  });
  it('在线成员所在的分支不在团队页里时按标识补读一次（ADMIN-US-254 AC#2）：之后的团队页带上它，同一标识不再重读；打开着的已登记分支随位置上报', async () => {
    const { controller, presence, status, channel, team } = await joined();
    vi.spyOn(controller.reader, 'version').mockResolvedValue({
      revision: controller.snapshot!.revision,
      auditCount: 1,
      head: root
    });
    status('SUBSCRIBED');
    expect(channel.track).toHaveBeenLastCalledWith({
      userId: 'alice',
      recordId: null,
      fields: { appId: 'assets', prId: null, branchId: 'task' }
    });
    controller.snapshot = {
      ...controller.snapshot!,
      members: [
        ...controller.snapshot!.members,
        { id: 'bob', email: 'bob@example.test', permissions: ['read', 'edit'], generation: 1, active: true }
      ]
    };
    team.mockClear();
    // 自己所在的分支不为它重读（本机有名称）
    presence({ s1: [{ userId: 'alice', prId: null, recordId: null, branchId: 'task-mine-new' }] });
    await Promise.resolve();
    expect(team).not.toHaveBeenCalled();
    presence({ s2: [{ userId: 'bob', prId: null, recordId: null, branchId: 'task-colleague' }] });
    await vi.waitFor(() => expect(team).toHaveBeenCalledTimes(1));
    expect(team.mock.calls[0][2].taskIds).toContain('task-colleague');
    expect(team.mock.calls[0][2].taskIds).not.toContain('task-mine-new');
    presence({ s2: [{ userId: 'bob', prId: 'pr', recordId: null, branchId: 'task-colleague' }] });
    await Promise.resolve();
    expect(team).toHaveBeenCalledTimes(1);
  });
  it('待我审核（ADMIN-US-265）：每份新的团队页之后读一次读取函数，窗口之外的按标识带进团队页；离线时不读、保留上次的结果与读取时间', async () => {
    const inbox = vi.mocked(CollaborationReader.prototype.reviewInbox);
    inbox.mockResolvedValue(['pr-far']);
    const { controller, team, signal, revision } = await joined();
    await vi.waitFor(() => expect(controller.reviewInbox?.ids).toEqual(['pr-far']));
    const readAt = controller.reviewInbox!.readAt;
    await controller.refresh();
    expect(team.mock.calls.at(-1)![2].prIds).toContain('pr-far');
    // 修订号前进（例如有人批准）之后重读
    inbox.mockClear();
    inbox.mockResolvedValue([]);
    vi.spyOn(controller.reader, 'version').mockResolvedValue({ revision: revision + 1, auditCount: 1, head: root });
    signal({ revision: revision + 1, kinds: ['details'], prIds: ['pr-far'] });
    await vi.waitFor(() => expect(controller.reviewInbox?.ids).toEqual([]));
    // 离线：不读，结果与读取时间保留
    inbox.mockClear();
    controller.online = false;
    signal({ revision: revision + 2, kinds: ['details'], prIds: [] });
    await Promise.resolve();
    expect(inbox).not.toHaveBeenCalled();
    expect(controller.reviewInbox!.readAt).toBeGreaterThanOrEqual(readAt);
  });
  it('「我发起的」「全部」（ADMIN-US-265）：第一次要列表时按作者（「全部」不筛）经读取函数分页读，不放大团队页窗口；「加载更早的」多读一页；修订号前进后按已读的页数重读；离线不读、保留上次的结果；换了工作台作废', async () => {
    const page = vi.spyOn(CollaborationReader.prototype, 'prPage');
    const prOf = (id: string): PullRequest => ({
      id,
      taskId: `task-${id}`,
      authorId: 'alice',
      title: id,
      description: '',
      target: 'shared',
      status: 'review',
      revision: 1,
      candidateId: null,
      subscribers: [],
      autoMerge: null
    });
    page.mockImplementation(async (_workspace, query) =>
      query.before === null ?
        { prs: [prOf(query.authorId === null ? 'p-all' : 'p-mine')], nextBefore: 7 }
      : { prs: [prOf('p-old')], nextBefore: null }
    );
    const { controller, team, signal, revision } = await joined();
    expect(controller.changeRequestList('mine')).toBeNull();
    await vi.waitFor(() => expect(controller.changeRequestList('mine')?.prs.map(item => item.id)).toEqual(['p-mine']));
    expect(page).toHaveBeenLastCalledWith(expect.anything(), { authorId: 'alice', before: null, limit: 50 });
    expect(controller.changeRequestList('mine')).toMatchObject({ earlier: true });
    expect(controller.changeRequestList('all')).toBeNull();
    await vi.waitFor(() => expect(controller.changeRequestList('all')?.prs.map(item => item.id)).toEqual(['p-all']));
    expect(page).toHaveBeenLastCalledWith(expect.anything(), { authorId: null, before: null, limit: 50 });
    // 不经团队页的窗口
    expect(team).not.toHaveBeenCalled();
    // 加载更早的：接着游标多读一页
    await controller.loadEarlierChangeRequests('mine');
    expect(controller.changeRequestList('mine')).toMatchObject({ earlier: false });
    expect(controller.changeRequestList('mine')!.prs.map(item => item.id)).toEqual(['p-mine', 'p-old']);
    expect(page).toHaveBeenLastCalledWith(expect.anything(), { authorId: 'alice', before: 7, limit: 50 });
    // 修订号前进：两组按各自已读的页数重读
    page.mockClear();
    vi.spyOn(controller.reader, 'version').mockResolvedValue({ revision: revision + 1, auditCount: 1, head: root });
    signal({ revision: revision + 1, kinds: ['prs'], prIds: ['p-mine'] });
    await vi.waitFor(() => expect(page).toHaveBeenCalledTimes(3));
    const readAt = controller.changeRequestList('mine')!.readAt;
    // 离线：不读，保留上次的结果与读取时间
    page.mockClear();
    controller.online = false;
    signal({ revision: revision + 2, kinds: ['prs'], prIds: [] });
    await Promise.resolve();
    expect(page).not.toHaveBeenCalled();
    expect(controller.changeRequestList('mine')!.readAt).toBe(readAt);
    // 换了工作台：上一个工作台的列表作废
    controller.online = true;
    await controller.selectWorkspace({ teamId: 'other', appId: 'assets', name: 'Other' });
    page.mockClear();
    expect(controller.changeRequestList('mine')).toBeNull();
  });
  it('Presence 同步只在可见的在线列表变化时重绘：重复同步与非成员会话进出不重绘', async () => {
    const { controller, presence } = await joined();
    const redraws = vi.fn();
    controller.addEventListener('change', redraws);
    presence({ s1: [{ userId: 'alice', prId: 'pr', recordId: null, branchId: null }] });
    expect(redraws).toHaveBeenCalledTimes(1);
    presence({ s1: [{ userId: 'alice', prId: 'pr', recordId: null, branchId: null }] });
    presence({
      s1: [{ userId: 'alice', prId: 'pr', recordId: null, branchId: null }],
      s2: [{ userId: 'stranger', prId: null, recordId: null, branchId: null }]
    });
    expect(redraws).toHaveBeenCalledTimes(1);
    presence({ s1: [{ userId: 'alice', prId: 'pr', recordId: 'r1', branchId: null }] });
    expect(redraws).toHaveBeenCalledTimes(2);
    expect(controller.snapshot!.presence).toEqual([
      { userId: 'alice', sessionId: 's1', prId: 'pr', recordId: 'r1', branchId: null }
    ]);
  });
  it('他人被撤权时立即移出在线列表；自己被撤权时立即锁定团队并离开频道，账号保持登录（不退出全局会话）', async () => {
    const { controller, presence, revoke, auth } = await joined();
    controller.snapshot = {
      ...controller.snapshot!,
      members: [
        ...controller.snapshot!.members,
        { id: 'bob', email: 'bob@example.test', permissions: ['read'], generation: 1, active: true }
      ]
    };
    presence({
      s1: [{ userId: 'alice', prId: null, recordId: null, branchId: null }],
      s2: [{ userId: 'bob', prId: null, recordId: null, branchId: null }]
    });
    expect(controller.snapshot!.presence.map(item => item.userId)).toEqual(['alice', 'bob']);
    revoke(['bob']);
    expect(controller.snapshot!.presence.map(item => item.userId)).toEqual(['alice']);
    expect(controller.user?.id).toBe('alice');
    const client = vi.mocked(createClient).mock.results.at(-1)!.value as { removeChannel: ReturnType<typeof vi.fn> };
    // 离开工作台之后到重读工作台清单之前，被移出的工作台不再列为可访问：界面到无权访问页，不按地址重新进入它
    const reentrant: boolean[] = [];
    vi.mocked(controller.reader.workspaces).mockResolvedValue([]);
    controller.addEventListener('change', () =>
      reentrant.push(!controller.workspace && controller.workspaces.some(entry => entry.teamId === 'team'))
    );
    revoke(['alice']);
    await vi.waitFor(() => expect(controller.message).toBe('你已不是工作台的成员，工作台里的修改已锁定'));
    expect(reentrant).not.toContain(true);
    expect(controller.snapshot).toBeNull();
    expect(controller.workspace).toBeNull();
    expect(controller.task).toBeNull();
    expect(controller.user?.id).toBe('alice');
    expect(controller.session.user?.id).toBe('alice');
    expect(client.removeChannel).toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
  });
  it('频道重连或掉线时按修订号补齐；工作区行已读不到（撤权后频道被关闭）即锁定团队，账号保持登录', async () => {
    const { controller, status, revision, team } = await joined();
    const version = vi
      .spyOn(controller.reader, 'version')
      .mockResolvedValueOnce({ revision, auditCount: 1, head: root })
      .mockResolvedValueOnce({ revision: revision + 4, auditCount: 1, head: root });
    status('SUBSCRIBED');
    await vi.waitFor(() => expect(version).toHaveBeenCalledTimes(1));
    expect(team).not.toHaveBeenCalled();
    status('CHANNEL_ERROR');
    expect(controller.message).toBe('实时连接暂不可用，可点「拉取」查看最新状态');
    team.mockResolvedValue(teamPageOf({ ...controller.snapshot!, revision: revision + 4 }));
    await vi.waitFor(() => expect(controller.snapshot?.revision).toBe(revision + 4));
    status('CHANNEL_ERROR');
    expect(version).toHaveBeenCalledTimes(2);
    // 撤权之后工作区行与团队页都读不到：核对访问时团队页同样被拒，才锁定（ADMIN-US-233：仍能读到时留下）
    version.mockRejectedValue(new CollaborationError('forbidden', '当前用户没有操作权限'));
    team.mockRejectedValue(new CollaborationError('forbidden', '当前用户没有操作权限'));
    status('SUBSCRIBED');
    await vi.waitFor(() => expect(controller.snapshot).toBeNull());
    expect(controller.workspace).toBeNull();
    expect(controller.user?.id).toBe('alice');
  });
});

describe('团队库的授权快照随成员变化重读，界面判定读它（ADMIN-US-224）', () => {
  /** 团队页里 alice 的权限换成给定的几项 */
  const withAlice = (
    controller: CollaborationController,
    permissions: WorkspaceSummary['members'][number]['permissions']
  ) =>
    teamPageOf({
      ...controller.snapshot!,
      members: controller.snapshot!.members.map(member => (member.id === 'alice' ? { ...member, permissions } : member))
    });

  it('分支打开期间被降为只读：重读授权快照（实体列表随之只读），留在工作台与这条分支，推送按没有编辑权停用（ADMIN-US-233 AC#1）', async () => {
    const { controller, signal, revision, team, databases } = await joined();
    await controller.openTask('task');
    const database = databases.of();
    const lockTeam = vi.spyOn(controller, 'lockTeam');
    database.remoteGrants = ['read'];
    team.mockResolvedValue(withAlice(controller, ['read']));

    signal({ revision: revision + 1, kinds: ['members'] });

    await vi.waitFor(() => expect(controller.snapshot!.revision).toBe(revision + 1));
    expect(database.log).toContain('grants:read');
    expect(database.permits('edit')).toBe(false);
    expect(lockTeam).not.toHaveBeenCalled();
    expect(controller.workspace).not.toBeNull();
    expect(controller.task?.context.taskId).toBe('task');
    expect(controller.feature('push')).toEqual({ state: 'disabled', reason: 'no-edit' });
    expect(controller.message).not.toBe('分支编辑权限已撤销');
  });
  it('命令被拒（forbidden）而仍能读到工作台（降权后推送被服务端拒绝）：重读授权快照，留在工作台与这条分支，不锁定（ADMIN-US-233 AC#6）', async () => {
    const { controller, team, databases } = await joined();
    await controller.openTask('task');
    const database = databases.of();
    database.remoteGrants = ['read'];
    team.mockResolvedValue(withAlice(controller, ['read']));
    const lockTeam = vi.spyOn(controller, 'lockTeam');

    await controller.failure(new CollaborationError('forbidden', '当前用户没有操作权限'));

    expect(lockTeam).not.toHaveBeenCalled();
    expect(controller.workspace).not.toBeNull();
    expect(controller.task?.context.taskId).toBe('task');
    expect(database.permits('edit')).toBe(false);
    expect(controller.feature('push')).toEqual({ state: 'disabled', reason: 'no-edit' });
  });
  it('命令被拒（forbidden）且团队页也读不到（已被移出）：锁定工作台上下文，账号保持登录', async () => {
    const { controller, team } = await joined();
    await controller.openTask('task');
    team.mockRejectedValue(new CollaborationError('forbidden', '当前用户没有操作权限'));

    await controller.failure(new CollaborationError('forbidden', '当前用户没有操作权限'));

    expect(controller.workspace).toBeNull();
    expect(controller.user?.id).toBe('alice');
  });
  it('分支打开期间被移交给别人（ADMIN-US-254 AC#9）：不锁定、不切走，任务保持打开，不提示编辑权限已撤销；推送由「分支已移交」停用', async () => {
    const { controller, signal, revision, team } = await joined();
    await controller.openTask('task');
    team.mockResolvedValue(
      teamPageOf({
        ...controller.snapshot!,
        revision: revision + 1,
        tasks: controller.snapshot!.tasks.map(task => (task.id === 'task' ? { ...task, ownerId: 'bob' } : task))
      })
    );

    signal({ revision: revision + 1, kinds: ['tasks'] });

    await vi.waitFor(() => expect(controller.snapshot?.tasks.find(task => task.id === 'task')?.ownerId).toBe('bob'));
    expect(controller.workspace).not.toBeNull();
    expect(controller.task?.context.taskId).toBe('task');
    expect(controller.message).not.toBe('分支编辑权限已撤销');
  });
  it('成员有变化而本人权限不变：照样重读快照，任务保持打开；别的通知不重读', async () => {
    const { controller, signal, revision, team, databases } = await joined();
    await controller.openTask('task');
    const database = databases.of();
    database.log.length = 0;
    team.mockResolvedValue(teamPageOf({ ...controller.snapshot! }));

    signal({ revision: revision + 1, kinds: ['prs'] });
    await vi.waitFor(() => expect(controller.snapshot!.revision).toBe(revision + 1));
    expect(database.log.filter(entry => entry.startsWith('grants:'))).toEqual([]);

    signal({ revision: revision + 2, kinds: ['members'] });
    await vi.waitFor(() => expect(controller.snapshot!.revision).toBe(revision + 2));
    expect(database.log.filter(entry => entry.startsWith('grants:'))).toEqual(['grants:read,edit']);
    expect(controller.task).not.toBeNull();
  });
  it('整页重读（补齐、联网恢复）之后也重读快照；团队库没打开时不重读', async () => {
    const { controller, databases } = await joined();
    const database = databases.of();
    database.log.length = 0;

    await controller.refresh();
    expect(database.log).toEqual(['grants:read,edit']);

    await controller.tasks.detach();
    database.log.length = 0;
    await controller.refresh();
    expect(database.log).toEqual([]);
  });
  it('界面判定只读工作台本机库的授权快照（离线一致）；团队库属于别的团队应用或没打开时一律没有，不再读成员列表（ADMIN-US-242）', async () => {
    const { controller, databases } = await joined();
    const database = databases.of();

    database.grants = ['read'];
    expect(controller.permits('edit')).toBe(false);
    database.grants = null;
    expect(controller.permits('read')).toBe(false);
    database.grants = ['read', 'edit', 'manage'];
    expect(controller.permits('manage')).toBe(true);

    // 团队库属于别的团队应用、或没打开：一律没有（alice 在成员列表里是管理员，也不按它放开）
    database.grants = ['read'];
    controller.workspace = { teamId: 'team', appId: 'other-app', name: 'Other' };
    expect(controller.permits('edit')).toBe(false);
    controller.workspace = { teamId: 'team', appId: 'assets', name: 'Team' };
    expect(controller.permits('edit')).toBe(false);
    await controller.tasks.detach();
    expect(controller.permits('edit')).toBe(false);
    expect(controller.permits('read')).toBe(false);
  });
  it('按功能判定（ADMIN-US-242）：与同步工作台内核读同一份授权快照，经功能权限表给出判定；团队库没打开时授权未知', async () => {
    const { controller, databases } = await joined();
    const database = databases.of();

    database.grants = ['read', 'comment', 'review'];
    expect(controller.grants()).toEqual({ status: 'known', permissions: ['read', 'comment', 'review'] });
    expect(controller.feature('review')).toEqual({ state: 'available' });
    expect(controller.feature('merge')).toEqual({ state: 'hidden', reason: 'missing-permission' });
    expect(controller.feature('push')).toEqual({ state: 'disabled', reason: 'no-edit' });
    database.grants = null;
    expect(controller.grants().status).toBe('unknown');
    expect(controller.feature('comment')).toEqual({ state: 'hidden', reason: 'grants-unknown' });
    database.grants = ['read', 'merge'];
    await controller.tasks.detach();
    expect(controller.grants()).toEqual({ status: 'unknown', permissions: [] });
    expect(controller.feature('merge')).toEqual({ state: 'hidden', reason: 'grants-unknown' });
  });
});

describe('团队页窗口：「加载更早的…」每次多读一窗（ADMIN-US-219）', () => {
  it('PR、本人任务与通知的窗口各自放大，重读带上新窗口，团队页带回更多内容；切换团队后回到一窗', async () => {
    const { controller, team } = await joined();
    const windowOf = () => team.mock.calls.at(-1)![2];
    team.mockResolvedValue(teamPageOf({ ...controller.snapshot!, prs: [openPr('older'), openPr('newer')] }));
    await controller.loadEarlierPrs();
    expect(windowOf()).toMatchObject({ prs: 100, tasks: 50, notices: 50 });
    expect(controller.snapshot!.prs.map(pr => pr.id)).toEqual(['older', 'newer']);
    await controller.loadEarlierTasks();
    expect(windowOf()).toMatchObject({ prs: 100, tasks: 100, notices: 50 });
    await controller.loadEarlierNotices();
    expect(windowOf()).toMatchObject({ prs: 100, tasks: 100, notices: 100 });
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(windowOf()).toMatchObject({ prs: 50, tasks: 50, notices: 50 });
  });
  it('放大窗口之后的重读不复用在途的旧窗口读取', async () => {
    const { controller, team } = await joined();
    const old = Promise.withResolvers<ReturnType<typeof teamPageOf>>();
    const wider = Promise.withResolvers<ReturnType<typeof teamPageOf>>();
    team.mockReturnValueOnce(old.promise).mockReturnValueOnce(wider.promise);
    const refresh = controller.refresh();
    await vi.waitFor(() => expect(team).toHaveBeenCalledTimes(1));
    const earlier = controller.loadEarlierPrs();
    await vi.waitFor(() => expect(team).toHaveBeenCalledTimes(2));
    expect(team.mock.calls.map(call => call[2].prs)).toEqual([50, 100]);
    old.resolve(teamPageOf(controller.snapshot!));
    await refresh;
    wider.resolve(teamPageOf({ ...controller.snapshot!, prs: [openPr('older')] }));
    await earlier;
    expect(controller.snapshot!.prs.map(pr => pr.id)).toEqual(['older']);
  });
});

describe('评审回归：同步、回执、离线读取、通知修订号、撤权与导入上限', () => {
  it('上传的回执显示已接受却没有结果时按「同步回执缺少版本」拒绝，不抛裸异常', async () => {
    const { controller, database } = await setup();
    database.edit();
    vi.mocked(controller.reader.receipt).mockResolvedValue({ status: 'accepted' });
    await expect(push(controller)).rejects.toMatchObject({ code: 'invalid', message: '推送回执缺少版本' });
  });
  it('还没有团队页（离线打开本机任务）时讨论历史与其他读取入口一样直接没有，不发请求也不提示', async () => {
    const { controller } = await setup();
    const audit = vi.spyOn(controller.reader, 'audit');
    controller.snapshot = null;
    expect(controller.threadEvents('t1')).toBeUndefined();
    await settle();
    expect(audit).not.toHaveBeenCalled();
    expect(controller.message).toBe('');
  });
  it('通知复用的在途团队页读取早于事件（读到的修订号落后于通知）时再读一次，旧内容不顶着新修订号', async () => {
    const { controller, signal, revision, team } = await joined();
    const stale = Promise.withResolvers<ReturnType<typeof teamPageOf>>();
    team
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(teamPageOf({ ...controller.snapshot!, revision: revision + 1, name: 'Renamed' }));
    const refresh = controller.refresh();
    signal({ revision: revision + 1, kinds: ['prs'] });
    expect(team).toHaveBeenCalledTimes(1);
    stale.resolve(teamPageOf(controller.snapshot!));
    await refresh;
    await vi.waitFor(() => expect(controller.snapshot!.name).toBe('Renamed'));
    expect(controller.snapshot!.revision).toBe(revision + 1);
    expect(team).toHaveBeenCalledTimes(2);
  });
  it('被撤权的成员重新加入之后重新显示在线；撤权之前读到的团队页不让他回来', async () => {
    const { controller, presence, revoke, revision, team } = await joined();
    const bob = { id: 'bob', email: 'bob@example.test', permissions: ['read' as const], generation: 1, active: true };
    const members = [...controller.snapshot!.members, bob];
    controller.snapshot = { ...controller.snapshot!, members };
    presence({
      s1: [{ userId: 'alice', prId: null, recordId: null, branchId: null }],
      s2: [{ userId: 'bob', prId: null, recordId: null, branchId: null }]
    });
    revoke(['bob']);
    const online = () => controller.snapshot!.presence.map(item => item.userId);
    expect(online()).toEqual(['alice']);
    team.mockResolvedValueOnce(teamPageOf({ ...controller.snapshot!, members }));
    await controller.refresh();
    expect(online()).toEqual(['alice']);
    team.mockResolvedValueOnce(teamPageOf({ ...controller.snapshot!, revision: revision + 2, members }));
    await controller.refresh();
    // 被撤的会话被 Realtime 踢出频道，重新加入之后是一个新会话（平台在他的会话都离开之前一直把他从在线列表去掉）
    presence({ s1: [{ userId: 'alice', prId: null, recordId: null, branchId: null }] });
    presence({
      s1: [{ userId: 'alice', prId: null, recordId: null, branchId: null }],
      s3: [{ userId: 'bob', prId: null, recordId: null, branchId: null }]
    });
    expect(online()).toEqual(['alice', 'bob']);
  });
});

describe('按标识读进 PR 窗口之外的 PR（通知指向较早的 PR）', () => {
  it('不在窗口里时带上它的标识重读团队页，PR 窗口不放大；之后的重读一直带着它，已在团队页里不再读，切换团队后不再带', async () => {
    const { controller, team } = await joined();
    const windowOf = () => team.mock.calls.at(-1)![2];
    team.mockImplementation(async (_workspace, _user, window) =>
      teamPageOf({ ...controller.snapshot!, prs: window.prIds.includes('old') ? [openPr('old')] : [] })
    );
    await controller.loadPr('old');
    expect(windowOf()).toMatchObject({ prs: 50, tasks: 50, notices: 50, prIds: ['old'] });
    expect(controller.snapshot!.prs.map(pr => pr.id)).toEqual(['old']);
    await controller.refresh();
    expect(windowOf().prIds).toEqual(['old']);
    const reads = team.mock.calls.length;
    await controller.loadPr('old');
    expect(team).toHaveBeenCalledTimes(reads);
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(windowOf().prIds).toEqual([]);
    expect(controller.snapshot!.prs).toEqual([]);
  });
  it('读不到的 PR（已删除或无权访问）照常结束，之后的重读不再带它', async () => {
    const { controller, team } = await joined();
    await controller.loadPr('gone');
    expect(team.mock.calls.at(-1)![2].prIds).toEqual(['gone']);
    expect(controller.snapshot!.prs).toEqual([]);
    await controller.refresh();
    expect(team.mock.calls.at(-1)![2].prIds).toEqual([]);
  });
  it('多带一个 PR 的重读不复用在途的、没带它的团队页读取', async () => {
    const { controller, team } = await joined();
    const old = Promise.withResolvers<ReturnType<typeof teamPageOf>>();
    const pinned = Promise.withResolvers<ReturnType<typeof teamPageOf>>();
    team.mockReturnValueOnce(old.promise).mockReturnValueOnce(pinned.promise);
    const refresh = controller.refresh();
    await vi.waitFor(() => expect(team).toHaveBeenCalledTimes(1));
    const loading = controller.loadPr('old');
    await vi.waitFor(() => expect(team).toHaveBeenCalledTimes(2));
    expect(team.mock.calls.map(call => call[2].prIds)).toEqual([[], ['old']]);
    old.resolve(teamPageOf(controller.snapshot!));
    await refresh;
    pinned.resolve(teamPageOf({ ...controller.snapshot!, prs: [openPr('old')] }));
    await loading;
    expect(controller.snapshot!.prs.map(pr => pr.id)).toEqual(['old']);
  });
});

describe('多标签页的锁与跟随（ADMIN-US-250）', () => {
  it('另一个标签页换了位置：本页起遮罩、排队等它结束，再关库重开、停到新位置并常驻提示；本页有未保存的输入时不动，遮罩给出切回与跟随', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const tab =
      (id: string): SpaceCoordinator =>
      scope =>
        new SpaceLock(JSON.stringify([scope.userId, scope.teamId, scope.appId]), id, locks, hub.open());
    const { controller: a, space, storage, databases, ledger } = await setup(tab('tab-a'));
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    const b = new CollaborationController('/test', databases.open, new TaskLedger(storage), undefined, tab('tab-b'));
    controllers.push(b);
    b.user = alice;
    b.snapshot = teamSummary(space.state, alice);
    await b.tasks.login('alice');
    vi.spyOn(b.reader, 'team').mockResolvedValue(teamPageOf(b.snapshot));
    await b.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(b.task?.context.taskId).toBe('task');
    const gates: string[] = [];
    b.addEventListener(
      'change',
      () => b.gate && gates.push(`${b.gate.reason}:${'remote' in b.gate ? b.gate.remote : ''}`)
    );
    await a.switchBranch(null);
    await vi.waitFor(() => expect(b.task?.nameSource).toBe('unnamed'));
    expect(gates).toContain('busy:true');
    expect(b.gate).toBeNull();
    expect(b.followed).toBe('主干');
    b.dismissFollowed();
    expect(b.followed).toBeNull();
    // 本页有未保存的输入：另一个标签页切回原分支，本页不动，遮罩换成 moved
    b.unsavedInput = true;
    await a.switchBranch('task');
    await vi.waitFor(() => expect(b.gate).toEqual({ reason: 'moved', from: '主干', to: 'Task' }));
    expect(b.task?.nameSource).toBe('unnamed');
    // 副本已由更新的应用打开过：切不回去，拒绝时遮罩还在，剩下「放弃输入并跟随」这条出路（ADMIN-US-292 AC#8）
    b.appSchemaVersion = b.snapshot!.schemaVersion;
    const superseded = vi.spyOn(b.tasks.ledger, 'copySchemaVersion').mockReturnValue(b.appSchemaVersion + 1);
    await expect(b.resolveMoved('back')).rejects.toMatchObject({ code: 'schema-mismatch' });
    expect(b.gate).toEqual({ reason: 'moved', from: '主干', to: 'Task' });
    superseded.mockRestore();
    b.appSchemaVersion = null;
    // 切回：本页把库切回自己的位置，打开着的表单按切回之后的位置重新记下预期分支，另一个标签页随之跟随
    vi.mocked(renewEntityWriteExpectations).mockClear();
    await b.resolveMoved('back');
    // `moved` 遮罩撤了；另一个标签页随即占住锁跟随，中间不留空当，所以这时本页已是它的 busy 遮罩，跟随完才撤
    expect(b.gate).toMatchObject({ reason: 'busy', operation: 'enter', remote: true });
    expect(await databases.of().currentBranch()).toBe(b.task!.branchId);
    expect(renewEntityWriteExpectations).toHaveBeenCalledExactlyOnceWith(b.tasks.database!.rx, { anyBranch: true });
    await vi.waitFor(() => expect(a.task?.nameSource).toBe('unnamed'));
    await vi.waitFor(() => expect(b.gate).toBeNull());
  });
  it('本页已起 misplaced 遮罩时另一个标签页开始独占段：遮罩不被 busy 盖掉，跟随完之后放回，写明哪条记录存到了哪条分支（ADMIN-US-250 AC#9）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const tab =
      (id: string): SpaceCoordinator =>
      scope =>
        new SpaceLock(JSON.stringify([scope.userId, scope.teamId, scope.appId]), id, locks, hub.open());
    const { controller: a, space, storage, databases, ledger } = await setup(tab('tab-a'));
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    const b = new CollaborationController('/test', databases.open, new TaskLedger(storage), undefined, tab('tab-b'));
    controllers.push(b);
    b.user = alice;
    b.snapshot = teamSummary(space.state, alice);
    await b.tasks.login('alice');
    vi.spyOn(b.reader, 'team').mockResolvedValue(teamPageOf(b.snapshot));
    await b.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    const database = databases.of();
    const own = b.task!.branchId;
    // 注入：另一个标签页把库切到了「补货」，本页的写入落在那里，本页起 misplaced 遮罩
    await a.createTask('补货');
    await vi.waitFor(() => expect(b.task?.name).toBe('补货'));
    const restock = b.task!.branchId;
    await database.switchBranch(own);
    database.edit('r1');
    await vi.waitFor(() => expect(b.gate).toMatchObject({ reason: 'misplaced', record: 'r1', branchId: own }));
    // 另一个标签页随后又开始一段独占段：本页的 busy 遮罩不把 misplaced 盖掉
    await a.switchBranch(null);
    await vi.waitFor(() => expect(b.task?.nameSource).toBe('unnamed'));
    await vi.waitFor(() =>
      expect(b.gate).toMatchObject({ reason: 'misplaced', entity: 'Item', record: 'r1', branchId: own })
    );
    expect(restock).not.toBe(own);
  });
  it.each([
    ['切回原来的分支', (tab: CollaborationController) => tab.switchBranch('task')],
    [
      '拉取',
      async (tab: CollaborationController) => {
        await tab.refresh(true);
        await tab.pullMain();
      }
    ]
  ])(
    '本页切走分支之后马上「%s」：另一个标签页跟随时不先读一遍库再起遮罩，本页要么被遮罩挡住、要么拿得到锁，不会点得到却按「另一个标签页正在进入工作台」失败（ADMIN-US-250 AC#1、AC#10）',
    async (_step, next) => {
      const { a, b, space, database, workbench } = await twoTabs();
      await settled();
      // 库的每次读取都要一点时间：数条数、定位置都是
      const { diff, status } = database.tree;
      const pause = () => new Promise(resolve => setTimeout(resolve, 50));
      vi.spyOn(database.tree, 'diff').mockImplementation(options => pause().then(() => diff(options)));
      vi.spyOn(database.tree, 'status').mockImplementation(() => pause().then(() => status()));
      // 点下之后先读团队页、再拿锁：点的时候没有遮罩，拿锁时另一页可能已经占着
      vi.mocked(a.reader.team).mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 75));
        return teamPageOf(teamSummary(space.state, alice));
      });
      await a.switchBranch(null);
      // 用户点得到才点：等遮罩（有的话）撤掉
      await settled();
      await vi.waitFor(() => expect(a.gate).toBeNull());
      await expect(next(a)).resolves.toBeUndefined();
      await vi.waitFor(() => expect(b.task?.branchId).toBe(a.task!.branchId));
      workbench.dispose();
    }
  );
  it('另一个标签页切走、本页有未保存的输入而没跟过去：不把那边的修改数记成这条分支的，退出确认照样列出它；切回之后照常重算（ADMIN-US-250，ADMIN-US-234）', async () => {
    const { a, b, database, ledger, storage, workbench } = await twoTabs();
    database.edit('one');
    database.edit('two');
    await vi.waitFor(() => expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 2 }));
    b.unsavedInput = true;
    await a.switchBranch(null);
    await vi.waitFor(() => expect(b.gate).toMatchObject({ reason: 'moved' }));
    b.changed();
    await new Promise(resolve => setTimeout(resolve));
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 2 });
    expect(unpushedBranches(storage, 'alice')).toMatchObject([{ name: 'Task', unpushed: 2 }]);
    expect(workbench.state.pushable).toBe(2);
    await b.resolveMoved('back');
    database.edit('three');
    await vi.waitFor(() => expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 3 }));
    workbench.dispose();
  });
  it('另一个标签页保存的、本页还没重算：在本页切走时同样记上（ADMIN-US-250，ADMIN-US-234）', async () => {
    const { a, database, ledger, storage, workbench } = await twoTabs();
    await settled();
    slowCounts(database);
    database.edit('from-b');
    await a.switchBranch(null);
    expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 1 });
    expect(unpushedBranches(storage, 'alice')).toMatchObject([{ name: 'Task', unpushed: 1 }]);
    workbench.dispose();
  });
  describe('另一个标签页「确认结果」查到上次推送已被接受（ADMIN-US-232 AC#5，ADMIN-US-250）', () => {
    /** 甲推送一条、回执丢失；服务端其实收下了。两页都显示 ↑1 与没传完的那一批。 */
    async function lostReceipt() {
      const tabs = await twoTabs();
      const { a, b, database, workbench } = tabs;
      database.edit('one');
      vi.spyOn(a.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
      await expect(push(a)).rejects.toThrow('network');
      await vi.waitFor(() => expect(b.task?.uploads).toHaveLength(1));
      await vi.waitFor(() => expect(workbench.state.pushable).toBe(1));
      const [request] = a.pendingRequests();
      const receipt = { status: 'accepted', value: { taskId: 'task', head: request.range!.head } } as const;
      for (const page of [a, b]) vi.spyOn(page.reader, 'receipt').mockResolvedValue(receipt);
      receiptsFromReader(b);
      const confirm = () => a.confirmRequest(request.operationId);
      return { ...tabs, confirm, head: request.range!.head, resent: vi.spyOn(b.commands, 'send') };
    }
    it('本页随之跟上：↑N 归零、没有要重试的上传', async () => {
      const { b, confirm, head, ledger, workbench } = await lostReceipt();
      await expect(confirm()).resolves.toBe('accepted');
      await vi.waitFor(() => expect(b.task).toMatchObject({ remoteHead: head, unpushed: 0, uploads: [] }));
      await vi.waitFor(() => expect(workbench.state.pushable).toBe(0));
      expect(ledger.read(aliceTask)).toMatchObject({ unpushed: 0, uploads: [] });
      workbench.dispose();
    });
    it('本页还没跟上就点了「重试」：一条也没发，结果写明已在云端、不写成又推送了 1 项，↑N 归零', async () => {
      const { a, b, confirm, head, resent, workbench } = await lostReceipt();
      vi.spyOn(a.tasks, 'announceChange').mockImplementation(() => undefined);
      await confirm();
      expect(b.task).toMatchObject({ unpushed: 1 });
      await workbench.retryUpload();
      expect(resent).not.toHaveBeenCalled();
      expect(workbench.state.lastResult).toMatchObject({
        kind: 'success',
        message: '上次没传完的修改已经在云端，这次没有再发送',
        branchHead: head
      });
      expect(workbench.activity()[0]).toMatchObject({ command: 'push', kind: 'success', count: 0 });
      expect(b.task).toMatchObject({ remoteHead: head, unpushed: 0, uploads: [] });
      expect(workbench.state.pushable).toBe(0);
      workbench.dispose();
    });
  });
  it('本页的保存落在了别的分支上（misplaced 遮罩）：不记成本页这条分支的未推送修改（ADMIN-US-250 AC#9，ADMIN-US-234）', async () => {
    const { a, b, database, ledger, workbench } = await twoTabs();
    const own = b.task!.branchId;
    await a.createTask('补货');
    await vi.waitFor(() => expect(b.task?.name).toBe('补货'));
    const restock = b.task!.context;
    await database.switchBranch(own);
    database.edit('r1');
    await vi.waitFor(() => expect(b.gate).toMatchObject({ reason: 'misplaced', record: 'r1', branchId: own }));
    await new Promise(resolve => setTimeout(resolve));
    expect(ledger.read(restock)).toMatchObject({ unpushed: 0 });
    expect(workbench.state.pushable).toBe(0);
    workbench.dispose();
  });
  it('本页的独占段一拿到锁就起本页的遮罩，不等在场标签页的回执：遮罩在 begin 发出之前（AC#3；合并之后的落地同样走独占段）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const { controller } = await setup(
      scope => new SpaceLock(JSON.stringify([scope.userId, scope.teamId, scope.appId]), 'tab-a', locks, hub.open())
    );
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    // 同一空间里另一个只旁听、不回执的通道：本页的 begin 要等满回执上限
    const order: string[] = [];
    hub.open().addEventListener('message', ({ data }) => data.type === 'begin' && order.push('begin'));
    controller.addEventListener('change', () => {
      if (controller.gate?.reason === 'busy' && !controller.gate.remote && !order.includes('gate')) order.push('gate');
    });
    await controller.switchBranch(null);
    expect(controller.task?.nameSource).toBe('unnamed');
    expect(order).toEqual(['gate', 'begin']);
    expect(controller.gate).toBeNull();
  });
  it('停在「主干」位置拉取、遮罩期间有保存写进这条分支（拉取不切换，US-332）：落地保留修改、不重建，结束后补上保存即得名、不再停在「主干」位置（ADMIN-US-249）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const { controller, space, database, ledger, exchange } = await setup(
      scope => new SpaceLock(JSON.stringify([scope.userId, scope.teamId, scope.appId]), 'tab-a', locks, hub.open())
    );
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    live(controller, space);
    await database.switchBranch(sharedBranchId);
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    const trunk = await database.currentBranch();
    expect(controller.task).toMatchObject({ branchId: trunk, nameSource: 'unnamed', saved: 0 });
    await mergedShared(space);
    await controller.refresh();
    const download = memoryDownload(space);
    let saved = false;
    exchange.mockImplementation(async (_workspace, branch, after) => {
      // 下载途中、遮罩已起：库仍停在这条分支上，一次保存照常写进它（遮罩期间本页不得名）
      if (!saved && controller.gate?.reason === 'busy') database.edit('saved-during-pull');
      saved = true;
      return download(branch, after);
    });
    await controller.pullMain();
    expect(database.branches.get(trunk)?.entries.map(entry => entry.entityId)).toEqual(['saved-during-pull']);
    await vi.waitFor(() =>
      expect(controller.task).toMatchObject({
        branchId: trunk,
        name: `${alice.email.split('@')[0]}的修改`,
        nameSource: 'system',
        saved: 1
      })
    );
    expect(controller.gate).toBeNull();
  });
  it('首次载入期间不叠遮罩：载入页已挡住页面并写明正在载入，本页的进入与另一个标签页的进入都不起遮罩（ADMIN-US-250 AC#14）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const { controller, exchange } = await setup(
      scope => new SpaceLock(JSON.stringify([scope.userId, scope.teamId, scope.appId]), 'tab-a', locks, hub.open())
    );
    vi.mocked(controller.reader.team).mockResolvedValue({
      ...teamPageOf(controller.snapshot!),
      teamId: 'other',
      name: 'Other'
    });
    const { promise: landed, resolve: land } = Promise.withResolvers<void>();
    const original = exchange.getMockImplementation()!;
    exchange.mockClear();
    exchange.mockImplementation(async (...args) => {
      await landed;
      return original(...args);
    });
    const gates: string[] = [];
    controller.addEventListener('change', () => {
      if (controller.spaceLoading && controller.gate) gates.push(controller.gate.reason);
    });
    const entering = controller.selectWorkspace({ teamId: 'other', appId: 'assets', name: 'Other' });
    await vi.waitFor(() => expect(exchange).toHaveBeenCalled());
    expect(controller.spaceLoading).toBe(true);
    hub.open().postMessage({ type: 'begin', operation: 'enter', from: 'tab-b', startedAt: Date.now() });
    await new Promise(resolve => setTimeout(resolve, 20));
    land();
    await entering;
    expect(gates).toEqual([]);
    expect(controller.gate).toBeNull();
    expect(controller.task).not.toBeNull();
  });
  it('另一个标签页拉取落地之后位置没变：本页重读任务状态，芯片的落后数与发起页一致（ADMIN-US-250 AC#3）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const name = (scope: { userId: string; teamId: string; appId: string }) =>
      JSON.stringify([scope.userId, scope.teamId, scope.appId]);
    const { controller } = await setup(scope => new SpaceLock(name(scope), 'tab-a', locks, hub.open()));
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    await controller.switchBranch('task');
    const open = controller.task!;
    expect(open.behind).toBe(0);
    // 另一个标签页的拉取：独占段里把主干版本落到本机，这条分支在账本里落后 1；结束时停在原分支
    const other = new SpaceLock(
      name({ userId: controller.user!.id, teamId: 'team', appId: 'assets' }),
      'tab-b',
      locks,
      hub.open()
    );
    await other.exclusive(
      'pull',
      async () =>
        controller.tasks.ledger.write(open.context, current => ({ ...current!, behind: current!.behind + 1 })),
      async () => open.branchId
    );
    await vi.waitFor(() => expect(controller.task?.behind).toBe(1));
    expect(controller.gate).toBeNull();
    expect(controller.task?.branchId).toBe(open.branchId);
  });
  it('另一个标签页正在推送：本页确认推送在存版本之前就按 running 拒绝，工作树里的修改原样留着、不存成版本，那一页的上传带不走它（ADMIN-US-250 AC#5）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const name = (scope: { userId: string; teamId: string; appId: string }) =>
      JSON.stringify([scope.userId, scope.teamId, scope.appId]);
    const { controller, database } = await setup(scope => new SpaceLock(name(scope), 'tab-a', locks, hub.open()));
    const send = vi.spyOn(controller.commands, 'send');
    const other = new SpaceLock(name({ userId: 'alice', teamId: 'team', appId: 'assets' }), 'tab-b', locks, hub.open());
    const held = Promise.withResolvers<void>();
    const pushing = other.push(() => held.promise);
    database.edit('推送期间乙保存的');
    const head = database.branch().head;
    const captured = await database.tree.status();
    await expect(controller.pushConfirmed('推送期间乙保存的', captured)).rejects.toMatchObject({
      code: 'running',
      message: '另一个标签页正在推送'
    });
    expect(database.branch().head).toBe(head);
    expect(await database.tree.status()).toMatchObject({ entryCount: 1 });
    expect(send).not.toHaveBeenCalled();
    held.resolve();
    await pushing;
  });
  it('另一个标签页正在推送：本页切换分支与回到「主干」都按 running 拒绝，本页仍停在原来的分支上，芯片与实体页不丢（ADMIN-US-250 AC#5）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const name = (scope: { userId: string; teamId: string; appId: string }) =>
      JSON.stringify([scope.userId, scope.teamId, scope.appId]);
    const { controller } = await setup(scope => new SpaceLock(name(scope), 'tab-a', locks, hub.open()));
    await controller.createTask('补货');
    await controller.createTask('调价');
    const open = controller.task!;
    const restock = controller.branchMenu().find(item => item.name === '补货')!;
    const other = new SpaceLock(name({ userId: 'alice', teamId: 'team', appId: 'assets' }), 'tab-b', locks, hub.open());
    const held = Promise.withResolvers<void>();
    const pushing = other.push(() => held.promise);
    await expect(controller.switchBranch(restock.id)).rejects.toMatchObject({ code: 'running' });
    expect(controller.task).toMatchObject({ context: open.context, branchId: open.branchId });
    await expect(controller.switchBranch(null)).rejects.toMatchObject({ code: 'running' });
    expect(controller.task).toMatchObject({ context: open.context, branchId: open.branchId });
    held.resolve();
    await pushing;
    await controller.switchBranch(restock.id);
    expect(controller.task?.name).toBe('补货');
  });
  it('另一个标签页推送完：本页重读这条分支，芯片的登记状态与 ↑N 跟发起页一致（ADMIN-US-250 AC#5）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const name = (scope: { userId: string; teamId: string; appId: string }) =>
      JSON.stringify([scope.userId, scope.teamId, scope.appId]);
    const { controller } = await setup(scope => new SpaceLock(name(scope), 'tab-a', locks, hub.open()));
    await controller.createTask('调价');
    const open = controller.task!;
    expect(open.registered).toBe(false);
    // 另一个标签页推送了这条分支：推送段里登记了它、云端头前进（共用的本机记录）
    const other = new SpaceLock(name({ userId: 'alice', teamId: 'team', appId: 'assets' }), 'tab-b', locks, hub.open());
    await other.push(async () =>
      controller.tasks.ledger.write(open.context, current => ({ ...current!, registered: true }))
    );
    await vi.waitFor(() => expect(controller.task?.registered).toBe(true));
    expect(controller.task?.context.taskId).toBe(open.context.taskId);
  });
  it('另一个标签页的只读独占段（更新分支的第一段）结束、位置没变：本页的撤销栈不清，照常重读这条分支；写入过的独占段结束照常清（ADMIN-US-250 撤销边界，ADMIN-US-256）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const name = (scope: { userId: string; teamId: string; appId: string }) =>
      JSON.stringify([scope.userId, scope.teamId, scope.appId]);
    const { controller, database } = await setup(scope => new SpaceLock(name(scope), 'tab-a', locks, hub.open()));
    await controller.createTask('调价');
    const open = controller.task!;
    const other = new SpaceLock(name({ userId: 'alice', teamId: 'team', appId: 'assets' }), 'tab-b', locks, hub.open());
    const refreshed = vi.spyOn(controller, 'refreshTask');
    const resets = database.sessionResets;
    // 另一个标签页点了更新分支、在冲突处理或确认框里取消：只读的第一段结束，发起页停在原位
    await other.exclusive(
      'update',
      async () => undefined,
      async () => open.branchId,
      undefined,
      false
    );
    await vi.waitFor(() => expect(refreshed).toHaveBeenCalledOnce());
    expect(database.sessionResets).toBe(resets);
    expect(controller.task?.context.taskId).toBe(open.context.taskId);
    // 写入过的独占段（第二段、拉取、切换）位置没变时照常清
    await other.exclusive(
      'update',
      async () => undefined,
      async () => open.branchId
    );
    await vi.waitFor(() => expect(database.sessionResets).toBe(resets + 1));
    expect(refreshed).toHaveBeenCalledTimes(2);
  });
  it('另一个标签页确认推送时捕获位已过期：没有存版本、没有上传，边界没推进，本页的撤销栈不清；推送成功之后才清（ADMIN-US-250 撤销边界）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const tab =
      (id: string): SpaceCoordinator =>
      scope =>
        new SpaceLock(JSON.stringify([scope.userId, scope.teamId, scope.appId]), id, locks, hub.open());
    const { controller: a, space, storage, databases, ledger, database } = await setup(tab('tab-a'));
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    const b = new CollaborationController('/test', databases.open, new TaskLedger(storage), undefined, tab('tab-b'));
    controllers.push(b);
    b.user = alice;
    b.snapshot = teamSummary(space.state, alice);
    await b.tasks.login('alice');
    vi.spyOn(b.reader, 'team').mockResolvedValue(teamPageOf(b.snapshot));
    await b.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(b.teamDatabase()).toBe(database);
    const send = vi.spyOn(a.commands, 'send').mockImplementation(async (_workspace, command) => ({
      head: command.type === 'upload' ? command.commits.at(-1)?.commitId : undefined
    }));
    // 甲打开确认条时记下捕获位；之后乙保存了一条——乙可以撤销它
    database.edit();
    const captured = await database.tree.status();
    database.edit();
    const head = database.branch().head;
    const resets = database.sessionResets;
    await expect(a.pushConfirmed('甲确认的', captured)).resolves.toBe('stale');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(database.branch().head).toBe(head);
    expect(send).not.toHaveBeenCalled();
    expect(database.sessionResets).toBe(resets);
    // 甲重新确认、推送成功：边界推进了，乙的撤销栈随之清掉
    await expect(a.pushConfirmed('甲确认的', await database.tree.status())).resolves.toBe('pushed');
    await vi.waitFor(() => expect(database.sessionResets).toBe(resets + 1));
  });
  it('本页的写入落在了别的工作分支：起 misplaced 遮罩写明哪条记录存到了哪条分支；「知道了」之后保存不回退、本页停到真实位置（ADMIN-US-250 AC#9）', async () => {
    const { controller, database } = await setup();
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    await controller.createTask('补货');
    const restock = controller.task!.branchId;
    await controller.switchBranch('task');
    expect(controller.task?.context.taskId).toBe('task');
    // 注入：另一个标签页把库切到了「补货」，本页还没跟随；本页随后的写入落在「补货」上
    await database.switchBranch(restock);
    database.edit('r1');
    await vi.waitFor(() =>
      expect(controller.gate).toEqual({
        reason: 'misplaced',
        entity: 'Item',
        record: 'r1',
        branch: '补货',
        branchId: restock
      })
    );
    await controller.resolveMisplaced();
    expect(controller.gate).toBeNull();
    expect(controller.task).toMatchObject({ branchId: restock, name: '补货', saved: 1 });
    expect(database.branch().entries.map(entry => entry.entityId)).toEqual(['r1']);
  });
  it('测试注入的直接写入：页面挂了注入对象时按实体名与字段值各写一条，返回写入前后本页记住的分支与库里的真实位置；写入落错地方时照样被事后核对发现（ADMIN-US-250 AC#9）', async () => {
    const points: Record<string, unknown> = {};
    vi.stubGlobal(testPointsKey, points);
    const { controller, database } = await setup();
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    await controller.createTask('补货');
    const restock = controller.task!.branchId;
    await controller.switchBranch('task');
    const own = controller.task!.branchId;
    const write = points['write'] as (
      entity: string,
      records: readonly Record<string, string>[]
    ) => Promise<{ ids: string[]; before: string | null; after: string | null; landed: string }>;
    const first = await write('Item', [{ name: '甲' }, { name: '乙' }]);
    expect(first.ids).toHaveLength(2);
    expect(first).toMatchObject({ before: own, after: own, landed: own });
    expect(database.branch().entries.map(entry => entry.entityId)).toEqual(first.ids);
    await vi.waitFor(() => expect(controller.task).toMatchObject({ saved: 2 }));
    // 库被另一个标签页切走之后写入：落在「补货」上，真实位置如实返回，遮罩写明
    await database.switchBranch(restock);
    const second = await write('Item', [{ name: '丙' }]);
    expect(second).toMatchObject({ before: own, landed: restock });
    await vi.waitFor(() => expect(controller.gate).toMatchObject({ reason: 'misplaced', branchId: restock }));
  });
  it('测试注入的直接写入带写入时预期的分支（根 US-333，C13）：库被切走、或经甲 → 乙 → 甲往返切换过（当前分支看似没变、激活次数变了）时整笔拒绝，什么都不写，不起遮罩；预期对得上时照常写进（ADMIN-US-250 AC#9）', async () => {
    const points: Record<string, unknown> = {};
    vi.stubGlobal(testPointsKey, points);
    const { controller, database } = await setup();
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    await controller.createTask('补货');
    const restock = controller.task!.branchId;
    await controller.switchBranch('task');
    const own = controller.task!.branchId;
    type Expectation = { branchId: string; activationRevision: number };
    const expected = points['expected'] as () => Promise<Expectation | null>;
    const write = points['write'] as (
      entity: string,
      records: readonly Record<string, string>[],
      expected?: Expectation
    ) => Promise<{ ids: string[]; landed: string; rejected: string | null }>;
    const remembered = (await expected())!;
    expect(remembered.branchId).toBe(own);
    const ok = await write('Item', [{ name: '甲' }], remembered);
    expect(ok).toMatchObject({ landed: own, rejected: null });
    // 往返切换：库回到原分支，激活次数变了
    await database.switchBranch(restock);
    const elsewhere = await write('Item', [{ name: '乙' }], remembered);
    expect(elsewhere).toMatchObject({ landed: restock, rejected: 'StaleActiveBranchError' });
    await database.switchBranch(own);
    const roundTrip = await write('Item', [{ name: '丙' }], remembered);
    expect(roundTrip).toMatchObject({ landed: own, rejected: 'StaleActiveBranchError' });
    expect(database.branch().entries.map(entry => entry.entityId)).toEqual(ok.ids);
    expect(controller.gate).toBeNull();
  });
  it('本页的写入落在主干镜像上：起本机副本需要修复的遮罩；另一个标签页转发来的写入与本页动作自己的写入不核对（ADMIN-US-250 AC#9）', async () => {
    const { controller, database } = await setup();
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    await controller.createTask('补货');
    const restock = controller.task!.branchId;
    await controller.switchBranch('task');
    const own = controller.task!.branchId;
    await database.switchBranch(restock);
    database.edit('elsewhere', 'cross-tab');
    await database.switchBranch(own);
    database.edit('here');
    await vi.waitFor(() => expect(controller.task).toMatchObject({ context: { taskId: 'task' }, saved: 1 }));
    expect(controller.gate).toBeNull();
    await database.switchBranch(sharedBranchId);
    database.edit('mirror');
    await vi.waitFor(() =>
      expect(controller.gate).toMatchObject({ reason: 'mirror-dirty', records: [{ entity: 'Item' }] })
    );
  });
  it('遮罩期间另一个标签页转发来的写入不重读：库已换到别的分支时不报「其他页面已改动这条分支」，遮罩不变（ADMIN-US-250 AC#2）', async () => {
    const { controller, database } = await setup();
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    await controller.createTask('补货');
    const restock = controller.task!.branchId;
    await controller.switchBranch('task');
    // 注入：另一个标签页切到了「补货」，本页有未保存的输入、停在 moved 遮罩上；随后转发来它在「补货」上的写入
    const gate = { reason: 'moved', from: '调价', to: '补货' } as const;
    controller.gate = gate;
    await database.switchBranch(restock);
    const view = vi.spyOn(controller.tasks, 'view');
    database.edit('elsewhere', 'cross-tab');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(view).not.toHaveBeenCalled();
    expect(controller.messageTone).not.toBe('error');
    expect(controller.gate).toBe(gate);
  });
});

describe('成员与邀请动作经平台的 RPC（ADMIN-US-245、ADMIN-US-290 阶段 M）', () => {
  const secret = 'plain-secret-token-0123456789';
  const workspace = { teamId: 'new-team', appId: 'assets', name: 'new-team' };
  const lost = () => new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试');
  /** 受邀人：还不是成员，没有工作台；记下两个本机存储的全部写入。 */
  async function invitee() {
    const { controller } = await setup();
    controller.workspace = null;
    controller.snapshot = null;
    vi.spyOn(controller.reader, 'workspaces').mockResolvedValue([workspace]);
    const writes = [vi.spyOn(localStorage, 'setItem'), vi.spyOn(sessionStorage, 'setItem')];
    /** 两个本机存储里被写入过的全部内容（键与值）。 */
    const written = () => JSON.stringify(writes.flatMap(spy => spy.mock.calls));
    return { controller, written };
  }

  it('加入：成功、被拒与结果不确定三种路径都经平台接受（团队、邀请标识与令牌），令牌不进本机存储，没有待确认记录，不经命令入口', async () => {
    const { controller, written } = await invitee();
    const command = vi.spyOn(controller.commands, 'send');
    const accept = vi.spyOn(controller.members, 'acceptInvitation');
    accept.mockRejectedValueOnce(lost());
    await expect(controller.acceptInvitation('new-team', 'assets', 'invite', secret)).rejects.toMatchObject({
      code: 'unavailable'
    });
    expect(controller.pendingRequests()).toEqual([]);
    accept.mockRejectedValueOnce(new CollaborationError('voided', '邀请已失效，请管理员重新邀请'));
    await expect(controller.acceptInvitation('new-team', 'assets', 'invite', secret)).rejects.toMatchObject({
      code: 'voided'
    });
    accept.mockResolvedValueOnce({ teamId: 'new-team', userId: 'alice' });
    await controller.acceptInvitation('new-team', 'assets', 'invite', secret);
    expect(controller.workspace).toEqual(workspace);
    expect(controller.pendingRequests()).toEqual([]);
    expect(written()).not.toContain(secret);
    expect(accept.mock.calls).toEqual(Array(3).fill(['new-team', 'invite', secret]));
    expect(command).not.toHaveBeenCalled();
  });

  it('拒绝：经平台拒绝，重试再拒一次；令牌不进本机存储；不读回执、不选工作台、不刷新团队页', async () => {
    const { controller, written } = await invitee();
    const decline = vi.spyOn(controller.members, 'declineInvitation');
    const teamReads = vi.mocked(controller.reader.team).mock.calls.length;
    decline.mockRejectedValueOnce(lost()).mockResolvedValueOnce({ invitationId: 'invite' });
    await expect(controller.declineInvitation('new-team', 'invite', secret)).rejects.toMatchObject({
      code: 'unavailable'
    });
    await controller.declineInvitation('new-team', 'invite', secret);
    expect(decline.mock.calls).toEqual(Array(2).fill(['new-team', 'invite', secret]));
    expect(controller.reader.receipt).not.toHaveBeenCalled();
    expect(vi.mocked(controller.reader.team).mock.calls).toHaveLength(teamReads);
    expect(controller.workspace).toBeNull();
    expect(controller.pendingRequests()).toEqual([]);
    expect(written()).not.toContain(secret);
  });

  it('管理员邀请：经平台邀请，交回平台生成的令牌并刷新团队页；刷新失败只提示，令牌照常交回', async () => {
    const { controller } = await setup();
    const issued = { invitationId: 'invite', version: 1, token: 'c'.repeat(64) };
    const invite = vi.spyOn(controller.members, 'invite').mockResolvedValue(issued);
    const refresh = vi.spyOn(controller, 'refresh').mockResolvedValueOnce(undefined);
    const target = {
      id: 'invite',
      email: 'b@example.test',
      permissions: rolePresets.editor,
      expiresAt: 9,
      expectedVersion: 0
    };
    await expect(controller.inviteMember(target)).resolves.toEqual(issued);
    expect(invite).toHaveBeenCalledWith('team', { ...target, permissions: [...rolePresets.editor] });
    expect(refresh).toHaveBeenCalledWith(true);
    refresh.mockRejectedValueOnce(new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试'));
    await expect(controller.inviteMember(target)).resolves.toEqual(issued);
    expect(controller.message).toBe('读取工作台数据失败，请稍后重试');
    expect(controller.pendingRequests()).toEqual([]);
  });

  it('撤销：结果不确定时重读邀请记录，已撤销且版本前进即已生效；核对不出以 uncertain 拒绝，用户按原版本重试', async () => {
    const { controller } = await setup();
    const revoke = vi.spyOn(controller.members, 'revokeInvitation').mockRejectedValue(lost());
    const invitation = (state: 'pending' | 'revoked', version: number) => ({
      id: 'invite',
      email: 'b@example.test',
      permissions: ['read' as const],
      inviterId: 'alice',
      version,
      expiresAt: 9,
      state,
      acceptedBy: null
    });
    const settled = (row: ReturnType<typeof invitation>) =>
      vi.spyOn(controller, 'refresh').mockImplementationOnce(async () => {
        controller.snapshot = { ...controller.snapshot!, invitations: [row] };
      });
    settled(invitation('revoked', 2));
    await controller.revokeInvitation('invite', 1);
    settled(invitation('pending', 1));
    await expect(controller.revokeInvitation('invite', 1)).rejects.toMatchObject({
      code: 'uncertain',
      message: '结果未确认：重新读取之后仍看不出这次修改是否已生效，可以重试'
    });
    expect(revoke.mock.calls).toEqual([
      ['team', 'invite', 1],
      ['team', 'invite', 1]
    ]);
    revoke.mockRejectedValueOnce(new CollaborationError('stale', '版本已变化，请刷新后重试'));
    await expect(controller.revokeInvitation('invite', 1)).rejects.toMatchObject({ code: 'stale' });
  });

  it('调整成员：结果不确定时重读成员表——代次前进且权限就是这次要的即已生效；代次没变是 uncertain；代次变了、权限不同是 stale', async () => {
    const { controller } = await setup();
    vi.spyOn(controller.members, 'setPermissions').mockRejectedValue(lost());
    const settled = (generation: number, permissions: Permission[]) =>
      vi.spyOn(controller, 'refresh').mockImplementationOnce(async () => {
        controller.snapshot = {
          ...controller.snapshot!,
          members: [{ id: 'bob', email: 'bob@example.test', permissions, generation, active: true }]
        };
      });
    settled(2, ['read', 'edit']);
    await controller.setMember('bob', ['edit', 'read'], 1);
    settled(1, ['read']);
    await expect(controller.setMember('bob', ['read', 'edit'], 1)).rejects.toMatchObject({ code: 'uncertain' });
    settled(2, ['read', 'comment']);
    await expect(controller.setMember('bob', ['read', 'edit'], 1)).rejects.toMatchObject({ code: 'stale' });
    // 移出：重读时他已不在有效成员里即已生效
    vi.spyOn(controller, 'refresh').mockImplementationOnce(async () => {
      controller.snapshot = { ...controller.snapshot!, members: [] };
    });
    await controller.setMember('bob', [], 1);
  });

  it('预览只带团队、邀请标识与令牌的 SHA-256 摘要，不带明文令牌；身份不满足时返回空；没有登录时拒绝', async () => {
    const { controller } = await setup();
    const preview = {
      status: 'joinable' as const,
      workbench: '资产工作台',
      inviter: 'admin@example.test',
      permissions: ['read' as const],
      expiresAt: 5000
    };
    const read = vi
      .spyOn(controller.reader, 'invitationPreview')
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce(null);
    const ticket = { teamId: 'new-team', appId: 'assets', id: 'invite', token: secret };
    expect(await controller.previewInvitation(ticket)).toEqual(preview);
    expect(await controller.previewInvitation(ticket)).toBeNull();
    const digest = await tokenDigest(secret);
    expect(read.mock.calls[0]).toEqual(['new-team', 'invite', digest]);
    expect(JSON.stringify(read.mock.calls)).not.toContain(secret);
    controller.user = null;
    await expect(controller.previewInvitation(ticket)).rejects.toMatchObject({ code: 'locked' });
  });

  it('结果不确定之后核对成员投影：这个工作台在可访问的清单里就是已加入并进入它，不在清单里返回 false 且不选工作台', async () => {
    const { controller } = await invitee();
    const listing = vi.mocked(controller.reader.workspaces);
    listing.mockResolvedValueOnce([]);
    expect(await controller.enterIfMember('new-team', 'assets')).toBe(false);
    expect(controller.workspace).toBeNull();
    listing.mockResolvedValueOnce([workspace]);
    expect(await controller.enterIfMember('new-team', 'assets')).toBe(true);
    expect(controller.workspace).toEqual(workspace);
    expect(controller.directoryLoaded).toBe(true);
    listing.mockRejectedValueOnce(new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试'));
    await expect(controller.enterIfMember('new-team', 'assets')).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('退出工作台（ADMIN-US-272）', () => {
  const team = { teamId: 'team', appId: 'assets', name: 'Team' };
  it('经平台退出（ADMIN-US-290 阶段 M），不经命令入口、不读回执、不写待确认记录；成功后按被撤权的同一套处理锁定，账号保持登录', async () => {
    const { controller } = await setup();
    const command = vi.spyOn(controller.commands, 'send');
    const send = vi.spyOn(controller.members, 'leave').mockResolvedValue({ generation: 2 });
    const lockTeam = vi.spyOn(controller, 'lockTeam');
    vi.spyOn(controller.reader, 'workspaces').mockResolvedValue([]);
    await controller.leaveWorkbench();
    expect(send).toHaveBeenCalledWith(team.teamId);
    expect(command).not.toHaveBeenCalled();
    expect(controller.reader.receipt).not.toHaveBeenCalled();
    expect(lockTeam).toHaveBeenCalledWith(true);
    expect(controller.workspace).toBeNull();
    expect(controller.user?.id).toBe('alice');
    expect(controller.pendingRequests()).toEqual([]);
  });

  it('结果不确定：重读成员投影，读不到这个工作台即已退出并锁定；仍是成员时以 uncertain 拒绝、不锁定；重试时平台以 forbidden 回答（上一次已生效）按已退出处理', async () => {
    const { controller } = await setup();
    const send = vi
      .spyOn(controller.members, 'leave')
      .mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂时不可用，请稍后重试'))
      .mockRejectedValueOnce(new CollaborationError('forbidden', '当前用户没有操作权限'));
    const listing = vi.spyOn(controller.reader, 'workspaces').mockResolvedValueOnce([team]);
    const lockTeam = vi.spyOn(controller, 'lockTeam');
    await expect(controller.leaveWorkbench()).rejects.toMatchObject({
      code: 'uncertain',
      message: '退出的结果未确认：你仍是工作台的成员，可以重试'
    });
    expect(lockTeam).not.toHaveBeenCalled();
    expect(controller.workspace).toEqual(team);
    expect(controller.pendingRequests()).toEqual([]);
    // 重试：上一次其实已生效，平台以 forbidden 回答；成员投影里已没有这个工作台，按已退出处理
    listing.mockResolvedValue([]);
    await controller.leaveWorkbench();
    expect(send.mock.calls).toEqual([['team'], ['team']]);
    expect(lockTeam).toHaveBeenCalledWith(true);
    expect(controller.workspace).toBeNull();
  });

  it('明确的拒绝（只剩本人、没有接任者）原样抛出，不重读成员投影、不锁定；离线与有未保存的输入时不发出', async () => {
    const { controller } = await setup();
    const send = vi
      .spyOn(controller.members, 'leave')
      .mockRejectedValue(
        new CollaborationError('state', '退出之后工作台里不再有管理员（六项权限俱全）：先指定一名成员接任管理员')
      );
    const listing = vi.spyOn(controller.reader, 'workspaces');
    await expect(controller.leaveWorkbench()).rejects.toMatchObject({ code: 'state' });
    expect(listing).not.toHaveBeenCalled();
    expect(controller.workspace).toEqual(team);
    send.mockClear();
    controller.online = false;
    await expect(controller.leaveWorkbench()).rejects.toMatchObject({ code: 'offline' });
    controller.online = true;
    controller.unsavedInput = true;
    await expect(controller.leaveWorkbench()).rejects.toMatchObject({ code: 'unsaved' });
    expect(send).not.toHaveBeenCalled();
  });

  it('退出在途时收到自己的撤权事件不当作被移出；同一浏览器的另一个标签页刚退出（本机记录有退出标记）时照常锁定、不报被移出', async () => {
    const { controller, revoke } = await joined();
    vi.mocked(controller.reader.workspaces).mockResolvedValue([]);
    let release: (value: { generation: number }) => void = () => undefined;
    const leave = vi
      .spyOn(controller.members, 'leave')
      .mockImplementation(() => new Promise<{ generation: number }>(resolve => (release = resolve)));
    const lockTeam = vi.spyOn(controller, 'lockTeam');
    const leaving = controller.leaveWorkbench();
    await vi.waitFor(() => expect(leave).toHaveBeenCalled());
    revoke(['alice']);
    expect(lockTeam).not.toHaveBeenCalled();
    release({ generation: 2 });
    await leaving;
    expect(lockTeam).toHaveBeenCalledTimes(1);
    expect(controller.message).not.toBe('你已不是工作台的成员，工作台里的修改已锁定');
    // 另一个标签页：本机记录里有退出的标记
    const other = await joined();
    vi.mocked(other.controller.reader.workspaces).mockResolvedValue([]);
    other.ledger.markLeft('alice');
    const otherLock = vi.spyOn(other.controller, 'lockTeam');
    other.revoke(['alice']);
    await vi.waitFor(() => expect(otherLock).toHaveBeenCalledWith(true));
    expect(other.controller.message).not.toBe('你已不是工作台的成员，工作台里的修改已锁定');
  });
});

describe('离线开工（ADMIN-US-252）', () => {
  it('恢复联网以云端确认为准（AC#9）：浏览器报告在线、会话层刷新连不上云端时保持离线，不读团队页、不查回执；连上之后读到团队页才是在线', async () => {
    const { controller, auth } = await initialized();
    vi.stubGlobal('navigator', { onLine: false });
    await controller.reconnect();
    expect(controller.online).toBe(false);
    vi.stubGlobal('navigator', { onLine: true });
    const team = vi.mocked(controller.reader.team);
    const receipt = vi.mocked(controller.reader.receipt);
    team.mockClear();
    receipt.mockClear();
    const unreachable = Object.assign(new Error('fetch failed'), { name: 'AuthRetryableFetchError' });
    auth.refreshSession.mockResolvedValueOnce({ data: { session: null }, error: unreachable });
    await controller.reconnect();
    expect(controller.online).toBe(false);
    expect(controller.user?.id).toBe('alice');
    expect(team).not.toHaveBeenCalled();
    expect(receipt).not.toHaveBeenCalled();
    // 拦截撤掉：会话刷新成功、团队页读到之后才在线
    team.mockImplementationOnce(async () => {
      expect(controller.online).toBe(true);
      return teamPageOf(controller.snapshot!);
    });
    await controller.reconnect();
    expect(team).toHaveBeenCalled();
    expect(controller.online).toBe(true);
  });

  it('离线时芯片下拉照上次在线记下的我名下云端分支列出（状态沿用，没取回的标出）；离线新建分支、在此设备已有的分支之间切换都不访问网络，没取回的要联网（AC#2）', async () => {
    const { controller, space, database, exchange } = await setup();
    space.state.tasks['cloud'] = {
      id: 'cloud',
      name: '云端的分支',
      ownerId: 'alice',
      base: root,
      head: root,
      originTaskId: null,
      succeededFrom: null,
      originBase: null,
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      pastOwners: [],
      versionAuthors: [],
      transfer: null
    };
    const send = live(controller, space);
    await controller.refresh();
    database.edit('甲的修改');
    // 断网（冷启动没有团队页）
    vi.stubGlobal('navigator', { onLine: false });
    controller.online = false;
    controller.snapshot = null;
    const team = vi.mocked(controller.reader.team);
    team.mockClear();
    exchange.mockClear();
    expect(controller.branchMenu()).toEqual([
      { id: 'cloud', name: '云端的分支', state: 'pushed', unpushed: 0, fetched: false },
      { id: 'task', name: 'Task', state: 'pushed', unpushed: 0, fetched: true }
    ]);
    await controller.createBranch('盘点', 'stay');
    const created = controller.task!.context.taskId;
    expect(controller.task).toMatchObject({ name: '盘点', registered: false, saved: 0 });
    database.edit('盘点一');
    database.edit('盘点二');
    await controller.refreshTask();
    await controller.switchBranch('task');
    expect(controller.task).toMatchObject({ context: { taskId: 'task' }, saved: 1 });
    await controller.switchBranch(created);
    expect(controller.task).toMatchObject({ context: { taskId: created }, saved: 2 });
    await controller.switchBranch(null);
    expect(controller.task).toMatchObject({ nameSource: 'unnamed', saved: 0 });
    await expect(controller.switchBranch('cloud')).rejects.toMatchObject({ code: 'offline' });
    // 与云端分支重名照样拦下（名称取上次在线记下的）
    await expect(controller.createBranch('云端的分支', 'stay')).rejects.toMatchObject({ code: 'conflict' });
    expect(controller.branchMenu().map(item => [item.name, item.unpushed])).toEqual([
      ['盘点', 2],
      ['云端的分支', 0],
      ['Task', 1]
    ]);
    expect(team).not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('离线时此设备上已锁定的分支（退出账号时锁定、还没联网重新验证）在下拉里标为已锁定；点它以 offline 拦下：当前分支不关、不锁工作台，别的分支照常可开（AC#2）', async () => {
    const { controller, ledger } = await setup();
    await controller.createBranch('盘点', 'stay');
    const created = controller.task!.context.taskId;
    // Task 是退出时锁上、还没联网重新验证的分支（联网读到团队页之前；读到之后整个工作台一起解锁，见「会话失效时锁上的分支记录」）
    ledger.write(aliceTask, entry => ({ ...entry!, locked: true }));
    vi.stubGlobal('navigator', { onLine: false });
    controller.online = false;
    controller.snapshot = null;
    expect(controller.branchMenu()).toEqual([
      { id: created, name: '盘点', state: 'local', unpushed: 0, fetched: true },
      { id: 'task', name: 'Task', state: 'pushed', unpushed: 0, fetched: true, locked: true }
    ]);
    const lockTeam = vi.spyOn(controller, 'lockTeam');
    const error = await controller.switchBranch('task').then(
      () => undefined,
      (reason: unknown) => reason
    );
    expect(error).toMatchObject({ code: 'offline', message: '需要联网重新验证身份后才能打开这条分支' });
    await controller.failure(error);
    expect(lockTeam).not.toHaveBeenCalled();
    expect(controller.workspace).not.toBeNull();
    expect(controller.task).toMatchObject({ context: { taskId: created }, name: '盘点' });
    expect(ledger.read({ ...aliceTask, taskId: created })).toMatchObject({ locked: false });
    await controller.switchBranch(null);
    await controller.switchBranch(created);
    expect(controller.task).toMatchObject({ context: { taskId: created } });
  });

  it('离线冷启动进入工作台之后恢复联网：读到团队页即加入工作台的实时频道，再次恢复联网不重复加入（AC#3、AC#4）', async () => {
    const { controller, storage, databases, ledger } = await initialized();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    ledger.rememberWorkbench('alice', { teamId: 'team', appId: 'assets', name: 'Team' });
    const snapshot = controller.snapshot!;
    controller.dispose();
    vi.stubGlobal('navigator', { onLine: false });
    const cold = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(cold);
    await cold.initialize();
    await cold.enterSpaceOffline({ teamId: 'team', appId: 'assets' });
    const client = vi.mocked(createClient).mock.results.at(-1)!.value as { channel: ReturnType<typeof vi.fn> };
    client.channel.mockClear();
    vi.stubGlobal('navigator', { onLine: true });
    vi.spyOn(cold.reader, 'team').mockResolvedValue(teamPageOf(snapshot));
    vi.spyOn(cold.reader, 'workspaces').mockResolvedValue([{ teamId: 'team', appId: 'assets', name: 'Team' }]);
    await cold.reconnect();
    expect(cold.online).toBe(true);
    expect(client.channel).toHaveBeenCalledTimes(1);
    expect(client.channel).toHaveBeenCalledWith('rx:team:team', expect.anything());
    await cold.reconnect();
    expect(client.channel).toHaveBeenCalledTimes(1);
  });

  it('离线进入工作台还没完成时网络就回来了：进入完成后读团队页、加入实时频道，不停在没有团队页、没有实时通知的在线状态（AC#3、AC#4）', async () => {
    const { controller, storage, databases, ledger } = await initialized();
    ledger.markSpaceLoaded({ userId: 'alice', teamId: 'team', appId: 'assets' });
    ledger.rememberWorkbench('alice', { teamId: 'team', appId: 'assets', name: 'Team' });
    const snapshot = controller.snapshot!;
    controller.dispose();
    vi.stubGlobal('navigator', { onLine: false });
    const cold = new CollaborationController('/test', databases.open, new TaskLedger(storage));
    controllers.push(cold);
    await cold.initialize();
    const client = vi.mocked(createClient).mock.results.at(-1)!.value as { channel: ReturnType<typeof vi.fn> };
    client.channel.mockClear();
    // 打开团队库（排在另一个标签页的空间锁后面、打开 OPFS 库）期间网络回来了：这时还没有工作台，恢复联网读不了团队页
    const opening = Promise.withResolvers<void>();
    const enterSpace = cold.tasks.enterSpace.bind(cold.tasks);
    vi.spyOn(cold.tasks, 'enterSpace').mockImplementationOnce(async (...args) => {
      await opening.promise;
      return enterSpace(...args);
    });
    const team = vi.spyOn(cold.reader, 'team').mockResolvedValue(teamPageOf(snapshot));
    vi.spyOn(cold.reader, 'workspaces').mockResolvedValue([{ teamId: 'team', appId: 'assets', name: 'Team' }]);
    const entering = cold.enterSpaceOffline({ teamId: 'team', appId: 'assets' });
    vi.stubGlobal('navigator', { onLine: true });
    await cold.reconnect();
    expect(cold.online).toBe(true);
    expect(cold.workspace).toBeNull();
    expect(team).not.toHaveBeenCalled();
    opening.resolve();
    await entering;
    expect(cold.workspace).toMatchObject({ teamId: 'team', appId: 'assets' });
    expect(team).toHaveBeenCalled();
    expect(cold.snapshot).not.toBeNull();
    expect(client.channel).toHaveBeenCalledExactlyOnceWith('rx:team:team', expect.anything());
    expect(cold.task).not.toBeNull();
  });
});

describe('本机副本自检与修复（ADMIN-US-236）', () => {
  const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
  const order = ['AssetCategory', 'Asset', 'AssetEvent'];
  /** 注入：主干镜像上被写进两条分类（切换窗口里的保存），库回到原来的分支。 */
  async function writeOnMirror(database: MemoryTeamDatabase, back = true) {
    const here = await database.currentBranch();
    await database.switchBranch(sharedBranchId);
    await database.writeChanges(
      [
        { operation: 'insert', entity: 'AssetCategory', id: 'm1', fields: { name: '甲', description: null } },
        { operation: 'insert', entity: 'AssetCategory', id: 'm2', fields: { name: '乙', description: null } }
      ],
      order
    );
    if (back) await database.switchBranch(here);
  }
  const page = (commits: CommitSummary[], nextBefore: string | null = null): CommitPage => ({ commits, nextBefore });
  const commit = (id: string, parent: string | null): CommitSummary => ({
    id,
    parentIds: parent === null ? [] : [parent],
    kind: 'merge',
    authorId: null,
    message: id,
    createdAt: '2026-12-01T00:00:00.000Z'
  });

  it('版本图损坏（平台异常，带分支与版本）：提示是可读的原文、不显示英文与技术详情，登记一条拦当前分支的重新载入条目', async () => {
    const { controller, ledger } = await setup();
    ledger.write(aliceTask, current => ({ ...current!, unpushed: 2 }));
    const branchId = controller.task!.branchId;
    const corrupted = Object.assign(new Error(`Commit graph of branch '${branchId}' is corrupted at commit 'c9'`), {
      code: 'commit_graph_corrupted',
      branchId,
      commitId: 'c9'
    });
    await controller.failure(corrupted);
    expect(controller.message).toBe('本机副本与云端对不上，需要重新载入');
    expect(controller.messageTone).toBe('error');
    expect(controller.messageDetail).toBeNull();
    const [report] = controller.takeLocalCopyReports();
    expect(report).toMatchObject({
      type: 'found',
      item: {
        id: 'local-copy:reload',
        kind: 'local-copy',
        subkind: 'reload',
        branchId: 'task',
        branchName: 'Task',
        blocks: true,
        values: { v0: 2, v1: 'Task' },
        details: [
          { label: '错误码', value: 'commit_graph_corrupted' },
          { label: '分支', value: branchId },
          { label: '版本', value: 'c9' }
        ]
      }
    });
    expect(JSON.stringify(report)).not.toContain('Commit graph');
    expect(controller.takeLocalCopyReports()).toEqual([]);
  });

  it('↓N：本机主干头不在云端主干的第一父链上时为未知并登记重新载入；只是本页的团队页落后于本机时主干部分为 0、不登记', async () => {
    const { controller } = await setup();
    controller.tasks.ledger.setMainHead(scope, 'local');
    controller.snapshot = { ...controller.snapshot!, head: 'cloud' };
    const history = vi.spyOn(controller.reader, 'history');
    // 云端主干头走到根也没遇到本机主干头；本机主干头云端不认识（反向读到空页）
    history.mockImplementation(async (_workspace, range) =>
      range.head === 'cloud' ? page([commit('cloud', 'r0'), commit('r0', null)]) : page([])
    );
    expect(await controller.pendingPull()).toBeNull();
    expect(controller.takeLocalCopyReports()).toMatchObject([
      {
        type: 'found',
        item: {
          id: 'local-copy:reload',
          blocks: false,
          details: [
            { label: '错误码', value: 'main-off-chain' },
            { label: '版本', value: 'local' }
          ]
        }
      }
    ]);
    // 另一个标签页刚拉取过：本机主干头在云端主干头之后（反向走到了云端主干头）
    history.mockImplementation(async (_workspace, range) =>
      range.head === 'cloud' ? page([commit('cloud', 'r0'), commit('r0', null)]) : page([commit('local', 'cloud')])
    );
    expect(await controller.pendingPull()).toBe(0);
    // 一页没读完：不下结论，照常按读到的数
    history.mockImplementation(async () => page([commit('cloud', 'r0')], 'cloud'));
    expect(await controller.pendingPull()).toBe(1);
    expect(controller.takeLocalCopyReports()).toEqual([]);
  });

  it('拉取时主干镜像有本机修改：起 mirror-dirty 遮罩，列出两条记录的显示名、不带错误码；失败处理登记误写条目', async () => {
    const { controller, database } = await setup();
    await controller.loadSchema();
    await writeOnMirror(database);
    const error = await controller.pullMain().catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'local-copy', details: { subkind: 'mirror' } });
    expect(controller.gate).toEqual({
      reason: 'mirror-dirty',
      records: [
        { entity: 'AssetCategory', name: '甲' },
        { entity: 'AssetCategory', name: '乙' }
      ]
    });
    expect(await database.currentBranch()).toBe(sharedBranchId);
    await controller.failure(error);
    expect(controller.message).toBe('本机副本需要修复，修改没有丢');
    expect(controller.takeLocalCopyReports()).toMatchObject([
      { type: 'found', item: { id: 'local-copy:mirror', values: { v0: 2 }, actions: [{ id: 'move-mirror' }] } }
    ]);
  });

  it('测试注入的主干镜像误写（write-mirror）：拉取停在落地注入点时写到主干镜像上、库回到本页的分支；放行之后拉取的自检拦下，停到镜像上起 mirror-dirty 遮罩（拉取不再切到镜像之后浏览器用例造误写的办法，US-332）', async () => {
    let release: () => void = () => undefined;
    const landing = new Promise<void>(resolve => (release = resolve));
    let reached = false;
    const points: Record<string, unknown> = {
      'pull-landing': () => {
        reached = true;
        return landing;
      }
    };
    vi.stubGlobal(testPointsKey, points);
    const { controller, database } = await setup();
    await controller.loadSchema();
    const here = await database.currentBranch();
    const writeMirror = points['write-mirror'] as (
      entity: string,
      records: readonly Record<string, string>[],
      stay: boolean
    ) => Promise<string[]>;
    const pulled = controller.pullMain().catch((reason: unknown) => reason);
    await vi.waitFor(() => expect(reached).toBe(true));
    // 拉取停在落地注入点：库还在本页的分支上（落地不切到主干镜像）
    expect(await database.currentBranch()).toBe(here);
    const ids = await writeMirror('AssetCategory', [{ name: '甲' }, { name: '乙' }], false);
    expect(ids).toHaveLength(2);
    expect(await database.currentBranch()).toBe(here);
    expect(database.branches.get(sharedBranchId)?.entries.map(entry => entry.entityId)).toEqual(ids);
    release();
    expect(await pulled).toMatchObject({ code: 'local-copy', details: { subkind: 'mirror', entryCount: 2 } });
    expect(controller.gate).toMatchObject({ reason: 'mirror-dirty' });
    expect(await database.currentBranch()).toBe(sharedBranchId);
  });

  it('主干镜像写入触发的遮罩在清单读取在途时等它读完再取名：冷窗口不冻结回退名', async () => {
    const { controller, database, storage } = await setup();
    // 全新页面的冷窗口：清掉落盘清单与内存缓存（版本号保留），清单读取换成可控挂起
    storage.removeItem(`admin-collaboration-schema-v1:${JSON.stringify([alice.id, 'team', 'assets', 1])}`);
    (controller as unknown as { schemas: { reset(): void } }).schemas.reset();
    let release!: (value: typeof assetSchema) => void;
    vi.spyOn(controller.reader, 'schema').mockImplementation(
      () => new Promise<typeof assetSchema>(resolve => (release = resolve))
    );
    await database.switchBranch(sharedBranchId);
    // 字段顺序照真实记录：createdAt 在前、标题字段在后。没按清单取名时回退到第一个非空字段（时间戳）
    await database.writeChanges(
      [
        {
          operation: 'insert',
          entity: 'AssetCategory',
          id: 'm1',
          fields: { createdAt: '2026-12-08T00:00:00.000Z', name: '甲' }
        }
      ],
      order
    );
    // 清单读取还在途时遮罩不能拿回退名冻结；读取开始后放行，遮罩按标题字段取名
    await vi.waitFor(() => {
      if (typeof release === 'function') release(assetSchema);
      expect(controller.gate).toEqual({
        reason: 'mirror-dirty',
        records: [{ entity: 'AssetCategory', name: '甲' }]
      });
    });
  });

  it('本页的写入落在主干镜像上、进入时位置自检拦下：都起带记录名的 mirror-dirty 遮罩并登记误写条目', async () => {
    const { controller, database, storage, space, ledger } = await setup();
    ledger.markSpaceLoaded(scope);
    await controller.loadSchema();
    await database.switchBranch(sharedBranchId);
    database.edit('stray');
    await vi.waitFor(() =>
      expect(controller.gate).toMatchObject({ reason: 'mirror-dirty', records: [{ entity: 'Item' }] })
    );
    expect(controller.takeLocalCopyReports()).toMatchObject([{ type: 'found', item: { id: 'local-copy:mirror' } }]);
    // 另一个页面进入同一工作台：位置自检拦下，没有打开的分支
    const other = new CollaborationController(
      '/test',
      async () => database,
      new TaskLedger(storage),
      undefined,
      undefined,
      memoryRepairStore()
    );
    controllers.push(other);
    other.user = alice;
    other.snapshot = teamSummary(space.state, alice);
    await other.tasks.login('alice');
    vi.spyOn(other.reader, 'team').mockResolvedValue(teamPageOf(other.snapshot));
    const schemaSpy = vi.spyOn(other.reader, 'schema').mockResolvedValue(assetSchema);
    schemaSpy.mockClear();
    await expect(other.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' })).rejects.toMatchObject({
      code: 'mirror-dirty'
    });
    expect(other.task).toBeNull();
    expect(other.gate).toMatchObject({
      reason: 'mirror-dirty',
      records: [{ entity: 'Item', name: expect.stringContaining('stray') }]
    });
    expect(other.takeLocalCopyReports()).toMatchObject([{ type: 'found', item: { values: { v0: 1 } } }]);
  });

  it('搬到新分支：遮罩撤掉、回到打开着的分支，新分支在本机记录里，登记条目已解决；没有修复包存储时停用并写明原因', async () => {
    const { controller, database, ledger } = await setup();
    await controller.loadSchema();
    database.edit('mine');
    await writeOnMirror(database);
    await controller.pullMain().catch((error: unknown) => controller.failure(error));
    controller.takeLocalCopyReports();
    const moved = await controller.moveMirror('找回 12月3日 10:00');
    expect(moved).toMatchObject({ count: 2, name: '找回 12月3日 10:00' });
    expect(controller.gate).toBeNull();
    expect(controller.task).toMatchObject({ context: { taskId: 'task' }, saved: 1 });
    expect(ledger.list('alice').map(entry => entry.name)).toContain('找回 12月3日 10:00');
    expect(database.branches.get(sharedBranchId)!.entries).toEqual([]);
    expect(controller.takeLocalCopyReports()).toEqual([{ type: 'resolved', id: 'local-copy:mirror' }]);
    const bare = new CollaborationController('/test', async () => database, ledger, undefined, undefined, null);
    controllers.push(bare);
    bare.user = alice;
    bare.workspace = { teamId: 'team', appId: 'assets', name: 'Team' };
    await expect(bare.moveMirror('找回')).rejects.toMatchObject({
      code: 'unsupported',
      message: '此浏览器不能保存修复进度，无法修复本机副本'
    });
  });

  it('另一个标签页搬到新分支：本页（进入时被位置自检拦下、没有打开的分支）遮罩期间排队，轮到之后不刷新即重开，两页都回到拉取前的位置', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const tab =
      (id: string): SpaceCoordinator =>
      space =>
        new SpaceLock(JSON.stringify([space.userId, space.teamId, space.appId]), id, locks, hub.open());
    const { controller: a, space, storage, databases, ledger, database } = await setup(tab('tab-a'));
    ledger.markSpaceLoaded(scope);
    await a.loadSchema();
    // 注入：上一次拉取被一次保存打断后页面关了——库停在写脏的主干镜像上，拉取前的位置还记着
    ledger.setPullOrigin(scope, a.task!.branchId);
    await writeOnMirror(database, false);
    const repairs = memoryRepairStore();
    const b = new CollaborationController(
      '/test',
      databases.open,
      new TaskLedger(storage),
      undefined,
      tab('tab-b'),
      repairs
    );
    controllers.push(b);
    b.user = alice;
    b.snapshot = teamSummary(space.state, alice);
    await b.tasks.login('alice');
    vi.spyOn(b.reader, 'team').mockResolvedValue(teamPageOf(b.snapshot));
    await expect(b.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' })).rejects.toMatchObject({
      code: 'mirror-dirty'
    });
    expect(b.gate).toMatchObject({ reason: 'mirror-dirty' });
    expect(b.task).toBeNull();
    // 甲跟随乙的进入：同样被位置自检拦在镜像上
    await vi.waitFor(() => expect([a.gate?.reason, a.task]).toEqual(['mirror-dirty', null]));
    const gates: string[] = [];
    b.addEventListener('change', () => b.gate && gates.push(b.gate.reason));
    await a.moveMirror('找回');
    await vi.waitFor(() => expect(b.task?.context.taskId).toBe('task'));
    expect(gates).toContain('busy');
    expect(b.gate).toBeNull();
    expect(a.task?.context.taskId).toBe('task');
  });

  it('另一个标签页搬到新分支时本页的团队页还没读到（本机副本路径）：不因没读到而当作没有编辑权，照样回到拉取前的位置', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const tab =
      (id: string): SpaceCoordinator =>
      space =>
        new SpaceLock(JSON.stringify([space.userId, space.teamId, space.appId]), id, locks, hub.open());
    const { controller: a, space, storage, databases, ledger, database } = await setup(tab('tab-a'));
    ledger.markSpaceLoaded(scope);
    await a.loadSchema();
    // 注入：上一次拉取被一次保存打断后页面关了——库停在写脏的主干镜像上，拉取前的位置还记着
    ledger.setPullOrigin(scope, a.task!.branchId);
    await writeOnMirror(database, false);
    const repairs = memoryRepairStore();
    const b = new CollaborationController(
      '/test',
      databases.open,
      new TaskLedger(storage),
      undefined,
      tab('tab-b'),
      repairs
    );
    controllers.push(b);
    b.user = alice;
    b.snapshot = teamSummary(space.state, alice);
    await b.tasks.login('alice');
    vi.spyOn(b.reader, 'team').mockResolvedValue(teamPageOf(b.snapshot));
    await expect(b.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' })).rejects.toMatchObject({
      code: 'mirror-dirty'
    });
    expect(b.gate).toMatchObject({ reason: 'mirror-dirty' });
    expect(b.task).toBeNull();
    await vi.waitFor(() => expect([a.gate?.reason, a.task]).toEqual(['mirror-dirty', null]));
    // 乙页的团队页此刻还没读到（打开本机副本后团队页在后台读，遮罩期间还没回来）
    b.snapshot = null;
    await a.moveMirror('找回');
    await vi.waitFor(() => expect(b.task?.context.taskId).toBe('task'));
    expect(b.task?.nameSource).toBe('user');
    expect(b.gate).toBeNull();
    expect(a.task?.context.taskId).toBe('task');
  });

  it('两个标签页都被拦在主干镜像上、第三个标签页进入：被拦下的两页不随它重新定位置，遮罩照旧，不互相关库重开', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const tab =
      (id: string): SpaceCoordinator =>
      space =>
        new SpaceLock(JSON.stringify([space.userId, space.teamId, space.appId]), id, locks, hub.open());
    const { controller: a, space, storage, databases, ledger, database } = await setup(tab('tab-a'));
    ledger.markSpaceLoaded(scope);
    await a.loadSchema();
    await writeOnMirror(database, false);
    const enter = async (id: string) => {
      const page = new CollaborationController(
        '/test',
        databases.open,
        new TaskLedger(storage),
        undefined,
        tab(id),
        memoryRepairStore()
      );
      controllers.push(page);
      page.user = alice;
      page.snapshot = teamSummary(space.state, alice);
      await page.tasks.login('alice');
      vi.spyOn(page.reader, 'team').mockResolvedValue(teamPageOf(page.snapshot));
      await expect(page.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' })).rejects.toMatchObject({
        code: 'mirror-dirty'
      });
      return page;
    };
    const b = await enter('tab-b');
    const stranded = () => [a.gate?.reason, a.task, b.gate?.reason, b.task];
    await vi.waitFor(() => expect(stranded()).toEqual(['mirror-dirty', null, 'mirror-dirty', null]));
    // 数之后的重新定位置；无休止时第 10 次起拒绝，测试才停得下来
    const relocations = [a, b].map(page => {
      const locate = page.tasks.locate.bind(page.tasks);
      let calls = 0;
      vi.spyOn(page.tasks, 'locate').mockImplementation(async (...args) => {
        if (++calls >= 10) throw new Error('重新定位置停不下来');
        return locate(...args);
      });
      return () => calls;
    });
    await enter('tab-c');
    await vi.waitFor(() => expect(stranded()).toEqual(['mirror-dirty', null, 'mirror-dirty', null]));
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(relocations.map(count => count())).toEqual([0, 0]);
    expect(stranded()).toEqual(['mirror-dirty', null, 'mirror-dirty', null]);
    expect(a.gate).toMatchObject({ records: [{ name: '甲' }, { name: '乙' }] });
  });

  it('刷新后进入时被位置自检拦下的页面搬到新分支：回到拉取前的分支（身份已联网确认，不要求本会话打开过它）', async () => {
    const { controller, space, storage, databases, ledger, database } = await setup();
    ledger.markSpaceLoaded(scope);
    await controller.loadSchema();
    ledger.setPullOrigin(scope, controller.task!.branchId);
    await writeOnMirror(database, false);
    // 刷新：新页面联网进入同一工作台，本会话还没打开过任何分支
    controllers.splice(controllers.indexOf(controller), 1);
    controller.dispose();
    const fresh = new CollaborationController(
      '/test',
      databases.open,
      new TaskLedger(storage),
      undefined,
      undefined,
      memoryRepairStore()
    );
    controllers.push(fresh);
    fresh.user = alice;
    fresh.snapshot = teamSummary(space.state, alice);
    await fresh.tasks.login('alice');
    vi.spyOn(fresh.reader, 'team').mockResolvedValue(teamPageOf(fresh.snapshot));
    vi.spyOn(fresh.reader, 'schema').mockResolvedValue(assetSchema);
    await expect(fresh.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' })).rejects.toMatchObject({
      code: 'mirror-dirty'
    });
    expect(fresh.task).toBeNull();
    const moved = await fresh.moveMirror('找回');
    expect(moved.view).toMatchObject({ name: 'Task', context: { taskId: 'task' } });
    expect(fresh.task?.context.taskId).toBe('task');
    expect(fresh.tasks.ledger.pullOrigin(scope)).toBeNull();
    expect(fresh.tasks.ledger.list('alice').map(entry => entry.name)).toEqual(expect.arrayContaining(['Task', '找回']));
  });

  /**
   * 「搬到新分支」在刷新前被打断：进入时被位置自检拦下的页面点了搬动，新分支已写入、修复包记到 `written`，放弃主干镜像这一步永远不结束
   * （像页面被关掉一样）。交回在同一份本机记录、本机库与修复包上重开页面的办法。
   */
  async function interruptedMove() {
    const { controller, space, storage, databases, ledger, database } = await setup();
    ledger.markSpaceLoaded(scope);
    await controller.loadSchema();
    ledger.setPullOrigin(scope, controller.task!.branchId);
    await writeOnMirror(database, false);
    controllers.splice(controllers.indexOf(controller), 1);
    controller.dispose();
    const repairs = memoryRepairStore();
    const workbench = { teamId: 'team', appId: 'assets', name: 'Team' };
    const page = async () => {
      const fresh = new CollaborationController(
        '/test',
        databases.open,
        new TaskLedger(storage),
        undefined,
        undefined,
        repairs
      );
      controllers.push(fresh);
      fresh.user = alice;
      fresh.snapshot = teamSummary(space.state, alice);
      await fresh.tasks.login('alice');
      vi.spyOn(fresh.reader, 'team').mockResolvedValue(teamPageOf(fresh.snapshot));
      vi.spyOn(fresh.reader, 'schema').mockResolvedValue(assetSchema);
      return fresh;
    };
    const first = await page();
    await expect(first.selectWorkspace(workbench)).rejects.toMatchObject({ code: 'mirror-dirty' });
    expect(first.takeLocalCopyReports()).toMatchObject([{ type: 'found', item: { id: 'local-copy:mirror' } }]);
    const discard = vi.spyOn(database.tree, 'discard').mockReturnValue(new Promise(() => undefined));
    void first.moveMirror('找回');
    await vi.waitFor(() => expect(discard).toHaveBeenCalled());
    discard.mockRestore();
    expect(await repairs.get(scope)).toMatchObject({ kind: 'mirror', step: 'written' });
    controllers.splice(controllers.indexOf(first), 1);
    first.dispose();
    return { page, repairs, database, workbench };
  }

  it('「搬到新分支」在刷新前被打断、进入时续做完：误写条目已解决的登记排上，回到拉取前的分支；再进入不再登记', async () => {
    const { page, repairs, database, workbench } = await interruptedMove();
    const second = await page();
    await second.selectWorkspace(workbench);
    expect(second.gate).toBeNull();
    expect(second.task?.context.taskId).toBe('task');
    expect(await repairs.get(scope)).toBeUndefined();
    expect(database.branches.get(sharedBranchId)!.entries).toEqual([]);
    // 内核据此撤下落盘的误写条目，拉取随之恢复（`sync-workbench.ts` 的 `#attendLocalCopy` 之外的另一条路）
    expect(second.takeLocalCopyReports()).toEqual([{ type: 'resolved', id: 'local-copy:mirror' }]);
    await second.selectWorkspace(workbench);
    expect(second.takeLocalCopyReports()).toEqual([]);
  });

  it('续做完之后这次定位置又出错：误写条目已解决的登记照样排上，不丢', async () => {
    const { page, workbench } = await interruptedMove();
    const second = await page();
    vi.spyOn(second.tasks.ledger, 'restoring').mockImplementationOnce(() => {
      throw new Error('本机记录读不出');
    });
    await expect(second.selectWorkspace(workbench)).rejects.toThrow('本机记录读不出');
    expect(second.takeLocalCopyReports()).toEqual([{ type: 'resolved', id: 'local-copy:mirror' }]);
  });

  it('续做完时本页已换到别的工作台：登记不排到那个工作台上，留到下次进入这个工作台', async () => {
    const { page, workbench } = await interruptedMove();
    const second = await page();
    const locate = second.tasks.locate.bind(second.tasks);
    vi.spyOn(second.tasks, 'locate').mockImplementationOnce(async (...args) => {
      const view = await locate(...args);
      second.workspace = { teamId: 'elsewhere', appId: 'assets', name: 'Elsewhere' };
      return view;
    });
    await second.selectWorkspace(workbench).catch(() => undefined);
    expect(second.takeLocalCopyReports()).toEqual([]);
    expect(second.tasks.takeSettledMirrorMove(scope)).toBe(true);
  });

  it('进入时没续做成（读修复包出错）、随后「搬到新分支」自己续做完而按主干镜像已干净拒绝：重新定位置回到拉取前的分支，误写条目已解决的登记排上', async () => {
    const { page, repairs, database, workbench } = await interruptedMove();
    const second = await page();
    vi.spyOn(repairs, 'get').mockRejectedValueOnce(new Error('读不到修复包'));
    await expect(second.selectWorkspace(workbench)).rejects.toThrow('读不到修复包');
    expect(second.takeLocalCopyReports()).toEqual([]);
    await expect(second.moveMirror('找回')).rejects.toMatchObject({
      code: 'stale',
      message: '主干镜像上已没有要搬的修改'
    });
    expect(second.task?.context.taskId).toBe('task');
    expect(database.branches.get(sharedBranchId)!.entries).toEqual([]);
    // 直接调控制器（遮罩上的「搬到新分支」也是这样）不经内核，内核只在需要处理条目上的这条拒绝时撤下条目：由控制器登记
    expect(second.takeLocalCopyReports()).toEqual([{ type: 'resolved', id: 'local-copy:mirror' }]);
  });

  it('离线进入时续做完中断的搬动、随后定位置出错（停到的「找回」离线打不开）：误写条目已解决的登记照样排上，不等之后联网进入或重新定位置', async () => {
    const { page, repairs, database, workbench } = await interruptedMove();
    vi.stubGlobal('navigator', { onLine: false });
    const second = await page();
    // 身份没联网确认过：拉取前的「Task」本会话没打开过、这里也没有「主干」位置，续做停到新分支「找回」，离线打不开
    await expect(second.enterSpaceOffline(workbench)).rejects.toMatchObject({ code: 'locked' });
    expect(await repairs.get(scope)).toBeUndefined();
    expect(database.branches.get(sharedBranchId)!.entries).toEqual([]);
    expect(second.takeLocalCopyReports()).toEqual([{ type: 'resolved', id: 'local-copy:mirror' }]);
  });

  it('搬到新分支全程不下载：联网与离线各搬一次，都不读下发接口', async () => {
    const { controller, database, exchange } = await setup();
    await controller.loadSchema();
    await writeOnMirror(database);
    await controller.pullMain().catch((error: unknown) => controller.failure(error));
    exchange.mockClear();
    await controller.moveMirror('找回 联网');
    expect(exchange).not.toHaveBeenCalled();
    // 离线：同样的误写再来一次
    vi.stubGlobal('navigator', { onLine: false });
    controller.online = false;
    await writeOnMirror(database);
    const moved = await controller.moveMirror('找回 离线');
    expect(moved).toMatchObject({ count: 2, name: '找回 离线', view: { context: { taskId: 'task' } } });
    expect(exchange).not.toHaveBeenCalled();
    expect(database.branches.get(sharedBranchId)!.entries).toEqual([]);
  });
});

describe('更新分支的控制器入口（ADMIN-US-256 步骤二、四）', () => {
  const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
  /** 更新计划的替身：控制器只核对入口与转交，三方内容不参与判定。 */
  const plan = (kind: UpdatePlan['kind']): UpdatePlan => ({
    kind,
    taskId: 'task',
    name: 'Task',
    base: root,
    newBase: 'main-2',
    expectedHead: root,
    mainVersions: 2,
    fetched: null,
    offline: false,
    records: { base: {}, source: {}, target: {} },
    current: {},
    touched: [],
    mine: [],
    conflicts: [],
    empty: false,
    signature: { branchHead: root, workingTree: 0, mainHead: 'main-2' },
    unpushed: 1,
    pushedVersions: 2
  });

  it('第一段的拦截：有未保存的输入、这条分支有会拦同分支命令的待确认请求、已推送的分支离线都不进独占段；仅在此设备的分支离线照常，不取回主干（AC#6）', async () => {
    const { controller, ledger } = await setup();
    const prepare = vi.spyOn(controller.tasks, 'prepareUpdate').mockResolvedValue(plan('pushed'));
    expect(controller.task).toMatchObject({ registered: true });
    controller.unsavedInput = true;
    await expect(controller.prepareUpdate()).rejects.toMatchObject({ code: 'unsaved' });
    controller.unsavedInput = false;
    ledger.writePending(scope, {
      operationId: 'op-upload',
      type: 'upload',
      branchId: 'task',
      branchName: 'Task',
      createdAt: Date.now(),
      command: null,
      range: { expectedHead: root, head: 'local-1' },
      code: 'unavailable',
      missing: false
    });
    // D-29：待确认请求不拦，先按原幂等键核对；核对因网络失败做不成时这次更新按网络失败处理，不进独占段、记录还在
    vi.mocked(controller.reader.receipt).mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.prepareUpdate()).rejects.toMatchObject({ code: 'unreachable' });
    expect(ledger.pendingRequests(scope)).toHaveLength(1);
    ledger.removePending(scope, 'op-upload');
    controller.online = false;
    await expect(controller.prepareUpdate()).rejects.toMatchObject({ code: 'offline' });
    expect(prepare).not.toHaveBeenCalled();
    controller.task = { ...controller.task!, registered: false };
    await controller.prepareUpdate();
    expect(prepare).toHaveBeenCalledWith(aliceTask, { download: null, schema: assetSchema });
    controller.online = true;
    await controller.prepareUpdate();
    expect(prepare.mock.calls[1][1].download).toEqual(expect.any(Function));
  });

  it('入口经功能权限表的「更新分支」一行判定（C08）：没有编辑权时两段都以 forbidden 拒绝，不进独占段（AC#8）', async () => {
    const { controller, database } = await setup();
    const feature = vi.spyOn(controller, 'feature');
    const prepare = vi.spyOn(controller.tasks, 'prepareUpdate').mockResolvedValue(plan('pushed'));
    const apply = vi.spyOn(controller.tasks, 'applyUpdate');
    database.grants = ['read', 'comment', 'review'];
    await expect(controller.prepareUpdate()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(controller.applyUpdate(plan('pushed'), [])).rejects.toMatchObject({ code: 'forbidden' });
    expect(feature).toHaveBeenCalledWith('update-branch');
    expect(feature).not.toHaveBeenCalledWith('push');
    expect(prepare).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });

  it('接替登记经命令队列发出：先按原幂等键查回执；被接受交回接替分支的头；结果不确定时待确认记录只存幂等键、新分支标识与版本范围；明确拒绝不留记录（AC#5）', async () => {
    const { controller, ledger } = await setup();
    const sent: unknown[] = [];
    const command = {
      type: 'succeed' as const,
      id: 'successor',
      taskId: 'task',
      expectedHead: root,
      base: 'main-2',
      commits: [{ commitId: 'c1' }] as never
    };
    vi.spyOn(controller.tasks, 'applyUpdate').mockImplementation(async (_context, _plan, options) => {
      sent.push(await options.send!(command, `op-${sent.length}`));
      return { view: controller.task!, merge: { conflicts: [], merged: {}, changes: [] } };
    });
    const api = vi.spyOn(controller.api, 'command');
    // 被接受
    api.mockResolvedValueOnce({ taskId: 'successor', head: 'c1' });
    await controller.applyUpdate(plan('pushed'), []);
    expect(controller.reader.receipt).toHaveBeenCalledWith(controller.workspace, 'op-0');
    expect(api).toHaveBeenLastCalledWith(controller.workspace, { ...command, operationId: 'op-0' });
    expect(sent[0]).toEqual({ kind: 'accepted', head: 'c1' });
    expect(ledger.pendingRequests(scope)).toEqual([]);
    // 结果不确定：只存幂等键、新分支标识与版本范围，版本内容不落盘
    const lost = new CollaborationError('network', '网络中断');
    api.mockRejectedValueOnce(lost);
    await controller.applyUpdate(plan('pushed'), []);
    expect(sent[1]).toEqual({ kind: 'uncertain', error: lost });
    const [pending] = ledger.pendingRequests(scope);
    expect(pending).toMatchObject({
      operationId: 'op-1',
      type: 'succeed',
      branchId: 'task',
      command: { type: 'succeed', id: 'successor', taskId: 'task', expectedHead: root, base: 'main-2' },
      range: { expectedHead: 'main-2', head: 'c1' }
    });
    expect(pending.command).not.toHaveProperty('commits');
    ledger.removePending(scope, 'op-1');
    // 明确拒绝
    const refused = new CollaborationError('state', '分支已被接替');
    api.mockRejectedValueOnce(refused);
    await controller.applyUpdate(plan('pushed'), []);
    expect(sent[2]).toEqual({ kind: 'refused', error: refused });
    expect(ledger.pendingRequests(scope)).toEqual([]);
  });

  it('第二段：定向检查不通过交回被拒的结果、逐项写明，其余失败原样抛出；已推送的完成后重读工作台、结果带更新前的历史范围，仅在此设备的不重读（AC#1、AC#6）', async () => {
    const { controller } = await setup();
    const apply = vi.spyOn(controller.tasks, 'applyUpdate');
    const problem = {
      recordId: 'mine',
      namespace: 'assets',
      entity: 'AssetCategory',
      name: '电脑',
      field: 'name',
      label: '分类名',
      message: '名称必须唯一'
    };
    apply.mockRejectedValueOnce(new CollaborationError('update-check', '没有通过', { problems: [problem] }));
    expect(await controller.applyUpdate(plan('local'), [])).toMatchObject({
      outcome: 'refused',
      problems: [problem],
      priorTaskId: null
    });
    apply.mockRejectedValueOnce(new CollaborationError('changed', '分支在确认之前有了新的修改，已重新计算'));
    await expect(controller.applyUpdate(plan('local'), [])).rejects.toMatchObject({ code: 'changed' });
    const refresh = vi.spyOn(controller, 'refresh');
    const view = controller.task!;
    apply.mockResolvedValue({ view, merge: { conflicts: [], merged: {}, changes: [] } });
    expect(await controller.applyUpdate(plan('local'), [])).toEqual({
      outcome: 'done',
      kind: 'local',
      branch: 'Task',
      versions: 2,
      empty: true,
      offline: false,
      priorTaskId: null,
      fetched: 0,
      problems: []
    });
    expect(refresh).not.toHaveBeenCalled();
    expect(await controller.applyUpdate(plan('pushed'), [])).toMatchObject({ outcome: 'done', priorTaskId: 'task' });
    expect(refresh).toHaveBeenCalledWith(true);
    controller.online = false;
    await expect(controller.applyUpdate(plan('pushed'), [])).rejects.toMatchObject({ code: 'offline' });
  });

  /** 结果不确定的接替登记留下的待确认记录。 */
  const succeedRecord = {
    operationId: 'op-succeed',
    type: 'succeed',
    branchId: 'task',
    branchName: 'Task',
    createdAt: Date.now(),
    command: { type: 'succeed', id: 'successor', taskId: 'task', expectedHead: root, base: 'main-2' },
    range: { expectedHead: 'main-2', head: 'c1' },
    code: 'network',
    missing: false
  };

  it('确认结果查到接替登记已被接受：按接替标记改指，停到接替分支上时它成为打开着的分支，重读工作台之后才清记录；查不到时记录留着、写明没有收到（AC#5）', async () => {
    const { controller, ledger } = await setup();
    ledger.writePending(scope, succeedRecord);
    const adopt = vi.spyOn(controller.tasks, 'adoptSuccession');
    const receipt = vi.mocked(controller.reader.receipt);
    receipt.mockResolvedValueOnce({ status: 'unknown' });
    expect(await controller.confirmRequest('op-succeed')).toBe('missing');
    expect(adopt).not.toHaveBeenCalled();
    expect(ledger.pendingRequests(scope)).toEqual([{ ...succeedRecord, missing: true }]);
    // 改指失败：记录留着
    receipt.mockResolvedValue({ status: 'accepted', value: { taskId: 'successor', head: 'c1' } });
    adopt.mockRejectedValueOnce(new CollaborationError('invalid', '服务端回执与版本不一致'));
    await expect(controller.confirmRequest('op-succeed')).rejects.toMatchObject({ code: 'invalid' });
    // 记录留着，改写为服务端已接受、本机还没落地（不再写没有收到）
    const landing = { ...succeedRecord, missing: false, code: 'invalid' };
    expect(ledger.pendingRequests(scope)).toEqual([landing]);
    const successor = {
      ...controller.task!,
      context: { ...aliceTask, taskId: 'successor' },
      branchId: 'task/successor/1'
    };
    adopt.mockResolvedValueOnce(successor);
    // 重读工作台的结果不在这里核对（接替分支在团队页里由服务端给出）；只核对重读时记录还在
    let pendingAtRefresh: unknown;
    const refresh = vi.spyOn(controller, 'refresh').mockImplementation(async () => {
      pendingAtRefresh = ledger.pendingRequests(scope);
    });
    expect(await controller.confirmRequest('op-succeed')).toBe('accepted');
    expect(pendingAtRefresh).toEqual([landing]);
    expect(adopt).toHaveBeenLastCalledWith(aliceTask, { operationId: 'op-succeed', head: 'c1' });
    expect(controller.task).toBe(successor);
    expect(refresh).toHaveBeenCalledWith(true);
    expect(ledger.pendingRequests(scope)).toEqual([]);
  });

  it('结果不确定的接替登记不停用再次更新：发出之前按原幂等键核对，已被接受时改指到接替分支、条目消失并写明，这次不再更新原分支；没收到时条目消失、照常进入第一段（AC#5、AC#6，D-29）', async () => {
    const { controller, ledger } = await setup();
    const prepare = vi.spyOn(controller.tasks, 'prepareUpdate').mockResolvedValue(plan('pushed'));
    const adopt = vi.spyOn(controller.tasks, 'adoptSuccession');
    const drop = vi.spyOn(controller.tasks, 'dropSuccession').mockResolvedValue(undefined);
    vi.spyOn(controller, 'refresh').mockResolvedValue(undefined);
    const receipt = vi.mocked(controller.reader.receipt);
    // 没收到：条目消失、写明服务端没有收到，新分支随接替标记一并删掉，照常进入第一段
    ledger.writePending(scope, succeedRecord);
    receipt.mockResolvedValueOnce({ status: 'unknown' });
    await controller.prepareUpdate();
    expect(drop).toHaveBeenCalledWith(aliceTask, 'op-succeed');
    expect(ledger.pendingRequests(scope)).toEqual([]);
    expect(controller.message).toBe('服务端没有收到上次的更新分支：修改仍在这条分支上，这次照常发出');
    expect(prepare).toHaveBeenCalledTimes(1);
    // 已被接受：改指到接替分支、条目消失并写明；原分支不再更新（不进第一段，cancelled 不出失败提示）
    ledger.writePending(scope, succeedRecord);
    const successor = {
      ...controller.task!,
      context: { ...aliceTask, taskId: 'successor' },
      branchId: 'task/successor/1'
    };
    adopt.mockResolvedValueOnce(successor);
    receipt.mockResolvedValueOnce({ status: 'accepted', value: { taskId: 'successor', head: 'c1' } });
    await expect(controller.prepareUpdate()).rejects.toMatchObject({ code: 'cancelled' });
    expect(controller.task).toBe(successor);
    expect(ledger.pendingRequests(scope)).toEqual([]);
    expect(controller.message).toBe('上一次的更新分支已经生效：已停到更新后的分支上');
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('重试已被接受、另一个标签页同时确认完并清掉了记录：之后重读断网，也不把做完的「更新分支」写回来（AC#5）', async () => {
    const { controller, ledger } = await setup();
    ledger.writePending(scope, succeedRecord);
    vi.spyOn(controller.tasks, 'successionCommits').mockResolvedValue({
      taskId: 'successor',
      base: 'main-2',
      commits: [{ commitId: 'c1' }] as never
    });
    vi.spyOn(controller.api, 'command').mockResolvedValue({ taskId: 'successor', head: 'c1' });
    vi.spyOn(controller.tasks, 'adoptSuccession').mockImplementation(async () => {
      ledger.removePending(scope, 'op-succeed');
      return null;
    });
    const offline = new TypeError('network');
    vi.spyOn(controller, 'refresh').mockResolvedValueOnce(undefined).mockRejectedValue(offline);
    await expect(controller.retryRequest('op-succeed')).rejects.toBe(offline);
    expect(ledger.pendingRequests(scope)).toEqual([]);
  });

  it('联网恢复后的自动确认同样按接替标记改指，不留下指向不存在条目的停用原因（AC#5）', async () => {
    const { controller, ledger } = await setup();
    ledger.writePending(scope, succeedRecord);
    const adopt = vi.spyOn(controller.tasks, 'adoptSuccession').mockResolvedValue(null);
    vi.mocked(controller.reader.receipt).mockResolvedValue({
      status: 'accepted',
      value: { taskId: 'successor', head: 'c1' }
    });
    await controller.confirmPendingRequests();
    expect(adopt).toHaveBeenCalledWith(aliceTask, { operationId: 'op-succeed', head: 'c1' });
    expect(ledger.pendingRequests(scope)).toEqual([]);
  });

  it('放弃待确认的接替登记：同时删掉接替标记的新分支、清掉标记，再清记录，不向服务端发送任何内容（AC#5）', async () => {
    const { controller, ledger } = await setup();
    ledger.writePending(scope, succeedRecord);
    const drop = vi.spyOn(controller.tasks, 'dropSuccession').mockResolvedValue(undefined);
    const api = vi.spyOn(controller.commands, 'send');
    await controller.abandonRequest('op-succeed');
    expect(drop).toHaveBeenCalledWith(aliceTask, 'op-succeed');
    expect(ledger.pendingRequests(scope)).toEqual([]);
    expect(api).not.toHaveBeenCalled();
  });

  it('接替登记没收到回执：不显示成功，停在原分支、修改不少；待确认记录另一个标签页也读得到，只作提示：推送发出之前先核对它，保存照常（AC#5，D-29）', async () => {
    const { controller, ledger, storage, database } = await setup();
    database.edit('a');
    await controller.refreshTask();
    const saved = controller.task!.saved;
    expect(saved).toBe(1);
    const command = {
      type: 'succeed' as const,
      id: 'successor',
      taskId: 'task',
      expectedHead: root,
      base: 'main-2',
      commits: [{ commitId: 'c1' }] as never
    };
    // 内核换成桩：照 TeamTasks.applyUpdate 经 send 发出接替登记，结果不确定时停在原分支、原样抛出（内核的这一半见 team-tasks.spec）
    vi.spyOn(controller.tasks, 'applyUpdate').mockImplementation(async (_context, _plan, options) => {
      const sent = await options.send!(command, 'op-succeed');
      throw sent.kind === 'accepted' ? new Error('接替登记不该被接受') : sent.error;
    });
    const api = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.applyUpdate(plan('pushed'), [])).rejects.toBeInstanceOf(TypeError);
    expect(controller.task).toMatchObject({ context: aliceTask, saved });
    // 待确认记录在本机记录里（localStorage）：另一个标签页读同一份；D-29 起条目只作提示，不拦同分支命令
    const [record] = new TaskLedger(storage).pendingRequests(scope);
    expect(record).toMatchObject({ operationId: 'op-succeed', type: 'succeed', branchId: 'task', code: 'network' });
    expect(uncertainItem(record)).toMatchObject({ branchId: 'task', blocks: false, terms: { v0: '更新分支' } });
    // 保存照常；推送不停用，发出之前先按原幂等键核对接替登记：核对因网络失败做不成时按网络失败处理，不发上传、记录还在
    database.edit('b');
    await controller.refreshTask();
    expect(controller.task!.saved).toBe(saved + 1);
    vi.mocked(controller.reader.receipt).mockRejectedValueOnce(new TypeError('network'));
    await expect(push(controller)).rejects.toMatchObject({ code: 'unreachable' });
    expect(api).toHaveBeenCalledTimes(1);
    expect(ledger.pendingRequests(scope)).toHaveLength(1);
  });

  it('重试从本机库重新导出同一个版本，沿用幂等键与新分支标识：先按原幂等键查回执再发出；被接受后按接替标记改指、停到接替分支，改指之后才清记录（AC#5）', async () => {
    const { controller, ledger } = await setup();
    ledger.writePending(scope, succeedRecord);
    const commits = [{ commitId: 'c1' }] as never;
    const exported = vi
      .spyOn(controller.tasks, 'successionCommits')
      .mockResolvedValue({ taskId: 'successor', base: 'main-2', commits });
    const api = vi.spyOn(controller.api, 'command').mockResolvedValue({ taskId: 'successor', head: 'c1' });
    const successor = {
      ...controller.task!,
      context: { ...aliceTask, taskId: 'successor' },
      branchId: 'task/successor/1'
    };
    let pendingAtAdopt: unknown;
    const adopt = vi.spyOn(controller.tasks, 'adoptSuccession').mockImplementation(async () => {
      pendingAtAdopt = ledger.pendingRequests(scope);
      return successor;
    });
    // 重读工作台的结果不在这里核对（接替分支在团队页里由服务端给出）
    const refresh = vi.spyOn(controller, 'refresh').mockResolvedValue(undefined);
    await controller.retryRequest('op-succeed');
    expect(exported).toHaveBeenCalledWith(aliceTask, 'op-succeed');
    expect(controller.reader.receipt).toHaveBeenCalledWith(controller.workspace, 'op-succeed');
    expect(api).toHaveBeenCalledTimes(1);
    // 重新导出在前，再查回执，最后才发出
    const receipt = vi.mocked(controller.reader.receipt).mock;
    const read =
      receipt.invocationCallOrder[receipt.calls.findIndex(([, operationId]) => operationId === 'op-succeed')];
    expect(exported.mock.invocationCallOrder[0]).toBeLessThan(read!);
    expect(read).toBeLessThan(api.mock.invocationCallOrder[0]!);
    expect(api).toHaveBeenCalledWith(controller.workspace, {
      ...succeedRecord.command,
      commits,
      operationId: 'op-succeed'
    });
    expect(adopt).toHaveBeenCalledWith(aliceTask, { operationId: 'op-succeed', head: 'c1' });
    expect(pendingAtAdopt).toEqual([succeedRecord]);
    expect(controller.task).toBe(successor);
    expect(refresh).toHaveBeenCalledWith(true);
    expect(ledger.pendingRequests(scope)).toEqual([]);
  });

  it('重试被明确拒绝：删掉接替标记的新分支、清掉标记（只一次），记录随之清掉；结果仍不确定时记录与标记都留着；离线时不导出、不发出、记录原样（AC#5）', async () => {
    const { controller, ledger } = await setup();
    ledger.writePending(scope, succeedRecord);
    const exported = vi
      .spyOn(controller.tasks, 'successionCommits')
      .mockResolvedValue({ taskId: 'successor', base: 'main-2', commits: [{ commitId: 'c1' }] as never });
    const drop = vi.spyOn(controller.tasks, 'dropSuccession').mockResolvedValue(undefined);
    const adopt = vi.spyOn(controller.tasks, 'adoptSuccession');
    const api = vi.spyOn(controller.commands, 'send');
    controller.online = false;
    await expect(controller.retryRequest('op-succeed')).rejects.toMatchObject({ code: 'offline' });
    expect(exported).not.toHaveBeenCalled();
    expect(ledger.pendingRequests(scope)).toEqual([succeedRecord]);
    controller.online = true;
    // 结果仍不确定：记录留着（首次发出的时间不变），接替标记与新分支不动
    api.mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.retryRequest('op-succeed')).rejects.toBeInstanceOf(TypeError);
    expect(ledger.pendingRequests(scope)).toEqual([succeedRecord]);
    expect(drop).not.toHaveBeenCalled();
    expect(adopt).not.toHaveBeenCalled();
    // 明确拒绝
    const refused = new CollaborationError('state', '分支已被接替');
    api.mockRejectedValueOnce(refused);
    await expect(controller.retryRequest('op-succeed')).rejects.toBe(refused);
    expect(drop).toHaveBeenCalledTimes(1);
    expect(drop).toHaveBeenCalledWith(aliceTask, 'op-succeed');
    expect(adopt).not.toHaveBeenCalled();
    expect(ledger.pendingRequests(scope)).toEqual([]);
    expect(api.mock.calls.map(([, sent]) => sent.operationId)).toEqual(['op-succeed', 'op-succeed']);
  });

  it('重试之前先核对：接替标记已不在（另一个标签页确认过或放弃了）时清掉记录、写明这次更新已经结束，不发出；接替标记与记录的新分支标识、新起点或版本范围对不上时不发出、记录留着；超过自动重试期限不自动重发，「重新发送」同样从本机重新导出、沿用幂等键（AC#5）', async () => {
    const { controller, ledger } = await setup();
    const commits = [{ commitId: 'c1' }] as never;
    const exported = vi.spyOn(controller.tasks, 'successionCommits');
    const api = vi.spyOn(controller.api, 'command').mockResolvedValue({ taskId: 'successor', head: 'c1' });
    const adopt = vi.spyOn(controller.tasks, 'adoptSuccession').mockResolvedValue(null);
    vi.spyOn(controller, 'refresh').mockResolvedValue(undefined);
    ledger.writePending(scope, succeedRecord);
    for (const replay of [
      { taskId: 'another', base: 'main-2', commits },
      { taskId: 'successor', base: 'main-3', commits },
      { taskId: 'successor', base: 'main-2', commits: [{ commitId: 'c2' }] as never },
      { taskId: 'successor', base: 'main-2', commits: [] }
    ]) {
      exported.mockResolvedValueOnce(replay);
      await expect(controller.retryRequest('op-succeed')).rejects.toMatchObject({
        code: 'stale',
        message: '这条分支在本机已有变化，无法按原请求重试'
      });
    }
    expect(api).not.toHaveBeenCalled();
    expect(ledger.pendingRequests(scope)).toEqual([succeedRecord]);
    // 超过自动重试期限：查不到回执时不自动重发；用户核对后重新发送
    const aged = { ...succeedRecord, createdAt: Date.now() - autoRetryWindowMs - 1 };
    ledger.writePending(scope, aged);
    exported.mockResolvedValue({ taskId: 'successor', base: 'main-2', commits });
    await expect(controller.retryRequest('op-succeed')).rejects.toMatchObject({ code: 'expired' });
    expect(api).not.toHaveBeenCalled();
    expect(ledger.pendingRequests(scope)).toEqual([aged]);
    await controller.resendRequest('op-succeed');
    expect(api).toHaveBeenCalledWith(controller.workspace, {
      ...succeedRecord.command,
      commits,
      operationId: 'op-succeed'
    });
    expect(adopt).toHaveBeenCalledWith(aliceTask, { operationId: 'op-succeed', head: 'c1' });
    expect(ledger.pendingRequests(scope)).toEqual([]);
    // 接替标记已不在：记录不再有意义
    ledger.writePending(scope, succeedRecord);
    exported.mockResolvedValueOnce(null);
    await expect(controller.retryRequest('op-succeed')).rejects.toMatchObject({
      code: 'stale',
      message: '这次更新分支在此设备上已经结束（结果已确认或已放弃），已清掉这条记录'
    });
    expect(ledger.pendingRequests(scope)).toEqual([]);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('联网恢复后对接替登记自动确认一次：服务端没收到时记录留着并写明没有收到，不重发、不从本机重新导出、不改指（AC#5）', async () => {
    const { controller, ledger } = await setup();
    ledger.writePending(scope, succeedRecord);
    const exported = vi.spyOn(controller.tasks, 'successionCommits');
    const adopt = vi.spyOn(controller.tasks, 'adoptSuccession');
    const api = vi.spyOn(controller.commands, 'send');
    await controller.confirmPendingRequests();
    const receipts = vi
      .mocked(controller.reader.receipt)
      .mock.calls.filter(([, operationId]) => operationId === 'op-succeed');
    expect(receipts).toHaveLength(1);
    expect(api).not.toHaveBeenCalled();
    expect(exported).not.toHaveBeenCalled();
    expect(adopt).not.toHaveBeenCalled();
    const [record] = controller.pendingRequests();
    expect(record).toEqual({ ...succeedRecord, missing: true });
    expect(uncertainItem(record)).toMatchObject({
      reason: '服务端没有收到这次{v0}：可以按原请求重试',
      terms: { v0: '更新分支' },
      actions: [expect.objectContaining({ id: 'confirm' }), expect.objectContaining({ id: 'retry' })]
    });
  });

  it('重试时回执已是接受（服务端早已接受、回应丢失）：不再发出，按回执里接替分支的头改指、清记录（AC#5）', async () => {
    const { controller, ledger } = await setup();
    ledger.writePending(scope, succeedRecord);
    const commits = [{ commitId: 'c1' }] as never;
    vi.spyOn(controller.tasks, 'successionCommits').mockResolvedValue({ taskId: 'successor', base: 'main-2', commits });
    vi.mocked(controller.reader.receipt).mockResolvedValue({
      status: 'accepted',
      value: { taskId: 'successor', head: 'c1' }
    });
    const api = vi.spyOn(controller.commands, 'send');
    const adopt = vi.spyOn(controller.tasks, 'adoptSuccession').mockResolvedValue(null);
    vi.spyOn(controller, 'refresh').mockResolvedValue(undefined);
    await controller.retryRequest('op-succeed');
    expect(api).not.toHaveBeenCalled();
    expect(adopt).toHaveBeenCalledWith(aliceTask, { operationId: 'op-succeed', head: 'c1' });
    expect(ledger.pendingRequests(scope)).toEqual([]);
  });

  it('重试被明确拒绝、而删掉新分支没成（另一个标签页正占着独占段）：记录写回，需要处理里的条目、重试与放弃都还在；抛出的是服务端的拒绝（AC#5）', async () => {
    const { controller, ledger } = await setup();
    ledger.writePending(scope, succeedRecord);
    vi.spyOn(controller.tasks, 'successionCommits').mockResolvedValue({
      taskId: 'successor',
      base: 'main-2',
      commits: [{ commitId: 'c1' }] as never
    });
    const drop = vi
      .spyOn(controller.tasks, 'dropSuccession')
      .mockRejectedValueOnce(new CollaborationError('running', '另一个标签页正在推送'));
    const refused = new CollaborationError('diverged', '此分支已分叉，请另存为新分支');
    vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(refused);
    await expect(controller.retryRequest('op-succeed')).rejects.toBe(refused);
    expect(drop).toHaveBeenCalledTimes(1);
    expect(ledger.pendingRequests(scope)).toEqual([{ ...succeedRecord, code: 'diverged' }]);
    // 放弃照常接手：删掉新分支、清掉标记，再清记录
    drop.mockResolvedValueOnce(undefined);
    await controller.abandonRequest('op-succeed');
    expect(drop).toHaveBeenCalledTimes(2);
    expect(ledger.pendingRequests(scope)).toEqual([]);
  });

  it('重新发送被以 exists 拒绝（服务端早已接受、回执已过保留期）：重读工作台，云端的接替分支正是这一次的（同一标识、接替自原分支，之后又前进了也一样）时按这一次的版本改指、清记录，不删新分支；对不上时按明确拒绝处理（AC#5）', async () => {
    const { controller, ledger, space } = await setup();
    const aged = { ...succeedRecord, createdAt: Date.now() - autoRetryWindowMs - 1 };
    ledger.writePending(scope, aged);
    vi.spyOn(controller.tasks, 'successionCommits').mockResolvedValue({
      taskId: 'successor',
      base: 'main-2',
      commits: [{ commitId: 'c1' }] as never
    });
    const drop = vi.spyOn(controller.tasks, 'dropSuccession').mockResolvedValue(undefined);
    const adopt = vi.spyOn(controller.tasks, 'adoptSuccession').mockResolvedValue(null);
    const exists = () => new CollaborationError('exists', '分支标识已存在');
    const api = vi.spyOn(controller.commands, 'send').mockRejectedValueOnce(exists());
    // 云端：原分支已被这一次的接替分支接替，接替分支之后在另一台设备上又推送过
    space.state.tasks['successor'] = {
      ...space.state.tasks['task'],
      id: 'successor',
      base: 'main-2',
      head: 'c7',
      succeededFrom: 'task'
    };
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    await controller.resendRequest('op-succeed');
    expect(api).toHaveBeenCalledTimes(1);
    expect(adopt).toHaveBeenCalledWith(aliceTask, { operationId: 'op-succeed', head: 'c1' });
    expect(drop).not.toHaveBeenCalled();
    expect(ledger.pendingRequests(scope)).toEqual([]);
    // 云端那条不是接替原分支的：按明确拒绝处理
    space.state.tasks['successor'] = { ...space.state.tasks['successor'], succeededFrom: null };
    ledger.writePending(scope, aged);
    const refusal = exists();
    api.mockRejectedValueOnce(refusal);
    await expect(controller.resendRequest('op-succeed')).rejects.toBe(refusal);
    expect(drop).toHaveBeenCalledWith(aliceTask, 'op-succeed');
    expect(adopt).toHaveBeenCalledTimes(1);
    expect(ledger.pendingRequests(scope)).toEqual([]);
  });

  it('重新发送被以 exists 拒绝、云端已有这一次的接替分支，而本机改指没成（另一个标签页正占着独占段）：不算完成，记录写回；再发一次即改指、清记录（AC#5）', async () => {
    const { controller, ledger, space } = await setup();
    const aged = { ...succeedRecord, createdAt: Date.now() - autoRetryWindowMs - 1 };
    ledger.writePending(scope, aged);
    vi.spyOn(controller.tasks, 'successionCommits').mockResolvedValue({
      taskId: 'successor',
      base: 'main-2',
      commits: [{ commitId: 'c1' }] as never
    });
    const adopt = vi
      .spyOn(controller.tasks, 'adoptSuccession')
      .mockRejectedValueOnce(new CollaborationError('running', '另一个标签页正在推送'))
      .mockResolvedValue(null);
    vi.spyOn(controller.commands, 'send').mockImplementation(async () => {
      throw new CollaborationError('exists', '分支标识已存在');
    });
    space.state.tasks['successor'] = {
      ...space.state.tasks['task'],
      id: 'successor',
      base: 'main-2',
      head: 'c1',
      succeededFrom: 'task'
    };
    vi.mocked(controller.reader.team).mockImplementation(async () => teamPageOf(teamSummary(space.state, alice)));
    await expect(controller.resendRequest('op-succeed')).rejects.toMatchObject({ code: 'running' });
    expect(ledger.pendingRequests(scope)).toEqual([{ ...aged, missing: false, code: 'running' }]);
    await controller.resendRequest('op-succeed');
    expect(adopt).toHaveBeenCalledTimes(2);
    expect(ledger.pendingRequests(scope)).toEqual([]);
  });

  it('重试或确认结果被接受、而本机改指没成：记录改写为服务端已接受、本机还没落地，不再写服务端没有收到；改指之后重读工作台失败、再点重试时按本机已有的接替分支完成、清记录（AC#5）', async () => {
    const { controller, ledger } = await setup();
    const unreached = { ...succeedRecord, missing: true };
    ledger.writePending(scope, unreached);
    const exported = vi.spyOn(controller.tasks, 'successionCommits').mockResolvedValue({
      taskId: 'successor',
      base: 'main-2',
      commits: [{ commitId: 'c1' }] as never
    });
    const api = vi.spyOn(controller.commands, 'send').mockResolvedValue({ taskId: 'successor', head: 'c1' });
    const adopt = vi
      .spyOn(controller.tasks, 'adoptSuccession')
      .mockRejectedValueOnce(new CollaborationError('running', '另一个标签页正在推送'));
    await expect(controller.retryRequest('op-succeed')).rejects.toMatchObject({ code: 'running' });
    const [kept] = ledger.pendingRequests(scope);
    expect(kept).toEqual({ ...succeedRecord, missing: false, code: 'running' });
    expect(uncertainItem(kept!).reason).not.toBe('服务端没有收到这次{v0}：可以按原请求重试');
    // 确认结果同样：回执已接受、改指没成
    ledger.writePending(scope, unreached);
    vi.mocked(controller.reader.receipt).mockResolvedValueOnce({
      status: 'accepted',
      value: { taskId: 'successor', head: 'c1' }
    });
    adopt.mockRejectedValueOnce(new CollaborationError('unsaved', '有未保存的输入'));
    await expect(controller.confirmRequest('op-succeed')).rejects.toMatchObject({ code: 'unsaved' });
    expect(ledger.pendingRequests(scope)).toEqual([{ ...succeedRecord, missing: false, code: 'unsaved' }]);
    // 改指成了（接替分支的条目已写下、接替标记已清），之后重读工作台失败
    adopt.mockImplementationOnce(async () => {
      ledger.write({ ...aliceTask, taskId: 'successor' }, () => ({
        ...ledger.read(aliceTask)!,
        context: { ...aliceTask, taskId: 'successor' }
      }));
      return null;
    });
    // 命令队列在被接受之后重读一次（照常），改指之后的那次重读失败
    const refresh = vi
      .spyOn(controller, 'refresh')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂不可用'));
    await expect(controller.retryRequest('op-succeed')).rejects.toMatchObject({ code: 'unavailable' });
    expect(adopt).toHaveBeenCalledTimes(3);
    expect(ledger.pendingRequests(scope)).toEqual([{ ...succeedRecord, missing: false, code: 'unavailable' }]);
    // 再点重试：接替标记已不在，本机已有这一次的接替分支，按完成清掉记录，不再发出
    exported.mockResolvedValueOnce(null);
    refresh.mockResolvedValue(undefined);
    await controller.retryRequest('op-succeed');
    expect(ledger.pendingRequests(scope)).toEqual([]);
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('结果不确定的接替登记已在服务端生效（团队页里原分支已被接替、同名的接替分支是这一次的）：分支菜单仍列此设备停着的原分支、不列还没确认的接替分支，也不能从别处打开它；确认之后照常按云端列（AC#5）', async () => {
    const { controller, ledger } = await setup();
    ledger.write(aliceTask, current => ({
      ...current!,
      succession: {
        operationId: 'op-succeed',
        taskId: 'successor',
        branchId: 'task/successor/1',
        base: 'main-2',
        head: 'c1',
        expectedHead: root,
        createdAt: Date.now(),
        origin: { head: root, workingTree: 0 }
      }
    }));
    ledger.writePending(scope, succeedRecord);
    const [original] = controller.snapshot!.tasks.filter(task => task.id === 'task');
    controller.snapshot = {
      ...controller.snapshot!,
      tasks: [
        { ...original!, succeededBy: 'successor' },
        { ...original!, id: 'successor', base: 'main-2', head: 'c1', succeededFrom: 'task', succeededBy: null }
      ]
    };
    expect(controller.task?.context).toEqual(aliceTask);
    expect(controller.branchMenu().map(item => [item.id, item.name, item.fetched])).toEqual([['task', 'Task', true]]);
    await expect(controller.openTask('successor')).rejects.toMatchObject({ code: 'pending' });
    expect(controller.task?.context).toEqual(aliceTask);
    // 确认之后（接替标记已清）：按云端列接替分支
    ledger.write(aliceTask, current => ({ ...current!, succession: undefined }));
    expect(controller.branchMenu().map(item => item.id)).toEqual(['successor']);
  });
});

describe('另一台设备：已被接替的分支（ADMIN-US-256 步骤三，AC#4）', () => {
  const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
  const nothing = { versions: [], added: 0, modified: 0, removed: 0, updated: new Map() };
  /**
   * 停在已推送的分支「调价」（`task`）上；团队页里它已被 `s1` 接替（同一账号在另一台设备上更新过）。`chain` 时 `s1` 又被 `s2` 接替；
   * `merged` 时最后那条接替分支名下有已合并的变更请求。
   */
  async function succeededScene(options: { readonly chain?: boolean; readonly merged?: boolean } = {}) {
    const scene = await setup();
    const { controller, ledger } = scene;
    ledger.write(controller.task!.context, current => ({ ...current!, name: '调价', nameSource: 'user' }));
    controller.task = await controller.tasks.view(controller.task!.context);
    const [original] = controller.snapshot!.tasks.filter(task => task.id === 'task');
    const successor = (id: string, from: string, by: string | null) => ({
      ...original!,
      id,
      name: '调价',
      base: 'main-2',
      head: `${id}-head`,
      succeededFrom: from,
      originBase: root,
      succeededBy: by
    });
    const last = options.chain ? 's2' : 's1';
    controller.snapshot = {
      ...controller.snapshot!,
      tasks: [
        { ...original!, name: '调价', succeededBy: 's1' },
        successor('s1', 'task', options.chain ? 's2' : null),
        ...(options.chain ? [successor('s2', 's1', null)] : [])
      ],
      prs:
        options.merged ?
          [
            {
              id: 'pr',
              taskId: last,
              authorId: 'alice',
              title: '调价',
              description: '',
              target: 'shared' as const,
              status: 'merged' as const,
              revision: 2,
              candidateId: 'c',
              subscribers: [],
              autoMerge: null
            }
          ]
        : []
    };
    vi.spyOn(controller.tasks, 'pullMain').mockImplementation(async context => ({
      summary: nothing,
      view: await controller.tasks.view(context)
    }));
    return { ...scene, last };
  }
  /** 此设备自己结果待确认的接替登记。 */
  const held = {
    operationId: 'op-succeed',
    type: 'succeed',
    branchId: 'task',
    branchName: '调价',
    createdAt: Date.now(),
    command: { type: 'succeed', id: 's1', taskId: 'task', expectedHead: root, base: 'main-2' },
    range: null,
    code: 'network',
    missing: false
  };

  it('拉取后当前分支已被接替且没有内容时跟到接替分支，名称不变', async () => {
    const { controller, database, ledger } = await succeededScene({ chain: true });
    const followed = {
      ...controller.task!,
      context: { ...aliceTask, taskId: 's2' },
      name: '调价',
      remoteHead: 's2-head'
    };
    const follow = vi.spyOn(controller.tasks, 'followSuccessor').mockResolvedValue(followed);
    // 有未推送的修改：不跟，修改原样留着（由需要处理里的 succeeded 条目接手）
    database.edit('kept');
    controller.task = await controller.tasks.view(controller.task!.context);
    await controller.pullMain();
    expect(follow).not.toHaveBeenCalled();
    expect(controller.task?.context).toEqual(aliceTask);
    await controller.discardDraft();
    // 此设备自己的接替登记结果还没确认：拉取先按原幂等键核对（D-29），核对因网络失败做不成时拉取按网络失败处理，不跟、记录还在
    ledger.writePending(scope, held);
    vi.mocked(controller.reader.receipt).mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.pullMain()).rejects.toMatchObject({ code: 'unreachable' });
    expect(follow).not.toHaveBeenCalled();
    expect(ledger.pendingRequests(scope)).toHaveLength(1);
    ledger.removePending(scope, held.operationId);
    await controller.pullMain();
    // 沿接替关系走到头：跟到 s2，不是中间那条
    expect(follow).toHaveBeenCalledWith(
      aliceTask,
      expect.objectContaining({ id: 's2', name: '调价', base: 'main-2', head: 's2-head', succeededFrom: 's1' }),
      expect.any(Function)
    );
    expect(controller.task).toBe(followed);
  });

  it('接替分支已合并时按已合并规则回到主干', async () => {
    const { controller } = await succeededScene({ chain: true, merged: true });
    const follow = vi.spyOn(controller.tasks, 'followSuccessor');
    const trunk = vi.spyOn(controller.tasks, 'trunk');
    await controller.pullMain();
    expect(follow).not.toHaveBeenCalled();
    expect(trunk).toHaveBeenCalledOnce();
    expect(controller.task).toMatchObject({ nameSource: 'unnamed' });
  });

  it('↓N 沿接替关系按最终的接替分支计：主干部分加接替分支自己的版本，此设备上有修改（拉取不跟过去）时照样计；接替分支已合并时只计主干；拉取会跟过去（此设备上没有内容）时至少为 1；此设备自己的接替登记结果还没确认时照旧按原分支计', async () => {
    const { controller, database, ledger } = await succeededScene({ chain: true });
    ledger.setMainHead(scope, controller.snapshot!.head);
    const history = vi
      .spyOn(controller.reader, 'history')
      .mockResolvedValue({ commits: [{}, {}] as never, nextBefore: null });
    expect(await controller.pendingPull()).toBe(2);
    expect(history).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: 'team' }),
      { head: 's2-head', until: 'main-2' },
      { limit: 100 }
    );
    history.mockClear();
    ledger.writePending(scope, held);
    expect(await controller.pendingPull()).toBe(0);
    expect(history).not.toHaveBeenCalled();
    ledger.removePending(scope, held.operationId);
    // 此设备上有修改：拉取不跟过去、修改原样留着，↓N 照样按接替分支计（AC#4「拉取前 ↓N 增加」两种情形都成立），拉完仍可再拉
    database.edit('kept');
    controller.task = await controller.tasks.view(controller.task!.context);
    expect(await controller.pendingPull()).toBe(2);
    expect(history).toHaveBeenCalledOnce();
    history.mockClear();
    // 接替分支没有自己的版本（更新后与主干相同）、主干也没有新版本：有修改时没有可拉取的；没有内容时跟过去本身算一项，拉取仍可点
    const last = controller.snapshot!.tasks.find(task => task.id === 's2')!;
    controller.snapshot = {
      ...controller.snapshot!,
      tasks: controller.snapshot!.tasks.map(task => (task === last ? { ...task, head: last.base } : task))
    };
    expect(await controller.pendingPull()).toBe(0);
    await controller.discardDraft();
    expect(await controller.pendingPull()).toBe(1);
    expect(history).not.toHaveBeenCalled();
    // 接替分支已合并：只计主干；没有内容时拉取回到主干，同样至少为 1；有内容时不跟、没有可拉取的
    const merged = await succeededScene({ merged: true });
    merged.ledger.setMainHead(scope, merged.controller.snapshot!.head);
    const mergedHistory = vi.spyOn(merged.controller.reader, 'history');
    expect(await merged.controller.pendingPull()).toBe(1);
    merged.database.edit('kept');
    merged.controller.task = await merged.controller.tasks.view(merged.controller.task!.context);
    expect(await merged.controller.pendingPull()).toBe(0);
    expect(mergedHistory).not.toHaveBeenCalled();
    await merged.controller.discardDraft();
    // 团队页窗口钉住打开着的分支的接替分支（读回来的团队页里一定有它）
    const team = vi.mocked(merged.controller.reader.team);
    team.mockClear();
    await merged.controller.refresh(true);
    expect(team.mock.calls.at(-1)?.[2].taskIds).toEqual(expect.arrayContaining(['task', 's1']));
  });

  it('分支菜单：已被接替、此设备没有内容的原分支收起，以接替分支出现；有未推送内容的照列、状态为已被接替', async () => {
    const { controller, database, ledger } = await succeededScene();
    const menu = () => controller.branchMenu().map(item => [item.id, item.name, item.state, item.fetched]);
    expect(menu()).toEqual([['s1', '调价', 'pushed', false]]);
    database.edit('kept');
    controller.task = await controller.tasks.view(controller.task!.context);
    expect(menu()).toEqual([
      ['s1', '调价', 'pushed', false],
      ['task', '调价', 'succeeded', true]
    ]);
    await controller.discardDraft();
    expect(menu()).toEqual([['s1', '调价', 'pushed', false]]);
    // 不是当前分支：按离开时记下的未推送数
    ledger.write(aliceTask, current => ({ ...current!, unpushed: 2 }));
    controller.task = null;
    expect(menu()).toEqual([
      ['s1', '调价', 'pushed', false],
      ['task', '调价', 'succeeded', true]
    ]);
    // 需要处理：此设备有内容的已被接替分支，沿接替关系走到头
    expect(
      controller.succeededBranches().map(({ entry, successor, merged }) => [entry.context.taskId, successor.id, merged])
    ).toEqual([['task', 's1', false]]);
    ledger.writePending(scope, held);
    expect(controller.succeededBranches()).toEqual([]);
  });

  it('搬到更新后的分支：当前分支才能搬、要联网、要编辑权，这条分支上结果不确定的请求先核对（D-29），核对做不成时不交给本机任务；接替分支已合并时写明另存；交给本机任务时带上沿接替关系走到头的接替分支，完成后当前分支是接替分支', async () => {
    const { controller, database, ledger } = await succeededScene({ chain: true });
    const plan = { taskId: 'task', name: '调价', count: 2 } as SuccessorMovePlan;
    const prepare = vi.spyOn(controller.tasks, 'prepareMoveToSuccessor').mockResolvedValue(plan);
    const moved = { ...controller.task!, context: { ...aliceTask, taskId: 's2' }, saved: 2 };
    const apply = vi.spyOn(controller.tasks, 'applyMoveToSuccessor').mockResolvedValue({ view: moved, count: 2 });
    await expect(controller.prepareMoveToSuccessor('other')).rejects.toMatchObject({ code: 'state' });
    // 没有编辑权：入口经功能权限表的「推送」一行判定，两段都以 forbidden 拒绝，不交给本机任务
    const feature = vi.spyOn(controller, 'feature');
    const grants = database.grants;
    database.grants = ['read', 'comment', 'review'];
    await expect(controller.prepareMoveToSuccessor('task')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(controller.applyMoveToSuccessor(plan, [])).rejects.toMatchObject({ code: 'forbidden' });
    expect(feature).toHaveBeenCalledWith('push');
    database.grants = grants;
    ledger.writePending(scope, { ...held, type: 'upload', command: null, range: { expectedHead: root, head: 'v1' } });
    vi.mocked(controller.reader.receipt).mockRejectedValueOnce(new TypeError('network'));
    await expect(controller.prepareMoveToSuccessor('task')).rejects.toMatchObject({ code: 'unreachable' });
    ledger.removePending(scope, held.operationId);
    controller.online = false;
    await expect(controller.prepareMoveToSuccessor('task')).rejects.toMatchObject({ code: 'offline' });
    await expect(controller.applyMoveToSuccessor(plan, [])).rejects.toMatchObject({ code: 'offline' });
    controller.online = true;
    expect(prepare).not.toHaveBeenCalled();
    expect(await controller.prepareMoveToSuccessor('task')).toBe(plan);
    expect(prepare).toHaveBeenCalledWith(
      aliceTask,
      expect.objectContaining({ id: 's2', base: 'main-2', head: 's2-head' }),
      expect.objectContaining({ schema: expect.anything(), download: expect.any(Function) })
    );
    const resolutions = [{ key: 'r/f', choice: 'source' as const }];
    expect(await controller.applyMoveToSuccessor(plan, resolutions)).toEqual({ count: 2, name: '调价' });
    expect(apply).toHaveBeenCalledWith(
      aliceTask,
      plan,
      expect.objectContaining({ resolutions, schema: expect.anything(), download: expect.any(Function) })
    );
    expect(controller.task).toBe(moved);
    // 接替分支已合并：不搬，写明另存；需要处理据它只给另存
    const merged = await succeededScene({ merged: true });
    await expect(merged.controller.prepareMoveToSuccessor('task')).rejects.toMatchObject({ code: 'state' });
    expect(merged.controller.succeededBranches().map(value => [value.successor.id, value.merged])).toEqual([
      ['s1', true]
    ]);
  });
});

describe('已登记分支在云端的落后数（ADMIN-US-252 AC#4）', () => {
  it('没打开已登记分支时为 null；推送登记之后读 admin_branch_overview 的 behind', async () => {
    const { controller } = await setup();
    const overview = vi.spyOn(controller.reader, 'branchOverview');
    controller.task = { ...controller.task!, registered: false };
    expect(await controller.cloudBehind()).toBeNull();
    expect(overview).not.toHaveBeenCalled();
    controller.task = { ...controller.task!, registered: true };
    overview.mockResolvedValue(new Map([['task', { ahead: 1, behind: 2, pushedAt: null, request: null }]]));
    expect(await controller.cloudBehind()).toEqual({ taskId: 'task', behind: 2 });
    expect(overview).toHaveBeenCalledWith(expect.objectContaining({ teamId: expect.any(String) }), ['task']);
    overview.mockResolvedValue(new Map());
    expect(await controller.cloudBehind()).toBeNull();
  });
});

describe('推送时本机存版本失败（ADMIN-US-229 AC#6）', () => {
  it('测试注入点 push-commit 在存成版本之前：它抛错时不存版本、不发上传，修改原样保留、↑N 不变；再推一次照常成功', async () => {
    const { controller, database, ledger } = await setup();
    database.edit('a');
    const send = vi.spyOn(controller.commands, 'send');
    vi.stubGlobal(testPointsKey, {
      'push-commit': () => {
        throw new DOMException('存储空间不足', 'QuotaExceededError');
      }
    });
    await expect(push(controller)).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(send).not.toHaveBeenCalled();
    expect(ledger.read(aliceTask)?.uploads ?? []).toEqual([]);
    expect((await controller.teamDatabase()!.tree.diff()).entries).toHaveLength(1);
    vi.unstubAllGlobals();
    send.mockImplementation(async (_workspace, command) => {
      const sent = command as { commits?: { commitId: string }[] };
      return { taskId: 'task', head: sent.commits!.at(-1)!.commitId };
    });
    await push(controller);
    expect(send).toHaveBeenCalledOnce();
    expect((await controller.teamDatabase()!.tree.diff()).entries).toHaveLength(0);
  });
});

describe('重修复「重新载入本机副本」的接线（ADMIN-US-236 步骤二）', () => {
  const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
  const order = ['AssetCategory', 'Asset', 'AssetEvent'];
  let undoDropper: (() => void) | undefined;
  afterEach(() => {
    undoDropper?.();
    undoDropper = undefined;
  });
  /** 当前分支 `task`（已推送过）上有一条未推送的修改；另一个标签页开着工作台（应答账号通道）；移除副本删掉内存库。 */
  async function damaged(other: { unsaved?: boolean } = {}) {
    const fixture = await setup();
    const { controller, databases } = fixture;
    await controller.loadSchema();
    await databases
      .of()
      .writeChanges(
        [{ operation: 'insert', entity: 'AssetCategory', id: 'mine', fields: { name: '我的修改', description: null } }],
        order
      );
    const drop = vi.fn(async (target: TeamScope) => databases.drop(target));
    undoDropper = registerWorkbenchDropper(drop);
    const hub = accountHub();
    const hold = vi.fn(async () => undefined);
    const kept = vi.fn();
    answerTabs(hub.open(), 'tab-b', {
      state: () => ({ workbench: true, unsaved: other.unsaved ?? false, path: '/workbench/entities' }),
      hold,
      kept
    });
    controller.accountChannel = () => hub.open();
    controller.reloadAskWait = 20;
    const download = vi.fn();
    controller.downloadUnpushed = download;
    vi.spyOn(controller.reader, 'workspaces').mockResolvedValue([{ teamId: 'team', appId: 'assets', name: 'Team' }]);
    return { ...fixture, drop, hold, kept, download };
  }

  it('先下载清单、预检通过（确认框写明另有 1 个标签页）；执行后另一个标签页被遮住、本机副本删掉重新载入，修改放回原分支，条目已解决，另一个标签页不刷新即恢复（AC#4、AC#8）', async () => {
    const { controller, databases, drop, hold, kept, download } = await damaged();
    const before = databases.of();
    const reload = controller.reloadCopy();
    expect(await reload.prepare()).toMatchObject({ kind: 'ready', others: 1, records: 1, branches: ['Task'] });
    expect(download).toHaveBeenCalledOnce();
    expect(download.mock.calls[0]![0]).toMatchObject([
      { name: 'Task', rows: [{ recordId: 'mine', operation: 'insert' }] }
    ]);
    // 导出之后回到原分支，编辑界面照常
    expect(controller.task).toMatchObject({ context: { taskId: 'task' }, saved: 1 });
    expect(drop).not.toHaveBeenCalled();
    controller.takeLocalCopyReports();
    const outcome = await reload.run();
    expect(outcome.kind).toBe('done');
    expect(outcome.checks.map(check => check.state)).toEqual(['restored']);
    expect(hold).toHaveBeenCalledOnce();
    expect(drop).toHaveBeenCalledWith(scope);
    expect(databases.of()).not.toBe(before);
    expect(controller.task).toMatchObject({ context: { taskId: 'task' }, saved: 1 });
    expect(controller.teamDatabase()).toBe(databases.of());
    expect(controller.takeLocalCopyReports()).toEqual(
      expect.arrayContaining([
        { type: 'resolved', id: 'local-copy:reload' },
        { type: 'resolved', id: 'local-copy:mirror' }
      ])
    );
    await vi.waitFor(() => expect(kept).toHaveBeenCalled());
    expect(await controller.tasks.repairStore!.get(scope)).toBeUndefined();
  });

  it('原分支在本机损坏、上面的另存早已被服务端接受却落不了地：不挡住重新载入，载入之后这条记录随旧副本撤下（ADMIN-US-236 AC#7）', async () => {
    const fixture = await damaged();
    const { controller, databases } = fixture;
    const request = await lostFork(fixture);
    const original = controller.task!.branchId;
    await controller.switchBranch(null);
    databases.of().corrupt(original);
    await expect(controller.confirmRequest(request.operationId)).rejects.toMatchObject({
      code: 'commit_graph_corrupted'
    });
    const reload = controller.reloadCopy();
    expect(await reload.prepare()).toMatchObject({ kind: 'unreadable', branches: [{ taskId: 'task' }] });
    await reload.release('task');
    expect(await reload.prepare()).toMatchObject({ kind: 'ready' });
    expect((await reload.run()).kind).toBe('done');
    expect(controller.pendingRequests()).toEqual([]);
    await controller.openTask(String(request.command!['id']));
    expect(controller.task).toMatchObject({ name: 'Saved fork', remoteHead: request.range!.head, unpushed: 0 });
  });

  it('服务端已接受的另存在本机落地时一时断网：预检停下，再试一次落地之后才往下走（ADMIN-US-236 AC#7）', async () => {
    const fixture = await damaged();
    const { controller, exchange, space } = fixture;
    await uploadFromAnotherDevice(space);
    const request = await lostFork(fixture, false);
    exchange.mockRejectedValueOnce(new TypeError('network'));
    const reload = controller.reloadCopy();
    expect(await reload.prepare()).toMatchObject({ kind: 'blocked' });
    expect(controller.pendingRequests()).toMatchObject([{ operationId: request.operationId, code: 'network' }]);
    expect(await reload.prepare()).toMatchObject({ kind: 'ready' });
    expect(controller.pendingRequests()).toEqual([]);
  });

  it('另一个标签页有未保存的输入：停在预检、写明是哪个标签页，本机副本没有被移除；本页有未保存的输入时不开始（AC#8）', async () => {
    const { controller, drop, hold } = await damaged({ unsaved: true });
    expect(await controller.reloadCopy().prepare()).toMatchObject({
      kind: 'blocked',
      reason: '标签页「{v0}」有未保存的输入：先在那里保存或取消，再重新载入',
      values: { v0: '/workbench/entities' }
    });
    expect(drop).not.toHaveBeenCalled();
    expect(hold).not.toHaveBeenCalled();
    controller.unsavedInput = true;
    expect(() => controller.reloadCopy()).toThrow(expect.objectContaining({ code: 'unsaved' }));
  });

  it('离线或已不是成员：停在预检，写明原因', async () => {
    const { controller } = await damaged();
    controller.online = false;
    expect(await controller.reloadCopy().prepare()).toMatchObject({
      kind: 'blocked',
      reason: '重新载入要从云端取回数据：联网后再试'
    });
    controller.online = true;
    vi.mocked(controller.reader.workspaces).mockResolvedValue([]);
    expect(await controller.reloadCopy().prepare()).toMatchObject({
      kind: 'blocked',
      reason: '你已不是工作台的成员，不能从云端重新载入'
    });
  });

  it('应用较旧：预检重读团队页后停下并提示刷新，本机副本没有被移除；预检之后工作台才升级的，移除之前同样停下（ADMIN-US-292 AC#5）', async () => {
    const { controller, databases, drop, hold } = await damaged();
    const before = databases.of();
    const version = controller.snapshot!.schemaVersion;
    controller.appSchemaVersion = version;
    const page = teamPageOf(controller.snapshot!);
    const reload = controller.reloadCopy();
    expect(await reload.prepare()).toMatchObject({ kind: 'ready' });
    vi.mocked(controller.reader.team).mockResolvedValue({
      ...page,
      revision: page.revision + 1,
      schemaVersion: version + 1
    });
    await controller.refresh(true);
    await expect(reload.run()).rejects.toMatchObject({
      code: 'schema-mismatch',
      message: '应用有更新，刷新页面后可用'
    });
    controller.snapshot = { ...controller.snapshot!, schemaVersion: version };
    vi.mocked(controller.reader.team).mockResolvedValue({
      ...page,
      revision: page.revision + 2,
      schemaVersion: version + 1
    });
    expect(await controller.reloadCopy().prepare()).toMatchObject({
      kind: 'blocked',
      reason: '应用有更新，刷新页面后可用'
    });
    expect(hold).not.toHaveBeenCalled();
    expect(drop).not.toHaveBeenCalled();
    expect(databases.of()).toBe(before);
    expect(controller.task).toMatchObject({ context: { taskId: 'task' }, saved: 1 });
  });

  it('停用原因：没有修复包存储、或本页没有移除副本的入口时写明原因', async () => {
    const { controller } = await damaged();
    expect(controller.reloadBlocked).toBeNull();
    undoDropper?.();
    undoDropper = undefined;
    expect(controller.reloadBlocked).toBe('此页面不能移除工作台副本，无法重新载入本机副本');
    expect(() => controller.reloadCopy()).toThrow('此页面不能移除工作台副本，无法重新载入本机副本');
  });

  it('另一个标签页在修复：本页关库、遮住（不离开工作台、不按地址重新进入）；修复完成的通知到达后不刷新即重开', async () => {
    const { controller, databases } = await damaged();
    const database = databases.of();
    await controller.holdForRepair();
    expect(controller.repairHeld).toBe(true);
    expect(controller.gate).toMatchObject({ reason: 'busy', operation: 'repair', remote: true });
    expect(controller.task).toBeNull();
    expect(database.closed).toBe(true);
    expect(controller.workspace).not.toBeNull();
    controller.keepCopy();
    expect(controller.repairHeld).toBe(false);
    await vi.waitFor(() => expect(controller.task).toMatchObject({ context: { taskId: 'task' } }));
    expect(controller.gate).toBeNull();
  });

  it('重新载入在中途被打断（修复包已过了导出那一步）：再进入工作台时起 repairing 遮罩，写明修复未完成；只有导出那一步的修复包不算', async () => {
    const { controller } = await damaged();
    const store = controller.tasks.repairStore!;
    const pack = {
      kind: 'reload',
      step: 'exported',
      origin: 'task',
      branches: [],
      unreadable: [],
      released: [],
      abandoned: false,
      plans: {},
      acknowledged: []
    } as const;
    await store.put(scope, pack);
    await controller.leaveWorkspace();
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(controller.gate).toBeNull();
    controller.takeLocalCopyReports();
    await store.put(scope, { ...pack, step: 'removing' });
    await controller.leaveWorkspace();
    await controller.selectWorkspace({ teamId: 'team', appId: 'assets', name: 'Team' });
    expect(controller.gate).toEqual({ reason: 'repairing' });
    // 需要处理里的重新载入条目同样标明修复未完成，动作换成「继续修复」（AC#6）
    const reports = controller.takeLocalCopyReports();
    expect(reports).toMatchObject([
      {
        type: 'found',
        item: {
          id: 'local-copy:reload',
          reason: '本机副本修复未完成：导出的修改仍在此设备上，修复完成之前不能编辑；点继续修复，结果与一次做完相同',
          actions: [{ id: 'resume' }]
        }
      }
    ]);
  });
});
