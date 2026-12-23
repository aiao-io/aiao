/**
 * US-334 真栈上的测试应用（`fixtures/extension.sql` 的表），Node 与 Edge Function 两个入口装同一份：
 * - 入口路径前缀之下照旧是不装扩展的命令入口（US-239 / US-321 / US-322 的真栈用例原样跑它）；
 * - `<前缀>/ext/...` 是装了 {@link stackExtension} 的命令入口，应用存储经 `pgTeamDatabase` 与平台共用一条连接；
 * - `<前缀>/ext/app/<命令>` 是应用自己的命令（`pgTeamTransaction` + `pgTeamStore`，按平台的锁顺序：团队行 → 成员行 → PR 行 → 引用 →
 *   应用的行），只在一次性栈的 docker 网络里，不验身份；`announce`（US-343）以命令入口的角色经平台的事件语句发应用类别 `notices`；
 *   `bound`（ADMIN-US-290 阶段 C 的平台后续 P2）在应用自己持有的事务里经 `pgTeamBoundDatabase` 一步步跑平台的上传；
 * - `<前缀>/push/...` 是打开了审核中推送当场重算（US-339 `regenerateOnPush`）的命令入口，装 {@link previewExtension}：上传重算了
 *   候选时记「有新版本」的通知与已批准的审核者，按分支延续的要求修改由它算成合并阻塞；
 * - `<前缀>/active-reviewers/...` 是不装扩展、打开了 `onlyActiveReviewersBlock`（US-322 的后续）的命令入口：失去审核权的审核者留下的
 *   要求修改不再阻塞。
 * `/ext` 的钩子只对应用标识以 `ext-` 开头的分区生效。
 */
import { demandCommit, TeamCommitError, type TeamCommitPartition } from '../../commit-protocol.js';
import type { TeamCandidate, TeamPull } from '../../pull-protocol.js';
import { canonicalJson, type TeamRecordDelta } from '../../pull-records.js';
import {
  parseTeamCommitUpload,
  pgCommitDatabase,
  pgTeamBoundDatabase,
  pgTeamDatabase,
  pgTeamStore,
  pgTeamTransaction,
  teamCommitHandlerFromEnv,
  teamEventStatement,
  teamExtensionError,
  TeamExtensionFault,
  uploadTeamCommits,
  type TeamAppMode,
  type TeamCommandEffects,
  type TeamCommandEvent,
  type TeamCommandHookContext,
  type TeamCommitRequestHandler,
  type TeamPullHookContext,
  type TeamServerExtension,
  type TeamSqlExecutor,
  type TeamSqlPool
} from '../../server.js';

/** 测试应用在一个事务里的存储：同一条连接上读写 `rx_team_ext_test`；读模式拿到的是只读的执行器。 */
export class ExtTx {
  readonly sql: TeamSqlExecutor;
  readonly mode: TeamAppMode;

  constructor(sql: TeamSqlExecutor, mode: TeamAppMode) {
    this.sql = sql;
    this.mode = mode;
  }

  async branch(partition: TeamCommitPartition, ref: string): Promise<{ owner: string; pastOwners: string[] } | null> {
    const { rows } = await this.sql.query(
      'SELECT owner, past_owners FROM rx_team_ext_test.branches WHERE team_id = $1 AND app_id = $2 AND ref = $3',
      [partition.teamId, partition.appId, ref]
    );
    const [row] = rows;
    return row ? { owner: String(row['owner']), pastOwners: (row['past_owners'] as string[]).map(String) } : null;
  }

  async register(partition: TeamCommitPartition, ref: string, owner: string): Promise<void> {
    await this.sql.query(
      'INSERT INTO rx_team_ext_test.branches (team_id, app_id, ref, owner) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [partition.teamId, partition.appId, ref, owner]
    );
  }

  async flagged(partition: TeamCommitPartition, name: string): Promise<boolean> {
    const { rows } = await this.sql.query(
      'SELECT EXISTS (SELECT 1 FROM rx_team_ext_test.flags WHERE team_id = $1 AND app_id = $2 AND name = $3) AS on',
      [partition.teamId, partition.appId, name]
    );
    return rows[0]?.['on'] === true;
  }

  async unresolved(partition: TeamCommitPartition, pullId: string): Promise<number> {
    const { rows } = await this.sql.query(
      `SELECT count(*)::int AS n FROM rx_team_ext_test.threads
       WHERE team_id = $1 AND app_id = $2 AND pull_id = $3 AND NOT resolved`,
      [partition.teamId, partition.appId, pullId]
    );
    return Number(rows[0]?.['n'] ?? 0);
  }

