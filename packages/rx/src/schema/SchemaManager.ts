import { needArray } from '@aiao/utils';
import { AiaoRx } from '../AiaoRx.js';
import { AiaoRxError } from '../AiaoRxError.js';
import { EntityBase } from '../entity/entity-base.js';
import { Entity } from '../entity/entity.decorator.js';
import { EntityType } from '../entity/entity.interface.js';
import { setSafeObjectKey } from '../entity/entity.utils.js';
import generate_many_to_many_entity, { ManyToManyRelation } from '../entity/many-to-many-entity.js';
import {
  EntityPropertyMetadata,
  EntityRelationManyToManyMetadata,
  EntityRelationMetadata,
  OnDeleteAction,
  RelationKind
} from '../entity/metadata-options.interface.js';
import { EntityMetadata } from '../entity/metadata.interface.js';
import { getEntityMetadata } from '../rx-utils.js';

/**
 * 获取实体缓存 key
 * @param name - 实体名称
 * @param namespace - 命名空间
 * @returns 缓存键
 */
const get_entity_cache_key = (name: string, namespace?: string) => namespace + ':' + name;

/** 中间表的两端按 `namespace:name` 排序：从哪一端发现这条关系都得到同样的顺序 */
const sort_endpoints = (a: EntityMetadata, b: EntityMetadata): readonly [EntityMetadata, EntityMetadata] =>
  get_entity_cache_key(a.name, a.namespace) <= get_entity_cache_key(b.name, b.namespace) ? [a, b] : [b, a];

/**
 * 删除父行时会改写子行的外键动作：级联删除、置空、置默认；`RESTRICT` / `NO ACTION` 只拒绝，不写子行。
 * 按字符串认：`onDelete` 既可以写枚举，也可以写同值的字面量（如 `'SET NULL'`）。
 */
const DELETE_REWRITE_ACTIONS: ReadonlySet<string> = new Set<string>([
  OnDeleteAction.CASCADE,
  OnDeleteAction.SET_NULL,
  OnDeleteAction.SET_DEFAULT
]);
const rewritesOnDelete = (action: string | undefined): boolean =>
  action !== undefined && DELETE_REWRITE_ACTIONS.has(action);

/** 反向关系的互补 kind：一对多的反面是多对一，一对一 / 多对多的反面是自身 */
const REVERSE_RELATION_KIND: Record<RelationKind, RelationKind> = {
  [RelationKind.ONE_TO_MANY]: RelationKind.MANY_TO_ONE,
  [RelationKind.MANY_TO_ONE]: RelationKind.ONE_TO_MANY,
  [RelationKind.ONE_TO_ONE]: RelationKind.ONE_TO_ONE,
  [RelationKind.MANY_TO_MANY]: RelationKind.MANY_TO_MANY
};

/**
 * 查找当前关系属性的映射关系
 */
type FindMappedRelationResult<T> =
  | {
      metadata: EntityMetadata;
      relation: T;
    }
  | undefined;

/**
 * SchemaManager 实现。
 */
export class SchemaManager {
  #metadata_map = new Map<string, EntityMetadata>();
  #entity_map = new Map<string, EntityType>();
  #tableName_entity_map = new Map<string, EntityType>();
  #tableName_metadata_map = new Map<string, EntityMetadata>();
  #junction_relation_map = new Map<string, Set<EntityRelationMetadata>>();
  #generated = new Set<EntityType>();
  /** 仓储生成的实体 key → 生成它的源实体 key：同一个源重入时沿用第一次登记的类 */
  #generated_source = new Map<string, string>();
  /** 本实例生成的多对多中间表类 */
  #junctions = new Set<EntityType>();
  /** 中间表 key → 它的两端，按 `namespace:name` 排序（US-228） */
  #junction_endpoints = new Map<string, readonly [EntityMetadata, EntityMetadata]>();
  /** 构造期就在实例上的 AiaoRx 字段（{@link SchemaManager} 在 AiaoRx 构造函数里创建，此时没有接入方代码跑过） */
  readonly #instance_fields: ReadonlySet<PropertyKey>;

