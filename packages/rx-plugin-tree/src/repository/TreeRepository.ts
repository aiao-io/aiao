import { AiaoRx, EntityType, getFingerprintByEntities, getFingerprintPrimitive, Repository } from '@aiao/rx';
import { Observable, switchMap, tap } from 'rxjs';
import { TREE_QUERY_TYPE_LIST, TREE_QUERY_TYPES } from '../constants.js';
import { ITreeEntity } from '../entity/tree-entity.interface.js';
import { merge_create } from '../query/merge_create.js';
import { merge_remove } from '../query/merge_remove.js';
import { merge_update } from '../query/merge_update.js';
import { assertTreeLevel } from './tree-level.utils.js';
import { FindTreeOptions, ITreeRepository } from './tree-repository.interface.js';

/**
 * 树结构实体仓库
 * 根据配置决策实体的具体操作
 *
 * @template T - 必须是实现 ITreeEntity 接口的实体类型（通常继承 TreeAdjacencyListEntityBase）
 *
 * @example
 * ```typescript
 * // ✅ 正确：继承 TreeAdjacencyListEntityBase
 * // 不必写 repository：`repository: 'TreeRepository'` 与 `features.tree` 都由基类声明，
 * // 沿原型链继承下来（要覆盖就在自己的 @Entity 里显式声明）
 * @Entity({ name: 'Category' })
 * class Category extends TreeAdjacencyListEntityBase {
 *   name!: string;
 * }
 *
 * // 可以使用树查询方法
 * Category.findDescendants({ entityId: 'root-id' });
 * Category.findAncestors({ entityId: 'leaf-id' });
 *
 * // ❌ 错误：只继承 EntityBase，没有实现 ITreeEntity
 * @Entity({ name: 'User' })
 * class User extends EntityBase {
 *   name!: string;
 * }
 *
 * // 编译错误：User 不满足 TreeRepository 的类型约束
 * // User.findDescendants({ entityId: 'id' }); // TypeScript 错误
 * ```
 */

export class TreeRepository<
  T extends EntityType & (new (...args: never[]) => ITreeEntity),
  RepositoryType extends ITreeRepository<T> = ITreeRepository<T>
> extends Repository<T, RepositoryType> {
  // 直接摊开单一来源：挂到实体上的静态方法名与 merge 登记的 task 类型本就是同一批，
  // 各写一份时漏掉这里 = 实体上根本没有这个查询方法。
  protected static override _STATIC_METHODS = [...super._STATIC_METHODS, ...TREE_QUERY_TYPE_LIST];

  constructor(rx: AiaoRx, EntityType: T) {
    super(rx, EntityType);
    // 四个树 task 类型各自登记增量 merge。核心的默认 merge 已不认识树类型，
    // 这三行是树查询拿到增量行为的唯一入口；未登记的类型（findAll / count 等）
    // 仍走核心默认实现。
    TREE_QUERY_TYPES.forEach(type => {
      this.queryManager.registerMergeCreateFn(type, merge_create);
      this.queryManager.registerMergeUpdateFn(type, merge_update);
      this.queryManager.registerMergeRemoveFn(type, merge_remove);
    });
  }

  /**
   * 查询子孙
   */
  findDescendants(options: FindTreeOptions<T>): Observable<InstanceType<T>[]> {
    options = this.#normalizeOptions(options);
    const runner = () =>
      this.primary$.pipe(
        switchMap(local => local.findDescendants(options)),
        tap(this._setLocals)
      );
    return this.queryManager.createTask({
      options: { type: 'findDescendants', options },
      runner,
      getFingerprint: getFingerprintByEntities
    }).result$;
  }

  /**
   * 查询子孙数量
   */
  countDescendants(options: FindTreeOptions<T>): Observable<number> {
    options = this.#normalizeOptions(options);
    const runner = () => this.primary$.pipe(switchMap(local => local.countDescendants(options)));
    return this.queryManager.createTask({
      options: { type: 'countDescendants', options },
      runner,
      getFingerprint: getFingerprintPrimitive
    }).result$;
  }

  /**
   * 查询祖先
   */
  findAncestors(options: FindTreeOptions<T>): Observable<InstanceType<T>[]> {
    options = this.#normalizeOptions(options);
    const runner = () =>
      this.primary$.pipe(
        switchMap(local => local.findAncestors(options)),
        tap(this._setLocals)
      );
    return this.queryManager.createTask({
      options: { type: 'findAncestors', options },
      runner,
      getFingerprint: getFingerprintByEntities
    }).result$;
  }

  /**
   * 查询祖先数量
   */
  countAncestors(options: FindTreeOptions<T>): Observable<number> {
    options = this.#normalizeOptions(options);
    const runner = () => this.primary$.pipe(switchMap(local => local.countAncestors(options)));
    return this.queryManager.createTask({
      options: { type: 'countAncestors', options },
      runner,
      getFingerprint: getFingerprintPrimitive
    }).result$;
  }

  /**
   * 归一查询选项。
   *
   * 两件事：`entityId` 的 `undefined` 与 `null` 在树语义里都表示「查全树」，统一成 `null`；
   * `level` 交给 {@link assertTreeLevel} 校验后原样透传 —— 不传就是 `undefined`（不限深度），
   * 非法值直接抛错。这里**不做裁剪**：把越界值悄悄改成边界值，只会让调用方拿到一份
   * 自己没要过的结果，且掩盖掉注入探针。
   */
  #normalizeOptions(options: FindTreeOptions<T>): FindTreeOptions<T> {
    return { ...options, level: assertTreeLevel(options.level), entityId: options.entityId ?? null };
  }
}
