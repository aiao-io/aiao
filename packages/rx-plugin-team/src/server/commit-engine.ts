/**
 * @fileoverview 提交交换的领域引擎（US-321，epic-017 决策 1）：上传的解析、核对与写入。Edge Function 与 Node 两个入口共用。
 *
 * @remarks
 * 一次上传分两段：
 *
 * 1. **解析**（{@link parseTeamCommitUpload}，纯函数、不碰存储）：请求字段、批次长度，记录按平台的
 *    `parseCommitExchangeRecord()` 严格解析、整批过 `checkCommitExchangeBatch()`（`importCommits()` 判 `invalid_batch` 用的就是它，
 *    服务端收下的批次原样下发给别的设备时不会在形状上被拒），再按平台的 `computeCommitExchangeRecordFingerprint()` 逐个复算内容指纹。
 *    另有服务端自己的两条：合并提交只由服务端写（US-322），上传里不收；存不进 PostgreSQL 的值（字符串里的 NUL、过长的 ID、
 *    四位数之外的年份）在这里拒绝，而不是等写库时报 500。
 * 2. **核对与写入**（{@link uploadTeamCommits}，一个事务）：调用者是不是团队里带 edit 的成员 → 锁住引用 → 同一操作 ID 的回执
 *    （有就原样返回；锁住之后才读，与原请求重叠的重试等原请求提交，拿到的是原回执而不是 `diverged`）→ 引用是不是受保护的主干
 *    （US-322：登记了工作台的分区，主干只经合并推进）→ 引用是不是被压缩合并过的来源（US-336：终态，不再收上传）→ 预期头是不是
 *    当前头（不是即 `diverged`，带回当前头）→ 链首接不接得上（新引用要接在服务端已有的提交上，或者是分区的第一个根；已有引用要接在
 *    当前头上）→ 已有的提交按指纹判同一性、新提交的作者必须是调用者 → 写提交、推进引用、向团队频道发 `changed`（`refs`、引用名，
 *    不带团队修订号、不锁团队行，US-343；随事务提交才发）→ 记回执。
 *
 * 读的只有这一批提交与链首的父，成本与历史长度无关。任一步被拒都在写入之前，整个事务回滚、服务端没有任何写入。
 *
 * 打开了审核中推送（US-339，`regenerateOnPush`）时，来源引用上有打开着、不是草稿的 PR 就先锁 PR 行、再按名字排序锁来源与主干引用，
 * 引用推进之后在同一个事务里重算它的候选（`pull-push.ts`）；没有这样的 PR 时加锁与写入与不打开时逐条相同。
 */
import {
  checkCommitExchangeBatch,
  CommitExchangeJsonError,
  computeCommitExchangeRecordFingerprint,
  parseCommitExchangeRecord,
  type CommitExchangeRecord
} from '@aiao/rx-plugin-working-tree/exchange';
import {
  demandCommit,
  isTeamCommitOperationId,
  isTeamCommitPartition,
  isTeamCommitRef,
  teamCommitBatchLimit,
  TeamCommitError,
  teamCommitReceiptRetentionMs,
  type TeamCommitPartition,
  type TeamCommitReceipt,
  type TeamJsonObject,
  type TeamWithExtension
} from '../commit-protocol.js';
import type {
  TeamCommitDatabase,
  TeamCommitRefState,
  TeamCommitStore,
  TeamCommitStoredReceipt
} from './commit-store.js';
import {
  callHook,
  effectsFrom,
  hookReadsOf,
  parseTeamExtensionMeta,
  runExtended,
  teamMetaPrint,
  type TeamPushRegeneration,
  type TeamServerExtension
} from './extension.js';
import { lockPush, regenerateOnPush } from './pull-push.js';
import type { TeamAppBinding, TeamPullDatabase, TeamPullStore } from './pull-store.js';

/**
 * 解析过的一次上传。
 *
 * @public
 */
