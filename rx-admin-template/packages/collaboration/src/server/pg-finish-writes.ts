/**
 * @fileoverview 收尾要写的 Admin 行在 PostgreSQL 上合成一条语句（ADMIN-US-290 阶段 E2，判据 C24）：写下的与 `team-finish-writes.ts` 的
 * `writeInSteps()` 相同，一次往返。
 *
 * 取锁的先后不变（X28）：每一段写在一个公共表达式里，段与段接成一串——后一段的条件要数前一段写下了几行，前一段因此先执行完；版本行在最后，前面
 * 各段都写下了应有的行数才去锁它。行锁等到之后按最新的行计算（订阅者、讨论的修订号、份额与版本行都写成对这一行的运算），与分开写时相同。
 *
 * 「用量接近上限」由版本行累加之后的值判定：没有越过那两条线（绝大多数命令）就在同一条语句里广播；越过了，或配额在读过之后被部署改了（两条线
 * 已经不作数），先不广播，由收尾按 {@link WrittenRow} 的用量与配额判定要不要写通知，再广播一次。
 */
import type { TeamCommitPartition } from '@aiao/rx-plugin-team/server';
import type { QuotaOverride } from '../model.js';
import { auditInsert, auditRows, noticeInsert, noticeRows } from './pg-workspace.js';
import type { FinishWrites } from './team-finish-writes.js';

/** 语句读回的一行：版本行累加之后的值；前面有一段没写够、或累加越过配额时版本行没有改，这几项都是 `null`。 */
export interface WrittenRow {
  /** 各段写下的行数，按 {@link FinishStatement.expected} 的名字 */
  readonly written: Readonly<Record<string, number>>;
  readonly revision: string | null;
  readonly versions: string | null;
  readonly storage: string | null;
  /** 要另判越没越过「接近上限」的线（见文件说明）：还没有广播 */
  readonly crossed: boolean;
  /** 工作台此刻的配额；没有累加用量时不读，为 `null` */
  readonly quota: QuotaOverride | null;
}

/** 拼好的语句：文本、参数与各段应当写下的行数。 */
export interface FinishStatement {
  readonly sql: string;
  readonly params: readonly unknown[];
  readonly expected: Readonly<Record<string, number>>;
}

/** 语句的一段：公共表达式的名字、应当写下的行数与语句；`after` 是接在它的条件里的「前一段写够了」。 */
interface Part {
  readonly name: string;
  readonly expected: number;
  readonly sql: (after: string) => string;
}

/** 收集参数，交回它在语句里的写法。 */
type Param = (value: unknown) => string;

/** 新预览与新审核的附表，一行一段：列与 `putCandidateMeta()`、`putReviewMeta()` 写的相同。 */
function fresh(param: Param, { previews, reviews }: Pick<FinishWrites, 'previews' | 'reviews'>): Part[] {
  const json = (value: unknown) => `${param(JSON.stringify(value))}::jsonb`;
  const text = (value: string | null) => `${param(value)}::text`;
  const number = (value: number) => `${param(value)}::bigint`;
  const row = (name: string, table: string, columns: string, values: readonly string[]): Part => ({
    name,
    expected: 1,
    sql: after =>
      `INSERT INTO ${table} (team_id, app_id, ${columns}) SELECT $1, $2, ${values.join(', ')} WHERE true${after}`
  });
  return [
    ...previews.map(({ candidateId, meta }, index) =>
      row(
        `previewed_${index}`,
        'admin_private.candidate_meta',
        'candidate_id, resolutions, conflicts, checks, changes, overrides',
        [text(candidateId), ...[meta.resolutions, meta.conflicts, meta.checks, meta.changes, meta.overrides].map(json)]
      )
    ),
    ...reviews.map(({ pullId, seq, meta }, index) =>
      row(`review_${index}`, 'admin_private.review_meta', 'pull_id, seq, id, source, revision, stage_id', [
        text(pullId),
        number(seq),
        text(meta.id),
        text(meta.source),
        number(meta.revision),
        text(meta.stageId)
      ])
    )
  ];
}

