/**
 * @fileoverview 内存里的整套服务端（ADMIN-US-290 阶段 E2，构建计划 §6.1、T43）：阶段 E2 之后的命令入口在一个进程里、不起数据库。走平台的
 * 十三种命令由共用的翻译层翻成平台请求，经平台客户端发到挂着常设扩展的命令入口（`server.fetch`）；Admin 自己的十六种由 Admin 引擎在同一份
 * 内存状态上执行，平台持有的行只经平台的存储接口与命令写，写法同 `pg-workspace.ts` 的 `PgWorkspaceWriter`。
 *
 * {@link AdminTestStack} 对用例的接口与只跑引擎的 `MemoryWorkspace` 相同：建出来、发命令、读完整的状态与各种内容。
 */
import {
  TeamCommitClient,
  TeamCommitError,
  TeamPullClient,
  type TeamCommitUploadRequest,
  type TeamWorkbench
} from '@aiao/rx-plugin-team';
import {
  deployTeamSchema,
  parseTeamPullRetargetCommand,
  retargetTeamPull,
  type TeamAppBinding,
  type TeamCommitPartition,
  type TeamPullDatabase,
  type TeamPullStore
} from '@aiao/rx-plugin-team/server';
import { MemoryTeamDatabase, memoryTeamServer, type MemoryTeamServer } from '@aiao/rx-plugin-team/testing';
import { parseCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { reviewExclusion } from '../approval.js';
import { locatedIssues } from '../derive.js';
import {
  demand,
  type Command,
  type Commit,
  type Environment,
  type Identity,
  type Member,
  type PullRequest,
  type SchemaManifest,
  type Task,
  type TaskComparison,
  type Workspace
} from '../model.js';
import { canonical } from '../records.js';
import {
  adminErrorOf,
  adminMessages,
  contestedPlaces,
  replyFactsNeeded,
  reportedRecords,
  type TeamReplyFact
} from '../team-commands/errors.js';
import type { AdminCommand, TeamCommand } from '../team-commands/families.js';
import { taskRef, teamRequestOf, type TeamCommandRequest, type TeamRequestFacts } from '../team-commands/request.js';
import { adminResultOf } from '../team-commands/result.js';
import { authorize } from './access.js';
import { commitStoreOf } from './admin-desk.testing.js';
import { isTeamCommand } from './command-driver.js';
import { stepOperationId } from './encoding.js';
import { bootstrap, settle } from './engine.js';
import { MemoryCommitStore } from './memory.testing.js';
import type { WriterContext } from './pg-workspace.js';
import { noEffects, type Effects, type NewCommit } from './plan.js';
import { defaultQuota } from './quota.js';
import { adminTrunk, bootstrapDeployId } from './repository.js';
import { signalOf } from './schema-deploy.js';
import { reportedViolations, schemaViolations } from './schemas.js';
import { runCommand } from './service.js';
import { stateChanges, type WorkspaceChanges } from './state-changes.js';
import { recordedStore, type StoreCall } from './store-calls.testing.js';
import type { CommandStore, CommitStore } from './store.js';
import {
  adminKey,
  emptyAdminState,
  freshScratch,
  memoryAdminExtension,
  type AdminAppState,
  type AdminCommandStore,
  type TxScratch
} from './team-app-store.js';
import { adminTeamExtension, type AdminExtensionOptions, type AdminTeamExtension } from './team-extension.js';
import { pullRequestOf, ruleStateOf, schemaGuards } from './team-rules.js';
import { teamSchemaOf } from './team-schema.js';
import { sideDataExtension } from './team-side-data.testing.js';
import { WorkspaceReads } from './workspace-reads.testing.js';

/** 登记数据模式的命令。 */
type SchemaCommand = Extract<Command, { type: 'schema' }>;
/** 走平台的命令。 */
/** 两份内容不同（键的先后不算）。 */
const differs = (a: unknown, b: unknown) => canonical(a) !== canonical(b);

/** 用例可以直接改、由下一条命令接手的几项。 */
const adopted: readonly (keyof Workspace)[] = ['members', 'tasks', 'policy'];
/** 逐行换成新内容的几项：没变的行留着原来的对象。其余几项变了就整个换掉。 */
const tables: readonly (keyof Workspace)[] = [
  'members',
  'tasks',
  'prs',
  'candidates',
  'reviews',
  'threads',
  'notifications',
  'receipts',
  'memberUsage',
  'audit'
];

/** 就地把一张表换成新内容；数组按先后逐行换。 */
function replaceRows(target: object, source: object): void {
  if (Array.isArray(target) && Array.isArray(source)) target.length = Math.min(target.length, source.length);
  const rows = target as Record<string, unknown>;
  for (const key of Object.keys(rows)) if (!Object.hasOwn(source, key)) delete rows[key];
  for (const [key, row] of Object.entries(source)) if (differs(rows[key], row)) rows[key] = row;
}

/** 记下每条命令按什么先后调用两边存储的内存库。 */
class RecordedDatabase extends MemoryTeamDatabase<AdminCommandStore, AdminAppState> {
  /** 最近一条走平台的命令的各次调用，见 {@link AdminTestStack.lastCalls} */
  lastCalls: readonly StoreCall[] = [];
  /** 最近一条 Admin 自己的命令的各次调用 */
  lastAdminCalls: readonly StoreCall[] = [];
  /** 最近一次事务里钩子共用的暂存 */
  scratch: TxScratch = freshScratch();

  override transaction<T>(
    work: (store: TeamPullStore, app: TeamAppBinding<AdminCommandStore>) => Promise<T>
  ): Promise<T> {
    const calls: StoreCall[] = [];
    this.lastCalls = calls;
    return super.transaction((store, app) => {
      this.scratch = app.read().scratch();
      return work(recordedStore(store, calls), recordedBinding(app, calls));
    });
  }

  override boundTransaction<T>(
    work: (
      database: TeamPullDatabase<AdminCommandStore>,
      store: TeamPullStore,
      app: TeamAppBinding<AdminCommandStore>
    ) => Promise<T>
  ): Promise<T> {
    const calls: StoreCall[] = [];
    this.lastAdminCalls = calls;
    return super.boundTransaction((database, store, app) => {
      this.scratch = app.read().scratch();
      return work(database, recordedStore(store, calls), recordedBinding(app, calls));
    });
  }
}

/** 交出的存储都记着的绑定。 */
const recordedBinding = (app: TeamAppBinding<AdminCommandStore>, calls: StoreCall[]) => ({
  read: () => recordedStore(app.read(), calls),
  write: () => recordedStore(app.write(), calls)
});

/** Admin 自己的一条命令所在的事务：绑在它上面的平台存储与命令、Admin 的存储，以及命令的上下文。 */
interface AdminTurn {
  readonly database: TeamPullDatabase<AdminCommandStore>;
  readonly platform: TeamPullStore;
  readonly admin: AdminCommandStore;
  readonly context: WriterContext;
}

/**
 * 内存里的整套服务端（见文件说明）。
 *
 * `state` 始终是同一个 {@link Workspace}，每条命令之后按平台与 Admin 两边此刻的内容就地更新。用例可以直接改成员、分支与主干保护，下一条命令
 * 先把改动写进两边再执行；别的改动没有命令写得出来，下一条命令直接报错。`state.receipts` 只有 Admin 自己的命令的回执，走平台的在
 * `database.state` 的 `receipts` 与 `pullReceipts`。
 *
 * 命令依次执行：同时发出的几条按先后各自看到前一条写下的。走平台的命令里，版本、合并预览与审计等的标识由平台与扩展生成，不取
 * `env.id()`；时刻两边都取 `env.now`。
 *
 * @example
 * ```ts
 * const stack = AdminTestStack.create({ teamId, appId, name, bootstrapKey, admin, schema }, env());
 * await stack.run(admin, { type: 'task', id: 'a', name: 'A', expectedHead: stack.state.head, operationId }, env());
 * stack.state.tasks['a']; // 平台的引用加 Admin 的登记行
 * ```
 */
export class AdminTestStack extends WorkspaceReads {
  readonly #options: Partial<AdminExtensionOptions>;
  readonly #extension: AdminTeamExtension;
  /** 主干的根与数据模式写进平台；第一条命令等它 */
  readonly #opened: Promise<void>;
  /** 上一条命令结束时的状态：用例之后直接改了什么由它比出来 */
  #seen: Workspace;
  #store: MemoryCommitStore;
  /** 平台的命令入口此刻的时钟 */
  #now: number;
  /** 排在最后的那条命令 */
  #last: Promise<unknown> = Promise.resolve();

  /** 平台的内存库，Admin 的表在它的 `state.extension` */
  readonly database: RecordedDatabase;
  /** 平台的命令入口，挂着常设扩展；自己发请求的用例把平台客户端接在 {@link AdminTestStack.fetch} 上 */
  readonly server: MemoryTeamServer<AdminCommandStore, AdminAppState>;
  readonly state: Workspace;
  /** 工作台在平台上的分区 */
  readonly partition: TeamCommitPartition;

  /** 平台此刻的提交与主干内容，装在引擎的提交存储里：只供读取，写进去的不会到平台 */
  get store(): MemoryCommitStore {
    return this.#store;
  }

  /**
   * 最近一条走平台的命令在事务里依次调用了两边存储的哪些方法：读、锁与写都在内。加载器的一个方法在 PostgreSQL 上是一次往返，这里也只算
   * 一次，它内部怎么读不另记。Admin 自己的命令不记在这里（`database.lastAdminCalls`）；连参数与结果的见 `database.lastCalls`。
   */
  get lastCalls(): readonly string[] {
    return this.database.lastCalls.map(call => call.name);
  }

  /**
   * 最近一条走平台的命令的守卫加载的局部状态（平台写之前的样子），用来断言命令只读了它涉及的行；守卫没有跑（按回执重放、在它之前就被拒）时为
   * `null`。Admin 自己的命令同样换掉它，它们没有守卫，也是 `null`。
   */
  get lastLoaded(): Workspace | null {
    return this.database.scratch.before;
  }

  private constructor(state: Workspace, root: Commit, now: number, options: Partial<AdminExtensionOptions>) {
    super();
    const quota = options.quota ?? defaultQuota;
    this.state = state;
    this.partition = { teamId: state.teamId, appId: state.appId };
    this.#options = options;
    this.#extension = adminTeamExtension({ ...options, quota });
    this.#seen = structuredClone(state);
    this.#store = new MemoryCommitStore();
    this.#store.add({ record: root, candidateId: null });
    this.#now = now;
    this.database = new RecordedDatabase({ extension: memoryAdminExtension(emptyAdminState()) });
    this.server = memoryTeamServer({
      database: this.database,
      extension: this.#extension,
      regenerateOnPush: true,
      onlyActiveReviewersBlock: true,
      deployOnlySchema: true,
      now: () => this.#now
    });
    this.#seed();
    this.#opened = this.#open(root);
  }

  /**
   * 建一个空工作台，与 `MemoryWorkspace.create()` 同样立即可用。
   *
   * @param input - 初始化的参数，同 `bootstrap()`
   * @param env - 初始化的时刻与标识
   * @param options - 部署注入的特殊业务检查（只有平台的合并预览用）与配额设置（两种命令都用）
   * @returns 工作台
   */
  static create(
    input: Parameters<typeof bootstrap>[0],
    env: Environment,
    options: Partial<AdminExtensionOptions> = {}
  ): AdminTestStack {
    const { state, root } = bootstrap(input, env);
    return new AdminTestStack(state, root, env.now, options);
  }

  /**
   * 执行一条命令：走平台的发到平台的命令入口，其余的由 Admin 引擎执行；要么全部生效、要么全部不生效。
   *
   * @param user - 调用者；平台按他的成员行判定，没有验证邮箱的视同不是成员
   * @param command - 命令，带幂等键
   * @param env - 这条命令的时刻与 Admin 引擎用的标识
   * @returns Admin 的结果
   * @throws CollaborationError Admin 的拒绝，平台的已换成 Admin 的
   * @throws Error 用例直接改了没有命令写得出来的状态
   */
  run(user: Identity, command: Command, env: Environment): Promise<Record<string, unknown>> {
    return this.#turn(env.now, () =>
      isTeamCommand(command) ? this.#deliver(user, command) : this.#decide(user, command, env)
    );
  }

  /**
   * 平台命令入口的 `fetch`，给自己发请求的一方（浏览器的 `CommandRoute`）用：与 {@link AdminTestStack.run} 排在同一个队里，之前同样接手直接改的
   * 状态，之后同样更新 {@link AdminTestStack.state}。直接调 `server.fetch` 没有这两步。
   *
   * @param input - 请求，或 `server.url` 之下的地址
   * @param init - 请求的方法、头与请求体；`input` 已是请求时不给
   * @returns 平台的回应，时刻取自 `Date.now()`
   * @throws Error 用例直接改了没有命令写得出来的状态
   */
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    return this.#turn(Date.now(), () => this.server.fetch(input, init));
  }

  /**
   * 部署登记新版本的数据模式：守卫、对主干全部记录的检查、经平台升版本与收尾，先后同 `schema-deploy.ts` 的 `deploySchema()`（它写在 PostgreSQL
   * 的连接上）；不核对回执，同一发布不能重跑。成员的会话登记不了，仍经 {@link AdminTestStack.run} 发。
   *
   * @param user - 部署身份（`deploy` 字段是发布标识）
   * @param command - 数据模式命令
   * @param env - 登记的时刻与标识
   * @returns `{ schemaVersion }`
   * @throws CollaborationError 不是部署身份、预期版本不符、清单格式不合法、版本没有递增，或主干有记录不满足新清单
   */
  deploySchema(user: Identity, command: SchemaCommand, env: Environment): Promise<Record<string, unknown>> {
    return this.#turn(env.now, () => this.#deploy(user, command, env));
  }

  /**
   * 登记过的某个版本的数据模式清单。
   *
   * @param user - 读取的人，需要 read 权限
   * @param version - 版本
   * @returns 清单
   * @throws CollaborationError `not_found`：没有登记过这个版本
   */
  async schema(user: Identity, version: number): Promise<SchemaManifest> {
    authorize(this.state, user, 'read');
    const { schemas } = this.database.state.extension;
    const key = adminKey(this.partition, version);
    demand(Object.hasOwn(schemas, key), 'not_found', '数据模式不存在');
    return structuredClone(schemas[key]);
  }

  /** 排到队尾执行一步：之前接手用例直接改的状态，之后更新状态。 */
  #turn<T>(now: number, execute: () => Promise<T>): Promise<T> {
    const turn = this.#last.then(async () => {
      await this.#opened;
      this.#adopt();
      this.#now = now;
      try {
        return await execute();
      } finally {
        await this.#refresh();
      }
    });
    this.#last = turn.catch(() => undefined);
    return turn;
  }

  // ———————————————————————————————————————— 初始化 ————————————————————————————————————————

  /** Admin 自己的行与平台的成员：同 `repository.ts` 的初始化。 */
  #seed(): void {
    const { root, schema, quota, usage, revision, audit, members } = this.state;
    const { teams, extension } = this.database.state;
    const key = adminKey(this.partition);
    teams[this.partition.teamId] = { revision: 0 };
    for (const member of Object.values(members)) this.#putMember(member);
    extension.workbenches[key] = { root, quota: { ...quota }, usage: { ...usage } };
    extension.schemas[adminKey(this.partition, schema.schemaVersion)] = structuredClone(schema);
    extension.version[key] = { revision, auditCount: audit.length };
    extension.audit[key] = structuredClone(audit).map(event => ({ event, prId: null, threadId: null }));
    extension.notifications[key] = [];
  }

  /** 平台的主干根、共享引用与工作台：同 `repository.ts` 的初始化。 */
  async #open(root: Commit): Promise<void> {
    const { schema, policy } = structuredClone(this.state);
    const deployId = bootstrapDeployId(this.partition.teamId);
    await this.database.transaction(async store => {
      await store.insertCommits(this.partition, [parseCommitExchangeRecord(root)], deployId);
      await store.writeRef(this.partition, adminTrunk, root.commitId, null, deployId);
    });
    await deployTeamSchema({
      database: this.database,
      partition: this.partition,
      deployId,
      schema: teamSchemaOf(schema),
      trunk: adminTrunk,
      defaultPolicy: { stages: policy.stages, keepApprovals: false, mergeMethod: 'squash' }
    });
  }

  // ———————————————————————————————————————— 用例直接改的状态 ————————————————————————————————————————

  /** 把用例直接改的成员、分支与主干保护写进平台与 Admin 两边。 */
  #adopt(): void {
    const { state } = this;
    const seen = this.#seen;
    for (const name of Object.keys({ ...seen, ...state }) as (keyof Workspace)[])
      if (!adopted.includes(name) && differs(seen[name], state[name]))
        throw new Error(`state.${name} was edited directly, which no command could have written`);
    for (const id of Object.keys(seen.members)) if (!Object.hasOwn(state.members, id)) this.#dropMember(id);
    for (const member of Object.values(state.members))
      if (differs(seen.members[member.id], member)) this.#putMember(member);
    for (const id of Object.keys(seen.tasks))
      if (!Object.hasOwn(state.tasks, id)) throw new Error(`state.tasks.${id} was removed: branches are never removed`);
    for (const task of Object.values(state.tasks)) if (differs(seen.tasks[task.id], task)) this.#putTask(task);
    if (differs(seen.policy, state.policy)) this.#putPolicy(state.policy);
  }

  #putMember(member: Member): void {
    const { members, extension } = this.database.state;
    const { id, permissions, generation, active } = member;
    members[this.#memberKey(id)] = { userId: id, permissions: [...permissions], generation, active, verified: true };
    extension.members[adminKey(this.partition, id)] = structuredClone(member);
  }

  #dropMember(id: string): void {
    const { members, extension } = this.database.state;
    delete members[this.#memberKey(id)];
    delete extension.members[adminKey(this.partition, id)];
  }

  #putTask({ head, ...row }: Task): void {
    const { refs, extension } = this.database.state;
    extension.tasks[adminKey(this.partition, row.id)] = structuredClone(row);
    const key = adminKey(this.partition, taskRef(row.id));
    const current = Object.hasOwn(refs, key) ? refs[key] : { revision: 0 };
    refs[key] = { ...current, head, revision: current.revision + 1, updatedBy: row.ownerId };
  }

  #putPolicy({ version, stages, keepApprovals }: Workspace['policy']): void {
    const { workbenches } = this.database.state;
    const key = adminKey(this.partition);
    const policy = {
      ...workbenches[key].policy,
      stages: structuredClone(stages),
      keepApprovals: keepApprovals === true
    };
    workbenches[key] = { ...workbenches[key], policy, policyRevision: version };
  }

  #memberKey(userId: string): string {
    return `${this.partition.teamId}|${userId}`;
  }

  // ———————————————————————————————————————— 走平台的命令 ————————————————————————————————————————

  /** 读平台的状态、翻译、发出、换回 Admin 的结果：先后同浏览器的 `CommandRoute`。 */
  async #deliver(user: Identity, command: TeamCommand): Promise<Record<string, unknown>> {
    const accessToken = async () => this.server.tokenOf(user.id);
    const { url, fetch } = this.server;
    const pulls = new TeamPullClient({ url, fetch, accessToken });
    // 推送不经 Supabase 客户端（只有下载与读头用它）
    const commits = new TeamCommitClient({ url, fetch, accessToken, supabase: {} as never });
    this.#verify(user.id, user.verified);
    try {
      const request = await teamRequestOf(command, await this.#factsOf(command, pulls));
      const answer = request.call === 'upload' ? this.#upload(commits, request) : this.#send(pulls, request);
      return adminResultOf(command.type, await answer);
    } catch (error) {
      throw error instanceof TeamCommitError ? await this.#refusalOf(user, command, error) : error;
    } finally {
      this.#verify(user.id, true);
    }
  }

  /** 平台按成员行上的邮箱验证判定，用例写在调用者的身份上：只在这条命令期间照他的。 */
  #verify(userId: string, verified: boolean): void {
    const { members } = this.database.state;
    const key = this.#memberKey(userId);
    if (Object.hasOwn(members, key)) members[key] = { ...members[key], verified };
  }

  /** 翻译一条命令之前要读的，同 `CommandRoute`；Admin 的变更请求取自此刻的状态。 */
  async #factsOf(command: TeamCommand, pulls: TeamPullClient): Promise<TeamRequestFacts> {
    switch (command.type) {
      case 'upload':
        return { refHead: this.database.ref(this.partition, taskRef(command.taskId))?.head ?? null };
      case 'submit': {
        const { prs } = this.state;
        const draft = Object.hasOwn(prs, command.id) ? prs[command.id] : null;
        if (draft?.status !== 'draft' || draft.taskId !== command.taskId) return { draft: null };
        return { draft, view: await pulls.read(this.partition, command.id) };
      }
      case 'pr_state':
      case 'candidate':
      case 'auto_merge':
        return { view: await pulls.read(this.partition, command.prId) };
      case 'policy':
        return { workbench: await this.#workbench(pulls) };
      default:
        return {};
    }
  }

  async #workbench(pulls: TeamPullClient): Promise<TeamWorkbench> {
    const found = await pulls.workbench(this.partition);
    if (found === null) throw new Error('the workbench is not registered');
    return found;
  }

  /** 推送：平台客户端收交换记录；分叉由它作为结果交回，照平台的错误抛出。 */
  async #upload(client: TeamCommitClient, { body }: TeamCommandRequest): Promise<object> {
    const request = body as unknown as Omit<TeamCommitUploadRequest, 'commits'> & { readonly commits: Commit[] };
    const commits = request.commits.map(commit => parseCommitExchangeRecord(commit));
    const result = await client.upload(this.partition, { ...request, commits });
    if (result.ok) return result.receipt;
    throw new TeamCommitError(result.reason, adminMessages.diverged, { head: result.head });
  }

  /** 其余几种：路径是 `pulls/<标识>/<动作>` 的方法先收标识，别的只收请求体。 */
  #send(client: TeamPullClient, { call, path, body }: TeamCommandRequest): Promise<object> {
    const [, pullId, action] = path.split('/');
    const named = action === undefined ? [] : [decodeURIComponent(pullId)];
    const method = client[call as keyof TeamPullClient] as (...args: readonly unknown[]) => Promise<object>;
    return Reflect.apply(method, client, [this.partition, ...named, body]);
  }

  /** 平台的拒绝换成 Admin 的：平台的回应里没有的详情取自此刻的状态，读法同 `CommandRoute`。 */
  async #refusalOf({ id }: Identity, command: TeamCommand, error: TeamCommitError): Promise<Error> {
    const needed = replyFactsNeeded(error, command.type);
    const wants = (...facts: TeamReplyFact[]) => facts.some(fact => needed.includes(fact));
    return adminErrorOf(error, 'answered', {
      command: command.type,
      ...(wants('current') && { current: this.#refused(command).revision }),
      ...(wants('conflictCount', 'checks') && this.#preview(command)),
      ...(wants('exclusion') && { exclusion: this.#exclusion(command, id) }),
      ...(wants('schema', 'records', 'duplicates') && (await this.#issues(command, error)))
    });
  }

  /** 被拒的命令针对的变更请求。 */
  #refused(command: TeamCommand): PullRequest {
    const id =
      'prId' in command ? command.prId
      : command.type === 'submit' ? command.id
      : '';
    if (!Object.hasOwn(this.state.prs, id)) throw new Error(`${command.type} does not name a change request`);
    return this.state.prs[id];
  }

  #preview(command: TeamCommand) {
    const id = 'candidateId' in command ? command.candidateId : null;
    if (id === null) throw new Error(`${command.type} does not name a preview`);
    const { conflicts, checks } = this.state.candidates[id];
    return { conflictCount: conflicts.length, checks };
  }

  #exclusion(command: TeamCommand, userId: string) {
    const pr = this.#refused(command);
    const preview = pr.candidateId === null ? null : this.state.candidates[pr.candidateId];
    return reviewExclusion(pr, preview, this.state.tasks[pr.taskId])(userId);
  }

  async #issues(command: TeamCommand, error: TeamCommitError) {
    if (command.type !== 'merge_branch') throw new Error(`${command.type} does not merge a branch`);
    const { schema } = this.state;
    const query = { schema, ids: reportedRecords(error, command.type), unique: contestedPlaces(error, command.type) };
    return { schema, ...(await locatedIssues(this.store, this.branch(), command.expectedSource, query)) };
  }

  // ———————————————————————————————————————— Admin 自己的命令 ————————————————————————————————————————

  /** 在平台的一个事务里由 Admin 引擎执行，同 `repository.ts` 的 `execute()`。 */
  async #decide(user: Identity, command: AdminCommand, env: Environment): Promise<Record<string, unknown>> {
    const written: TaskComparison[] = [];
    const context = {
      actorId: user.id,
      operationId: command.operationId,
      quota: this.#options.quota ?? defaultQuota
    };
    const result = await this.database.boundTransaction((database, platform, app) => {
      const turn: AdminTurn = { database, platform, admin: app.write(), context };
      const store: CommandStore = {
        commits: this.#commits(turn),
        loader: turn.admin.loader(this.partition),
        save: (changes, effects, now) => {
          written.push(...changes.comparisons);
          return this.#save(turn, changes, effects, now);
        }
      };
      return runCommand(store, user, command, env, { quota: this.#options.quota ?? defaultQuota });
    });
    // 接替比对不在 Admin 的内存表里（平台的钩子用不到），事务提交之后由这里留着
    for (const item of written)
      this.state.comparisons = { ...this.state.comparisons, [item.taskId]: structuredClone(item) };
    this.#seen.comparisons = structuredClone(this.state.comparisons);
    return result;
  }

  /** 引擎的提交存储：读的是平台此刻的内容（一条命令先读完再写），新版本经平台的存储接口写进这个事务。 */
  #commits({ platform, context }: AdminTurn): CommitStore {
    const append = (commits: readonly NewCommit[]) =>
      platform.insertCommits(
        this.partition,
        commits.map(({ record }) => parseCommitExchangeRecord(record)),
        context.actorId
      );
    return Object.assign(Object.create(this.store) as MemoryCommitStore, { append });
  }

  /** 平台持有的行先写（新分支的登记与引用、接替时改指变更请求的来源），其余的交给 Admin 的写回；先后同 `PgWorkspaceWriter`。 */
  async #save(turn: AdminTurn, changes: WorkspaceChanges, effects: Effects, now: number): Promise<void> {
    const { platform, admin, context } = turn;
    for (const { head, ...row } of changes.tasks) {
      await admin.registerTask(this.partition, row);
      await platform.writeRef(this.partition, taskRef(row.id), head, null, context.actorId);
      await platform.announceRef(this.partition.teamId, taskRef(row.id));
    }
    const prsBefore = { ...changes.prsBefore };
    for (const pr of changes.prs.updated)
      if (prsBefore[pr.id].taskId !== pr.taskId) prsBefore[pr.id] = await this.#retarget(turn, pr);
    const own = { ...changes, tasks: [], comparisons: [], prsBefore };
    await admin.writer(this.partition, context).save(own, effects, now, changes);
  }

  /** 经平台改指来源，交回平台写完之后的变更请求；写回据它核对平台持有的字段与引擎的结果一致。 */
  async #retarget({ database, platform, admin, context }: AdminTurn, pr: PullRequest): Promise<PullRequest> {
    const read = async () => {
      const pull = await platform.readPull(this.partition, pr.id, false);
      if (pull === null) throw new Error(`pull ${pr.id} vanished during the command`);
      return pull;
    };
    const command = parseTeamPullRetargetCommand({
      operationId: await stepOperationId('retarget', context.operationId),
      sourceRef: taskRef(pr.taskId),
      expectedRevision: (await read()).revision
    });
    const extension = sideDataExtension({ ...this.#options, quota: this.#options.quota ?? defaultQuota });
    await retargetTeamPull({ database, extension, userId: context.actorId, partition: this.partition }, pr.id, command);
    const { [pr.id]: meta } = await admin.pullMeta(this.partition, [pr.id]);
    return pullRequestOf(await read(), meta);
  }

  // ———————————————————————————————————————— 部署 ————————————————————————————————————————

  async #deploy(user: Identity, command: SchemaCommand, env: Environment): Promise<Record<string, unknown>> {
    const before = structuredClone(this.state);
    const schema = schemaGuards(before, user, command);
    const { schemaVersion } = schema;
    const found = schemaViolations(schema, await this.store.shared());
    demand(!found.length, 'checks', '主干数据不符合新的数据模式', {
      checks: found.slice(0, reportedViolations),
      total: found.length
    });
    const { partition } = this;
    const quota = this.#options.quota ?? defaultQuota;
    const after = { ...before, schema, schemaVersion };
    const next = structuredClone(after);
    const result = { schemaVersion };
    settle({ next, written: next.notifications.length, usage: before.usage, user, command, result, env, quota });
    const changes = stateChanges(after, next);
    await this.database.boundTransaction(async (database, _platform, app) => {
      const deployed = { database, partition, deployId: user.id, schema: teamSchemaOf(schema), trunk: adminTrunk };
      await deployTeamSchema(deployed);
      const writer = app.write().writer(partition, { actorId: user.id, operationId: command.operationId, quota });
      await writer.save(changes, noEffects(), env.now, signalOf(before, after, changes));
    });
    // Admin 的存储接口不写清单（PostgreSQL 上只有部署连接写得了），与 #seed() 一样直接写
    this.database.state.extension.schemas[adminKey(partition, schemaVersion)] = structuredClone(schema);
    return result;
  }

  // ———————————————————————————————————————— 状态 ————————————————————————————————————————

  /** 命令之后按两边此刻的内容更新 {@link AdminTestStack.state} 与提交存储。 */
  async #refresh(): Promise<void> {
    const view = this.#view();
    const { state } = this;
    // 状态里的是副本：用例直接改它不会碰到内存库，改了什么由 #adopt() 比出来
    for (const [name, value] of Object.entries(structuredClone(view)) as [keyof Workspace, object][])
      if (tables.includes(name)) replaceRows(state[name] as object, value);
      else if (differs(state[name], value)) Object.assign(state, { [name]: value });
    this.#seen = view;
    this.#store = await commitStoreOf(this, state.schema);
  }

  /** 平台的形状加 Admin 的附表翻成完整的状态（`ruleStateOf()`），再接上只有 Admin 有的几项。 */
  #view(): Workspace {
    const { workbenches, refs, pulls, candidates, reviews, extension } = this.database.state;
    const key = adminKey(this.partition);
    const workbench = workbenches[key];
    const heads = this.#rows(refs, taskRef(''));
    const rules = ruleStateOf({
      ...extension.workbenches[key],
      workbench,
      schema: extension.schemas[adminKey(this.partition, workbench.schema.version)],
      head: refs[adminKey(this.partition, adminTrunk)].head,
      members: [],
      tasks: Object.values(extension.tasks),
      heads: Object.fromEntries(Object.entries(heads).map(([id, { head }]) => [id, head])),
      pulls: Object.values(pulls),
      pullMeta: this.#rows(extension.pullMeta),
      candidates: Object.values(candidates),
      candidateMeta: this.#rows(extension.candidateMeta),
      reviews: this.#rows(reviews),
      reviewMeta: this.#rows(extension.reviewMeta),
      threads: this.#rows(extension.threads),
      memberUsage: this.#rows(extension.memberUsage)
    });
    return {
      ...this.#seen,
      ...rules,
      // 成员连同停用的都列出来：`ruleStateOf()` 只收有效成员
      members: this.#rows(extension.members),
      revision: extension.version[key].revision,
      notifications: extension.notifications[key],
      receipts: this.#rows(extension.receipts),
      audit: extension.audit[key].map(({ event }) => event)
    };
  }

  /** 一张表里这个工作台的行（只取以 `prefix` 开头的），键去掉分区与前缀。 */
  #rows<T>(table: Readonly<Record<string, T>>, prefix = ''): Record<string, T> {
    const scope = adminKey(this.partition, prefix);
    return Object.fromEntries(
      Object.entries(table).flatMap(([key, row]) => (key.startsWith(scope) ? [[key.slice(scope.length), row]] : []))
    );
  }
}
