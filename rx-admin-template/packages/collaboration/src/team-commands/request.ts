/**
 * @fileoverview Admin 命令翻成平台请求（ADMIN-US-290 阶段 E2，构建计划 T12、§4.3、X6、X7、X13）：发到平台哪个接口、请求体是什么、`meta.admin`
 * 带什么。幂等键就是 Admin 命令的；请求体只用平台解析认的字段，算好之后原样存下，重发时逐字节相同。
 *
 * 平台的修订号与 Admin 的是两个编号（X7）：请求体里的预期修订号是刚读到的平台修订号，Admin 的放进 `meta.admin.revision`，由扩展在锁之下
 * 核对；审核命令的预期修订号是审核者自己的，两边同一个编号，原样。要先读的平台状态由调用方交进来（{@link TeamRequestFacts}），缺了就报错。
 */
import { teamExtensionMetaLimit, type TeamPullView, type TeamWorkbench } from '@aiao/rx-plugin-team';
import { CollaborationError, demand, type Command, type Stage } from '../model.js';
import { assertStage } from '../protection.js';
import { canonical } from '../records.js';
import { parseSchemaManifest } from '../schema.js';
import type { TeamCommand, TeamCommandType } from './families.js';
import { platformResolutionOf, recordIndexOf } from './resolutions.js';

// ———————————————————————————————————————————— 请求指纹 ————————————————————————————————————————————

type Registration = Extract<Command, { type: 'upload' }>['register'];

/** 登记信息里没有声明原起点（null 或不带，ADMIN-US-256）时去掉这一项：两种写法是同一个请求。 */
function registrationOf(register: Registration): Registration {
  if (register === null) return null;
  const { originBase, ...rest } = register;
  return originBase === null || originBase === undefined ? rest : register;
}

/**
 * 请求的规范化文本：回执用它拒绝「换参数复用同一幂等键」。上传、分叉与接替登记的提交内容可能很大，且每个提交已带核验过的内容指纹，
 * 所以只取提交 ID 与内容指纹，不随提交内容增长；其余命令用规范化后的整个命令。上传的登记信息没有声明原起点时（null 或不带，
 * ADMIN-US-256）不含这一项：两种写法是同一个请求，与声明原起点之前写下的回执也相同。
 *
 * @param command - Admin 命令
 * @returns 规范化文本；Admin 命令入口的回执存的就是它
 */
export function commandPrint(command: Command): string {
  if (command.type !== 'upload' && command.type !== 'fork' && command.type !== 'succeed') return canonical(command);
  const commits = command.commits.map(({ commitId, contentFingerprint }) => ({ commitId, contentFingerprint }));
  if (command.type !== 'upload') return canonical({ ...command, commits });
  return canonical({ ...command, commits, register: registrationOf(command.register) });
}

/**
 * 请求指纹：{@link commandPrint} 的 SHA-256（64 位小写十六进制）。随 `meta.admin.fingerprint` 交给平台，扩展把它写进回执；用散列而不是
 * 原文，是因为平台的 `meta` 至多 16 KiB，一次上传 100 个版本的原文就会超过。
 *
 * @param command - Admin 命令
 * @returns 请求指纹
 */
export async function requestFingerprint(command: Command): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(commandPrint(command)));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

// ———————————————————————————————————————————— 平台请求 ————————————————————————————————————————————

/**
 * 任务引用的名字：`tasks/<任务 ID>`（任务 ID 不含斜杠）。
 *
 * @param taskId - 分支标识
 * @returns 分支在平台上的引用
 */
export const taskRef = (taskId: string) => `tasks/${taskId}`;

/** 平台客户端上的方法：`upload` 在 `TeamCommitClient`，其余在 `TeamPullClient`。 */
export type TeamCommandCall =
  | 'upload'
  | 'create'
  | 'submit'
  | 'mergeBranch'
  | 'transition'
  | 'generateCandidate'
  | 'review'
  | 'merge'
  | 'approveAndMerge'
  | 'autoMerge'
  | 'setPolicy';

