/**
 * 控制器的命令去向（ADMIN-US-290 阶段 E2，T33 前端、T36～T40，故事 AC#14）：真的控制器、本机记录、`CommandRoute` 与传输，经 HTTP 发到内存里的
 * 组合入口——平台的命令入口挂着常设扩展，别的命令到 Admin 的命令入口。核对走平台的十三种一种也不发到 Admin 的命令地址；回复丢失、没有
 * 收到、超过回执保留期、升级之前的记录各怎么处理；以及翻译期间换了账号、读不到详情、换不了令牌时不留下错误的记录、不误退出登录。
 *
 * 每一步命令本身的规则由服务端的用例核对；断网与网关错误是替身。重发之间的等待用假时钟跳过。
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type Identity } from '../model.js';
import { readFailure } from '../read-source.js';
import { rolePresets } from '../roles.js';
import { namespaceOf } from '../schema.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from '../server/admin-stack.testing.js';
import { seedMember } from '../server/memory.testing.js';
import { commandCalls } from '../source-checks.testing.js';
import { teamCommandTypes, type TeamCommandType } from '../team-commands/families.js';
import { CollaborationController } from './controller.js';
import {
  retiredPendingNotice,
  untranslatedPendingNotice,
  untranslatedRecord,
  type PendingRequest
} from './pending-requests.js';
import { memoryRepairStore } from './repair-store.js';
import { autoRetryWindowMs, pendingPrefix, TaskLedger } from './task-ledger.js';
import type { TeamScope } from './team-database.js';
import { browserServer, memoryDownload, stackReads, type SentRequest } from './team-server.testing.js';
import { insertRecords, memoryStorage, MemoryTeamDatabase } from './team.testing.js';
import { teamPageOf, teamSummary } from './view.testing.js';

const root = 'id';
const namespace = namespaceOf(assetSchema)('AssetCategory');
const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const alice = person('alice');
const bob = person('bob');
const carol = person('carol');
const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
const aliceTask = { ...scope, taskId: 'task' };
const partition = '/teams/team/apps/assets/';
/** Admin 命令入口的地址：走平台的一种也不能发到这里。 */
const adminUrl = '/workspaces/team/assets/commands';
/** 要审批的主干保护。 */
const oneStage = [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }];

const controllers: CollaborationController[] = [];
afterEach(() => {
  vi.useRealTimers();
  controllers.splice(0).forEach(controller => controller.dispose());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 等到结束，跳过重发之间的等待；拒绝作为值交回。 */
async function settled<T>(work: Promise<T>): Promise<T | CollaborationError> {
  let done = false;
  const outcome = work
    .catch((error: unknown) => error as CollaborationError)
    .finally(() => {
      done = true;
    });
  while (!done) {
    await vi.advanceTimersByTimeAsync(250);
    await new Promise(resolve => setImmediate(resolve));
  }
  return outcome;
}

/** 浏览器的几样全局对象：联网，存储各自是空的。 */
function stubBrowser(): void {
  const storage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key)
    };
  };
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('sessionStorage', storage());
}

/**
 * 管理员 alice 登录着、停在自己的分支 `task` 上的控制器；bob 与 carol 是另外两名成员，他们的命令直接在服务端执行。
 */
