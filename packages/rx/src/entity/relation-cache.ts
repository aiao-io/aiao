import { AiaoRxError } from '../AiaoRxError.js';
import { getEntityMetadata, getEntityStatus } from '../rx-utils.js';
import { ENTITY_MANAGER } from '../rx.private.js';
import { AiaoRxEntityId, EntityData, EntityType } from './entity.interface.js';
import { junctionEntityId } from './many-to-many-entity.js';
import { EntityRelationMetadata, PropertyType, RelationKind } from './metadata-options.interface.js';

/**
 * 关系 Observable 的记忆化缓存条目
 *
 * - `observable`：relation-helper 为该关系构建的（已 freeze 的）Observable，getter 重复访问时直接复用
 * - `syncForeignKeyId`：仅 MANY_TO_ONE / ONE_TO_ONE 提供，用于 Proxy 外键直写（bypass `.set()`）时
 *   把新值回灌进 Observable 内部的 BehaviorSubject，避免持有旧引用的订阅者读到过期数据
 */
export interface RelationObservableEntry {
  readonly observable: object;
  readonly syncForeignKeyId?: (id: AiaoRxEntityId | null) => void;
}

/**
 * 在 Set 中查找第一个满足条件的元素，避免 `Array.from(set).find(...)` 产生的中间数组
 */
const findInSet = <V>(set: Set<V>, predicate: (value: V) => boolean): V | undefined => {
  for (const value of set) {
    if (predicate(value)) return value;
  }
  return undefined;
};

const getRelationValue = (entity: object, property: string): unknown => Reflect.get(entity, property) as unknown;

/** 这个实体的主键是不是 uuid：派生关联行 id 时 uuid 统一转小写 */
const hasUuidPrimaryKey = (entity: InstanceType<EntityType>): boolean =>
  getEntityMetadata(entity.constructor as EntityType).propertyMap.get('id')?.type === PropertyType.uuid;

/**
 * 把一个实体类解析成**当前实例的 schema 里注册的那一个**。
 *
 * 多个 AiaoRx 实例可以各自注册同名实体（不同库、测试并行、HMR 重载），
 * 类对象因此不是全局唯一的身份。中间表读写必须落到本实例注册的那个类上。
 *
 * @param entity - 提供归属实例的实体
 * @param EntityType - 待解析的实体类，通常来自关系元数据
 * @returns 本实例 schema 中注册的同名实体类
 *
 * @throws AiaoRxError 实体没有归属的 EntityManager，或该类未在本实例注册时抛出。
 *
 * @remarks
 * 两处都不再回退到传入的 `EntityType`：回退看着无害，实际是拿另一个库的类去读写
 * 本库的中间表 —— 元数据（表名、列名、id 类型）可能完全不同，写坏了也不报错。
 * 未注册就是配置漏了实体，当场炸比事后查数据便宜得多。
 */
/**
 * 取出 `MANY_TO_MANY` 关系的中间表实体类。
 *
 * @param relation - 多对多关系元数据
 * @returns 中间表实体类
 *
 * @throws AiaoRxError `junctionEntityType` 未生成时抛出。
 *
 * @remarks
 * 此前两处写 `relation.junctionEntityType!`，元数据没生成中间表时会把 `undefined`
 * 一路带进 `getEntityMetadata`，抛一条读不出实体名的裸错。这里点名是哪个实体的哪条关系。
 *
 * 形参写成结构类型而不是 `EntityRelationManyToManyMetadata`（那里 `SetRequired` 把
 * `junctionEntityType` 标成必填）：必填只是元数据装配环节应当维持的**断言**，
 * 不是编译期证明，运行时仍要核一遍。
 */
const junctionTypeOf = (relation: { name: string; junctionEntityType?: EntityType }): EntityType => {
  const { junctionEntityType } = relation;
  if (!junctionEntityType) {
    throw new AiaoRxError(`多对多关系 '${relation.name}' 没有生成中间表实体（junctionEntityType 缺失）`);
  }
  return junctionEntityType;
};

