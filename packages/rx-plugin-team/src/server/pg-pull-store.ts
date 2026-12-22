/**
 * @fileoverview 数据 PR 在 PostgreSQL 上的存储（US-322）：表与函数见参考 SQL `sql/07-pulls.sql`。在提交交换的存储之上
 * 加工作台、主干内容、PR、候选、审核、审计与回执；对外的 {@link pgCommitDatabase} 交出的就是这一份（提交交换与数据 PR 共用）。
 *
 * @remarks
 * 团队行与成员行经定义者函数 `rx_team.pull_lock()` / `rx_team.pull_members()` 锁（命令入口的角色对团队表与成员表没有权限），
 * 团队频道的通知经 `rx_team.pull_event()`。其余语句直接读写 `rx_team` 的表，角色只有它们需要的最小权限。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { TeamCommitPartition } from '../commit-protocol.js';
import { teamUniqueProbesOf, teamUniqueValueOf } from '../pull-checks.js';
import type {
  TeamAutoMerge,
  TeamCandidate,
  TeamPull,
  TeamPullState,
  TeamRecordKey,
  TeamReview,
  TeamReviewVerdict,
  TeamSchemaField,
  TeamSchemaManifest
} from '../pull-protocol.js';
import { canonicalJson, type TeamChangeUnit, type TeamRecord } from '../pull-records.js';
import type { TeamMemberState } from '../pull-rules.js';
import type { TeamAuditKind, TeamAuditRecord } from '../read-protocol.js';
import {
  PgCommitStore,
  pgTeamTransaction,
  readOnlySql,
  translated,
  type PgCommitDatabaseOptions,
  type TeamSqlExecutor,
  type TeamSqlPool
} from './pg-commit-store.js';
import type {
  TeamAppMode,
  TeamAuditEntry,
  TeamAuditFilter,
  TeamChainCommit,
  TeamChainTo,
  TeamMainlineMerge,
  TeamPullCursor,
  TeamPullDatabase,
  TeamPullFilter,
  TeamPullStore,
  TeamPullStoredReceipt,
  TeamSquashRecord,
  TeamStoredWorkbench,
  TeamTaskChain
} from './pull-store.js';

/** 一次清理至多删多少条过期回执。 */
const sweepLimit = 100;

/**
 * 按字段的取值找记录时，至多几个取值按包含（`@>`）走 `records_fields` 索引，再多就按相等扫这个实体的行。
 *
 * @remarks
 * 命令入口的角色受行级安全约束，`@>` 又不防泄漏，规划器因此看不到 `fields` 的统计，每个取值都按命中百分之一的行估：取值到几十个它就
 * 认定整个实体都会命中，放弃索引改扫，并拿整组取值逐个对每一行做包含——耗时是改动数乘以实体的行数。按相等查时 PostgreSQL 把整组取值
 * 建成一张哈希表，每行只查一次，耗时与取值的个数几乎无关。
 */
const indexedValueLimit = 32;

type Row = Readonly<Record<string, unknown>>;

const isoOf = (value: unknown): string => new Date(value as string | Date).toISOString();
const textOrNull = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

/** 单元的 JSON 构造（与 `rx_team_commit_page()` 下发的形状一致）。 */
const unitsJson = `coalesce((SELECT jsonb_agg(jsonb_build_object('unitId', x.unit_id, 'transactionId', x.transaction_id,
    'namespace', x.namespace, 'entity', x.entity, 'entityId', x.entity_id, 'operation', x.operation,
    'patch', x.patch, 'inversePatch', x.inverse_patch, 'origin', x.origin) ORDER BY x.sequence)
  FROM rx_team.commit_changes x
  WHERE x.team_id = c.team_id AND x.app_id = c.app_id AND x.commit_id = c.commit_id), '[]'::jsonb)`;

const pullColumns = `pull_id, source_ref, title, author_id, state, revision, candidate_id, merge_commit_id, merged_by,
  created_at, updated_at, auto_merge_by, auto_merge_generation, auto_merge_source, auto_merge_at, description, draft`;

/** PR 行上的自动合并（US-338）：四列同在同缺（表上的约束保证），开启者为空即没开启。 */
function autoMergeOf(row: Row): TeamAutoMerge | null {
  const enabledBy = textOrNull(row['auto_merge_by']);
  if (enabledBy === null) return null;
  return {
    enabledBy,
    generation: Number(row['auto_merge_generation']),
    sourceHead: String(row['auto_merge_source']),
    enabledAt: isoOf(row['auto_merge_at'])
  };
}

/** PR 行上的描述与草稿（US-339）：空描述、不是草稿时不出现在 PR 上。 */
function lifecycleOf(row: Row): Pick<TeamPull, 'description' | 'draft'> {
  const description = textOrNull(row['description']) ?? '';
  return { ...(description === '' ? {} : { description }), ...(row['draft'] === true ? { draft: true } : {}) };
}

const pullOf = (row: Row): TeamPull => ({
  pullId: String(row['pull_id']),
  sourceRef: String(row['source_ref']),
  title: String(row['title']),
  authorId: String(row['author_id']),
  state: row['state'] as TeamPullState,
  ...lifecycleOf(row),
  revision: Number(row['revision']),
  candidateId: textOrNull(row['candidate_id']),
  mergeCommitId: textOrNull(row['merge_commit_id']),
  mergedBy: textOrNull(row['merged_by']),
  autoMerge: autoMergeOf(row),
  createdAt: isoOf(row['created_at']),
  updatedAt: isoOf(row['updated_at'])
});

/** 自动合并的四列参数（没开启时全为 `null`）。 */
const autoMergeValues = (pull: TeamPull) => [
  pull.autoMerge?.enabledBy ?? null,
  pull.autoMerge?.generation ?? null,
  pull.autoMerge?.sourceHead ?? null,
  pull.autoMerge?.enabledAt ?? null
];