  async notice(
    partition: TeamCommitPartition,
    pullId: string,
    ref: string | null,
    command: string,
    operationId: string
  ) {
    await this.sql.query(
      `INSERT INTO rx_team_ext_test.notices (team_id, app_id, pull_id, ref, command, operation_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [partition.teamId, partition.appId, pullId, ref, command, operationId]
    );
  }

  async audit(
    partition: TeamCommitPartition,
    command: string,
    operationId: string,
    actor: string,
    detail: string | null
  ) {
    await this.sql.query(
      `INSERT INTO rx_team_ext_test.audit (team_id, app_id, command, operation_id, actor, detail)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [partition.teamId, partition.appId, command, operationId, actor, detail]
    );
  }

  /** 调测试应用的函数：publish（ZA999）、odd（ZA998）、retry（40001）。 */
  async call(name: 'publish' | 'odd' | 'retry', partition: TeamCommitPartition): Promise<void> {
    const args = name === 'publish' ? '$1, $2' : '';
    const values = name === 'publish' ? [partition.teamId, partition.appId] : [];
    await this.sql.query(`SELECT rx_team_ext_test.${name}(${args})`, values);
  }

  /** 同一行插两次：撞上唯一约束（SQLSTATE 23505，schema 是 rx_team_ext_test）。 */
  async insertTwice(table: 'catalog' | 'tags', partition: TeamCommitPartition): Promise<void> {
    const column = table === 'catalog' ? 'item' : 'tag';
    for (let round = 0; round < 2; round++)
      await this.sql.query(
        `INSERT INTO rx_team_ext_test.${table} (team_id, app_id, ${column}) VALUES ($1, $2, 'dup')`,
        [partition.teamId, partition.appId]
      );
  }

  /** 在只读的执行器上写：应被拒，不发给数据库。 */
  async sneak(partition: TeamCommitPartition): Promise<void> {
    await this.audit(partition, 'sneak', 'sneak', 'sneak', null);
  }

  /** 在只读的执行器上加锁：应被拒。 */
  async lockRead(partition: TeamCommitPartition): Promise<void> {
    await this.sql.query('SELECT 1 FROM rx_team_ext_test.branches WHERE team_id = $1 AND app_id = $2 FOR UPDATE', [
      partition.teamId,
      partition.appId
    ]);
  }
}

/** 钩子只对应用标识以 `ext-` 开头的分区生效。 */
const active = (partition: TeamCommitPartition) => partition.appId.startsWith('ext-');

type CommandContext = TeamCommandHookContext<ExtTx>;

/** 上传之后：第一次推送登记所有者；来源上有打开着的 PR 时给它发通知（外键指向 PR 行）。 */
async function afterUpload(
  context: CommandContext,
  event: Extract<TeamCommandEvent, { command: 'upload' }>
): Promise<TeamCommandEffects> {
  const { app, partition, userId, operationId, reads } = context;
  const { ref } = event.input;
  await app.audit(partition, 'upload', operationId, userId, String(event.fresh.length));
  if (event.previous === null && (await app.branch(partition, ref)) === null)
    await app.register(partition, ref, userId);
  const open = await reads.openPullOf(partition, ref);
  if (open !== null) await app.notice(partition, open.pullId, ref, 'upload', operationId);
  return { output: { owner: (await app.branch(partition, ref))?.owner ?? null, fresh: event.fresh.length } };
}

/** 合并之后按开关出错：每种错误各验一条映射规则。 */
const mergeFailures: readonly [string, (app: ExtTx, partition: TeamCommitPartition) => Promise<void>][] = [
  ['za999', (app, partition) => app.call('publish', partition)],
  ['odd', (app, partition) => app.call('odd', partition)],
  ['retry', (app, partition) => app.call('retry', partition)],
  ['catalog_dup', (app, partition) => app.insertTwice('catalog', partition)],
  ['tag_dup', (app, partition) => app.insertTwice('tags', partition)],
  [
    'reserved',
    async () => {
      throw new TeamCommitError('unavailable', '扩展不能用平台保留的错误码', { problem: 'ext:reserved' });
    }
  ]
];

