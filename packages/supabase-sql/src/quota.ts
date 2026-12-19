import { partitionColumnsDdl, roleList } from './caller-grants.js';
import {
  commentHeader,
  qualifiedName,
  readTemplate,
  renderTemplate,
  sqlIdentifier,
  SqlTemplateError
} from './template.js';

/** 一项计量：用量列、限额覆盖值列，以及（可选）成员份额列。 */
export interface QuotaMetric {
  /** 用量表上的累计列，例如 `storage_bytes`。 */
  usage: string;
  /** 限额表上的覆盖值列，例如 `quota_storage`。 */
  limit: string;
  /** 成员表上该成员名下的用量列，例如 `branch_bytes`。 */
  member?: string;
}

/** 配额模板的各部分。 */
export type QuotaPart = 'tables' | 'columns' | 'meter';

/** 配额模板的参数。 */
export interface QuotaOptions {
  /** 限额表，带 schema（每个分区一行，例如工作区或团队表）。 */
  limitsTable: string;
  /** 用量表，带 schema（每个分区一行）。 */
  usageTable: string;
  /** 分区列（文本列），两张表的主键。 */
  partition: readonly string[];
  /** 各项计量。 */
  metrics: readonly QuotaMetric[];
  /** 成员份额所在的表（带 schema）；有计量带 `member` 列时必填。 */
  memberUsageTable?: string;
  /** 服务角色：授限额列的 SELECT 与用量列的 UPDATE；默认没有。 */
  serviceRoles?: readonly string[];
  /** 计量函数，带 schema；默认与用量表同 schema、名为 `consume_quota`。 */
  meterFunction?: string;
  /** 能执行计量函数的角色；默认没有（只有迁移所有者）。 */
  meterRoles?: readonly string[];
  /** 输出哪些部分，默认全部。 */
  parts?: readonly QuotaPart[];
  /** 末尾通知 PostgREST 重新加载结构缓存，默认 true。 */
  notify?: boolean;
  /** 包一层 `BEGIN` / `COMMIT`，默认 true。 */
  transaction?: boolean;
  /** 文件开头的注释行。 */
  header?: readonly string[];
}

function checkMetrics(metrics: readonly QuotaMetric[]) {
  if (!metrics.length) throw new SqlTemplateError('metrics needs at least one metric');
  return metrics.map(metric => ({
    usage: sqlIdentifier(metric.usage, 'metrics.usage'),
    limit: sqlIdentifier(metric.limit, 'metrics.limit'),
    member: metric.member === undefined ? undefined : sqlIdentifier(metric.member, 'metrics.member')
  }));
}

/**
 * 渲染配额模板：限额表与用量表（可选）、限额覆盖值列与用量列、成员份额列、原子计量函数。
 *
 * 口径：限额覆盖值可空、必须为正；用量从 0 起累计；计量函数 `consume_quota(分区…, 各项增量…, 各项默认限额…)` 用一条条件 UPDATE
 * 同时检查与扣减，并发请求在用量行上排队、按前一条提交后的值重新判定，不可超额；超限时什么都不扣、返回 false。
 *
 * @param options - 参数
 * @returns 迁移 SQL
 * @throws SqlTemplateError 参数不合规
 */
export function quotaSql(options: QuotaOptions): string {
  const partition = options.partition.map(column => sqlIdentifier(column, 'partition'));
  if (!partition.length) throw new SqlTemplateError('partition needs at least one column');
  const metrics = checkMetrics(options.metrics);
  const limits = qualifiedName(options.limitsTable, 'limitsTable');
  const usage = qualifiedName(options.usageTable, 'usageTable');
  const memberMetrics = metrics.filter(metric => metric.member !== undefined);
  if (memberMetrics.length && !options.memberUsageTable)
    throw new SqlTemplateError('metrics with a member column need memberUsageTable');
  const memberTable =
    memberMetrics.length ? qualifiedName(options.memberUsageTable ?? '', 'memberUsageTable') : undefined;
  const meter = qualifiedName(options.meterFunction ?? `${usage.schema}.consume_quota`, 'meterFunction');
  const parts = options.parts ?? ['tables', 'columns', 'meter'];
  const services = options.serviceRoles ?? [];
  const meterRoles = options.meterRoles ?? [];
  return renderTemplate(readTemplate('quota'), {
    header: commentHeader(options.header),
    transaction: options.transaction ?? true,
    notify: options.notify ?? true,
    tables: parts.includes('tables'),
    columns: parts.includes('columns'),
    meter: parts.includes('meter'),
    member_usage: memberTable !== undefined,
    service_roles_set: services.length > 0,
    service_roles: services.length ? roleList(services, 'serviceRoles') : '',
    meter_roles_set: meterRoles.length > 0,
    meter_roles: meterRoles.length ? roleList(meterRoles, 'meterRoles') : '',
    limits: limits.qualified,
    limits_name: limits.name,
    usage: usage.qualified,
    partition_columns_ddl: partitionColumnsDdl(partition),
    partition_list: partition.join(', '),
    limit_columns: metrics
      .map(metric => `ALTER TABLE ${limits.qualified} ADD COLUMN IF NOT EXISTS ${metric.limit} bigint;`)
      .join('\n'),
    limit_list: metrics.map(metric => metric.limit).join(', '),
    limit_checks: metrics.map(metric => `(${metric.limit} IS NULL OR ${metric.limit} > 0)`).join(' AND '),
    usage_columns: metrics
      .map(
        metric => `ALTER TABLE ${usage.qualified} ADD COLUMN IF NOT EXISTS ${metric.usage} bigint NOT NULL DEFAULT 0;`
      )
      .join('\n'),
    usage_list: metrics.map(metric => metric.usage).join(', '),
    member_columns: memberMetrics
      .map(
        metric =>
          `ALTER TABLE ${memberTable?.qualified ?? ''} ADD COLUMN IF NOT EXISTS ${metric.member ?? ''} bigint NOT NULL DEFAULT 0;`
      )
      .join('\n'),
    meter_function: meter.qualified,
    partition_params: partition.map(column => `p_${column} text`).join(', '),
    meter_params: [
      ...metrics.map(metric => `p_${metric.usage} bigint`),
      ...metrics.map(metric => `p_default_${metric.usage} bigint DEFAULT NULL`)
    ].join(', '),
    meter_types: [...partition.map(() => 'text'), ...metrics.flatMap(() => ['bigint', 'bigint'])].join(', '),
    meter_assignments: metrics.map(metric => `${metric.usage} = u.${metric.usage} + p_${metric.usage}`).join(', '),
    match_u_params: partition.map(column => `u.${column} = p_${column}`).join(' AND '),
    match_lu: partition.map(column => `l.${column} = u.${column}`).join(' AND '),
    meter_conditions: metrics
      .map(
        metric =>
          `(p_${metric.usage} <= 0 OR coalesce(l.${metric.limit}, p_default_${metric.usage}) IS NULL\n` +
          `        OR u.${metric.usage} + p_${metric.usage} <= coalesce(l.${metric.limit}, p_default_${metric.usage}))`
      )
      .join('\n      AND ')
  });
}
