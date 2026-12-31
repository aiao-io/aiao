import type { EntityStaticType } from '@aiao/rx';
import type { GraphEntityType, GraphPath, GraphQueryResult, NeighborResult } from '@aiao/rx-plugin-graph';
import { useRepositoryQuery, type AiaoRxResource, type UseOptions } from '@aiao/rx-react';

/**
 * @fileoverview `@aiao/rx-plugin-graph` 的 React 绑定层。
 *
 * @remarks
 * 三个 hook 都是 `useRepositoryQuery` 的薄包装：它们只决定「查哪个仓储方法、默认值是什么」，
 * 订阅、错误与加载状态全部由 `@aiao/rx-react` 负责。
 * 与 Vue / Angular 绑定层同名同形——三端 API 对称是硬要求。
 *
 * @packageDocumentation
 */

/**
 * 查找图实体的邻居。
 *
 * @param EntityType 图实体类型。
 * @param options 邻居查询选项或幂等 factory。
 * @returns 邻居实体数组的查询资源。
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
 * 统计图实体的邻居数量。
 *
 * @param EntityType 图实体类型。
 * @param options 邻居查询选项或幂等 factory。
 * @returns 以 `0` 为初值的数量资源。
 */
export const useCountNeighbors = <T extends GraphEntityType>(
  EntityType: T,
  options: UseOptions<EntityStaticType<T, 'findNeighborsOptions'>>
): AiaoRxResource<number> =>
  useRepositoryQuery<T, EntityStaticType<T, 'findNeighborsOptions'>, number>(EntityType, 'countNeighbors$', 0, options);

/**
 * 查找图实体之间的路径。
 *
 * @param EntityType 图实体类型。
 * @param options 路径查询选项或幂等 factory。
 * @returns 路径结果数组的查询资源。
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
