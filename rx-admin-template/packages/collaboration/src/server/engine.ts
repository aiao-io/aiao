import type { RecordCheck } from '../checks.js';
import { withFingerprint } from '../commit.js';
import {
  demand,
  type Audit,
  type Command,
  type Commit,
  type Environment,
  type Identity,
  type QuotaSettings,
  type SchemaManifest,
  type Workspace
} from '../model.js';
import { stagesFor, type ProtectionLevel } from '../protection.js';
import { quotaLimits } from '../quota-limits.js';
import { canonical } from '../records.js';
import { rolePresets } from '../roles.js';
import { parseSchemaManifest } from '../schema.js';
import { authorize, editTask, forkTask, taskFor } from './access.js';
import { auditDetails, bootstrapDetails, isAudited, type AuditedCommand } from './audit-details.js';
import { discussionCommand, discussionPlan, notify, notifyOutcome } from './discussion.js';
import { governanceCommand, governancePlan } from './governance.js';
import { policyCommand } from './membership.js';
import { noEffects, noFacts, type Effects, type Facts, type Plan } from './plan.js';
import { defaultQuota, notifyNearLimit } from './quota.js';
import { schemaCommand, schemaPlan } from './schemas.js';
import { taskCommand, taskPlan } from './tasks.js';
import { approveMergeSteps } from './team-rules.js';

/** 共享分支根的提交消息：平台要求系统根节点的消息非空，界面不列出根。 */
export const rootMessage = '主干起点';
/**
 * 共享分支的根：平台交换记录的 `baseline` 种类——没有父、没有作者、没有单元，消息非空，内容指纹由平台函数计算。
 * 初始化时写下一次，此后不变；任务都从真实提交分叉，第二台设备第一次导入共享分支时链就从它开始。
 */
export function rootCommit(env: Environment): Commit {
  return withFingerprint({
    commitId: env.id(),
    parentIds: [],
    kind: 'baseline',
    message: rootMessage,
    authorId: null,
    createdAt: new Date(env.now).toISOString(),
    units: []
  });
}

/**
 * 新建工作区的初始状态与共享分支的根提交，仅由可信服务端部署命令调用，普通会话没有初始化入口。
 * 共享头的初值就是根（{@link rootCommit}）。同时登记 `schema` 作为第一个数据模式版本（清单重新解析一遍，只保留已知键），
 * 工作区的数据模式版本取清单的版本号。
 * 团队与应用标识不能含冒号：团队频道名 `rx:team:<团队>` 与失效通知里的 `app:<应用>` 标识以冒号分隔，含冒号会让两个工作台混在一起。
 * 第一版主干保护（修订 1）由初始档经 {@link stagesFor} 展开（ADMIN-US-243 AC#14，契约 C12「默认值」）：不指定时为需要审核，
 * 可以指定为无需审核；多级审批没有规范形态，初始化之后由管理员在「主干保护」页配置。它不经 `policy` 命令，所以不多出修订、
 * 审计与通知，审计里只有初始化一条（详情记下初始档）。
 */
export function bootstrap(
  input: {
    teamId: string;
    appId: string;
    name: string;
    bootstrapKey: string;
    admin: Identity;
    schema: SchemaManifest;
    /** 初始主干保护，缺省为需要审核 */
    protection?: Exclude<ProtectionLevel, 'staged'>;
  },
  env: Environment
): { state: Workspace; root: Commit } {
  const protection = input.protection ?? 'review';
  demand(input.admin.verified, 'forbidden', '初始管理员必须有已验证邮箱');
  demand(!input.teamId.includes(':') && !input.appId.includes(':'), 'invalid', '工作台与应用标识不能包含冒号');
  const schema = parseSchemaManifest(input.schema);
  const root = rootCommit(env);
  const state: Workspace = {
    teamId: input.teamId,
    appId: input.appId,
    name: input.name,
    bootstrapKey: input.bootstrapKey,
    initialAdminId: input.admin.id,
    schemaVersion: schema.schemaVersion,
    schema,
    revision: 0,
    head: root.commitId,
    root: root.commitId,
    policy: { version: 1, stages: stagesFor(protection) },
    // 初始管理员持有管理员预设（角色常量只有一处定义，ADMIN-US-241）
    members: { [input.admin.id]: { ...input.admin, permissions: [...rolePresets.admin], generation: 1, active: true } },
    tasks: {},
    prs: {},
    candidates: {},
    reviews: [],
    threads: {},
    notifications: [],
    receipts: {},
    quota: { versions: null, storage: null },
    usage: { versions: 0, storage: 0 },
    memberUsage: {},
    audit: [
      {
        id: env.id(),
        actorId: input.admin.id,
        action: 'bootstrap',
        // 审计经只读投影对全体可读成员开放，不能把初始化密钥当操作 ID 写进来；
        // 初始化的幂等比对用的是治理行的 bootstrap_key 列（成员与专用角色都读不到），不靠这里。
        operationId: env.id(),
        at: env.now,
        // 详情记下初始档与初始管理员的脱敏邮箱快照（ADMIN-US-259）
        details: bootstrapDetails(input.admin, protection)
      }
    ]
  };
  return { state, root };
}

