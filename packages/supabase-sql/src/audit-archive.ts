import { partitionColumnsDdl, roleList } from './caller-grants.js';
import {
  commentHeader,
  parseScopePattern,
  qualifiedName,
  readTemplate,
  renderTemplate,
  scopeExpression,
  sqlIdentifier,
  sqlLiteral,
  SqlTemplateError
} from './template.js';

/** 审计表的一列（分区列与键列之外的业务列，按表里的顺序）。 */
export interface AuditColumn {
  name: string;
  /** 列类型，例如 `text`、`jsonb`、`timestamptz`、`bigint`。 */
  type: string;
  /** 非空，默认 true。 */
  notNull?: boolean;
}

/** 归档表上另建的部分索引：`(分区列, 列, 序号列) WHERE 列 IS NOT NULL`。 */
export interface AuditArchiveIndex {
  name: string;
  column: string;
}

/** 审计归档模板的各部分。 */
export type AuditArchivePart = 'hot-table' | 'archive' | 'projection';

/** 审计归档模板的参数。 */
export interface AuditArchiveOptions {
  /** 热表，带 schema，例如 `public.audit_events`。 */
  hotTable: string;
  /** 归档表，带 schema；默认与热表同 schema、名为 `<热表名>_archive`。 */
  archiveTable?: string;
  /** 分区表（每个分区一行，例如团队表）与分区列：按分区保留最新若干条，归档表的外键也指向它。 */
  partition: { table: string; columns: readonly string[] };
  /** 分区内的事件标识列（与分区列一起构成主键），默认 `['id']`。 */
  key?: readonly string[];
  /** 分区列与键列之外的全部列，按表里的顺序；必须包含序号列与时间列。 */
  columns: readonly AuditColumn[];
  /** 写入顺序的序号列（热表上是自增列），默认 `seq`。 */
  seqColumn?: string;
  /** 事件时间列，默认 `created_at`。 */
  createdColumn?: string;
  /** 归档表上另建的部分索引。 */
  indexes?: readonly AuditArchiveIndex[];
  /** 归档函数，带 schema；默认与归档表同 schema、名为 `archive_audit`。 */
  archiveFunction?: string;
  /** 归档函数的默认批量，默认 5000。 */
  defaultBatch?: number;
  /** 收回归档表与归档函数全部权限的角色，默认 `['PUBLIC', 'anon', 'authenticated']`。 */
  deniedRoles?: readonly string[];
  /** 热表的写入角色（只有 INSERT），`hot-table` 部分用；默认没有。 */
  writerRoles?: readonly string[];
  /** 合并只读投影：视图名、作用域键模式与按权限取作用域的函数；`projection` 部分用。 */
  projection?: { view: string; scope: string; scopesFunction?: string; readers?: readonly string[] };
  /** 输出哪些部分，默认 `['hot-table', 'archive', 'projection']`。 */
  parts?: readonly AuditArchivePart[];
  /** 包一层 `BEGIN` / `COMMIT`，默认 true。 */
  transaction?: boolean;
  /** 文件开头的注释行。 */
  header?: readonly string[];
}

const typePattern = /^[a-z][a-z0-9_ ]*(\[\])?$/;

function checkColumn(column: AuditColumn): AuditColumn & { notNull: boolean } {
  if (!typePattern.test(column.type))
    throw new SqlTemplateError(`column ${column.name}: unsupported type ${column.type}`);
  return { name: sqlIdentifier(column.name, 'columns'), type: column.type, notNull: column.notNull ?? true };
}

const columnDdl = (name: string, type: string, notNull: boolean, extra = '') =>
  `  ${name} ${type}${notNull ? ' NOT NULL' : ''}${extra},`;

/** 两侧按同名列相等连接：`a.x = b.x AND …`。 */
const matchColumns = (columns: readonly string[], left: string, right: string) =>
  columns.map(column => `${left}.${column} = ${right}.${column}`).join(' AND ');

const prefixed = (columns: readonly string[], alias: string) => columns.map(column => `${alias}.${column}`).join(', ');