async function scene() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stubBrowser();
  let serial = 0;
  const environment = () => ({ now: Date.now(), id: () => `server-${++serial}` });
  const stack = AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin: alice, schema: assetSchema },
    { now: Date.now(), id: () => root }
  );
  const { state } = stack;
  seedMember(state, bob, rolePresets.admin);
  seedMember(state, carol, rolePresets.merger);
  /** 在服务端直接执行一条命令。 */
  const as = (user: Identity, command: Record<string, unknown>) =>
    stack.run(user, { operationId: `server-op-${++serial}`, ...command } as Command, environment());
  /** 向一条云端分支推送一个新增分类的版本；交回版本标识。 */
  const pushTo = async (user: Identity, taskId: string) => {
    const expectedHead = state.tasks[taskId].head;
    const commit = taskCommit({
      id: `${taskId}-${++serial}`,
      parent: expectedHead,
      authorId: user.id,
      message: taskId,
      changes: diffAssets(
        {},
        { [`row-${serial}`]: { entity: 'AssetCategory', fields: { name: `${taskId}${serial}` } } }
      )
    });
    await as(user, { type: 'upload', register: null, taskId, expectedHead, commits: [commit] });
    return commit.commitId;
  };
  const task = (user: Identity, id: string) => as(user, { type: 'task', id, name: id, expectedHead: state.head });
  await task(alice, 'task');

  const server = browserServer(stack, '/test');
  vi.stubGlobal('fetch', server.fetch);
  const storage = memoryStorage();
  const ledger = new TaskLedger(storage);
  const databases = new Map<string, MemoryTeamDatabase>();
  const open = async (at: TeamScope) => {
    const key = JSON.stringify([at.userId, at.teamId, at.appId]);
    const database = databases.get(key) ?? new MemoryTeamDatabase(at);
    databases.set(key, database);
    return database;
  };
  const controller = new CollaborationController('/test', open, ledger, undefined, undefined, memoryRepairStore());
  controllers.push(controller);
  /** 当前会话：令牌属于此刻登录的人。 */
  const getSession = vi.fn(async (): Promise<{ data: { session: object | null }; error: Error | null }> => {
    const { id } = controller.user!;
    return { data: { session: { access_token: stack.server.tokenOf(id), user: { id } } }, error: null };
  });
  vi.spyOn(controller.session, 'auth', 'get').mockReturnValue({ auth: { getSession } } as unknown as SupabaseClient);
  const doubles = stackReads(stack);
  const reads = {
    receipt: vi.spyOn(controller.reader, 'receipt').mockImplementation(doubles.receipt),
    refHead: vi.spyOn(controller.reader, 'refHead').mockImplementation(doubles.refHead),
    pullRequest: vi.spyOn(controller.reader, 'pullRequest').mockImplementation(doubles.pullRequest),
    candidateSummary: vi.spyOn(controller.reader, 'candidateSummary').mockImplementation(doubles.candidateSummary),
    reviewBranch: vi.spyOn(controller.reader, 'reviewBranch').mockImplementation(doubles.reviewBranch),
    issueRecords: vi.spyOn(controller.reader, 'issueRecords').mockImplementation(doubles.issueRecords)
  };
  vi.spyOn(controller.reader, 'reviewInbox').mockResolvedValue([]);
  vi.spyOn(controller.reader, 'schema').mockResolvedValue(assetSchema);
  vi.spyOn(controller.reader, 'team').mockImplementation(async () => teamPageOf(teamSummary(state, alice)));
  const download = memoryDownload(stack);
  vi.spyOn(controller.downloads, 'page').mockImplementation(async (_workspace, branch, after) =>
    download(branch, after)
  );
  controller.user = alice;
  controller.workspace = { teamId: 'team', appId: 'assets', name: 'Team' };
  controller.snapshot = teamSummary(state, alice);
  await controller.tasks.login('alice');
  await controller.openTask('task');
  const database = [...databases.values()][0];

  /** 在当前分支上保存一条新的分类并存成一个版本。 */
  const save = async (id: string) => {
    const row = { entity: 'AssetCategory', fields: { name: id } };
    await insertRecords(database, { [id]: row }, ['AssetCategory']);
    // 内存桩记的命名空间是占位的；真的服务端按数据模式清单核对它
    for (const unit of database.branch().entries) Object.assign(unit, { namespace });
    await controller.commitConfirmed(id, await database.tree.status());
  };
  /** 发出的命令，不算只读的请求。 */
  const posts = () => server.sent.filter(({ method }) => method === 'POST');
  const pathOf = ({ method, path }: SentRequest) => `${method} ${path.replace(partition, '')}`;
  /** bob 送审一条带一个版本的新分支；交回审核与合并要带的几项。 */
  const submitted = async (id: string) => {
    await task(bob, id);
    const expectedSource = await pushTo(bob, id);
    await as(bob, { type: 'submit', id: `pr-${id}`, taskId: id, title: id, description: '', expectedSource });
    return previewOf(`pr-${id}`);
  };
  /** 一条变更请求当前的合并预览。 */
  const previewOf = (prId: string) => {
    const { id, source, target } = state.candidates[state.prs[prId].candidateId!];
    return { prId, candidateId: id, expectedSource: source, expectedTarget: target };
  };
  /**
   * 本机存着的待确认记录的键，两个账号的都算。核对「不留记录」用它：没有平台请求的记录 `pendingRequests()` 不列出（`untranslatedRecord`），
   * 没有发出的命令误留下的正是这一种，列表总是空的。
   */
  const storedPending = () => {
    const prefixes = [alice, bob].map(({ id: userId }) => pendingPrefix({ ...scope, userId }));
    return [...storage.keys()].filter(key => prefixes.some(prefix => key.startsWith(prefix)));
  };
  /** 断网：一次回应都没有，请求没有到服务端。 */
  const offline = async (): Promise<Response> => {
    throw new TypeError('network');
  };
  /** 回复丢失：命令到了服务端、也执行了，浏览器没有收到回应；只读的请求照常。 */
  const lost = async (deliver: () => Promise<Response>, { method }: SentRequest): Promise<Response> => {
    const response = await deliver();
    if (method === 'GET') return response;
    throw new TypeError('reply lost');
  };
  /** 命令没有到服务端；只读的请求照常。 */
  const dropped = (deliver: () => Promise<Response>, { method }: SentRequest) =>
    method === 'GET' ? deliver() : offline();
  return {
    controller,
    stack,
    state,
    server,
    ledger,
    storage,
    storedPending,
    database,
    reads,
    getSession,
    as,
    task,
    pushTo,
    submitted,
    previewOf,
    save,
    posts,
    pathOf,
    offline,
    lost,
    dropped,
    policy: { type: 'policy', stages: [], expectedVersion: 1 }
  };
}
type Scene = Awaited<ReturnType<typeof scene>>;

