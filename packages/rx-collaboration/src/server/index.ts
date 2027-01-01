/**
 * 服务端入口（`@aiao/rx-collaboration/server`）：装在别的仓库里的业务从这里起命令服务、安装与核对数据库、登记数据模式。
 * 只在 Node 里用，不进浏览器产物。环境变量与部署步骤见 README；`bootstrap.js` 与 `main.js` 两个命令是同一批函数的薄外壳。
 *
 * 部署与验收脚本也从这里取只读访问（`CollaborationReader`）、发命令的翻译（`entryRequestOf`、`adminReplyOf`）与权限常量：它们同时在
 * `.` 里，但 `.` 引入表格库，普通 Node 加载不了。
 */
export { diffRecords, type NamespaceOf } from '../changes.js';
export type { ChangedRecord, RecordCheck } from '../checks.js';
export {
  CollaborationError,
  demand,
  errorStatus,
  permissions,
  type Check,
  type Identity,
  type Permission,
  type SchemaManifest
} from '../model.js';
export type { ProtectionLevel } from '../protection.js';
export { supabaseReadSource, type ReadSource } from '../read-source.js';
export { CollaborationReader } from '../reader.js';
export { rolePresets, type RoleId } from '../roles.js';
export { parseSchemaManifest } from '../schema.js';
export type { TeamRequestFacts } from '../team-commands/request.js';
export {
  applicationReadCheck,
  readApplication,
  type ApplicationBaseline,
  type InstallApplication
} from './application.js';
export { archiveAudit, auditArchivePolicy, type AuditArchivePolicy } from './audit-archive.js';
export { initialProtection, schemaExitCode } from './bootstrap-task.js';
export {
  adminReplyOf,
  entryReads,
  entryRequestOf,
  type EntryReply,
  type EntryRequest,
  type TeamStateReads
} from './command-driver.js';
export { quotaSettings } from './config.js';
export type { CommandHandler } from './handler.js';
export { closeServer, listenPort } from './http.js';
export {
  TokenRejection,
  createIdentities,
  tokenRulesFromEnv,
  type HostVerifier,
  type Identities,
  type TokenRejectionReason,
  type TokenRules
} from './identity.js';
export {
  readInstallBaseline,
  verifyInstallSet,
  type InstallBaseline,
  type VerifyInstallOptions
} from './install-check.js';
export {
  ChangeLogReview,
  InstallRefused,
  detectStartPoint,
  generateApplicationBaseline,
  installAdmin,
  platformSqlDirectory,
  teamScripts,
  teamSqlDirectory,
  type InstallConnection,
  type InstallMode,
  type InstallOptions,
  type InstallReport,
  type SingleConnection,
  type StartPoint,
  type StartPointKind
} from './install.js';
export { exampleMigrations, migrationsDirectory, readMigrations, type Migration } from './migrate.js';
export { deploymentFiles, packageFiles, type DeploymentFiles, type PackageFiles } from './package-files.js';
export {
  CollaborationRepository,
  confirmedAccount,
  type AccountSource,
  type SchemaRegistration
} from './repository.js';
export {
  collaborationRuntime,
  nodeEntry,
  type CollaborationRuntime,
  type EntrySettings,
  type PoolSettings,
  type RuntimeOptions
} from './runtime.js';
export { servicePasswordStatement, serviceRole } from './service-role.js';
export { collaborationService, type CollaborationService } from './start.js';
export { hostRefusalState } from './team-extension.js';
