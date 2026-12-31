/**
 * 真实 consumer 编译负载 —— 由 `tsconfig.publish.json`（strict + NodeNext + `paths: {}`）
 * 编译，因此走的是发布物的 `exports` / `types` 解析，而不是工作区源码别名。
 *
 * RXT-028：本文件必须覆盖 `public-contract/baseline.json` 里的**每一个**导出名。
 * 早先只 import 了 11 个符号，其余 41 个的类型入口从未被任何 consumer 校验过 ——
 * `.d.ts` 缺失、种类改变、子路径 types 解析失效都不会让 build 失败。
 * 运行时的名称 / 种类基线由 `scripts/verify-public-contract.mjs` 承担，二者互补。
 *
 * 覆盖是否完整由 `src/__tests__/public-contract-consumer.spec.ts` 按 baseline 机械对账（RV-01a1bbbcfca2：
 * 整个 `./check-constraint` 入口与另外 6 个新增导出曾漏在这里，声明缺失时门禁照样通过）。
 */
import {
  cleanupSqliteTestAdapter,
  clearEntityRecords,
  connectWithoutSyncOverride,
  createLockedSeeder,
  defineSyncOverrideNote,
  ENTITY_FIELD_VALUE_CASES,
  ENTITY_FIELDS_EXPECTATIONS,
  ENTITY_FIELDS_FIXTURE_METADATA,
  ENTITY_FIELDS_FIXTURE_RESOLVER,
  ENTITY_FIELDS_PARSE_REJECTIONS,
  entityFieldsWireField,
  expectObservableSequence,
  generateTestDbName,
  getE2eDbName,
  installSearchDemoTestApi,
  makeEntityFieldsDescriptor,
  makeEntityFieldsWire,
  makeEntityFieldsWireDraft,
  makeSearchParityArticles,
  makeSearchParityComments,
  mergeCreatedIntoCursorPage,
  openSyncOverrideDatabase,
  SEARCH_PARITY_ARTICLES,
  SEARCH_PARITY_COMMENTS,
  SingleTabBroadcastChannel,
  SYNC_OVERRIDE_CONTROL_ERROR_PATTERN,
  SYNC_OVERRIDE_DATABASE_SYNC,
  SYNC_OVERRIDE_DECLARED,
  SYNC_OVERRIDE_EFFECTIVE,
  SYNC_OVERRIDE_LOCAL_ADAPTER,
  SYNC_OVERRIDE_REMOTE_ADAPTER,
  SYNC_OVERRIDE_SEED_TITLES,
  SYNC_OVERRIDE_WRITE_TITLE,
  SYNC_REJECTIONS_FIXTURE,
  SYNC_REJECTIONS_NEXT_ROUND_FIXTURE,
  version,
  withSeedLock,
  type CursorRowLike,
  type EntityFieldExpectation,
  type EntityFieldsParseRejection,
  type EntityFieldsWireDraft,
  type EntityFieldValueCase,
  type SyncOverrideHarness,
  type SyncOverrideNoteLike,
  type SyncOverrideNoteType
} from '@aiao/rx-test';
import {
  checkConstraintFixtures,
  CheckQtyItem,
  CheckRangeItem,
  CheckXorItem,
  conditionalUniqueFixtures,
  ConditionalUniqueRevision,
  exclusionFixtures,
  ExclusionLine,
  ExclusionLineSlot,
  ExclusionOccurrence,
  ExclusionSegment,
  runCheckConstraintWriteBehaviorSuite,
  runConditionalUniqueWriteBehaviorSuite,
  runExclusionWriteBehaviorSuite,
  runUniqueWriteOrderSuite,
  type CheckConstraintSuiteDatabase,
  type CheckConstraintSuiteDatabaseOptions,
  type CheckConstraintSuiteFactory,
  type CheckConstraintSuiteVersionManager
} from '@aiao/rx-test/check-constraint';
import {
  ENCRYPTED_SENTINELS,
  EncryptedAuditedUser,
  EncryptedUser,
  queryCountOf,
  registerQueryCount,
  runBigIntBinaryEncryptedSuite,
  runChangeLogSuite,
  runCrudSuite,
  runLifecycleSuite,
  runQueryValidationSuite,
  runTamperSuite,
  SENTINEL_API,
  SENTINEL_CC,
  SENTINEL_CC_ROTATED,
  SENTINEL_JSON
} from '@aiao/rx-test/encrypted';
import {
  Account,
  Article,
  AuditLog,
  CatalogItem,
  Comment,
  Contract,
  ENTITIES as entityTypes,
  FileLarge,
  FileNode,
  Invoice,
  MenuLarge,
  MenuSimple,
  PublicCatalogItem,
  SortableFileLarge,
  SortableFileNode,
  SortableMenuLarge,
  SortableMenuSimple,
  Task,
  TenantNote,
  Todo,
  TypeDemo,
  TypeDemoNative,
  type TaskStaticTypes,
  type TodoStaticTypes
} from '@aiao/rx-test/entities';
import {
  QcContractBlob,
  QcContractMapped,
  QcContractMember,
  QcContractRecipe,
  QcContractTeam,
  runQueryCacheRowContractSuite,
  type QueryCacheRowContractImpl
} from '@aiao/rx-test/query-cache-contract';
import {
  Attribute,
  AttributeValue,
  Category,
  IdCard,
  Order,
  OrderItem,
  Product,
  ENTITIES as shopEntityTypes,
  SKU,
  SKUAttributes,
  User,
  type UserStaticTypes
} from '@aiao/rx-test/shop';
import {
  runManualOrderSuite,
  SortableItem,
  SortableList,
  SortableListItem,
  SortableTodo,
  type ManualOrderSuiteDatabase,
  type ManualOrderSuiteDatabaseOptions,
  type ManualOrderSuiteFactory,
  type ManualOrderSuiteOptions
} from '@aiao/rx-test/sortable';
import {
  createUnexecutedMigrations,
  freshDbName,
  runBootstrapAtomicitySuite,
  runReadinessSuite,
  runTransactionIsolationSuite,
  TransactionContractFailure,
  TransactionContractNote
} from '@aiao/rx-test/transaction';
import {
  runTreeSiblingUniqueSuite,
  TreeFile,
  TreeMenu,
  type TreeSiblingUniqueSuiteOptions,
  type TreeUniqueSuiteDatabase,
  type TreeUniqueSuiteDatabaseOptions,
  type TreeUniqueSuiteFactory
} from '@aiao/rx-test/tree-unique';
import {
  runUniqueViolationSuite,
  UniqueViolationAdvanced,
  uniqueViolationFixtures,
  UniqueViolationItem,
  UniqueViolationSlot,
  type UniqueViolationSuiteDatabase,
  type UniqueViolationSuiteDatabaseOptions,
  type UniqueViolationSuiteFactory
} from '@aiao/rx-test/unique-violation';

