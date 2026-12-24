import { PropertyType } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { EntityListDataSource, EntityListRemote } from '../../entity-list/data-source.js';
import { createEntityListSourceFetcher, deriveEntityListSourceState } from '../../entity-list/source-fetch.js';
import type { FilterQuery } from '../../entity-list/types.js';
import { modelEnMessages, modelMessages } from '../../messages.js';

const EMPTY: FilterQuery = { combinator: 'and', rules: [] };
const ACTIVE: FilterQuery = { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'active' }] };
const only = (field: string, operator: string): FilterQuery => ({
  combinator: 'and',
  rules: [{ field, operator, value: 'active' }]
});
const EITHER: FilterQuery = { combinator: 'or', rules: [...ACTIVE.rules, ...only('status', '!=').rules] };

describe('独立数据源的取数（US-551）', () => {
  let remote: { load: Mock<EntityListRemote['load']>; loadMore: Mock<EntityListRemote['loadMore']> };
  let source: EntityListDataSource;

  beforeEach(() => {
    remote = { load: vi.fn(), loadMore: vi.fn() };
    source = {
      displayName: '用户',
      fields: [{ name: 'status', displayName: '状态', type: PropertyType.string }],
      records: [],
      remote: { hasMore: true, loadingMore: false, ...remote }
    };
  });
  const patch = (changes: Partial<EntityListDataSource>, state: Partial<EntityListRemote> = {}): EntityListDataSource =>
    (source = { ...source, ...changes, remote: { ...source.remote!, ...state } });

  describe('createEntityListSourceFetcher', () => {
    it('重试重发最近一次发出的那种请求', () => {
      const fetcher = createEntityListSourceFetcher();
      fetcher.load(source, EMPTY);
      fetcher.retry(source, EMPTY);
      expect(remote.load).toHaveBeenCalledTimes(2);
      fetcher.loadMore(source, EMPTY);
      fetcher.retry(source, EMPTY);
      expect(remote.loadMore).toHaveBeenCalledTimes(2);
      fetcher.load(source, ACTIVE);
      fetcher.retry(source, ACTIVE);
      expect(remote.load.mock.calls).toEqual([[EMPTY], [EMPTY], [ACTIVE], [ACTIVE]]);
      expect(remote.loadMore).toHaveBeenCalledTimes(2);
    });

    it('没有下一页时重试从头取，不会什么都不做', () => {
      const fetcher = createEntityListSourceFetcher();
      fetcher.loadMore(source, EMPTY);
      fetcher.retry(patch({}, { hasMore: false }), EMPTY);
      expect(remote.loadMore).toHaveBeenCalledTimes(1);
      expect(remote.load).toHaveBeenCalledTimes(1);
    });

    it('取完、正在取首页或下一页时不续取，没发出的续取不影响重试', () => {
      const fetcher = createEntityListSourceFetcher();
      fetcher.loadMore(patch({}, { hasMore: false }), EMPTY);
      fetcher.loadMore(patch({}, { hasMore: true, loadingMore: true }), EMPTY);
      fetcher.loadMore(patch({ loading: true }, { loadingMore: false }), EMPTY);
      fetcher.loadMore({ ...source, remote: undefined }, EMPTY);
      expect(remote.loadMore).not.toHaveBeenCalled();
      fetcher.retry(patch({ loading: false }), EMPTY);
      expect(remote.load).toHaveBeenCalledTimes(1);
    });

    it('换条件失败后不续取，重试按新条件从头取，取到之后恢复续取', () => {
      const fetcher = createEntityListSourceFetcher();
      fetcher.load(source, ACTIVE);
      fetcher.loadMore(source, ACTIVE);
      fetcher.load(source, EMPTY);
      patch({ error: '失败' });
      fetcher.loadMore(source, EMPTY);
      expect(remote.loadMore).toHaveBeenCalledTimes(1);
      fetcher.retry(source, EMPTY);
      expect(remote.load.mock.calls).toEqual([[ACTIVE], [EMPTY], [EMPTY]]);
      fetcher.loadMore(patch({ error: undefined }), EMPTY);
      expect(remote.loadMore).toHaveBeenCalledTimes(2);
    });

    it('续取失败后仍能接着续取', () => {
      const fetcher = createEntityListSourceFetcher();
      fetcher.load(source, EMPTY);
      fetcher.loadMore(source, EMPTY);
      fetcher.loadMore(patch({ error: '失败' }), EMPTY);
      expect(remote.loadMore).toHaveBeenCalledTimes(2);
    });

    it('平铺的服务端数据源收到表达不了的条件时三个动作都不发出', () => {
      const fetcher = createEntityListSourceFetcher();
      const flat = patch({ flatFilter: true });
      fetcher.load(flat, EITHER);
      fetcher.loadMore(flat, EITHER);
      fetcher.retry(flat, EITHER);
      expect(remote.load).not.toHaveBeenCalled();
      expect(remote.loadMore).not.toHaveBeenCalled();
      fetcher.load(flat, ACTIVE);
      fetcher.load({ ...flat, flatFilter: false }, EITHER);
      expect(remote.load.mock.calls).toEqual([[ACTIVE], [EITHER]]);
    });

    it('平铺的服务端数据源不认识条件里的字段，或字段不允许这个操作符时不发出', () => {
      const fetcher = createEntityListSourceFetcher();
      const flat = patch({ flatFilter: true });
      const limited: EntityListDataSource = {
        ...flat,
        filterFields: [{ name: 'q', displayName: '关键字', type: PropertyType.string, operators: ['contains'] }]
      };
      fetcher.load(flat, only('gone', '='));
      fetcher.load(flat, only('status', 'between'));
      fetcher.load(limited, ACTIVE);
      fetcher.load(limited, only('q', '='));
      expect(remote.load).not.toHaveBeenCalled();
      fetcher.load(limited, only('q', 'contains'));
      fetcher.load({ ...flat, flatFilter: false }, only('gone', '='));
      expect(remote.load.mock.calls).toEqual([[only('q', 'contains')], [only('gone', '=')]]);
    });

    it('完整投影由宿主重取', () => {
      const fetcher = createEntityListSourceFetcher();
      const refresh = vi.fn();
      const local = { ...source, remote: undefined, refresh };
      fetcher.load(local, ACTIVE);
      fetcher.retry(local, ACTIVE);
      expect(refresh).toHaveBeenCalledTimes(2);
      expect(remote.load).not.toHaveBeenCalled();
    });
  });

  describe('deriveEntityListSourceState', () => {
    it('没有数据源或是完整投影时没有计数和「加载更多」，没有出错就能断定没有数据', () => {
      const none = {
        canLoad: false,
        countText: '',
        loading: false,
        loadMore: 'hidden',
        loadMoreFallback: 'row',
        knownEmpty: true
      };
      expect(deriveEntityListSourceState(undefined, EMPTY, 0)).toEqual({ ...none, canRefresh: false });
      const local = { ...source, remote: undefined };
      expect(deriveEntityListSourceState(local, EMPTY, 0)).toEqual({ ...none, canRefresh: false });
      expect(deriveEntityListSourceState({ ...local, refresh: vi.fn() }, EMPTY, 0)).toEqual({
        ...none,
        canRefresh: true
      });
      expect(deriveEntityListSourceState({ ...local, error: '失败' }, EMPTY, 0)).toMatchObject({
        error: '失败',
        knownEmpty: false
      });
    });

    it('计数写已加载或总数，还不知道有多少行时留空', () => {
      const count = (rows: number) => deriveEntityListSourceState(source, EMPTY, rows).countText;
      expect(count(2)).toBe('已加载 2 条');
      patch({}, { hasMore: false });
      expect(count(2)).toBe('共 2 条');
      patch({ error: '失败' });
      expect(count(2)).toBe('共 2 条');
      expect(count(0)).toBe('');
      patch({ error: undefined, loading: true });
      expect(count(2)).toBe('');
    });

    it('「加载更多」在有下一页时可用，取数中停用，出错或取完后隐藏', () => {
      const loadMore = () => deriveEntityListSourceState(source, EMPTY, 2).loadMore;
      expect(loadMore()).toBe('ready');
      patch({}, { loadingMore: true });
      expect(loadMore()).toBe('busy');
      patch({ loading: true }, { loadingMore: false });
      expect(loadMore()).toBe('busy');
      patch({ loading: false, error: '失败' });
      expect(loadMore()).toBe('hidden');
      patch({ error: undefined }, { hasMore: false });
      expect(loadMore()).toBe('hidden');
    });

    it('「加载更多」隐藏后，停在它上面的焦点出错时交给「重试」，否则交给当前行', () => {
      const fallback = (query = EMPTY) => {
        const { loadMore, loadMoreFallback } = deriveEntityListSourceState(source, query, 2);
        return [loadMore, loadMoreFallback];
      };
      patch({}, { hasMore: false });
      expect(fallback()).toEqual(['hidden', 'row']);
      patch({ error: '失败' });
      expect(fallback()).toEqual(['hidden', 'retry']);
      patch({ flatFilter: true });
      expect(fallback(EITHER)).toEqual(['hidden', 'row']);
    });

    it('还有下一页时不能断定没有数据', () => {
      expect(deriveEntityListSourceState(source, EMPTY, 0).knownEmpty).toBe(false);
      expect(deriveEntityListSourceState(patch({}, { hasMore: false }), EMPTY, 0).knownEmpty).toBe(true);
    });

    it('平铺的服务端数据源收到表达不了的条件：说明原因，不算在取数，也不给刷新与续取', () => {
      patch({ flatFilter: true, loading: true, error: '失败' });
      expect(deriveEntityListSourceState(source, EITHER, 0)).toEqual({
        error: '没有取数，数据源不支持这组筛选条件：条件之间只能用「且」连接，请清空后重新添加',
        loading: false,
        canLoad: false,
        canRefresh: false,
        countText: '',
        loadMore: 'hidden',
        loadMoreFallback: 'row',
        knownEmpty: false
      });
      const english = new I18n({
        defaultLocale: 'en',
        deviceLocale: 'en',
        catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
      });
      expect(deriveEntityListSourceState(source, EITHER, 0, english).error).toMatch(/^Nothing was loaded.*AND/);
      expect(deriveEntityListSourceState({ ...source, remote: undefined }, EITHER, 0).error).toBe('失败');
    });

    it('字段或操作符不被数据源接受时说明是哪一个', () => {
      const reason = (query: FilterQuery) => deriveEntityListSourceState(source, query, 0).error;
      patch({ flatFilter: true });
      const prefix = '没有取数，数据源不支持这组筛选条件：';
      expect(reason(only('gone', '='))).toBe(`${prefix}字段 "gone" 不存在`);
      expect(reason(only('status', 'between'))).toBe(`${prefix}操作符 "between" 不支持字段 "status"`);
      expect(reason(ACTIVE)).toBeUndefined();
      // 条件的值不在这里检查：填没填对由查询构造器和服务端判断
      expect(reason({ combinator: 'and', rules: [{ field: 'status', operator: '=', value: '' }] })).toBeUndefined();
      patch({ filterFields: [{ name: 'q', displayName: '关键字', type: PropertyType.string }] });
      expect(reason(ACTIVE)).toBe(`${prefix}字段 "status" 不存在`);
    });

    it('条件交得出去才能从头取：字段晚到时跟着变，行数、加载与出错都不影响', () => {
      const canLoad = (query = ACTIVE) => deriveEntityListSourceState(source, query, 0).canLoad;
      patch({ flatFilter: true, filterFields: [] });
      expect(canLoad()).toBe(false);
      expect(canLoad(EMPTY)).toBe(true);
      patch({ filterFields: undefined });
      expect(canLoad()).toBe(true);
      patch({ loading: true, error: '失败' }, { hasMore: false });
      expect(canLoad()).toBe(true);
      patch({ flatFilter: false, filterFields: [] });
      expect(canLoad()).toBe(true);
      const local = { ...source, remote: undefined, refresh: vi.fn() };
      expect(deriveEntityListSourceState(local, ACTIVE, 0).canLoad).toBe(false);
    });
  });
});
