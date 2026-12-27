import { nextMicroTask } from '@aiao/utils';
import { firstValueFrom } from 'rxjs';
import { AiaoRx } from '../AiaoRx.js';
import { AiaoRxError, AiaoRxReadOnlyError } from '../AiaoRxError.js';
import type {
  WorkingTreeWritePreconditionCheck,
  WorkingTreeWritePreconditions
} from '../capture/write-preconditions.js';
import { Repository } from '../repository/Repository.js';
import { RepositoryBase } from '../repository/RepositoryBase.js';
import { AiaoRxMutationsMap } from '../rx-adapter.js';
import { EntityLocalNewEvent, EntityLocalUpdatedEvent } from '../rx-events.js';
import { getEntityMetadata, getEntityStatus } from '../rx-utils.js';
import { ENTITY_MANAGER, ENTITY_TYPE, PROXY, STATUS } from '../rx.private.js';
import { SortOrderError } from '../sortable/sortable-error.js';
import {
  appendBatchSortOrders,
  assertMutationSortOrders,
  needsSortOrderAppend,
  sortOrderAppendEntities
} from '../sortable/sortable-mutations.js';
import { snapshotSortOrders } from '../sortable/sortable.utils.js';
import type { TransactionExecutor } from '../transaction/transaction-executor.interface.js';
import { EntityIdentityCache } from './entity-identity-cache.js';
import { assertMutationsAllowed } from './entity-permissions.js';
import { EntityStatusOptions } from './entity-status.interface.js';
import { EntityStatus } from './entity-status.js';
import {
  AiaoRxEntityId,
  EntityInstanceType,
  EntityStaticType,
  EntityType,
  EntityUpdateData
} from './entity.interface.js';
import {
  getEntityMutations,
  getNeedRemoveEntities,
  getNeedSaveEntities,
  setRuntimeObjectGetter,
  setRuntimeObjectKey,
  setSafeObjectKey,
  setSafeObjectWritableKey
} from './entity.utils.js';
import { formatMetadataViolations, validateEntityMetadataSet } from './metadata-validate.js';
import { assertMutationRules, hasRuleWrites } from './permission-rules.js';
import { collectMutationEntityTypes, isQueryCacheBatch, resolveBatchPrimaryAdapter } from './primary-adapter.js';
import { createEntityProxy } from './proxy.js';
import entity_relation_helper from './relation-helper.js';
import { assertMutationsTableSet } from './worktree-table-set-guard.js';
import {
  assertWritePreconditionsIn,
  planWritePreconditions,
  preconditionedWritesOfMutations
} from './write-preconditions-guard.js';

/**
 * @fileoverview 实体管理器
 * 提供实体的生命周期管理、缓存、关系处理和仓库访问
 * 作为实体系统的核心组件，协调实体的创建、更新、删除和查询操作
 */

/**
 * 把 {@link AiaoRxMutationsMap} 的一个桶摊平成实体数组。
 *
 * @remarks
 * 桶是 `Map<EntityType, Set<Entity>>`，逐条走仓储的路径不关心实体属于哪个类型
 * ——类型信息在实体的 `constructor` 上，`EntityManager.create/update/remove` 自己会取。
 */
const flattenMutationEntities = <T extends EntityType>(bucket: Map<T, Set<InstanceType<T>>>): InstanceType<T>[] =>
  [...bucket.values()].flatMap(entities => [...entities]);

/**
 * 保存把解绑的 Junction 删掉之后，根实体不再把它们记作待删。
 *
 * @remarks
 * 只在写成功之后调：失败时它们仍待删，下一次保存再删。
 */
const forgetRemovedJunctions = (
  roots: readonly InstanceType<EntityType>[],
  removed: readonly InstanceType<EntityType>[]
): void => {
  if (removed.length === 0) return;
  for (const root of roots) getEntityStatus(root).forgetRemovedJunctions(removed);
};

/**
 * 实体管理器
 *
 * 负责管理实体的整个生命周期，包括：
 * 1. 实体的创建、更新和删除
 * 2. 实体缓存管理
 * 3. 实体关系处理
 * 4. 实体仓库访问
 * 5. 实体代理和变更跟踪
 *
 * 实体管理器是连接实体、仓库和数据库的桥梁，
 * 它确保实体状态的一致性，并处理实体间的关系。
 */
export class EntityManager {
  /**
   * 实体仓库映射
   * 存储每个实体类型对应的仓库实例
   */
  readonly #entity_repository_map = new Map<EntityType, object>();

  /**
   * 实体缓存映射
   * 按实体类型存储实体实例，键为实体 id
   * 用于实现实体标识映射和缓存
   *
   * @remarks
   * 内层是 {@link EntityIdentityCache}（WeakRef）而非普通 Map：缓存只保证「同一条记录
   * 只有一个实例」，不负责让实例活着。详见该类的 说明。
   */
  readonly #entity_cache_map = new Map<EntityType, EntityIdentityCache<EntityInstanceType<EntityType>>>();

  /**
   * `init()` 实际绑定到本管理器的实体类
   *
   * @remarks
   * 解绑按这份清单走，不读拆卸时刻的 `config.entities`：插件作用域的释放早于
   * {@link EntityManager.destroy}，插件可能已经把自己补进配置的实体摘掉了。
   */
  #bound_types: EntityType[] = [];

  /**
   * 创建实体管理器实例
   *
   * 构造函数会：
   * 1. 为所有注册的实体类型添加静态和实例方法
   * 2. 设置实体关系处理
   * 3. 配置实体代理和删除检查
   *
   * @param rx - AiaoRx实例，提供数据库访问和事件分发
   */
  constructor(public readonly rx: AiaoRx) {
    rx.repository('Repository', { class: Repository });
  }