/** 订阅者：先按标识的顺序锁行，等到之后接在最新的一行后面，已经订阅的不重复。 */
function subscribers(param: Param, rows: FinishWrites['subscribers']): Part {
  const added = param(JSON.stringify(rows.map(({ pullId, userIds }) => ({ pull_id: pullId, user_ids: userIds }))));
  return {
    name: 'subscribed',
    expected: rows.length,
    sql: after => `UPDATE admin_private.pull_meta AS m SET subscribers = m.subscribers || ARRAY(
      SELECT u.id FROM jsonb_array_elements_text(x.user_ids) WITH ORDINALITY AS u(id, n)
      WHERE u.id <> ALL (m.subscribers) ORDER BY u.n)
    FROM (SELECT l.pull_id, r.user_ids FROM admin_private.pull_meta l
      JOIN jsonb_to_recordset(${added}::jsonb) AS r(pull_id text, user_ids jsonb) ON r.pull_id = l.pull_id
      WHERE l.team_id = $1 AND l.app_id = $2 ORDER BY l.pull_id FOR UPDATE OF l) AS x
    WHERE m.team_id = $1 AND m.app_id = $2 AND m.pull_id = x.pull_id${after}`
  };
}

function reopened(param: Param, ids: readonly string[]): Part {
  const threads = param([...ids]);
  return {
    name: 'reopened',
    expected: ids.length,
    sql: after => `UPDATE admin_private.threads SET resolved = false, revision = revision + 1
    WHERE team_id = $1 AND app_id = $2 AND id = ANY (${threads}::text[])${after}`
  };
}

/** 写入者的分支用量：还没有份额行时按 0 计，累加之后超过份额时不写（同 `addUsage()`）。 */
function share(param: Param, { members, cap }: FinishWrites['accrued']): Part[] {
  const mostVersions = `${param(cap?.memberVersions ?? null)}::bigint`;
  const mostBytes = `${param(cap?.memberBytes ?? null)}::bigint`;
  const within = (versions: string, bytes: string) =>
    `(${mostVersions} IS NULL OR ${versions} <= ${mostVersions}) AND (${mostBytes} IS NULL OR ${bytes} <= ${mostBytes})`;
  return Object.entries(members).map(([userId, usage], index) => {
    const versions = `${param(usage.versions)}::bigint`;
    const bytes = `${param(usage.bytes)}::bigint`;
    const user = `${param(userId)}::text`;
    return {
      name: `shared_${index}`,
      expected: 1,
      sql: after => `INSERT INTO admin_private.member_usage AS u (team_id, app_id, user_id, branch_versions, branch_bytes)
    SELECT $1, $2, ${user}, ${versions}, ${bytes} WHERE ${within(versions, bytes)}${after}
    ON CONFLICT (team_id, app_id, user_id) DO UPDATE
      SET branch_versions = u.branch_versions + ${versions}, branch_bytes = u.branch_bytes + ${bytes}
      WHERE ${within(`u.branch_versions + ${versions}`, `u.branch_bytes + ${bytes}`)}`
    };
  });
}

/** 这条命令要写的各段，按取锁的先后。 */
function partsOf(param: Param, writes: FinishWrites): Part[] {
  const parts = fresh(param, writes);
  if (writes.subscribers.length > 0) parts.push(subscribers(param, writes.subscribers));
  if (writes.reopened.length > 0) parts.push(reopened(param, writes.reopened));
  if (writes.notices.length > 0) {
    const rows = param(JSON.stringify(noticeRows(writes.notices)));
    parts.push({
      name: 'noticed',
      expected: writes.notices.length,
      sql: after => noticeInsert(rows, ` WHERE true${after}`)
    });
  }
  if (writes.audit.length > 0) {
    const rows = param(JSON.stringify(auditRows(writes.audit)));
    parts.push({ name: 'audited', expected: writes.audit.length, sql: after => auditInsert(rows, after) });
  }
  if (Object.keys(writes.accrued.members).length > 0) parts.push(...share(param, writes.accrued));
  return parts;
}

