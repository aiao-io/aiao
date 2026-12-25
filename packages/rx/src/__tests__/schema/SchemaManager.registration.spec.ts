/**
 * @fileoverview 建表批次与实体注册冲突检测（宿主侧）。
 *
 * @remarks
 * 本文件盯的是 `SchemaManager` 那份**登记簿**：谁进 `config.entities`、进几次、撞名时怎么拒。
 * 其中「系统表」这一档已不再是一份静态清单——核心只自带四张，其余由插件经
 * {@link registerSystemEntities} 追加、并记在**贡献方自己那个实例**上。所以这里挂一个
 * **假贡献方**（见 {@link probeContribution}），让「贡献确实接上了注入这一侧」在本文件里
 * 有一条非平凡的证据：没有它，`expect(config.entities).toEqual([...database.systemEntities])`
 * 就是拿同一份核心清单和自己比，贡献接线整条断掉也照样绿。
 *
 * 假的而不是真的，是因为核心**认不得**插件的类：epic-006 那十张表在 `@aiao/rx-plugin-working-tree`
 * 里，它们各自长什么样由那个包自己的
 * `src/__tests__/system/system-entity-registration.spec.ts` 守。
 */

import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { EntityBase } from '../../entity/entity-base.js';
import { SYSTEM_ENTITY_PERMISSIONS } from '../../entity/entity-permissions.js';
import { Entity } from '../../entity/entity.decorator.js';
import type { EntityType } from '../../entity/entity.interface.js';
import {
  PropertyType,
  RelationKind,
  SyncType,
  type EntityRelationManyToManyMetadata
} from '../../entity/metadata-options.interface.js';
import type { EntityMetadata } from '../../entity/metadata.interface.js';
import type { IRepository } from '../../repository/repository.interface.js';
import { AiaoRxAdapterLocalBase, type IAiaoRxAdapter } from '../../rx-adapter.js';
import type { AiaoRxSystemContribution } from '../../rx-plugin-system.js';
import type { Plugin } from '../../rx-plugin.js';
import { getEntityMetadata } from '../../rx-utils.js';
import type { MigrationType } from '../../rx.interface.js';
import { AiaoRxBranch } from '../../system/branch.js';
import { capabilityWatermarkName } from '../../system/capability-watermark.js';
import { AiaoRxMigration } from '../../system/migration.js';
import { fakeTableRef } from '../fixtures/fake-table-ref.js';

interface CreateTablesCall {
  entityTypes: EntityType[];
  entities: InstanceType<EntityType>[];
}

const createRepository = <T extends EntityType>(rows: InstanceType<T>[] = []): IRepository<T> => ({
  find: async () => rows,
  count: async () => rows.length,
  create: async entity => entity,
  update: async entity => entity,
  remove: async entity => entity
});

/**
 * 假贡献方的唯一一张系统表。
 *
 * @remarks
 * 它存在的意义只有一个：让「系统表登记簿是活视图」在本文件里可证伪。核心自带的那四张
 * 无论接线通不通都会在 `config.entities` 里，只有一张**不是核心写的**表能区分两种情况。
 */
@Entity({
  namespace: 'rx',
  name: 'SchemaRegistrationProbeState',
  tableName: 'rx_schema_registration_probe_state',
  log: false,
  permissions: SYSTEM_ENTITY_PERMISSIONS,
  properties: [{ name: 'branchId', type: PropertyType.string }]
})
class SchemaRegistrationProbeState extends EntityBase {
  branchId!: string;
}

const PROBE_PACKAGE = '@example/rx-plugin-schema-registration-probe';
const PROBE_MIGRATION_NAME = '0001-schema-registration-probe';

const probeContribution: AiaoRxSystemContribution = {
  capability: 'schemaRegistrationProbe',
  version: 1,
  packageSpecifier: PROBE_PACKAGE,
  entities: [SchemaRegistrationProbeState],
  createInitialRows: (entityManager, context) => {
    const row = entityManager.instantiate(SchemaRegistrationProbeState);
    row.branchId = context.branchIds[0];
    return [row];
  },
  createMigrations: () => [{ name: PROBE_MIGRATION_NAME, up: async () => undefined, down: async () => undefined }],
  // 六个成员都是必填：宿主在 `connect()` 收尾、`create_branch` 与 `remove_branch` 结尾是**无条件**
  // 遍历贡献去调后三个的，本文件用不上也不能省，省掉不是「没有这项贡献」，是当场 TypeError。
  bootstrapExisting: async () => undefined,
  writeBranchRows: async () => undefined,
  removeBranchRows: async () => undefined,
  prepareBranchSwitch: async () => undefined,
  takeOverBranchSwitch: async () => 'not_applicable' as const,
  settleBranchSwitchFailure: async () => undefined
};