/** 重新载入页面：同一份本机记录上新建的控制器，alice 登录着、停在同一个工作台，画过一次（升级之前的记录在这时清掉并提示）。 */
function reloaded({ controller, storage }: Scene): CollaborationController {
  const fresh = new CollaborationController('/test', async at => new MemoryTeamDatabase(at), new TaskLedger(storage));
  controllers.push(fresh);
  Object.assign(fresh, { user: alice, workspace: controller.workspace });
  fresh.changed();
  return fresh;
}

/** alice 推送了自己的分支并发起一条变更请求；交回变更请求与来源头。 */
async function ownRequest(world: Scene, type: 'pr' | 'submit' = 'submit') {
  const source = await world.pushTo(alice, 'task');
  const command = { type, id: 'pr-own', taskId: 'task', title: '调价', description: '' };
  await world.as(alice, { ...command, ...(type === 'pr' ? { target: 'shared' } : { expectedSource: source }) });
  return { prId: 'pr-own', source };
}

/** 一种命令：铺垫之后要发的命令，发到平台的哪条路径。 */
interface Row {
  readonly title: string;
  readonly type: TeamCommandType;
  readonly path: string;
  readonly prepare: (world: Scene) => Promise<Record<string, unknown>>;
  /** 执行之后状态里看得到的结果 */
  readonly done: (state: AdminTestStack['state']) => unknown;
}
const rows: readonly Row[] = [
  {
    title: '新建草稿',
    type: 'pr',
    path: 'pulls',
    prepare: async ({ pushTo }) => {
      await pushTo(alice, 'task');
      return { type: 'pr', id: 'pr-own', taskId: 'task', title: '调价', description: '', target: 'shared' };
    },
    done: ({ prs }) => prs['pr-own'].status === 'draft'
  },
  {
    title: '一步送审',
    type: 'submit',
    path: 'pulls/submit',
    prepare: async ({ pushTo }) => {
      const expectedSource = await pushTo(alice, 'task');
      return { type: 'submit', id: 'pr-own', taskId: 'task', title: '调价', description: '', expectedSource };
    },
    done: ({ prs }) => prs['pr-own'].status === 'review'
  },
  {
    title: '送审一条草稿',
    type: 'submit',
    path: 'pulls/pr-own/transition',
    prepare: async world => {
      const { source: expectedSource } = await ownRequest(world, 'pr');
      return { type: 'submit', id: 'pr-own', taskId: 'task', title: '新标题', description: '', expectedSource };
    },
    done: ({ prs }) => prs['pr-own'].status === 'review' && prs['pr-own'].title === '新标题'
  },
  {
    title: '一键合并到主干',
    type: 'merge_branch',
    path: 'pulls/merge-branch',
    prepare: async ({ as, policy, pushTo }) => {
      await as(alice, policy);
      const expectedSource = await pushTo(alice, 'task');
      return { type: 'merge_branch', taskId: 'task', title: '调价', description: '', expectedSource };
    },
    done: ({ prs }) => Object.values(prs).some(({ taskId, status }) => taskId === 'task' && status === 'merged')
  },
  {
    title: '关闭变更请求',
    type: 'pr_state',
    path: 'pulls/pr-own/transition',
    prepare: async world => {
      const { prId } = await ownRequest(world);
      return { type: 'pr_state', prId, status: 'closed', expectedRevision: world.state.prs[prId].revision };
    },
    done: ({ prs }) => prs['pr-own'].status === 'closed'
  },
  {
    title: '重新生成合并预览',
    type: 'candidate',
    path: 'pulls/pr-own/candidates',
    prepare: async world => {
      const { prId } = await ownRequest(world);
      const { candidateId, revision } = world.state.prs[prId];
      expect(candidateId).not.toBeNull();
      return { type: 'candidate', prId, expectedRevision: revision, resolutions: [] };
    },
    done: ({ candidates }) => Object.values(candidates).filter(({ prId }) => prId === 'pr-own').length === 2
  },
  {
    title: '批准',
    type: 'review',
    path: 'pulls/pr-b/reviews',
    prepare: async ({ submitted }) => {
      const { prId, candidateId, expectedSource } = await submitted('b');
      return {
        type: 'review',
        prId,
        candidateId,
        expectedSource,
        decision: 'approve',
        reason: '',
        expectedRevision: 0
      };
    },
    done: ({ reviews }) => reviews.some(review => review.prId === 'pr-b' && review.reviewerId === 'alice')
  },
  {
    title: '撤销阻塞意见',
    type: 'dismiss',
    path: 'pulls/pr-b/reviews',
    prepare: async ({ as, submitted }) => {
      const { prId, candidateId, expectedSource } = await submitted('b');
      const blocking = { type: 'review', prId, candidateId, expectedSource, decision: 'request_changes' };
      await as(carol, { ...blocking, reason: '改一下', expectedRevision: 0 });
      return { type: 'dismiss', prId, reviewerId: 'carol', reason: '已经改好', expectedRevision: 1 };
    },
    done: ({ reviews }) => reviews.some(review => review.prId === 'pr-b' && review.decision === 'dismiss')
  },
  {
    title: '合并',
    type: 'merge',
    path: 'pulls/pr-b/merge',
    prepare: async ({ as, policy, submitted }) => {
      await as(alice, policy);
      return { type: 'merge', ...(await submitted('b')) };
    },
    done: ({ prs }) => prs['pr-b'].status === 'merged'
  },
  {
    title: '批准并合并',
    type: 'approve_merge',
    path: 'pulls/pr-b/approve-merge',
    prepare: async ({ submitted }) => ({
      type: 'approve_merge',
      ...(await submitted('b')),
      reason: '',
      expectedRevision: 0
    }),
    done: ({ prs }) => prs['pr-b'].status === 'merged'
  },
  {
    title: '开启自动合并',
    type: 'auto_merge',
    path: 'pulls/pr-own/auto-merge',
    prepare: async world => {
      const { prId } = await ownRequest(world);
      return { type: 'auto_merge', prId, enabled: true, expectedRevision: world.state.prs[prId].revision };
    },
    done: ({ prs }) => prs['pr-own'].autoMerge !== null
  },
  {
    title: '修改主干保护',
    type: 'policy',
    path: 'workbench/policy',
    prepare: async () => ({ type: 'policy', stages: oneStage, expectedVersion: 1 }),
    done: ({ policy }) => policy.version === 2
  }
];