  init() {
    // 跨实体聚合校验前置：违规时一条都不绑定，`resolveEntityManager()` 对所有实体一致失败。
    // 传实例的解析器：校验针对**生效**配置——实例覆盖、实体声明、库级默认三者择一。
    // 只看元数据会漏掉库级 QueryCache 的组合违规，也会让覆盖成纯本地的实体被原声明的 remote 卡住。
    const violations = validateEntityMetadataSet(
      this.rx.config.entities.map(EntityType => getEntityMetadata(EntityType)),
      this.rx.entitySync,
      (repository, type) => this.rx.getRepositoryConfig(repository)?.unsupportedSyncTypes?.[type],
      repository => this.rx.getRepositoryConfig(repository)?.unsupportedPermissionRules,
      // 取库级作用域的实体要求实例给出作用域键（US-039）
      this.rx.config
    );
    if (violations.length > 0) {
      throw new AiaoRxError(formatMetadataViolations(violations));
    }

    const boundTypes: EntityType[] = [];
    try {
      // 批量处理所有注册的实体类型
      this.rx.config.entities.forEach(EntityType => {
        const metadata = getEntityMetadata(EntityType);
        setRuntimeObjectKey(metadata, ENTITY_TYPE, EntityType);
        const config = this.rx.getRepositoryConfig(metadata.repository);
        if (!config) {
          // 列出当前已注册的仓储名，而不是只说「没找到」：核心只自带 `Repository`，
          // `TreeRepository` 这类全由插件在 `install()` 里注册。不列出来，调用方分不清
          // 自己是把名字拼错了，还是漏了一句 `rx.use(...)`。这里不点名具体包——
          // 核心不认识任何插件，写死包名等于把刚拆出去的耦合又焊回来。
          const registered = this.rx.getRepositoryNames();
          throw new AiaoRxError(
            `Repository '${metadata.repository}' not found for entity '${metadata.name}'. ` +
              `Registered repositories: ${registered.join(', ')}. ` +
              `若该仓储由插件注册，请确认已调用 rx.use(...) 装上对应插件。`
          );
        }

        registerEntityManager(EntityType, this);
        boundTypes.push(EntityType);
        setRuntimeObjectGetter(EntityType.prototype, ENTITY_MANAGER, () => resolveEntityManager(EntityType));

        const repositoryType: typeof RepositoryBase = config.class as unknown as typeof RepositoryBase;
        const staticMethods = Array.isArray(repositoryType.staticMethods) ? repositoryType.staticMethods : [];
        staticMethods.forEach(methodName =>
          setRuntimeObjectKey(EntityType, methodName, (...args: unknown[]) => {
            const manager = resolveEntityManager(EntityType);
            const repository = manager.#get_entity_repository(EntityType) as unknown as Record<
              string,
              (...methodArgs: unknown[]) => unknown
            >;
            return repository[methodName](...args);
          })
        );

        // 添加实例方法到实体原型。方法从实例自身读取 manager，避免跨库重绑定。
        Object.keys(PROTOTYPE_METHODS).forEach(methodName =>
          setRuntimeObjectKey(EntityType.prototype, methodName, PROTOTYPE_METHODS[methodName])
        );
        // 添加可观察关系属性到实体原型。关系查询在 getter 中按实例 manager 解析。
        metadata.relationMap.forEach(relation => entity_relation_helper(relation, EntityType, this));
      });
    } catch (error) {
      boundTypes.forEach(EntityType => unregisterEntityManager(EntityType, this));
      throw error;
    }
    this.#bound_types = boundTypes;

    // PROXY 绑在管理器实例自身且不可重定义（`setSafeObjectKey` 的 `configurable: false`），
    // 而管理器会跨断连-重连存活。闭包只捕获 `this`，重绑没有任何意义，只会抛
    // `Cannot redefine property`，因此这里显式只装一次。
    if (Object.hasOwn(this, PROXY)) return;

    /**
     * 设置实体代理创建函数
     * 用于创建新的实体代理对象，并初始化其状态
     *
     * @param entity - 要代理的实体
     * @returns 代理后的实体实例
     */
    setSafeObjectKey(this, PROXY, (entity: InstanceType<EntityType>) => {
      // 初始化实体，设置为已修改但未保存到本地或远程
      const proxyEntity = this.#init_entity(entity, { local: false, remote: false, modified: true });

      // 入缓存必须**同步**：`createEntityRef` 是同步读缓存的，从前这一步也压在下面那个
      // 微任务里，于是同一 tick 内 `new Todo({ id })` 之后紧接着的 `createEntityRef(Todo, { id })`
      // 读不到任何东西，转而造出第二个实例并占掉缓存槽 —— 调用方手上那个成了孤儿，
      // 同一 id 从此有两个对象各持一份状态，对其中一个的编辑另一个永远看不见。
      this.addEntityCache(proxyEntity);

      // 事件派发**仍然**延后：监听器若在构造过程中被叫醒，拿到的是一个还没走完
      // 初始化的实例。这才是当初用微任务的理由，与入缓存无关。
      nextMicroTask(() => {
        const meta = getEntityMetadata(entity);
        const entity_new_event = new EntityLocalNewEvent([
          {
            type: 'NEW',
            namespace: meta.namespace,
            entity: meta.name,
            id: entity.id,
            patch: entity,
            inversePatch: null,
            recordAt: new Date(),
            // 新建的实体存下去会落在本实例挂的那套表上（US-314 B2.3）
            ...this.rx.worktreeTableSet.eventTagOf(meta)
          }
        ]);
        this.rx.dispatchEvent(entity_new_event);
      });

      return proxyEntity;
    });
  }

