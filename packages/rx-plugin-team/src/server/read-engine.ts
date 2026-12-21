/**
 * @fileoverview 团队协作的只读查询（US-342，Admin D-42 第 7 项）：按操作 ID 查调用者自己的回执、分页筛选的 PR 列表与审核收件箱、
 * 候选的结果增量与旧候选、给 manage 成员的审计页。Edge Function 与 Node 两个入口共用，经命令入口的 `GET` 接口（`commit-handler.ts`）。
 *
 * @remarks
 * 每个查询一个只读事务：确认调用者是有效成员（`rx_team.pull_members()`，与读 PR 同一口径，成员行以 `FOR SHARE` 读），然后只读。
 * 不锁团队行、不写回执、不发通知，查询前后各表行数不变。列表与收件箱每条的入口与读 PR 的 `viewer.can` 同一份推导
 * （{@link teamPullStatus} 与 {@link teamPullEntries}，装了扩展时掌舵人、回避名单与合并阻塞一并计入）。
 */
import {
  demandCommit,
  isTeamCommitOperationId,
  isTeamCommitRef,
  teamCommitReceiptRetentionMs,
  type TeamCommitPartition,
  type TeamCommitReceipt,
  type TeamJsonObject,
  type TeamWithExtension
} from '../commit-protocol.js';
import { isTeamPullId, type TeamPull, type TeamPullState } from '../pull-protocol.js';
import { teamRecordKeyText, type TeamRecordDelta } from '../pull-records.js';
import { teamApprovedBy, type TeamMemberState } from '../pull-rules.js';
import {
  teamAuditKinds,
  teamAuditPageLimit,
  teamCandidateChangePageLimit,
  teamPullPageLimit,
  type TeamAuditKind,
  type TeamAuditPage,
  type TeamAuditQuery,
  type TeamCandidateChange,
  type TeamCandidateChangePage,
  type TeamCandidateChangeQuery,
  type TeamPullListItem,
  type TeamPullPage,
  type TeamPullPageQuery
} from '../read-protocol.js';
import { runExtended, type TeamReviewInboxEntry } from './extension.js';
import { teamCandidateDeltaOf } from './pull-candidate.js';
import { callerOf, PullHooks, type TeamPullContext } from './pull-engine.js';
import type { TeamAppBinding, TeamAuditFilter, TeamPullCursor, TeamPullFilter, TeamPullStore } from './pull-store.js';
import { resolvedPolicy, teamPullEntries, teamPullStatus, type TeamPullStatus } from './pull-view.js';

const invalidRequest = (field: string) => ({ problem: 'invalid_request', field });

function demandField(condition: boolean, field: string): asserts condition {
  demandCommit(condition, 'invalid', '请求字段不合法', invalidRequest(field));
}

/** 一页的条数：不给即上限，给了就必须是 1～上限的整数。 */
function limitOf(limit: number | undefined, max: number): number {
  if (limit === undefined) return max;
  demandField(Number.isInteger(limit) && limit >= 1 && limit <= max, 'limit');
  return limit;
}

/** 用户标识（作者筛选）：1～128 位，不含 NUL（与扩展交回的用户标识同一口径）。 */
const isUserId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 128 && !value.includes('\u0000');

const pullStates: readonly unknown[] = ['open', 'closed', 'merged'] satisfies TeamPullState[];

/** PR 列表的游标：最后一个 PR 的更新时间（服务端写下的毫秒精度 ISO 8601）与标识（与 `isTeamPullId` 同一口径），以 `~` 相连。 */
const pullCursorPattern = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)~([A-Za-z0-9_-]{1,128})$/;

const pullCursorOf = (pull: Pick<TeamPull, 'updatedAt' | 'pullId'>): string => `${pull.updatedAt}~${pull.pullId}`;

function parsePullCursor(cursor: string | undefined): TeamPullCursor | null {
  if (cursor === undefined) return null;
  const match = pullCursorPattern.exec(cursor);
  demandField(match !== null && !Number.isNaN(Date.parse(match[1])), 'cursor');
  return { updatedAt: match[1], pullId: match[2] };
}

/** 校验过的 PR 列表请求。 */
interface PullPageRequest {
  readonly filter: TeamPullFilter;
  readonly after: TeamPullCursor | null;
  readonly limit: number;
}