const probePlugin: Plugin = () => ({
  name: 'schemaRegistrationProbe',
  system: probeContribution,
  install: () => undefined
});

/**
 * 贡献方的能力认领行；由宿主自动追加在贡献方自己的迁移**之后**。
 *
 * @remarks
 * 这里只钉住它**在不在**那一批水位线里。它和贡献自身迁移的相对次序在新库与既有库两条路上
 * 并不相同（`createMigrationWatermarks()` 按序 map，`runMigrations()` 先 `localeCompare` 排序），
 * 那件事归 `__tests__/AiaoRx.migration-watermark.spec.ts`。
 */
const PROBE_CLAIM_ROW = capabilityWatermarkName(probeContribution);

class TestLocalAdapter implements IAiaoRxAdapter {
  readonly #connectErrors: Error[];
  readonly name = 'schema-manager-registration';
  readonly checkedTables: EntityType[] = [];
  readonly createTablesCalls: CreateTablesCall[] = [];
  connectCalls = 0;
  disconnectCalls = 0;
  transactionCalls = 0;

  constructor(
    private readonly tableExists: (entityType: EntityType) => boolean = () => false,
    connectErrors: Error[] = []
  ) {
    this.#connectErrors = [...connectErrors];
  }

  /**
   * 它被注册成 `sync.local` 的适配器，因此必须能跑完 `connect()` 的本地引导。
   *
   * @remarks
   * 两个方法都照 {@link AiaoRxAdapterLocalBase} 的默认实现取 no-op：不持久化系统 schema、
   * 没有引导窗的适配器就是这个口径。从前 `connect()` 用 `?.()` 调它们，缺着也能跑绿 ——
   * 那条静默路径已经换成 `assertLocalAdapterCapabilities` 的显式判定。
   */
  migrateSystemSchema(): Promise<void> {
    return Promise.resolve();
  }

  /** 见 {@link TestLocalAdapter.migrateSystemSchema} */
  completeBootstrap(): void {
    // no-op：这个测试替身没有引导窗
  }

  /** 取基类的默认实现：分步跑迁移、补缺表 */
  upgradeEntityTables(...args: Parameters<AiaoRxAdapterLocalBase['upgradeEntityTables']>): Promise<void> {
    return AiaoRxAdapterLocalBase.prototype.upgradeEntityTables.apply(this as unknown as AiaoRxAdapterLocalBase, args);
  }

  async connect(): Promise<IAiaoRxAdapter> {
    this.connectCalls += 1;
    const error = this.#connectErrors.shift();
    if (error) throw error;
    return this;
  }

  async disconnect(): Promise<void> {
    this.disconnectCalls += 1;
  }

  async version(): Promise<string> {
    return '1.0.0';
  }

  getRepository<T extends EntityType, RT extends IRepository<T> = IRepository<T>>(): RT {
    return createRepository<T>() as RT;
  }

