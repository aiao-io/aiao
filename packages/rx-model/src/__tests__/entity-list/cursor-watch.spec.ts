/**
 * 默认列表的活查询数据源（US-403 AC#14）：三端默认 `EntityList` 用它把实体游标查询接进列表控制器。
 * 条件合并与排序沿用默认列表原来的规则：固定条件与用户条件 AND 合并，排序按列表视图生成（分组优先、唯一键收尾）。
 */
import type { EntityMetadata } from '@aiao/rx';
import { of, type Observable } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  createEntityListCursorWatch,
  type EntityInstance,
  type EntityListCursorQuery,
  type EntityListCursorRepository,
  type EntityListWatchContext
} from '../../index.js';

class Row implements EntityInstance {
  [key: string]: unknown;
  constructor(readonly id: string) {}
  async save(): Promise<void> {
    return;
  }
  async remove(): Promise<void> {
    return;
  }
}

const context = (overrides: Partial<EntityListWatchContext> = {}): EntityListWatchContext => ({
  query: undefined,
  sorts: [],
  page: 0,
  pageSize: 100,
  limit: 100,
  ...overrides
});

function repository(result: Row[] = [new Row('a')]) {
  const findByCursor = vi.fn<(options: EntityListCursorQuery) => Observable<Row[]>>(() => of(result));
  return { findByCursor } satisfies EntityListCursorRepository<Row>;
}

const plain = { manualOrder: undefined } as unknown as EntityMetadata;
const userRule = { field: 'title', operator: '=', value: 'x' };
const fixedRule = { field: 'ownerId', operator: '=', value: 'o1' };

describe('createEntityListCursorWatch', () => {
  it('按上下文的条数订阅游标查询，推送的数组即当前窗口的记录', () => {
    const repo = repository();
    const watch = createEntityListCursorWatch(repo, { metadata: plain });
    const seen: unknown[] = [];
    watch(context({ limit: 200 })).subscribe({ next: value => seen.push(value) });

    expect(repo.findByCursor).toHaveBeenCalledWith({
      where: { combinator: 'and', rules: [] },
      orderBy: [{ field: 'id', sort: 'desc' }],
      limit: 200
    });
    expect(seen).toEqual([{ records: [new Row('a')] }]);
  });

  it('固定条件与用户条件 AND 合并，任一方为空时只用另一方', () => {
    const repo = repository();
    const fixedQuery = { combinator: 'and' as const, rules: [fixedRule] };
    const user = { combinator: 'or' as const, rules: [userRule] };
    const wheres = () => repo.findByCursor.mock.calls.map(([options]) => options.where);

    createEntityListCursorWatch(repo, { metadata: plain, fixedQuery })(context({ query: user })).subscribe({});
    createEntityListCursorWatch(repo, { metadata: plain, fixedQuery })(
      context({ query: { combinator: 'and', rules: [] } })
    ).subscribe({});
    createEntityListCursorWatch(repo, { metadata: plain })(context({ query: user })).subscribe({});

    expect(wheres()).toEqual([{ combinator: 'and', rules: [fixedRule, userRule] }, fixedQuery, user]);
  });

  it('排序按列表视图生成：用户排序以 id 收尾，分组字段优先，分组随读取函数的当前值变化', () => {
    const repo = repository();
    let groupBy: string | null = null;
    const watch = createEntityListCursorWatch(repo, { metadata: plain, groupBy: () => groupBy });
    const orders = () => repo.findByCursor.mock.calls.map(([options]) => options.orderBy);

    watch(context({ sorts: [{ field: 'title', sort: 'asc' }] })).subscribe({});
    groupBy = 'completed';
    watch(context()).subscribe({});

    expect(orders()).toEqual([
      [
        { field: 'title', sort: 'asc' },
        { field: 'id', sort: 'asc' }
      ],
      [
        { field: 'completed', sort: 'asc' },
        { field: 'id', sort: 'desc' }
      ]
    ]);
  });
});
