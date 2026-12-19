/**
 * sqlite-wasm adapter 测试套件入口
 *
 * 使用 memory VFS，全部在浏览器环境（vitest browser）中运行。
 */
import {
  adapterConstructionSuite,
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
import { sqliteWasmFactory } from './sqlite-wasm-factory.js';

// 构造。
adapterConstructionSuite(sqliteWasmFactory);
bigintBinaryClientSuite(sqliteWasmFactory);
bigintBinaryEntitySuite(sqliteWasmFactory);

// 核心功能。
rxAdapterSuite(sqliteWasmFactory);
sqliteRepositorySuite(sqliteWasmFactory);
systemSchemaMigrationSuite(sqliteWasmFactory);
sqliteClientSuite(sqliteWasmFactory);
sqliteClientBatchTimeoutSuite(sqliteWasmFactory);
createSqliteClientSuite(sqliteWasmFactory);

// SQL 生成。
joinSqlSuite(sqliteWasmFactory);
querySqlSuite(sqliteWasmFactory);
tableIndexSuite(sqliteWasmFactory);
transactionSqliteResultSuite(sqliteWasmFactory);

// CRUD 与实体。
crudIntegrationSuite(sqliteWasmFactory);
customPrimaryKeySuite(sqliteWasmFactory);
relationIntegrationSuite(sqliteWasmFactory);
menuIntegrationSuite(sqliteWasmFactory);
cascadeMutationSuite(sqliteWasmFactory);
entityAccessRulesSuite(sqliteWasmFactory);
grantTakenTimeSuite(sqliteWasmFactory);
treeIntegrationSuite(sqliteWasmFactory);

// 版本管理。
versionBranchSuite(sqliteWasmFactory);
undoRedoSuite(sqliteWasmFactory);
worktreeTableSetSuite(sqliteWasmFactory);

// 本机存储套件（US-042 / US-242 / US-243）。
storageUsageSuite(sqliteWasmFactory);
storageInspectionSuite(sqliteWasmFactory);
identityDataRemovalSuite(sqliteWasmFactory);