/**
 * 开关 `candidate_delta`：钩子读到的候选增量（`readCandidateDelta`，ADMIN-US-290 E2 的平台后续 P-E3）与事件带的那一份逐项对账，结论
 * （`same` / `differs`，带改动的条数）记一行审计。
 */
async function auditDelta(context: CommandContext, candidate: TeamCandidate, delta: TeamRecordDelta): Promise<void> {
  const { app, partition, userId, operationId, reads } = context;
  if (!(await app.flagged(partition, 'candidate_delta'))) return;
  const read = await reads.readCandidateDelta(partition, candidate.pullId, candidate.candidateId);
  const verdict = canonicalJson(read) === canonicalJson(delta) ? 'same' : 'differs';
  const sizes = [read.inserts, read.updates, read.deletes].map(records => records.length);
  await app.audit(partition, 'candidate_delta', operationId, userId, `${verdict}:${sizes.join('/')}`);
}

/** 合并之后：记下本事务里平台刚推进的主干头（同一个事务、同一条连接），再按开关出错。 */
async function afterMerge(
  context: CommandContext,
  event: Extract<TeamCommandEvent, { command: 'merge' }>
): Promise<void> {
  const { app, partition, userId, operationId, reads } = context;
  await app.audit(partition, 'merge', operationId, userId, await reads.readHead(partition, event.result.trunk));
  await auditDelta(context, event.candidate, event.delta);
  for (const [flag, failure] of mergeFailures) if (await app.flagged(partition, flag)) await failure(app, partition);
}

/** 每条写命令记一条审计；建 PR 发通知（外键指向刚插入的 PR）、交回登记号与额外的通知，开关打开时写完再抛错。 */
async function afterCommand(context: CommandContext, event: TeamCommandEvent): Promise<TeamCommandEffects | void> {
  const { app, partition, userId, operationId } = context;
  if (event.command === 'upload') return afterUpload(context, event);
  if (event.command === 'merge') return afterMerge(context, event);
  await app.audit(partition, event.command, operationId, userId, null);
  if (event.command === 'candidate') await auditDelta(context, event.result, event.delta);
  if (event.command !== 'create') return undefined;
  const { pullId } = event.result;
  await app.notice(partition, pullId, null, 'create', operationId);
  if (await app.flagged(partition, 'throw_after_create'))
    throw teamExtensionError('state', 'ext:create_refused', '写完之后拒绝', { pullId });
  return { output: { ticket: event.input.meta?.['ticket'] ?? null }, announce: { kinds: ['notices'], ids: [pullId] } };
}

const fieldOf = (error: unknown, field: string): unknown =>
  typeof error === 'object' && error !== null ? Reflect.get(error, field) : undefined;

/**
 * 测试应用的扩展：分支只有所有者能推送（主干除外）；建 PR 要带 `meta.ticket`；掌舵人是分支的现任所有者，前任所有者回避；
 * 未解决的必需线程阻塞合并；重放上传要仍是所有者；`mapError` 把 ZA999 映射成 conflict、目录的唯一索引映射成 transient
 * （也试图把 40001 映射成 conflict——平台的可重试错误扩展改不了）。开关 `read_write` / `lock_read` 让检查与推导在只读的执行器上
 * 写入或加锁。命令的 `meta.pullRevision` 给了时要等于目标 PR 此刻的修订号，开关 `command_write` 让这项检查在只读的执行器上写入
 * （ADMIN-US-290 E2 的平台后续 P-E2）。合并提交的说明是 Admin 的写法 `Merge <标题>`（ADMIN-US-290 阶段 C 的平台后续 P3；这个钩子拿不到分区，`/ext` 之下的
 * 合并都用它）。
 */
