import type { EntityStaticType } from '@aiao/rx';
import type { GraphEntityType, GraphPath, GraphQueryResult, NeighborResult } from '@aiao/rx-plugin-graph';
import { useRepositoryQuery, type AiaoRxResource, type UseOptions } from '@aiao/rx-vue';

/**
 * @fileoverview `@aiao/rx-plugin-graph` 的 Vue 绑定层。
 *
 * @remarks
 * 三个 composable 都是 `useRepositoryQuery` 的薄包装：它们只决定「查哪个仓储方法、默认值是什么」，
 * 订阅、错误与加载状态全部由 `@aiao/rx-vue` 负责。
 * 与 React / Angular 绑定层同名同形——三端 API 对称是硬要求。
 *
 * @packageDocumentation
 */

/**
 * 查找图结构中的邻居实体
 *
 * @param EntityType 实体类
 * @param options 图查询选项（entityId、direction、level 等）
 * @returns 包含邻居实体的响应式资源对象
 *
 * @example
 * ```typescript
 * // 整体持有：resource 是 reactive 对象，解构会拿到一次性快照（见 AiaoRxResource）
 * const friends = useGraphNeighbors(User, {
 *   entityId: 'user-1',
 *   direction: 'out',
 *   level: 1
 * });
 * // 模板里用 friends.value / friends.isLoading
 * ```
 */
export const useGraphNeighbors = <T extends GraphEntityType>(
  EntityType: T,
  options: UseOptions<EntityStaticType<T, 'findNeighborsOptions'>>
): AiaoRxResource<GraphQueryResult<NeighborResult<T>>> =>
  useRepositoryQuery<T, EntityStaticType<T, 'findNeighborsOptions'>, GraphQueryResult<NeighborResult<T>>>(
    EntityType,
    'findNeighbors$',
    [],
    options
  );

/**
 * 统计图结构中的邻居实体数
 *
 * @param EntityType 实体类
 * @param options 图查询选项
 * @returns 包含统计数的响应式资源对象
 */
export const useCountNeighbors = <T extends GraphEntityType>(
  EntityType: T,
  options: UseOptions<EntityStaticType<T, 'findNeighborsOptions'>>
): AiaoRxResource<number> =>
  useRepositoryQuery<T, EntityStaticType<T, 'findNeighborsOptions'>, number>(EntityType, 'countNeighbors$', 0, options);

/**
 * 查找图中两个实体之间的路径
 *
 * @param EntityType 实体类
 * @param options 路径查询选项（fromId、toId、maxDepth 等）
 * @returns 包含路径的响应式资源对象
 *
 * @example
 * ```typescript
 * // 整体持有：resource 是 reactive 对象，解构会拿到一次性快照（见 AiaoRxResource）
 * const paths = useGraphPaths(User, {
 *   fromId: 'user-1',
 *   toId: 'user-2',
 *   maxDepth: 5
 * });
 * // 模板里用 paths.value / paths.isLoading
 * ```
 */
export const useGraphPaths = <T extends GraphEntityType>(
  EntityType: T,
  options: UseOptions<EntityStaticType<T, 'findPathsOptions'>>
): AiaoRxResource<GraphQueryResult<GraphPath<T>>> =>
  useRepositoryQuery<T, EntityStaticType<T, 'findPathsOptions'>, GraphQueryResult<GraphPath<T>>>(
    EntityType,
    'findPaths$',
    [],
    options
  );