const candidateOf = (row: Row): TeamCandidate => ({
  candidateId: String(row['candidate_id']),
  pullId: String(row['pull_id']),
  base: String(row['base']),
  source: String(row['source']),
  target: String(row['target']),
  resolutions: row['resolutions'] as TeamCandidate['resolutions'],
  conflicts: row['conflicts'] as TeamCandidate['conflicts'],
  summary: row['summary'] as TeamCandidate['summary'],
  digest: String(row['digest']),
  findings: row['findings'] as TeamCandidate['findings'],
  schemaVersion: Number(row['schema_version']),
  policyRevision: Number(row['policy_revision']),
  approvalBase: String(row['approval_base']),
  sourceAuthors: (row['source_authors'] as string[]).map(String),
  createdBy: String(row['created_by']),
  createdAt: isoOf(row['created_at'])
});

const reviewOf = (row: Row): TeamReview => ({
  seq: Number(row['seq']),
  reviewerId: String(row['reviewer_id']),
  verdict: row['verdict'] as TeamReviewVerdict,
  candidateId: textOrNull(row['candidate_id']),
  generation: Number(row['generation']),
  dismissedReviewerId: textOrNull(row['dismissed_reviewer_id']),
  reason: String(row['reason']),
  createdAt: isoOf(row['created_at'])
});

const auditOf = (row: Row): TeamAuditRecord => ({
  seq: Number(row['seq']),
  kind: row['kind'] as TeamAuditKind,
  pullId: textOrNull(row['pull_id']),
  candidateId: textOrNull(row['candidate_id']),
  commitId: textOrNull(row['commit_id']),
  actorId: String(row['actor_id']),
  details: row['details'] as Readonly<Record<string, unknown>>,
  createdAt: isoOf(row['created_at'])
});

const recordOf = (row: Row): TeamRecord => ({
  namespace: String(row['namespace']),
  entity: String(row['entity']),
  entityId: String(row['entity_id']),
  fields: row['fields'] as Record<string, unknown>
});

const commitOf = (row: Row): CommitExchangeRecord => ({
  commitId: String(row['commit_id']),
  parentIds: (row['parent_ids'] as string[]).map(String),
  kind: row['kind'] as CommitExchangeRecord['kind'],
  message: String(row['message']),
  authorId: textOrNull(row['author_id']),
  createdAt: new Date(row['created_at'] as string | Date),
  contentFingerprint: String(row['content_fingerprint']),
  units: row['units'] as TeamChangeUnit[]
});

const chainCommitOf = (row: Row): TeamChainCommit => ({
  commitId: String(row['commit_id']),
  parentIds: (row['parent_ids'] as string[]).map(String),
  authorId: textOrNull(row['author_id']),
  units: row['units'] as TeamChangeUnit[]
});

/** 记录位置拆成三列数组，配 `unnest` 用。 */
const columnsOf = (keys: readonly TeamRecordKey[]) => [
  keys.map(key => key.namespace),
  keys.map(key => key.entity),
  keys.map(key => key.entityId)
];

const heldKey = ({ teamId, appId }: TeamCommitPartition, pullId: string) => JSON.stringify([teamId, appId, pullId]);

/** 平台的一步里已经锁住的 PR 行：锁持有到事务结束，别人改不了，自己改过的由写入的语句交回。 */
class HeldPulls {
  readonly #rows = new Map<string, Row>();

  get(partition: TeamCommitPartition, pullId: string): Row | undefined {
    return this.#rows.get(heldKey(partition, pullId));
  }

  /** 记下锁住的一行；写入没有命中（`row` 为 `undefined`）时忘掉原来的。 */
  set(partition: TeamCommitPartition, pullId: string, row: Row | undefined): void {
    const key = heldKey(partition, pullId);
    if (row === undefined) this.#rows.delete(key);
    else this.#rows.set(key, row);
  }

  clear(): void {
    this.#rows.clear();
  }
}

/** 一批同一拍里发出的读：各次要读的，与按同样的先后交回的结果。 */
interface TickBatch<Wanted, Found> {
  readonly partition: TeamCommitPartition;
  readonly wanted: Wanted[];
  readonly found: Promise<readonly Found[]>;
}

/** 同一拍里对同一个分区发出的几次读合成一次：`read` 收到各次要读的，按同样的先后交回各次的结果。失败时每一次都得到那个错误。 */
class SameTick<Wanted, Found> {
  readonly #read: (partition: TeamCommitPartition, wanted: readonly Wanted[]) => Promise<readonly Found[]>;
  #open: TickBatch<Wanted, Found> | null = null;

  constructor(read: (partition: TeamCommitPartition, wanted: readonly Wanted[]) => Promise<readonly Found[]>) {
    this.#read = read;
  }

  async read(partition: TeamCommitPartition, wanted: Wanted): Promise<Found> {
    const batch = this.#batchOf(partition);
    const index = batch.wanted.push(wanted) - 1;
    return (await batch.found)[index];
  }

  /** 这一拍里同一个分区的那一批；没有就新开一批，到下一个微任务发出。 */
  #batchOf(partition: TeamCommitPartition): TickBatch<Wanted, Found> {
    const open = this.#open;
    if (open?.partition.teamId === partition.teamId && open.partition.appId === partition.appId) return open;
    const wanted: Wanted[] = [];
    const batch: TickBatch<Wanted, Found> = {
      partition,
      wanted,
      found: Promise.resolve().then(() => {
        if (this.#open === batch) this.#open = null;
        return this.#read(partition, wanted);
      })
    };
    this.#open = batch;
    return batch;
  }
}

/** 几个引用各自的头，没有的是 `null`；一条语句，因此出自同一个快照。 */
async function headsOf(
  client: TeamSqlExecutor,
  { teamId, appId }: TeamCommitPartition,
  wanted: readonly string[]
): Promise<readonly (string | null)[]> {
  const refs = [...new Set(wanted)];
  if (refs.length === 1) {
    const { rows } = await client.query(
      'SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
      [teamId, appId, refs[0]]
    );
    const head = rows.length === 0 ? null : String(rows[0]['head']);
    return wanted.map(() => head);
  }
  const { rows } = await client.query(
    'SELECT ref, head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = ANY ($3::text[])',
    [teamId, appId, refs]
  );
  const heads = new Map(rows.map(row => [String(row['ref']), String(row['head'])]));
  return wanted.map(ref => heads.get(ref) ?? null);
}