describe('走平台的十三种一种也不发到 Admin 的命令地址（ADMIN-US-290 阶段 E2，§4.3）', () => {
  it('表里的每一种都核对到了：推送与登记数据模式各有自己的用例', () => {
    expect(new Set(['upload', 'schema', ...rows.map(({ type }) => type)])).toEqual(new Set(teamCommandTypes));
  });

  it.each(rows)('$title（$type）：先到平台查回执，再发到 $path，执行一次', async ({ type, path, prepare, done }) => {
    const world = await scene();
    const { controller, server, state, posts, pathOf } = world;
    const command = await prepare(world);
    expect(command['type']).toBe(type);
    await controller.run(command, 'op');
    expect(done(state)).toBe(true);
    expect(posts().map(pathOf)).toEqual([`POST ${path}`]);
    expect(pathOf(server.sent[0])).toBe('GET receipts/pulls/op');
    expect(server.sent.every(sent => sent.path.startsWith(partition))).toBe(true);
    // Admin 的回执表里没有它，也不去那里查
    expect(state.receipts).not.toHaveProperty('op');
    expect(world.reads.receipt).not.toHaveBeenCalled();
    expect(controller.pendingRequests()).toEqual([]);
  });

  it('推送（upload）：已登记的分支与第一次推送才登记的分支都发到平台的推送接口，登记信息在 meta 里', async () => {
    const { controller, server, state, save, posts, pathOf } = await scene();
    await save('first');
    await controller.uploadVersions();
    expect(state.tasks['task'].head).toBe(controller.task!.localHead);
    await controller.createBranch('盘点', 'stay');
    await save('second');
    await controller.uploadVersions();
    const { taskId } = controller.task!.context;
    expect(state.tasks[taskId]).toMatchObject({ name: '盘点', ownerId: 'alice', head: controller.task!.localHead });
    expect(controller.task).toMatchObject({ registered: true, unpushed: 0, uploads: [] });
    expect(posts().map(pathOf)).toEqual(['POST commits', 'POST commits']);
    expect(server.sent.map(pathOf).filter(path => path.startsWith('GET receipts/commits/'))).toHaveLength(2);
    expect(server.sent.every(sent => sent.path.startsWith(partition))).toBe(true);
    const [plain, registering] = posts().map(
      ({ body }) => JSON.parse(body!) as { meta: object; expectedHead: unknown }
    );
    expect(plain.meta).not.toHaveProperty('register');
    expect(registering).toMatchObject({ expectedHead: null, meta: { register: { name: '盘点', base: root } } });
  });

  it('登记数据模式（schema）：会话里发不出，什么都没有发出、不留记录', async () => {
    const { controller, server, storedPending } = await scene();
    const schema = { ...assetSchema, schemaVersion: 2 };
    await expect(controller.run({ type: 'schema', schema, expectedVersion: 1 })).rejects.toMatchObject({
      code: 'forbidden'
    });
    expect(server.sent).toEqual([]);
    expect(storedPending()).toEqual([]);
  });

  it('Admin 自己的命令照旧发到 Admin 的命令地址，回执查 Admin 的', async () => {
    const { controller, server, state, reads } = await scene();
    await controller.run({ type: 'rename_task', taskId: 'task', name: '改名', expectedRevision: 0 }, 'op-rename');
    expect(state.tasks['task'].name).toBe('改名');
    expect(server.sent.map(({ method, path }) => `${method} ${path}`)).toEqual([`POST ${adminUrl}`]);
    expect(reads.receipt).toHaveBeenCalledWith(controller.workspace, 'op-rename');
  });

  it('源码里只有 CommandRoute 用命令入口的客户端发命令、只有它读 Admin 的回执', () => {
    const directory = new URL('.', import.meta.url);
    const sources = readdirSync(directory).filter(name => /\.ts$/.test(name) && !/\.(spec|testing)\.ts$/.test(name));
    const using = (pattern: RegExp) =>
      sources.filter(name => pattern.test(readFileSync(new URL(name, directory), 'utf8')));
    expect(sources.length).toBeGreaterThan(100);
    expect(using(commandCalls.send)).toEqual(['command-route.ts']);
    expect(using(commandCalls.receipt)).toEqual(['command-route.ts']);
    expect(using(commandCalls.address)).toEqual(['api.ts']);
  });
});

