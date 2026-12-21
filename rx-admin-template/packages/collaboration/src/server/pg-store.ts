import { pgTeamStore, type TeamCommitPartition } from '@aiao/rx-plugin-team/server';
import { parseCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { PoolClient } from 'pg';
import {
  changesOf,
  commitSummaryOf,
  lineageOf,
  pathOf,
  type ChangeRow,
  type CommitRow,
  type LinkRow
} from '../derive.js';
import type { ChangeUnit, CommitMeta, CommitSummary, DataRow, Records, SchemaManifest } from '../model.js';
import { recordKeyText, schemaModel, type RecordKey } from '../schema.js';
import type { NewCommit } from './plan.js';
import type { CommitStore, Lineage, Path, SharedChange } from './store.js';
import { adminRecordsOf } from './team-keys.js';
import { teamValueTypeOf } from './team-schema.js';

interface SharedRow {
  record_id: string;
  entity: string;
  fields: DataRow['fields'];
}

const metaOf = (row: CommitRow & { content_fingerprint: string }): CommitMeta => ({
  ...commitSummaryOf(row),
  contentFingerprint: row.content_fingerprint
});
/**
 * 提交元数据的列（别名 `c` 是 `rx_team.commits`、`t` 是 `rx_team.trunk_commits`）；`created_at` 按 `toISOString()` 的写法读出（UTC、毫秒），
 * 交换记录的时间因此逐字往返。主干上的压缩合并版本带它依据的候选（平台只在主干第一父链上的行写 `candidate_id`）。与平台读取函数
 * `rx_team_commits` 的列同源。
 */
const commitColumns = `c.commit_id AS id, c.parent_ids, c.kind, c.author_id, c.message, t.candidate_id,
  to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at`;
/** 提交连同它在主干上的候选引用（不在主干上的为空）。 */
const commitJoin = `rx_team.commits c
  LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id`;

/**
 * 写共享记录与键索引的那几步由平台引擎做（ADMIN-US-290 阶段 C：合并与登记数据模式经平台），Admin 引擎只剩 16 种不写主干的命令，走到这里
 * 说明有上移命令绕过了命令入口的拒绝，按内部错误处理。
 */
function liftedOnly(what: string): never {
  throw new Error(`${what} belongs to the platform engine (ADMIN-US-290 phase C): Admin-only commands never reach it`);
}

/**
 * 提交与共享记录的 PostgreSQL 存储（ADMIN-US-290 阶段 C 起读写平台的 `rx_team`），绑定一个团队下的一个应用、一个数据库连接与这条命令的
 * 操作者，随该连接所在的事务读写：交换记录的元数据在 `rx_team.commits`（主干上的压缩合并版本的候选引用在 `rx_team.trunk_commits`），
 * 单元在 `rx_team.commit_changes`，主干记录在 `rx_team.records`（Admin 的记录标识就是平台的 `entity_id`，在工作台里跨实体唯一）。
 * 每个读取方法只发一条查询，范围由所问内容决定，沿第一父走图用递归查询，不会把整段历史读进来。新版本（另存与接替的版本链）只经平台的
 * 存储接口 `insertCommits()` 写，上传者记这条命令的操作者；共享记录与键索引只由平台的合并与登记写，这里不写。
 */
export class PgCommitStore implements CommitStore {
  private readonly partition: TeamCommitPartition;
  private readonly scope: [string, string];
  constructor(
    private readonly client: Pick<PoolClient, 'query'>,
    teamId: string,
    appId: string,
    private readonly uploadedBy: string | null = null,
    private readonly schema?: SchemaManifest
  ) {
    this.partition = { teamId, appId };
    this.scope = [teamId, appId];
  }

  async commits(ids: readonly string[]): Promise<Map<string, CommitMeta>> {
    if (!ids.length) return new Map();
    const result = await this.client.query<CommitRow & { content_fingerprint: string }>(
      `SELECT ${commitColumns}, c.content_fingerprint
       FROM ${commitJoin} WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = ANY($3::text[])`,
      [...this.scope, [...ids]]
    );
    return new Map(result.rows.map(row => [row.id, metaOf(row)]));
  }
  async path(from: string, until: string | null): Promise<Path> {
    if (from === until) return { links: [], reached: true };
    const result = await this.client.query<LinkRow>(
      `WITH RECURSIVE chain AS (
         SELECT c.commit_id AS id, c.first_parent AS parent_id, c.kind, t.candidate_id FROM ${commitJoin}
         WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = $3 AND c.commit_id IS DISTINCT FROM $4::text
         UNION
         SELECT c.commit_id, c.first_parent, c.kind, t.candidate_id FROM chain
         JOIN rx_team.commits c ON c.team_id = $1 AND c.app_id = $2 AND c.commit_id = chain.parent_id
         LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
         WHERE c.commit_id IS DISTINCT FROM $4::text
       ) SELECT id, parent_id, kind, candidate_id FROM chain`,
      [...this.scope, from, until]
    );
    return pathOf(result.rows, from, until);
  }
  async history(from: string, until: string | null, limit: number): Promise<CommitSummary[]> {
    if (from === until || limit < 1) return [];
    const result = await this.client.query<CommitRow>(
      `WITH RECURSIVE chain AS (
         SELECT c.commit_id AS id, c.first_parent, 1 AS depth FROM rx_team.commits c
         WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = $3
         UNION ALL
         SELECT c.commit_id, c.first_parent, chain.depth + 1 FROM chain
         JOIN rx_team.commits c ON c.team_id = $1 AND c.app_id = $2 AND c.commit_id = chain.first_parent
         WHERE chain.depth < $5 AND c.commit_id IS DISTINCT FROM $4::text
       ) SELECT ${commitColumns} FROM chain
       JOIN ${commitJoin} ON c.commit_id = chain.id WHERE c.team_id = $1 AND c.app_id = $2 ORDER BY chain.depth`,
      [...this.scope, from, until, limit]
    );
    return result.rows.map(commitSummaryOf);
  }
  /**
   * 沿第一父只穿过分支上的版本（`normal` 且不带合并预览标识），走到第一个主干版本（含它）为止：压缩合并版本也是 `normal`，
   * 不按合并预览截断的话血缘会穿过整条主干一直走到根，成本随主干历史增长（判定见 `derive.ts` 的 `onTrunk()`，
   * 与平台的读取函数 `rx_team_commit_lineage()` 一致）。
   */
  async lineage(id: string): Promise<Lineage> {
    const result = await this.client.query<LinkRow>(
      `WITH RECURSIVE chain AS (
         SELECT c.commit_id AS id, c.first_parent AS parent_id, c.kind, t.candidate_id FROM ${commitJoin}
         WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = $3
         UNION
         SELECT c.commit_id, c.first_parent, c.kind, t.candidate_id FROM chain
         JOIN rx_team.commits c ON c.team_id = $1 AND c.app_id = $2 AND c.commit_id = chain.parent_id
         LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
         WHERE chain.kind = 'normal' AND chain.candidate_id IS NULL
       ) SELECT id, parent_id, kind, candidate_id FROM chain`,
      [...this.scope, id]
    );
    return lineageOf(result.rows, id);
  }
  /**
   * 一批版本的单元，按版本、序号排好；给了 `records` 时只取改这些记录的单元。逐个版本按主键前缀 (team_id, app_id, commit_id) 读：
   * 横向子查询带 ORDER BY，不会被提升成普通连接，每个版本各走一次主键，成本只与这批版本的单元数有关、不随统计信息漂移（大合并把
   * 「每个版本有几个单元」的估计拉高时，`commit_id = ANY(...)` 会被规划成整表扫描）。
   */
  async changes(ids: readonly string[], records?: readonly string[]): Promise<Map<string, ChangeUnit[]>> {
    if (!ids.length) return new Map();
    const result = await this.client.query<ChangeRow>(
      `SELECT x.commit_id, x.sequence, x.unit_id, x.transaction_id, x.namespace, x.entity, x.entity_id, x.operation,
         x.patch, x.inverse_patch, x.origin
       FROM (SELECT DISTINCT id FROM unnest($3::text[]) AS wanted(id)) AS wanted
       CROSS JOIN LATERAL (
         SELECT c.commit_id, c.sequence, c.unit_id, c.transaction_id, c.namespace, c.entity, c.entity_id, c.operation,
           c.patch, c.inverse_patch, c.origin
         FROM rx_team.commit_changes c
         WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = wanted.id
           AND ($4::text[] IS NULL OR c.entity_id = ANY($4::text[]))
         ORDER BY c.sequence
       ) AS x
       ORDER BY x.commit_id, x.sequence`,
      [...this.scope, [...ids], records ? [...records] : null]
    );
    return changesOf(result.rows);
  }
  /** 主干上的记录（按 Admin 的记录标识，即平台的 `entity_id`；走 `admin_records_id` 索引）。 */
  async shared(records?: readonly string[]): Promise<Records> {
    const result = await this.client.query<SharedRow>(
      `SELECT entity_id AS record_id, entity, fields FROM rx_team.records
       WHERE team_id = $1 AND app_id = $2 AND ($3::text[] IS NULL OR entity_id = ANY($3::text[]))`,
      [...this.scope, records ? [...records] : null]
    );
    const rows: Records = {};
    for (const row of result.rows) {
      // Admin 的记录标识在工作台里跨实体唯一（构建计划 §3.5）：同一标识落在两个实体里说明数据已损坏，不猜取哪一条
      if (Object.hasOwn(rows, row.record_id)) throw new Error(`record ${row.record_id} is held by two entities`);
      rows[row.record_id] = { entity: row.entity, fields: row.fields };
    }
    return rows;
  }
  /**
   * 唯一键的持有者：经平台的 `findRecords()` 按字段在平台上的取值类型比较（与平台的唯一检查同一口径）。只有命令扩展（`team-command-extension.ts`）在调平台之前
   * 照现行算预览时用（构造时给了清单）；Admin 专属命令不读。
   */
  async holders(keys: readonly RecordKey[]): Promise<Map<string, string[]>> {
    const model = schemaModel(this.lifted('Unique-key lookups during merge checks'));
    const found = new Map<string, string[]>();
    for (const key of keys) {
      const entity = model.entity(key.entity);
      const field = entity?.field(key.field);
      const rows =
        entity === undefined || field === undefined ?
          []
        : await pgTeamStore(this.client).findRecords(
            this.partition,
            entity,
            key.field,
            [JSON.parse(key.value)],
            teamValueTypeOf(field)
          );
      found.set(recordKeyText(key), rows.map(row => row.entityId).sort());
    }
    return found;
  }
  /** 有单值关联指向这些记录的主干记录（整行），经平台的 `findRecords()` 按清单里的关联字段读；只有命令扩展（`team-command-extension.ts`）用（同 {@link holders}）。 */
  async referencing(ids: readonly string[]): Promise<Records> {
    const model = schemaModel(this.lifted('Reference lookups during merge checks'));
    const rows: Records = {};
    for (const entity of model.entities)
      for (const field of entity.fields.filter(item => item.target !== undefined)) {
        const found = await pgTeamStore(this.client).findRecords(this.partition, entity, field.name, [...ids]);
        Object.assign(rows, adminRecordsOf(found));
      }
    return rows;
  }
  /**
   * 追加另存与接替的版本链：经平台的存储接口 `insertCommits()` 写进 `rx_team.commits` 与 `rx_team.commit_changes`（父先于子，上传者是这条
   * 命令的操作者）。合并版本（带候选）只由平台的合并写。
   */
  async append(commits: readonly NewCommit[]): Promise<void> {
    if (!commits.length) return;
    if (this.uploadedBy === null) throw new Error('PgCommitStore was built without the command actor');
    const merged = commits.find(commit => commit.candidateId !== null);
    if (merged) liftedOnly(`The merge version ${merged.record.commitId}`);
    await pgTeamStore(this.client).insertCommits(
      this.partition,
      commits.map(commit => parseCommitExchangeRecord(commit.record)),
      this.uploadedBy
    );
  }
  apply(change: SharedChange): Promise<void> {
    const records = Object.keys(change.upsert).length + change.remove.length;
    return Promise.reject(liftedOnly(`Writing ${records} trunk records`));
  }
  reindex(): Promise<void> {
    return Promise.reject(liftedOnly('Rebuilding the key index'));
  } /** 构造时给的清单；没给说明是 Admin 专属命令走到了只有上移命令的预读才用的读取，按内部错误处理。 */
  private lifted(what: string): SchemaManifest {
    if (this.schema === undefined) liftedOnly(what);
    return this.schema;
  }
}