  /**
   * 本实例 `init()` 时生成的实体类：仓储 `entityGenerator` 的产物与多对多中间表（US-313）
   *
   * @remarks
   * 它们也在 `config.entities` 里，但不是接入方声明的。另开一个实例（如只读检出位的快照库）时不能把它们
   * 当作要克隆的实体传进去：新实例的 `SchemaManager` 会自己再生成一份，两份同名就撞命名冲突。
   */
  get generatedEntities(): readonly EntityType[] {
    return [...this.#generated];
  }

  constructor(protected readonly rx: AiaoRx) {
    this.#instance_fields = new Set(Reflect.ownKeys(rx));
  }

  /**
   * 注册全部实体元数据，并把缺失的系统表补进 `config.entities`。
   *
   * @remarks
   * 补表是**逐张判定**的，不拿任何一张当「注入过了」的哨兵。
   * 此前这里写的是 `if (!entities.includes(AiaoRxBranch)) entities.push(...SYSTEM_ENTITIES)`，
   * 而 `AiaoRxBranch` / `AiaoRxChange` / `AiaoRxMigration` / `AiaoRxSync` 四张表都从 `src/index.ts`
   * 公开导出 —— 接入方只要在自己的 `entities` 里写了其中的 `AiaoRxBranch`（要给它加关系、
   * 要在 devtools 里单独注册，都会这么写），整批系统表就一张都不会补进来。
   *
   * 在 epic-006 之前这个后果还藏得住：会写 `AiaoRxBranch` 的人通常四张一起写，缺的那部分
   * 恰好是空集。现在装了 `@aiao/rx-plugin-working-tree` 的库有 14 张，其中 10 张**不对外
   * 导出**，接入方没有任何写法能把它们列全，于是必然缺表 —— 症状是首次 `commit()` 时
   * `entityManager.instantiate(CommitBranchRef)` 抛 `need init rx`，一条读不出主语的错。
   *
   * 逐张判定同时保住了原来那个哨兵真正在解决的问题：`entities` 是 `config` 上那个**可变
   * 数组本身**，`init()` 在 disconnect → reconnect 时会重跑，无条件 push 会让它无限增长。
   *
   * 清单取自 {@link AiaoRx.systemEntities}（核心五张 + **本实例** `use()` 过的贡献），
   * 不是模块级的 `SYSTEM_ENTITIES`。后者是判定用的活视图、只增不减：拿它来注入，进程里
   * 只要有任何一个库装了某个贡献方，没装的库也会被建出那些表、吃它们的迁移。
   */
  init() {
    const { entities } = this.rx.config;
    for (const EntityClass of this.rx.systemEntities) {
      if (!entities.includes(EntityClass)) entities.push(EntityClass);
    }
    // 计算缓存所有实体定义
    new Set(entities).forEach(entity => {
      const metadata = getEntityMetadata(entity);
      const { name, namespace } = metadata;
      const key = get_entity_cache_key(name, namespace);
      // 同一个实体（同一个 class）在 reinit（如 disconnect→reconnect）时会被再次注册，
      // 只有当同一个 key 被两个不同的 class 争抢时才是真正的命名冲突，需要 fail-fast，
      // 否则 Map.set 会静默覆盖，调用方后续通过 name 查到的会是「碰巧后注册」的那一个实体
      const existingEntity = this.#entity_map.get(key);
      if (existingEntity && existingEntity !== entity) {
        throw new AiaoRxError(`实体命名冲突：namespace '${namespace}' 下已存在名为 '${name}' 的实体，不能重复注册`);
      }
      this.#metadata_map.set(key, metadata);
      this.#entity_map.set(key, entity);

      const config = this.rx.getRepositoryConfig(metadata.repository);
      if (config?.entityGenerator) {
        const RepositoryClass = config.entityGenerator(metadata);
        needArray(RepositoryClass).forEach(generated => this.#register_generated(generated, key, entities));
      }
    });

    // 生成多对多关系
    //
    // 遍历 relationMap（跨继承链合并）而不是 relations（仅本类声明）：关系声明在父类上时，
    // 子类的 relations 是空的 —— 中间表不会生成，子类 relationMap 里那份克隆的
    // junctionEntityType 也永远是 undefined，运行时 relation-cache 拿它去
    // getEntityMetadata(undefined) 抛裸错。反向查找（findMappedRelation）早就是这个口径了。
    this.#metadata_map.forEach(metadata =>
      metadata.relationMap.forEach(relation => {
        // 生成多对多关系中间表
        if (relation.kind === RelationKind.MANY_TO_MANY) {
          const relationManyToMany = relation as EntityRelationManyToManyMetadata;

          const mapped = this.findMappedRelation(metadata, relationManyToMany);
          if (!mapped) {
            throw new AiaoRxError(
              `多对多关系 '${metadata.name}.${relationManyToMany.name}' 找不到反向关系：` +
                `期望实体 '${relationManyToMany.mappedNamespace}.${relationManyToMany.mappedEntity}' 上存在属性 ` +
                `'${relationManyToMany.mappedProperty}' 且其 mappedEntity 指回 '${metadata.name}'。` +
                `关系声明在父类上时，每个具体子类都需要一条指回自己的反向关系。`
            );
          }

          // 生成中间表
          const metadataOptions = generate_many_to_many_entity([
            { metadata, relation: relationManyToMany },
            mapped as ManyToManyRelation
          ]);

          const key = get_entity_cache_key(metadataOptions.name, metadataOptions.namespace);
          // 中间表命名只按参与的两个实体名排序拼接（见 generate_many_to_many_entity），不含关系属性名，
          // 所以同一对实体之间的多条并行多对多关系（如 User.ownedTeams/Team.owners 与
          // User.managedTeams/Team.managers）、或同一实体上的多条自关联，天然会算出同一个 key。
          // 用参与生成这个 key 的两个关系对象身份做校验：
          // 同一条关系在双向遍历（A→B 一次，B→A 一次）或 schemaManager.init() 重入时
          // 会带着完全相同的一对 relation 引用重新走到这里，属于合法重放；
          // 只有两个不同的关系对撞到同一个 key，才是真正的中间表命名冲突，需要 fail-fast——
          // 这里不改名自动消歧（中间表名是持久化的物理表名，改名等于破坏性 schema 变更），
          // 而是要求调用方显式改用不同的实体名/命名空间来错开物理表
          const relationPair = new Set<EntityRelationMetadata>([relationManyToMany, mapped.relation]);
          const existingRelationPair = this.#junction_relation_map.get(key);
          if (
            existingRelationPair &&
            !(existingRelationPair.has(relationManyToMany) && existingRelationPair.has(mapped.relation))
          ) {
            throw new AiaoRxError(
              `中间表命名冲突：namespace '${metadataOptions.namespace}' 下已存在名为 '${metadataOptions.name}' 的多对多中间表，关系 '${metadata.name}.${relationManyToMany.name}' 不能复用同一张表`
            );
          }
          this.#junction_relation_map.set(key, relationPair);

          // 已登记的只能是本实例早先生成的那张中间表（双向遍历、init() 重入）。接入方声明的同名实体
          // 不是中间表：没有两端外键，拿它当 junctionEntityType 会让多对多查询与写入落到不兼容的表上
          const existingJunction = this.#entity_map.get(key);
          if (existingJunction !== undefined && !this.#junctions.has(existingJunction)) {
            throw new AiaoRxError(
              `中间表命名冲突：namespace '${metadataOptions.namespace}' 下已有名为 '${metadataOptions.name}' 的实体，关系 '${metadata.name}.${relationManyToMany.name}' 的多对多中间表不能复用它`
            );
          }
          if (existingJunction === undefined) {
            @Entity(metadataOptions)
            class MappedClass extends EntityBase {}
            const mappedMetadata = getEntityMetadata(MappedClass);
            this.#metadata_map.set(key, mappedMetadata);
            this.#entity_map.set(key, MappedClass);
            this.#generated.add(MappedClass);
            this.#junctions.add(MappedClass);
            entities.push(MappedClass);
          }
          const junctionEntityType = this.#entity_map.get(key);
          if (!junctionEntityType) {
            throw new AiaoRxError(`多对多中间表 '${key}' 注册后仍未取到实体类`);
          }
          this.#junction_endpoints.set(key, sort_endpoints(metadata, mapped.metadata));
          // 两端都要赋值：反向端的 relation 是它自己 relationMap 里的克隆，
          // 只赋正向端时，从反向属性发起的查询依旧拿不到中间表
          relationManyToMany.junctionEntityType = junctionEntityType;
          (mapped.relation as EntityRelationManyToManyMetadata).junctionEntityType = junctionEntityType;
        }
      })
    );

    // 先核对全部命名空间与 public 实体名，再往实例上挂：中途抛错不能留下挂了一半、不可删除的属性
    this.#metadata_map.forEach((metadata, key) => this.#assert_mountable(metadata, this.#entity_map.get(key)!));

    // 构建 tableName 反向索引 + 将实体引用添加到 rx
    this.#metadata_map.forEach((metadata, key) => {
      const { name, namespace, tableName } = metadata;
      const entityForKey = this.#entity_map.get(key)!;

      const tableKey = get_entity_cache_key(tableName, namespace);
      // 与上面的 name 冲突检查同理：tableName 默认等于 name，
      // 「实体 A 显式指定的 tableName」撞上「实体 B 的 name（或 B 默认的 tableName）」
      // 是完全可能发生的真实场景，Map.set 静默覆盖会让 getEntityTypeByTableName 返回错误的实体
      const existingTableEntity = this.#tableName_entity_map.get(tableKey);
      if (existingTableEntity && existingTableEntity !== entityForKey) {
        throw new AiaoRxError(
          `表名冲突：namespace '${namespace}' 下已存在使用表名 '${tableName}' 的实体，实体 '${name}' 不能注册同一个表名`
        );
      }
      this.#tableName_entity_map.set(tableKey, entityForKey);
      this.#tableName_metadata_map.set(tableKey, metadata);

      setSafeObjectKey(this.#namespace_scope(namespace), name, entityForKey);
    });
  }

