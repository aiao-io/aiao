import type { EntityStaticType } from '@aiao/rx';
import { useRepositoryQuery, type AiaoRxResource, type UseOptions } from '@aiao/rx-angular';
import type { GraphEntityType, GraphPath, GraphQueryResult, NeighborResult } from '@aiao/rx-plugin-graph';

/**
 * @fileoverview `@aiao/rx-plugin-graph` 的 Angular 绑定层。
 *
 * @remarks
 * 三个函数都是 `useRepositoryQuery` 的薄包装：它们只决定「查哪个仓储方法、默认值是什么」，
 * 订阅、错误与加载状态全部由 `@aiao/rx-angular` 负责。
 * 与 React / Vue 绑定层同名同形——三端 API 对称是硬要求。
 *
 * @packageDocumentation
 */

/**
 * 查找图结构中的邻接实体
 *
 * @param EntityType 实体类
 * @param options 图查询参数（entityId、方向、层级等）
 * @returns 返回包含邻居实体的资源 signal
 *
 * @example
 * ```typescript
 * const friends = useGraphNeighbors(User, {
 *   entityId: 'user-1',
 *   direction: 'out',
 *   level: 1
 * });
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
 * 统计图结构中的邻接数量
 *
 * @param EntityType 实体类
 * @param options 图查询参数
 * @returns 返回包含数量的资源 signal
 */
export const useCountNeighbors = <T extends GraphEntityType>(
  EntityType: T,
  options: UseOptions<EntityStaticType<T, 'findNeighborsOptions'>>
): AiaoRxResource<number> =>
  useRepositoryQuery<T, EntityStaticType<T, 'findNeighborsOptions'>, number>(EntityType, 'countNeighbors$', 0, options);

/**
 * 查找图结构中两个实体之间的路径
 *
 * @param EntityType 实体类
 * @param options 路径查询参数（fromId、toId、最大深度等）
 * @returns 返回包含路径的资源 signal
 *
 * @example
 * ```typescript
 * const paths = useGraphPaths(User, {
 *   fromId: 'user-1',
 *   toId: 'user-2',
 *   maxDepth: 5
 * });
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
