/**
 * 服务端入口（`@aiao/rx-collaboration/server`）：装在别的仓库里的业务从这里起命令服务、安装与核对数据库、登记数据模式。
 * 只在 Node 里用，不进浏览器产物。环境变量与部署步骤见 README；`bootstrap.js` 与 `main.js` 两个命令是同一批函数的薄外壳。
 */
export type { ChangedRecord, RecordCheck } from '../checks.js';
export { CollaborationError, demand, errorStatus, type Check, type Identity, type SchemaManifest } from '../model.js';
export type { ProtectionLevel } from '../protection.js';
export { parseSchemaManifest } from '../schema.js';
export {
  applicationReadCheck,
  readApplication,
  type ApplicationBaseline,
  type InstallApplication
} from './application.js';
export { archiveAudit, auditArchivePolicy, type AuditArchivePolicy } from './audit-archive.js';
export { initialProtection, schemaExitCode } from './bootstrap-task.js';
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
export { packageFiles, type PackageFiles } from './package-files.js';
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