const todo = new Todo();
const product = new Product();
const encryptedUser = new EncryptedUser();
declare const todoFindOptions: TodoStaticTypes['findOptions'];
// 可排序树实体（US-031）的 sortOrder 必须是非空 string：声明成可空时，这一行在 strict 下编译失败
const sortableTreeKeys: readonly string[] = [
  new SortableMenuSimple().sortOrder,
  new SortableMenuLarge().sortOrder,
  new SortableFileNode().sortOrder,
  new SortableFileLarge().sortOrder
];

// Task 的 orderBy 字段集里必须有 sortOrder——生成器漏了手动排序列，三端 todo 页的显式排序就写不出来
const taskFindAllOptions: TaskStaticTypes['findAllOptions'] = {
  where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] },
  orderBy: [
    { field: 'completed', sort: 'asc' },
    { field: 'sortOrder', sort: 'asc' },
    { field: 'id', sort: 'asc' }
  ]
};
declare const shopUserFindOptions: UserStaticTypes['findOptions'];

// tree-unique 的四个类型导出在这里被真实消费：只 import 不使用的话，
// 类型入口解析失败仍能编译通过（RXT-024 的同一教训）。
declare const treeUniqueFactory: TreeUniqueSuiteFactory;
declare const treeUniqueDatabaseOptions: TreeUniqueSuiteDatabaseOptions;
declare const treeUniqueDatabase: TreeUniqueSuiteDatabase;
declare const uniqueViolationFactory: UniqueViolationSuiteFactory;
declare const uniqueViolationDatabaseOptions: UniqueViolationSuiteDatabaseOptions;
declare const uniqueViolationDatabase: UniqueViolationSuiteDatabase;
const treeUniqueOptions: TreeSiblingUniqueSuiteOptions = { factory: treeUniqueFactory };