export interface TeamCommitUploadCommand {
  /** 目标分区（取自请求路径） */
  readonly partition: TeamCommitPartition;
  /** 幂等键 */
  readonly operationId: string;
  /** 目标引用 */
  readonly ref: string;
  /** 预期的远端头；引用还不存在时为 `null` */
  readonly expectedHead: string | null;
  /** 一批提交，父先于子，最后一个是新头；`createdAt` 已还原成 `Date` */
  readonly commits: readonly CommitExchangeRecord[];
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
}

/**
 * {@link uploadTeamCommits} 的选项。
 *
 * @public
 */
export interface TeamCommitUploadOptions {
  /** 当前时刻（毫秒），默认 `Date.now()`；回执的时间与保留期按它算 */
  readonly now?: number;
}

/**
 * 装了扩展的上传选项（US-334）：存储要是带应用存储的 `TeamPullDatabase`，钩子要的平台读法与应用存储都在同一个事务里。
 *
 * @public
 */
export interface TeamExtendedUploadOptions<X> extends TeamCommitUploadOptions {
  /** 事务内扩展 */
  readonly extension: TeamServerExtension<X>;
}

/**
 * 打开了审核中推送的上传选项（US-339）：存储要是 `TeamPullDatabase`（重算候选要读写 PR），可以同时装扩展。
 *
 * @public
 */
export interface TeamPullUploadOptions<X = void> extends TeamCommitUploadOptions {
  /** 事务内扩展（US-334）；不给时与不装扩展相同 */
  readonly extension?: TeamServerExtension<X>;
  /**
   * 审核中推送当场重算（US-339）：上传推进一个打开着、不是草稿的 PR 的来源引用时，在同一个事务里不带冲突选择重算候选（有冲突也
   * 生成）、旧批准随新候选不再计数、关掉开启着的自动合并、PR 修订号加一，扩展的 `afterCommand` 在上传事件的 `regenerated` 里拿到
   * 它。上传照旧不锁团队行，按「成员行 → PR 行 → 来源与主干引用」加锁。草稿与已关闭的 PR 只让候选过期。候选计算的任一拒绝
   * （`limit` 的 `too_many_records` 与 `task_too_long`、`ancestry`）让整笔上传以同一个错误失败：分支超限之后向它的推送一直失败，
   * 直到 PR 转为草稿、关闭或改指别的来源。每次上传各重算一次：客户端把一次推送分成几批时，中间批次的候选是过渡状态
   */
  readonly regenerateOnPush: true;
}

/** 请求体的四个必填字段：少一个都拒绝。 */
const requestFields: readonly string[] = ['operationId', 'ref', 'expectedHead', 'commits'];
/** 请求体可选的字段：交给扩展的 `meta`（US-334）；此外再多一个都拒绝。 */
const optionalFields: readonly string[] = ['meta'];
/** 提交 ID 的长度上限（与 `rx_team.commits` 的约束一致）。 */
const commitIdLimit = 128;

/** 请求字段不合法。 */
const invalidRequest = (field: string) =>
  new TeamCommitError('invalid', '请求字段不合法', { problem: 'invalid_request', field });

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 一条字段不合规时报它的名字。 */
function demandField(condition: boolean, field: string): asserts condition {
  if (!condition) throw invalidRequest(field);
}

/** 预期头：`null`，或 1～128 位的字符串。 */
const isExpectedHead = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value.length > 0 && value.length <= commitIdLimit);

/** 平台的严格解析；不合格转成 `invalid`，只带问题枚举、位置与提交 ID（平台的错误本身就不带内容）。 */
function parseRecord(json: unknown): CommitExchangeRecord {
  try {
    return parseCommitExchangeRecord(json);
  } catch (error) {
    if (!(error instanceof CommitExchangeJsonError)) throw error;
    throw new TeamCommitError('invalid', '提交记录的格式不对', {
      problem: error.problem,
      path: error.path,
      commitId: error.commitId
    });
  }
}