  /**
   * 本实例换挂表集之后（US-314 B1.4）：清掉实体身份缓存，让全部活查询重跑；仓储与订阅原样保留。
   *
   * @remarks
   * 同一个 id 在两套表里是两份数据：不清身份缓存，换挂之后读出来的行会被并进换挂之前那份实例。
   * 不走 {@link EntityManager.cleanAllCache}：那会销毁仓储，活查询的观察者随之 complete，订阅方再也收不到结果。
   * 没有 `refreshAllQueries` 的仓储（不继承核心 `Repository` 的自定义仓储）没有交给 QueryManager 的活查询，跳过。
   */
  resetForWorktreeTableSet(): void {
    this.#entity_cache_map.clear();
    this.#entity_repository_map.forEach(repository => {
      const refreshable = repository as { refreshAllQueries?: () => void };
      if (typeof refreshable.refreshAllQueries === 'function') refreshable.refreshAllQueries();
    });
  }

  /**
   * 重读全部仓储的全部活查询：别的标签页离开，它最后几笔写入可能没来得及通知（US-009）。
   *
   * @remarks
   * 重读失败的查询保留当前结果与订阅，不报错。没有 `rereadAllQueries` 的自定义仓储同样跳过。
   *
   * @internal
   */
  rereadAllQueries(): void {
    this.#entity_repository_map.forEach(repository => {
      const rereadable = repository as { rereadAllQueries?: () => void };
      if (typeof rereadable.rereadAllQueries === 'function') rereadable.rereadAllQueries();
    });
  }

  /**
   * 清理所有缓存
   *
   * @remarks
   * 逐个仓储隔离销毁：某个仓储 `destroy()` 抛错不能让后续仓储漏销毁，也不能让
   * 缓存清空本身被跳过。保留首个异常，清空收尾后统一抛出，调用方仍能看到原始错误。
   */
  cleanAllCache() {
    let firstError: unknown;
    this.#entity_repository_map.forEach(repository => {
      if (repository && typeof (repository as { destroy?: () => void }).destroy === 'function') {
        try {
          (repository as { destroy: () => void }).destroy();
        } catch (error) {
          firstError ??= error;
        }
      }
    });
    this.#entity_cache_map.clear();
    this.#entity_repository_map.clear();
    if (firstError !== undefined) throw firstError;
  }

  /**
   * 销毁管理器并解除实体类绑定
   *
   * @remarks
   * 解绑放在 finally：即便 {@link EntityManager.cleanAllCache} 因某个仓储销毁失败而抛错，
   * 实体类也必须解除与本管理器的绑定，否则下一个复用同一实体类的数据库会被
   * 「registered with multiple AiaoRx instances」误挡。原始错误在解绑完成后原样重新抛出。
   *
   * 解绑对象是 `init()` 时实际绑定的实体类，而不是此刻的 `config.entities`：
   * 插件在作用域释放时摘掉的实体同样要解绑，否则实体类会永久绑在已拆掉的实例上。
   */
  destroy() {
    let error: unknown;
    try {
      this.cleanAllCache();
    } catch (caught) {
      error = caught;
    } finally {
      this.#bound_types.forEach(EntityType => unregisterEntityManager(EntityType, this));
      this.#bound_types = [];
    }
    if (error !== undefined) throw error;
  }

  /**
   * 在当前数据库上下文中构造实体。
   * 多个数据库共用一个 Entity class 时，直接 `new Entity()` 无法判断目标数据库，
   * 应使用该方法保留实体构造函数的默认值和自定义初始化逻辑。
   */
  instantiate<T extends EntityType>(EntityType: T, initData?: Partial<InstanceType<T>>): InstanceType<T> {
    return withEntityManagerContext(EntityType, this, () => {
      const EntityConstructor = EntityType as unknown as new (data?: Partial<InstanceType<T>>) => InstanceType<T>;
      return new EntityConstructor(initData);
    });
  }

  /**
   * 创建实体引用
   * 根据提供的数据创建或获取实体实例，并设置其状态
   * 如果实体已存在于缓存中，则返回缓存的实例
   *
   * @template T 实体类型
   * @param EntityType - 实体类型
   * @param data - 实体数据，必须包含id
   * @param [status] - 可选的实体状态配置
   * @returns 创建或获取的实体实例
   */
  createEntityRef<T extends EntityType>(
    EntityType: T,
    data: EntityUpdateData<T>,
    status?: EntityStatusOptions<T>
  ): EntityInstanceType<T> {
    const cache = this.#get_entity_cache_map(EntityType);
    const cached = cache.get(data.id);
    if (cached) {
      // 命中缓存不能无条件 replace：脏实体的本地编辑会被写进基线后清空，save() 随即静默 no-op。
      // 策略判定统一收在 EntityStatus.applyExternal 里（见其 remarks）。
      getEntityStatus(cached).applyExternal(data);
      return cached;
    }
    // `Object.create` 的返回类型是 `any`，断言一次把它钉回 `T` 的实例形状；
    // 之后 `Object.assign` 灌入的 `data` 已经带着 `id`，入缓存用的是与上面 `get` 同一个键。
    const entity = Object.assign(Object.create(EntityType.prototype) as EntityInstanceType<T>, data);
    const proxyEntity = this.#init_entity<T>(entity, status);
    cache.set(data.id, proxyEntity);
    return proxyEntity;
  }

  /**
   * 获取实体引用
   * 从缓存中获取指定ID的实体实例
   *
   * @template T 实体类型
   * @param EntityType - 实体类型
   * @param id - 实体ID
   * @returns 实体实例，如果不存在则返回 undefined
   */
  getEntityRef<T extends EntityType>(
    EntityType: T,
    id: EntityStaticType<T, 'idType'>
  ): EntityInstanceType<T> | undefined {
    return this.#get_entity_cache_map(EntityType).get(id);
  }

  /**
   * 检查实体是否在缓存中
   * 判断指定ID的实体是否已在缓存中初始化
   *
   * @template T 实体类型
   * @param EntityType - 实体类型
   * @param id - 实体ID
   * @returns 如果实体在缓存中存在则返回 true
   */
  hasEntityRef<T extends EntityType>(EntityType: T, id: EntityStaticType<T, 'idType'>): boolean {
    return this.#get_entity_cache_map(EntityType).has(id);
  }

  /**
   * 添加实体到缓存
   * 将实体实例添加到对应类型的缓存映射中
   *
   * @template T 实体类型
   * @param entity - 要缓存的实体实例
   *
   * @remarks
   * 主键还没有值的实体**不入缓存**：身份缓存是按 id 索引的，此刻它没有身份可索引。
   * 从前照写不误，结果所有 id 缺失的实体共用 `undefined` 这一个槽，
   * `getEntityRef(T, undefined)` 会返回其中随机一个 —— 稀疏水合据此更新，改的是另一条记录。
   * 主键随后被赋值时由 {@link reindexEntityCache} 补登记（Proxy set 拦截触发），不会漏。
   */
  addEntityCache<T extends EntityType>(entity: InstanceType<T>) {
    if (entity.id === undefined || entity.id === null) return;
    this.#get_entity_cache_map(entity.constructor).set(entity.id, entity);
  }

  /**
   * 主键写入后重建身份缓存索引
   *
   * @template T 实体类型
   * @param entity - 主键已经是新值的实体实例（须为代理实例，与缓存里存的是同一个引用）
   * @param previousId - 写入前的主键值；构造后首次赋值时为 `undefined`
   *
   * @remarks
   * 由 `createEntityProxy` 的 `set` 拦截调用，覆盖两种情形：
   * - **构造后才有身份**（主键无默认值，如 `AiaoRxBranch.id`）：此时旧槽不存在，只需登记新槽。
   *   不补这一步，调用方手上的实例永远进不了身份缓存，后续 hydrate 会另造一个实例去更新，
   *   两个对象各持一份状态（RXD-070）。
   * - **主键改名**：旧槽必须清掉，否则按旧 id 查出来的实体 `id` 已经是新值，
   *   身份缓存「`cache.get(id).id === id`」的不变式当场破掉。
   *
   * 旧槽只在确实存着**这一个**实例时才删：同 id 的其他引用不该被本次改名波及。
   */
  reindexEntityCache<T extends EntityType>(entity: InstanceType<T>, previousId: AiaoRxEntityId | undefined) {
    const cache = this.#get_entity_cache_map(entity.constructor);
    if (previousId !== undefined && previousId !== null && cache.get(previousId) === entity) {
      cache.delete(previousId);
    }
    this.addEntityCache(entity);
  }

  /**
   * 从缓存中删除实体
   * 将实体实例从缓存映射中移除
   *
   * @template T 实体类型
   * @param entity - 要移除的实体实例
   */
  removeEntityCache<T extends EntityType>(entity: InstanceType<T>) {
    this.#get_entity_cache_map(entity.constructor).delete(entity.id);
  }

  /**
   * 保存实体
   * 根据实体状态决定是创建新实体还是更新现有实体
   * 如果有关联实体需要保存，会使用事务进行批量保存
   *
   * @template T 实体类型
   * @param data - 要保存的实体实例
   * @param preconditions - 写入前置条件（US-333）：预期分支与记录基线；不给时与今天逐字节一致
   * @returns 保存后的实体实例
   * @throws 带了前置条件时：预期分支不符或记录基线已变，由能力插件抛出；一条都不写
   */
  async save<T extends EntityType>(
    entity: InstanceType<T>,
    preconditions?: WorkingTreeWritePreconditions
  ): Promise<InstanceType<T>> {
    const needSaveEntities = getNeedSaveEntities([entity]);
    const needRemoveEntities = getNeedRemoveEntities([entity]);
    // 单条与批量都走同一套判定：`resolveBatchPrimaryAdapter` 选主端，
    // QueryCache 批次另走 remote-then-local（见 `mutations`）。
    if (needSaveEntities.length === 1 && needRemoveEntities.length === 0) {
      const single = needSaveEntities[0];
      const status = getEntityStatus(single);
      if (status.local) {
        await this.update(single, preconditions);
      } else {
        await this.create(single, preconditions);
      }
    }
    // 单个删除
    else if (needSaveEntities.length === 0 && needRemoveEntities.length === 1) {
      await this.remove(needRemoveEntities[0], preconditions);
    }
    // 批量保存或删除
    else if (needSaveEntities.length || needRemoveEntities.length) {
      const options = getEntityMutations({
        needSaveEntities,
        needRemoveEntities
      });
      await this.mutations(options, preconditions);
    }
    forgetRemovedJunctions([entity], needRemoveEntities);
    return entity;
  }

  /**
   * 批量保存
   * @param entities - 要保存的实体
   * @param preconditions - 写入前置条件（US-333）：整批一份预期分支、逐条基线；任一条不符整批不写
   * @returns 写入后的实体
   */
  async saveMany<T extends EntityType>(entities: InstanceType<T>[], preconditions?: WorkingTreeWritePreconditions) {
    const needSaveEntities = getNeedSaveEntities(entities);
    // 与 {@link save} 同口径：解绑多对多关系产生的待删 Junction 也要一并提交。
    // 从前这里硬写 `[]`，于是 `owner.tags$.remove(tag)` 之后走 saveMany 的批量路径
    // 只写了实体本身，中间表那行原封不动留在库里 —— 关系在 UI 上断了，重新查又回来。
    const needRemoveEntities = getNeedRemoveEntities(entities);
    const options = getEntityMutations({
      needSaveEntities,
      needRemoveEntities
    });
    const saved = await this.mutations(options, preconditions);
    forgetRemovedJunctions(entities, needRemoveEntities);
    return saved;
  }

  /**
   * 批量删除
   * @param entities - 要删除的实体
   * @param preconditions - 写入前置条件（US-333）：整批一份预期分支、逐条基线；任一条不符整批不删
   * @returns 删除的实体
   */
  async removeMany<T extends EntityType>(entities: InstanceType<T>[], preconditions?: WorkingTreeWritePreconditions) {
    const options = getEntityMutations({
      needSaveEntities: [],
      needRemoveEntities: entities
    });
    return this.mutations(options, preconditions);
  }

  /**
   * 批量修改实体（创建/更新/删除）
   * @param options 批量修改选项
   * @throws {@link AiaoRxReadOnlyError} 只读实例；一条都不写
   * @throws {@link PermissionDeniedError} 批内有只许系统写的操作；或批内有规则形式的写、某一行的作用域上没有所需权限
   *   （US-029，前像与判定在写入的同一个事务里）；清单列出全部违规，一条都不写
   * @throws {@link SortOrderError} 手动排序键不合法，或缺键创建 / 改分组字段落在 remote-only / QueryCache 主端；一条都不写
   * @throws {@link WorktreeTableSetMismatchError} 批内有实体不是在本实例此刻挂的那套表上建出、读出的；一条都不写
   * @throws {@link AiaoRxError} 带了前置条件而批次的主端不是本地版本化存储，或这个库没有启用提交能力；一条都不写
   * @throws 带了前置条件时：预期分支不符，或批内有记录的基线已变（错误列出全部不符的条目），由能力插件抛出；一条都不写
   *
   * @param preconditions - 写入前置条件（US-333）；不给时写路径与今天逐字节一致。给了就在本地主适配器的一个事务里
   *   先核对、再判定规则、再整批写入
   */
  async mutations<T extends EntityType>(options: AiaoRxMutationsMap<T>, preconditions?: WorkingTreeWritePreconditions) {
    // 只读实例在一切判定之前拒绝（US-313）：只读检出位的快照库是另一条线建立时刻的数据，写进去对不上那条线
    if (this.rx.readOnly) throw new AiaoRxReadOnlyError('mutations');
    // 换挂之后旧的实体对象写不进另一套表（US-314 B2.4），与只读同一层、在一切写之前
    assertMutationsTableSet(this.rx, options);
    // 批量与单条共用同一个主适配器选择器：`Repository.primary$` 也走
    // `selectPrimaryAdapterKind`。此前批量硬等 `localAdapter$`，remote-only 配置下那条流
    // 永不发射，`firstValueFrom` 静默挂起——调用方拿到一个不会 settle 的 Promise。
    // 主端缺适配器或批内主端不一致时就地抛错，不再让它挂着。
    // 权限整批预检在选主端之前、任何写发出之前：一条违规整批拒绝（US-027）。
    // QueryCache 批次随后经门面逐条再判一次，结果相同，不必去重。
    assertMutationsAllowed(options as AiaoRxMutationsMap);
    // 显式排序键同样整批预检：QueryCache 批次逐条写，校验晚到一半就会留下半批（US-028）
    assertMutationSortOrders(options as AiaoRxMutationsMap);
    const EntityTypes = collectMutationEntityTypes(options as AiaoRxMutationsMap);
    const primary = resolveBatchPrimaryAdapter(EntityTypes, this.rx.entitySync);
    if (primary === null) return [];
    const queryCache = isQueryCacheBatch(EntityTypes, this.rx.entitySync);
    const check = planWritePreconditions(preconditions, given =>
      preconditionedWritesOfMutations(options as AiaoRxMutationsMap, given)
    );
    if (check && (primary.kind === 'remote' || queryCache)) {
      throw new AiaoRxError('批次的主端不是本地版本化存储：写入前置条件只能在本地写事务里核对');
    }
    if (needsSortOrderAppend(options as AiaoRxMutationsMap)) {
      return this.#mutations_append_sort_orders(options, primary.kind === 'remote' || queryCache, check);
    }
    // 主端判定在前：这样「QueryCache + remote-only」报的是主端不一致，
    // 而不是被 `isQueryCacheBatch` 当成「版本化实体」误报（US-020 AC#5 / AC#6）。
    if (queryCache) {
      return this.#mutations_query_cache(options);
    }
    if (check || hasRuleWrites(options as AiaoRxMutationsMap)) return this.#mutations_guarded(options, check);
    if (primary.kind === 'remote') return (await firstValueFrom(this.rx.remoteAdapter$)).mutations(options);
    const adapter = await firstValueFrom(this.rx.localAdapter$);
    const writers = this.#mutation_writers(EntityTypes);
    // 没有门面实现批量写钩子时保持原路径；有则同一事务里由钩子包住写入（两本地后端的 mutations 本就如此实现）
    if (writers.length === 0) return adapter.mutations(options);
    return adapter.transaction(executor => this.#write_mutations(executor, options, writers));
  }

  /**
   * 删除实体
   * 从数据库中删除实体，并分发相关事件
   *
   * @template T 实体类型
   * @param data - 要删除的实体实例
   * @param preconditions - 写入前置条件（US-333）；不给时与今天逐字节一致
   * @returns 删除后的实体实例
   * @throws 如果删除失败，抛出错误
   */
  async remove<T extends EntityType>(
    data: InstanceType<T>,
    preconditions?: WorkingTreeWritePreconditions
  ): Promise<InstanceType<T>> {
    const EntityType = data.constructor as EntityType;
    // 有外键会级联删除、置空或置默认引用它的行：走批量写入，源删除与级联写入在同一个带事务号的事务里，
    // 记成一个事务、撤销一次整组恢复（US-318）；单条删除不开事务，级联写入会各记各的。
    // 只被 RESTRICT / NO ACTION 外键引用的实体照常单条删除：没有级联写入，不该记成一条变更的事务
    if (this.#removes_in_transaction(EntityType)) {
      await this.mutations(getEntityMutations({ needSaveEntities: [], needRemoveEntities: [data] }), preconditions);
      return data;
    }
    const entity = await this.#get_entity_repository(EntityType).remove(data, preconditions);
    return entity;
  }

  /**
   * 重置实体
   *
   * @remarks
   * 这里此前是 `async`，而 `EntityBase.reset` 及三处系统实体都声明
   * `reset: () => void` —— 声明与运行时对不上（实际返回 `Promise<void>`）。
   * 这个方法只把 `status` 回滚到 `origin`，**不碰任何 I/O**，
   * 所以正解是让实现变同步去迎合声明，而不是把 4 处声明改成 `Promise<void>`：
   * 后者会让所有既有的 `entity.reset()` 调用点凭空多出一个未处理的 Promise。
   */
  reset<T extends EntityType>(data: InstanceType<T>): void {
    const status = getEntityStatus(data);
    if (status.modified) {
      status.reset();
    }
  }

  /**
   * 创建实体
   * 在数据库中创建新实体，并分发相关事件
   *
   * @template T 实体类型
   * @param data - 要创建的实体实例
   * @param preconditions - 写入前置条件（US-333）；不给时与今天逐字节一致
   * @returns 创建后的实体实例
   * @throws 如果创建失败，抛出错误
   */
  async create<T extends EntityType>(
    data: InstanceType<T>,
    preconditions?: WorkingTreeWritePreconditions
  ): Promise<InstanceType<T>> {
    const EntityType = data.constructor as EntityType;
    // 多对多中间表的行 id 由两端派生（US-228），库里可能已经有同一对（关联过、只是没加载进内存）：
    // 走批量写，本地适配器遇到同 id 的行保留它、读回来交给这个实例，而不是报主键冲突
    if (this.rx.schemaManager.isJunctionEntity(EntityType)) {
      await this.mutations(getEntityMutations({ needSaveEntities: [data], needRemoveEntities: [] }), preconditions);
      return data;
    }
    const entity = await this.#get_entity_repository(EntityType).create(data, preconditions);
    return entity;
  }

  /**
   * 更新实体
   * 在数据库中更新实体，只更新已修改的属性，并分发相关事件
   *
   * @template T 实体类型
   * @param data - 要更新的实体实例
   * @param preconditions - 写入前置条件（US-333）；不给时与今天逐字节一致。没有真实变更时不写，也不核对
   * @returns 更新后的实体实例
   * @throws 如果更新失败，抛出错误
   */
  async update<T extends EntityType>(
    data: InstanceType<T>,
    preconditions?: WorkingTreeWritePreconditions
  ): Promise<InstanceType<T>> {
    const EntityType = data.constructor as EntityType;
    const status = getEntityStatus(data);
    // modified 只记录"被写过"，patch 为 {} 表示值已改回 origin，无真实变更，不产生 UPDATE
    if (status.modified && Object.keys(status.patch).length > 0) {
      const entity = await this.#get_entity_repository(EntityType).update(data, status.patch, preconditions);
      return entity;
    }
    return data;
  }

  /**
   * 通知外部更新
   * 当通过 rawQuery 等方式绕过 ORM 直接修改数据库后，
   * 调用此方法触发标准事件流（QueryCache 更新 + 跨 tab 广播）
   *
   * @param EntityType 实体类型
   * @param id 实体 ID
   * @param patch 变更的字段；跨 tab 广播只带其中的普通字段（见 remarks 的「跨 tab 契约」）
   * @throws {@link AiaoRxReadOnlyError} 只读实例（同步抛出，一个事件都不派发）
   * @throws 已启用提交能力的库上、目标是版本化业务实体时，由捕获钩子抛出写拒绝错误；
   *   此时一条事件都不会派发
   *
   * @remarks
   * 写入口语义矩阵行 11：库外的那次改动不经任何捕获挂载点，业务表变了而工作树不会多出单元。
   * 让它照常派发，下游 QueryCache 会照着 patch 改内存实体，于是工作树、业务表、内存三方各说各话。
   *
   * **核心一次都不做归类，整段判定转交钩子的
   * `WorkingTreeCaptureHook.gateExternalNotify()`。** 从前这里要自己问一次「这张表算哪类」
   * 再把结果送进门禁，等于核心侧留着半句捕获语义；捕获规则随插件走之后，那半句就成了第二份真相。
   * 现在交出去的只有实体身份与还没被调用的派发体。
   *
   * 取钩子走 {@link AiaoRx.workingTreeCaptureHook} 而不是 `localAdapterSync`：后者在「没配本地
   * 适配器」与「还没连上」两种情形下抛错，而本方法今天在这两种库上都能调（它只派发事件）。
   * 给它们凭空加一个「未连接」异常，就违反了 FR-046 的零行为差异。
   *
   * **跨 tab 契约。** 这条事件也会经 `AiaoRxTabsGateway` 广播给别的 tab。广播前 `patch` 被拷成
   * 只含普通字段的快照（本 tab 里的订阅者收到的仍是原 `patch`）：
   * - 值是实体实例（或装着实体实例的数组）的关系属性**不随事件跨 tab** —— 实体实例是 Proxy，
   *   结构化克隆不了，到了另一个 tab 也只会是个冒充实体的普通对象。关系变化请**同时给出外键列**
   *   （如 `authorId`），对端靠外键列还原关系；`patch` 里只有关系对象、没有外键列时，
   *   广播出去的是 `{}`，对端看不到这次变化，也不会有任何报错；
   * - 只过滤顶层键：嵌在 json 值里的实体实例不支持，`postMessage` 会因结构化克隆不了而抛
   *   `DataCloneError`。
   */
  notifyExternalUpdate<T extends EntityType>(
    EntityType: T,
    id: EntityStaticType<T, 'idType'>,
    patch: Readonly<Partial<InstanceType<T>>>
  ): void {
    const metadata = getEntityMetadata(EntityType);
    if (this.rx.readOnly) throw new AiaoRxReadOnlyError('notifyExternalUpdate', metadata.name);
    const event = new EntityLocalUpdatedEvent([
      {
        type: 'UPDATE',
        namespace: metadata.namespace,
        entity: metadata.name,
        id,
        patch,
        inversePatch: {} as Readonly<Partial<InstanceType<T>>>,
        recordAt: new Date(),
        // 外部改的是本实例挂的那套表上的这一行（US-314 B2.3）
        ...this.rx.worktreeTableSet.eventTagOf(metadata)
      }
    ]);
    const hook = this.rx.workingTreeCaptureHook;
    // 没有钩子就是没启用提交能力：照常派发，行为与接入前逐字一致（FR-046）。
    if (!hook) {
      this.rx.dispatchEvent(event);
      return;
    }
    hook.gateExternalNotify(metadata.name, metadata.namespace, () => this.rx.dispatchEvent(event));
  }

  /**
   * 获取实体仓库
   * 获取指定实体类型的仓库实例
   *
   * @template T 实体类型
   * @param EntityType - 实体类型
   * @returns 实体仓库实例
   */
  getRepository<T extends EntityType, RT extends Repository<T>>(EntityType: T): RT {
    return this.#get_entity_repository(EntityType);
  }

  /** 删除要不要走批量写入的事务：删它会让本地外键改写引用它的行，且写的是本地库（远端与 QueryCache 的删除不经本地外键） */
  #removes_in_transaction(EntityType: EntityType): boolean {
    if (!this.rx.schemaManager.cascadesOnDelete(EntityType)) return false;
    const primary = resolveBatchPrimaryAdapter([EntityType], this.rx.entitySync);
    return primary?.kind === 'local' && !isQueryCacheBatch([EntityType], this.rx.entitySync);
  }

  /**
   * 批内有缺排序键的创建或改了分组字段的更新：读尾键、追加、整批写入同在主适配器的一个事务里（US-028 写边界）
   *
   * @param unsupported - 主端是 remote-only 或 QueryCache：本地只有序列子集，不能拿来算键
   */
  async #mutations_append_sort_orders<T extends EntityType>(
    options: AiaoRxMutationsMap<T>,
    unsupported: boolean,
    check: WorkingTreeWritePreconditionCheck | undefined
  ): Promise<InstanceType<T>[]> {
    if (unsupported) {
      throw new SortOrderError(
        collectMutationEntityTypes(options as AiaoRxMutationsMap)
          .map(EntityType => getEntityMetadata(EntityType).name)
          .join(', '),
        'unsupportedPrimary',
        '缺排序键的创建与改分组字段只支持本地主适配器；remote-only / QueryCache 主端读不到完整序列'
      );
    }
    const adapter = await firstValueFrom(this.rx.localAdapter$);
    const EntityTypes = collectMutationEntityTypes(options as AiaoRxMutationsMap);
    // 事务回滚不撤销实例上的赋值：失败时撤回引擎赋上的键，重试才会重新追加
    const restore = snapshotSortOrders(sortOrderAppendEntities(options as AiaoRxMutationsMap));
    try {
      return await adapter.transaction(async executor => {
        assertMutationsTableSet(this.rx, options);
        await assertWritePreconditionsIn(this.rx, executor, check);
        // 规则判定排在算键之前：被拒的批次不该先改实例上的排序键（US-029）
        await assertMutationRules(executor, options as AiaoRxMutationsMap, this.rx.grants);
        await appendBatchSortOrders(executor, options as AiaoRxMutationsMap);
        return this.#write_mutations(executor, options, this.#mutation_writers(EntityTypes));
      });
    } catch (error) {
      restore();
      throw error;
    }
  }

  /** 批内实现了批量写钩子的门面仓储：只实例化注册类原型上声明了钩子的那些。 */
  #mutation_writers(EntityTypes: readonly EntityType[]): Repository<EntityType>[] {
    return EntityTypes.filter(EntityType => {
      const config = this.rx.getRepositoryConfig(getEntityMetadata(EntityType).repository);
      return typeof config?.class.prototype.writeMutations === 'function';
    }).map(EntityType => this.#get_entity_repository(EntityType));
  }

  /** 事务内执行一批写入：各门面的批量写钩子按实体类型顺序包住同一次 `executor.mutations`。 */
  #write_mutations<T extends EntityType>(
    executor: TransactionExecutor,
    options: AiaoRxMutationsMap<T>,
    writers: readonly Repository<EntityType>[]
  ): Promise<InstanceType<T>[]> {
    const write = writers.reduceRight<() => Promise<InstanceType<T>[]>>(
      (next, writer) => () => writer.writeMutations!(executor, options, next),
      () => executor.mutations(options)
    );
    return write();
  }

  /**
   * 批内有规则形式的写（US-029）或带了前置条件（US-333）：核对、读前像、判定与整批写入同在本地主适配器的一个事务里
   *
   * @remarks
   * 与适配器自己的 `mutations()` 同一个事务体（表集断言 + `executor.mutations()`），只在写之前多一步核对与按行判定；
   * 前像每个实体读一次，没有规则写时不读。任一行被拒，事务回滚，一条都没写。
   */
  async #mutations_guarded<T extends EntityType>(
    options: AiaoRxMutationsMap<T>,
    check: WorkingTreeWritePreconditionCheck | undefined
  ): Promise<InstanceType<T>[]> {
    const adapter = await firstValueFrom(this.rx.localAdapter$);
    return adapter.transaction(async executor => {
      assertMutationsTableSet(this.rx, options);
      await assertWritePreconditionsIn(this.rx, executor, check);
      await assertMutationRules(executor, options as AiaoRxMutationsMap, this.rx.grants);
      const EntityTypes = collectMutationEntityTypes(options as AiaoRxMutationsMap);
      return this.#write_mutations(executor, options, this.#mutation_writers(EntityTypes));
    });
  }

  /**
   * QueryCache 批次的写路径：逐条走 `Repository`，即 remote-then-local。
   *
   * @remarks
   * 不走 `adapter.mutations()`（US-020 D3）：本地那条会把缓存写进 changelog，
   * 远端那条不会 `upsertMany` 回 sqlite——两条都不是 QueryCache 的语义。
   *
   * **本批不是原子的**：QueryCache 的写按实体逐条打远端，中途失败时前面几条已经写出去了。
   * 远端事务不在本引擎的控制范围内，与其假装原子，不如让失败原样上抛。
   */
  async #mutations_query_cache<T extends EntityType>(options: AiaoRxMutationsMap<T>): Promise<InstanceType<T>[]> {
    const results: InstanceType<T>[] = [];
    // 新建直接走仓库，不经 `create()`：中间表的 `create()` 会转进批量写，回到这里就是无限递归
    for (const entity of flattenMutationEntities(options.create)) {
      results.push(await this.#get_entity_repository(entity.constructor as T).create(entity));
    }
    for (const entity of flattenMutationEntities(options.update)) results.push(await this.update(entity));
    for (const entity of flattenMutationEntities(options.remove)) results.push(await this.remove(entity));
    return results;
  }

  /**
   * 获取或创建实体仓库
   * 根据实体元数据中的repository配置创建对应类型的仓库
   *
   * @template T 实体类型
   * @template RT 仓库类型
   * @param EntityType - 实体类型
   * @returns 实体仓库实例
   * @throws {AiaoRxError} 如果仓库类型无效
   */
  #get_entity_repository<T extends EntityType, RT extends Repository<T>>(EntityType: T): RT {
    if (!this.#entity_repository_map.has(EntityType)) {
      const meta = getEntityMetadata(EntityType);
      if (!meta) throw new AiaoRxError('meta not found');
      const config = this.rx.getRepositoryConfig(meta.repository);
      if (!config) {
        throw new AiaoRxError(`Repository '${meta.repository}' not found`);
      }
      const entityRepository = new config.class(this.rx, EntityType) as RT;
      this.#entity_repository_map.set(EntityType, entityRepository);
      return entityRepository;
    }
    return this.#entity_repository_map.get(EntityType)! as unknown as RT;
  }

  /**
   * 获取实体缓存映射
   * 获取指定实体类型的缓存映射，如果不存在则创建
   *
   * @template T 实体类型
   * @param EntityType - 实体类型
   * @returns 实体缓存映射
   */
  #get_entity_cache_map<T extends EntityType>(EntityType: T): EntityIdentityCache<EntityInstanceType<T>> {
    if (this.#entity_cache_map.has(EntityType) === false) {
      this.#entity_cache_map.set(EntityType, new EntityIdentityCache());
    }
    // 存储层按 `EntityType` 这一个键类型统一收口，取出来时才按调用方的 `T` 收窄。
    // 键与值的对应关系由 `set` 的唯一写入点保证，类型系统表达不了，只能在这里断言一次。
    return this.#entity_cache_map.get(EntityType)! as EntityIdentityCache<EntityInstanceType<T>>;
  }

  /**
   * 初始化实体
   * 设置实体的状态和代理，使其可以跟踪变更
   *
   * @template T 实体类型
   * @param entity - 要初始化的实体实例
   * @param [status] - 可选的实体状态配置
   * @returns 初始化后的代理实体实例
   */
  #init_entity<T extends EntityType>(entity: EntityInstanceType<T>, status?: EntityStatusOptions<T>) {
    setSafeObjectKey(entity, ENTITY_MANAGER, this);
    const newStatus = new EntityStatus(this.rx, { target: entity, ...status });
    setSafeObjectWritableKey(entity, STATUS, newStatus);
    const proxyEntity = createEntityProxy(entity);
    setSafeObjectKey(newStatus, 'proxyTarget', proxyEntity);
    return proxyEntity;
  }
}