  async saveMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    return entities;
  }

  async removeMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    return entities;
  }

  async mutations<T extends EntityType>(): Promise<InstanceType<T>[]> {
    return [];
  }

  async isTableExisted(EntityType: EntityType): Promise<boolean> {
    this.checkedTables.push(EntityType);
    return this.tableExists(EntityType);
  }

  async createTables(EntityTypes: EntityType[], entities: InstanceType<EntityType>[] = []): Promise<boolean> {
    this.createTablesCalls.push({ entityTypes: [...EntityTypes], entities: [...entities] });
    return true;
  }

  async transaction<T extends () => Promise<unknown>>(fun: T): Promise<Awaited<ReturnType<T>>> {
    this.transactionCalls += 1;
    return (await fun()) as Awaited<ReturnType<T>>;
  }

  /**
   * 引导期事务：既有库上的「未认领能力守卫」那一次读，与随后贡献方的系统迁移，走的都是这一条。
   *
   * @remarks
   * 不复用 {@link TestLocalAdapter.transaction} 的计数 —— `transactionCalls` 是
   * 「补建缺表没有开用户事务」那条断言的依据，把引导期的事务并进去会让它恒为非零。
   * executor 的仓库/写入一律转回适配器自身，与 {@link MockLocalAdapter} 同口径。
   */
  async bootstrapTransaction<T extends (executor: unknown) => Promise<unknown>>(
    fun: T
  ): Promise<Awaited<ReturnType<T>>> {
    const executor = {
      id: 'schema-manager-registration-bootstrap',
      state: 'active',
      query: async () => ({ rowsAffected: 0, rows: [], columns: [] }),
      tableRef: fakeTableRef,
      mutations: async () => [],
      getRepository: () => createRepository(),
      saveMany: async (entities: InstanceType<EntityType>[]) => entities,
      removeMany: async (entities: InstanceType<EntityType>[]) => entities,
      mergeChanges: async () => undefined,
      run: (inner: (nested: unknown) => Promise<unknown>) => inner(executor)
    };
    return (await fun(executor)) as Awaited<ReturnType<T>>;
  }
}

const databases = new Set<AiaoRx>();
let databaseIndex = 0;

const createDatabase = (entities: EntityType[], migrations?: MigrationType[]): AiaoRx => {
  databaseIndex += 1;
  const database = new AiaoRx({
    dbName: `schema-manager-registration-${databaseIndex}`,
    entities,
    migrations,
    sync: {
      local: { adapter: 'schema-manager-registration' },
      type: SyncType.None
    }
  });
  database.adapter('schema-manager-registration', () => new TestLocalAdapter());
  // 必须在 `init()` 之前——贡献了系统能力的插件晚于 `init()` 才 `use()` 会被宿主当场拒绝。
  // 全文件统一挂：建表清单按实例算，漏挂一个库，那个库就少一张表，而本文件多处断言拿
  // `database.systemEntities` 当基准，读起来会像是断言本身在漂。
  database.use(probePlugin);
  databases.add(database);
  return database;
};

const requireRelation = (metadata: EntityMetadata, name: string) => {
  const relation = metadata.relationMap.get(name);
  if (!relation) throw new Error(`relation '${name}' is required`);
  return relation;
};

const requireManyToManyRelation = (metadata: EntityMetadata, name: string): EntityRelationManyToManyMetadata => {
  const relation = requireRelation(metadata, name);
  if (relation.kind !== RelationKind.MANY_TO_MANY) {
    throw new Error(`relation '${name}' must be many-to-many`);
  }
  return relation;
};

afterEach(async () => {
  await Promise.all(Array.from(databases, database => database.disconnectAll()));
  databases.clear();
});