function pullPageOf(query: TeamPullPageQuery): PullPageRequest {
  const { state, authorId, sourceRef } = query;
  demandField(state === undefined || pullStates.includes(state), 'state');
  demandField(authorId === undefined || isUserId(authorId), 'authorId');
  demandField(sourceRef === undefined || (typeof sourceRef === 'string' && isTeamCommitRef(sourceRef)), 'sourceRef');
  const filter: TeamPullFilter = {
    ...(state === undefined ? {} : { state }),
    ...(authorId === undefined ? {} : { authorId }),
    ...(sourceRef === undefined ? {} : { sourceRef })
  };
  return { filter, limit: limitOf(query.limit, teamPullPageLimit), after: parsePullCursor(query.cursor) };
}

/** 序号游标（审计）：正整数。 */
const seqCursorPattern = /^[1-9]\d{0,15}$/;
/** 偏移游标（候选的改动）：非负整数。 */
const offsetCursorPattern = /^(0|[1-9]\d{0,8})$/;

/** ISO 8601 的时刻：日期与时间（秒与小数可省），带 `Z` 或 `±HH:mm`。 */
const instantPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;

/** 校验时刻并规范成毫秒精度的 UTC 文本；不给为 `undefined`。 */
function instantOf(value: string | undefined, field: string): string | undefined {
  if (value === undefined) return undefined;
  demandField(typeof value === 'string' && instantPattern.test(value) && !Number.isNaN(Date.parse(value)), field);
  return new Date(value).toISOString();
}

/** 校验过的审计页请求。 */
interface AuditPageRequest {
  readonly filter: TeamAuditFilter;
  readonly before: number | null;
  readonly limit: number;
}

function auditPageOf(query: TeamAuditQuery): AuditPageRequest {
  const { kinds, pullId, cursor } = query;
  const known: readonly unknown[] = teamAuditKinds;
  demandField(
    kinds === undefined ||
      (Array.isArray(kinds) &&
        kinds.length > 0 &&
        new Set(kinds).size === kinds.length &&
        kinds.every(kind => known.includes(kind))),
    'kinds'
  );
  demandField(pullId === undefined || (typeof pullId === 'string' && isTeamPullId(pullId)), 'pullId');
  const from = instantOf(query.from, 'from');
  const to = instantOf(query.to, 'to');
  demandField(from === undefined || to === undefined || from < to, 'to');
  demandField(cursor === undefined || (typeof cursor === 'string' && seqCursorPattern.test(cursor)), 'cursor');
  const filter: TeamAuditFilter = {
    ...(kinds === undefined ? {} : { kinds: [...kinds] }),
    ...(pullId === undefined ? {} : { pullId }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to })
  };
  return {
    filter,
    before: cursor === undefined ? null : Number(cursor),
    limit: limitOf(query.limit, teamAuditPageLimit)
  };
}

/** 操作 ID 合规才查：不合规的连事务都不开。 */
function demandOperationId(operationId: string): void {
  demandField(typeof operationId === 'string' && isTeamCommitOperationId(operationId), 'operationId');
}

/** 回执保留期的下界：早于它的回执当作没有。 */
const notBeforeOf = <X>(context: TeamPullContext<X>) =>
  new Date((context.now ?? Date.now()) - teamCommitReceiptRetentionMs);

/**
 * 按操作 ID 查调用者自己上传（提交交换）的回执（US-342 AC#1、AC#2）：不执行任何东西。别人以同一个 ID 上传的回执、过了保留期
 * （{@link teamCommitReceiptRetentionMs}）的回执都返回 `null`；调用者不是团队的有效成员（停用、邮箱未验证或没有 read）即
 * `forbidden`。只要 read，不要 edit：失去 edit 的成员照样确认得了自己之前的上传。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param operationId - 上传时的操作 ID
 * @returns 上传成功时的原回执（装了扩展时带当时的 `extension`）；没有为 `null`
 * @throws {@link TeamCommitError} `invalid`（`field: operationId`）、`forbidden`
 *
 * @public
 */
export async function readTeamCommitReceipt<X = void>(
  context: TeamPullContext<X>,
  operationId: string
): Promise<TeamWithExtension<TeamCommitReceipt> | null> {
  demandOperationId(operationId);
  const notBefore = notBeforeOf(context);
  return context.database.transaction(async store => {
    await callerOf(store, context);
    const stored = await store.readReceipt(context.partition, operationId, notBefore);
    return stored?.actorId === context.userId ? stored.receipt : null;
  });
}