/** 一个 JSON 值（含对象的键）里有没有 NUL：PostgreSQL 的 text 与 jsonb 都存不下它。 */
const hasNul = (value: unknown): boolean => {
  if (typeof value === 'string') return value.includes('\u0000');
  if (Array.isArray(value)) return value.some(hasNul);
  if (!isPlainObject(value)) return false;
  return Object.entries(value).some(([key, item]) => key.includes('\u0000') || hasNul(item));
};

/**
 * 服务端对一条记录额外的要求：不收合并提交；ID 不超过 128 位；没有存不进库的 NUL；年份在 1～9999
 * （存进 timestamptz 再按 `toISOString()` 的写法读出，只有四位年份能逐字往返）。
 */
function assertUploadable(record: CommitExchangeRecord): void {
  const { commitId } = record;
  demandCommit(record.kind !== 'merge', 'invalid', '合并提交只由服务端写', {
    problem: 'merge_not_uploadable',
    commitId
  });
  const ids = [commitId, ...record.parentIds];
  demandCommit(
    ids.every(id => id.length <= commitIdLimit) && !hasNul({ ...record, createdAt: null }),
    'invalid',
    '提交里有存不下的值',
    { problem: 'unstorable_value', commitId }
  );
  const year = record.createdAt.getUTCFullYear();
  demandCommit(year >= 1 && year <= 9999, 'invalid', '提交时间超出可存的范围', {
    problem: 'unstorable_created_at',
    commitId
  });
}

/** 按规范化的变更集复算内容指纹，与声明的不一致即拒绝整批（AC#4）。 */
function assertFingerprint(record: CommitExchangeRecord): void {
  demandCommit(
    computeCommitExchangeRecordFingerprint(record) === record.contentFingerprint,
    'invalid',
    '提交的内容指纹与内容不符',
    { problem: 'fingerprint_mismatch', commitId: record.commitId }
  );
}

/**
 * 解析并核对一次上传的请求体，不碰存储。
 *
 * @param partition - 目标分区（取自请求路径）
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的上传
 * @throws {@link TeamCommitError} `invalid`（`details.problem` 指明哪一种）或 `limit`（超过 100 个提交）
 *
 * @public
 */
export function parseTeamCommitUpload(partition: TeamCommitPartition, body: unknown): TeamCommitUploadCommand {
  demandField(isTeamCommitPartition(partition), 'partition');
  demandField(isPlainObject(body), 'body');
  const missing = requestFields.find(field => !Object.hasOwn(body, field));
  demandField(missing === undefined, missing ?? '');
  const extra = Object.keys(body).find(field => !requestFields.includes(field) && !optionalFields.includes(field));
  demandField(extra === undefined, extra ?? '');
  const { operationId, ref, expectedHead, commits } = body;
  const meta = Object.hasOwn(body, 'meta') ? { meta: parseTeamExtensionMeta(body['meta']) } : {};
  demandField(typeof operationId === 'string' && isTeamCommitOperationId(operationId), 'operationId');
  demandField(typeof ref === 'string' && isTeamCommitRef(ref), 'ref');
  demandField(isExpectedHead(expectedHead), 'expectedHead');
  demandField(Array.isArray(commits), 'commits');
  demandCommit(commits.length <= teamCommitBatchLimit, 'limit', '一次至多上传 100 个提交', {
    problem: 'batch_limit',
    limit: teamCommitBatchLimit
  });
  const records = commits.map(parseRecord);
  const finding = checkCommitExchangeBatch(records);
  if (finding)
    throw new TeamCommitError('invalid', '提交批次的形状不对', {
      problem: finding.problem,
      commitId: finding.commitId
    });
  records.forEach(assertUploadable);
  records.forEach(assertFingerprint);
  return { partition, operationId, ref, expectedHead, commits: records, ...meta };
}

/**
 * 请求指纹：引用、预期头与每个提交的 ID 和内容指纹（内容已由指纹担保），带 `meta` 时再加它的规范化 JSON，SHA-256。
 * 不带 `meta` 的指纹与 US-334 之前逐字节相同。
 */