describe('SchemaManager 建表与实体注册冲突检测', () => {
  it('creates the system schema and main branch for an empty database', async () => {
    const adapter = new TestLocalAdapter();
    const database = createDatabase([]);
    database.adapter(adapter.name, () => adapter);

    await expect(database.connect(adapter.name)).resolves.toBe(adapter);

    // 断言「注入的就是本实例那一份清单」，不再手抄类名：手抄的那份每加一张系统表就得改
    // 一次，改漏了断言仍然为真，等于没有门禁。基准是 `database.systemEntities`
    // （核心五张 + 本实例的贡献）而不是模块级的 `SYSTEM_ENTITIES`：后者只增不减，
    // 同进程别的库 use() 过的贡献也在里面，拿它当基准等于把跨实例污染写进断言。
    expect(database.config.entities).toEqual([...database.systemEntities]);
    // 上一条是拿清单和它自己比，贡献接线整条断掉也会绿。补这一条把它钉成非平凡的：
    // 探针那张表进得了 `config.entities`，靠的是 `use()` → 实例级清单 →
    // `SchemaManager.init()` 这一整条链，断在任一环这里都会红。
    expect(database.config.entities).toContain(SchemaRegistrationProbeState);
    expect(adapter.createTablesCalls).toHaveLength(1);
    expect(adapter.createTablesCalls[0].entityTypes).toEqual(database.config.entities);
    // 首装随建表一次写入的初始行：主分支 + 贡献方初始行 + 两条系统迁移水位线。
    // 这里只钉住「一次写完、该在的都在」，次序与各行字段归
    // `__tests__/AiaoRx.migration-watermark.spec.ts`。
    const [firstEntity] = adapter.createTablesCalls[0].entities;
    expect(firstEntity).toBeInstanceOf(AiaoRxBranch);
    expect(firstEntity).toMatchObject({ activated: true, id: 'main' });
    // 贡献方拿到的是**建表那一刻确实存在**的分支集合，不是一个空上下文：新库上恰好是 main。
    expect(
      adapter.createTablesCalls[0].entities.filter(entity => entity instanceof SchemaRegistrationProbeState)
    ).toEqual([expect.objectContaining({ branchId: 'main' })]);
    expect(
      adapter.createTablesCalls[0].entities
        .filter((entity): entity is AiaoRxMigration => entity instanceof AiaoRxMigration)
        .map(record => record.name)
    ).toEqual([PROBE_MIGRATION_NAME, PROBE_CLAIM_ROW, expect.stringMatching(/^__rx_bootstrap__/)]);
  });

  it('adds only missing tables when an existing schema has no migrations', async () => {
    @Entity({
      name: 'AddedTable',
      tableName: 'added_rows',
      properties: [{ name: 'value', type: PropertyType.string }]
    })
    class AddedTable extends EntityBase {}

    const adapter = new TestLocalAdapter(EntityType => EntityType !== AddedTable);
    const database = createDatabase([AddedTable], []);
    database.adapter(adapter.name, () => adapter);

    await database.connect(adapter.name);

    expect(adapter.checkedTables[0]).toBe(AiaoRxMigration);
    expect(adapter.transactionCalls).toBe(0);
    expect(adapter.createTablesCalls).toEqual([{ entityTypes: [AddedTable], entities: [] }]);
  });

  it('propagates adapter failures, retries without duplicate schema state, and tears down repeatedly', async () => {
    const connectFailure = new Error('adapter connect failed');
    const adapter = new TestLocalAdapter(() => false, [connectFailure]);
    const database = createDatabase([]);
    database.adapter(adapter.name, () => adapter);

    await expect(database.connect(adapter.name)).rejects.toBe(connectFailure);
    await expect(database.connect(adapter.name)).resolves.toBe(adapter);

    expect(adapter.connectCalls).toBe(2);
    expect(database.config.entities.filter(EntityType => EntityType === AiaoRxBranch)).toHaveLength(1);

    const entityCount = database.config.entities.length;
    database.init();
    database.schemaManager.init();
    expect(database.config.entities).toHaveLength(entityCount);

    await database.disconnectAll();
    await database.disconnectAll();
    expect(adapter.disconnectCalls).toBe(1);
  });

  it('indexes generated, related, namespaced, and renamed entities idempotently', () => {
    @Entity({
      name: 'GeneratedRecord',
      namespace: 'audit',
      tableName: 'generated_rows',
      properties: [{ name: 'title', type: PropertyType.string }],
      relations: [
        {
          name: 'source',
          kind: RelationKind.MANY_TO_ONE,
          mappedEntity: 'GeneratorSource',
          mappedNamespace: 'catalog',
          mappedProperty: 'records'
        }
      ]
    })
    class GeneratedRecord extends EntityBase {}

    @Entity({
      name: 'GeneratorSource',
      namespace: 'catalog',
      tableName: 'source_rows',
      repository: 'GeneratedRepository',
      properties: [{ name: 'name', type: PropertyType.string }],
      relations: [
        {
          name: 'records',
          kind: RelationKind.ONE_TO_MANY,
          mappedEntity: 'GeneratedRecord',
          mappedNamespace: 'audit',
          mappedProperty: 'source'
        }
      ]
    })
    class GeneratorSource extends EntityBase {}

    @Entity({
      name: 'Article',
      namespace: 'catalog',
      properties: [{ name: 'title', type: PropertyType.string }],
      relations: [
        {
          name: 'tags',
          kind: RelationKind.MANY_TO_MANY,
          mappedEntity: 'Tag',
          mappedProperty: 'articles'
        }
      ]
    })
    class Article extends EntityBase {}

    @Entity({
      name: 'Tag',
      namespace: 'catalog',
      properties: [{ name: 'label', type: PropertyType.string }],
      relations: [
        {
          name: 'articles',
          kind: RelationKind.MANY_TO_MANY,
          mappedEntity: 'Article',
          mappedProperty: 'tags'
        }
      ]
    })
    class Tag extends EntityBase {}

    @Entity({
      name: 'Account',
      relations: [
        {
          name: 'profile',
          kind: RelationKind.ONE_TO_ONE,
          mappedEntity: 'Profile',
          mappedProperty: 'account'
        }
      ]
    })
    class Account extends EntityBase {}

    @Entity({
      name: 'Profile',
      relations: [
        {
          name: 'account',
          kind: RelationKind.ONE_TO_ONE,
          mappedEntity: 'Account',
          mappedProperty: 'profile'
        }
      ]
    })
    class Profile extends EntityBase {}

    @Entity({
      name: 'OrphanChild',
      properties: [{ name: 'value', type: PropertyType.string }]
    })
    class OrphanChild extends EntityBase {}

    @Entity({
      name: 'OrphanParent',
      relations: [
        {
          name: 'children',
          kind: RelationKind.ONE_TO_MANY,
          mappedEntity: 'OrphanChild',
          mappedProperty: 'parent'
        }
      ]
    })
    class OrphanParent extends EntityBase {}

    const database = createDatabase([GeneratorSource, Article, Tag, Account, Profile, OrphanParent, OrphanChild]);
    const defaultRepository = database.getRepositoryConfig('Repository');
    if (!defaultRepository) throw new Error("Repository 'Repository' is required");

    const generatedFrom: EntityMetadata[] = [];
    database.repository('GeneratedRepository', {
      ...defaultRepository,
      entityGenerator: metadata => {
        generatedFrom.push(metadata);
        return [GeneratedRecord, GeneratorSource];
      }
    });

    const catalogScope: Record<string, unknown> = { retained: true };
    Object.defineProperty(database, 'catalog', {
      configurable: true,
      enumerable: true,
      value: catalogScope,
      writable: true
    });

    database.init();

    const sourceMetadata = getEntityMetadata(GeneratorSource);
    const recordMetadata = getEntityMetadata(GeneratedRecord);
    const articleMetadata = getEntityMetadata(Article);
    const tagMetadata = getEntityMetadata(Tag);
    const accountMetadata = getEntityMetadata(Account);
    const orphanParentMetadata = getEntityMetadata(OrphanParent);
    const articleTags = requireManyToManyRelation(articleMetadata, 'tags');
    const tagArticles = requireManyToManyRelation(tagMetadata, 'articles');

    expect(generatedFrom).toEqual([sourceMetadata]);
    expect(database.schemaManager.getEntityType('GeneratedRecord', 'audit')).toBe(GeneratedRecord);
    expect(database.schemaManager.getEntityMetadata('GeneratedRecord', 'audit')).toBe(recordMetadata);
    expect(database.schemaManager.getEntityTypeByTableName('generated_rows', 'audit')).toBe(GeneratedRecord);
    expect(database.schemaManager.getEntityMetadataByTableName('generated_rows', 'audit')).toBe(recordMetadata);
    expect(database.schemaManager.getEntityTypeByTableName('missing', 'audit')).toBeUndefined();
    expect(database.schemaManager.getEntityMetadataByTableName('missing', 'audit')).toBeUndefined();
    // RXD-008：'GeneratedRecord' 是实体的 name，不是它的 tableName（真正的 tableName 是
    // 'generated_rows'）—— 按 tableName 查询时不应该退化去按 name 命中，否则调用方会拿到
    // 语义不同的错误实体
    expect(database.schemaManager.getEntityTypeByTableName('GeneratedRecord', 'audit')).toBeUndefined();
    expect(database.schemaManager.getEntityMetadataByTableName('GeneratedRecord', 'audit')).toBeUndefined();

    expect(catalogScope).toMatchObject({ Article, GeneratorSource, Tag, retained: true });
    expect((database as AiaoRx & { audit: Record<string, unknown> }).audit.GeneratedRecord).toBe(GeneratedRecord);
    expect((database as AiaoRx & { Account: typeof Account }).Account).toBe(Account);

    expect(articleTags.junctionEntityType).toBe(tagArticles.junctionEntityType);
    expect(database.config.entities).toContain(articleTags.junctionEntityType);
    expect(
      database.schemaManager.findMappedRelation(sourceMetadata, requireRelation(sourceMetadata, 'records'))
    ).toEqual({
      metadata: recordMetadata,
      relation: requireRelation(recordMetadata, 'source')
    });
    expect(
      database.schemaManager.findMappedRelation(recordMetadata, requireRelation(recordMetadata, 'source'))
    ).toEqual({
      metadata: sourceMetadata,
      relation: requireRelation(sourceMetadata, 'records')
    });
    expect(
      database.schemaManager.findMappedRelation(accountMetadata, requireRelation(accountMetadata, 'profile'))
    ).toEqual({
      metadata: getEntityMetadata(Profile),
      relation: requireRelation(getEntityMetadata(Profile), 'account')
    });
    expect(database.schemaManager.findMappedRelation(articleMetadata, articleTags)).toEqual({
      metadata: tagMetadata,
      relation: tagArticles
    });
    expect(
      database.schemaManager.findMappedRelation(orphanParentMetadata, requireRelation(orphanParentMetadata, 'children'))
    ).toBeUndefined();

    const field = database.schemaManager.getFieldRelations(sourceMetadata, 'records.title');
    expect(field.property).toBe(recordMetadata.propertyMap.get('title'));
    expect(field.propertyName).toBe('title');
    expect(field.isForeignKey).toBe(false);
    expect(field.relations).toEqual([
      { metadata: sourceMetadata, relation: requireRelation(sourceMetadata, 'records') }
    ]);

    const foreignKey = database.schemaManager.getFieldRelations(recordMetadata, 'source.id');
    expect(foreignKey.property).toBe(sourceMetadata.propertyMap.get('id'));
    expect(foreignKey.propertyName).toBe('sourceId');
    expect(foreignKey.isForeignKey).toBe(true);

    const nested = database.schemaManager.getFieldRelations(sourceMetadata, 'records.source.name');
    expect(nested.property).toBe(sourceMetadata.propertyMap.get('name'));
    expect(nested.relations).toHaveLength(2);

    expect(() => database.schemaManager.getFieldRelations(sourceMetadata, 'name')).toThrow(
      "field 'name' 必须是关联属性查询"
    );
    expect(() => database.schemaManager.getFieldRelations(sourceMetadata, 'missing.title')).toThrow(
      "relation 'missing' not found"
    );
    expect(() => database.schemaManager.getFieldRelations(sourceMetadata, 'records.missing')).toThrow(
      "property 'missing' not found"
    );

    const entityCount = database.config.entities.length;
    database.schemaManager.init();

    expect(database.config.entities).toHaveLength(entityCount);
    expect(new Set(database.config.entities).size).toBe(entityCount);
    expect(generatedFrom).toEqual([sourceMetadata, sourceMetadata]);
  });

  it('rejects a many-to-many relation without its mapped relation', () => {
    @Entity({ name: 'UnmappedTag' })
    class UnmappedTag extends EntityBase {}

    @Entity({
      name: 'BrokenArticle',
      relations: [
        {
          name: 'tags',
          kind: RelationKind.MANY_TO_MANY,
          mappedEntity: 'UnmappedTag',
          mappedProperty: 'articles'
        }
      ]
    })
    class BrokenArticle extends EntityBase {}

    const database = createDatabase([BrokenArticle, UnmappedTag]);

    // 报错要点名双方，否则用户只知道"某处"少了反向关系
    expect(() => database.init()).toThrow(/BrokenArticle\.tags/);
    expect(() => database.init()).toThrow(/UnmappedTag/);
    expect(() => database.init()).toThrow(/articles/);
  });

  it('rejects two different entities registered with the same name in the same namespace (RXD-008)', () => {
    @Entity({ name: 'DupName' })
    class DupNameA extends EntityBase {}

    @Entity({ name: 'DupName' })
    class DupNameB extends EntityBase {}

    const database = createDatabase([DupNameA, DupNameB]);

    expect(() => database.init()).toThrow(/DupName/);
  });

  it('rejects two different entities registered with the same tableName in the same namespace (RXD-008)', () => {
    // RealEntity 显式把 tableName 设成 'OtherTable'；NameCollidesWithTableName 没有指定
    // tableName，按 metadata-transition 的默认规则 tableName 会退化成它自己的 name ——
    // 也就是评审点名的「某实体名等于另一表名」场景
    @Entity({ name: 'RealEntity', tableName: 'OtherTable' })
    class RealEntity extends EntityBase {}

    @Entity({ name: 'OtherTable' })
    class NameCollidesWithTableName extends EntityBase {}

    const database = createDatabase([RealEntity, NameCollidesWithTableName]);

    expect(() => database.init()).toThrow(/OtherTable/);
  });

  it('does not fall back to name-keyed lookup when querying by tableName (RXD-008)', () => {
    @Entity({ name: 'FallbackProbe', tableName: 'fallback_probe_table' })
    class FallbackProbe extends EntityBase {}

    const database = createDatabase([FallbackProbe]);
    database.init();

    // 真正的 tableName 查询必须继续可用
    expect(database.schemaManager.getEntityTypeByTableName('fallback_probe_table', 'public')).toBe(FallbackProbe);
    // 用实体的 name（不是它的 tableName）去查，不应该退化命中同一个实体
    expect(database.schemaManager.getEntityTypeByTableName('FallbackProbe', 'public')).toBeUndefined();
    expect(database.schemaManager.getEntityMetadataByTableName('FallbackProbe', 'public')).toBeUndefined();
  });

  it('rejects two parallel many-to-many relations between the same entities instead of silently sharing one junction table (RXD-009)', () => {
    @Entity({
      name: 'DualUser',
      relations: [
        {
          name: 'ownedTeams',
          kind: RelationKind.MANY_TO_MANY,
          mappedEntity: 'DualTeam',
          mappedProperty: 'owners'
        },
        {
          name: 'managedTeams',
          kind: RelationKind.MANY_TO_MANY,
          mappedEntity: 'DualTeam',
          mappedProperty: 'managers'
        }
      ]
    })
    class DualUser extends EntityBase {}

    @Entity({
      name: 'DualTeam',
      relations: [
        {
          name: 'owners',
          kind: RelationKind.MANY_TO_MANY,
          mappedEntity: 'DualUser',
          mappedProperty: 'ownedTeams'
        },
        {
          name: 'managers',
          kind: RelationKind.MANY_TO_MANY,
          mappedEntity: 'DualUser',
          mappedProperty: 'managedTeams'
        }
      ]
    })
    class DualTeam extends EntityBase {}

    const database = createDatabase([DualUser, DualTeam]);

    // ownedTeams/owners 与 managedTeams/managers 是两条不同的关系，只是恰好连接同一对实体。
    // 中间表命名只按实体名排序拼接（DualTeam_DualUser），两条关系会算出同一个 key——
    // 必须 fail-fast 拒绝，而不是让后处理的 managedTeams 静默复用 ownedTeams 已生成的中间表，
    // 把「谁拥有哪个团队」和「谁管理哪个团队」混成一份数据
    expect(() => database.init()).toThrow(/中间表命名冲突/);
  });

  it('rejects two self-referential many-to-many relations on the same entity instead of silently sharing one junction table (RXD-009)', () => {
    @Entity({
      name: 'SocialUser',
      relations: [
        {
          name: 'friends',
          kind: RelationKind.MANY_TO_MANY,
          mappedEntity: 'SocialUser',
          mappedProperty: 'friends'
        },
        {
          name: 'blockedUsers',
          kind: RelationKind.MANY_TO_MANY,
          mappedEntity: 'SocialUser',
          mappedProperty: 'blockedBy'
        },
        {
          name: 'blockedBy',
          kind: RelationKind.MANY_TO_MANY,
          mappedEntity: 'SocialUser',
          mappedProperty: 'blockedUsers'
        }
      ]
    })
    class SocialUser extends EntityBase {}

    const database = createDatabase([SocialUser]);

    // friends（对称自关联）与 blockedUsers/blockedBy（非对称自关联）是两条不同的自关联关系。
    // 中间表命名只看实体名，自己连接自己都算 SocialUser_SocialUser，同样会撞 key——同样必须 fail-fast，
    // 而不是让后处理的 blockedUsers/blockedBy 静默复用 friends 已生成的中间表
    expect(() => database.init()).toThrow(/中间表命名冲突/);
  });
});