/**
 * 按操作 ID 查调用者自己发的数据 PR 命令的回执（US-342 AC#1、AC#2）：不执行任何东西。回执按调用者区分，别人以同一个 ID 发的
 * 命令查不到；过了保留期返回 `null`；调用者不是团队的有效成员即 `forbidden`。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param operationId - 命令的操作 ID（合并、审核、建 PR、组合命令等）
 * @returns 命令成功时交回的原结果（逐字段相同，装了扩展时带当时的 `extension`）；没有为 `null`
 * @throws {@link TeamCommitError} `invalid`（`field: operationId`）、`forbidden`
 *
 * @public
 */
export async function readTeamPullReceipt<X = void>(
  context: TeamPullContext<X>,
  operationId: string
): Promise<TeamJsonObject | null> {
  demandOperationId(operationId);
  const notBefore = notBeforeOf(context);
  return context.database.transaction(async store => {
    await callerOf(store, context);
    const stored = await store.readPullReceipt(context.partition, context.userId, operationId, notBefore);
    // 回执是命令交回的结果对象，原样存进 jsonb
    return stored === null ? null : (stored.receipt as TeamJsonObject);
  });
}

/** 列表里一个 PR 的推导：入口、平台的状态与调用者是否已批准。 */
interface PullInspection {
  readonly item: TeamPullListItem;
  readonly status: TeamPullStatus;
  readonly approved: boolean;
}

/**
 * 列表与收件箱里一个 PR 的推导：与读 PR 同一份；工作台经 `hooks` 在一个事务里只读一次。
 * 调用方保证有 PR 才调（没有 PR 的分区可以还没登记工作台）。
 */
async function inspectPull<X>(
  context: TeamPullContext<X>,
  scope: { readonly store: TeamPullStore; readonly hooks: PullHooks<X>; readonly caller: TeamMemberState },
  pull: TeamPull
): Promise<PullInspection> {
  const { store, hooks, caller } = scope;
  const workbench = await hooks.workbench();
  const status = await teamPullStatus(store, context.partition, workbench, pull, [caller.userId], hooks.derive(true));
  const item = { pull, can: teamPullEntries(workbench, pull, status, caller) };
  return {
    item,
    status,
    approved: teamApprovedBy({ ...status, policy: resolvedPolicy(workbench.policy) }, caller.userId)
  };
}

/** 分页列表里每个 PR 的入口。 */
async function itemsOf<X>(
  context: TeamPullContext<X>,
  scope: { readonly store: TeamPullStore; readonly app: TeamAppBinding<X>; readonly caller: TeamMemberState },
  pulls: readonly TeamPull[]
): Promise<TeamPullListItem[]> {
  const { store, app, caller } = scope;
  const hooks = new PullHooks(context, store, app, { caller, now: context.now ?? Date.now(), operationId: null });
  const items: TeamPullListItem[] = [];
  for (const pull of pulls) items.push((await inspectPull(context, { store, hooks, caller }, pull)).item);
  return items;
}

/**
 * 分页筛选的 PR 列表（US-342 AC#3）：按状态、作者与来源引用筛，按更新时间新的在前（同一时刻按 PR 标识的字节序倒序），游标翻页；
 * 每条带调用者此刻的入口（与读 PR 的 `viewer.can` 同一推导）。团队的有效成员能读。翻页过程中新建或改动的 PR 排到最前面，不打乱
 * 后面的页。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param query - 见 {@link TeamPullPageQuery}
 * @returns 见 {@link TeamPullPage}
 * @throws {@link TeamCommitError} `invalid`（`details.field` 为 `state`、`authorId`、`sourceRef`、`cursor` 或 `limit`）、
 *   `forbidden`
 *
 * @public
 */
export async function pageTeamPulls<X = void>(
  context: TeamPullContext<X>,
  query: TeamPullPageQuery = {}
): Promise<TeamPullPage> {
  const request = pullPageOf(query);
  return runExtended(context.database, context.extension, async (store, app) => {
    const caller = await callerOf(store, context);
    const rows = await store.pagePulls(context.partition, request.filter, request.after, request.limit + 1);
    const pulls = rows.slice(0, request.limit);
    const items = await itemsOf(context, { store, app, caller }, pulls);
    const last = pulls.at(-1);
    return { items, nextCursor: rows.length > request.limit && last !== undefined ? pullCursorOf(last) : null };
  });
}

