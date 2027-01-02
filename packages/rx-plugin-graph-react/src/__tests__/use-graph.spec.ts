/**
 * 图 hooks 的 React 绑定契约。
 *
 * @remarks
 * 这些断言原先住在 `packages/rx-react/src/__tests__/hooks.spec.ts`。图 hooks 搬进独立绑定包之后，
 * 断言也必须跟着走：留在 `rx-react` 等于让框架绑定包的测试替一个它不再依赖的插件背书。
 *
 * 对应文件（同名同结构，三端逐条对齐）：
 * - `packages/rx-plugin-graph-angular/src/__tests__/use-graph.spec.ts`
 * - `packages/rx-plugin-graph-vue/src/__tests__/use-graph.spec.ts`
 */
import { ENTITY_STATIC_TYPES } from '@aiao/rx';
import {
  createGraphQueryResult,
  type GraphPath,
  type GraphQueryResult,
  type NeighborResult
} from '@aiao/rx-plugin-graph';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { NEVER, Observable, of, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

beforeEach(() => {
  vi.resetAllMocks();
  queryMocks.findNeighbors$.mockReturnValue(of(neighborsOf(false)));
  queryMocks.countNeighbors$.mockReturnValue(of(3));
  queryMocks.findPaths$.mockReturnValue(of(pathsOf(false)));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('图 hooks（React）', () => {
  it('三个 hook 各自派发到同名仓储方法', async () => {
    const resources = [
      renderHook(() => useGraphNeighbors(GraphNode, neighborOptions)),
      renderHook(() => useCountNeighbors(GraphNode, neighborOptions)),
      renderHook(() => useGraphPaths(GraphNode, pathOptions))
    ];

    await waitFor(() => expect(resources.every(resource => resource.result.current.hasValue)).toBe(true));

    expect(queryMocks.findNeighbors$).toHaveBeenCalledWith(neighborOptions);
    expect(queryMocks.countNeighbors$).toHaveBeenCalledWith(neighborOptions);
    expect(queryMocks.findPaths$).toHaveBeenCalledWith(pathOptions);
  });

  it('结果原样透出，带上 truncated 状态', async () => {
    queryMocks.findNeighbors$.mockReturnValue(of(neighborsOf(true)));
    queryMocks.findPaths$.mockReturnValue(of(pathsOf(true)));

    const neighbors = renderHook(() => useGraphNeighbors(GraphNode, neighborOptions));
    const paths = renderHook(() => useGraphPaths(GraphNode, pathOptions));

    await waitFor(() => expect(neighbors.result.current.hasValue).toBe(true));
    await waitFor(() => expect(paths.result.current.hasValue).toBe(true));

    expect(neighbors.result.current.value.truncated).toBe(true);
    expect(neighbors.result.current.value[0]?.node.id).toBe('neighbor');
    expect(paths.result.current.value.truncated).toBe(true);
    expect(paths.result.current.value[0]?.nodes.map(node => node.id)).toEqual(['from', 'to']);
  });

  it('未产出前的默认值：计数是 0，邻居与路径是空数组', async () => {
    // 用不自发产出的流：`of(...)` 在首次渲染里就同步产出了，测不到默认值这一刻。
    const pending = new Subject<number>();
    queryMocks.countNeighbors$.mockReturnValue(pending);
    queryMocks.findNeighbors$.mockReturnValue(NEVER);
    queryMocks.findPaths$.mockReturnValue(NEVER);

    const count = renderHook(() => useCountNeighbors(GraphNode, neighborOptions));
    const neighbors = renderHook(() => useGraphNeighbors(GraphNode, neighborOptions));
    const paths = renderHook(() => useGraphPaths(GraphNode, pathOptions));

    expect(count.result.current).toMatchObject({ value: 0, hasValue: false, isLoading: true });
    expect(neighbors.result.current).toMatchObject({ value: [], hasValue: false, isLoading: true });
    expect(paths.result.current).toMatchObject({ value: [], hasValue: false, isLoading: true });

    await act(async () => {
      pending.next(7);
    });

    expect(count.result.current).toMatchObject({ value: 7, hasValue: true, isLoading: false });
  });
});