const entityManagers = new WeakMap<EntityType, Set<EntityManager>>();
const entityManagerContexts = new WeakMap<EntityType, EntityManager[]>();

const registerEntityManager = (EntityType: EntityType, manager: EntityManager) => {
  let managers = entityManagers.get(EntityType);
  if (!managers) {
    managers = new Set();
    entityManagers.set(EntityType, managers);
  }
  managers.add(manager);
};

const unregisterEntityManager = (EntityType: EntityType, manager: EntityManager) => {
  const managers = entityManagers.get(EntityType);
  if (!managers) return;
  managers.delete(manager);
  if (managers.size === 0) entityManagers.delete(EntityType);
};

const resolveEntityManager = (EntityType: EntityType): EntityManager => {
  const context = entityManagerContexts.get(EntityType);
  if (context?.length) return context[context.length - 1];

  const managers = entityManagers.get(EntityType);
  const entityName = getEntityMetadata(EntityType).name;
  if (!managers || managers.size === 0) throw new AiaoRxError(`Entity '${entityName}' needs an initialized AiaoRX`);
  if (managers.size === 1) return managers.values().next().value!;
  // 只读实例是可写实例旁边的视图（如只读检出位的快照实例，US-313）。两者共用的类——核心系统实体每个实例都登记——
  // 静态调用指的是可写的那个；可写的不止一个才是真歧义。一个可写的都没有（只剩几个只读实例）同样无从选，
  // 照旧报多实例：「改用 rx.entityManager 或 repository」对只读实例一样成立
  const writable = [...managers].filter(manager => !manager.rx.readOnly);
  if (writable.length === 1) return writable[0];
  throw new AiaoRxError(
    `Entity '${entityName}' is registered with multiple AiaoRX instances; use rx.entityManager or repository`
  );
};