/** 分区里全部打开着的 PR，按列表的顺序（一次取一页，直到取完）。 */
async function openPullsOf(store: TeamPullStore, partition: TeamCommitPartition): Promise<TeamPull[]> {
  const open: TeamPull[] = [];
  for (let after: TeamPullCursor | null = null; ;) {
    const page = await store.pagePulls(partition, { state: 'open' }, after, teamPullPageLimit);
    open.push(...page);
    const last = page.at(-1);
    if (page.length < teamPullPageLimit || last === undefined) return open;
    after = { updatedAt: last.updatedAt, pullId: last.pullId };
  }
}

/**
 * 调用者的审核收件箱（US-342 AC#4）：他此刻能批准、尚未批准的打开着的 PR，一次查询交回，按列表的顺序。
 *
 * - 「能批准」即读 PR 时的 `viewer.can.approve`（同一份推导）：有 review、不在回避名单上（作者、来源提交的作者、手动取值的人、
 *   掌舵人与扩展的回避名单）、列在某个阶段里且他合格的阶段有前置都已凑齐的，候选是当前的、没有冲突、检查通过；
 * - 「尚未批准」：他在这个 PR 上没有一份还算数的批准（针对当前候选、或保留已有批准时批准归属相同的旧候选，代次未变）。批准过旧
 *   候选、候选重新生成之后，PR 回到收件箱；要求修改过的审核者仍然看得到它（他可以批准来解除）。
 *
 * 装了扩展的 `reviewInbox`（Admin ADMIN-US-290 阶段 E2 的平台后续 P11）时，以上口径整个交给它：它拿到调用者与全部打开着的 PR
 * （平台的推导按需求取，没有资格的成员一个都不必推导）、交回收件箱里的 PR 标识，平台只按列表的顺序排列并带上调用者的入口；没有 review 的成员也不再提前判空。
 *
 * @param context - 见 {@link TeamPullContext}
 * @returns 收件箱里的 PR 与调用者在它上面的入口
 * @throws {@link TeamCommitError} `forbidden`
 *
 * @public
 */
export function readTeamReviewInbox<X = void>(context: TeamPullContext<X>): Promise<TeamPullListItem[]> {
  return runExtended(context.database, context.extension, async (store, app) => {
    const caller = await callerOf(store, context);
    const hooks = new PullHooks(context, store, app, { caller, now: context.now ?? Date.now(), operationId: null });
    const scope = { store, hooks, caller };
    if (context.extension?.reviewInbox === undefined) return platformInbox(context, scope);
    // 装了 reviewInbox 的由钩子裁决（例如直接推送时看的是 merge）；PR 的推导交给钩子按需求，不为用不上的人白做
    const open = await openPullsOf(store, context.partition);
    if (open.length === 0) return [];
    const inspections = new Map<string, Promise<PullInspection>>();
    const inspect = (pull: TeamPull) => {
      const known = inspections.get(pull.pullId) ?? inspectPull(context, scope, pull);
      inspections.set(pull.pullId, known);
      return known;
    };
    const listed = await hooks.inbox(open, async pull => inboxEntryOf(await inspect(pull)));
    const items: TeamPullListItem[] = [];
    for (const pull of open) if (listed.has(pull.pullId)) items.push((await inspect(pull)).item);
    return items;
  });
}

/** 平台的口径：调用者带 review、此刻能批准、尚未批准的打开着的 PR。 */
async function platformInbox<X>(
  context: TeamPullContext<X>,
  scope: { readonly store: TeamPullStore; readonly hooks: PullHooks<X>; readonly caller: TeamMemberState }
): Promise<TeamPullListItem[]> {
  // 没有 review 的成员什么都批准不了：不必逐个推导
  if (!scope.caller.permissions.includes('review')) return [];
  const items: TeamPullListItem[] = [];
  for (const pull of await openPullsOf(scope.store, context.partition)) {
    const { item, approved } = await inspectPull(context, scope, pull);
    if (item.can.approve && !approved) items.push(item);
  }
  return items;
}

/** 交给 `reviewInbox` 的一个 PR。 */
const inboxEntryOf = ({ item, status, approved }: PullInspection): TeamReviewInboxEntry => ({
  pull: item.pull,
  status: {
    candidate: status.candidate,
    current: status.current,
    reviews: status.reviews,
    aggregate: status.aggregate,
    blockers: status.blockers
  },
  excluded: [...status.excluded],
  approved,
  can: item.can
});

