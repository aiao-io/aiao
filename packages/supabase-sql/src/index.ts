/**
 * `@aiao/supabase-sql`：参数化的 Supabase SQL 模板。
 *
 * 六套模板（`templates/*.sql`）按参数渲染成 SQL。前五套是迁移，由使用方提交进自己的迁移目录；最后一套升级旧库时用：
 * - {@link callerGrantsSql}：授权快照 `rx_caller_grants()` / `rx_caller_scopes()` 与成员表；
 * - {@link membersSql}：成员命令（列成员、改权限与移出、退出；授予不超出授予者自己的权限、至少留一名 manage）；
 * - {@link auditArchiveSql} / {@link auditArchiveCronSql}：审计热表、归档表与分批归档函数、合并只读投影、pg_cron 调度；
 * - {@link invitationsSql}：邀请表、预览与命令（令牌只存摘要、原子一次性消费、邮箱已验证）；
 * - {@link quotaSql}：限额与用量、原子计量；
 * - {@link entityTablesSql}：照应用的实体定义补齐服务端的表（登记同步、加列、填回只在日志里的值、文本列改成 JSON）。
 *
 * @packageDocumentation
 */
export {
  auditArchiveCronSql,
  auditArchiveSql,
  type AuditArchiveCronOptions,
  type AuditArchiveIndex,
  type AuditArchiveOptions,
  type AuditArchivePart,
  type AuditColumn
} from './audit-archive.js';
export {
  callerGrantsSql,
  teamPermissions,
  type CallerGrantsOptions,
  type CallerGrantsPart,
  type MembersTable,
  type TeamPermission
} from './caller-grants.js';
export {
  entityTablesSql,
  type EntityTableMetadata,
  type EntityTableProperty,
  type EntityTableRelation,
  type EntityTableSync,
  type EntityTablesOptions
} from './entity-tables.js';
export {
  invitationsSql,
  type InvitationTokenArgument,
  type InvitationsOptions,
  type InvitationsPart
} from './invitations.js';
export { membersSql, type MembersFunctions, type MembersOptions, type MembersPart } from './members.js';
export { quotaSql, type QuotaMetric, type QuotaOptions, type QuotaPart } from './quota.js';
export { SqlTemplateError, readTemplate, renderTemplate, type TemplateName, type TemplateValues } from './template.js';