  /**
   * 查找当前关系属性的映射关系
   * @param relation 当前关系属性
   */
  findMappedRelation(
    meta: EntityMetadata,
    relation: EntityRelationMetadata
  ): FindMappedRelationResult<EntityRelationMetadata> {
    // 反向关系的身份 = 两端 property 名互指 + 两端 entity/namespace 互指 + kind 互补。
    //
    // 少校验任何一项都会在「同两个实体之间存在多条并行关系」时命中错的那条：
    // 原本 ONE_TO_ONE 只看「kind 相同 + mappedEntity 指回来」，DualDoc.owner 会命中
    // DualParty 上声明在前的 auditedDoc；ONE_TO_MANY / MANY_TO_ONE 也各只校验半边字段。
    //
    // 补齐后不需要再做「匹配不唯一就 fail-fast」：`mapped.name === relation.mappedProperty`
    // 已经把候选约束到唯一一个属性名上，而属性名在单个实体内本就唯一。
    const expectedKind = REVERSE_RELATION_KIND[relation.kind];
    const filterFn = (mapped: EntityRelationMetadata): boolean =>
      mapped.kind === expectedKind &&
      mapped.name === relation.mappedProperty &&
      mapped.mappedProperty === relation.name &&
      mapped.mappedEntity === meta.name &&
      mapped.mappedNamespace === meta.namespace;

    for (const metadata of this.#metadata_map.values()) {
      if (metadata.name !== relation.mappedEntity || metadata.namespace !== relation.mappedNamespace) {
        continue;
      }
      // 用 relationMap（跨继承链合并）而不是 relations（仅本类声明），
      // 否则反向关系声明在父类上时永远找不到
      for (const mapped of metadata.relationMap.values()) {
        if (filterFn(mapped)) return { metadata, relation: mapped };
      }
    }
    return void 0;
  }