/** 一次按字段取值的查询（{@link TeamPullStore.findRecords}）。 */
interface RecordLookup {
  readonly entity: Pick<TeamRecordKey, 'namespace' | 'entity'>;
  readonly field: string;
  readonly values: readonly unknown[];
  readonly type: TeamSchemaField['type'] | undefined;
}

/**
 * 按字段取值查主干记录的条件，参数接在 `params` 后面。取值至多 {@link indexedValueLimit} 个时按包含查，再多就按相等查。给了取值类型（US-340）：
 * 布尔连同 0 / 1 一起查；有确定时刻的日期文本另按前后一天的日期前缀取候选（时区写法千变万化，按取值查不全）。前缀这一支走不到 fields 的索引，
 * 只扫这个实体的行，只有声明唯一的日期字段才走到。
 */
function lookupWhere(params: unknown[], { entity, field, values, type }: RecordLookup): string {
  const param = (value: unknown) => `$${params.push(value)}`;
  const { values: raw, days } = teamUniqueProbesOf(type, values);
  const contained = new Set(raw.map(value => JSON.stringify({ [field]: value })));
  const indexed = contained.size <= indexedValueLimit;
  const probes = indexed ? [...contained] : [...new Set(raw.map(value => JSON.stringify(value)))];
  const where = `team_id = $1 AND app_id = $2 AND namespace = ${param(entity.namespace)} AND entity = ${param(entity.entity)}`;
  const wanted = `ANY (${param(probes)}::jsonb[])`;
  if (indexed && days.length === 0) return `${where} AND fields @> ${wanted}`;
  const name = `${param(field)}::text`;
  const match = indexed ? `fields @> ${wanted}` : `fields -> ${name} = ${wanted}`;
  if (days.length === 0) return `${where} AND ${match}`;
  return `${where}
         AND (${match} OR left(fields ->> ${name}, 10) = ANY (${param(days)}::text[]))`;
}

/** 包含（@>）对数组与对象是部分匹配：按规范化（给了类型时先按类型归一）的 JSON 再筛一遍，只留取值相等的。 */
function matching(records: readonly TeamRecord[], { field, values, type }: RecordLookup): TeamRecord[] {
  const keyOf = (value: unknown) => canonicalJson(teamUniqueValueOf(type, value));
  const wanted = new Set(values.map(keyOf));
  return records.filter(record => wanted.has(keyOf(record.fields[field])));
}

/** 几次按字段取值的查询，一条语句：单独一次照原样，几次各是 `UNION ALL` 的一支，`n` 是第几次。 */
async function lookupsOf(
  client: TeamSqlExecutor,
  { teamId, appId }: TeamCommitPartition,
  lookups: readonly RecordLookup[]
): Promise<readonly TeamRecord[][]> {
  const params: unknown[] = [teamId, appId];
  const columns = 'namespace, entity, entity_id, fields';
  const wheres = lookups.map(lookup => lookupWhere(params, lookup));
  if (wheres.length === 1) {
    const { rows } = await client.query(`SELECT ${columns} FROM rx_team.records WHERE ${wheres[0]}`, params);
    return [matching(rows.map(recordOf), lookups[0])];
  }
  const { rows } = await client.query(
    wheres
      .map((where, n) => `SELECT ${n} AS n, ${columns} FROM rx_team.records WHERE ${where}`)
      .join('\n       UNION ALL '),
    params
  );
  const found = Map.groupBy(rows, row => Number(row['n']));
  return lookups.map((lookup, n) => matching((found.get(n) ?? []).map(recordOf), lookup));
}

/**
 * 一条连接上的团队存储：提交交换（父类）加数据 PR。平台自己的一步给 `held`：锁住过的 PR 行不再重读；应用自己拿的
 * （{@link pgTeamStore}）不给，它的事务里可能夹着应用自己的保存点，每次都发语句。
 */
class PgTeamStore extends PgCommitStore implements TeamPullStore {
  readonly #held: HeldPulls | null;
  /** 来源头与主干头这样一起读的，合成一条语句 */
  readonly #heads: SameTick<string, string | null>;
  /** 几个字段一起查的，合成一条语句 */
  readonly #lookups: SameTick<RecordLookup, TeamRecord[]>;

  constructor(client: TeamSqlExecutor, held: HeldPulls | null) {
    super(client);
    this.#held = held;
    this.#heads = new SameTick((partition, refs) => headsOf(client, partition, refs));
    this.#lookups = new SameTick((partition, lookups) => lookupsOf(client, partition, lookups));
  }

  async lockTeam(teamId: string): Promise<boolean> {
    const { rows } = await this.client.query('SELECT rx_team.pull_lock($1) AS ok', [teamId]);
    return rows[0]?.['ok'] === true;
  }

  async members(teamId: string, userIds: readonly string[]): Promise<TeamMemberState[]> {
    if (userIds.length === 0) return [];
    const { rows } = await this.client.query(
      'SELECT user_id, permissions, generation FROM rx_team.pull_members($1, $2::text[])',
      [teamId, [...userIds]]
    );
    return rows.map(row => ({
      userId: String(row['user_id']),
      permissions: (row['permissions'] as string[]).map(String),
      generation: Number(row['generation'])
    }));
  }

  async readWorkbench(partition: TeamCommitPartition): Promise<TeamStoredWorkbench | null> {
    const { rows } = await this.client.query(
      'SELECT trunk, schema, policy, policy_revision FROM rx_team.workbenches WHERE team_id = $1 AND app_id = $2',
      [partition.teamId, partition.appId]
    );
    const [row] = rows;
    if (!row) return null;
    return {
      trunk: String(row['trunk']),
      schema: row['schema'] as TeamStoredWorkbench['schema'],
      policy: row['policy'] as TeamStoredWorkbench['policy'],
      policyRevision: Number(row['policy_revision'])
    };
  }