/** 命令的执行结果：返回给调用方的 `result`，以及除工作区状态变化之外要落到存储的 `effects`（新提交、共享记录改动、合并变更日志）。 */
export interface Outcome {
  result: Record<string, unknown>;
  effects: Effects;
}
/**
 * 部署入口注入引擎的扩展：`checks` 是特殊业务检查（见 `checks.ts` 的 {@link RecordCheck}），默认没有；`quota` 是部署级的配额设置
 * （ADMIN-US-248，命令入口启动时从环境读取，`config.ts` 的 `quotaSettings()`），缺省为部署手册的默认值。
 */
export interface EngineOptions {
  checks?: RecordCheck;
  quota?: QuotaSettings;
}

/**
 * 命令需要预加载哪些提交与记录数据：先做与 {@link execute} 相同的授权与状态校验，通过后按命令类型声明所需数据。
 * 已有回执的重试不需要任何数据；校验不通过时抛出与 {@link execute} 相同的错误，不会白白读取数据。
 */
export function plan(state: Workspace, user: Identity, command: Command): Plan {
  demand(user.verified, 'forbidden', '需要已验证的用户身份');
  if (!byDeployment(user, command)) authorize(state, user, 'read');
  if (state.receipts[command.operationId]) return { type: 'none' };
  return (
    taskPlan(state, user, command) ??
    governancePlan(state, user, command) ??
    schemaPlan(state, user, command) ??
    discussionPlan(state, user, command) ?? { type: 'none' }
  );
}

/**
 * 在副本上执行；任一步拒绝均保持输入状态原样。持久化层负责事务锁与原子提交，并把返回的 `effects` 写入存储。
 * `facts` 是仓储按 {@link plan} 预加载的数据，引擎只读它；不需要数据的命令可以省略。
 * `options` 是部署入口注入的扩展（特殊业务检查），默认没有。
 */
export function execute(
  state: Workspace,
  user: Identity,
  command: Command,
  env: Environment,
  facts: Facts = noFacts,
  options: EngineOptions = {}
): Outcome {
  demand(user.verified, 'forbidden', '需要已验证的用户身份');
  const effects = noEffects();
  const run = { facts, effects, checks: options.checks, quota: options.quota ?? defaultQuota };
  if (!byDeployment(user, command)) authorize(state, user, 'read');
  const previous = state.receipts[command.operationId];
  if (previous) return { result: receipt(state, user, command, previous), effects };
  const next = structuredClone(state);
  const written = next.notifications.length;
  const result =
    policyCommand(next, user, command, env) ??
    taskCommand(next, user, command, env, run) ??
    governanceCommand(next, user, command, env, run) ??
    schemaCommand(next, user, command, run) ??
    discussionCommand(next, user, command, env, run);
  demand(result, 'invalid', '不支持的操作');
  settle({ next, written, usage: state.usage, user, command, result, env, quota: run.quota });
  effects.limits = quotaLimits(next, run.quota);
  Object.assign(state, next);
  return { result: structuredClone(result), effects };
}
/** {@link settle} 的输入。 */
export interface Settlement {
  /** 命令执行之后的局部状态（引擎的副本，或`team-command-extension.ts` 的命令扩展在平台执行之后重读的状态） */
  readonly next: Workspace;
  /** 命令执行之前 `next.notifications` 的条数：之后的是这条命令按类别写的通知 */
  readonly written: number;
  /** 命令执行之前的工作台用量：越过 80% 按它与执行之后的用量判定 */
  readonly usage: Workspace['usage'];
  readonly user: Identity;
  readonly command: Command;
  readonly result: Record<string, unknown>;
  readonly env: Environment;
  /** 部署级的配额设置 */
  readonly quota: QuotaSettings;
}
/**
 * 一条改变状态的命令执行之后的收尾（引擎与`team-command-extension.ts` 的命令扩展共用一份，ADMIN-US-290 构建计划 §4.1 第 9 步）：在 `next` 上依次写审核结论与
 * 合并的类别通知（审核者加进订阅者），订阅者的通用通知（已按类别收到通知的人不再收），用量越过 80% 的「用量接近上限」，按白名单写审计，
 * 记下回执，修订号加一。
 *
 * @param input - 见 {@link Settlement}
 */
