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
import { sqliteOfficialFactory } from './sqlite-official-factory.js';

adapterConstructionSuite(sqliteOfficialFactory);
bigintBinaryClientSuite(sqliteOfficialFactory);
bigintBinaryEntitySuite(sqliteOfficialFactory);

rxAdapterSuite(sqliteOfficialFactory);
sqliteRepositorySuite(sqliteOfficialFactory);
systemSchemaMigrationSuite(sqliteOfficialFactory);
sqliteClientSuite(sqliteOfficialFactory);
sqliteClientBatchTimeoutSuite(sqliteOfficialFactory);
createSqliteClientSuite(sqliteOfficialFactory);

joinSqlSuite(sqliteOfficialFactory);
querySqlSuite(sqliteOfficialFactory);
tableIndexSuite(sqliteOfficialFactory);
transactionSqliteResultSuite(sqliteOfficialFactory);

crudIntegrationSuite(sqliteOfficialFactory);
customPrimaryKeySuite(sqliteOfficialFactory);
relationIntegrationSuite(sqliteOfficialFactory);
menuIntegrationSuite(sqliteOfficialFactory);
cascadeMutationSuite(sqliteOfficialFactory);
entityAccessRulesSuite(sqliteOfficialFactory);
grantTakenTimeSuite(sqliteOfficialFactory);
treeIntegrationSuite(sqliteOfficialFactory);

versionBranchSuite(sqliteOfficialFactory);
undoRedoSuite(sqliteOfficialFactory);
worktreeTableSetSuite(sqliteOfficialFactory);

// 本机存储套件（US-042 / US-242 / US-243）。
storageUsageSuite(sqliteOfficialFactory);
storageInspectionSuite(sqliteOfficialFactory);
identityDataRemovalSuite(sqliteOfficialFactory);