function columnsOf(options: AuditArchiveOptions) {
  const partition = options.partition.columns.map(column => sqlIdentifier(column, 'partition.columns'));
  if (!partition.length) throw new SqlTemplateError('partition.columns needs at least one column');
  const key = (options.key ?? ['id']).map(column => sqlIdentifier(column, 'key'));
  const business = options.columns.map(checkColumn);
  const seq = sqlIdentifier(options.seqColumn ?? 'seq', 'seqColumn');
  const created = sqlIdentifier(options.createdColumn ?? 'created_at', 'createdColumn');
  for (const required of [seq, created])
    if (!business.some(column => column.name === required))
      throw new SqlTemplateError(`columns must include the ${required} column`);
  return {
    partition,
    key,
    business,
    seq,
    created,
    all: [...partition, ...key, ...business.map(column => column.name)]
  };
}

/**
 * 渲染审计归档模板：只追加的热表（可选）、归档表与分批归档函数 `archive_audit()`、合并两表的只读投影（可选）。
 *
 * 口径：热表只插不删（写入角色只有 INSERT）；`archive_audit(p_older_than, p_keep_latest, p_batch)` 按天数或保留条数分批移入归档，
 * 删除与插入同一条语句、`FOR UPDATE SKIP LOCKED` 选行、归档表主键挡住重复，重复与重叠执行都不产生重复事件；投影先合并
 * 两表、再在外层按授权快照的 read 作用域判定一次可见范围，可能泄露内容的筛选条件不会先于它求值。调度脚本见 {@link auditArchiveCronSql}。
 *
 * @param options - 参数
 * @returns 迁移 SQL
 * @throws SqlTemplateError 参数不合规
 */
export function auditArchiveSql(options: AuditArchiveOptions): string {
  const { partition, key, business, seq, created, all } = columnsOf(options);
  const hot = qualifiedName(options.hotTable, 'hotTable');
  const archive = qualifiedName(options.archiveTable ?? `${hot.schema}.${hot.name}_archive`, 'archiveTable');
  const partitionTable = qualifiedName(options.partition.table, 'partition.table');
  const archiveFunction = qualifiedName(
    options.archiveFunction ?? `${archive.schema}.archive_audit`,
    'archiveFunction'
  );
  const parts = options.parts ?? ['hot-table', 'archive', 'projection'];
  const projection = options.projection;
  if (parts.includes('projection') && !projection) throw new SqlTemplateError('the projection part needs projection');
  const indexes = (options.indexes ?? []).map(index => ({
    name: sqlIdentifier(index.name, 'indexes'),
    column: sqlIdentifier(index.column, 'indexes')
  }));
  const batch = options.defaultBatch ?? 5000;
  if (!Number.isInteger(batch) || batch < 1) throw new SqlTemplateError('defaultBatch must be a positive integer');
  const scope = parseScopePattern(projection?.scope ?? `{${partition[0]}}`, partition, 'projection.scope');
  const writers = options.writerRoles ?? [];
  return renderTemplate(readTemplate('audit-archive'), {
    header: commentHeader(options.header),
    transaction: options.transaction ?? true,
    hot_table: parts.includes('hot-table'),
    archive_table: parts.includes('archive'),
    projection: parts.includes('projection'),
    hot: hot.qualified,
    hot_name: hot.name,
    archive: archive.qualified,
    archive_name: archive.name,
    partition_table: partitionTable.qualified,
    partition_list: partition.join(', '),
    key_list: [...partition, ...key].join(', '),
    seq,
    created,
    hot_columns_ddl: [
      partitionColumnsDdl(partition),
      ...key.map(column => columnDdl(column, 'text', true)),
      ...business.map(column =>
        column.name === seq ? columnDdl(seq, 'bigint', false, ' GENERATED ALWAYS AS IDENTITY')
        : column.name === created ? columnDdl(created, column.type, true, ' DEFAULT now()')
        : columnDdl(column.name, column.type, column.notNull)
      )
    ].join('\n'),
    archive_columns_ddl: [
      partitionColumnsDdl(partition),
      ...key.map(column => columnDdl(column, 'text', true)),
      ...business.map(column => columnDdl(column.name, column.type, column.notNull))
    ].join('\n'),
    index_summary: indexes.length ? `，以及按 ${indexes.map(index => index.column).join('、')} 筛选` : '',
    archive_indexes: indexes
      .map(
        index =>
          `CREATE INDEX IF NOT EXISTS ${index.name} ON ${archive.qualified} (${partition.join(', ')}, ${index.column}, ${seq})\n` +
          `  WHERE ${index.column} IS NOT NULL;`
      )
      .join('\n'),
    denied_roles: roleList(options.deniedRoles ?? ['PUBLIC', 'anon', 'authenticated'], 'deniedRoles'),
    writer_roles_set: writers.length > 0,
    writer_roles: writers.length ? roleList(writers, 'writerRoles') : '',
    projection_view: projection ? qualifiedName(projection.view, 'projection.view').qualified : '',
    projection_columns_u: prefixed(all, 'u'),
    projection_columns_h: prefixed(all, 'h'),
    projection_columns_r: prefixed(all, 'r'),
    projection_scope_u: scopeExpression(scope, 'u'),
    scopes_function: qualifiedName(projection?.scopesFunction ?? 'public.rx_caller_scopes', 'projection.scopesFunction')
      .qualified,
    reader_roles: roleList(projection?.readers ?? ['authenticated'], 'projection.readers'),
    archive_function: archiveFunction.qualified,
    default_batch: String(batch),
    partition_select_w: prefixed(partition, 'w'),
    partition_match_hw: matchColumns(partition, 'h', 'w'),
    partition_match_ba: matchColumns(partition, 'b', 'a'),
    key_select_a: prefixed([...partition, ...key], 'a'),
    key_match_ap: matchColumns([...partition, ...key], 'a', 'p'),
    columns_a: prefixed(all, 'a'),
    columns_list: all.join(', '),
    columns_r: prefixed(all, 'r')
  });
}

