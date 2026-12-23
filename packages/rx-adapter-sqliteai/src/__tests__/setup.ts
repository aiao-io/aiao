/**
 * sqliteai 适配器的共享套件设置。
 *
 * 从 @aiao/rx-adapter-sqlite-core 导入所有共享测试套件函数，
 * 并使用 sqliteai AdapterFactory 调用它们。
 */
import {
  bigintBinaryClientSuite,
  bigintBinaryEntitySuite,
  cascadeMutationSuite,
  createSqliteClientSuite,
  crudIntegrationSuite,
  customPrimaryKeySuite,
  entityAccessRulesSuite,
  grantTakenTimeSuite,
  identityDataRemovalSuite,
  joinSqlSuite,
  menuIntegrationSuite,
  querySqlSuite,
  relationIntegrationSuite,
  rxAdapterSuite,
  sqliteClientBatchTimeoutSuite,
  sqliteClientSuite,
  sqliteRepositorySuite,
  storageInspectionSuite,
  storageUsageSuite,
  systemSchemaMigrationSuite,
  tableIndexSuite,
  transactionSqliteResultSuite,
  treeIntegrationSuite,
  undoRedoSuite,
  versionBranchSuite,
  worktreeTableSetSuite
} from '@aiao/rx-adapter-sqlite-core/testing';
import { sqliteaiFactory } from './sqliteai-factory.js';

// 核心功能套件。
bigintBinaryClientSuite(sqliteaiFactory);
bigintBinaryEntitySuite(sqliteaiFactory);
rxAdapterSuite(sqliteaiFactory);
sqliteRepositorySuite(sqliteaiFactory);
systemSchemaMigrationSuite(sqliteaiFactory);
sqliteClientSuite(sqliteaiFactory);
sqliteClientBatchTimeoutSuite(sqliteaiFactory);
createSqliteClientSuite(sqliteaiFactory);

// SQL 生成套件（集成）。
joinSqlSuite(sqliteaiFactory);
querySqlSuite(sqliteaiFactory);
tableIndexSuite(sqliteaiFactory);
transactionSqliteResultSuite(sqliteaiFactory);

// CRUD 与实体套件。
crudIntegrationSuite(sqliteaiFactory);
customPrimaryKeySuite(sqliteaiFactory);
relationIntegrationSuite(sqliteaiFactory);
menuIntegrationSuite(sqliteaiFactory);
cascadeMutationSuite(sqliteaiFactory);
entityAccessRulesSuite(sqliteaiFactory);
grantTakenTimeSuite(sqliteaiFactory);
treeIntegrationSuite(sqliteaiFactory);

// 版本管理套件。
versionBranchSuite(sqliteaiFactory);
undoRedoSuite(sqliteaiFactory);
worktreeTableSetSuite(sqliteaiFactory);

// 本机存储套件（US-042 / US-242 / US-243）。
storageUsageSuite(sqliteaiFactory);
storageInspectionSuite(sqliteaiFactory);
identityDataRemovalSuite(sqliteaiFactory);