export const stackExtension: TeamServerExtension<ExtTx> = {
  beforeUpload: async ({ app, partition, userId, command, trunk }) => {
    if (!active(partition) || command.ref === trunk) return;
    if (await app.flagged(partition, 'read_write')) await app.sneak(partition);
    const branch = await app.branch(partition, command.ref);
    if (branch !== null && branch.owner !== userId)
      throw teamExtensionError('forbidden', 'ext:not_branch_owner', '只有分支的所有者能推送', {
        ref: command.ref,
        owner: branch.owner
      });
  },
  beforePullCommand: async ({ app, partition }, { input, pull }) => {
    if (!active(partition)) return;
    if (await app.flagged(partition, 'command_write')) await app.sneak(partition);
    const expected = fieldOf(input['meta'], 'pullRevision');
    if (expected !== undefined && expected !== pull?.revision)
      throw teamExtensionError('conflict', 'ext:pull_revision', '页面已经过期', { revision: pull?.revision ?? null });
  },
  beforeOpenPull: async ({ partition }, opening) => {
    if (active(partition) && opening.kind === 'create' && typeof opening.meta?.['ticket'] !== 'string')
      throw teamExtensionError('invalid', 'ext:ticket_required', '建 PR 要带登记号');
  },
  pullSteward: async ({ app, partition }, pull) => {
    if (!active(partition)) return pull.authorId;
    if (await app.flagged(partition, 'lock_read')) await app.lockRead(partition);
    return (await app.branch(partition, pull.sourceRef))?.owner ?? pull.authorId;
  },
  excludedReviewers: async ({ app, partition }, pull) =>
    active(partition) ? ((await app.branch(partition, pull.sourceRef))?.pastOwners ?? []) : [],
  mergeBlockers: async ({ app, partition }, pull) => {
    if (!active(partition)) return [];
    const count = await app.unresolved(partition, pull.pullId);
    return count > 0 ? [{ reason: 'ext:required_threads', details: { count } }] : [];
  },
  beforeReplay: async ({ app, partition, userId }, replay) => {
    if (!active(partition) || replay.command !== 'upload') return;
    const branch = await app.branch(partition, replay.input.ref);
    if (branch !== null && branch.owner !== userId)
      throw teamExtensionError('forbidden', 'ext:not_branch_owner', '分支已经转给别人', { ref: replay.input.ref });
  },
  afterCommand: async (context, event) => (active(context.partition) ? afterCommand(context, event) : undefined),
  mapError: error => {
    const code = fieldOf(error, 'code');
    if (code === 'ZA999' || code === '40001')
      return teamExtensionError('conflict', 'ext:catalog_conflict', '目录里已有这个编号', {
        detail: String(fieldOf(error, 'detail') ?? '')
      });
    return code === '23505' && fieldOf(error, 'constraint') === 'catalog_item_unique' ? 'transient' : null;
  },
  mergeMessage: pull => `Merge ${pull.title}`
};

/** 同一来源上别的 PR（含已关闭的）里仍生效的要求修改：按记录顺序，要求修改成为阻塞者，本人的批准或针对他的撤销解除。 */
async function branchChangesRequested(context: TeamPullHookContext<ExtTx>, pull: TeamPull): Promise<string[]> {
  const { reads, partition } = context;
  const others = (await reads.listPulls(partition, 100)).filter(
    other => other.sourceRef === pull.sourceRef && other.pullId !== pull.pullId
  );
  const blocking: string[] = [];
  for (const other of others) {
    const active = new Set<string>();
    for (const review of await reads.readReviews(partition, other.pullId)) {
      if (review.verdict === 'request_changes') active.add(review.reviewerId);
      else active.delete(review.dismissedReviewerId ?? review.reviewerId);
    }
    blocking.push(...active);
  }
  return blocking;
}

/**
 * US-339 的测试应用（`/push` 之下，命令入口打开了 `regenerateOnPush`）：上传重算了候选时给 PR 记一条「有新版本」的通知（外键指向
 * PR 行，与上传同一个事务），审计记下已批准的审核者；上传带 `meta.fail` 时写完再拒绝，验重算随上传一起回滚。按分支延续的要求修改
 * （Admin C12）算成合并阻塞 `ext:branch_changes_requested`。
 */
export const previewExtension: TeamServerExtension<ExtTx> = {
  mergeBlockers: async (context, pull) => {
    const reviewers = await branchChangesRequested(context, pull);
    return reviewers.length > 0 ? [{ reason: 'ext:branch_changes_requested', details: { reviewers } }] : [];
  },
  afterCommand: async ({ app, partition, userId, operationId }, event) => {
    if (event.command !== 'upload' || event.regenerated === undefined) return;
    const { pull, approvedBy } = event.regenerated;
    await app.notice(partition, pull.pullId, event.input.ref, 'new_version', operationId);
    await app.audit(partition, 'new_version', operationId, userId, approvedBy.join(','));
    if (event.input.meta?.['fail'] === true)
      throw teamExtensionError('state', 'ext:push_refused', '写完之后拒绝', { pullId: pull.pullId });
  }
};

/** 应用自己的命令的请求体。 */
interface AppCommand {
  readonly teamId: string;
  readonly appId: string;
  readonly userId: string;
  readonly pullId?: string;
  readonly threadId?: string;
  readonly ref?: string;
}