describe('结果不确定之后（故事 AC#14，§4.4）', () => {
  it('回复丢失的命令：自动重发共四次、逐字节相同，服务端只执行一次；留下待确认记录，「确认结果」查到已接受就清掉，不再发出', async () => {
    const { controller, server, state, posts, pathOf, policy, lost } = await scene();
    server.answer(lost);
    expect(await settled(controller.run(policy, 'op'))).toMatchObject({ code: 'network' });
    expect(posts()).toHaveLength(4);
    expect(new Set(posts().map(({ path, body }) => `${path} ${body}`)).size).toBe(1);
    expect(state.policy.version).toBe(2);
    expect(controller.pendingRequests()).toEqual([
      expect.objectContaining({ operationId: 'op', type: 'policy', code: 'network', missing: false })
    ]);
    server.answer();
    expect(await settled(controller.confirmRequest('op'))).toBe('accepted');
    expect(pathOf(server.sent.at(-1)!)).toBe('GET receipts/pulls/op');
    expect(posts()).toHaveLength(4);
    expect(controller.pendingRequests()).toEqual([]);
  });

  it('回复丢失的推送：同样共四次、逐字节相同，记录只存幂等键与版本范围；按回执确认之后记成已推送，不再发出', async () => {
    const { controller, server, state, save, posts, pathOf, ledger, lost } = await scene();
    await save('first');
    const head = controller.task!.localHead;
    server.answer(lost);
    expect(await settled(controller.uploadVersions())).toMatchObject({ code: 'network' });
    expect(posts().map(pathOf)).toEqual(Array.from({ length: 4 }, () => 'POST commits'));
    expect(new Set(posts().map(({ body }) => body)).size).toBe(1);
    expect(state.tasks['task'].head).toBe(head);
    const [record] = controller.pendingRequests();
    expect(record).toMatchObject({ type: 'upload', command: null, range: { expectedHead: root, head } });
    expect(record).not.toHaveProperty('team');
    server.answer();
    expect(await settled(controller.confirmRequest(record.operationId))).toBe('accepted');
    expect(posts()).toHaveLength(4);
    expect(controller.pendingRequests()).toEqual([]);
    expect(ledger.read(aliceTask)).toMatchObject({ remoteHead: head, uploads: [] });
  });

  it('服务端没有收到：「确认结果」写明没有收到、记录保留，不发出任何命令；「重试」原样再发存下的请求', async () => {
    const { controller, server, state, posts, policy, dropped } = await scene();
    server.answer(dropped);
    expect(await settled(controller.run(policy, 'op'))).toMatchObject({ code: 'network' });
    const sent = posts()[0];
    server.answer();
    expect(await settled(controller.confirmRequest('op'))).toBe('missing');
    expect(controller.pendingRequests()).toEqual([expect.objectContaining({ operationId: 'op', missing: true })]);
    expect(posts()).toHaveLength(4);
    await controller.retryRequest('op');
    expect(posts()).toHaveLength(5);
    expect(posts()[4]).toEqual(sent);
    expect(state.policy.version).toBe(2);
    expect(controller.pendingRequests()).toEqual([]);
  });

  it('超过回执保留期：「重试」不自动发出、记录保留；用户核对后「重新发送」，发的仍是存下的那一份', async () => {
    const { controller, server, posts, policy, ledger, dropped } = await scene();
    server.answer(dropped);
    await settled(controller.run(policy, 'op'));
    const sent = posts()[0];
    server.answer();
    const record = ledger.pendingRequest(scope, 'op')!;
    ledger.writePending(scope, { ...record, createdAt: Date.now() - autoRetryWindowMs - 1 });
    expect(await settled(controller.retryRequest('op'))).toMatchObject({ code: 'expired' });
    expect(posts()).toHaveLength(4);
    expect(controller.pendingRequests()).toHaveLength(1);
    await controller.resendRequest('op');
    expect(posts().at(-1)).toEqual(sent);
    expect(controller.pendingRequests()).toEqual([]);
  });

  it('带修订号的命令重试时不重新翻译：期间变更请求又变了，发的仍是原来的修订号，按「版本已变化」拒绝、记录清掉', async () => {
    const world = await scene();
    const { controller, server, state, posts, as, dropped } = world;
    const { prId } = await ownRequest(world);
    const { revision } = state.prs[prId];
    const command = { type: 'auto_merge', prId, enabled: true, expectedRevision: revision };
    server.answer(dropped);
    await settled(controller.run(command, 'op'));
    const sent = posts()[0];
    await as(alice, { type: 'candidate', prId, expectedRevision: revision, resolutions: [] });
    server.answer();
    expect(await settled(controller.retryRequest('op'))).toMatchObject({
      code: 'stale',
      details: { current: state.prs[prId].revision }
    });
    expect(posts().at(-1)).toEqual(sent);
    expect(controller.pendingRequests()).toEqual([]);
  });

  it('推送被判分叉：带回云端头，不留待确认记录，本机的版本还在', async () => {
    const { controller, save, pushTo, ledger } = await scene();
    await save('mine');
    const remoteHead = await pushTo(alice, 'task');
    vi.spyOn(controller.reader, 'history').mockResolvedValue({ commits: [], nextBefore: null });
    await expect(controller.uploadVersions()).rejects.toMatchObject({ code: 'diverged', details: { remoteHead } });
    expect(controller.pendingRequests()).toEqual([]);
    expect(ledger.read(aliceTask)!.uploads).toHaveLength(1);
  });
});