async function requestFingerprintOf(command: TeamCommitUploadCommand): Promise<string> {
  const text = JSON.stringify([
    command.ref,
    command.expectedHead,
    command.commits.map(commit => [commit.commitId, commit.contentFingerprint]),
    ...teamMetaPrint(command.meta ?? null)
  ]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** 同一操作 ID 的回执：同一个调用者发的同一个请求才原样返回。 */
function replay(previous: TeamCommitStoredReceipt, userId: string, fingerprint: string): TeamCommitReceipt {
  demandCommit(
    previous.actorId === userId && previous.requestFingerprint === fingerprint,
    'idempotency',
    '这个操作 ID 已经用于另一个请求'
  );
  return previous.receipt;
}

/**
 * 链首接不接得上：有父时，新引用要接在服务端已有的提交上、已有引用要接在当前头上；没有父（根）时只能开新引用，
 * 且分区里还没有别的根（同一个根可以再用来建引用）。
 */
async function assertLinked(
  store: TeamCommitStore,
  command: TeamCommitUploadCommand,
  head: string | null,
  known: ReadonlyMap<string, string>
): Promise<void> {
  const [first] = command.commits;
  const parentId = first.parentIds[0] ?? null;
  const linked = parentId === null ? head === null : (head ?? parentId) === parentId && known.has(parentId);
  demandCommit(linked, 'ancestry', '父链接不上服务端已有的提交', { commitId: first.commitId, parentId });
  if (parentId !== null || known.has(first.commitId)) return;
  const root = await store.lockRoot(command.partition);
  demandCommit(root === null, 'ancestry', '这个分区已经有根，请先导入它', { commitId: first.commitId, root });
}

/** 已有的提交按指纹判同一性（不同即 `conflict`），新提交的作者必须是调用者（系统根节点没有作者）。 */
function isFresh(commit: CommitExchangeRecord, known: ReadonlyMap<string, string>, userId: string): boolean {
  const stored = known.get(commit.commitId);
  if (stored !== undefined) {
    demandCommit(stored === commit.contentFingerprint, 'conflict', '同一个提交 ID 已经存了另一份内容', {
      commitId: commit.commitId
    });
    return false;
  }
  demandCommit(commit.authorId === null || commit.authorId === userId, 'forbidden', '新提交的作者必须是当前用户', {
    commitId: commit.commitId
  });
  return true;
}

/** 这一批里要新写入的提交：只读这一批与链首的父。 */
async function freshCommits(
  store: TeamCommitStore,
  command: TeamCommitUploadCommand,
  head: string | null,
  userId: string
): Promise<CommitExchangeRecord[]> {
  const ids = command.commits.flatMap((commit, index) =>
    index === 0 ? [commit.commitId, ...commit.parentIds] : [commit.commitId]
  );
  const stored = await store.readCommits(command.partition, ids);
  const known = new Map(stored.map(commit => [commit.commitId, commit.contentFingerprint]));
  await assertLinked(store, command, head, known);
  return command.commits.filter(commit => isFresh(commit, known, userId));
}

/**
 * 受保护的主干（US-322）：登记了工作台的分区里，主干只经合并命令推进。上传只能在主干还不存在时以一个空的根（没有父、没有单元）
 * 建出它——那是所有任务分支的共同起点，不是业务数据；其余推进主干的上传一律拒绝，调用者有 edit 与 merge 也一样。
 */
function assertTrunkSeed(command: TeamCommitUploadCommand, current: TeamCommitRefState | null): void {
  const [first] = command.commits;
  const seed =
    current === null && command.commits.length === 1 && first.parentIds.length === 0 && first.units.length === 0;
  demandCommit(seed, 'forbidden', '主干只经数据 PR 的合并推进', { problem: 'protected_ref', ref: command.ref });
}

/**
 * 被压缩合并过的来源引用是终态（US-336）：不再收上传、不能再作 PR 的来源；继续改就从主干开一条新的任务分支。
 *
 * @param state - 引用的状态
 * @param ref - 引用名
 * @throws {@link TeamCommitError} `state`（`source_merged`，`details.pullId` 是合并它的 PR）
 */
export function demandSourceOpen(state: TeamCommitRefState, ref: string): void {
  const pullId = state.squashedBy;
  demandCommit(pullId === undefined, 'state', `来源已由数据 PR ${pullId ?? ''} 合并，请从主干开一条新的任务分支`, {
    problem: 'source_merged',
    ref,
    pullId
  });
}

/**
 * 一次上传在事务里的钩子（US-334）：不装扩展时都不做事。
 */
interface UploadHooks {
  /** 重放之前：平台的调用者与指纹核对已通过 */
  replay(stored: TeamCommitReceipt, current: TeamCommitRefState | null): Promise<void>;
  /** 写入之前：主干种子检查之后、`diverged` 之前 */
  before(current: TeamCommitRefState | null, trunk: string | null): Promise<void>;
  /** 平台写完之后、回执之前：交回 `output`；审核中推送重算了候选时带着它（US-339） */
  after(
    current: TeamCommitRefState | null,
    fresh: readonly CommitExchangeRecord[],
    receipt: TeamCommitReceipt,
    regenerated: TeamPushRegeneration | undefined
  ): Promise<TeamJsonObject | undefined>;
}

/**
 * 上传在引用锁之下的现场：目标引用的当前状态，以及引用推进之后要做的重算（审核中推送，US-339；没打开或没有正在审核的 PR 时为
 * `null`）。
 */
interface UploadLocks {
  readonly current: TeamCommitRefState | null;
  readonly regenerate: ((head: string) => Promise<TeamPushRegeneration>) | null;
}

/** 只锁目标引用（与 US-339 之前相同）。 */
const plainLocks = async (store: TeamCommitStore, command: TeamCommitUploadCommand): Promise<UploadLocks> => ({
  current: await store.lockRef(command.partition, command.ref),
  regenerate: null
});

/** 审核中推送的加锁（{@link lockPush}）与重算（{@link regenerateOnPush}）。 */
async function pushLocks(
  store: TeamPullStore,
  command: TeamCommitUploadCommand,
  base: { readonly userId: string; readonly now: number }
): Promise<UploadLocks> {
  const { partition } = command;
  const { current, pull } = await lockPush(store, partition, command.ref);
  if (pull === null) return { current, regenerate: null };
  return { current, regenerate: head => regenerateOnPush(store, partition, { ...base, pull, head }) };
}

const noHooks: UploadHooks = {
  replay: async () => undefined,
  before: async () => undefined,
  after: async () => undefined
};

/** 一次上传的事务体：核对成员资格、回执、预期头、父链与作者，写入新提交、推进引用、通知团队频道、记下回执。 */
async function uploadIn(
  store: TeamCommitStore,
  userId: string,
  command: TeamCommitUploadCommand,
  receipts: { readonly now: number; readonly fingerprint: string },
  hooks: UploadHooks,
  lock: () => Promise<UploadLocks>
): Promise<TeamWithExtension<TeamCommitReceipt>> {
  const { partition, ref } = command;
  const expired = new Date(receipts.now - teamCommitReceiptRetentionMs);
  demandCommit(await store.canWrite(partition, userId), 'forbidden', '只有团队里带 edit 的成员能上传');
  // 回执在锁住引用之后读：同一操作 ID 的原请求还在途时，重试在引用锁上等它提交，之后读得到它的回执
  const { current, regenerate } = await lock();
  const previous = await store.readReceipt(partition, command.operationId, expired);
  if (previous) {
    const stored = replay(previous, userId, receipts.fingerprint);
    await hooks.replay(stored, current);
    return stored;
  }
  const trunk = await store.readTrunk(partition);
  if (trunk === ref) assertTrunkSeed(command, current);
  if (current !== null) demandSourceOpen(current, ref);
  await hooks.before(current, trunk);
  const head = current?.head ?? null;
  demandCommit(head === command.expectedHead, 'diverged', '分支已被推进，请另存为新分支', { head });
  const fresh = await freshCommits(store, command, head, userId);
  await store.insertCommits(partition, fresh, userId);
  const last = command.commits[command.commits.length - 1].commitId;
  const revision = await store.writeRef(partition, ref, last, current, userId);
  const regenerated = regenerate === null ? undefined : await regenerate(last);
  const base: TeamCommitReceipt = { ref, head: last, revision, created: fresh.length };
  const output = await hooks.after(current, fresh, base, regenerated);
  const receipt = output === undefined ? base : { ...base, extension: output };
  await store.announceRef(partition.teamId, ref);
  const stored = { actorId: userId, requestFingerprint: receipts.fingerprint, receipt };
  await store.writeReceipt(partition, command.operationId, stored, new Date(receipts.now));
  await store.sweepReceipts(partition, expired);
  return receipt;
}

/** 装了扩展的上传钩子：检查与重放拿只读的应用存储，`afterCommand` 拿可写的；上传不收 `announce`。 */
function uploadHooks<X>(
  store: TeamPullStore,
  app: TeamAppBinding<X>,
  extension: TeamServerExtension<X>,
  base: { readonly userId: string; readonly command: TeamCommitUploadCommand; readonly now: number },
  memo: Map<string, unknown>
): UploadHooks {
  const { userId, command, now } = base;
  const reads = hookReadsOf(store);
  // 这条上传里各钩子共用的暂存（P6）：beforeUpload 记下的，afterCommand 读得到，回滚之后交给 refineRefusal（P8）
  const shared = {
    reads,
    partition: command.partition,
    userId,
    now,
    operationId: command.operationId,
    memo
  };
  const { beforeUpload, beforeReplay, afterCommand } = extension;
  return {
    replay: async (stored, current) => {
      if (beforeReplay === undefined) return;
      const context = { ...shared, app: app.read(), caller: null };
      await callHook('beforeReplay', () =>
        beforeReplay(context, { command: 'upload', input: command, current, stored })
      );
    },
    before: async (current, trunk) => {
      if (beforeUpload === undefined) return;
      await callHook('beforeUpload', () => beforeUpload({ ...shared, app: app.read(), command, current, trunk }));
    },
    after: async (previous, fresh, result, regenerated) => {
      if (afterCommand === undefined) return undefined;
      const context = { ...shared, app: app.write(), caller: null };
      const pushed = regenerated === undefined ? {} : { regenerated };
      const effects = await callHook('afterCommand', () =>
        afterCommand(context, { command: 'upload', input: command, previous, fresh, result, ...pushed })
      );
      return effectsFrom(effects, true).output;
    }
  };
}

/**
 * 在一个事务里执行一次上传：核对成员资格、回执、预期头、父链与作者，写入新提交、推进引用、向团队频道发 `changed`
 * （`refs`、引用名，不带团队修订号，US-343）、记下回执。
 *
 * @param database - 存储
 * @param userId - 调用者（本地验签得到的 `sub`）
 * @param command - {@link parseTeamCommitUpload} 的结果；不装扩展时不能带 `meta`
 * @param options - 见 {@link TeamCommitUploadOptions}
 * @returns 回执；同一操作 ID 在保留期内重发时是原回执
 * @throws {@link TeamCommitError} `forbidden`（含推进受保护的主干，`details.problem` 为 `protected_ref`）、`idempotency`、
 *   `diverged`（`details.head` 是当前头）、`ancestry`、`conflict`、`invalid`（不装扩展时带了 `meta`）、
 *   `state`（引用已被压缩合并、是终态，`details.problem` 为 `source_merged`，US-336）
 *
 * @public
 */
export function uploadTeamCommits(
  database: TeamCommitDatabase,
  userId: string,
  command: TeamCommitUploadCommand,
  options?: TeamCommitUploadOptions
): Promise<TeamCommitReceipt>;
/**
 * 装了扩展的上传（US-334）：`beforeUpload` 在引用锁、回执查找与主干种子检查之后、`diverged` 之前运行；`afterCommand` 在写完
 * 提交与引用之后、回执之前运行，它交回的 `output` 成为回执的 `extension`；重放只调 `beforeReplay`。
 *
 * @param database - 带应用存储的存储
 * @param userId - 调用者
 * @param command - {@link parseTeamCommitUpload} 的结果
 * @param options - 见 {@link TeamExtendedUploadOptions}
 * @returns 回执（带 `extension`）；同一操作 ID 在保留期内重发时是原回执
 * @throws {@link TeamCommitError} 平台的错误码，扩展的拒绝，`mapError` 映射的错误
 * @throws {@link TeamExtensionFault} 扩展的编程错误
 *
 * @public
 */
export function uploadTeamCommits<X>(
  database: TeamPullDatabase<X>,
  userId: string,
  command: TeamCommitUploadCommand,
  options: TeamExtendedUploadOptions<X>
): Promise<TeamWithExtension<TeamCommitReceipt>>;
/**
 * 打开了审核中推送的上传（US-339）：加锁、核对与写入同上；来源引用上有打开着、不是草稿的 PR 时，先锁 PR 行再按名字排序锁来源与
 * 主干引用，引用推进之后在同一个事务里不带冲突选择重算候选（见 {@link TeamPullUploadOptions.regenerateOnPush}），装了扩展时
 * `afterCommand` 的上传事件带 `regenerated`。重算失败（如改动超过记录数上限）整笔上传回滚。
 *
 * @param database - 带数据 PR 的存储
 * @param userId - 调用者
 * @param command - {@link parseTeamCommitUpload} 的结果；不装扩展时不能带 `meta`
 * @param options - 见 {@link TeamPullUploadOptions}
 * @returns 回执（装了扩展时可能带 `extension`）；同一操作 ID 在保留期内重发时是原回执
 * @throws {@link TeamCommitError} 上传的错误码，以及重算候选的错误（`limit`、`ancestry` 等）
 *
 * @public
 */
export function uploadTeamCommits<X>(
  database: TeamPullDatabase<X>,
  userId: string,
  command: TeamCommitUploadCommand,
  options: TeamPullUploadOptions<X>
): Promise<TeamWithExtension<TeamCommitReceipt>>;
export async function uploadTeamCommits<X>(
  database: TeamCommitDatabase | TeamPullDatabase<X>,
  userId: string,
  command: TeamCommitUploadCommand,
  options: TeamCommitUploadOptions & {
    readonly extension?: TeamServerExtension<X>;
    readonly regenerateOnPush?: boolean;
  } = {}
): Promise<TeamWithExtension<TeamCommitReceipt>> {
  const { extension } = options;
  demandCommit(extension !== undefined || command.meta === undefined, 'invalid', '请求字段不合法', {
    problem: 'invalid_request',
    field: 'meta'
  });
  const now = options.now ?? Date.now();
  const receipts = { now, fingerprint: await requestFingerprintOf(command) };
  const push = options.regenerateOnPush === true;
  if (extension === undefined && !push)
    return database.transaction(store =>
      uploadIn(store, userId, command, receipts, noHooks, () => plainLocks(store, command))
    );
  // 带扩展或打开了审核中推送的只有后两个重载，它们的存储是 TeamPullDatabase
  const memo = new Map<string, unknown>();
  return runExtended(
    database as TeamPullDatabase<X>,
    extension,
    (store, app) => {
      const hooks =
        extension === undefined ? noHooks : uploadHooks(store, app, extension, { userId, command, now }, memo);
      const lock = push ? () => pushLocks(store, command, { userId, now }) : () => plainLocks(store, command);
      return uploadIn(store, userId, command, receipts, hooks, lock);
    },
    { memo, command: 'upload' }
  );
}