/**
 * 应用自己的命令（设计 I5）：先锁团队行、读调用者（成员行 FOR SHARE），再锁 PR 行或引用，最后改应用的行。
 * - `resolve_thread`：解决一条必需线程（它是合并阻塞的输入，所以锁团队行）；
 * - `archive`：归档一条分支（它是上传检查的输入，所以另锁这条分支的引用）。
 */
async function appCommand(pool: TeamSqlPool, action: string, body: AppCommand): Promise<unknown> {
  if (action === 'announce') return announce(pool, body);
  if (action === 'bound') return boundCommand(pool, body as BoundCommand);
  const partition = { teamId: body.teamId, appId: body.appId };
  return pgTeamTransaction(pool, {}, async client => {
    const store = pgTeamStore(client);
    demandCommit(await store.lockTeam(body.teamId), 'forbidden', '团队不存在');
    demandCommit((await store.members(body.teamId, [body.userId])).length === 1, 'forbidden', '不是团队的有效成员');
    const target = action === 'resolve_thread' ? (body.threadId ?? '') : (body.ref ?? '');
    if (action === 'resolve_thread') await store.readPull(partition, body.pullId ?? '', true);
    else await store.lockRef(partition, target);
    const statement =
      action === 'resolve_thread' ?
        'UPDATE rx_team_ext_test.threads SET resolved = true WHERE team_id = $1 AND app_id = $2 AND thread_id = $3'
      : 'UPDATE rx_team_ext_test.branches SET archived = true WHERE team_id = $1 AND app_id = $2 AND ref = $3';
    const { rowCount } = await client.query(statement, [body.teamId, body.appId, target]);
    return { ok: true, rows: rowCount };
  });
}

/** `bound` 的请求体：两次上传的请求体原样带来（同一个分区）。 */
interface BoundCommand extends AppCommand {
  readonly refused: unknown;
  readonly sneaked: unknown;
}

/** `bound` 里平台写完提交与引用之后拒绝的扩展：先写一行应用审计，再拒绝。 */
const refusingExtension: TeamServerExtension<ExtTx> = {
  afterCommand: async ({ app, partition, userId, operationId }) => {
    await app.audit(partition, 'bound-2', operationId, userId, null);
    throw teamExtensionError('state', 'ext:bound_refused', '平台写完之后拒绝');
  }
};

/** `bound` 里在只读的应用存储上写入的扩展。 */
const sneakingExtension: TeamServerExtension<ExtTx> = {
  beforeUpload: async ({ app, partition }) => app.sneak(partition)
};

/** 一步的结论：成功为 `ok`；失败交出错误码与问题、扩展的编程错误交出钩子、SQL 错误交出 SQLSTATE。 */
function stepOf(work: Promise<unknown>): Promise<Record<string, unknown>> {
  return work.then(
    () => ({ ok: true }),
    (error: unknown) => {
      if (error instanceof TeamCommitError) return { code: error.code, problem: error.details['problem'] ?? null };
      if (error instanceof TeamExtensionFault) return { fault: error.hook };
      return { sqlstate: fieldOf(error, 'code') ?? null };
    }
  );
}

/**
 * ADMIN-US-290 阶段 C 的平台后续 P2：应用自己持有事务（`pgTeamTransaction`），平台的命令经 `pgTeamBoundDatabase` 在这个事务里一步步
 * 执行。一个事务里依次：
 * 1. 应用写一行审计 `bound-1`；
 * 2. 上传：平台写了提交与引用，扩展的 `afterCommand` 写审计 `bound-2` 之后拒绝；
 * 3. 一条出错的 SQL（除以零）；
 * 4. 上传：`beforeUpload` 在只读的应用存储上写入；
 * 5. 应用写审计 `bound-5`，再读这个分区的主干头；
 * 然后提交，交回每一步的结论。失败的步骤什么都不留、外层事务照常可用，库里只剩 `bound-1` 与 `bound-5`。
 */