/** 一条 Admin 命令在平台上的请求：可以整个存下，重发时原样再发。 */
export interface TeamCommandRequest {
  /** 发给平台的哪个客户端：推送是 `TeamCommitClient`，其余是 `TeamPullClient`；回执也按它找 */
  readonly client: 'commits' | 'pulls';
  /** 客户端上的哪个方法 */
  readonly call: TeamCommandCall;
  /** 接口路径：在 `teams/:teamId/apps/:appId/` 之后的那一段 */
  readonly path: string;
  /** 请求体：平台解析认的字段，加上 `meta` */
  readonly body: Readonly<Record<string, unknown>>;
}

/** 翻译一条命令之前要读的平台状态：每一项只在用到它的那几种命令要求，缺了报错。 */
export interface TeamRequestFacts {
  /** 带登记信息的推送：分支的引用在平台上的头；还没有这条引用为 null */
  readonly refHead?: string | null;
  /** 送审：这个标识是调用者打开着的草稿时，草稿的 Admin 修订号；不是（要新建）为 null */
  readonly draft?: { readonly revision: number } | null;
  /** 改状态、生成合并预览、自动合并的开关与送审一条草稿：刚从平台读到的变更请求（或上一条命令的结果里带的） */
  readonly view?: Pick<TeamPullView, 'pull' | 'candidate'>;
  /** 修改主干保护且有审批阶段、命令又没写要不要保留批准：刚从平台读到的工作台 */
  readonly workbench?: TeamWorkbench;
}

/** 翻译出来的请求，还没写上幂等键与 `meta` 里共同的几项。 */
interface Draft extends Omit<TeamCommandRequest, 'client'> {
  /** `meta.admin` 里 `type` 与 `fingerprint` 之外的 */
  readonly admin?: Readonly<Record<string, unknown>>;
  /** 推送登记分支时 `meta` 里的登记信息 */
  readonly register?: Registration;
}

type Of<T extends TeamCommandType> = Extract<TeamCommand, { type: T }>;

/** 取调用方读好的一项；缺了说明调用方没有先读，按内部错误抛出。 */
function need<K extends keyof TeamRequestFacts>(
  facts: TeamRequestFacts,
  key: K,
  type: TeamCommandType
): Exclude<TeamRequestFacts[K], undefined> {
  const value = facts[key];
  if (value === undefined) throw new Error(`request facts for ${type} lack ${key}`);
  return value as Exclude<TeamRequestFacts[K], undefined>;
}

/** 一条变更请求名下的接口路径。 */
const pullPath = (pullId: string, action: string) => `pulls/${encodeURIComponent(pullId)}/${action}`;

/** 平台上这条变更请求现在的修订号。 */
const platformRevision = (facts: TeamRequestFacts, type: TeamCommandType) => need(facts, 'view', type).pull.revision;

/** 来源分支与给人看的标题、说明。 */
const describedSource = ({ taskId, title, description }: Of<'pr' | 'submit' | 'merge_branch'>) => ({
  sourceRef: taskRef(taskId),
  title,
  description
});

/**
 * 推送。登记分支时云端还没有这条引用，预期头是 null；只有引用正停在命令的预期头上（别处已经建好这条分支、还没有版本）才照命令的。
 *
 * 引用停在别处多半是上一次的回应丢了、这一批已经写进去：仍发 null，与第一次的请求体逐字节相同，平台按幂等键交回原来的回执（它的请求
 * 指纹含预期头，换成命令的就答「幂等键已绑定其他请求」）。不是同一个操作时，null 对着已有的引用是 `diverged`，不会覆盖别人的版本。
 *
 * 发 null 时命令的预期头不在请求体里了：它不是登记的起点时写进 `meta.admin.expectedHead`，由扩展照命令的核对（`diverged`）；相同时不带。
 */
function upload(command: Of<'upload'>, facts: TeamRequestFacts): Draft {
  const { taskId, commits, register } = command;
  const creating = register !== null && need(facts, 'refHead', 'upload') !== command.expectedHead;
  const elsewhere = creating && command.expectedHead !== register.base;
  return {
    call: 'upload',
    path: 'commits',
    body: { ref: taskRef(taskId), expectedHead: creating ? null : command.expectedHead, commits },
    admin: elsewhere ? { expectedHead: command.expectedHead } : {},
    register: registrationOf(register)
  };
}