describe('升级之前的浏览器留下的待确认记录（ADMIN-US-290 阶段 E2，T38）', () => {
  /** 阶段 C 的客户端写下的记录：没有发给平台的请求。 */
  const written = (type: string): PendingRequest => ({
    operationId: `old-${type}`,
    type,
    branchId: null,
    branchName: null,
    command: { type },
    range: null,
    createdAt: Date.now(),
    code: 'network',
    missing: false
  });
  const write = ({ storage }: Scene, types: readonly string[]) => {
    for (const type of types) storage.setItem(`${pendingPrefix(scope)}old-${type}`, JSON.stringify(written(type)));
  };

  it('走平台、没有存下平台请求的清掉并提示一次，什么都不发出；推送与 Admin 自己的命令留着', async () => {
    const world = await scene();
    const { controller, server, storage } = world;
    const retired = teamCommandTypes.filter(type => type !== 'upload');
    expect(retired.every(type => untranslatedRecord(written(type)))).toBe(true);
    // 换到这个工作台：进入时本机已有这些记录
    controller.workspace = { teamId: 'team', appId: 'orders', name: 'Orders' };
    controller.changed();
    controller.workspace = { teamId: 'team', appId: 'assets', name: 'Team' };
    write(world, [...retired, 'upload', 'thread']);
    expect(
      controller
        .pendingRequests()
        .map(({ type }) => type)
        .sort()
    ).toEqual(['thread', 'upload']);
    const fresh = reloaded(world);
    expect(fresh.message).toBe(untranslatedPendingNotice);
    for (const type of retired) expect(storage.getItem(`${pendingPrefix(scope)}old-${type}`)).toBeNull();
    expect(fresh.pendingRequests()).toHaveLength(2);
    fresh.notify('');
    fresh.changed();
    expect(fresh.message).toBe('');
    expect(server.sent).toEqual([]);
  });

  it('阶段 M 与阶段 C 的都有：各提示各的，先清成员与邀请的，它的提示清掉之后再清另一种', async () => {
    const world = await scene();
    const { storage } = world;
    write(world, ['member', 'merge']);
    const fresh = reloaded(world);
    expect(fresh.message).toBe(retiredPendingNotice);
    expect(storage.getItem(`${pendingPrefix(scope)}old-merge`)).not.toBeNull();
    fresh.notify('');
    fresh.changed();
    expect(fresh.message).toBe(untranslatedPendingNotice);
    expect(storage.getItem(`${pendingPrefix(scope)}old-merge`)).toBeNull();
    fresh.notify('');
    fresh.changed();
    expect(fresh.message).toBe('');
  });
});

