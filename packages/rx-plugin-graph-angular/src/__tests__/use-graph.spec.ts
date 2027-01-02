/**
 * 图 hooks 的 Angular 绑定契约。
 *
 * @remarks
 * 这些断言原先住在 `packages/rx-angular/src/__tests__/hooks.spec.ts`。图 hooks 搬进独立绑定包之后，
 * 断言也必须跟着走：留在 `rx-angular` 等于让框架绑定包的测试替一个它不再依赖的插件背书。
 *
 * 对应文件（同名同结构，三端逐条对齐）：
 * - `packages/rx-plugin-graph-react/src/__tests__/use-graph.spec.ts`
 * - `packages/rx-plugin-graph-vue/src/__tests__/use-graph.spec.ts`
 */
import { ENTITY_STATIC_TYPES } from '@aiao/rx';
import type { AiaoRxResource } from '@aiao/rx-angular';
import {
  createGraphQueryResult,
  type GraphPath,
  type GraphQueryResult,
  type NeighborResult
} from '@aiao/rx-plugin-graph';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NEVER, Observable, of, Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useCountNeighbors, useGraphNeighbors, useGraphPaths } from '../index.js';

interface NeighborOptions {
  direction?: 'in' | 'out';
  entityId: string;
  level?: number;
}

interface PathOptions {
  fromId: string;
  maxDepth?: number;
  toId: string;
}

const queryMocks = {
  findNeighbors$: vi.fn<(options: NeighborOptions) => Observable<GraphQueryResult<NeighborResult<typeof GraphNode>>>>(),
  countNeighbors$: vi.fn<(options: NeighborOptions) => Observable<number>>(),
  findPaths$: vi.fn<(options: PathOptions) => Observable<GraphQueryResult<GraphPath<typeof GraphNode>>>>()
};

/** 满足 `IGraphEntity`：`id` / `createdAt` / `updatedAt` 齐备。 */
class GraphNode {
  static [ENTITY_STATIC_TYPES]: { findNeighborsOptions: NeighborOptions; findPathsOptions: PathOptions } = {
    findNeighborsOptions: { entityId: '' },
    findPathsOptions: { fromId: '', toId: '' }
  };

  readonly createdAt = new Date(0);
  readonly updatedAt = new Date(0);

  constructor(readonly id = 'node') {}

  static findNeighbors$(options: NeighborOptions): Observable<GraphQueryResult<NeighborResult<typeof GraphNode>>> {
    return queryMocks.findNeighbors$(options);
  }

  static countNeighbors$(options: NeighborOptions): Observable<number> {
    return queryMocks.countNeighbors$(options);
  }

  static findPaths$(options: PathOptions): Observable<GraphQueryResult<GraphPath<typeof GraphNode>>> {
    return queryMocks.findPaths$(options);
  }
}

const neighborsOf = (truncated: boolean): GraphQueryResult<NeighborResult<typeof GraphNode>> =>
  createGraphQueryResult(
    [
      {
        node: new GraphNode('neighbor'),
        edge: { sourceId: 'source', targetId: 'neighbor', direction: 'out' as const },
        level: 1
      }
    ],
    truncated
  );

const pathsOf = (truncated: boolean): GraphQueryResult<GraphPath<typeof GraphNode>> =>
  createGraphQueryResult(
    [
      {
        nodes: [new GraphNode('from'), new GraphNode('to')],
        edges: [{ sourceId: 'from', targetId: 'to' }],
        length: 1
      }
    ],
    truncated
  );

const neighborOptions: NeighborOptions = { entityId: 'source', direction: 'out', level: 1 };
const pathOptions: PathOptions = { fromId: 'from', toId: 'to', maxDepth: 5 };

/** Angular 资源是惰性的：读一次 signal 再冲刷 effect，查询才启动。 */
const start = (...resources: AiaoRxResource<unknown>[]): void => {
  for (const resource of resources) resource.value();
  TestBed.flushEffects();
};

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  vi.resetAllMocks();
  queryMocks.findNeighbors$.mockReturnValue(of(neighborsOf(false)));
  queryMocks.countNeighbors$.mockReturnValue(of(3));
  queryMocks.findPaths$.mockReturnValue(of(pathsOf(false)));
});

describe('图 hooks（Angular）', () => {
  it('三个 hook 各自派发到同名仓储方法', () => {
    TestBed.runInInjectionContext(() => {
      const neighbors = useGraphNeighbors(GraphNode, neighborOptions);
      const count = useCountNeighbors(GraphNode, neighborOptions);
      const paths = useGraphPaths(GraphNode, pathOptions);
      start(neighbors, count, paths);

      expect(neighbors.hasValue()).toBe(true);
      expect(count.value()).toBe(3);
      expect(paths.hasValue()).toBe(true);

      expect(queryMocks.findNeighbors$).toHaveBeenCalledWith(neighborOptions);
      expect(queryMocks.countNeighbors$).toHaveBeenCalledWith(neighborOptions);
      expect(queryMocks.findPaths$).toHaveBeenCalledWith(pathOptions);
    });
  });

  it('结果原样透出，带上 truncated 状态', () => {
    queryMocks.findNeighbors$.mockReturnValue(of(neighborsOf(true)));
    queryMocks.findPaths$.mockReturnValue(of(pathsOf(true)));

    TestBed.runInInjectionContext(() => {
      const neighbors = useGraphNeighbors(GraphNode, neighborOptions);
      const paths = useGraphPaths(GraphNode, pathOptions);
      start(neighbors, paths);

      expect(neighbors.value().truncated).toBe(true);
      expect(neighbors.value()[0]?.node.id).toBe('neighbor');
      expect(paths.value().truncated).toBe(true);
      expect(paths.value()[0]?.nodes.map(node => node.id)).toEqual(['from', 'to']);
    });
  });

  it('未产出前的默认值：计数是 0，邻居与路径是空数组', () => {
    // 用不自发产出的流：`of(...)` 一启动就同步产出，测不到默认值这一刻。
    const pending = new Subject<number>();
    queryMocks.countNeighbors$.mockReturnValue(pending);
    queryMocks.findNeighbors$.mockReturnValue(NEVER);
    queryMocks.findPaths$.mockReturnValue(NEVER);

    TestBed.runInInjectionContext(() => {
      const count = useCountNeighbors(GraphNode, neighborOptions);
      const neighbors = useGraphNeighbors(GraphNode, neighborOptions);
      const paths = useGraphPaths(GraphNode, pathOptions);
      start(count, neighbors, paths);

      expect([count.value(), count.hasValue(), count.isLoading()]).toEqual([0, false, true]);
      expect([neighbors.value(), neighbors.hasValue(), neighbors.isLoading()]).toEqual([[], false, true]);
      expect([paths.value(), paths.hasValue(), paths.isLoading()]).toEqual([[], false, true]);

      pending.next(7);

      expect([count.value(), count.hasValue(), count.isLoading()]).toEqual([7, true, false]);
    });
  });
});