/** 建草稿。 */
const pr = (command: Of<'pr'>): Draft => ({
  call: 'create',
  path: 'pulls',
  body: { pullId: command.id, ...describedSource(command), draft: true },
  admin: { target: command.target }
});

/** 送审：这个标识是自己打开着的草稿时转为待审核，否则一步建出待审核的。 */
function submit(command: Of<'submit'>, facts: TeamRequestFacts): Draft {
  const { id, title, description, expectedSource } = command;
  const draft = need(facts, 'draft', 'submit');
  if (draft === null)
    return {
      call: 'submit',
      path: 'pulls/submit',
      body: { pullId: id, ...describedSource(command), expectedSourceHead: expectedSource },
      admin: { expectedSource }
    };
  const expectedRevision = platformRevision(facts, 'submit');
  return {
    call: 'transition',
    path: pullPath(id, 'transition'),
    body: { to: 'review', title, description, expectedRevision, expectedSourceHead: expectedSource },
    admin: { expectedSource, revision: draft.revision }
  };
}

/** 一键合并到主干：变更请求的标识由平台生成。 */
const mergeBranch = (command: Of<'merge_branch'>): Draft => ({
  call: 'mergeBranch',
  path: 'pulls/merge-branch',
  body: { ...describedSource(command), expectedSourceHead: command.expectedSource },
  admin: { expectedSource: command.expectedSource }
});

/** 改状态：几种状态之间的变化在平台上都是一步。 */
const prState = (command: Of<'pr_state'>, facts: TeamRequestFacts): Draft => ({
  call: 'transition',
  path: pullPath(command.prId, 'transition'),
  body: { to: command.status, expectedRevision: platformRevision(facts, 'pr_state') },
  admin: { revision: command.expectedRevision }
});

/**
 * 生成合并预览。Admin 的冲突选择只写记录标识，记录所在的实体从当前预览里找：没处理的冲突，加上已经选过的那几处（改选时界面照样发它们）。
 */
function candidate(command: Of<'candidate'>, facts: TeamRequestFacts): Draft {
  const { pull, candidate: current } = need(facts, 'view', 'candidate');
  const index = recordIndexOf(current === null ? [] : [...current.conflicts, ...current.resolutions]);
  return {
    call: 'generateCandidate',
    path: pullPath(command.prId, 'candidates'),
    body: {
      expectedRevision: pull.revision,
      resolutions: command.resolutions.map(resolution => platformResolutionOf(resolution, index))
    },
    admin: { revision: command.expectedRevision }
  };
}

/** 批准或退回修改；批准没有带预览时在这里就拒绝：平台的解析只说得出字段不合法。 */
function review(command: Of<'review'>): Draft {
  const { prId, decision, candidateId, reason, expectedRevision, expectedSource } = command;
  demand(decision !== 'approve' || candidateId !== null, 'candidate', '尚未生成最终合并预览，检查未通过');
  return {
    call: 'review',
    path: pullPath(prId, 'reviews'),
    body: { verdict: decision, candidateId, reason, expectedRevision },
    admin: { expectedSource }
  };
}

/** 撤销阻塞意见：平台上是审核的一种。 */
const dismiss = ({ prId, reviewerId, reason, expectedRevision }: Of<'dismiss'>): Draft => ({
  call: 'review',
  path: pullPath(prId, 'reviews'),
  body: { verdict: 'dismiss', reviewerId, reason, expectedRevision }
});

/** 用户看到的那份合并预览与它的两个版本。 */
const expectedHeads = ({ candidateId, expectedSource, expectedTarget }: Of<'merge' | 'approve_merge'>) => ({
  candidateId,
  expectedSourceHead: expectedSource,
  expectedTargetHead: expectedTarget
});

/** 合并。 */
const merge = (command: Of<'merge'>): Draft => ({
  call: 'merge',
  path: pullPath(command.prId, 'merge'),
  body: expectedHeads(command)
});

/** 批准并合并。 */
const approveMerge = (command: Of<'approve_merge'>): Draft => ({
  call: 'approveAndMerge',
  path: pullPath(command.prId, 'approve-merge'),
  body: { ...expectedHeads(command), reason: command.reason, expectedRevision: command.expectedRevision }
});