/** 审计归档调度脚本的参数。 */
export interface AuditArchiveCronOptions {
  /** 归档函数，带 schema。 */
  archiveFunction: string;
  /** pg_cron 作业名。 */
  jobName: string;
  /** cron 表达式，例如 `'*\/10 * * * *'`。 */
  schedule: string;
  /** 归档早于这个时长的事件，例如 `'90 days'`。 */
  olderThan?: string;
  /** 每个分区热表里保留最新的条数。 */
  keepLatest?: number;
  /** 每次调度至多移动的行数，默认 5000。 */
  batch?: number;
  /** 先 `CREATE EXTENSION IF NOT EXISTS pg_cron`，默认 true。 */
  createExtension?: boolean;
  /** 文件开头的注释行。 */
  header?: readonly string[];
}

const cronPattern = /^[0-9*/,\- ]+$/;
const jobPattern = /^[a-z0-9][a-z0-9_-]*$/;
const intervalPattern = /^\d+ (seconds?|minutes?|hours?|days?|weeks?|months?|years?)$/;

/**
 * 渲染审计归档的 pg_cron 调度脚本：每次调度调用一次归档函数，至多移动一批。
 *
 * @param options - 参数
 * @returns 调度 SQL
 * @throws SqlTemplateError 两项策略都没给、或作业名、表达式、时长不合规
 */
export function auditArchiveCronSql(options: AuditArchiveCronOptions): string {
  const archiveFunction = qualifiedName(options.archiveFunction, 'archiveFunction').qualified;
  if (!jobPattern.test(options.jobName))
    throw new SqlTemplateError(`jobName must be lowercase words: ${options.jobName}`);
  if (!cronPattern.test(options.schedule))
    throw new SqlTemplateError(`schedule is not a cron expression: ${options.schedule}`);
  if (options.olderThan === undefined && options.keepLatest === undefined)
    throw new SqlTemplateError('the schedule needs olderThan, keepLatest or both');
  if (options.olderThan !== undefined && !intervalPattern.test(options.olderThan))
    throw new SqlTemplateError(`olderThan must look like '90 days': ${options.olderThan}`);
  const keep = options.keepLatest;
  if (keep !== undefined && (!Number.isInteger(keep) || keep < 0))
    throw new SqlTemplateError('keepLatest must be a non-negative integer');
  const batch = options.batch ?? 5000;
  if (!Number.isInteger(batch) || batch < 1) throw new SqlTemplateError('batch must be a positive integer');
  const age = options.olderThan === undefined ? 'NULL' : `interval ${sqlLiteral(options.olderThan)}`;
  const command = `SELECT ${archiveFunction}(${age}, ${keep ?? 'NULL'}, ${batch})`;
  return renderTemplate(readTemplate('audit-archive-cron'), {
    header: commentHeader(options.header),
    create_extension: options.createExtension ?? true,
    archive_function: archiveFunction,
    job_name: sqlLiteral(options.jobName),
    schedule: sqlLiteral(options.schedule),
    command: sqlLiteral(command)
  });
}