export function settle(input: Settlement): void {
  const { next, written, user, command, result, env } = input;
  const noticed = noticePr(command);
  // 审核结论与合并的结果：审核者加进订阅者，退回修改与合并给作者与来源分支所有者写具体类别（ADMIN-US-263 AC#8），先于下面的去重
  notifyOutcome(next, user.id, command, result, env);
  // 同一事件对同一人只写一条（ADMIN-US-262）：命令里已按类别收到通知的成员不再收订阅者的通用通知
  const specific = new Set(next.notifications.slice(written).map(notice => notice.userId));
  if (noticed !== null) notify(next, user.id, noticed, null, env, specific);
  // 用量越过 80% 时给持有 manage 的成员写「用量接近上限」（ADMIN-US-248 AC#4），含操作者本人；说的是工作台的状态，不参与上面的去重。
  // Admin 专属命令的 PostgreSQL 写回不用这里按事务内读到的值算出的通知，按版本行累加语句带回的前后值重新判定（`pg-workspace.ts`），
  // 并发越线时只发一次
  notifyNearLimit(next, input.usage, input.quota, env);
  // 订阅与标记通知已读不写审计（ADMIN-US-259）：回执、修订号与通知照常。详情按命令的白名单收录，快照从执行之后的局部状态算出
  if (isAudited(command))
    for (const [step, outcome] of auditedSteps(next, command, result))
      next.audit.push({
        id: env.id(),
        actorId: user.id,
        action: step.type,
        operationId: command.operationId,
        at: env.now,
        details: auditDetails(next, user, step, outcome)
      });
  next.receipts[command.operationId] = {
    operationId: command.operationId,
    actorId: user.id,
    fingerprint: requestFingerprint(command),
    value: structuredClone(result),
    at: env.now
  };
  next.revision++;
}
/**
 * 给订阅者写通用通知的命令所属的变更请求：审核结论、合并、改状态与送审（送审即改为待审核，与 `pr_state` 同样通知；新建时只有作者
 * 订阅，作者本人不收）。其余命令不写，为 null。送审、重新打开与再次推送另按类别写被请求审核、被请求合并与有新版本
 * （ADMIN-US-262 步骤三，`discussion.ts`），收到了类别通知的人不再收这一条。
 */
function noticePr(command: Command): string | null {
  if (prNoticed.includes(command.type)) return (command as { prId: string }).prId;
  return command.type === 'submit' ? command.id : null;
}
/**
 * 部署身份登记数据模式（ADMIN-US-246 步骤三）：部署身份不是成员，不按查看权核对；它只能发 `schema` 命令，别的命令照常要成员的查看权。
 */
function byDeployment(user: Identity, command: Command): boolean {
  return !!user.deploy && command.type === 'schema';
}
/** 给订阅者写通用通知、带 `prId` 的命令：审核结论、合并、改状态、批准并合并与自动合并的开关（ADMIN-US-263）。 */
const prNoticed: readonly Command['type'][] = ['review', 'merge', 'pr_state', 'approve_merge', 'auto_merge'];
type Audited = Extract<Command, { type: AuditedCommand }>;
/**
 * 一条命令写下的审计事件：多数命令一条。批准并合并写两条——动作仍是 `review` 与 `merge`，带同一个幂等键，各按自己的白名单从同一份结果里取
 * 字段（ADMIN-US-263 AC#5）；批准时触发了自动合并的同样另写一条 `merge`，结果取 `autoMerged`（合并人是开启者，`trigger` 为 `auto_merge`，
 * AC#6）。操作者都是发出命令的人。
 */
function auditedSteps(
  state: Workspace,
  command: Audited,
  result: Record<string, unknown>
): [Audited, Record<string, unknown>][] {
  if (command.type === 'approve_merge') {
    const { review, merge } = approveMergeSteps(command);
    return [
      [review, result],
      [merge, result]
    ];
  }
  const merged = command.type === 'review' ? result['autoMerged'] : undefined;
  if (command.type !== 'review' || typeof merged !== 'object' || merged === null) return [[command, result]];
  const outcome = merged as Record<string, unknown>;
  const candidate = state.candidates[String(outcome['candidateId'])];
  const merge: Audited = {
    type: 'merge',
    operationId: command.operationId,
    prId: command.prId,
    candidateId: candidate.id,
    expectedSource: candidate.source,
    expectedTarget: candidate.target
  };
  return [
    [command, result],
    [merge, outcome]
  ];
}
/**
 * 按回执重放（引擎与`team-command-extension.ts` 的命令扩展共用）：回执只给仍有查看权的成员（部署身份登记数据模式除外），同一操作者、同一请求指纹才原样交回，
 * 否则 `idempotency`；推送与接替登记另核对此刻仍可编辑这条分支，另存核对此刻仍可另存。
 *
 * @param state - 局部状态（推送、另存与接替登记要读到分支）
 * @param user - 调用者
 * @param command - 命令
 * @param previous - 这个操作 ID 的回执
 * @returns 回执里存下的结果（副本）
 */