/** 关系缓存用到的那部分 EntityManager：解析本实例注册的类、按 id 读身份缓存 */
interface RelationCacheManager {
  rx: { schemaManager: { getEntityType: (name: string, namespace?: string) => EntityType | undefined } };
  getEntityRef(EntityType: EntityType, id: AiaoRxEntityId): InstanceType<EntityType> | undefined;
}

const managerOf = (entity: InstanceType<EntityType>, metadata: { namespace: string; name: string }) => {
  const manager = (entity as unknown as { [ENTITY_MANAGER]?: RelationCacheManager })[ENTITY_MANAGER];
  if (!manager) {
    throw new AiaoRxError(`关系缓存无法解析 ${metadata.namespace}:${metadata.name}：实体未绑定 EntityManager`);
  }
  return manager;
};

const getScopedEntityType = (entity: InstanceType<EntityType>, EntityType: EntityType): EntityType => {
  const metadata = getEntityMetadata(EntityType);
  const manager = managerOf(entity, metadata);
  const scoped = manager.rx.schemaManager.getEntityType(metadata.name, metadata.namespace);
  if (!scoped) {
    throw new AiaoRxError(`关系缓存无法解析 ${metadata.namespace}:${metadata.name}：该实体未注册到本 AiaoRX 实例`);
  }
  return scoped;
};

/**
 * 实体关系缓存管理器
 *
 * 从 EntityStatus 抽离出的关系缓存子模块，专责：
 * - 按 EntityRelationMetadata 维护 entity → Set<related> 映射
 * - 多对多 Junction 实体的双向缓存与延迟删除
 *
 * 设计理由：
 * - EntityStatus 原本 600+ 行，关系缓存占 ~160 行且与状态/patch 责任正交
 * - 抽出后 EntityStatus 专注 status flags + patch tracking
 *
 * @internal 仅供 EntityStatus 使用，外部应通过 EntityStatus 公共 API 访问
 */
export class EntityRelationCache {
  /**
   * 关系缓存映射表
   * 按关系元数据存储关联实体，每个关系独立缓存
   */
  readonly #relation_map = new Map<EntityRelationMetadata, Set<InstanceType<EntityType>>>();

  /**
   * 待删除的 Junction 实体集合
   *
   * 多对多关系解绑时的处理逻辑：
   * - removeRelationEntity 时 Junction 加入此集合
   * - 保存时通过 getRemovableJunctions 统一删除
   * - 只删除 local=true 的 Junction（已存在于数据库的）
   */
  readonly #remove_junction_set = new Set<InstanceType<EntityType>>();

  /**
   * 一对多集合 `remove()` 解绑、外键置空还没落库的子实体，值是它们所属的那条一对多关系。
   *
   * @remarks
   * 解绑把子实体移出关系集合，`getNeedSaveEntities` 再也遍历不到它：保存父实体时外键的置空
   * 不会写出去，数据库里仍是原关联，重新查询关系就回来了。这里单独记住它们，直到置空落库。
   */
  readonly #detached_map = new Map<InstanceType<EntityType>, EntityRelationMetadata>();

  /**
   * 关系 Observable 记忆化缓存
   * 按关系元数据存储 relation-helper 构建好的 {observable, syncForeignKeyId}，
   * 使同一关系的 getter 重复访问时返回同一个 Observable 引用，而非每次重建
   */
  readonly #observable_map = new Map<EntityRelationMetadata, RelationObservableEntry>();

  /**
   * @param getTarget 返回当前实体的原始 target（用于读取 id 等）
   * @param getProxyTarget 返回 Proxy 包装后的 target（用于回写双向关系）
   */
  constructor(
    private readonly getTarget: () => InstanceType<EntityType>,
    private readonly getProxyTarget: () => InstanceType<EntityType>
  ) {}

  /**
   * 获取指定关系的缓存
   *
   * 懒加载：首次访问某个关系时创建对应的 Set
   * 使用 Set 而非 Array：自动去重 + O(1) 查找/删除
   */
  get(relation: EntityRelationMetadata): Set<InstanceType<EntityType>> {
    let cache = this.#relation_map.get(relation);
    if (!cache) {
      cache = new Set();
      this.#relation_map.set(relation, cache);
    }
    return cache;
  }