/** 结果增量写成改动列表，按记录位置排序（与摘要指纹的顺序相同）。 */
function changesOf(delta: TeamRecordDelta): TeamCandidateChange[] {
  const changes: [string, TeamCandidateChange][] = [
    ...delta.inserts.map(({ fields, ...key }): [string, TeamCandidateChange] => [
      teamRecordKeyText(key),
      { ...key, operation: 'insert', before: null, after: fields }
    ]),
    ...delta.updates.map(({ before, after }): [string, TeamCandidateChange] => {
      const { fields, ...key } = after;
      return [teamRecordKeyText(key), { ...key, operation: 'update', before: before.fields, after: fields }];
    }),
    ...delta.deletes.map(({ fields, ...key }): [string, TeamCandidateChange] => [
      teamRecordKeyText(key),
      { ...key, operation: 'delete', before: fields, after: null }
    ])
  ];
  return changes
    .sort(([a], [b]) =>
      a < b ? -1
      : a > b ? 1
      : 0
    )
    .map(([, change]) => change);
}

/**
 * 按标识读一个 PR 的候选与它的结果增量（US-342 AC#5）：当前候选与旧候选都可以，内容与生成时相同；主干之后前进、PR 合并或关闭都
 * 不影响。结果增量读时由候选绑定的 B / S / T、冲突选择与生成时的 schema 版本重算（不存储），重算的摘要指纹必须与生成时相同。
 * 改动按记录位置排序、分页。团队的有效成员能读。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param candidateId - 候选（属于这个 PR）
 * @param query - 见 {@link TeamCandidateChangeQuery}
 * @returns 见 {@link TeamCandidateChangePage}
 * @throws {@link TeamCommitError} `invalid`（`details.field` 为 `pullId`、`candidateId`、`cursor` 或 `limit`）、`forbidden`、
 *   `not_found`（PR 不存在，或候选不存在、不属于这个 PR）、`ancestry`（`candidate_inconsistent`）
 *
 * @public
 */
export async function readTeamCandidate<X = void>(
  context: TeamPullContext<X>,
  pullId: string,
  candidateId: string,
  query: TeamCandidateChangeQuery = {}
): Promise<TeamCandidateChangePage> {
  demandField(typeof pullId === 'string' && isTeamPullId(pullId), 'pullId');
  demandField(typeof candidateId === 'string' && isTeamPullId(candidateId), 'candidateId');
  const limit = limitOf(query.limit, teamCandidateChangePageLimit);
  const { cursor } = query;
  demandField(cursor === undefined || (typeof cursor === 'string' && offsetCursorPattern.test(cursor)), 'cursor');
  const offset = cursor === undefined ? 0 : Number(cursor);
  return context.database.transaction(async store => {
    const { partition } = context;
    await callerOf(store, context);
    demandCommit(await store.readPull(partition, pullId, false), 'not_found', '数据 PR 不存在', { pullId });
    const [candidate] = await store.readCandidates(partition, [candidateId]);
    demandCommit(candidate?.pullId === pullId, 'not_found', '候选不存在', { candidateId });
    const schema = await store.readSchemaVersion(partition, candidate.schemaVersion);
    demandCommit(schema, 'ancestry', '候选生成时的 schema 版本不在登记历史里', {
      problem: 'candidate_inconsistent',
      candidateId,
      reason: 'schema'
    });
    const changes = changesOf(await teamCandidateDeltaOf(store, partition, schema, candidate));
    demandField(offset === 0 || offset < changes.length, 'cursor');
    const next = offset + limit;
    return {
      candidate,
      changes: changes.slice(offset, next),
      total: changes.length,
      nextCursor: next < changes.length ? String(next) : null
    };
  });
}

/**
 * 给 manage 成员分页读本分区的平台审计（US-342 AC#6）：按类别、PR 与时间范围筛，按序号新的在前，游标翻页。审计只追加，翻页
 * 过程中新记下的排在最前面，不打乱后面的页。没有 manage 即 `forbidden`（`needs_manage`）。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param query - 见 {@link TeamAuditQuery}
 * @returns 见 {@link TeamAuditPage}
 * @throws {@link TeamCommitError} `invalid`（`details.field` 为 `kinds`、`pullId`、`from`、`to`、`cursor` 或 `limit`）、
 *   `forbidden`（不是有效成员，或 `needs_manage`）
 *
 * @public
 */
