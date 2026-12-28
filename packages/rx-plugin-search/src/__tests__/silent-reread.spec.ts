/**
 * 静默重读（`subscribeRereads`）：别的标签页离开时，可能漏了变更、也可能什么都没变，所以不能让界面看出来。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createSearchHandle, type PerformSearch } from '../core/search-handle.js';
import type { SearchHandle, SearchResult, SearchState } from '../types.js';

const PAGE_SIZE = 2;

const row = (id: string): SearchResult => ({
  entity: 'Article',
  collection: 'article',
  id,
  rank: -1,
  matchedField: 'title',
  snippet: `snip-${id}`
});

/** 查的是 `rows` 此刻的内容；`hold()` 之后的读都停住，直到 `release()` */
const createSource = (ids: readonly string[]) => {
  const rows = [...ids];
  let gate: Promise<void> | undefined;
  let release: () => void = () => undefined;
  const performSearch = vi.fn<PerformSearch>(async (_query, page) => {
    await gate;
    const start = page * PAGE_SIZE;
    return { results: rows.slice(start, start + PAGE_SIZE).map(row), hasMore: rows.length > start + PAGE_SIZE };
  });
  return {
    rows,
    performSearch,
    hold: () => {
      gate = new Promise(resolve => {
        release = () => {
          gate = undefined;
          resolve();
        };
      });
    },
    release: () => release()
  };
};

const watch = (handle: SearchHandle) => {
  const results: string[][] = [];
  const states: SearchState[] = [];
  const hasMore: boolean[] = [];
  handle.results$.subscribe(found => results.push(found.map(({ id }) => id)));
  handle.state$.subscribe(state => states.push(state));
  handle.hasMore$.subscribe(more => hasMore.push(more));
  return {
    results,
    states,
    hasMore,
    clear: () => [results, states, hasMore].forEach(seen => (seen.length = 0))
  };
};

describe('静默重读', () => {
  const handles: SearchHandle[] = [];
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    for (const handle of handles.splice(0)) handle.destroy();
    vi.useRealTimers();
  });

  const open = async (source: ReturnType<typeof createSource>, initialQuery = 'alpha') => {
    let reread: () => void = () => undefined;
    const handle = createSearchHandle({
      performSearch: source.performSearch,
      initialQuery,
      subscribeRereads: onReread => {
        reread = onReread;
        return () => {
          reread = () => undefined;
        };
      }
    });
    handles.push(handle);
    await vi.advanceTimersByTimeAsync(0);
    return { handle, reread: () => reread(), seen: watch(handle) };
  };
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it('行变少了：停在最后一页，之后不再有下一页', async () => {
    const source = createSource(['a', 'b', 'c', 'd', 'e']);
    const { handle, reread, seen } = await open(source);
    await handle.loadMore();
    expect(seen.results.at(-1)).toEqual(['a', 'b', 'c', 'd']);
    seen.clear();

    source.rows.splice(1);
    reread();
    await settle();
    expect(seen.results).toEqual([['a']]);
    expect(seen.states).not.toContain('loading');
    expect(seen.hasMore.at(-1)).toBe(false);
  });

  it('读失败：保留原来的结果，不进 error', async () => {
    const source = createSource(['a']);
    const { reread, seen } = await open(source);
    seen.clear();
    source.performSearch.mockRejectedValueOnce(new Error('读不出来'));
    reread();
    await settle();
    expect(source.performSearch).toHaveBeenCalledTimes(2);
    expect(seen).toMatchObject({ results: [], states: [], hasMore: [] });
  });

  it('翻页还没读完就来了：等翻完再重读，两页都在', async () => {
    const source = createSource(['a', 'b', 'c']);
    const { handle, reread, seen } = await open(source);
    source.hold();
    const loading = handle.loadMore();
    source.rows[0] = 'z';
    reread();
    source.release();
    await loading;
    await settle();
    expect(seen.results.at(-1)).toEqual(['z', 'b', 'c']);
    expect(seen.states.at(-1)).toBe('success');
  });

  it('重读途中换了词：旧词的结果不写回来', async () => {
    const source = createSource(['a']);
    const { handle, reread, seen } = await open(source);
    seen.clear();
    source.hold();
    source.rows.unshift('z');
    reread();
    handle.setQuery('beta');
    await vi.advanceTimersByTimeAsync(400);
    source.release();
    await settle();
    expect(seen.states).toEqual(['loading', 'success']);
    expect(seen.results.at(-1)).toEqual(['z', 'a']);
    expect(source.performSearch.mock.calls.map(([query]) => query)).toEqual(['alpha', 'alpha', 'beta']);
  });

  it('重读途中清空：不把结果写回来', async () => {
    const source = createSource(['a']);
    const { handle, reread, seen } = await open(source);
    source.hold();
    source.rows.unshift('z');
    reread();
    handle.clear();
    seen.clear();
    source.release();
    await settle();
    expect(seen).toMatchObject({ results: [], states: [] });
  });

  it('还没搜过：不去查', async () => {
    const source = createSource(['a']);
    const { reread } = await open(source, '');
    reread();
    await settle();
    expect(source.performSearch).not.toHaveBeenCalled();
  });
});