// sortable 的四个类型导出同样要被真实消费，理由同上。
declare const manualOrderFactory: ManualOrderSuiteFactory;
declare const manualOrderDatabaseOptions: ManualOrderSuiteDatabaseOptions;
declare const manualOrderDatabase: ManualOrderSuiteDatabase;
const manualOrderOptions: ManualOrderSuiteOptions = { factory: manualOrderFactory };

// query-cache-contract 的接入点类型同样要被真实消费，理由同上。
declare const queryCacheContractImpl: QueryCacheRowContractImpl;

// 游标窗口夹具的行结构类型，理由同上。
declare const cursorRow: CursorRowLike;

// US-012 字段描述夹具的四个类型导出同样要被真实消费，理由同上。
declare const fieldExpectation: EntityFieldExpectation;
declare const fieldValueCase: EntityFieldValueCase;
declare const fieldsParseRejection: EntityFieldsParseRejection;
declare const fieldsWireDraft: EntityFieldsWireDraft;

// check-constraint 的四个类型导出同样要被真实消费，理由同上。
declare const checkConstraintFactory: CheckConstraintSuiteFactory;
declare const checkConstraintDatabaseOptions: CheckConstraintSuiteDatabaseOptions;
declare const checkConstraintDatabase: CheckConstraintSuiteDatabase;
declare const checkConstraintVersionManager: CheckConstraintSuiteVersionManager;

// US-026 实例级同步覆盖夹具的三个类型导出，理由同上。
declare const syncOverrideHarness: SyncOverrideHarness;
const syncOverrideNote: SyncOverrideNoteType = defineSyncOverrideNote();
const syncOverrideRow: SyncOverrideNoteLike = new syncOverrideNote();

