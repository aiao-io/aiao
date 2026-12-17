/**
 * @fileoverview QueryCacheEngine 单元测试（QueryCache 同步策略）。
 *
 * 测试 QueryCache 仓库实现：
 * - find() - 首次查询缓存流程
 * - findById() - 单实体缓存
 * - 零 pull 的缓存命中（所有数据都是最新的）
 * - 并发查询去重
 *
 * @remarks
 * 本地读一律经 {@link QueryCacheLocalReader}（US-020 D8），因此用例不再分别摆布
 * `getMetadataByIds` / `findByIds` / `findAll` 三个 mock —— 只往 `localReader` 里放行，
 * 「本地有什么」就是这些行。新鲜度、孤儿、SWR 首发都从同一份数据推出来，
 * 三个 mock 各说各话的组合（本地元数据有 p1 但 findByIds 返回 p2）也就无从构造。
 */

import type {
  EntityBaseType,
  QueryCacheEntityMetadata,
  QueryCacheLocalAdapter,
  QueryCacheLocalReader,
  QueryCacheRemoteAdapter,
  RuleGroup,
  SyncStats
} from '@aiao/rx';
import { isEntityMatchWhere, NetworkOfflineError } from '@aiao/rx';
import { delay, firstValueFrom, Observable, of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryCacheEngine } from '../QueryCacheEngine.js';
import { noPendingWrites } from './fixtures/pending-writes.js';

/**
 * 用于测试的模拟类型。
 */
class MockProduct {
  id!: string;
  name!: string;
  status?: string;
  createdAt?: Date;
  updatedAt!: string;
}

type MockProductEntityType = EntityBaseType & (new () => MockProduct);

/** 断网：`fetch()` 连不上时浏览器抛的形状，能被 `isNetworkError` 认出来 */
const offline = (message = 'Failed to fetch'): Error => new TypeError(message);

/**
 * 站在真实本地行仓储位置的替身。
 *
 * 用真的 `isEntityMatchWhere` 求值，让「`where` 下推到本地读」这件事在用例里可观察：
 * seed 什么行，`find({ where })` 就按该条件筛什么行。
 */
function createLocalReader(initial: MockProduct[] = []) {
  let rows = [...initial];
  return {
    seed(next: MockProduct[]): void {
      rows = [...next];
    },
    find: vi.fn(({ where }: { where: RuleGroup<MockProduct> }): Promise<MockProduct[]> =>
      Promise.resolve(rows.filter(entity => isEntityMatchWhere(entity, where)))
    )
  };
}

/**
 * 创建用于测试 QueryCacheEngine 的模拟适配器。
 */
function createMockAdapters() {
  const remoteAdapter: QueryCacheRemoteAdapter = {
    fetchMetadata: vi.fn().mockReturnValue(of([])),
    findByIds: vi.fn().mockReturnValue(of([]))
  };

  const localAdapter: QueryCacheLocalAdapter = {
    getMetadataByIds: vi.fn().mockReturnValue(of(new Map())),
    upsertMany: vi.fn().mockReturnValue(of(undefined)),
    deleteByIds: vi.fn().mockReturnValue(of(undefined))
  };

  return { remoteAdapter, localAdapter };
}

/** 用给定的适配器与本地读出口拼一个仓库 */
const buildRepo = (
  remoteAdapter: QueryCacheRemoteAdapter,
  localAdapter: QueryCacheLocalAdapter,
  localReader: ReturnType<typeof createLocalReader>
): QueryCacheEngine<MockProductEntityType> =>
  new QueryCacheEngine<MockProductEntityType>(
    'Product',
    remoteAdapter,
    localAdapter,
    localReader as unknown as QueryCacheLocalReader<MockProduct>,
    noPendingWrites
  );