  /**
   * 添加关系实体
   *
   * 多对多关系处理流程：
   * 1. 生成 Junction 查找条件（nameAId + nameBId）
   * 2. 检查当前实体的缓存，避免重复添加
   * 3. 在关联实体的缓存中查找已存在的 Junction
   * 4. 如果未找到或已标记删除，创建新的 Junction 实体
   * 5. 双向更新缓存：this.cache + entity.cache
   *
   * 其他关系类型：直接添加到对应类型的缓存
   */
  add(relation: EntityRelationMetadata, entity: InstanceType<EntityType>): void {
    const cache = this.get(relation);

    if (relation.kind === RelationKind.MANY_TO_MANY) {
      const JunctionEntityType = getScopedEntityType(this.getTarget(), junctionTypeOf(relation));
      const foreignKeyA = relation.name + 'Id';
      const foreignKeyB = relation.mappedProperty + 'Id';
      const target = this.getTarget();

      // Junction 查找条件：两个外键必须完全匹配
      const isTargetJunction = (d: InstanceType<EntityType>) =>
        d instanceof JunctionEntityType &&
        getRelationValue(d, foreignKeyA) === entity.id &&
        getRelationValue(d, foreignKeyB) === target.id;

      // 防止重复添加：检查自身缓存
      for (const v of cache) {
        if (isTargetJunction(v)) return;
      }

      // 尝试复用关联实体的 Junction（避免创建重复的连接记录）
      const mappedMetadata = getEntityMetadata(entity.constructor as EntityType);
      const mappedRelation = mappedMetadata.relations.find(r => r.name === relation.mappedProperty);
      const relatedStatus = getEntityStatus(entity);
      const relationCache = mappedRelation && relatedStatus.getRelationCache(mappedRelation as EntityRelationMetadata);

      // 两端缓存里的，或两端解绑之后还没保存、待删的同一对：接着用这个实例
      const found =
        (relationCache && findInSet(relationCache, isTargetJunction)) ??
        findInSet(this.#remove_junction_set, isTargetJunction) ??
        relatedStatus.getNeedRemoveEntities().find(isTargetJunction);
      if (found) this.#keepJunction(found, relatedStatus);

      // 如果未找到或已标记删除：复用同一对的活实例，没有就按派生 id 新建（US-228）
      const junctionEntity =
        found && !getEntityStatus(found).removed ?
          found
        : this.#junction_for(JunctionEntityType, foreignKeyA, entity, foreignKeyB, target);
      this.#keepJunction(junctionEntity, relatedStatus);

      // 双向更新缓存：this → entity 和 entity → this
      cache.add(entity);
      cache.add(junctionEntity);
      if (relationCache) {
        relationCache.add(this.getProxyTarget());
        relationCache.add(junctionEntity);
      }
    } else {
      // 其他关系类型：直接添加到缓存；重新挂回来的子实体不再算解绑
      cache.add(entity);
      this.#detached_map.delete(entity);
    }
  }

  /**
   * 移除关系实体
   *
   * 多对多关系移除流程：
   * 1. 使用与 add 相同的查找条件定位 Junction
   * 2. 从两端的缓存中移除 Junction 实体
   * 3. 将 Junction 加入待删除集合（延迟删除）
   * 4. 从缓存中移除关联实体
   *
   * 其他关系类型：直接从缓存中移除
   * 注意：Junction 实体不会立即从数据库删除，而是在保存时统一处理
   */
  remove(relation: EntityRelationMetadata, entity: InstanceType<EntityType>): void {
    const cache = this.get(relation);

    if (relation.kind === RelationKind.MANY_TO_MANY) {
      const JunctionEntityType = getScopedEntityType(this.getTarget(), junctionTypeOf(relation));
      const foreignKeyA = relation.name + 'Id';
      const foreignKeyB = relation.mappedProperty + 'Id';
      const target = this.getTarget();

      const junctionEntity = findInSet(
        cache,
        (d: InstanceType<EntityType>) =>
          d instanceof JunctionEntityType &&
          getRelationValue(d, foreignKeyA) === entity.id &&
          getRelationValue(d, foreignKeyB) === target.id
      );

      if (junctionEntity) {
        // 从两端缓存中移除
        cache.delete(junctionEntity);
        const mappedMetadata = getEntityMetadata(entity.constructor as EntityType);
        const mappedRelation = mappedMetadata.relations.find(r => r.name === relation.mappedProperty);

        if (mappedRelation) {
          const relationCache = getEntityStatus(entity).getRelationCache(mappedRelation as EntityRelationMetadata);
          relationCache.delete(this.getProxyTarget());
          relationCache.delete(junctionEntity);
        }

        // 加入待删除集合（延迟删除保证事务一致性）
        this.#remove_junction_set.add(junctionEntity);
      }

      // 移除关联实体
      cache.delete(entity);
    } else {
      // 一对多：移出集合，并记下解绑待写外键（见 #detached_map）
      cache.delete(entity);
      this.#detached_map.set(entity, relation);
    }
  }

  /**
   * 清理指定关系的缓存
   * 只清理该关系名称对应的缓存，不影响其他同类型关系
   */
  clean(relation: EntityRelationMetadata): void {
    const cache = this.#relation_map.get(relation);
    if (cache) {
      cache.clear();
    }
  }

  /**
   * 获取指定关系已记忆化的 Observable 条目
   * 供 relation-helper 的关系属性 getter 判断是否需要重建 Observable
   */
  getObservableEntry(relation: EntityRelationMetadata): RelationObservableEntry | undefined {
    return this.#observable_map.get(relation);
  }

  /**
   * 记忆化指定关系的 Observable 条目
   */
  setObservableEntry(relation: EntityRelationMetadata, entry: RelationObservableEntry): void {
    this.#observable_map.set(relation, entry);
  }

  /**
   * 清空所有关系缓存（含待删 Junction 与已记忆化的 Observable）。
   *
   * @remarks
   * 这是「把这个实体的关系状态整个丢掉」的动作，语义等同于重新构造一个实体引用。
   *
   * 外部数据回填（`replace` / `mergeExternal`）**不**走这里，走
   * {@link EntityRelationCache.syncObservableForeignKeys}：那两条路径落的是**属性值**，
   * 未保存的关系编辑（待写入的 Junction、待删除的 Junction）是另一件事，
   * 清掉就等于把用户的解绑/绑定意图静默丢弃。`reset()` 同样不调用本方法
   * （它走 proxyTarget，Proxy set 拦截会实时同步，见 proxy.ts）。
   */
  clear(): void {
    this.#relation_map.clear();
    this.#remove_junction_set.clear();
    this.#detached_map.clear();
    this.#observable_map.clear();
  }

  /**
   * 把已记忆化的关系 Observable 同步到实体当前的外键值。
   *
   * @remarks
   * `replace` / `mergeExternal` 直接写 target（绕过 Proxy），单值关系
   *（`MANY_TO_ONE` / `ONE_TO_ONE`）内部那个 BehaviorSubject 收不到外键变化，
   * 已经订阅上的调用方会一直停在旧的关联实体上。
   *
   * 这里主动回灌而不是把 Observable 作废：作废只对**之后**才访问 getter 的调用方有效，
   * 回填发生时已经持有订阅的那些（UI 里最常见的形态）拿到的仍是旧值。
   *
   * 集合关系（`ONE_TO_MANY` / `MANY_TO_MANY`）的 Observable 是按 `self.id` 现查的
   * `defer`，而回填不会改主键，无需处理。
   */
  syncObservableForeignKeys(): void {
    if (this.#observable_map.size === 0) return;
    for (const [relation, entry] of this.#observable_map) {
      entry.syncForeignKeyId?.(
        (getRelationValue(this.getTarget(), relation.name + 'Id') ?? null) as AiaoRxEntityId | null
      );
    }
  }

  /**
   * 遍历所有关系的实体集合（用于 getNeedSaveEntities）
   */
  forEachRelationSet(callback: (entities: Set<InstanceType<EntityType>>) => void): void {
    for (const entities of this.#relation_map.values()) {
      callback(entities);
    }
  }

  /**
   * 取出解绑后外键置空仍待落库的子实体（用于 getNeedSaveEntities）。
   *
   * @returns 已落库、且这条一对多关系的外键改动还在 patch 里的子实体
   *
   * @remarks
   * 置空已经落库（外键不在 patch 里）或子实体从未落库的条目就地丢掉：前者之后的编辑与父实体无关，
   * 后者还没建出来，跟着父实体保存会凭空建一行。保存失败时外键仍在 patch 里，下一次保存照样收集。
   */
  takePendingDetached(): InstanceType<EntityType>[] {
    const pending: InstanceType<EntityType>[] = [];
    for (const [entity, relation] of this.#detached_map) {
      const status = getEntityStatus(entity);
      if (status.local && Object.hasOwn(status.patch, relation.mappedProperty + 'Id')) {
        pending.push(entity);
        continue;
      }
      this.#detached_map.delete(entity);
    }
    return pending;
  }

  /**
   * 获取所有待删除的 Junction 实体（用于 getNeedRemoveEntities）
   * 调用方需要进一步过滤 `local=true` 的项
   */
  getRemovableJunctions(): ReadonlySet<InstanceType<EntityType>> {
    return this.#remove_junction_set;
  }

  /**
   * 删除已经落库的 Junction 不再待删。
   *
   * @param junctions - 这次保存删掉的 Junction
   *
   * @remarks
   * 留在集合里的话，切到另一条分支再切回来时那一行被重新插回库里、实例重新成为 `local`，
   * 下一次哪怕只改了一个标量的保存都会把它再删一遍。
   */
  forgetRemovedJunctions(junctions: Iterable<InstanceType<EntityType>>): void {
    for (const junction of junctions) this.#remove_junction_set.delete(junction);
  }

  /**
   * 重新关联的这一对：中间表不再在任何一端待删。
   *
   * @param junction - 这一对的中间表实例
   * @param relatedStatus - 另一端实体的状态
   *
   * @remarks
   * 解绑把中间表放进**解绑那一端**的待删集合；从另一端重新关联时复用的是同一个实例（派生 id 相同，身份缓存里还是它）。
   * 只从本端的集合里拿掉，它就还挂在另一端：保存时被删掉，又因为没有改动不会重新写入，关联静默丢失。
   */
  #keepJunction(junction: InstanceType<EntityType>, relatedStatus: ReturnType<typeof getEntityStatus>): void {
    this.#remove_junction_set.delete(junction);
    relatedStatus.forgetRemovedJunctions([junction]);
  }

  /**
   * 一对数据的中间表实例：身份缓存里有没删的活实例就用它，否则按两端派生的 id 新建
   *
   * @remarks
   * id 由两端 id 确定性派生（{@link junctionEntityId}）：同一对不管从哪一端、在哪个客户端关联都是同一行。
   * 活实例可能是别的查询加载的、或者另一端的缓存刚放下的；另造一个同 id 的实例会占掉身份缓存的槽位，
   * 两个对象各持一份状态，之后解绑删的是没落库的那个。已删的实例不复用：新建的那个接管槽位，重新落库。
   * 这一对已经在库里、只是没有加载时，新建的实例照常保存：本地适配器插入中间表行时遇到同 id 的行不报错，
   * 保存之后读回库里那一行。
   */
  #junction_for(
    JunctionEntityType: EntityType,
    foreignKeyA: string,
    entity: InstanceType<EntityType>,
    foreignKeyB: string,
    target: InstanceType<EntityType>
  ): InstanceType<EntityType> {
    const junction = getEntityMetadata(JunctionEntityType);
    const id = junctionEntityId(junction, [
      { foreignKey: foreignKeyA, id: entity.id, uuid: hasUuidPrimaryKey(entity) },
      { foreignKey: foreignKeyB, id: target.id, uuid: hasUuidPrimaryKey(target) }
    ]);
    const live = managerOf(target, junction).getEntityRef(JunctionEntityType, id);
    if (live && !getEntityStatus(live).removed) return live;
    const createJunctionEntity = JunctionEntityType as unknown as new (data: EntityData) => InstanceType<EntityType>;
    return new createJunctionEntity({ id, [foreignKeyA]: entity.id, [foreignKeyB]: target.id });
  }
}