  /**
   * 通过查询条件的字段找出关系数组
   * @param field 查询条件的字段
   */
  getFieldRelations(metadata: EntityMetadata, field: string): GetFieldRelationsResult {
    if (!field.includes('.')) throw new AiaoRxError(`field '${field}' 必须是关联属性查询`);
    const relations: { metadata: EntityMetadata; relation: EntityRelationMetadata }[] = [];
    const properties = field.split('.');
    const lastIndex = properties.length - 1;
    let meta = metadata;
    let property: EntityPropertyMetadata;
    let isForeignKey: boolean = false;
    let propertyName: string = '';
    // 当查询 `xxxx.id` 时候，检查 `xxxx` 属性是否是外键, 如果是 fk 优先使用 `xxxId` 形式
    if (properties.length === 2 && properties[1] == 'id') {
      isForeignKey = meta.foreignKeyRelationMap.has(`${properties[0]}Id`);
      propertyName = properties[0] + 'Id';
    }
    for (let index = 0; index < properties.length; index++) {
      const prop = properties[index];
      if (index === lastIndex) {
        const found = meta.propertyMap.get(prop);
        if (!found) throw new AiaoRxError(`property '${prop}' not found`);
        property = found;
      } else {
        const relation = meta.relationMap.get(prop);
        if (!relation) throw new AiaoRxError(`relation '${prop}' not found`);
        relations.push({ relation, metadata: meta });
        meta = this.getEntityMetadata(relation.mappedEntity, relation.mappedNamespace)!;
      }
    }

    return {
      property: property!,
      propertyName: propertyName || property!.name,
      isForeignKey: isForeignKey!,
      relations
    } satisfies GetFieldRelationsResult;
  }