const withEntityManagerContext = <T>(EntityType: EntityType, manager: EntityManager, callback: () => T): T => {
  const context = entityManagerContexts.get(EntityType) ?? [];
  context.push(manager);
  entityManagerContexts.set(EntityType, context);
  try {
    return callback();
  } finally {
    context.pop();
    if (context.length === 0) entityManagerContexts.delete(EntityType);
  }
};

/**
 * 实体原型方法定义
 * 定义添加到实体原型上的方法
 *
 * `this` 在运行时是 entity instance（绑定在 prototype 上调用），显式标注类型避免 noImplicitThis 报错。
 */
const PROTOTYPE_METHODS: Record<string, (this: InstanceType<EntityType>) => unknown> = {
  save: function (this: InstanceType<EntityType>) {
    return getEntityManager(this).save(this);
  },
  remove: function (this: InstanceType<EntityType>) {
    return getEntityManager(this).remove(this);
  },
  reset: function (this: InstanceType<EntityType>) {
    return getEntityManager(this).reset(this);
  }
};

const getEntityManager = (entity: InstanceType<EntityType>): EntityManager => {
  const manager = (entity as unknown as { [ENTITY_MANAGER]?: EntityManager })[ENTITY_MANAGER];
  if (!manager) throw new AiaoRxError('Entity is not attached to an initialized AiaoRX');
  return manager;
};