export async function pageTeamAudit<X = void>(
  context: TeamPullContext<X>,
  query: TeamAuditQuery = {}
): Promise<TeamAuditPage> {
  const request = auditPageOf(query);
  return context.database.transaction(async store => {
    const caller = await callerOf(store, context);
    demandCommit(caller.permissions.includes('manage'), 'forbidden', '只有带 manage 的成员能读审计', {
      problem: 'needs_manage'
    });
    const rows = await store.pageAudit(context.partition, request.filter, request.before, request.limit + 1);
    const entries = rows.slice(0, request.limit);
    const last = entries.at(-1);
    return { entries, nextCursor: rows.length > request.limit && last !== undefined ? String(last.seq) : null };
  });
}

/** 查询串里的参数：只认 `allowed` 里的名字；`repeated` 里的可以出现多次，其余至多一次。 */
function paramsOf(
  params: URLSearchParams,
  allowed: readonly string[],
  repeated: readonly string[] = []
): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const [name, value] of params) {
    demandField(allowed.includes(name), name);
    const values = found.get(name) ?? [];
    demandField(values.length === 0 || repeated.includes(name), name);
    found.set(name, [...values, value]);
  }
  return found;
}

/** 查询串里的 `limit`：十进制整数（范围由查询本身校验）。 */
function limitParam(found: Map<string, string[]>): { readonly limit?: number } {
  const [text] = found.get('limit') ?? [];
  if (text === undefined) return {};
  demandField(/^\d{1,9}$/.test(text), 'limit');
  return { limit: Number(text) };
}

/** 查询串里至多出现一次的文本参数。 */
function textParams(found: Map<string, string[]>, names: readonly string[]): Record<string, string> {
  return Object.fromEntries(names.flatMap(name => (found.get(name) ?? []).map(value => [name, value] as const)));
}

/**
 * 解析 `GET pull-page` 的查询串（`state`、`authorId`、`sourceRef`、`cursor`、`limit`，各至多一次）：别的参数即 `invalid`。
 * 取值的校验在 {@link pageTeamPulls} 里。
 *
 * @param params - 查询串
 * @returns 见 {@link TeamPullPageQuery}
 * @throws {@link TeamCommitError} `invalid`（`details.field` 是出问题的参数名）
 *
 * @public
 */
export function parseTeamPullPageQuery(params: URLSearchParams): TeamPullPageQuery {
  const found = paramsOf(params, ['state', 'authorId', 'sourceRef', 'cursor', 'limit']);
  const text = textParams(found, ['authorId', 'sourceRef', 'cursor']);
  const [state] = found.get('state') ?? [];
  return { ...text, ...(state === undefined ? {} : { state: state as TeamPullState }), ...limitParam(found) };
}

/**
 * 解析 `GET audit` 的查询串（`kind` 可以出现多次，`pullId`、`from`、`to`、`cursor`、`limit` 各至多一次）：别的参数即 `invalid`。
 * 取值的校验在 {@link pageTeamAudit} 里。
 *
 * @param params - 查询串
 * @returns 见 {@link TeamAuditQuery}
 * @throws {@link TeamCommitError} `invalid`（`details.field` 是出问题的参数名）
 *
 * @public
 */
export function parseTeamAuditQuery(params: URLSearchParams): TeamAuditQuery {
  const found = paramsOf(params, ['kind', 'pullId', 'from', 'to', 'cursor', 'limit'], ['kind']);
  const kinds = found.get('kind');
  return {
    ...textParams(found, ['pullId', 'from', 'to', 'cursor']),
    ...(kinds === undefined ? {} : { kinds: kinds as TeamAuditKind[] }),
    ...limitParam(found)
  };
}

/**
 * 解析 `GET pulls/:pullId/candidates/:candidateId` 的查询串（`cursor`、`limit`，各至多一次）：别的参数即 `invalid`。
 *
 * @param params - 查询串
 * @returns 见 {@link TeamCandidateChangeQuery}
 * @throws {@link TeamCommitError} `invalid`（`details.field` 是出问题的参数名）
 *
 * @public
 */
export function parseTeamCandidateChangeQuery(params: URLSearchParams): TeamCandidateChangeQuery {
  const found = paramsOf(params, ['cursor', 'limit']);
  return { ...textParams(found, ['cursor']), ...limitParam(found) };
}