export function replayReceipt(
  state: Workspace,
  user: Identity,
  command: Command,
  previous: Workspace['receipts'][string]
) {
  return receipt(state, user, command, previous);
}
function receipt(state: Workspace, user: Identity, command: Command, previous: Workspace['receipts'][string]) {
  // 回执只给仍有查看权的成员（部署身份登记数据模式除外）
  if (!byDeployment(user, command)) authorize(state, user, 'read');
  demand(
    previous.actorId === user.id && previous.fingerprint === requestFingerprint(command),
    'idempotency',
    '幂等键已绑定其他请求或参数'
  );
  if (command.type === 'fork') forkTask(state, user, taskFor(state, command.taskId));
  if (command.type === 'upload' || command.type === 'succeed') editTask(state, user, taskFor(state, command.taskId));
  return structuredClone(previous.value);
}
/**
 * 请求指纹：回执用它拒绝「换参数复用同一幂等键」。上传、分叉与接替登记的提交内容可能很大，且每个提交已带核验过的内容指纹，
 * 所以只取提交 ID 与内容指纹，回执体积不随提交内容增长；其余命令用规范化后的整个命令。上传的登记信息没有声明原起点时
 * （null 或不带，ADMIN-US-256）指纹里不含这一项：两种写法是同一个请求，与声明原起点之前写下的回执也相同。
 */
function requestFingerprint(command: Command): string {
  if (command.type !== 'upload' && command.type !== 'fork' && command.type !== 'succeed') return canonical(command);
  const commits = command.commits.map(({ commitId, contentFingerprint }) => ({ commitId, contentFingerprint }));
  if (command.type !== 'upload') return canonical({ ...command, commits });
  return canonical({ ...command, commits, register: registrationPrint(command.register) });
}
/** 登记信息的指纹形态：没有声明原起点（null 或不带）时去掉这一项。 */
function registrationPrint(register: Extract<Command, { type: 'upload' }>['register']) {
  if (register === null) return null;
  const { originBase, ...rest } = register;
  return originBase === null || originBase === undefined ? rest : register;
}
const threadActions = ['thread', 'reply', 'resolve_thread', 'edit_comment'];
const text = (value: unknown) => (typeof value === 'string' ? value : null);
/** 推送关闭了自动合并时它所在的变更请求（ADMIN-US-263：结果的 `autoMergeCleared`，按变更请求筛选审计时找得到这次关闭）。 */
const clearedPr = (result: unknown) =>
  typeof result === 'object' && result !== null ?
    resultPr((result as Record<string, unknown>)['autoMergeCleared'])
  : null;
/** 命令结果里的变更请求标识（一键合并到主干的变更请求由服务端新建，只在结果里）。 */
const resultPr = (result: unknown) =>
  typeof result === 'object' && result !== null ? text((result as Record<string, unknown>)['prId']) : null;
/**
 * 审计事件所属的讨论线程：创建、回复、编辑、解决线程的事件，线程 ID 在 `threadId`（回复等）或 `id`（创建）里；
 * 其余事件为 null。审计分页的线程筛选与仓储写入审计时登记的线程列都以它为准。
 */
export function auditThread(event: Audit): string | null {
  if (!threadActions.includes(event.action)) return null;
  return text(event.details['threadId']) ?? text(event.details['id']);
}
/**
 * 审计事件所属的 PR：带 `prId` 的命令、PR 创建本身与送审（`id`，ADMIN-US-262）、一键合并到主干（变更请求由服务端新建，标识在结果里，
 * ADMIN-US-262 步骤四）、关闭了自动合并的推送（结果的 `autoMergeCleared`，ADMIN-US-263）、接替登记改指的变更请求（结果里，ADMIN-US-257），以及属于某个 PR 的线程上的事件（`threadPr` 给出线程所属的 PR）；与 PR 无关的事件为 null。审计分页的 PR 筛选
 * 与仓储写入审计时登记的 PR 列都以它为准。
 */
export function auditPr(event: Audit, threadPr: (threadId: string) => string | undefined): string | null {
  const prId = text(event.details['prId']);
  if (prId !== null) return prId;
  if (event.action === 'pr' || event.action === 'submit') return text(event.details['id']);
  if (event.action === 'merge_branch') return resultPr(event.details['result']);
  // 接替登记改指的变更请求只在结果里（ADMIN-US-257）：接替记录归到它名下，按变更请求分页的审计读得到
  if (event.action === 'succeed') return resultPr(event.details['result']);
  const cleared = clearedPr(event.details['result']);
  if (cleared !== null) return cleared;
  const threadId = text(event.details['threadId']);
  return threadId === null ? null : (threadPr(threadId) ?? null);
}