  /**
   * 是不是本实例为多对多关系生成的中间表（US-228）
   *
   * @param target - 实体类或实体元数据，按 `namespace` + `name` 认
   * @returns 生成的中间表为 `true`；接入方声明的实体（哪怕形状像中间表）为 `false`
   */
  isJunctionEntity(target: EntityType | EntityMetadata): boolean {
    return this.junctionEndpointsOf(target) !== undefined;
  }

  /**
   * 中间表的两端（US-228）
   *
   * @param target - 实体类或实体元数据，按 `namespace` + `name` 认
   * @returns 两端实体的元数据，按 `namespace:name` 排序；不是本实例生成的中间表时为 `undefined`
   *
   * @remarks
   * 同步解析靠它让中间表跟随两端：任一端只在本地时，中间表也只在本地（见 `createEntitySyncResolver`）。
   */
  junctionEndpointsOf(target: EntityType | EntityMetadata): readonly [EntityMetadata, EntityMetadata] | undefined {
    const { name, namespace } = typeof target === 'function' ? getEntityMetadata(target) : target;
    return this.#junction_endpoints.get(get_entity_cache_key(name, namespace));
  }

  /**
   * 删除它时，本地外键会不会改写引用它的行（US-318）
   *
   * @param target - 实体类或实体元数据，按 `namespace` + `name` 认
   * @returns 有指向它的外键带 `CASCADE`、`SET NULL` 或 `SET DEFAULT` 时为 `true`：关系外键（多对一、一对一，
   *   包括生成的多对多中间表与指向自己的树）按解析后的 `onDelete` 判，实体级外键（`foreignKeys`）按声明的 `onDelete` 判
   *
   * @remarks
   * 删除入口据此把删除放进带事务号的事务里，源删除与外键级联的写入记成同一个事务，撤销一次就能整组恢复。
   * 只被 `RESTRICT` / `NO ACTION` 外键引用时，删除要么因为还有引用被拒，要么只删这一行，照常走单条删除，
   * 不为它造一个只有一条变更的事务——历史与活动按事务号分组的地方会把它当成批量变更。
   */
  cascadesOnDelete(target: EntityType | EntityMetadata): boolean {
    const { name, namespace } = typeof target === 'function' ? getEntityMetadata(target) : target;
    return [...this.#metadata_map.values()].some(
      metadata =>
        metadata.foreignKeyRelations.some(
          relation =>
            relation.mappedEntity === name &&
            (relation.mappedNamespace ?? metadata.namespace) === namespace &&
            rewritesOnDelete(relation.onDelete)
        ) ||
        metadata.foreignKeys.some(
          foreignKey =>
            foreignKey.mappedEntity === name &&
            foreignKey.mappedNamespace === namespace &&
            rewritesOnDelete(foreignKey.onDelete)
        )
    );
  }

  /**
   * 获取实体元数据
   */
  getEntityMetadata(name: string, namespace: string): EntityMetadata | undefined {
    const key = get_entity_cache_key(name, namespace);
    return this.#metadata_map.get(key);
  }

  /**
   * 获取实体元数据
   */
  getEntityType<T extends EntityType>(name: string, namespace: string): T | undefined {
    const key = get_entity_cache_key(name, namespace);
    return this.#entity_map.get(key) as T | undefined;
  }

  /**
   * 通过 tableName 获取实体类型
   * @param tableName 数据库表名
   * @param namespace 命名空间
   */
  getEntityTypeByTableName<T extends EntityType>(tableName: string, namespace: string): T | undefined {
    const key = get_entity_cache_key(tableName, namespace);
    return this.#tableName_entity_map.get(key) as T | undefined;
  }

  /**
   * 通过 tableName 获取实体元数据
   * @param tableName 数据库表名
   * @param namespace 命名空间
   */
  getEntityMetadataByTableName(tableName: string, namespace: string): EntityMetadata | undefined {
    const key = get_entity_cache_key(tableName, namespace);
    return this.#tableName_metadata_map.get(key);
  }