void [
  // root
  version,
  generateTestDbName,
  getE2eDbName,
  expectObservableSequence,
  cleanupSqliteTestAdapter,
  clearEntityRecords,
  createLockedSeeder,
  installSearchDemoTestApi,
  withSeedLock,
  makeSearchParityArticles,
  makeSearchParityComments,
  mergeCreatedIntoCursorPage([cursorRow], [cursorRow], undefined, 1),
  SEARCH_PARITY_ARTICLES,
  SEARCH_PARITY_COMMENTS,
  ENTITY_FIELDS_FIXTURE_METADATA.name,
  ENTITY_FIELDS_FIXTURE_RESOLVER,
  makeEntityFieldsDescriptor().dtoVersion,
  makeEntityFieldsWire(),
  makeEntityFieldsWireDraft().fields,
  entityFieldsWireField(fieldsWireDraft, 'title'),
  ENTITY_FIELDS_EXPECTATIONS,
  ENTITY_FIELD_VALUE_CASES,
  ENTITY_FIELDS_PARSE_REJECTIONS,
  fieldExpectation.valueType,
  fieldValueCase.rule,
  fieldsParseRejection.apply,
  openSyncOverrideDatabase,
  connectWithoutSyncOverride,
  syncOverrideHarness.remoteFactoryCalls(),
  syncOverrideRow.title,
  new SingleTabBroadcastChannel(),
  SYNC_OVERRIDE_CONTROL_ERROR_PATTERN,
  SYNC_OVERRIDE_DATABASE_SYNC,
  SYNC_OVERRIDE_DECLARED,
  SYNC_OVERRIDE_EFFECTIVE,
  SYNC_OVERRIDE_LOCAL_ADAPTER,
  SYNC_OVERRIDE_REMOTE_ADAPTER,
  SYNC_OVERRIDE_SEED_TITLES,
  SYNC_OVERRIDE_WRITE_TITLE,
  SYNC_REJECTIONS_FIXTURE,
  SYNC_REJECTIONS_NEXT_ROUND_FIXTURE,
  // check-constraint
  CheckQtyItem,
  CheckXorItem,
  CheckRangeItem,
  checkConstraintFixtures,
  ConditionalUniqueRevision,
  conditionalUniqueFixtures,
  ExclusionOccurrence,
  ExclusionSegment,
  ExclusionLine,
  ExclusionLineSlot,
  exclusionFixtures,
  runCheckConstraintWriteBehaviorSuite,
  runConditionalUniqueWriteBehaviorSuite,
  runExclusionWriteBehaviorSuite,
  runUniqueWriteOrderSuite,
  checkConstraintFactory.name,
  checkConstraintDatabaseOptions.dbName,
  checkConstraintDatabase.dispose,
  checkConstraintVersionManager.history,
  // encrypted
  encryptedUser,
  EncryptedAuditedUser,
  ENCRYPTED_SENTINELS,
  SENTINEL_API,
  SENTINEL_CC,
  SENTINEL_CC_ROTATED,
  SENTINEL_JSON,
  runBigIntBinaryEncryptedSuite,
  runChangeLogSuite,
  runCrudSuite,
  runLifecycleSuite,
  runQueryValidationSuite,
  runTamperSuite,
  registerQueryCount,
  queryCountOf,
  // entities
  todoFindOptions,
  taskFindAllOptions,
  entityTypes,
  todo,
  new Task().sortOrder,
  sortableTreeKeys,
  Account,
  Article,
  AuditLog,
  CatalogItem,
  Comment,
  Contract,
  Invoice,
  FileLarge,
  FileNode,
  MenuLarge,
  MenuSimple,
  PublicCatalogItem,
  SortableFileLarge,
  SortableFileNode,
  SortableMenuLarge,
  SortableMenuSimple,
  TenantNote,
  TypeDemo,
  TypeDemoNative,
  // shop
  shopEntityTypes,
  product,
  shopUserFindOptions,
  Attribute,
  AttributeValue,
  Category,
  IdCard,
  Order,
  OrderItem,
  SKU,
  SKUAttributes,
  User,
  // transaction
  runReadinessSuite,
  runTransactionIsolationSuite,
  runBootstrapAtomicitySuite,
  createUnexecutedMigrations,
  freshDbName,
  TransactionContractFailure,
  new TransactionContractNote(),
  // query-cache-contract
  runQueryCacheRowContractSuite,
  queryCacheContractImpl.name,
  new QcContractRecipe().title,
  new QcContractMapped().authorName,
  new QcContractBlob().payload,
  new QcContractTeam().teamName,
  new QcContractMember().nickName,
  // tree-unique
  runTreeSiblingUniqueSuite,
  new TreeFile().name,
  new TreeMenu().title,
  treeUniqueOptions,
  treeUniqueDatabaseOptions.dbName,
  treeUniqueDatabase.countRows,
  // sortable
  runManualOrderSuite,
  new SortableItem().sortOrder,
  new SortableList().title,
  new SortableListItem().listId,
  new SortableTodo().completed,
  manualOrderOptions,
  manualOrderDatabaseOptions.dbName,
  manualOrderDatabase.dispose,
  // unique-violation
  runUniqueViolationSuite,
  new UniqueViolationSlot().label,
  new UniqueViolationItem().label,
  new UniqueViolationAdvanced().code,
  uniqueViolationFixtures,
  uniqueViolationFactory.name,
  uniqueViolationDatabaseOptions.dbName,
  uniqueViolationDatabase.dispose
];