/** 开启或关闭通过后自动合并。 */
const autoMerge = (command: Of<'auto_merge'>, facts: TeamRequestFacts): Draft => ({
  call: 'autoMerge',
  path: pullPath(command.prId, 'auto-merge'),
  body: { enabled: command.enabled, expectedRevision: platformRevision(facts, 'auto_merge') },
  admin: { revision: command.expectedRevision }
});

/** 平台的审批阶段：只取平台认的几项。 */
const stageOf = ({ id, name, minimum, reviewers, after }: Stage) => ({ id, name, minimum, reviewers, after });

/**
 * 修改主干保护：写明要不要保留批准时原样（没有阶段却要保留由平台的解析拒绝），没写时沿用现值，没有阶段时是关；合并方式固定是压缩合并。
 * 阶段自身的规则在这里就判：平台的解析只说得出字段不合法。
 */
function policy(command: Of<'policy'>, facts: TeamRequestFacts): Draft {
  const { stages, expectedVersion } = command;
  stages.forEach((stage, index) => assertStage(stage, new Set(stages.slice(0, index).map(({ id }) => id))));
  const keepApprovals =
    command.keepApprovals ?? (stages.length > 0 && need(facts, 'workbench', 'policy').policy.keepApprovals);
  return {
    call: 'setPolicy',
    path: 'workbench/policy',
    body: {
      expectedRevision: expectedVersion,
      policy: { stages: stages.map(stageOf), keepApprovals, mergeMethod: 'squash' }
    }
  };
}

/** 会话里不能登记数据模式：不产生请求。清单先按格式解析，格式不对的与命令入口一样以 `invalid` 拒绝。 */
function schema(command: Of<'schema'>): never {
  parseSchemaManifest(command.schema);
  throw new CollaborationError('forbidden', '数据模式只由部署登记');
}

/** 每种命令怎么翻（§4.3 的表）。 */
const translations: { readonly [T in TeamCommandType]: (command: Of<T>, facts: TeamRequestFacts) => Draft } = {
  upload,
  pr,
  submit,
  merge_branch: mergeBranch,
  pr_state: prState,
  candidate,
  review,
  dismiss,
  merge,
  approve_merge: approveMerge,
  auto_merge: autoMerge,
  policy,
  schema
};

/**
 * 一条走平台的 Admin 命令翻成平台请求。纯函数：同一条命令、同一份读到的状态，翻出来逐字节相同；要读什么由调用方按
 * {@link TeamRequestFacts} 先读。
 *
 * @param command - Admin 命令
 * @param facts - 先读好的平台状态
 * @returns 平台请求
 * @throws CollaborationError `forbidden`（会话里登记数据模式）、`stale`（冲突选择指向的位置不在当前预览里）、`invalid`（整条记录的取值实体
 * 对不上，审批阶段自身不合格，登记的分支名装不进平台的 `meta`）、`candidate`（批准没有带预览）：都没有产生请求
 * @throws Error 缺了这种命令要先读的一项
 *
 * @example
 * ```ts
 * const view = await pulls.read(partition, command.prId);
 * const request = await teamRequestOf(command, { view }); // { client: 'pulls', call: 'autoMerge', path: 'pulls/pr-1/auto-merge', body }
 * ```
 */
export async function teamRequestOf(command: TeamCommand, facts: TeamRequestFacts): Promise<TeamCommandRequest> {
  const translate = translations[command.type] as (command: TeamCommand, facts: TeamRequestFacts) => Draft;
  const { call, path, body, admin, register } = translate(command, facts);
  const meta = {
    ...(register === undefined || register === null ? {} : { register }),
    admin: { type: command.type, fingerprint: await requestFingerprint(command), ...admin }
  };
  // 只有登记信息里的分支名会变长：Admin 准许一万字，平台的 meta 至多 16 KiB；发出去只会答「字段不合法」，用户不知道要改什么
  const size = new TextEncoder().encode(JSON.stringify(meta)).length;
  demand(size <= teamExtensionMetaLimit, 'invalid', '分支名称太长，请改短后再推送');
  return {
    client: call === 'upload' ? 'commits' : 'pulls',
    call,
    path,
    body: { operationId: command.operationId, ...body, meta }
  };
}