  /**
   * 登记仓储 `entityGenerator` 的一个产物。
   *
   * @remarks
   * 同名 key 已登记时只有两种合法复用：生成器原样交回已登记的同一个类（如源实体自身），
   * 或同一个源实体重入（断连重连时生成器再跑一遍、交回新建的同名类）沿用第一次登记的那个。
   * 其余都是撞名：生成器要的结构与已登记的实体无关，静默复用会让仓储与关系读写不兼容的表，
   * 而且结论随注册顺序翻转（用户实体在后时由普通实体的撞名检查拒绝）。
   *
   * @param generated - 生成器交回的实体类
   * @param sourceKey - 触发生成的源实体 key
   * @param entities - `config.entities`，新登记的产物追加进去
   */
  #register_generated(generated: EntityType, sourceKey: string, entities: EntityType[]): void {
    const metadata = getEntityMetadata(generated);
    const key = get_entity_cache_key(metadata.name, metadata.namespace);
    const existing = this.#entity_map.get(key);
    if (existing === undefined) {
      this.#metadata_map.set(key, metadata);
      this.#entity_map.set(key, generated);
      this.#generated.add(generated);
      this.#generated_source.set(key, sourceKey);
      entities.push(generated);
      return;
    }
    if (existing === generated || this.#generated_source.get(key) === sourceKey) return;
    throw new AiaoRxError(
      `实体命名冲突：仓储生成的实体与 namespace '${metadata.namespace}' 下已注册的 '${metadata.name}' 同名，不能复用`
    );
  }

  /**
   * 键是不是 AiaoRx 自己的成员：原型链上的方法与访问器（含 `Object.prototype` 的 `__proto__` /
   * `constructor`）、构造期就在实例上的字段，以及实例上已有的函数 / 原始值。
   *
   * @remarks
   * 实例上已有的**对象**不算成员，照旧当容器复用：本实例早先建的命名空间容器、接入方事先挂好的容器，
   * 以及插件安装时挂上的同名服务——`rx-plugin-storage` 的 `rx.storage` 与 `storage` 命名空间、
   * `rx-plugin-replay` 的 `rx.replay` 与 `replay` 命名空间都是这个约定，实体挂在服务对象上
   * （`rx.storage.StorageFileMeta`）。函数与原始值当不了容器，要挂实体只能把它们换掉。
   */
  #is_instance_member(key: string): boolean {
    if (this.#instance_fields.has(key)) return true;
    if (!Object.hasOwn(this.rx, key)) return key in this.rx;
    const value: unknown = Reflect.get(this.rx, key);
    return typeof value !== 'object' || value === null;
  }

  /**
   * 命名空间与 public 实体名都直接成为实例上的键，不能占用 AiaoRx 自己的成员。
   *
   * @remarks
   * 占用的后果都不可逆（{@link setSafeObjectKey} 定义的是不可删除的属性）：命名空间叫 `destroy` 会用对象盖掉
   * 销毁方法；叫 `__proto__` 会把实体挂进所有实例共享的 `AiaoRx.prototype`；叫 `context` 会把实体类写进
   * 实例上下文。public 实体与成员同名同样会盖掉成员；重入时实例上已是同一个实体类，不算占用。
   *
   * @throws {@link AiaoRxError} 命名空间或 public 实体名与实例成员同名时
   */
  #assert_mountable({ name, namespace }: EntityMetadata, entity: EntityType): void {
    if (namespace !== 'public') {
      if (!this.#is_instance_member(namespace)) return;
      throw new AiaoRxError(
        `命名空间 '${namespace}' 与 AiaoRX 实例成员同名：实体按命名空间挂在实例上，会覆盖该成员或写进共享原型`
      );
    }
    if (!(name in this.rx) || Reflect.get(this.rx, name) === entity) return;
    throw new AiaoRxError(`实体名 '${name}' 与 AiaoRX 实例成员同名：public 实体直接挂在实例上，会覆盖该成员`);
  }

  /** 命名空间容器：public 是实例本身，其余是实例上同名的对象（含插件挂的服务），没有就新建。 */
  #namespace_scope(namespace: string): object {
    if (namespace === 'public') return this.rx;
    if (Object.hasOwn(this.rx, namespace)) return Reflect.get(this.rx, namespace) as object;
    const scope = {};
    setSafeObjectKey(this.rx, namespace, scope);
    return scope;
  }
}

export interface GetFieldRelationsResult {
  /**
   * 关系组
   */
  relations: { metadata: EntityMetadata; relation: EntityRelationMetadata }[];

  /**
   * 要查询的属性
   */
  property: EntityPropertyMetadata;

  /**
   * 查询的属性名字
   * 当 isForeignKey = true 的时候 propertyName = xxxId
   */
  propertyName: string;
  /**
   * 要查询的属性是否是当前查询 Entity 外键
   */
  isForeignKey: boolean;
}