  async writeWorkbench(
    partition: TeamCommitPartition,
    workbench: TeamStoredWorkbench,
    userId: string,
    schemaChanged: boolean
  ): Promise<void> {
    const { teamId, appId } = partition;
    await this.client.query(
      `INSERT INTO rx_team.workbenches (team_id, app_id, trunk, schema, policy, policy_revision, updated_by)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)
       ON CONFLICT (team_id, app_id) DO UPDATE SET schema = EXCLUDED.schema, policy = EXCLUDED.policy,
         policy_revision = EXCLUDED.policy_revision, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [
        teamId,
        appId,
        workbench.trunk,
        JSON.stringify(workbench.schema),
        JSON.stringify(workbench.policy),
        workbench.policyRevision,
        userId
      ]
    );
    if (!schemaChanged) return;
    await this.client.query(
      `INSERT INTO rx_team.schema_versions (team_id, app_id, version, schema, registered_by)
       VALUES ($1, $2, $3, $4::jsonb, $5)`,
      [teamId, appId, workbench.schema.version, JSON.stringify(workbench.schema), userId]
    );
  }

  readHead(partition: TeamCommitPartition, ref: string): Promise<string | null> {
    return this.#heads.read(partition, ref);
  }

  async readCommitRecords(
    partition: TeamCommitPartition,
    commitIds: readonly string[]
  ): Promise<CommitExchangeRecord[]> {
    if (commitIds.length === 0) return [];
    const { rows } = await this.client.query(
      `SELECT c.commit_id, c.parent_ids, c.kind, c.message, c.author_id, c.created_at, c.content_fingerprint,
         ${unitsJson} AS units
       FROM rx_team.commits c
       WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = ANY ($3::text[])`,
      [partition.teamId, partition.appId, [...commitIds]]
    );
    const byId = new Map(rows.map(row => [String(row['commit_id']), commitOf(row)]));
    return commitIds.flatMap(commitId => byId.get(commitId) ?? []);
  }

  /** 链与链上提交的变更单元一条语句读完；终点的单元用不上，走不到终点（`too_long`）时整条链的都不读。 */
  async readTaskChain(partition: TeamCommitPartition, head: string, limit: number): Promise<TeamTaskChain> {
    const { rows } = await this.client.query(
      `WITH RECURSIVE chain AS (
         SELECT c.team_id, c.app_id, c.commit_id, c.parent_ids, c.author_id, 0 AS depth,
           t.commit_id IS NOT NULL AS on_trunk, t.mainline_seq
         FROM rx_team.commits c
         LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
         WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = $3
         UNION ALL
         SELECT p.team_id, p.app_id, p.commit_id, p.parent_ids, p.author_id, ch.depth + 1,
           t.commit_id IS NOT NULL, t.mainline_seq
         FROM chain ch
         JOIN rx_team.commits p ON p.team_id = $1 AND p.app_id = $2 AND p.commit_id = ch.parent_ids[1]
         LEFT JOIN rx_team.trunk_commits t ON t.team_id = p.team_id AND t.app_id = p.app_id AND t.commit_id = p.commit_id
         WHERE NOT ch.on_trunk AND cardinality(ch.parent_ids) > 0 AND ch.depth < $4
       ),
       reached AS (SELECT coalesce(bool_or(on_trunk OR cardinality(parent_ids) = 0), false) AS ok FROM chain)
       SELECT c.commit_id, c.parent_ids, c.author_id, c.on_trunk, c.mainline_seq,
         CASE WHEN (SELECT ok FROM reached) AND NOT c.on_trunk AND cardinality(c.parent_ids) > 0
           THEN ${unitsJson} END AS units
       FROM chain c ORDER BY c.depth`,
      [partition.teamId, partition.appId, head, limit]
    );
    const stop = rows.findIndex(row => row['on_trunk'] === true || (row['parent_ids'] as string[]).length === 0);
    if (stop < 0) return { kind: 'too_long' };
    const at = rows[stop];
    const commitId = String(at['commit_id']);
    if (at['on_trunk'] === true && at['mainline_seq'] === null) return { kind: 'merged', commitId };
    const commits = rows.slice(0, stop).map(chainCommitOf).reverse();
    return { kind: 'mainline', base: commitId, seq: Number(at['mainline_seq'] ?? 0), commits };
  }

  async readMainlineAfter(partition: TeamCommitPartition, seq: number): Promise<TeamMainlineMerge[]> {
    const { rows } = await this.client.query(
      `SELECT t.commit_id, t.mainline_seq, ${unitsJson} AS units
       FROM rx_team.trunk_commits t
       JOIN rx_team.commits c ON c.team_id = t.team_id AND c.app_id = t.app_id AND c.commit_id = t.commit_id
       WHERE t.team_id = $1 AND t.app_id = $2 AND t.mainline_seq > $3 ORDER BY t.mainline_seq`,
      [partition.teamId, partition.appId, seq]
    );
    return rows.map(row => ({
      commitId: String(row['commit_id']),
      seq: Number(row['mainline_seq']),
      units: row['units'] as TeamChangeUnit[]
    }));
  }

  async readRecords(partition: TeamCommitPartition, keys: readonly TeamRecordKey[]): Promise<TeamRecord[]> {
    if (keys.length === 0) return [];
    const { rows } = await this.client.query(
      `SELECT r.namespace, r.entity, r.entity_id, r.fields FROM rx_team.records r
       JOIN unnest($3::text[], $4::text[], $5::text[]) AS k(namespace, entity, entity_id)
         ON r.namespace = k.namespace AND r.entity = k.entity AND r.entity_id = k.entity_id
       WHERE r.team_id = $1 AND r.app_id = $2`,
      [partition.teamId, partition.appId, ...columnsOf(keys)]
    );
    return rows.map(recordOf);
  }

  async findRecords(
    partition: TeamCommitPartition,
    entity: Pick<TeamRecordKey, 'namespace' | 'entity'>,
    field: string,
    values: readonly unknown[],
    type?: TeamSchemaField['type']
  ): Promise<TeamRecord[]> {
    if (values.length === 0) return [];
    return this.#lookups.read(partition, { entity, field, values, type });
  }

  async allRecords(partition: TeamCommitPartition): Promise<TeamRecord[]> {
    const { rows } = await this.client.query(
      'SELECT namespace, entity, entity_id, fields FROM rx_team.records WHERE team_id = $1 AND app_id = $2',
      [partition.teamId, partition.appId]
    );
    return rows.map(recordOf);
  }

  async writeRecords(
    partition: TeamCommitPartition,
    upserts: readonly TeamRecord[],
    deletes: readonly TeamRecordKey[]
  ): Promise<void> {
    if (upserts.length > 0)
      await this.client.query(
        `INSERT INTO rx_team.records (team_id, app_id, namespace, entity, entity_id, fields)
         SELECT $1, $2, x.namespace, x.entity, x.entity_id, x.fields
         FROM jsonb_to_recordset($3::jsonb) AS x(namespace text, entity text, entity_id text, fields jsonb)
         ON CONFLICT (team_id, app_id, namespace, entity, entity_id) DO UPDATE SET fields = EXCLUDED.fields`,
        [
          partition.teamId,
          partition.appId,
          JSON.stringify(
            upserts.map(record => ({
              namespace: record.namespace,
              entity: record.entity,
              entity_id: record.entityId,
              fields: record.fields
            }))
          )
        ]
      );
    if (deletes.length > 0)
      await this.client.query(
        `DELETE FROM rx_team.records r
         USING unnest($3::text[], $4::text[], $5::text[]) AS k(namespace, entity, entity_id)
         WHERE r.team_id = $1 AND r.app_id = $2 AND r.namespace = k.namespace AND r.entity = k.entity
           AND r.entity_id = k.entity_id`,
        [partition.teamId, partition.appId, ...columnsOf(deletes)]
      );
  }

  /**
   * 合并提交记下一个主干序号（压缩合并的带候选引用）；侧枝记下这个序号（压缩合并时另标 `squashed`），已经登记过的不动；
   * 压缩合并时来源引用标为由这个 PR 合并（US-336）。双父合并的语句条数与之前相同。
   */
  async recordMerge(
    partition: TeamCommitPartition,
    mergeCommitId: string,
    sideCommitIds: readonly string[],
    squash?: TeamSquashRecord
  ): Promise<void> {
    const { teamId, appId } = partition;
    await this.client.query(
      `INSERT INTO rx_team.trunk_commits (team_id, app_id, commit_id, mainline_seq, candidate_id)
       SELECT $1, $2, $3, coalesce(max(t.mainline_seq), 0) + 1, $4 FROM rx_team.trunk_commits t
       WHERE t.team_id = $1 AND t.app_id = $2`,
      [teamId, appId, mergeCommitId, squash === undefined ? null : squash.candidateId]
    );
    if (sideCommitIds.length > 0)
      await this.client.query(
        `INSERT INTO rx_team.trunk_commits (team_id, app_id, commit_id, mainline_seq, merge_seq, squashed)
         SELECT $1, $2, x.id, NULL, m.mainline_seq, $5 FROM unnest($3::text[]) AS x(id)
         JOIN rx_team.trunk_commits m ON m.team_id = $1 AND m.app_id = $2 AND m.commit_id = $4
         ON CONFLICT (team_id, app_id, commit_id) DO NOTHING`,
        [teamId, appId, [...sideCommitIds], mergeCommitId, squash !== undefined]
      );
    if (squash === undefined) return;
    await this.client.query(
      'UPDATE rx_team.refs SET squashed_by = $4 WHERE team_id = $1 AND app_id = $2 AND ref = $3',
      [teamId, appId, squash.sourceRef, squash.pullId]
    );
  }

  async insertPull(partition: TeamCommitPartition, pull: TeamPull): Promise<void> {
    const { rows } = await this.client.query(
      `INSERT INTO rx_team.pulls (team_id, app_id, ${pullColumns})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       RETURNING ${pullColumns}`,
      [
        partition.teamId,
        partition.appId,
        pull.pullId,
        pull.sourceRef,
        pull.title,
        pull.authorId,
        pull.state,
        pull.revision,
        pull.candidateId,
        pull.mergeCommitId,
        pull.mergedBy,
        pull.createdAt,
        pull.updatedAt,
        ...autoMergeValues(pull),
        pull.description ?? '',
        pull.draft === true
      ]
    );
    this.#held?.set(partition, pull.pullId, rows[0]);
  }

  async readPull(partition: TeamCommitPartition, pullId: string, lock: boolean): Promise<TeamPull | null> {
    const held = this.#held?.get(partition, pullId);
    if (held !== undefined) return pullOf(held);
    const { rows } = await this.client.query(
      `SELECT ${pullColumns} FROM rx_team.pulls WHERE team_id = $1 AND app_id = $2 AND pull_id = $3${lock ? ' FOR NO KEY UPDATE' : ''}`,
      [partition.teamId, partition.appId, pullId]
    );
    const [row] = rows;
    if (lock) this.#held?.set(partition, pullId, row);
    return row ? pullOf(row) : null;
  }

  async openPullOf(partition: TeamCommitPartition, sourceRef: string): Promise<TeamPull | null> {
    const { rows } = await this.client.query(
      `SELECT ${pullColumns} FROM rx_team.pulls
       WHERE team_id = $1 AND app_id = $2 AND source_ref = $3 AND state = 'open'`,
      [partition.teamId, partition.appId, sourceRef]
    );
    const [row] = rows;
    return row ? pullOf(row) : null;
  }

  async listPulls(partition: TeamCommitPartition, limit: number): Promise<TeamPull[]> {
    const { rows } = await this.client.query(
      `SELECT ${pullColumns} FROM rx_team.pulls WHERE team_id = $1 AND app_id = $2 ORDER BY seq DESC LIMIT $3`,
      [partition.teamId, partition.appId, limit]
    );
    return rows.map(pullOf);
  }

  /**
   * 按 `(updated_at, pull_id)` 倒序的键集分页（US-342）：PR 标识按 `COLLATE "C"`（字节序）比较与排序，与 `sql/07-pulls.sql` 的
   * `pulls_updated` / `pulls_state_updated` 两个索引同一顺序。
   */
  async pagePulls(
    partition: TeamCommitPartition,
    filter: TeamPullFilter,
    after: TeamPullCursor | null,
    limit: number
  ): Promise<TeamPull[]> {
    const { rows } = await this.client.query(
      `SELECT ${pullColumns} FROM rx_team.pulls
       WHERE team_id = $1 AND app_id = $2
         AND ($3::text IS NULL OR state = $3::text)
         AND ($4::text IS NULL OR author_id = $4::text)
         AND ($5::text IS NULL OR source_ref = $5::text)
         AND ($6::timestamptz IS NULL OR (updated_at, pull_id COLLATE "C") < ($6::timestamptz, $7::text COLLATE "C"))
       ORDER BY updated_at DESC, pull_id COLLATE "C" DESC
       LIMIT $8`,
      [
        partition.teamId,
        partition.appId,
        filter.state ?? null,
        filter.authorId ?? null,
        filter.sourceRef ?? null,
        after?.updatedAt ?? null,
        after?.pullId ?? null,
        limit
      ]
    );
    return rows.map(pullOf);
  }

  async updatePull(partition: TeamCommitPartition, pull: TeamPull): Promise<void> {
    const { rows } = await this.client.query(
      `UPDATE rx_team.pulls SET state = $4, revision = $5, candidate_id = $6, merge_commit_id = $7, merged_by = $8,
         updated_at = $9, auto_merge_by = $10, auto_merge_generation = $11, auto_merge_source = $12, auto_merge_at = $13,
         source_ref = $14, title = $15, description = $16, draft = $17
       WHERE team_id = $1 AND app_id = $2 AND pull_id = $3
       RETURNING ${pullColumns}`,
      [
        partition.teamId,
        partition.appId,
        pull.pullId,
        pull.state,
        pull.revision,
        pull.candidateId,
        pull.mergeCommitId,
        pull.mergedBy,
        pull.updatedAt,
        ...autoMergeValues(pull),
        pull.sourceRef,
        pull.title,
        pull.description ?? '',
        pull.draft === true
      ]
    );
    this.#held?.set(partition, pull.pullId, rows[0]);
  }

  async insertCandidate(partition: TeamCommitPartition, candidate: TeamCandidate): Promise<void> {
    await this.client.query(
      `INSERT INTO rx_team.candidates (team_id, app_id, candidate_id, pull_id, base, source, target, resolutions, conflicts,
         summary, digest, findings, schema_version, policy_revision, approval_base, source_authors, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11, $12::jsonb, $13, $14, $15, $16::text[],
         $17, $18)`,
      [
        partition.teamId,
        partition.appId,
        candidate.candidateId,
        candidate.pullId,
        candidate.base,
        candidate.source,
        candidate.target,
        JSON.stringify(candidate.resolutions),
        JSON.stringify(candidate.conflicts),
        JSON.stringify(candidate.summary),
        candidate.digest,
        JSON.stringify(candidate.findings),
        candidate.schemaVersion,
        candidate.policyRevision,
        candidate.approvalBase,
        [...candidate.sourceAuthors],
        candidate.createdBy,
        candidate.createdAt
      ]
    );
  }

  async readCandidates(partition: TeamCommitPartition, candidateIds: readonly string[]): Promise<TeamCandidate[]> {
    if (candidateIds.length === 0) return [];
    const { rows } = await this.client.query(
      `SELECT candidate_id, pull_id, base, source, target, resolutions, conflicts, summary, digest, findings, schema_version,
         policy_revision, approval_base, source_authors, created_by, created_at
       FROM rx_team.candidates WHERE team_id = $1 AND app_id = $2 AND candidate_id = ANY ($3::text[])`,
      [partition.teamId, partition.appId, [...candidateIds]]
    );
    const byId = new Map(rows.map(row => [String(row['candidate_id']), candidateOf(row)]));
    return candidateIds.flatMap(candidateId => byId.get(candidateId) ?? []);
  }

  async insertReview(partition: TeamCommitPartition, pullId: string, review: Omit<TeamReview, 'seq'>): Promise<number> {
    const { rows } = await this.client.query(
      `INSERT INTO rx_team.reviews (team_id, app_id, pull_id, reviewer_id, verdict, candidate_id, generation,
         dismissed_reviewer_id, reason, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING seq`,
      [
        partition.teamId,
        partition.appId,
        pullId,
        review.reviewerId,
        review.verdict,
        review.candidateId,
        review.generation,
        review.dismissedReviewerId,
        review.reason,
        review.createdAt
      ]
    );
    return Number(rows[0]?.['seq']);
  }

  async readReviews(partition: TeamCommitPartition, pullId: string): Promise<TeamReview[]> {
    const { rows } = await this.client.query(
      `SELECT seq, reviewer_id, verdict, candidate_id, generation, dismissed_reviewer_id, reason, created_at
       FROM rx_team.reviews WHERE team_id = $1 AND app_id = $2 AND pull_id = $3 ORDER BY seq`,
      [partition.teamId, partition.appId, pullId]
    );
    return rows.map(reviewOf);
  }

  async insertAudit(partition: TeamCommitPartition, entry: TeamAuditEntry): Promise<void> {
    await this.client.query(
      `INSERT INTO rx_team.audit (team_id, app_id, kind, pull_id, candidate_id, commit_id, actor_id, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [
        partition.teamId,
        partition.appId,
        entry.kind,
        entry.pullId,
        entry.candidateId,
        entry.commitId,
        entry.actorId,
        JSON.stringify(entry.details)
      ]
    );
  }

  async pageAudit(
    partition: TeamCommitPartition,
    filter: TeamAuditFilter,
    beforeSeq: number | null,
    limit: number
  ): Promise<TeamAuditRecord[]> {
    const { rows } = await this.client.query(
      `SELECT seq, kind, pull_id, candidate_id, commit_id, actor_id, details, created_at FROM rx_team.audit
       WHERE team_id = $1 AND app_id = $2
         AND ($3::text[] IS NULL OR kind = ANY ($3::text[]))
         AND ($4::text IS NULL OR pull_id = $4::text)
         AND ($5::timestamptz IS NULL OR created_at >= $5::timestamptz)
         AND ($6::timestamptz IS NULL OR created_at < $6::timestamptz)
         AND ($7::bigint IS NULL OR seq < $7::bigint)
       ORDER BY seq DESC
       LIMIT $8`,
      [
        partition.teamId,
        partition.appId,
        filter.kinds === undefined ? null : [...filter.kinds],
        filter.pullId ?? null,
        filter.from ?? null,
        filter.to ?? null,
        beforeSeq,
        limit
      ]
    );
    return rows.map(auditOf);
  }

  /** 沿第一父的递归在走到 `base` 时停下，与 `readTaskChain` 不同：不看途经的提交是不是已经在主干上。 */
  async readChainTo(
    partition: TeamCommitPartition,
    head: string,
    base: string,
    limit: number
  ): Promise<TeamChainTo | null> {
    const { rows } = await this.client.query(
      `WITH RECURSIVE chain AS (
         SELECT c.commit_id, c.parent_ids, 0 AS depth
         FROM rx_team.commits c
         WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = $3
         UNION ALL
         SELECT p.commit_id, p.parent_ids, ch.depth + 1
         FROM chain ch
         JOIN rx_team.commits p ON p.team_id = $1 AND p.app_id = $2 AND p.commit_id = ch.parent_ids[1]
         WHERE ch.commit_id <> $4 AND cardinality(ch.parent_ids) > 0 AND ch.depth < $5
       )
       SELECT ch.commit_id, cardinality(ch.parent_ids) AS parents, t.mainline_seq
       FROM chain ch
       LEFT JOIN rx_team.trunk_commits t ON t.team_id = $1 AND t.app_id = $2 AND t.commit_id = ch.commit_id
       ORDER BY ch.depth`,
      [partition.teamId, partition.appId, head, base, limit]
    );
    const last = rows.at(-1);
    if (last === undefined || String(last['commit_id']) !== base) return null;
    const seq = Number(last['parents']) === 0 ? 0 : last['mainline_seq'];
    if (seq === null || seq === undefined) return null;
    const ids = rows
      .slice(0, -1)
      .map(row => String(row['commit_id']))
      .reverse();
    const records = await this.readCommitRecords(partition, ids);
    const commits: TeamChainCommit[] = records.map(({ commitId, parentIds, authorId, units }) => ({
      commitId,
      parentIds,
      authorId,
      units
    }));
    return { seq: Number(seq), commits };
  }

  async readSchemaVersion(partition: TeamCommitPartition, version: number): Promise<TeamSchemaManifest | null> {
    const { rows } = await this.client.query(
      'SELECT schema FROM rx_team.schema_versions WHERE team_id = $1 AND app_id = $2 AND version = $3',
      [partition.teamId, partition.appId, version]
    );
    const [row] = rows;
    return row ? (row['schema'] as TeamSchemaManifest) : null;
  }

  async readPullReceipt(
    partition: TeamCommitPartition,
    actorId: string,
    operationId: string,
    notBefore: Date
  ): Promise<TeamPullStoredReceipt | null> {
    const { rows } = await this.client.query(
      `SELECT actor_id, request_fingerprint, receipt FROM rx_team.pull_operations
       WHERE team_id = $1 AND app_id = $2 AND actor_id = $3 AND operation_id = $4 AND created_at >= $5`,
      [partition.teamId, partition.appId, actorId, operationId, notBefore]
    );
    const [row] = rows;
    if (!row) return null;
    return {
      actorId: String(row['actor_id']),
      requestFingerprint: String(row['request_fingerprint']),
      receipt: row['receipt']
    };
  }

  /**
   * 先清一批过期回执（与上传同一写法：先收进数组，`SKIP LOCKED`），再记下这一条（键是调用者 × 操作 ID）。
   * 清理按行（`ctid`）删：同一个操作 ID 可能属于好几名调用者，按 ID 删会删到别人没过期的回执，也会去等别的清理锁住的行。
   */
  async writePullReceipt(
    partition: TeamCommitPartition,
    operationId: string,
    receipt: TeamPullStoredReceipt,
    at: Date,
    expired: Date
  ): Promise<void> {
    const { teamId, appId } = partition;
    await this.client.query(
      `DELETE FROM rx_team.pull_operations
       WHERE team_id = $1 AND app_id = $2 AND ctid = ANY (ARRAY(
         SELECT ctid FROM rx_team.pull_operations
         WHERE team_id = $1 AND app_id = $2 AND created_at < $3 ORDER BY created_at LIMIT $4 FOR UPDATE SKIP LOCKED))`,
      [teamId, appId, expired, sweepLimit]
    );
    await this.client.query(
      `INSERT INTO rx_team.pull_operations (team_id, app_id, operation_id, actor_id, request_fingerprint, receipt, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (team_id, app_id, actor_id, operation_id) DO UPDATE SET
         request_fingerprint = EXCLUDED.request_fingerprint, receipt = EXCLUDED.receipt, created_at = EXCLUDED.created_at`,
      [teamId, appId, operationId, receipt.actorId, receipt.requestFingerprint, JSON.stringify(receipt.receipt), at]
    );
  }

  async announce(teamId: string, kinds: readonly string[], ids: readonly string[]): Promise<void> {
    await this.client.query('SELECT rx_team.pull_event($1, $2::text[], $3::text[])', [teamId, [...kinds], [...ids]]);
  }
}

/**
 * 一条连接上的团队存储（US-334）：提交交换与数据 PR 的全部读写，只在这条连接的事务里有效。应用自己的命令用它与
 * {@link pgTeamTransaction} 按平台的锁顺序读写平台的表，不必复制 SQL。
 *
 * @param client - 事务里的连接
 * @returns 存储
 *
 * @example
 * ```ts
 * await pgTeamTransaction(pool, {}, async client => {
 *   const store = pgTeamStore(client);
 *   await store.lockTeam(teamId); // 团队行 → 成员行 → PR 行 → 引用 → 应用的行
 *   await store.members(teamId, [userId]);
 *   await store.readPull(partition, pullId, true);
 *   await client.query('UPDATE app.threads SET resolved = true WHERE id = $1', [threadId]);
 * });
 * ```
 *
 * @public
 */
export function pgTeamStore(client: TeamSqlExecutor): TeamPullStore {
  return new PgTeamStore(client, null);
}

/**
 * 建出 PostgreSQL 上的团队存储，连同同一条连接上应用自己的存储（US-334）：每个事务取一条连接，`BEGIN`、设时限、执行、`COMMIT`，
 * 失败即 `ROLLBACK`。应用存储的写模式拿到事务的连接本身；读模式拿到只读的执行器，写入或加锁的语句被拒、不发给数据库。
 *
 * @param pool - 连接池，连接的角色要是 `rx_team_commands` 的成员
 * @param options - 见 {@link PgCommitDatabaseOptions}
 * @param app - 给一个事务建出应用存储：拿到执行器与模式
 * @returns 交给 `teamCommitHandler` 的存储
 *
 * @example
 * ```ts
 * const database = pgTeamDatabase(pool, {}, (sql, mode) => new AppTx(sql, mode));
 * const handler = teamCommitHandler({ database, extension: appExtension, verifier, origins });
 * ```
 *
 * @public
 */
export function pgTeamDatabase<X>(
  pool: TeamSqlPool,
  options: PgCommitDatabaseOptions,
  app: (sql: TeamSqlExecutor, mode: TeamAppMode) => X
): TeamPullDatabase<X> {
  return {
    transaction: work =>
      pgTeamTransaction(pool, options, client =>
        work(new PgTeamStore(client, new HeldPulls()), {
          read: () => app(readOnlySql(client), 'read'),
          write: () => app(client, 'write')
        })
      )
  };
}

/**
 * 绑在应用自己持有的事务上的团队存储（Admin ADMIN-US-290 阶段 C 的平台后续 P2，US-334 的后续）：应用已在这条连接上开了事务、
 * 加了自己的锁，平台的命令（`createTeamPull()`、`uploadTeamCommits()` 等）拿它当 `database` 就在这个事务里逐步执行，几步之间可以
 * 夹着应用自己的读写，最后由应用提交或回滚。
 *
 * 每次 `transaction(work)` 是一个保存点：`SAVEPOINT rx_team_step_<n>`，执行 `work`，正常返回即 `RELEASE`；抛错即
 * `ROLLBACK TO SAVEPOINT` 再 `RELEASE`，把错误抛回（平台的可重试错误换成 `unavailable`，与 {@link pgTeamDatabase} 相同）。所以失败的
 * 一步不留下任何行（平台的与应用的都不留），一条出错的 SQL 也不会让外层事务失效，拒绝的细节可以在同一把锁下、干净的状态上再读。
 * 不发 `BEGIN`、`COMMIT` 与 `SET LOCAL`：时限、重试与锁顺序都归持有事务的应用。应用存储同 {@link pgTeamDatabase}：写模式拿到这条
 * 连接，读模式拿到只读的执行器。
 *
 * @remarks
 * 同一条连接上的步骤一次一步（像一条连接上的任何语句一样不能并发）；可以嵌套，保存点按后进先出释放。回到保存点本身失败（连接已经
 * 坏了）时照样抛出原来的错误，外层事务此时已不可用，持有它的应用回滚时会发现。
 *
 * @param client - 应用已经 `BEGIN` 了的事务连接，角色要是 `rx_team_commands` 的成员
 * @param app - 给一步建出应用存储：拿到执行器与模式
 * @returns 交给平台命令的存储
 *
 * @example
 * ```ts
 * await appTransaction(pool, async client => {
 *   const store = pgTeamStore(client);
 *   await store.lockTeam(teamId); // 应用先按平台的锁顺序加自己的锁、做自己的检查
 *   const database = pgTeamBoundDatabase(client, (sql, mode) => new AppTx(sql, mode));
 *   const pull = await createTeamPull({ database, extension, userId, partition }, command);
 *   await client.query('INSERT INTO app.audit (pull_id) VALUES ($1)', [pull.pullId]);
 * });
 * ```
 *
 * @public
 */
export function pgTeamBoundDatabase<X>(
  client: TeamSqlExecutor,
  app: (sql: TeamSqlExecutor, mode: TeamAppMode) => X
): TeamPullDatabase<X> {
  let steps = 0;
  const held = new HeldPulls();
  return {
    transaction: async work => {
      const savepoint = `rx_team_step_${++steps}`;
      // 步与步之间夹着应用自己的语句，嵌套的一步可能改过、也可能撤销了外层锁住的行：进出一步都从头读
      held.clear();
      await client.query(`SAVEPOINT ${savepoint}`);
      try {
        const result = await work(new PgTeamStore(client, held), {
          read: () => app(readOnlySql(client), 'read'),
          write: () => app(client, 'write')
        });
        await client.query(`RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (error) {
        // 回到保存点失败说明连接已经坏了：外层事务随之不可用，照样抛原来的错误，持有事务的应用回滚时会发现
        await client
          .query(`ROLLBACK TO SAVEPOINT ${savepoint}`)
          .then(() => client.query(`RELEASE SAVEPOINT ${savepoint}`))
          .catch(() => undefined);
        throw translated(error);
      } finally {
        held.clear();
      }
    }
  };
}

/**
 * 建出 PostgreSQL 上的团队存储（提交交换与数据 PR 共用）：每个事务取一条连接，`BEGIN`、设语句与等锁的时限、执行、`COMMIT`，
 * 失败即 `ROLLBACK`。没有应用存储（见 {@link pgTeamDatabase}）。
 *
 * @param pool - 连接池（`new pg.Pool({ connectionString })` 原样可传），连接的角色要是 `rx_team_commands` 的成员
 * @param options - 见 {@link PgCommitDatabaseOptions}
 * @returns 交给 `teamCommitHandler` 的存储
 *
 * @example
 * ```ts
 * import pg from 'pg';
 *
 * const database = pgCommitDatabase(new pg.Pool({ connectionString: process.env.RX_TEAM_DATABASE_URL, max: 10 }));
 * ```
 *
 * @public
 */
export function pgCommitDatabase(pool: TeamSqlPool, options: PgCommitDatabaseOptions = {}): TeamPullDatabase {
  return pgTeamDatabase<void>(pool, options, () => undefined);
}