/** 累加越过「接近上限」的线：由低于变为不低于，两项各看各的；配额同读过的不一样时也要另判。没有累加用量为 `null`。 */
function crossing(param: Param, { accrued, nearAt, quota }: FinishWrites): string | null {
  const over = (column: string, added: number, line: number) => {
    if (added === 0) return [];
    const at = `${param(line)}::double precision`;
    return [`(version.${column} - ${param(added)}::bigint < ${at} AND version.${column} >= ${at})`];
  };
  const lines = [
    ...over('mainline_versions', accrued.versions, nearAt.versions),
    ...over('storage_bytes', accrued.storage, nearAt.storage)
  ];
  if (lines.length === 0) return null;
  const known = [quota.versions, quota.storage].map(value => `${param(value)}::bigint`);
  return [...lines, `(quota.versions, quota.storage) IS DISTINCT FROM (${known.join(', ')})`].join(' OR ');
}

/**
 * 拼收尾的一条语句，见文件说明。
 *
 * @param partition - 分区
 * @param writes - 要写的行
 * @returns 语句，读回 {@link WrittenRow}
 */
export function finishStatement({ teamId, appId }: TeamCommitPartition, writes: FinishWrites): FinishStatement {
  const params: unknown[] = [teamId, appId];
  const param: Param = value => `$${params.push(value)}`;
  const parts = partsOf(param, writes);
  // 每一段只等前一段：一串接下来，最后的版本行等到了全部
  const waits = parts.map(({ name, expected }) => ` AND (SELECT count(*) FROM ${name}) = ${expected}`);
  const tables = parts.map(({ name, sql }, index) => `${name} AS (${sql(waits[index - 1] ?? '')} RETURNING 1)`);
  const { versions, storage, cap } = writes.accrued;
  const added = `${param(storage)}::bigint`;
  const most = `${param(cap?.storage ?? null)}::bigint`;
  tables.push(`version AS (UPDATE public.admin_workspace_versions SET revision = revision + 1,
      audit_count = audit_count + ${param(writes.audit.length)}, mainline_versions = mainline_versions + ${param(versions)},
      storage_bytes = storage_bytes + ${added}
    WHERE team_id = $1 AND app_id = $2 AND (${most} IS NULL OR storage_bytes + ${added} <= ${most})${waits.at(-1) ?? ''}
    RETURNING revision, mainline_versions, storage_bytes)`);
  const crossed = crossing(param, writes);
  if (crossed !== null)
    tables.push(`quota AS (SELECT quota_versions AS versions, quota_storage AS storage
    FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2)`);
  const written = parts.map(({ name }) => `'${name}', (SELECT count(*) FROM ${name})`);
  const signal = `${param(JSON.stringify(writes.signal([])))}::jsonb`;
  return {
    params,
    expected: Object.fromEntries(parts.map(({ name, expected }) => [name, expected])),
    sql: `WITH ${tables.join(',\n  ')},
  settled AS (SELECT version.*, ${crossed ?? 'false'} AS crossed FROM version${crossed === null ? '' : ', quota'})
SELECT json_build_object(${written.join(', ')}) AS written, settled.revision, settled.mainline_versions AS versions,
  settled.storage_bytes AS storage, coalesce(settled.crossed, false) AS crossed,
  ${crossed === null ? 'NULL::json' : '(SELECT row_to_json(quota) FROM quota)'} AS quota,
  (SELECT admin_private.broadcast($1, $2, jsonb_build_object('revision', s.revision) || ${signal})::text
    FROM settled s WHERE NOT s.crossed) AS sent
FROM (SELECT 1) AS one LEFT JOIN settled ON true`
  };
}