describe('没有发出的不留记录（ADMIN-US-290 阶段 E2，§4.4）', () => {
  it('翻译期间退出登录：命令不发出、按已切换拒绝，两个账号名下都没有记录', async () => {
    const world = await scene();
    const { controller, server, posts, storedPending } = world;
    const { prId } = await ownRequest(world);
    const reading = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    server.answer(async (deliver, { path }) => {
      if (!path.endsWith(`pulls/${prId}`)) return deliver();
      reading.resolve();
      await release.promise;
      return deliver();
    });
    const command = { type: 'auto_merge', prId, enabled: true, expectedRevision: world.state.prs[prId].revision };
    const running = settled(controller.run(command, 'op'));
    await reading.promise;
    await controller.lock();
    controller.user = bob;
    release.resolve();
    expect(await running).toMatchObject({ code: 'cancelled' });
    expect(posts()).toEqual([]);
    expect(world.state.prs[prId].autoMerge).toBeNull();
    expect(storedPending()).toEqual([]);
  });

  it('登记分支的推送在读分支头的期间换了账号：不发出、不留待确认记录，版本留在本机记录里', async () => {
    const { controller, save, posts, reads, ledger, storedPending } = await scene();
    await controller.createBranch('盘点', 'stay');
    await save('first');
    const { context } = controller.task!;
    const reading = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    reads.refHead.mockImplementationOnce(async () => {
      reading.resolve();
      await release.promise;
      return null;
    });
    const running = settled(controller.uploadVersions());
    await reading.promise;
    await controller.lock();
    controller.user = bob;
    release.resolve();
    expect(await running).toMatchObject({ code: 'cancelled' });
    expect(posts()).toEqual([]);
    expect(storedPending()).toEqual([]);
    expect(ledger.read(context)!.uploads).toHaveLength(1);
  });

  it.each([
    { title: '命令', act: ({ controller, policy }: Scene) => controller.run(policy, 'op') },
    { title: '推送', act: ({ controller }: Scene) => controller.uploadVersions() }
  ])('$title：平台请求刚交回就换了账号，不会以新账号的令牌发出旧账号的请求', async ({ act }) => {
    const world = await scene();
    const { controller, posts, save, state, storedPending } = world;
    await save('first');
    const prepare = controller.commands.prepare.bind(controller.commands);
    vi.spyOn(controller.commands, 'prepare').mockImplementationOnce(async (workspace, command) => {
      const request = await prepare(workspace, command);
      await controller.lock();
      controller.user = bob;
      return request;
    });
    expect(await settled<unknown>(act(world))).toMatchObject({ code: 'cancelled' });
    expect(posts()).toEqual([]);
    expect(state.policy.version).toBe(1);
    expect(state.tasks['task'].head).toBe(root);
    expect(storedPending()).toEqual([]);
  });

  it('翻译之前读不到：命令与推送都报暂不可用、没有发出、不留待确认记录；恢复之后再推一次照常成功', async () => {
    const world = await scene();
    const { controller, server, save, posts, reads, state, storedPending } = world;
    const { prId } = await ownRequest(world);
    server.answer((deliver, { path }) =>
      path.endsWith(`pulls/${prId}`) ? Promise.resolve(new Response(null, { status: 503 })) : deliver()
    );
    const command = { type: 'auto_merge', prId, enabled: true, expectedRevision: state.prs[prId].revision };
    expect(await settled(controller.run(command))).toMatchObject({ code: 'unavailable' });
    server.answer();
    await controller.createBranch('盘点', 'stay');
    await save('first');
    const failed = readFailure(0, undefined);
    reads.refHead.mockRejectedValueOnce(failed);
    expect(await settled(controller.uploadVersions())).toBe(failed);
    expect(posts()).toEqual([]);
    expect(storedPending()).toEqual([]);
    await controller.uploadVersions();
    expect(controller.task).toMatchObject({ registered: true, unpushed: 0, uploads: [] });
  });

  it('按原幂等键再发时查到早已被接受、本机已没有记录，之后的刷新失败：没有再发出，也不留记录，下次载入不误报升级之前的操作没有确认', async () => {
    const world = await scene();
    const { controller, server, posts, policy, lost, ledger, storedPending } = world;
    server.answer(lost);
    await settled(controller.run(policy, 'op'));
    expect(storedPending()).toEqual([`${pendingPrefix(scope)}op`]);
    server.answer();
    // 另一个标签页已经确认过，记录随之清掉；这一页手上没有当时发给平台的请求
    ledger.removePending(scope, 'op');
    const failed = readFailure(0, undefined);
    vi.mocked(controller.reader.team).mockRejectedValue(failed);
    expect(await settled(controller.run(policy, 'op'))).toBe(failed);
    expect(posts()).toHaveLength(4);
    expect(storedPending()).toEqual([]);
    expect(reloaded(world).message).toBe('');
  });

  it('登记的分支名装不进平台的 meta：推送被拒，不留待确认记录，这一批也不占着；改短之后照常推送', async () => {
    const { controller, save, state } = await scene();
    // Admin 准许一万字，平台的 meta 至多 16 KiB
    await controller.createBranch('盘'.repeat(6000), 'stay');
    await save('first');
    expect(await settled(controller.uploadVersions())).toMatchObject({ code: 'invalid' });
    expect(controller.pendingRequests()).toEqual([]);
    expect(controller.task).toMatchObject({ registered: false, unpushed: 1, uploads: [] });
    await controller.renameBranch('盘点');
    await controller.uploadVersions();
    expect(controller.task).toMatchObject({ registered: true, unpushed: 0, uploads: [] });
    const { taskId } = controller.task!.context;
    expect(state.tasks[taskId]).toMatchObject({ name: '盘点', head: controller.task!.localHead });
  });

  it('平台已经拒绝、写详情要读的却读不到：拒绝是确定的，不留待确认记录；重试的记录也清掉', async () => {
    const world = await scene();
    const { controller, server, posts, reads, state, dropped } = world;
    const { prId } = await ownRequest(world);
    const { revision, candidateId } = state.prs[prId];
    const { expectedSource } = world.previewOf(prId);
    const candidate = { type: 'candidate', prId, expectedRevision: revision, resolutions: [] };
    server.answer(dropped);
    await settled(controller.run(candidate, 'op'));
    expect(controller.pendingRequests()).toHaveLength(1);
    // 守卫读过状态之后别人先改了：平台自己拒绝，回应里没有 Admin 的说明与现值
    const refusing = (code: string, details: object) =>
      server.answer(async (deliver, { method }) =>
        method === 'GET' ? deliver() : Response.json({ error: code, message: 'raced', details }, { status: 409 })
      );
    reads.pullRequest.mockRejectedValue(readFailure(0, undefined));
    refusing('conflict', {});
    const stale = await settled(controller.retryRequest('op'));
    expect(stale).toMatchObject({ code: 'stale' });
    expect(stale).toHaveProperty('details', {});
    expect(controller.pendingRequests()).toEqual([]);
    // 要回避的原因要读了才知道
    refusing('forbidden', { problem: 'self_review' });
    const review = { type: 'review', prId, candidateId, expectedSource, decision: 'approve', reason: '' };
    expect(await settled(controller.run({ ...review, expectedRevision: 0 }))).toMatchObject({ code: 'refused' });
    expect(posts()).toHaveLength(6);
    expect(controller.pendingRequests()).toEqual([]);
  });
});

