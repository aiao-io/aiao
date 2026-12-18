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
  joinSqlSuite,
  menuIntegrationSuite,
  querySqlSuite,
  relationIntegrationSuite,
  rxAdapterSuite,
  sqliteClientBatchTimeoutSuite,
  sqliteClientSuite,
  sqliteRepositorySuite,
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