async function boundCommand(pool: TeamSqlPool, body: BoundCommand): Promise<unknown> {
  const partition = { teamId: body.teamId, appId: body.appId };
  return pgTeamTransaction(pool, {}, async client => {
    const bound = pgTeamBoundDatabase(client, (sql, mode) => new ExtTx(sql, mode));
    const audit = (name: string) =>
      bound.transaction((_store, app) => app.write().audit(partition, name, 'bound', body.userId, null));
    const upload = (request: unknown, extension: TeamServerExtension<ExtTx>) =>
      uploadTeamCommits(bound, body.userId, parseTeamCommitUpload(partition, request), { extension });
    await audit('bound-1');
    const refused = await stepOf(upload(body.refused, refusingExtension));
    const broken = await stepOf(bound.transaction((_store, app) => app.write().sql.query('SELECT 1 / 0')));
    const sneaked = await stepOf(upload(body.sneaked, sneakingExtension));
    await audit('bound-5');
    const head = await pgTeamStore(client).readHead(partition, 'main');
    return { refused, broken, sneaked, head };
  });
}

/**
 * 应用自己的事件（US-343）：命令入口的角色（`rx_team_commands` 的成员）在自己的事务里经平台的事件语句（`teamEventStatement`，
 * 即 `public.rx_team_broadcast()`）发应用类别 `notices`，标识是请求里的用户；提交才发。
 */
async function announce(pool: TeamSqlPool, body: AppCommand): Promise<unknown> {
  return pgTeamTransaction(pool, {}, async client => {
    const statement = teamEventStatement({
      teamId: body.teamId,
      event: 'changed',
      revision: 1,
      kinds: ['notices'],
      ids: [body.userId]
    });
    await client.query(statement.text, statement.values);
    return { ok: true };
  });
}

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

/**
 * 应用命令的 HTTP 包装：平台错误交出错误码与细节（并发用例据此确认不是死锁）；别的错误只回 `internal` 与空细节，
 * 原文与堆栈写进入口容器的日志（不经响应交给客户端，CodeQL js/stack-trace-exposure）。
 */
async function appResponse(pool: TeamSqlPool, action: string, request: Request): Promise<Response> {
  try {
    return json(await appCommand(pool, action, (await request.json()) as AppCommand), 200);
  } catch (error) {
    if (!(error instanceof TeamCommitError)) {
      console.error(`[stack-extension] 应用命令 ${action} 的内部错误`, error);
      return json({ error: 'internal', details: {} }, 500);
    }
    return json({ error: error.code, details: error.details }, error.code === 'unavailable' ? 503 : 500);
  }
}

/**
 * 两个入口共用的处理函数：前缀之下是不装扩展的命令入口，`<前缀>/ext` 之下是装了测试应用的命令入口与应用命令，`<前缀>/push` 之下是
 * 打开了审核中推送的命令入口（US-339），`<前缀>/active-reviewers` 之下是只让此刻还能审核的人的要求修改阻塞的命令入口（US-322 的后续）。
 *
 * @param env - 部署环境
 * @param pool - 连接池
 * @param entry - 入口名
 * @param basePath - 入口的路径前缀
 */
export function stackHandler(
  env: Readonly<Record<string, string | undefined>>,
  pool: TeamSqlPool,
  entry: 'node' | 'edge',
  basePath: string
): TeamCommitRequestHandler {
  const plain = teamCommitHandlerFromEnv(env, { database: pgCommitDatabase(pool), entry, basePath });
  const extended = teamCommitHandlerFromEnv(env, {
    database: pgTeamDatabase(pool, {}, (sql, mode) => new ExtTx(sql, mode)),
    extension: stackExtension,
    entry,
    basePath: `${basePath}/ext`
  });
  const pushed = teamCommitHandlerFromEnv(env, {
    database: pgTeamDatabase(pool, {}, (sql, mode) => new ExtTx(sql, mode)),
    extension: previewExtension,
    entry,
    basePath: `${basePath}/push`,
    regenerateOnPush: true
  });
  const lapsing = teamCommitHandlerFromEnv(env, {
    database: pgCommitDatabase(pool),
    entry,
    basePath: `${basePath}/active-reviewers`,
    onlyActiveReviewersBlock: true
  });
  return request => {
    const { pathname } = new URL(request.url);
    const action = pathname.startsWith(`${basePath}/ext/app/`) ? pathname.slice(`${basePath}/ext/app/`.length) : null;
    if (action !== null && request.method === 'POST') return appResponse(pool, action, request);
    if (pathname.startsWith(`${basePath}/push/`)) return pushed(request);
    if (pathname.startsWith(`${basePath}/active-reviewers/`)) return lapsing(request);
    return pathname.startsWith(`${basePath}/ext/`) ? extended(request) : plain(request);
  };
}