describe('换不了令牌（ADMIN-US-290 阶段 E2，sessionToken）', () => {
  /** 令牌过期而连不上 Auth：supabase-js 换新令牌失败时交回的。 */
  const unreachable = async () => ({
    data: { session: null },
    error: Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError' })
  });

  it('令牌过期而连不上 Auth：查回执、发两种命令都报暂不可用，不当作会话失效退出登录，记录照旧；恢复之后照常确认', async () => {
    const { controller, server, getSession, policy, lost } = await scene();
    server.answer(lost);
    await settled(controller.run(policy, 'op'));
    server.answer();
    const { sent } = server;
    const before = sent.length;
    const signOut = vi.spyOn(controller.session, 'signOut');
    const usual = getSession.getMockImplementation()!;
    getSession.mockImplementation(unreachable);
    const rename = { type: 'rename_task', taskId: 'task', name: '改名', expectedRevision: 0 };
    for (const attempt of [
      () => controller.confirmPendingRequests(),
      () => controller.run({ ...policy, expectedVersion: 2 }, 'op-next'),
      () => controller.run(rename, 'op-rename')
    ]) {
      const error = await settled<unknown>(attempt());
      expect(error).toMatchObject({ code: 'unavailable' });
      await controller.failure(error);
      expect(controller.user).toEqual(alice);
      expect(controller.workspace).not.toBeNull();
    }
    expect(signOut).not.toHaveBeenCalled();
    expect(sent).toHaveLength(before);
    expect(controller.pendingRequests().map(({ operationId }) => operationId)).toContain('op');
    getSession.mockImplementation(usual);
    expect(await settled(controller.confirmRequest('op'))).toBe('accepted');
  });

  it('会话真的失效：查回执报会话失效，照旧退出登录；待确认记录留给重新登录之后', async () => {
    const { controller, server, getSession, policy, lost, ledger } = await scene();
    server.answer(lost);
    await settled(controller.run(policy, 'op'));
    server.answer();
    const signOut = vi.spyOn(controller.session, 'signOut');
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    const error = await settled(controller.confirmPendingRequests());
    expect(error).toMatchObject({ code: 'unauthenticated' });
    await controller.failure(error);
    expect(signOut).toHaveBeenCalled();
    expect(controller.user).toBeNull();
    expect(ledger.pendingRequests(scope)).toHaveLength(1);
  });
});