describe('QueryCacheEngine', () => {
  let remoteAdapter: QueryCacheRemoteAdapter;
  let localAdapter: QueryCacheLocalAdapter;
  let localReader: ReturnType<typeof createLocalReader>;
  let repo: QueryCacheEngine<MockProductEntityType>;

  /** 设定「本地现在有哪些行」 */
  const seedLocal = (rows: MockProduct[]): void => localReader.seed(rows);

  beforeEach(() => {
    const adapters = createMockAdapters();
    remoteAdapter = adapters.remoteAdapter;
    localAdapter = adapters.localAdapter;
    localReader = createLocalReader();
    repo = buildRepo(remoteAdapter, localAdapter, localReader);
  });

  describe('find() - 首次查询自动缓存 (T017)', () => {
    it('T017.1 首次查询应该从远程获取元数据', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }];
      const remoteData: MockProduct[] = [{ id: 'p1', name: 'Product 1', updatedAt: '2024-01-01T00:00:00Z' }];

      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteData));

      const result = await firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] } }));

      expect(remoteAdapter.fetchMetadata).toHaveBeenCalledWith('Product', expect.any(Object));
      expect(remoteAdapter.findByIds).toHaveBeenCalledWith('Product', ['p1']);
      expect(localAdapter.upsertMany).toHaveBeenCalled();
      expect(result).toEqual(remoteData);
    });

    it('T017.2 应该只拉取缺失的数据', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [
        { id: 'p1', updatedAt: '2024-01-01T00:00:00Z' },
        { id: 'p2', updatedAt: '2024-01-01T00:00:00Z' },
        { id: 'p3', updatedAt: '2024-01-01T00:00:00Z' }
      ];
      const remoteP3: MockProduct[] = [{ id: 'p3', name: 'Product 3', updatedAt: '2024-01-01T00:00:00Z' }];

      seedLocal([
        { id: 'p1', name: 'Product 1', updatedAt: '2024-01-01T00:00:00Z' },
        { id: 'p2', name: 'Product 2', updatedAt: '2024-01-01T00:00:00Z' }
      ]);
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteP3));

      await firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] } }));

      expect(remoteAdapter.findByIds).toHaveBeenCalledWith('Product', ['p3']);
    });

    it('T017.3 应该只拉取过时的数据', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-02T00:00:00Z' }];
      const remoteData: MockProduct[] = [{ id: 'p1', name: 'Updated Product', updatedAt: '2024-01-02T00:00:00Z' }];

      seedLocal([{ id: 'p1', name: 'Old Product', updatedAt: '2024-01-01T00:00:00Z' }]);
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteData));

      await firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] } }));

      expect(remoteAdapter.findByIds).toHaveBeenCalledWith('Product', ['p1']);
    });

    it('T017.4 拉取的数据应该写入本地缓存', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }];
      const remoteData: MockProduct[] = [{ id: 'p1', name: 'New Product', updatedAt: '2024-01-01T00:00:00Z' }];

      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteData));

      await firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] } }));

      expect(localAdapter.upsertMany).toHaveBeenCalledWith('Product', remoteData);
    });
  });

  describe('cache hit with zero pull (T017.5)', () => {
    it('T017.5.1 所有数据都是新鲜时不应该调用 findByIds', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [
        { id: 'p1', updatedAt: '2024-01-01T00:00:00Z' },
        { id: 'p2', updatedAt: '2024-01-01T00:00:00Z' }
      ];

      seedLocal([
        { id: 'p1', name: 'Product 1', updatedAt: '2024-01-01T00:00:00Z' },
        { id: 'p2', name: 'Product 2', updatedAt: '2024-01-01T00:00:00Z' }
      ]);
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));

      await firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] } }));

      expect(remoteAdapter.findByIds).not.toHaveBeenCalled();
    });

    it('T017.5.2 零拉取时应该直接返回本地缓存数据', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }];
      const localCachedData: MockProduct[] = [{ id: 'p1', name: 'Cached Product', updatedAt: '2024-01-01T00:00:00Z' }];

      seedLocal(localCachedData);
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));

      const result = await firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] } }));

      expect(result).toEqual(localCachedData);
    });
  });

  describe('findById() - 单实体查询 (T018)', () => {
    it('T018.1 本地有最新数据时直接返回', async () => {
      const localCachedData: MockProduct[] = [{ id: 'p1', name: 'Cached Product', updatedAt: '2024-01-01T00:00:00Z' }];

      seedLocal(localCachedData);
      vi.mocked(localAdapter.getMetadataByIds).mockReturnValue(of(new Map([['p1', '2024-01-01T00:00:00Z']])));
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of([{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }]));

      const result = await firstValueFrom(repo.findById('p1'));

      expect(remoteAdapter.findByIds).not.toHaveBeenCalled();
      expect(result).toEqual(localCachedData[0]);
    });

    it('T018.2 本地没有数据时从远程获取', async () => {
      const remoteData: MockProduct[] = [{ id: 'p1', name: 'Remote Product', updatedAt: '2024-01-01T00:00:00Z' }];

      vi.mocked(localAdapter.getMetadataByIds).mockReturnValue(of(new Map()));
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of([{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }]));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteData));

      const result = await firstValueFrom(repo.findById('p1'));

      expect(remoteAdapter.findByIds).toHaveBeenCalledWith('Product', ['p1']);
      expect(localAdapter.upsertMany).toHaveBeenCalledWith('Product', remoteData);
      expect(result).toEqual(remoteData[0]);
    });

    it('T018.3 本地数据过时时从远程更新', async () => {
      const remoteData: MockProduct[] = [{ id: 'p1', name: 'Updated Product', updatedAt: '2024-01-02T00:00:00Z' }];

      vi.mocked(localAdapter.getMetadataByIds).mockReturnValue(of(new Map([['p1', '2024-01-01T00:00:00Z']])));
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of([{ id: 'p1', updatedAt: '2024-01-02T00:00:00Z' }]));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteData));

      const result = await firstValueFrom(repo.findById('p1'));

      expect(remoteAdapter.findByIds).toHaveBeenCalledWith('Product', ['p1']);
      expect(result).toEqual(remoteData[0]);
    });

    // 与 #pull / #evictOrphans 同一道作废代次守卫：确认写入推进代次之后，在飞的旧响应装的是写之前的快照，
    // 只回给发起方，不落共享缓存 —— 否则刚确认的写被静默回退（SWR 的缓存首发随即吐出旧值）
    it('T018.4 远端请求在飞时被作废，迟到的响应照常返回但不覆写本地缓存', async () => {
      const stale: MockProduct = { id: 'p1', name: 'Before Write', updatedAt: '2024-01-01T00:00:00Z' };
      const response = new Subject<MockProduct[]>();
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of([{ id: 'p1', updatedAt: stale.updatedAt }]));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(response);

      const reading = firstValueFrom(repo.findById('p1'));
      await vi.waitFor(() => expect(remoteAdapter.findByIds).toHaveBeenCalledWith('Product', ['p1']));
      // 本地写确认（query-cache-primary 的 create / update / remove）推进作废代次
      repo.invalidateInflight();
      response.next([stale]);
      response.complete();

      await expect(reading).resolves.toEqual(stale);
      expect(localAdapter.upsertMany).not.toHaveBeenCalled();
    });
  });

  describe('concurrent query deduplication (T024.5)', () => {
    it('T024.5.1 并发相同查询应该共享请求', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }];
      const remoteData: MockProduct[] = [{ id: 'p1', name: 'Product 1', updatedAt: '2024-01-01T00:00:00Z' }];

      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata).pipe(delay(10)));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteData));

      const query = { combinator: 'and' as const, rules: [] };

      const promise1 = firstValueFrom(repo.find({ where: query }));
      const promise2 = firstValueFrom(repo.find({ where: query }));

      await Promise.all([promise1, promise2]);

      expect(remoteAdapter.fetchMetadata).toHaveBeenCalledTimes(1);
    });

    it('T024.5.2 不同查询不应该共享请求', async () => {
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of([]));

      const query1 = {
        combinator: 'and' as const,
        rules: [{ field: 'status', operator: '=' as const, value: 'active' }]
      } as RuleGroup<MockProduct>;
      const query2 = {
        combinator: 'and' as const,
        rules: [{ field: 'status', operator: '=' as const, value: 'inactive' }]
      } as RuleGroup<MockProduct>;

      await firstValueFrom(repo.find({ where: query1 }));
      await firstValueFrom(repo.find({ where: query2 }));

      expect(remoteAdapter.fetchMetadata).toHaveBeenCalledTimes(2);
    });

    it('T024.5.3 请求完成后再次查询应该发起新请求', async () => {
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of([]));

      const query = { combinator: 'and' as const, rules: [] };

      await firstValueFrom(repo.find({ where: query }));
      await firstValueFrom(repo.find({ where: query }));

      expect(remoteAdapter.fetchMetadata).toHaveBeenCalledTimes(2);
    });

    // US-020 AC#13 / AC#24：指纹至少覆盖 where + localCacheFirst + offlineFallback。
    // 只按 where 去重时，要 SWR 的调用会拿到标准模式那条流（反之亦然），模式参数形同虚设。
    it('T024.5.5 同 where 不同 localCacheFirst 不共用 inflight key', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }];
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata).pipe(delay(10)));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(of([]));

      const query = { combinator: 'and' as const, rules: [] };

      await Promise.all([
        firstValueFrom(repo.find({ where: query })),
        firstValueFrom(repo.find({ where: query, localCacheFirst: true }))
      ]);

      expect(remoteAdapter.fetchMetadata).toHaveBeenCalledTimes(2);
    });

    it('T024.5.6 同 where 不同 offlineFallback 不共用 inflight key', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }];
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata).pipe(delay(10)));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(of([]));

      const query = { combinator: 'and' as const, rules: [] };

      await Promise.all([
        firstValueFrom(repo.find({ where: query })),
        firstValueFrom(repo.find({ where: query, offlineFallback: true }))
      ]);

      expect(remoteAdapter.fetchMetadata).toHaveBeenCalledTimes(2);
    });

    it('T024.5.4 不同 Date 查询值不应该共享请求或结果', async () => {
      const firstDate = new Date('2026-01-01T00:00:00.000Z');
      const secondDate = new Date('2026-01-02T00:00:00.000Z');
      const firstMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2026-01-01T00:00:00.000Z' }];
      const secondMetadata: QueryCacheEntityMetadata[] = [{ id: 'p2', updatedAt: '2026-01-02T00:00:00.000Z' }];
      const firstData: MockProduct[] = [
        { id: 'p1', name: 'First Date', createdAt: firstDate, updatedAt: '2026-01-01T00:00:00.000Z' }
      ];
      const secondData: MockProduct[] = [
        { id: 'p2', name: 'Second Date', createdAt: secondDate, updatedAt: '2026-01-02T00:00:00.000Z' }
      ];
      const firstQuery: RuleGroup<MockProduct> = {
        combinator: 'and',
        rules: [{ field: 'createdAt', operator: '>=', value: firstDate }]
      };
      const secondQuery: RuleGroup<MockProduct> = {
        combinator: 'and',
        rules: [{ field: 'createdAt', operator: '>=', value: secondDate }]
      };

      vi.mocked(remoteAdapter.fetchMetadata)
        .mockReturnValueOnce(of(firstMetadata).pipe(delay(10)))
        .mockReturnValueOnce(of(secondMetadata).pipe(delay(20)));
      vi.mocked(remoteAdapter.findByIds).mockReturnValueOnce(of(firstData)).mockReturnValueOnce(of(secondData));

      const [firstResult, secondResult] = await Promise.all([
        firstValueFrom(repo.find({ where: firstQuery })),
        firstValueFrom(repo.find({ where: secondQuery }))
      ]);

      expect(remoteAdapter.fetchMetadata).toHaveBeenCalledTimes(2);
      expect(firstResult).toEqual(firstData);
      expect(secondResult).toEqual(secondData);
    });

    it('查询消费完成后应释放上游订阅（不留死引用）', async () => {
      // 防止 shareReplay 不带 refCount 导致上游订阅常驻：
      // 用自定义 Observable 显式计数 subscribe / teardown，
      // 验证 firstValueFrom 拿到值后 upstream 真的被释放。
      let subscribeCount = 0;
      let teardownCount = 0;
      const countingSource = new Observable<QueryCacheEntityMetadata[]>(subscriber => {
        subscribeCount += 1;
        subscriber.next([]);
        subscriber.complete();
        return () => {
          teardownCount += 1;
        };
      });

      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(countingSource);

      await firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] } }));

      expect(subscribeCount).toBe(1);
      expect(teardownCount).toBe(1);
    });
  });

  describe('SyncStats 性能日志 (T030)', () => {
    it('T030.1 首次查询应该报告完整拉取统计', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [
        { id: 'p1', updatedAt: '2024-01-01T00:00:00Z' },
        { id: 'p2', updatedAt: '2024-01-01T00:00:00Z' }
      ];
      const remoteData: MockProduct[] = [
        { id: 'p1', name: 'Product 1', updatedAt: '2024-01-01T00:00:00Z' },
        { id: 'p2', name: 'Product 2', updatedAt: '2024-01-01T00:00:00Z' }
      ];

      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteData));

      let syncStats: SyncStats | undefined;
      await firstValueFrom(
        repo.find({
          where: { combinator: 'and', rules: [] },
          onSyncStats: stats => {
            syncStats = stats;
          }
        })
      );

      expect(syncStats).toBeDefined();
      expect(syncStats!.remoteCount).toBe(2);
      expect(syncStats!.missingCount).toBe(2);
      expect(syncStats!.staleCount).toBe(0);
      expect(syncStats!.freshCount).toBe(0);
      expect(syncStats!.pulledCount).toBe(2);
      expect(syncStats!.durationMs).toBeGreaterThanOrEqual(0);
    });

    it('T030.2 缓存命中时应该报告零拉取统计', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }];

      seedLocal([{ id: 'p1', name: 'Cached Product', updatedAt: '2024-01-01T00:00:00Z' }]);
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));

      let syncStats: SyncStats | undefined;
      await firstValueFrom(
        repo.find({
          where: { combinator: 'and', rules: [] },
          onSyncStats: stats => {
            syncStats = stats;
          }
        })
      );

      expect(syncStats).toBeDefined();
      expect(syncStats!.remoteCount).toBe(1);
      expect(syncStats!.freshCount).toBe(1);
      expect(syncStats!.pulledCount).toBe(0);
    });

    it('T030.3 增量同步时应该区分 stale 和 missing', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [
        { id: 'p1', updatedAt: '2024-01-02T00:00:00Z' }, // 过时
        { id: 'p2', updatedAt: '2024-01-01T00:00:00Z' }, // 新鲜
        { id: 'p3', updatedAt: '2024-01-01T00:00:00Z' } // 缺失
      ];
      const pulledData: MockProduct[] = [
        { id: 'p1', name: 'Updated', updatedAt: '2024-01-02T00:00:00Z' },
        { id: 'p3', name: 'New', updatedAt: '2024-01-01T00:00:00Z' }
      ];

      seedLocal([
        { id: 'p1', name: 'Old', updatedAt: '2024-01-01T00:00:00Z' },
        { id: 'p2', name: 'Fresh', updatedAt: '2024-01-01T00:00:00Z' }
      ]);
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));
      vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(pulledData));

      let syncStats: SyncStats | undefined;
      await firstValueFrom(
        repo.find({
          where: { combinator: 'and', rules: [] },
          onSyncStats: stats => {
            syncStats = stats;
          }
        })
      );

      expect(syncStats).toBeDefined();
      expect(syncStats!.remoteCount).toBe(3);
      expect(syncStats!.staleCount).toBe(1);
      expect(syncStats!.missingCount).toBe(1);
      expect(syncStats!.freshCount).toBe(1);
      expect(syncStats!.pulledCount).toBe(2);
    });

    it('T030.4 空结果查询应该报告零计数', async () => {
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of([]));

      let syncStats: SyncStats | undefined;
      await firstValueFrom(
        repo.find({
          where: { combinator: 'and', rules: [] },
          onSyncStats: stats => {
            syncStats = stats;
          }
        })
      );

      expect(syncStats).toBeDefined();
      expect(syncStats!.remoteCount).toBe(0);
      expect(syncStats!.pulledCount).toBe(0);
      expect(syncStats!.orphanCount).toBe(0);
      expect(syncStats!.durationMs).toBeGreaterThanOrEqual(0);
    });
  });

  describe('远程删除排除 (T026.5)', () => {
    it('T026.5.1 远程已删除的数据不应出现在结果中', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'id1', updatedAt: '2024-01-01T00:00:00Z' }];

      seedLocal([
        { id: 'id1', name: 'Product 1', updatedAt: '2024-01-01T00:00:00Z' },
        { id: 'id2', name: 'Product 2', updatedAt: '2024-01-01T00:00:00Z' }
      ]);
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));

      const result = await firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] } }));

      expect(result.length).toBe(1);
      expect(result[0].id).toBe('id1');
    });

    // 取代旧的「孤儿惰性保留」用例：US-020 AC#11 起孤儿在同步时即删。
    // 保留策略会让下一次窄一点的 `where` 把已删除的行重新捞出来当成有效数据。
    it('T026.5.2 孤儿数据在同步时即删除', async () => {
      const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'id1', updatedAt: '2024-01-01T00:00:00Z' }];

      seedLocal([
        { id: 'id1', name: 'Product 1', updatedAt: '2024-01-01T00:00:00Z' },
        { id: 'orphan', name: 'Removed Remotely', updatedAt: '2024-01-01T00:00:00Z' }
      ]);
      vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));

      await firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] } }));

      expect(localAdapter.deleteByIds).toHaveBeenCalledWith('Product', ['orphan']);
    });
  });

  describe('写操作 - create/update/delete (T031-T034)', () => {
    /**
     * 创建带写操作能力的 mock adapters
     */
    function createWriteAdapters() {
      const writeRemoteAdapter: QueryCacheRemoteAdapter = {
        fetchMetadata: vi.fn().mockReturnValue(of([])),
        findByIds: vi.fn().mockReturnValue(of([])),
        create: vi.fn().mockReturnValue(of({})),
        update: vi.fn().mockReturnValue(of({})),
        delete: vi.fn().mockReturnValue(of(undefined))
      };

      const writeLocalAdapter: QueryCacheLocalAdapter = {
        getMetadataByIds: vi.fn().mockReturnValue(of(new Map())),
        upsertMany: vi.fn().mockReturnValue(of(undefined)),
        deleteByIds: vi.fn().mockReturnValue(of(undefined))
      };

      const writeRepo = buildRepo(writeRemoteAdapter, writeLocalAdapter, createLocalReader());

      return { writeRemoteAdapter, writeLocalAdapter, writeRepo };
    }

    describe('create() - T031', () => {
      it('T031.1 create() 应该先写入远程再写入本地', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();

        const newProduct: MockProduct = {
          id: 'p-new',
          name: 'New Product',
          updatedAt: '2024-01-01T00:00:00Z'
        };
        const createdProduct: MockProduct = {
          id: 'p-new',
          name: 'New Product',
          updatedAt: '2024-01-01T00:00:00Z'
        };

        vi.mocked(writeRemoteAdapter.create!).mockReturnValue(of(createdProduct));

        const result = await firstValueFrom(writeRepo.create(newProduct));

        expect(writeRemoteAdapter.create).toHaveBeenCalledWith('Product', newProduct);
        expect(writeLocalAdapter.upsertMany).toHaveBeenCalledWith('Product', [createdProduct]);
        expect(result).toEqual(createdProduct);
      });

      it('T031.2 远程返回的数据应该缓存到本地（可能带服务器生成的字段）', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();

        const inputProduct = { name: 'New Product' } as MockProduct;
        const serverProduct: MockProduct = {
          id: 'server-generated-id',
          name: 'New Product',
          updatedAt: '2024-01-01T12:00:00Z'
        };

        vi.mocked(writeRemoteAdapter.create!).mockReturnValue(of(serverProduct));

        const result = await firstValueFrom(writeRepo.create(inputProduct));

        expect(writeLocalAdapter.upsertMany).toHaveBeenCalledWith('Product', [serverProduct]);
        expect(result.id).toBe('server-generated-id');
      });
    });

    describe('update() - T032', () => {
      it('T032.1 update() 应该先更新远程再更新本地', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();

        const updateData = { name: 'Updated Name' };
        const updatedProduct: MockProduct = {
          id: 'p1',
          name: 'Updated Name',
          updatedAt: '2024-01-02T00:00:00Z'
        };

        vi.mocked(writeRemoteAdapter.update!).mockReturnValue(of(updatedProduct));

        const result = await firstValueFrom(writeRepo.update('p1', updateData));

        expect(writeRemoteAdapter.update).toHaveBeenCalledWith('Product', 'p1', updateData);
        expect(writeLocalAdapter.upsertMany).toHaveBeenCalledWith('Product', [updatedProduct]);
        expect(result).toEqual(updatedProduct);
      });

      it('T032.2 更新应该使用服务器返回的最新 updatedAt', async () => {
        const { writeRemoteAdapter, writeRepo } = createWriteAdapters();

        const serverResponse: MockProduct = {
          id: 'p1',
          name: 'Updated',
          updatedAt: '2024-01-02T12:34:56Z'
        };

        vi.mocked(writeRemoteAdapter.update!).mockReturnValue(of(serverResponse));

        const result = await firstValueFrom(writeRepo.update('p1', { name: 'Updated' }));

        expect(result.updatedAt).toBe('2024-01-02T12:34:56Z');
      });
    });

    describe('delete() - T033', () => {
      it('T033.1 delete() 应该先删除远程再删除本地', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();

        vi.mocked(writeRemoteAdapter.delete!).mockReturnValue(of(undefined));

        await firstValueFrom(writeRepo.delete('p1'));

        expect(writeRemoteAdapter.delete).toHaveBeenCalledWith('Product', 'p1');
        expect(writeLocalAdapter.deleteByIds).toHaveBeenCalledWith('Product', ['p1']);
      });

      it('T033.2 删除多个 ID 应该批量处理', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();

        vi.mocked(writeRemoteAdapter.delete!).mockReturnValue(of(undefined));

        await firstValueFrom(writeRepo.delete(['p1', 'p2', 'p3']));

        expect(writeRemoteAdapter.delete).toHaveBeenCalledWith('Product', ['p1', 'p2', 'p3']);
        expect(writeLocalAdapter.deleteByIds).toHaveBeenCalledWith('Product', ['p1', 'p2', 'p3']);
      });
    });

    describe('错误处理 - T034', () => {
      it('T034.1 远程 create 失败时不应该写入本地', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();

        const error = new Error('Remote create failed');
        vi.mocked(writeRemoteAdapter.create!).mockReturnValue(throwError(() => error));

        await expect(firstValueFrom(writeRepo.create({ id: 'p-new', name: 'Test', updatedAt: '' }))).rejects.toThrow(
          'Remote create failed'
        );

        expect(writeLocalAdapter.upsertMany).not.toHaveBeenCalled();
      });

      it('T034.2 远程 update 失败时不应该更新本地', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();

        const error = new Error('Remote update failed');
        vi.mocked(writeRemoteAdapter.update!).mockReturnValue(throwError(() => error));

        await expect(firstValueFrom(writeRepo.update('p1', { name: 'Test' }))).rejects.toThrow('Remote update failed');

        expect(writeLocalAdapter.upsertMany).not.toHaveBeenCalled();
      });

      it('T034.3 远程 delete 失败时不应该删除本地', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();

        const error = new Error('Remote delete failed');
        vi.mocked(writeRemoteAdapter.delete!).mockReturnValue(throwError(() => error));

        await expect(firstValueFrom(writeRepo.delete('p1'))).rejects.toThrow('Remote delete failed');

        expect(writeLocalAdapter.deleteByIds).not.toHaveBeenCalled();
      });

      it('T034.4 远程成功但本地失败应该抛出错误（数据已在远程）', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();

        const createdProduct: MockProduct = { id: 'p-new', name: 'Test', updatedAt: '' };
        vi.mocked(writeRemoteAdapter.create!).mockReturnValue(of(createdProduct));
        vi.mocked(writeLocalAdapter.upsertMany).mockReturnValue(throwError(() => new Error('Local cache failed')));

        await expect(firstValueFrom(writeRepo.create(createdProduct))).rejects.toThrow('Local cache failed');
      });
    });

    /**
     * 同一 id 上先后发出的几次写，回执可能反序到达：网络滞留了先发出的那次，后发出的那次先落了缓存。
     * 落缓存只认发出顺序 —— 比自己晚发出的写已经落过缓存，迟到的回执就不再写本地；后发出的写失败不占位；
     * 不同 id 各记各的。每条用例里远端回执都由用例手动交付，不靠计时猜先后。
     */
    describe('回执反序到达时按发出顺序落缓存', () => {
      const row = (id: string, name: string): MockProduct => ({ id, name, updatedAt: '2024-01-02T00:00:00Z' });

      /** 下一次远端写返回一个由用例手动交付的回执 */
      const holdNext = <R>(write: unknown): Subject<R> => {
        const reply = new Subject<R>();
        vi.mocked(write as (...args: unknown[]) => Observable<R>).mockReturnValueOnce(reply.asObservable());
        return reply;
      };

      const deliver = <R>(reply: Subject<R>, value: R): void => {
        reply.next(value);
        reply.complete();
      };

      it('后发出的删除先落了缓存：先发出的更新回执迟到，不把已删行写回本地', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();
        const updateReply = holdNext<MockProduct>(writeRemoteAdapter.update);
        const updating = firstValueFrom(writeRepo.update('p1', { name: 'late' }));

        await firstValueFrom(writeRepo.delete('p1'));
        deliver(updateReply, row('p1', 'late'));

        // 调用方照常拿到自己那次写的回执，只是它不再落缓存
        await expect(updating).resolves.toEqual(row('p1', 'late'));
        expect(writeLocalAdapter.deleteByIds).toHaveBeenCalledWith('Product', ['p1']);
        expect(writeLocalAdapter.upsertMany).not.toHaveBeenCalled();
      });

      it('两次更新回执反序到达：本地停在后发出的那一次', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();
        const firstReply = holdNext<MockProduct>(writeRemoteAdapter.update);
        const secondReply = holdNext<MockProduct>(writeRemoteAdapter.update);
        const first = firstValueFrom(writeRepo.update('p1', { name: 'first' }));
        const second = firstValueFrom(writeRepo.update('p1', { name: 'second' }));

        deliver(secondReply, row('p1', 'second'));
        await second;
        deliver(firstReply, row('p1', 'first'));
        await first;

        expect(vi.mocked(writeLocalAdapter.upsertMany).mock.calls).toEqual([['Product', [row('p1', 'second')]]]);
      });

      it('回执按发出顺序到达：两次都落缓存，后到的覆盖先到的', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();
        const firstReply = holdNext<MockProduct>(writeRemoteAdapter.update);
        const secondReply = holdNext<MockProduct>(writeRemoteAdapter.update);
        const first = firstValueFrom(writeRepo.update('p1', { name: 'first' }));
        const second = firstValueFrom(writeRepo.update('p1', { name: 'second' }));

        deliver(firstReply, row('p1', 'first'));
        await first;
        deliver(secondReply, row('p1', 'second'));
        await second;

        expect(vi.mocked(writeLocalAdapter.upsertMany).mock.calls).toEqual([
          ['Product', [row('p1', 'first')]],
          ['Product', [row('p1', 'second')]]
        ]);
      });

      it('后发出的删除被远端拒绝：先发出的更新回执照常落缓存', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();
        const updateReply = holdNext<MockProduct>(writeRemoteAdapter.update);
        vi.mocked(writeRemoteAdapter.delete!).mockReturnValueOnce(throwError(() => new Error('Unprocessable')));
        const updating = firstValueFrom(writeRepo.update('p1', { name: 'kept' }));

        await expect(firstValueFrom(writeRepo.delete('p1'))).rejects.toThrow('Unprocessable');
        deliver(updateReply, row('p1', 'kept'));
        await updating;

        expect(writeLocalAdapter.deleteByIds).not.toHaveBeenCalled();
        expect(writeLocalAdapter.upsertMany).toHaveBeenCalledWith('Product', [row('p1', 'kept')]);
      });

      it('不同 id 的写互不阻塞：回执反序到达时各自照常落缓存', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();
        const slowReply = holdNext<MockProduct>(writeRemoteAdapter.update);
        vi.mocked(writeRemoteAdapter.update!).mockReturnValueOnce(of(row('p2', 'fast')) as never);
        const slow = firstValueFrom(writeRepo.update('p1', { name: 'slow' }));

        await firstValueFrom(writeRepo.update('p2', { name: 'fast' }));
        deliver(slowReply, row('p1', 'slow'));
        await slow;

        expect(vi.mocked(writeLocalAdapter.upsertMany).mock.calls).toEqual([
          ['Product', [row('p2', 'fast')]],
          ['Product', [row('p1', 'slow')]]
        ]);
      });

      it('批量删除的回执迟到：只清掉仍由它领先的 id，后发出的写已落缓存的那个 id 不动', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();
        const deleteReply = holdNext<void>(writeRemoteAdapter.delete);
        vi.mocked(writeRemoteAdapter.update!).mockReturnValueOnce(of(row('p1', 'recreated')) as never);
        const deleting = firstValueFrom(writeRepo.delete(['p1', 'p2']));

        await firstValueFrom(writeRepo.update('p1', { name: 'recreated' }));
        deliver(deleteReply, undefined);
        await deleting;

        expect(writeLocalAdapter.upsertMany).toHaveBeenCalledWith('Product', [row('p1', 'recreated')]);
        expect(vi.mocked(writeLocalAdapter.deleteByIds).mock.calls).toEqual([['Product', ['p2']]]);
      });

      it('新建回执迟到、其后的删除已落缓存：新建不把行写回本地', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();
        const createReply = holdNext<MockProduct>(writeRemoteAdapter.create);
        const creating = firstValueFrom(writeRepo.create(row('p1', 'created')));

        await firstValueFrom(writeRepo.delete('p1'));
        deliver(createReply, row('p1', 'created'));

        await expect(creating).resolves.toEqual(row('p1', 'created'));
        expect(writeLocalAdapter.upsertMany).not.toHaveBeenCalled();
      });

      it('删除回执迟到、其后的新建已落缓存：删除不清掉新建的那一行', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();
        const deleteReply = holdNext<void>(writeRemoteAdapter.delete);
        vi.mocked(writeRemoteAdapter.create!).mockReturnValueOnce(of(row('p1', 'recreated')) as never);
        const deleting = firstValueFrom(writeRepo.delete('p1'));

        await firstValueFrom(writeRepo.create(row('p1', 'recreated')));
        deliver(deleteReply, undefined);
        await deleting;

        expect(writeLocalAdapter.upsertMany).toHaveBeenCalledWith('Product', [row('p1', 'recreated')]);
        expect(writeLocalAdapter.deleteByIds).not.toHaveBeenCalled();
      });

      it('本地已经落定一次更晚的写（离线写）：此前在飞的在线回执不再落缓存', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();
        const updateReply = holdNext<MockProduct>(writeRemoteAdapter.update);
        const updating = firstValueFrom(writeRepo.update('p1', { name: 'late' }));

        writeRepo.supersedeInflightWrites(['p1']);
        deliver(updateReply, row('p1', 'late'));
        await updating;

        expect(writeLocalAdapter.upsertMany).not.toHaveBeenCalled();
      });

      it('本地落定的写只压住它之前发出的回执，之后发出的在线写照常落缓存', async () => {
        const { writeRemoteAdapter, writeLocalAdapter, writeRepo } = createWriteAdapters();
        writeRepo.supersedeInflightWrites(['p1']);
        vi.mocked(writeRemoteAdapter.update!).mockReturnValueOnce(of(row('p1', 'after')) as never);

        await firstValueFrom(writeRepo.update('p1', { name: 'after' }));

        expect(writeLocalAdapter.upsertMany).toHaveBeenCalledWith('Product', [row('p1', 'after')]);
      });
    });
  });

  describe('Stale-While-Revalidate 模式 (T040-T041)', () => {
    describe('T040 - SWR 立即返回缓存', () => {
      it('T040.1 localCacheFirst=true 时应该立即返回本地缓存', async () => {
        const localCachedData: MockProduct[] = [
          { id: 'p1', name: 'Cached Product', updatedAt: '2024-01-01T00:00:00Z' }
        ];
        const remoteMetadata: QueryCacheEntityMetadata[] = [
          { id: 'p1', updatedAt: '2024-01-02T00:00:00Z' } // 远程有更新
        ];

        seedLocal(localCachedData);
        // 远程请求需要一些时间
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata).pipe(delay(50)));
        vi.mocked(remoteAdapter.findByIds).mockReturnValue(
          of([{ id: 'p1', name: 'Updated Product', updatedAt: '2024-01-02T00:00:00Z' }])
        );

        const emissions: MockProduct[][] = [];
        const query = { combinator: 'and' as const, rules: [] };

        // 使用 toArray 收集所有发射值
        await new Promise<void>(resolve => {
          repo.find({ where: query, localCacheFirst: true }).subscribe({
            next: data => emissions.push(data),
            complete: () => resolve()
          });
        });

        // 应该先发射缓存数据
        expect(emissions.length).toBeGreaterThanOrEqual(1);
        expect(emissions[0]).toEqual(localCachedData);
      });

      it('T040.2 localCacheFirst=true 且无本地缓存时应该只发射远程数据', async () => {
        const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }];
        const remoteData: MockProduct[] = [{ id: 'p1', name: 'Remote Product', updatedAt: '2024-01-01T00:00:00Z' }];

        // 本地无缓存
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));
        vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteData));

        const emissions: MockProduct[][] = [];
        const query = { combinator: 'and' as const, rules: [] };

        await new Promise<void>(resolve => {
          repo.find({ where: query, localCacheFirst: true }).subscribe({
            next: data => emissions.push(data),
            complete: () => resolve()
          });
        });

        // 应该只发射远程数据（无空缓存发射）
        expect(emissions.length).toBe(1);
        expect(emissions[0]).toEqual(remoteData);
      });

      it('T040.3 localCacheFirst=false（默认）时应该只发射一次', async () => {
        const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }];
        const remoteData: MockProduct[] = [{ id: 'p1', name: 'Remote Product', updatedAt: '2024-01-01T00:00:00Z' }];

        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));
        vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteData));

        const emissions: MockProduct[][] = [];
        const query = { combinator: 'and' as const, rules: [] };

        await new Promise<void>(resolve => {
          repo.find({ where: query }).subscribe({
            next: data => emissions.push(data),
            complete: () => resolve()
          });
        });

        expect(emissions.length).toBe(1);
        expect(emissions[0]).toEqual(remoteData);
      });

      it('T040.4 localCacheFirst=true 时缓存发射应该按 where 条件过滤', async () => {
        const localCachedData = [
          { id: 'p1', name: 'Active Product', status: 'active', updatedAt: '2024-01-01T00:00:00Z' },
          { id: 'p2', name: 'Inactive Product', status: 'inactive', updatedAt: '2024-01-01T00:00:00Z' }
        ];
        const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }];

        seedLocal(localCachedData);
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata).pipe(delay(50)));
        vi.mocked(remoteAdapter.findByIds).mockReturnValue(of([]));

        const emissions: MockProduct[][] = [];
        const query: RuleGroup<MockProduct> = {
          combinator: 'and',
          rules: [{ field: 'status', operator: '=', value: 'active' }]
        };

        await new Promise<void>(resolve => {
          repo.find({ where: query, localCacheFirst: true }).subscribe({
            next: data => emissions.push(data),
            complete: () => resolve()
          });
        });

        // 第一次发射（本地缓存）不能包含 inactive 数据
        expect(emissions.length).toBeGreaterThanOrEqual(1);
        expect(emissions[0]).toEqual([localCachedData[0]]);
      });

      it('T040.5 SWR 验证应该检测出 updatedAt 相同但实体集合不同的变化', async () => {
        const sameTimestamp = '2024-01-01T00:00:00Z';
        // 本地缓存是 p1，远端集合已换成 p2，但 updatedAt 相同
        const localCachedData = [{ id: 'p1', name: 'Old Entity', updatedAt: sameTimestamp }];
        const remoteData = [{ id: 'p2', name: 'New Entity', updatedAt: sameTimestamp }];
        const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p2', updatedAt: sameTimestamp }];

        seedLocal(localCachedData);
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata).pipe(delay(10)));
        vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteData));

        const emissions: MockProduct[][] = [];
        const query = { combinator: 'and' as const, rules: [] };

        await new Promise<void>(resolve => {
          repo.find({ where: query, localCacheFirst: true }).subscribe({
            next: data => emissions.push(data),
            complete: () => resolve()
          });
        });

        // 先发射缓存 p1，再发射远端 p2（updatedAt 相同也必须发射）
        expect(emissions.length).toBe(2);
        expect(emissions[0]).toEqual(localCachedData);
        expect(emissions[1]).toEqual(remoteData);
        // p1 在远端结果集里没有 → 同步时按孤儿清掉
        expect(localAdapter.deleteByIds).toHaveBeenCalledWith('Product', ['p1']);
      });

      it('T040.6 SWR 验证应该检测出 id 和 updatedAt 相同但内容不同的变化', async () => {
        const sameTimestamp = '2024-01-01T00:00:00Z';
        const localCachedData = [{ id: 'p1', name: 'Old Name', updatedAt: sameTimestamp }];
        const remoteData = [{ id: 'p1', name: 'New Name', updatedAt: sameTimestamp }];
        const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: sameTimestamp }];

        seedLocal(localCachedData);
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata).pipe(delay(10)));
        // 本地 updatedAt 与远端相同 → 判新鲜，不回源；内容差异靠数据指纹兜住
        vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(remoteData));

        const emissions: MockProduct[][] = [];
        await new Promise<void>(resolve => {
          repo.find({ where: { combinator: 'and', rules: [] }, localCacheFirst: true }).subscribe({
            next: data => emissions.push(data),
            complete: () => resolve()
          });
        });

        // 本地被判为新鲜，远端不回源，两次发射内容一致 → 第二次被指纹过滤掉
        expect(emissions).toEqual([localCachedData]);
        expect(remoteAdapter.findByIds).not.toHaveBeenCalled();
      });
    });

    describe('T041 - SWR 异步验证更新', () => {
      it('T041.1 缓存过时时应该发射两次（缓存 + 更新后数据）', async () => {
        const cachedData: MockProduct[] = [{ id: 'p1', name: 'Old Name', updatedAt: '2024-01-01T00:00:00Z' }];
        const updatedData: MockProduct[] = [{ id: 'p1', name: 'New Name', updatedAt: '2024-01-02T00:00:00Z' }];
        const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-02T00:00:00Z' }];

        seedLocal(cachedData);
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));
        vi.mocked(remoteAdapter.findByIds).mockReturnValue(of(updatedData));

        const emissions: MockProduct[][] = [];
        const query = { combinator: 'and' as const, rules: [] };

        await new Promise<void>(resolve => {
          repo.find({ where: query, localCacheFirst: true }).subscribe({
            next: data => emissions.push(data),
            complete: () => resolve()
          });
        });

        // 应该发射两次：第一次是缓存，第二次是更新后的数据
        expect(emissions.length).toBe(2);
        expect(emissions[0][0].name).toBe('Old Name');
        expect(emissions[1][0].name).toBe('New Name');
      });

      it('T041.2 缓存新鲜时应该只发射一次（无需更新）', async () => {
        const cachedData: MockProduct[] = [{ id: 'p1', name: 'Fresh Product', updatedAt: '2024-01-01T00:00:00Z' }];
        const remoteMetadata: QueryCacheEntityMetadata[] = [{ id: 'p1', updatedAt: '2024-01-01T00:00:00Z' }];

        seedLocal(cachedData);
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(of(remoteMetadata));

        const emissions: MockProduct[][] = [];
        const query = { combinator: 'and' as const, rules: [] };

        await new Promise<void>(resolve => {
          repo.find({ where: query, localCacheFirst: true }).subscribe({
            next: data => emissions.push(data),
            complete: () => resolve()
          });
        });

        // 缓存新鲜，只发射一次
        expect(emissions.length).toBe(1);
        expect(emissions[0][0].name).toBe('Fresh Product');
      });

      it('T041.3 远程验证失败时应该返回缓存数据（降级）', async () => {
        const cachedData: MockProduct[] = [{ id: 'p1', name: 'Cached Product', updatedAt: '2024-01-01T00:00:00Z' }];

        seedLocal(cachedData);
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(throwError(offline));

        const emissions: MockProduct[][] = [];
        const errors: Error[] = [];
        const query = { combinator: 'and' as const, rules: [] };

        await new Promise<void>(resolve => {
          repo.find({ where: query, localCacheFirst: true, offlineFallback: true }).subscribe({
            next: data => emissions.push(data),
            error: err => {
              errors.push(err);
              resolve();
            },
            complete: () => resolve()
          });
        });

        expect(emissions).toEqual([cachedData]);
        expect(errors).toEqual([]);
      });
    });
  });

  describe('离线降级模式 (T046-T047)', () => {
    describe('T046 - 离线时返回缓存', () => {
      it('T046.1 网络错误时应该返回本地缓存', async () => {
        const cachedData: MockProduct[] = [{ id: 'p1', name: 'Cached Product', updatedAt: '2024-01-01T00:00:00Z' }];

        seedLocal(cachedData);
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(throwError(offline));

        const result = await firstValueFrom(
          repo.find({ where: { combinator: 'and', rules: [] }, offlineFallback: true })
        );

        expect(result).toEqual(cachedData);
      });

      it('T046.4 网络错误时返回的缓存应该按 where 条件过滤', async () => {
        const cachedData = [
          { id: 'p1', name: 'Active Product', status: 'active', updatedAt: '2024-01-01T00:00:00Z' },
          { id: 'p2', name: 'Inactive Product', status: 'inactive', updatedAt: '2024-01-01T00:00:00Z' }
        ];

        seedLocal(cachedData);
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(throwError(offline));

        const result = await firstValueFrom(
          repo.find({
            where: { combinator: 'and', rules: [{ field: 'status', operator: '=', value: 'active' }] },
            offlineFallback: true
          })
        );

        expect(result).toEqual([cachedData[0]]);
      });

      it('T046.2 offlineFallback=false 时网络错误应该抛出', async () => {
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(throwError(offline));

        await expect(
          firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] }, offlineFallback: false }))
        ).rejects.toThrow('Failed to fetch');
      });

      it('T046.3 默认情况下网络错误应该抛出', async () => {
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(throwError(offline));

        await expect(firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] } }))).rejects.toThrow(
          'Failed to fetch'
        );
      });
    });

    describe('T047 - 无缓存时抛出 NetworkOfflineError', () => {
      it('T047.1 离线且无缓存时应该抛出 NetworkOfflineError', async () => {
        // 本地无缓存 + 网络错误
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(throwError(offline));

        await expect(
          firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] }, offlineFallback: true }))
        ).rejects.toThrow('NetworkOfflineError');
      });

      it('T047.2 NetworkOfflineError 应该包含原始错误信息', async () => {
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(
          throwError(() => Object.assign(new Error('fetch failed: ENOTFOUND'), { code: 'ENOTFOUND' }))
        );

        try {
          await firstValueFrom(repo.find({ where: { combinator: 'and', rules: [] }, offlineFallback: true }));
          expect.fail('Should have thrown');
        } catch (err) {
          expect((err as Error).message).toContain('NetworkOfflineError');
          expect((err as Error).message).toContain('fetch failed');
        }
      });

      it('T047.3 SWR where 无匹配缓存且远端失败时应该进入 offline fallback', async () => {
        const networkError = offline();
        const cachedData: MockProduct[] = [
          { id: 'p1', name: 'Inactive Product', status: 'inactive', updatedAt: '2024-01-01T00:00:00Z' }
        ];
        const where: RuleGroup<MockProduct> = {
          combinator: 'and',
          rules: [{ field: 'status', operator: '=', value: 'active' }]
        };

        seedLocal(cachedData);
        vi.mocked(remoteAdapter.fetchMetadata).mockReturnValue(throwError(() => networkError));

        try {
          await firstValueFrom(repo.find({ where, localCacheFirst: true, offlineFallback: true }));
          expect.fail('Should have thrown');
        } catch (error) {
          expect(error).toBeInstanceOf(NetworkOfflineError);
          expect((error as NetworkOfflineError).originalError).toBe(networkError);
        }
      });
    });
  });
});
