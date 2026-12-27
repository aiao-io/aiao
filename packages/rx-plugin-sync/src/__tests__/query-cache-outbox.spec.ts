/**
 * @fileoverview QueryCache 出站重放（离线写攒下的改动，联网后按 REST 动词推回远端）
 *
 * @remarks
 * 这条路径存在的前提是 W4：QueryCache 在远端不可达时经**实体仓储**落本地，触发器随之
 * 产出正常的 `rx_change` 行。本文件盯的是那批行怎么回到远端。
 *
 * 三条不变量，坏了任何一条都是静默的数据丢失或数据回滚：
 *
 * 1. **水位线只在整批无失败时推进**。推进过了的行再也查不出来，等于把没送出去的写扔掉。
 * 2. **LWW 判负后的本地修复走 `localAdapter` 裸 SQL**（触发器已被 `withTriggersDisabled`
 *    抑制），不走实体仓储 —— 否则「接受远端」这个动作本身又排出一条出站行，
 *    下一轮再推回去，远端的赢面被本地反复覆盖。
 * 3. **远端不可达时立刻停手**，不把剩下的动作在一条已知断掉的连接上白跑一遍。
 */

import {
  type AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxIdentityMismatchError,
  AiaoRxSync,
  type ConflictResolver,
  createEntitySyncResolver,
  Entity,
  ENTITY_STATIC_TYPES,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  type SyncOptions,
  SyncType,
  WorktreeTableSet
} from '@aiao/rx';
import { PushInFlightRegistry } from '@aiao/rx-plugin-history';
import { defer, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryCacheEntityIdentifier } from '../index.js';
import { countQueryCacheOutbox, flushQueryCacheOutbox, pendingQueryCacheWriteIds } from '../query-cache-outbox.js';
import { detachedReachability } from './fixtures/reachability.js';

@Entity({
  name: 'CachedRecipe',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'servings', type: PropertyType.number, columnName: 'servings_count' },
    { name: 'note', type: PropertyType.json, nullable: true },
    { name: 'done', type: PropertyType.boolean, nullable: true }
  ],
  relations: [
    { name: 'origin', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'CachedRecipe', mappedProperty: '', nullable: true }
  ],
  sync: {
    type: SyncType.QueryCache,
    local: { adapter: 'sqlite' },
    remote: { adapter: 'http' }
  }
})
class CachedRecipe extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: string };
  title!: string;
  servings!: number;
}

/** 同形状的 Full 实体：用来证明入口确实拦住了非 querycache 的仓库 */
@Entity({
  name: 'VersionedRecipe',
  properties: [{ name: 'title', type: PropertyType.string }],
  sync: {
    type: SyncType.Full,
    local: { adapter: 'sqlite' },
    remote: { adapter: 'http' }
  }
})
class VersionedRecipe extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: string };
  title!: string;
}

/**
 * 与 `CachedRecipe` 同名、落在另一个命名空间的 QueryCache 实体。
 *
 * @remarks
 * 在线读写按 `tenant_a:CachedRecipe` 打远端（`createQueryCachePrimary` 的实体标识），离线重放与缓存修复
 * 必须用同一个标识，否则会落到同名的公共实体上。
 */
@Entity({
  name: 'CachedRecipe',
  namespace: 'tenant_a',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'servings', type: PropertyType.number }
  ],
  sync: {
    type: SyncType.QueryCache,
    local: { adapter: 'sqlite' },
    remote: { adapter: 'http' }
  }
})
class TenantRecipe extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: string };
  title!: string;
  servings!: number;
}

const NAMESPACE = getEntityMetadata(CachedRecipe).namespace;
const BRANCH = 'main';

let nextChangeId = 1;

/**
 * 造一条触发器会写出来的 `rx_change` 行。
 *
 * @remarks
 * 用字面量而不是 `new AiaoRxChange()`：装饰器给实体构造函数装了「必须先有 EntityManager」
 * 的门禁（`entity.decorator.ts` 的 `need init rx`），而本文件测的是纯函数，不起库。
 */
const change = (over: Partial<AiaoRxChange> & Pick<AiaoRxChange, 'type' | 'entityId'>): AiaoRxChange =>
  ({
    id: nextChangeId++,
    namespace: NAMESPACE,
    entity: 'CachedRecipe',
    branchId: BRANCH,
    remoteId: null,
    revertChangeId: null,
    patch: null,
    inversePatch: null,
    createdAt: new Date('2026-03-01T10:00:00Z'),
    updatedAt: new Date('2026-03-01T10:00:00Z'),
    ...over
  }) as AiaoRxChange;

interface SetupOptions {
  changes?: AiaoRxChange[];
  /** `entityManager` 那侧 `count()` 的返回，供 {@link countQueryCacheOutbox} 用 */
  changeCount?: number;
  /** 远端 `fetchMetadata` 的返回；不给就是「远端没有这些行」 */
  remoteMetadata?: Array<{ id: string; updatedAt: string }>;
  /** 远端 `findByIds` 的返回，KEEP_REMOTE 修复本地缓存时读它 */
  remoteRows?: Array<Record<string, unknown>>;
  /** 预置的同步水位记录；不给就走懒创建 */
  sync?: Partial<AiaoRxSync>;
  entityType?: typeof CachedRecipe | typeof VersionedRecipe;
  /** 注册进实例的全部实体；缺省只有 `entityType` 一个 */
  entities?: Array<typeof CachedRecipe | typeof VersionedRecipe | typeof TenantRecipe>;
  /** 实例对 `entityType` 的同步覆盖（US-026） */
  syncOverride?: SyncOptions;
  /** 声明了身份、而远端会话换了主人：`assertCallerIdentity` 抛它（US-035）；不给就是没声明身份 */
  identityError?: Error;
}

const setup = (options: SetupOptions = {}) => {
  const changeRows = options.changes ?? [];
  const changeQueries: unknown[] = [];

  const changeRepo = {
    // RV-055：`repairLocalCache` 落盘前会带着本轮的 `maxChangeId` 再查一次「谁比它新」，
    // 与取初始待推行同一个 `find` 出口、同一套水位条件。假件必须照着真实查询一样按
    // `id > value` 过滤，否则这第二次查询会把本轮正在处理的那些行自己算成「比自己新」。
    find: vi.fn(async (query: unknown) => {
      changeQueries.push(query);
      const rules = (query as { where: { rules: Array<{ field: string; operator: string; value: unknown }> } }).where
        .rules;
      const boundOf = (operator: string) =>
        rules.find(rule => rule.field === 'id' && rule.operator === operator)?.value as number | undefined;
      const [after, atMost] = [boundOf('>') ?? -Infinity, boundOf('<=') ?? Infinity];
      const matched = changeRows.filter(row => row.id > after && row.id <= atMost);
      // 查最新变更号那一次按 id 倒序取一条
      const { orderBy, limit } = query as { orderBy?: Array<{ sort: string }>; limit?: number };
      return orderBy?.[0]?.sort === 'desc' ? matched.toReversed().slice(0, limit) : matched;
    }),
    update: vi.fn(async (entity: AiaoRxChange, patch: Partial<AiaoRxChange>) => Object.assign(entity, patch))
  };

  const syncRow =
    options.sync ?
      ({
        id: `${NAMESPACE}:CachedRecipe:${BRANCH}`,
        namespace: NAMESPACE,
        entity: 'CachedRecipe',
        branchId: BRANCH,
        syncType: 'querycache',
        lastPushedChangeId: null,
        enabled: true,
        ...options.sync
      } as AiaoRxSync)
    : undefined;

  const syncRepo = {
    find: vi.fn(async () => (syncRow ? [syncRow] : [])),
    create: vi.fn(async (entity: AiaoRxSync) => entity),
    update: vi.fn(async (entity: AiaoRxSync, patch: Partial<AiaoRxSync>) => Object.assign(entity, patch))
  };

  // 「当前分支」现在由核心的 `getCurrentBranch(rx)` 解析，它走的是本地适配器上的
  // `AiaoRxBranch` 仓储（US-025 C）。假件给一条已激活的 main，热路径一次 find 就返回，
  // 不会掉进开事务的冷路径。
  const branchRepo = {
    find: vi.fn(async () => [{ id: BRANCH, activated: true }]),
    update: vi.fn(async () => undefined)
  };

  const localAdapter = {
    getRepository: vi.fn((EntityType: unknown) => {
      if (EntityType === AiaoRxSync) return syncRepo;
      if (EntityType === AiaoRxBranch) return branchRepo;
      return changeRepo;
    }),
    getMetadataByIds: vi.fn(() => of(new Map<string, string>())),
    upsertMany: vi.fn(() => of(undefined)),
    deleteByIds: vi.fn(() => of(undefined)),
    // 推进水位线在事务里先复查队列，复查与写走的是同一套仓储
    transaction: vi.fn(async (run: (executor: unknown) => Promise<unknown>) =>
      run({ getRepository: (EntityType: unknown) => localAdapter.getRepository(EntityType) })
    )
  };

  const remoteAdapter = {
    fetchMetadata: vi.fn(() => of(options.remoteMetadata ?? [])),
    findByIds: vi.fn(() => of(options.remoteRows ?? [])),
    create: vi.fn((_entity: string, data: unknown) => of(data)),
    update: vi.fn((_entity: string, id: string, patch: Record<string, unknown>) => of({ id, ...patch })),
    delete: vi.fn(() => of(undefined)),
    // QueryCache 的远端契约就是上面这五个 REST 动词。**仓储**是它明确不实现的东西 ——
    // `AiaoRxAdapterHttp.getRepository()` 无条件抛 `HttpUnsupportedOperationError`。
    // 假件照抄这个拒绝，出站重放才不可能偷偷绕回版本管理器那条管道。
    getRepository: vi.fn(() => {
      throw new Error('HTTP adapter does not support "getRepository": v1 supports SyncType.QueryCache only');
    })
  };

  const reachability = detachedReachability();
  const pushInFlight = new PushInFlightRegistry();
  const refreshPushProgress = vi.fn<() => void>();

  // 计数走 `entityManager` 那条入口（与 `updatePushableCount` 同源），不是上面的
  // `localAdapter.getRepository` —— 两条入口的返回类型不同，探针也得分开。
  const countQueries: unknown[] = [];
  const countChanges = vi.fn((query: unknown) => {
    countQueries.push(query);
    return of(options.changeCount ?? 0);
  });

  const entityType = options.entityType ?? CachedRecipe;
  const overrides = new Map(options.syncOverride ? [[getEntityMetadata(entityType), options.syncOverride]] : []);
  const assertCallerIdentity = vi.fn(async () => {
    if (options.identityError) throw options.identityError;
  });
  const rx = {
    config: { entities: options.entities ?? [entityType], sync: undefined },
    entitySync: createEntitySyncResolver(undefined, overrides),
    assertCallerIdentity,
    entityManager: {
      instantiate: () => ({ enabled: true }) as AiaoRxSync,
      getRepository: vi.fn(() => ({ count: countChanges }))
    },
    reachability,
    localAdapter$: of(localAdapter),
    // 没换挂过的实例挂的是主表集，当前分支按它读（US-314 B1.4）
    worktreeTableSet: WorktreeTableSet.MAIN,
    // 取远端适配器的正路：直接给实例，不附带任何仓储。
    remoteAdapter$: of(remoteAdapter),
    versionManager: { syncBridge: { pushInFlight, refreshPushProgress } }
  } as unknown as AiaoRx;

  return {
    rx,
    pushInFlight,
    refreshPushProgress,
    assertCallerIdentity,
    branchRepo,
    changeRepo,
    changeQueries,
    countChanges,
    countQueries,
    syncRepo,
    syncRow,
    localAdapter,
    remoteAdapter,
    reachability
  };
};

const flush = (ctx: ReturnType<typeof setup>, entity = 'CachedRecipe') =>
  flushQueryCacheOutbox(ctx.rx, NAMESPACE, entity);

/** 检出位持有的分支：挂在可写检出位上时，「当前分支」读出来是它 */
const CHECKOUT_BRANCH = 'checkout-branch';

/**
 * 把假件挂到一套影子表上（US-314 B2.1）：分支仓储按查询条件作答，按主表集查得到主分支，
 * 按这套表的持有键查得到检出位的分支。读错了表集，查询里的分支就是检出位的那条。
 */
const mountOnCheckout = (ctx: ReturnType<typeof setup>): void => {
  const tableSet = WorktreeTableSet.of('wt_outbox', [CachedRecipe]);
  Object.assign(ctx.rx, { worktreeTableSet: tableSet });
  ctx.branchRepo.find.mockImplementation(async (query?: unknown) => {
    const onCheckout = rulesOf(query).some(rule => rule.field === 'activeKey' && rule.value === tableSet.holderKey);
    return [onCheckout ? { id: CHECKOUT_BRANCH, activated: false } : { id: BRANCH, activated: true }];
  });
};

/** 从 change repo 拿到的那次查询里，把 and 规则摊平出来 */
const rulesOf = (query: unknown): Array<{ field: string; operator: string; value: unknown }> =>
  (query as { where: { rules: Array<{ field: string; operator: string; value: unknown }> } }).where.rules;

beforeEach(() => {
  nextChangeId = 1;
});

/** 远端的一张表，删上级时连下级一起删（服务端外键是 `ON DELETE CASCADE`）；`rows` 是行 id → 上级 id */
const cascadingRemote = (ctx: ReturnType<typeof setup>, rows: Map<string, string | null>) => {
  const drop = (id: string): void => {
    rows.delete(id);
    for (const [child, parentId] of [...rows]) if (parentId === id) drop(child);
  };
  ctx.remoteAdapter.fetchMetadata.mockImplementation(() =>
    defer(() => of([...rows.keys()].map(id => ({ id, updatedAt: '2026-01-01T00:00:00.000Z' }))))
  );
  ctx.remoteAdapter.delete.mockImplementation(((_entity: string, [id]: string[]) =>
    defer(() => {
      drop(id);
      return of(undefined);
    })) as never);
  ctx.remoteAdapter.create.mockImplementation(((_entity: string, data: { id: string; parentId: string | null }) =>
    defer(() => {
      if (data.parentId !== null && !rows.has(data.parentId)) return throwError(() => new Error('409 上级不存在'));
      rows.set(data.id, data.parentId);
      return of(data);
    })) as never);
  ctx.remoteAdapter.update.mockImplementation(((_entity: string, id: string, patch: { parentId: string }) =>
    defer(() => {
      if (!rows.has(id)) return throwError(() => new Error('404 没有这一行'));
      rows.set(id, patch.parentId);
      return of({ id, ...patch });
    })) as never);
};

describe('flushQueryCacheOutbox', () => {
  describe('取待推行', () => {
    it('只查当前分支、本命名空间、未推送且未回滚的行', async () => {
      const ctx = setup({ changes: [], sync: { lastPushedChangeId: 7 } });

      await flush(ctx);

      expect(rulesOf(ctx.changeQueries[0])).toEqual(
        expect.arrayContaining([
          { field: 'namespace', operator: '=', value: NAMESPACE },
          { field: 'entity', operator: '=', value: 'CachedRecipe' },
          { field: 'branchId', operator: '=', value: BRANCH },
          { field: 'remoteId', operator: '=', value: null },
          { field: 'revertChangeId', operator: '=', value: null },
          { field: 'id', operator: '>', value: 7 }
        ])
      );
    });

    // QueryCache 同步的实体只在主表集，出站行记在主检出位的分支名下：挂在可写检出位上照「当前分支」取，
    // 待推集合是空的，对账就把离线新建的行当孤儿删掉（US-314 B2.1）
    it('挂在可写检出位上：flush、对账的待推集合、积压计数都按主检出位持有的分支取行', async () => {
      const ctx = setup({ changes: [], sync: {} });
      mountOnCheckout(ctx);

      await flush(ctx);
      await pendingQueryCacheWriteIds(ctx.rx, NAMESPACE, 'CachedRecipe');
      await countQueryCacheOutbox(ctx.rx);

      const branchRules = [...ctx.changeQueries, ...ctx.countQueries].map(query =>
        rulesOf(query).find(rule => rule.field === 'branchId')
      );
      expect(branchRules).toEqual([
        { field: 'branchId', operator: '=', value: BRANCH },
        { field: 'branchId', operator: '=', value: BRANCH },
        { field: 'branchId', operator: '=', value: BRANCH }
      ]);
    });

    // 水位线为 null 表示「从未推过」，此时加一条 `id > null` 会把整批筛空
    it('从未推送过时不带 id 水位条件', async () => {
      const ctx = setup({ changes: [] });

      await flush(ctx);

      expect(rulesOf(ctx.changeQueries[0]).some(rule => rule.field === 'id')).toBe(false);
    });

    it('无待推行时不碰远端，也不动水位线', async () => {
      const ctx = setup({ changes: [], sync: { lastPushedChangeId: 7 } });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.fetchMetadata).not.toHaveBeenCalled();
      expect(ctx.syncRepo.update).not.toHaveBeenCalled();
      expect(result).toMatchObject({ replayed: 0, watermark: null });
    });

    it('待推行查询需排除已被拒绝的变更（rejectedAt 非空）', async () => {
      // 红：`queryOutboxChanges` 目前只按 `remoteId = null` 过滤，被拒变更的 remoteId
      // 也一直是 null、永远不会再被推送——查询条件里还没有 `rejectedAt = null` 这条
      // 规则，所以此刻断言会在数组里找不到它而失败。
      const ctx = setup({ changes: [], sync: { lastPushedChangeId: 7 } });

      await flush(ctx);

      expect(rulesOf(ctx.changeQueries[0])).toContainEqual({ field: 'rejectedAt', operator: '=', value: null });
    });
  });

  describe('取远端适配器', () => {
    // QueryCache 的远端只有 REST 五件套。`getRemoteSystemRepositories()` 除了给适配器，
    // 还会顺手建一对 changelog 仓储 —— HTTP 适配器对此直接抛，于是整轮回推在发出第一个
    // 请求之前就死了：面板上只留一句「不支持 getRepository」，用户离线时写的东西
    // 永远推不上去，而它跟出站重放要做的事没有半点关系。假件的 `remoteAdapter.getRepository`
    // 照抄那个拒绝，这条断言因此同时盯住「没绕道 changelog 仓储」这件事。
    it('不经 changelog 仓储那条入口', async () => {
      const ctx = setup({
        changes: [change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1', title: '红烧肉' } })]
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.getRepository).not.toHaveBeenCalled();
      expect(result.replayed).toBe(1);
    });
  });

  describe('远端会话换了主人（US-035）', () => {
    const mismatch = () => new AiaoRxIdentityMismatchError('remote', 'key-a', ['key-b']);
    const pendingInsert = () => [change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1', title: '红烧肉' } })];

    // 离线时在 A 的身份下排进队里的写，不能在 B 的会话下被重放出去：
    // 整轮在第一个远端请求之前就停下，队里的变更与水位线都留在原处，等 A 回来再推。
    it('核对不过：整轮一个远端请求都不发，错误原样抛出，水位线不动', async () => {
      const error = mismatch();
      const ctx = setup({ changes: pendingInsert(), identityError: error });

      await expect(flush(ctx)).rejects.toBe(error);

      expect(ctx.remoteAdapter.fetchMetadata).not.toHaveBeenCalled();
      expect(ctx.remoteAdapter.create).not.toHaveBeenCalled();
      expect(ctx.remoteAdapter.update).not.toHaveBeenCalled();
      expect(ctx.remoteAdapter.delete).not.toHaveBeenCalled();
      expect(ctx.remoteAdapter.findByIds).not.toHaveBeenCalled();
      expect(ctx.syncRepo.update).not.toHaveBeenCalled();
    });

    it('核对的就是取到的那个远端适配器，并排在第一个远端请求之前', async () => {
      const ctx = setup({ changes: pendingInsert() });

      await flush(ctx);

      expect(ctx.assertCallerIdentity).toHaveBeenCalledTimes(1);
      expect(ctx.assertCallerIdentity).toHaveBeenCalledWith(ctx.remoteAdapter);
      expect(ctx.assertCallerIdentity.mock.invocationCallOrder[0]).toBeLessThan(
        ctx.remoteAdapter.fetchMetadata.mock.invocationCallOrder[0]
      );
    });

    // 身份不匹配不是网络问题：不能记成「远端不可达」，否则面板上会说离线，而用户其实是登错了号。
    it('不上报可达性，也不记成某一条的失败', async () => {
      const ctx = setup({ changes: pendingInsert(), identityError: mismatch() });
      const report = vi.spyOn(ctx.reachability, 'report');

      await flush(ctx).catch(() => undefined);

      expect(report).not.toHaveBeenCalled();
    });

    it('没有待推的行：不核对，也就不问远端', async () => {
      const ctx = setup({ changes: [], identityError: mismatch() });

      await expect(flush(ctx)).resolves.toMatchObject({ replayed: 0 });
      expect(ctx.assertCallerIdentity).not.toHaveBeenCalled();
    });
  });

  // 撤销与重做按「水位线 + 在飞认领」判断推没推：补发途中水位线还没动，只有认领能拦住它们
  describe('补发途中的认领', () => {
    const KEY = `${NAMESPACE}:CachedRecipe`;
    const twoInserts = () => [
      change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1', title: '红烧肉' } }),
      change({ type: 'INSERT', entityId: 'r2', patch: { id: 'r2', title: '回锅肉' } })
    ];

    it('从第一个远端请求到水位线落库都认领着，之后放开，再让历史侧重查', async () => {
      const ctx = setup({ changes: twoInserts() });
      const seen: Array<[string, number | undefined]> = [];
      const claimed = (at: string): number => seen.push([at, ctx.pushInFlight.snapshot().get(KEY)]);
      ctx.remoteAdapter.fetchMetadata.mockImplementation(() => defer(() => (claimed('探测'), of([]))));
      ctx.remoteAdapter.create.mockImplementation((_entity, data) => defer(() => (claimed('新建'), of(data))));
      ctx.syncRepo.update.mockImplementation(async (entity, patch) => {
        claimed('水位线');
        return Object.assign(entity, patch);
      });
      ctx.refreshPushProgress.mockImplementation(() => void claimed('重查'));

      await flush(ctx);

      expect(seen).toEqual([
        ['探测', 2],
        ['新建', 2],
        ['新建', 2],
        ['水位线', 2],
        ['重查', undefined]
      ]);
    });

    it('认领之前选出、随后被撤销的那条：认领之后的复查剔除它，不发，水位线也不越过它', async () => {
      const changes = twoInserts();
      const ctx = setup({ changes });
      ctx.changeRepo.find.mockResolvedValueOnce([...changes]);
      changes.pop();

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.create.mock.calls.map(([, data]) => (data as { id: string }).id)).toEqual(['r1']);
      expect(result).toMatchObject({ originalCount: 1, replayed: 1, watermark: 1 });
    });

    it('认领之前选出的全被撤销了：一个请求都不发，水位线不动，认领放开', async () => {
      const changes = twoInserts();
      const ctx = setup({ changes });
      ctx.changeRepo.find.mockResolvedValueOnce([...changes]);
      changes.length = 0;

      await expect(flush(ctx)).resolves.toMatchObject({ originalCount: 0, watermark: null });

      expect(ctx.remoteAdapter.fetchMetadata).not.toHaveBeenCalled();
      expect(ctx.syncRepo.update).not.toHaveBeenCalled();
      expect(ctx.pushInFlight.snapshot().size).toBe(0);
    });

    it.each([
      [
        '远端拒绝，整轮照常交回',
        (ctx: ReturnType<typeof setup>) =>
          ctx.remoteAdapter.create.mockImplementation(() => throwError(() => new Error('403')))
      ],
      [
        '水位线写不进去，整轮抛出',
        (ctx: ReturnType<typeof setup>) => ctx.syncRepo.update.mockRejectedValue(new Error('disk'))
      ]
    ])('%s：认领放开，历史侧也重查', async (_kind, breakIt) => {
      const ctx = setup({ changes: twoInserts() });
      breakIt(ctx);

      await flush(ctx).catch(() => undefined);

      expect(ctx.pushInFlight.snapshot().size).toBe(0);
      expect(ctx.refreshPushProgress).toHaveBeenCalledOnce();
    });

    it('没有待推的行：不认领，也不惊动历史侧', async () => {
      const ctx = setup({ changes: [] });

      await flush(ctx);

      expect(ctx.refreshPushProgress).not.toHaveBeenCalled();
    });
  });

  // 发出去再记不下水位线，每次重试都会把同一批重放一遍；新建走的是 REST POST，重放就是多出一行
  it('本地还写不进持久存储：一个远端请求都不发，错误原样抛出', async () => {
    const error = Object.assign(new Error('quota'), { code: 'STORAGE_NOT_WRITABLE' });
    const ctx = setup({
      changes: [change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1', title: '红烧肉' } })]
    });
    Object.assign(ctx.localAdapter, { assertStorageWritable: vi.fn().mockRejectedValue(error) });

    await expect(flush(ctx)).rejects.toBe(error);

    expect(ctx.remoteAdapter.fetchMetadata).not.toHaveBeenCalled();
    expect(ctx.remoteAdapter.create).not.toHaveBeenCalled();
    expect(ctx.syncRepo.update).not.toHaveBeenCalled();
  });

  describe('重放完，本地的记账没写进持久存储', () => {
    const lost = () => Object.assign(new Error('quota'), { code: 'DURABILITY_LOST' });
    const refused = () => Object.assign(new Error('quota'), { code: 'STORAGE_NOT_WRITABLE' });
    /** `r1` 推上去，`r2` 判负、要用远端行修复本地缓存 */
    const pushedAndDiscarded = () =>
      setup({
        changes: [
          change({ type: 'INSERT', entityId: 'r1', patch: { title: '新建' } }),
          change({ type: 'UPDATE', entityId: 'r2', patch: { servings: 6 } })
        ],
        sync: { lastPushedChangeId: null },
        remoteMetadata: [{ id: 'r2', updatedAt: '2026-03-01T11:00:00Z' }],
        remoteRows: [{ id: 'r2', title: '红烧肉', servings: 2 }]
      });

    // 修复先写、水位线后写的话，修复没落盘之后水位线被拒：推上去的行下一轮重新判定，被报成冲突或再发一遍
    it('修复本地缓存那一笔没落盘：水位线已经推进，下一轮不重放', async () => {
      const ctx = pushedAndDiscarded();
      let full = false;
      ctx.localAdapter.upsertMany.mockImplementation(() =>
        defer(() => {
          full = true;
          return throwError(lost);
        })
      );
      ctx.syncRepo.update.mockImplementation(async (row, patch) => {
        if (full) throw refused();
        return Object.assign(row, patch);
      });

      const result = await flush(ctx);

      expect(result).toMatchObject({ replayed: 1, discarded: 1, conflicts: ['r2'], watermark: 2 });
      expect(result.failures).toEqual([
        { entityId: null, error: expect.objectContaining({ code: 'DURABILITY_LOST' }) }
      ]);
      await flush(ctx);
      expect(ctx.remoteAdapter.create).toHaveBeenCalledTimes(1);
    });

    // 水位线已经提交，这些行不会再判一遍：结果丢了，用户就永远不知道自己的改动被远端盖掉了
    it('推进水位线那一笔没落盘：冲突与计数照样交回，本地缓存照样修复', async () => {
      const ctx = pushedAndDiscarded();
      ctx.syncRepo.update.mockImplementation(async (row, patch) => {
        Object.assign(row, patch);
        throw lost();
      });

      const result = await flush(ctx);

      expect(result).toMatchObject({ replayed: 1, discarded: 1, conflicts: ['r2'], watermark: 2 });
      expect(result.failures).toEqual([
        { entityId: null, error: expect.objectContaining({ code: 'DURABILITY_LOST' }) }
      ]);
      expect(ctx.localAdapter.upsertMany).toHaveBeenCalledOnce();
    });

    /** 只有 `r2` 一行，判负、要用远端行修复本地缓存 */
    const discardedOnly = (sync?: Partial<AiaoRxSync>) =>
      setup({
        changes: [change({ type: 'UPDATE', entityId: 'r2', patch: { servings: 6 } })],
        sync,
        remoteMetadata: [{ id: 'r2', updatedAt: '2026-03-01T11:00:00Z' }],
        remoteRows: [{ id: 'r2', title: '红烧肉', servings: 2 }]
      });

    // 自定义解决器可以在本地较新时判远端胜，下一次读不会把那样的行当过期：水位线过去了，它就一直停在判负的内容上
    it('修复没有提交：错误原样抛出，水位线与推送时间退回原值，下一轮重新判负并修好', async () => {
      const lastPushedAt = new Date('2026-02-01T00:00:00Z');
      const ctx = discardedOnly({ lastPushedChangeId: 0, lastPushedAt });
      const error = new Error('disk I/O error');
      ctx.localAdapter.upsertMany.mockReturnValueOnce(throwError(() => error));

      await expect(flush(ctx)).rejects.toBe(error);
      expect(ctx.syncRow).toMatchObject({ lastPushedChangeId: 0, lastPushedAt });

      await expect(flush(ctx)).resolves.toMatchObject({ conflicts: ['r2'], failures: [], watermark: 1 });
      expect(ctx.localAdapter.upsertMany).toHaveBeenCalledTimes(2);
      expect(ctx.syncRow).toMatchObject({ lastPushedChangeId: 1 });
    });

    it('同步记录是这一轮才建的：退回写的是 null，不是 undefined', async () => {
      const ctx = discardedOnly();
      ctx.localAdapter.upsertMany.mockReturnValueOnce(throwError(() => new Error('disk I/O error')));

      await expect(flush(ctx)).rejects.toThrow('disk I/O error');

      expect(ctx.syncRepo.update).toHaveBeenCalledTimes(2);
      expect(ctx.syncRepo.update.mock.calls[1][1]).toMatchObject({ lastPushedChangeId: null, lastPushedAt: null });
    });

    // 水位线停在推进后的位置，这一轮的冲突以后再也判不出来：抛出去，用户就永远不知道自己的改动被远端盖掉了
    it('修复没有提交，水位线也退不回去：冲突与计数照样交回，两个错误都在 failures 里', async () => {
      const ctx = discardedOnly({ lastPushedChangeId: null });
      const [failed, stuck] = [new Error('disk I/O error'), refused()];
      ctx.localAdapter.upsertMany.mockReturnValueOnce(throwError(() => failed));
      ctx.syncRepo.update
        .mockImplementationOnce(async (row, patch) => Object.assign(row, patch))
        .mockRejectedValueOnce(stuck);

      const result = await flush(ctx);

      expect(result).toMatchObject({ replayed: 0, discarded: 1, conflicts: ['r2'], watermark: 1 });
      expect(result.failures).toEqual([{ entityId: null, error: expect.any(AggregateError) }]);
      expect(result.failures[0].error).toMatchObject({ errors: [failed, stuck], cause: failed });
    });

    // 退回已经提交，下一轮会重判：这时交回冲突，同一个冲突就报了两次
    it('修复没有提交，退回那一笔没落盘：两个错误一起抛出，下一轮重新判负并修好', async () => {
      const ctx = discardedOnly({ lastPushedChangeId: null });
      const [failed, unsaved] = [new Error('disk I/O error'), lost()];
      ctx.localAdapter.upsertMany.mockReturnValueOnce(throwError(() => failed));
      ctx.syncRepo.update
        .mockImplementationOnce(async (row, patch) => Object.assign(row, patch))
        .mockImplementationOnce(async (row, patch) => {
          Object.assign(row, patch);
          throw unsaved;
        });

      const error = await flush(ctx).catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(AggregateError);
      expect(error).toMatchObject({ errors: [failed, unsaved], cause: failed });
      await expect(flush(ctx)).resolves.toMatchObject({ conflicts: ['r2'], failures: [], watermark: 1 });
    });

    it('水位线被拒绝：没有提交，错误原样抛出，本地缓存不动', async () => {
      const ctx = pushedAndDiscarded();
      const error = refused();
      ctx.syncRepo.update.mockRejectedValue(error);

      await expect(flush(ctx)).rejects.toBe(error);
      expect(ctx.localAdapter.upsertMany).not.toHaveBeenCalled();
    });

    it('取远端行失败：水位线不动，下一轮重新判定', async () => {
      const ctx = pushedAndDiscarded();
      ctx.remoteAdapter.findByIds.mockReturnValue(throwError(() => new Error('offline')));

      await expect(flush(ctx)).rejects.toThrow('offline');
      expect(ctx.syncRepo.update).not.toHaveBeenCalled();
    });
  });

  describe('重放净操作', () => {
    /**
     * 注意这条用例的 `patch` 里**没有** `id` —— 触发器产出的就是这个形状。
     *
     * `trigger_sql.ts` 建 INSERT 触发器时明写 `if (jsName === 'id') continue`：行的身份
     * 记在变更行自己的 `entityId` 列上，不重复进 patch。所以直接把 patch 当请求体发出去，
     * 远端收到的是一条**没有身份的新行**，只能自己造一个 id —— 本地那份从此对不上远端，
     * 成了一条远端从不认识的孤儿行，下一轮元数据拉取就把它当孤儿清掉。用户离线时写的
     * 东西看着推上去了（水位线照常推进），其实丢了。
     */
    it('INSERT 把 entityId 补进请求体再调远端 create', async () => {
      const ctx = setup({
        changes: [change({ type: 'INSERT', entityId: 'r1', patch: { title: '红烧肉', servings: 4 } })]
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.create).toHaveBeenCalledWith('CachedRecipe', {
        id: 'r1',
        title: '红烧肉',
        servings: 4
      });
      expect(result.replayed).toBe(1);
    });

    // patch 里真带了 `id` 也只可能是同一个值（都来自那条变更行），补齐不改变结果。
    it('patch 已带 id 时不改写它', async () => {
      const ctx = setup({
        changes: [change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1', title: '红烧肉' } })]
      });

      await flush(ctx);

      expect(ctx.remoteAdapter.create).toHaveBeenCalledWith('CachedRecipe', { id: 'r1', title: '红烧肉' });
    });

    it('UPDATE 只把变更字段调远端 update', async () => {
      const ctx = setup({
        changes: [change({ type: 'UPDATE', entityId: 'r1', patch: { servings: 6 }, inversePatch: { servings: 4 } })],
        remoteMetadata: [{ id: 'r1', updatedAt: '2026-03-01T09:00:00Z' }]
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.update).toHaveBeenCalledWith('CachedRecipe', 'r1', { servings: 6 });
      expect(result.replayed).toBe(1);
    });

    it('DELETE 调远端 delete', async () => {
      const ctx = setup({
        changes: [change({ type: 'DELETE', entityId: 'r1', inversePatch: { id: 'r1', title: '红烧肉' } })],
        remoteMetadata: [{ id: 'r1', updatedAt: '2026-03-01T09:00:00Z' }]
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.delete).toHaveBeenCalledWith('CachedRecipe', ['r1']);
      expect(result.replayed).toBe(1);
    });

    // 同一行离线期间改了三次，远端只该收到一次终态 —— 中间态既没人看见过，
    // 逐条重放还会把「创建 → 改名 → 再改名」三次往返压在恢复连接的那一瞬间
    it('同一行的多次变更压成一次净操作', async () => {
      const ctx = setup({
        changes: [
          change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1', title: '初稿', servings: 2 } }),
          change({ type: 'UPDATE', entityId: 'r1', patch: { title: '二稿' }, inversePatch: { title: '初稿' } }),
          change({ type: 'UPDATE', entityId: 'r1', patch: { servings: 6 }, inversePatch: { servings: 2 } })
        ]
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.create).toHaveBeenCalledTimes(1);
      expect(ctx.remoteAdapter.create).toHaveBeenCalledWith('CachedRecipe', {
        id: 'r1',
        title: '二稿',
        servings: 6
      });
      expect(ctx.remoteAdapter.update).not.toHaveBeenCalled();
      expect(result).toMatchObject({ originalCount: 3, compacted: 2, replayed: 1 });
    });

    // 本地新建又删掉、远端从没见过 —— 一次请求都不该发，但水位线必须推进，
    // 否则这批行每轮都被重新查出来重新压缩，永远算作「待推」
    it('本地新建后删除整批抵消，只推进水位线', async () => {
      const ctx = setup({
        sync: {},
        changes: [
          change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1', title: '草稿' } }),
          change({ type: 'DELETE', entityId: 'r1', inversePatch: null })
        ]
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.create).not.toHaveBeenCalled();
      expect(ctx.remoteAdapter.delete).not.toHaveBeenCalled();
      expect(result).toMatchObject({ originalCount: 2, compacted: 2, replayed: 0, watermark: 2 });
      expect(ctx.syncRepo.update).toHaveBeenCalledWith(ctx.syncRow, expect.objectContaining({ lastPushedChangeId: 2 }));
    });

    // 「删掉旧行 + 新建复用同一 id 的行」这种批次，顺序反了会让新建的行当场被删掉
    it('DELETE 相位先于 INSERT/UPDATE 相位', async () => {
      const order: string[] = [];
      const ctx = setup({
        changes: [
          change({ type: 'INSERT', entityId: 'r2', patch: { id: 'r2', title: '新行' } }),
          change({ type: 'DELETE', entityId: 'r1', inversePatch: { id: 'r1', title: '旧行' } })
        ],
        remoteMetadata: [{ id: 'r1', updatedAt: '2026-03-01T09:00:00Z' }]
      });
      ctx.remoteAdapter.create.mockImplementation((_e: string, data: unknown) => {
        order.push('create');
        return of(data);
      });
      ctx.remoteAdapter.delete.mockImplementation(() => {
        order.push('delete');
        return of(undefined);
      });

      await flush(ctx);

      expect(order).toEqual(['delete', 'create']);
    });
  });

  describe('LWW 冲突判定', () => {
    it('远端更旧 → 保留本地，照常重放', async () => {
      const ctx = setup({
        changes: [
          change({
            type: 'UPDATE',
            entityId: 'r1',
            patch: { servings: 6 },
            createdAt: new Date('2026-03-01T10:00:00Z')
          })
        ],
        remoteMetadata: [{ id: 'r1', updatedAt: '2026-03-01T09:00:00Z' }]
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.update).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ replayed: 1, discarded: 0 });
    });

    it('远端更新 → 丢弃本地改动，并把远端行拉回本地缓存', async () => {
      const ctx = setup({
        changes: [
          change({
            type: 'UPDATE',
            entityId: 'r1',
            patch: { servings: 6 },
            createdAt: new Date('2026-03-01T10:00:00Z')
          })
        ],
        remoteMetadata: [{ id: 'r1', updatedAt: '2026-03-01T11:00:00Z' }],
        remoteRows: [{ id: 'r1', title: '红烧肉', servings: 2 }]
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.update).not.toHaveBeenCalled();
      expect(ctx.remoteAdapter.findByIds).toHaveBeenCalledWith('CachedRecipe', ['r1']);
      expect(ctx.localAdapter.upsertMany).toHaveBeenCalledWith('CachedRecipe', [
        { id: 'r1', title: '红烧肉', servings: 2 }
      ]);
      expect(result).toMatchObject({ replayed: 0, discarded: 1 });
    });

    // 接受远端是「把远端投影抄到本地」，不是一次用户改动。走实体仓储会让触发器
    // 再排一条出站行，下一轮把远端刚赢下的值又覆盖回去 —— 一个自我供给的循环
    it('接受远端时走裸 SQL 出口，不经实体仓储', async () => {
      const ctx = setup({
        changes: [change({ type: 'UPDATE', entityId: 'r1', patch: { servings: 6 } })],
        remoteMetadata: [{ id: 'r1', updatedAt: '2026-03-01T11:00:00Z' }],
        remoteRows: [{ id: 'r1', title: '红烧肉', servings: 2 }]
      });

      await flush(ctx);

      expect(ctx.localAdapter.getRepository).not.toHaveBeenCalledWith(CachedRecipe);
    });

    // 远端已经没有这一行了：LWW 无从比较（`fetchMetadata` 的契约里删除不带时间戳）。
    // 收敛到「都没有」而不是把行重新创建出来 —— 后者会让一次已经生效的删除自己复活
    it('远端行已消失时，本地 UPDATE 判负并清掉本地缓存行', async () => {
      const ctx = setup({
        changes: [change({ type: 'UPDATE', entityId: 'r1', patch: { servings: 6 } })],
        remoteMetadata: []
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.update).not.toHaveBeenCalled();
      expect(ctx.localAdapter.deleteByIds).toHaveBeenCalledWith('CachedRecipe', ['r1']);
      expect(result).toMatchObject({ replayed: 0, discarded: 1 });
    });

    it('远端行已消失时，本地 DELETE 直接算达成，一个请求都不发', async () => {
      const ctx = setup({
        changes: [change({ type: 'DELETE', entityId: 'r1', inversePatch: { id: 'r1' } })],
        remoteMetadata: []
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.delete).not.toHaveBeenCalled();
      expect(result).toMatchObject({ replayed: 0, discarded: 0, noop: 1, watermark: 1 });
    });

    it('远端没有这一行时 INSERT 不算冲突，照常创建', async () => {
      const ctx = setup({
        changes: [change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1', title: '新建' } })],
        remoteMetadata: []
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.create).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ replayed: 1, discarded: 0 });
    });
  });

  describe('远端还是本机补发写的那一版', () => {
    const AUTHORED = new Date('2026-03-01T10:00:00Z');
    const WRITTEN = '2026-03-01T10:05:00.123Z';
    /** 本机写之前，远端的时间 */
    const OLD = '2026-01-01T00:00:00.001Z';
    const RECIPE = { title: '粥', servings: 2, note: null as string | null };
    const edit = (entityId: string, title: string) =>
      change({ type: 'UPDATE', entityId, patch: { title }, inversePatch: { title: RECIPE.title } });

    interface Scene {
      /** 第一轮写完，远端回的整行 */
      receipt: Record<string, unknown>;
      /** 第二轮补发的那一条 */
      second: Pick<AiaoRxChange, 'type' | 'patch' | 'inversePatch'>;
      /** 第二轮整行读到的；不给就是和回执一样，`null` 是没读到这一行 */
      reread?: Record<string, unknown> | null;
      writtenAt?: string;
      /** 第二轮那一条是什么时候改的 */
      authoredAt?: Date;
    }

    /** 先补发改名，再补发 `second`；远端的 `updatedAt` 停在本机写的那一版 */
    const replayTwice = async (scene: Scene) => {
      const { receipt, second, reread = receipt, writtenAt = WRITTEN, authoredAt = AUTHORED } = scene;
      const changes = [edit('r1', '白粥')];
      const ctx = setup({ changes, remoteMetadata: [{ id: 'r1', updatedAt: OLD }] });
      ctx.remoteAdapter.update.mockReturnValue(of({ id: 'r1', updatedAt: writtenAt, ...receipt }) as never);
      expect(await flush(ctx)).toMatchObject({ replayed: 1, failures: [] });

      changes.push(change({ ...second, entityId: 'r1', createdAt: authoredAt, updatedAt: authoredAt }));
      ctx.remoteAdapter.fetchMetadata.mockReturnValue(of([{ id: 'r1', updatedAt: writtenAt }]));
      ctx.remoteAdapter.findByIds.mockReturnValue(of(reread ? [{ id: 'r1', updatedAt: writtenAt, ...reread }] : []));
      return { ctx, result: await flush(ctx) };
    };
    const removing = (row: Record<string, unknown>) => ({ type: 'DELETE' as const, patch: null, inversePatch: row });
    const renaming = { type: 'UPDATE' as const, patch: { title: '皮蛋粥' }, inversePatch: { title: '白粥' } };
    const OWN = { ...RECIPE, title: '白粥' };
    const KEPT = { replayed: 1, conflicts: [], failures: [] };
    const YIELDED = { replayed: 0, conflicts: ['r1'], failures: [] };

    it('整行都对得上：删除发得出去', async () => {
      const { ctx, result } = await replayTwice({ receipt: OWN, second: removing(OWN) });

      expect(result).toMatchObject(KEPT);
      expect(ctx.remoteAdapter.findByIds.mock.calls).toEqual([['CachedRecipe', ['r1']]]);
    });

    it('回执缺一列：不知道别人改没改过它，删除不发，也不用再读一次', async () => {
      const { title, servings } = OWN;

      const { ctx, result } = await replayTwice({ receipt: { title, servings }, second: removing(OWN) });
      expect(result).toMatchObject(YIELDED);
      // 唯一的一次是判负之后取远端那一行
      expect(ctx.remoteAdapter.findByIds).toHaveBeenCalledOnce();
    });

    it('回执用物理列名：认得出是哪一列，别人改过的不盖掉，没改过的照发', async () => {
      const { servings, ...rest } = OWN;

      const same = await replayTwice({ receipt: { ...rest, servings_count: servings }, second: removing(OWN) });
      expect(same.result).toMatchObject(KEPT);
      const changed = await replayTwice({ receipt: { ...rest, servings_count: 9 }, second: removing(OWN) });
      expect(changed.result).toMatchObject(YIELDED);
    });

    it.each([
      ['创建时间是远端自己填的', { createdAt: new Date('2026-02-01T00:00:00Z') }, { createdAt: WRITTEN }],
      ['json 里有日期', { note: { due: new Date(WRITTEN) } }, { note: { due: WRITTEN } }],
      ['json 回的是文本', { note: { a: 1, b: [2] } }, { note: '{"b":[2],"a":1}' }],
      ['json 标量回的是文本', { note: '粥' }, { note: '"粥"' }],
      ['json 数字回的是文本', { note: 5 }, { note: '5' }],
      ['json 的 null 回的是文本', { note: null }, { note: 'null' }],
      ['布尔回的是 1', { done: true }, { done: 1 }],
      ['布尔回的是 0', { done: false }, { done: 0 }],
      ['数字回的是文本', { servings: 2 }, { servings: '2.00' }]
    ])('%s：不算别人改的，删除发得出去', async (_what, local, remote) => {
      const { result } = await replayTwice({
        receipt: { ...OWN, ...remote },
        second: removing({ ...OWN, ...local })
      });
      expect(result).toMatchObject(KEPT);
    });

    it.each([
      ['日期被清空', { note: new Date(0) }, { note: null }],
      ['json 少了一项', { note: { a: 1, b: 2 } }, { note: { a: 1 } }],
      ['json 变成了一段文本', { note: { a: 1 } }, { note: '没有了' }],
      ['json 里的开关换成了数字', { note: { limit: true } }, { note: { limit: 10 } }],
      ['json 里的开关换成了 1', { note: { limit: true } }, { note: { limit: 1 } }],
      ['布尔列里写进了别的数字', { done: true }, { done: 2 }],
      ['数字换了，写法也换了', { servings: 2 }, { servings: '3' }],
      ['数字被清成空文本', { servings: 0 }, { servings: '' }]
    ])('%s：是别人改的，删除不发', async (_what, local, remote) => {
      const { result } = await replayTwice({
        receipt: { ...OWN, ...remote },
        second: removing({ ...OWN, ...local })
      });
      expect(result).toMatchObject(YIELDED);
    });

    // 别的客户端可能在同一个时间刻度里又写了一次。只记到秒的远端最容易撞上，记到毫秒的也会
    describe.each([
      ['秒', '2026-03-01T10:05:00.000Z'],
      ['毫秒', WRITTEN]
    ])('远端的时间记到%s：时间对得上还要再读一次整行', (_unit, writtenAt) => {
      const rereading = async (scene: Partial<Scene>) =>
        (await replayTwice({ receipt: OWN, second: renaming, writtenAt, ...scene })).result;

      it('整行没变：还是本机那一版，照发', async () => {
        const { ctx, result } = await replayTwice({ receipt: OWN, second: renaming, writtenAt });

        expect(result).toMatchObject(KEPT);
        expect(ctx.remoteAdapter.findByIds).toHaveBeenCalledWith('CachedRecipe', ['r1']);
      });

      it('同一刻里别人又改过：不盖掉，要发的是删除也不删', async () => {
        const reread = { ...OWN, title: '别人的粥' };

        expect(await rereading({ reread })).toMatchObject(YIELDED);
        expect(await rereading({ reread, second: removing(OWN) })).toMatchObject(YIELDED);
      });

      it.each([
        ['没声明过的列变了', { commentCount: 2 }, { commentCount: 3 }],
        ['多带一个没声明过的键', {}, { etag: 'x' }],
        ['数字的写法不同', { servings: 2 }, { servings: '2.00' }],
        ['json 一次是对象、一次是文本', { note: { a: 1 } }, { note: '{"a":1}' }],
        ['外键一次写成数字、一次用关系名写成文本', { originId: 7 }, { origin: '7' }]
      ])('%s：还是本机那一版，照发', async (_what, inReceipt, inReread) => {
        expect(await rereading({ receipt: { ...OWN, ...inReceipt }, reread: { ...OWN, ...inReread } })).toMatchObject(
          KEPT
        );
      });

      it('同一刻里别人只换了外键：要发的删除不删', async () => {
        const receipt = { ...OWN, originId: 'o1' };

        expect(await rereading({ receipt, reread: receipt, second: removing(receipt) })).toMatchObject(KEPT);
        expect(await rereading({ receipt, reread: { ...OWN, origin: 'o2' }, second: removing(receipt) })).toMatchObject(
          YIELDED
        );
      });

      it('只有改的人不同：也是别人写过的', async () => {
        const receipt = { ...OWN, updatedBy: '我' };

        expect(await rereading({ receipt, reread: { ...receipt, updatedBy: '别人' } })).toMatchObject(YIELDED);
      });

      it('没读到这一行：不当成自己那一版', async () => {
        expect(await rereading({ reread: null })).toMatchObject(YIELDED);
      });

      it('只读到部分列：缺的不是这次要动的就照发，是就不发', async () => {
        const { title, ...rest } = OWN;

        expect(await rereading({ reread: { title } })).toMatchObject(KEPT);
        expect(await rereading({ reread: rest })).toMatchObject(YIELDED);
      });

      it('声明过的计数列变了：改别的列照发，要发的是删除就不删', async () => {
        const reread = { ...OWN, servings: 3 };

        expect(await rereading({ reread })).toMatchObject(KEPT);
        expect(await rereading({ reread, second: removing(OWN) })).toMatchObject(YIELDED);
      });

      it.each([
        ['删除', removing(RECIPE)],
        ['再填上空着的那一列', { type: 'UPDATE' as const, patch: { note: '甜' }, inversePatch: { note: null } }]
      ])('远端从不交回值为空的列：%s照发', async (_what, second) => {
        const { title, servings } = RECIPE;
        const row = { id: 'r1', title, servings, updatedAt: writtenAt };
        const changes = [change({ type: 'INSERT', entityId: 'r1', patch: { ...RECIPE } })];
        const ctx = setup({ changes, sync: {} });
        ctx.remoteAdapter.create.mockReturnValue(of(row) as never);
        expect(await flush(ctx)).toMatchObject({ replayed: 1 });

        changes.push(change({ ...second, entityId: 'r1' }));
        ctx.remoteAdapter.fetchMetadata.mockReturnValue(of([{ id: 'r1', updatedAt: writtenAt }]));
        ctx.remoteAdapter.findByIds.mockReturnValue(of([row]));
        expect(await flush(ctx)).toMatchObject(KEPT);
      });

      it('回执只有时间：拿上次发出去的值对，对得上照发，对不上不盖掉', async () => {
        expect(await rereading({ receipt: {}, reread: OWN })).toMatchObject(KEPT);
        expect(await rereading({ receipt: {}, reread: { ...OWN, title: '别人的粥' } })).toMatchObject(YIELDED);
      });
    });

    it('查时间之后别人又写了一版：再读时看到了，按那一版的时间比', async () => {
      const authoredAt = new Date('2026-03-01T10:06:00Z');
      const reread = { ...OWN, title: '别人的粥', updatedAt: '2026-03-01T10:07:00.000Z' };

      expect((await replayTwice({ receipt: OWN, reread, second: renaming, authoredAt })).result).toMatchObject(YIELDED);
    });

    // 边发边读的话，本机刚删掉的上级会让远端把下级的外键一起置空，读到的就像别人改过
    it('同一批里几行都要再读：合成一次请求，发第一条之前就读完', async () => {
      const ids = ['r1', 'r2'];
      const changes = ids.map(id => edit(id, '白粥'));
      const ctx = setup({ changes, sync: {}, remoteMetadata: ids.map(id => ({ id, updatedAt: OLD })) });
      ctx.remoteAdapter.update.mockImplementation(((_entity: string, id: string, patch: object) =>
        of({ id, ...patch, updatedAt: WRITTEN })) as never);
      expect(await flush(ctx)).toMatchObject({ replayed: 2 });
      expect(ctx.remoteAdapter.findByIds).not.toHaveBeenCalled();

      changes.push(...['r0', ...ids].map(id => edit(id, '皮蛋粥')));
      const remoteTimes = ids.map(id => ({ id, updatedAt: WRITTEN }));
      ctx.remoteAdapter.fetchMetadata.mockReturnValue(of([{ id: 'r0', updatedAt: OLD }, ...remoteTimes]));
      ctx.remoteAdapter.findByIds.mockReturnValue(of(remoteTimes.map(row => ({ ...row, title: '白粥' }))));

      expect(await flush(ctx)).toMatchObject({ replayed: 3, conflicts: [], failures: [] });
      expect(ctx.remoteAdapter.findByIds.mock.calls).toEqual([['CachedRecipe', ids]]);
      const [readAt] = ctx.remoteAdapter.findByIds.mock.invocationCallOrder;
      const [, , firstSentAt] = ctx.remoteAdapter.update.mock.invocationCallOrder;
      expect(readAt).toBeLessThan(firstSentAt);
    });

    it('再读整行时断网：只算这一行没发成，前面发成功的照常推进水位线，之后接着发', async () => {
      const changes = [edit('r1', '白粥')];
      const ctx = setup({ changes, sync: {}, remoteMetadata: [{ id: 'r1', updatedAt: OLD }] });
      ctx.remoteAdapter.update.mockReturnValue(of({ id: 'r1', title: '白粥', updatedAt: WRITTEN }) as never);
      expect(await flush(ctx)).toMatchObject({ replayed: 1, watermark: 1 });

      changes.push(edit('r0', '面'), edit('r1', '皮蛋粥'));
      ctx.remoteAdapter.fetchMetadata.mockReturnValue(
        of([
          { id: 'r0', updatedAt: OLD },
          { id: 'r1', updatedAt: WRITTEN }
        ])
      );
      ctx.remoteAdapter.findByIds.mockReturnValueOnce(throwError(() => new TypeError('Failed to fetch')));

      const failed = await flush(ctx);
      expect(failed).toMatchObject({ replayed: 1, conflicts: [], watermark: 2 });
      expect(failed.failures).toEqual([{ entityId: 'r1', error: new TypeError('Failed to fetch') }]);
      expect(ctx.reachability.online).toBe(false);

      ctx.remoteAdapter.findByIds.mockReturnValue(of([{ id: 'r1', title: '白粥', updatedAt: WRITTEN }]));
      expect(await flush(ctx)).toMatchObject({ replayed: 1, conflicts: [], failures: [], watermark: 3 });
    });

    it('自定义解决器抛错：照旧抛出，不记成某一行没发成', async () => {
      const ctx = setup({ changes: [edit('r1', '白粥')], remoteMetadata: [{ id: 'r1', updatedAt: WRITTEN }] });
      const conflictResolver: ConflictResolver = {
        resolve: async () => {
          throw new Error('解决器坏了');
        },
        resolveAll: async () => []
      };

      await expect(flushQueryCacheOutbox(ctx.rx, NAMESPACE, 'CachedRecipe', { conflictResolver })).rejects.toThrow(
        '解决器坏了'
      );
    });

    describe('新建时远端填了本地为空的列，接着改一次、再删', () => {
      const SECOND = '2026-03-01T10:06:00.123Z';

      /** `later` 是第二轮写完时远端的 `note` */
      const removeAfterEdit = async (later: string) => {
        const row = { id: 'r1', ...RECIPE, note: '远端填的' };
        const changes = [change({ type: 'INSERT', entityId: 'r1', patch: { ...RECIPE } })];
        const ctx = setup({ changes, sync: {} });
        ctx.remoteAdapter.create.mockReturnValue(of({ ...row, updatedAt: WRITTEN }) as never);
        expect(await flush(ctx)).toMatchObject({ replayed: 1 });

        changes.push(edit('r1', '白粥'));
        const written = { ...row, title: '白粥', note: later, updatedAt: SECOND };
        ctx.remoteAdapter.fetchMetadata.mockReturnValue(of([{ id: 'r1', updatedAt: WRITTEN }]));
        ctx.remoteAdapter.findByIds.mockReturnValue(of([{ ...row, updatedAt: WRITTEN }]));
        ctx.remoteAdapter.update.mockReturnValue(of(written) as never);
        expect(await flush(ctx)).toMatchObject(KEPT);

        changes.push(change({ ...removing({ ...RECIPE, title: '白粥' }), entityId: 'r1' }));
        ctx.remoteAdapter.fetchMetadata.mockReturnValue(of([{ id: 'r1', updatedAt: SECOND }]));
        ctx.remoteAdapter.findByIds.mockReturnValue(of([written]));
        return flush(ctx);
      };

      it('那一列没再变过：还算本机写的，删除发得出去', async () => {
        expect(await removeAfterEdit('远端填的')).toMatchObject(KEPT);
      });

      it('那一列后来被别人改过：删除不发', async () => {
        expect(await removeAfterEdit('别人改的')).toMatchObject(YIELDED);
      });
    });
  });

  describe('水位线与失败', () => {
    it('整批成功后把水位线推到本批最大 change id', async () => {
      const ctx = setup({
        changes: [
          change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1' } }),
          change({ type: 'INSERT', entityId: 'r2', patch: { id: 'r2' } })
        ],
        sync: { lastPushedChangeId: null }
      });

      const result = await flush(ctx);

      expect(result.watermark).toBe(2);
      expect(ctx.syncRepo.update).toHaveBeenCalledWith(
        ctx.syncRow,
        expect.objectContaining({ lastPushedChangeId: 2, lastPushedAt: expect.any(Date) })
      );
    });

    // 推进过的行再也查不出来。任何一条没送出去就推水位，等于把它扔了
    it('有失败时不推进水位线', async () => {
      const ctx = setup({
        changes: [change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1' } })]
      });
      ctx.remoteAdapter.create.mockReturnValueOnce(
        throwError(() => Object.assign(new Error('Unprocessable'), { status: 422 }))
      );

      const result = await flush(ctx);

      expect(ctx.syncRepo.update).not.toHaveBeenCalled();
      expect(result.watermark).toBeNull();
      expect(result.failures).toHaveLength(1);
    });

    // 撤销掉的变更不在这一轮里，查不到它，编号上却是空着的一格。白白越过它，重做就再也推不上去
    it('整批抵消时重做复活了一条更早的：接着补发它，发完才推进水位线', async () => {
      const revived = change({ type: 'UPDATE', entityId: 'r0', patch: { title: '重做回来的' } });
      const offset = [
        change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1' } }),
        change({ type: 'DELETE', entityId: 'r1' })
      ];
      const ctx = setup({
        changes: [revived, ...offset],
        remoteMetadata: [{ id: 'r0', updatedAt: '2026-03-01T09:00:00Z' }]
      });
      // 选取与认领之后的复查都读不到它
      ctx.changeRepo.find.mockResolvedValueOnce([...offset]).mockResolvedValueOnce([...offset]);

      expect(await flush(ctx)).toMatchObject({ originalCount: 3, compacted: 2, replayed: 1, watermark: 3 });
      expect(ctx.remoteAdapter.update).toHaveBeenCalledOnce();
      expect(ctx.syncRepo.update).toHaveBeenCalledOnce();
    });

    it('失败轮次的水位线停在结清的那条上，不越过后面撤销掉的变更', async () => {
      const [settled, , failed] = ['r1', 'undone', 'r3'].map(entityId =>
        change({ type: 'INSERT', entityId, patch: { id: entityId } })
      );
      const ctx = setup({ changes: [settled, failed] });
      ctx.remoteAdapter.create.mockImplementationOnce((_entity, data) => of(data));
      ctx.remoteAdapter.create.mockImplementationOnce(() => throwError(() => new Error('422')));

      expect(await flush(ctx)).toMatchObject({ replayed: 1, watermark: settled.id });
    });

    // 读队列时撤销着、之后被别的标签页重做回来的：编号照旧，排在结清的那条前面
    it.each([
      ['排在水位线之下：水位线不动', 1, null],
      ['排在水位线之上：照常推进', 4, 2]
    ])('失败轮次里重做复活的变更%s', async (_where, revivedAt, expected) => {
      const rows = ['r1', 'r2', 'r3', 'r4'].map((_, index) =>
        change({ id: index + 1, type: 'INSERT', entityId: `r${index + 1}`, patch: { id: `r${index + 1}` } })
      );
      const read = rows.filter((_, index) => index !== revivedAt - 1);
      const ctx = setup({ changes: rows });
      // 选取与认领之后的复查都读不到它，推进水位线之前的那次读到了
      ctx.changeRepo.find.mockResolvedValueOnce([...read]).mockResolvedValueOnce([...read]);
      ctx.remoteAdapter.create
        .mockImplementationOnce((_entity, data) => of(data))
        .mockImplementationOnce((_entity, data) => of(data))
        .mockImplementationOnce(() => throwError(() => new Error('422')));

      expect(await flush(ctx)).toMatchObject({ replayed: 2, watermark: expected });
    });

    describe('同一个实例记得发过哪几条', () => {
      const refuse = () => throwError(() => new Error('422'));

      it('清掉本地库重来，变更号撞上发过的：照样补发', async () => {
        const changes = ['r1', 'r2'].map(entityId => change({ type: 'INSERT', entityId, patch: { title: entityId } }));
        const ctx = setup({ changes, sync: {} });
        ctx.remoteAdapter.create.mockImplementationOnce((_entity, data) => of(data)).mockImplementationOnce(refuse);
        expect(await flush(ctx)).toMatchObject({ replayed: 1, watermark: 1 });

        // 新库：变更号从 1 重新编，同步记录也是新的。行 id 还是原来的，时间不同
        const createdAt = new Date('2026-03-02T10:00:00Z');
        const again = ['r1', 'r9'].map((entityId, index) =>
          change({ id: index + 1, type: 'INSERT', entityId, patch: { title: '新库的' }, createdAt })
        );
        changes.splice(0, changes.length, ...again);
        Object.assign(ctx.syncRow!, { lastPushedChangeId: null });
        ctx.remoteAdapter.create.mockClear();

        expect(await flush(ctx)).toMatchObject({ originalCount: 2, replayed: 2, watermark: 2 });
        expect(ctx.remoteAdapter.create).toHaveBeenCalledTimes(2);
      });

      it('库没删，只是断开再连：发过的认得出，不重发', async () => {
        const rows = () => [
          change({ id: 1, type: 'INSERT', entityId: 'r1', patch: { title: '新建的' } }),
          change({ id: 2, type: 'UPDATE', entityId: 'r2', patch: { title: '改过的' } })
        ];
        const changes = rows();
        const ctx = setup({ changes, sync: {}, remoteMetadata: [{ id: 'r2', updatedAt: '2026-01-01T00:00:00Z' }] });
        // 修改先发、发成了；新建被拒，水位线停在它前面
        ctx.remoteAdapter.create.mockImplementationOnce(refuse);
        expect(await flush(ctx)).toMatchObject({ replayed: 1, watermark: null });

        // 重新读出来的是另一批对象
        changes.splice(0, changes.length, ...rows());
        ctx.remoteAdapter.fetchMetadata.mockReturnValue(of([{ id: 'r2', updatedAt: '2026-03-02T10:00:00Z' }]));

        expect(await flush(ctx)).toMatchObject({ originalCount: 1, replayed: 1, conflicts: [], watermark: 2 });
        expect(ctx.remoteAdapter.update).toHaveBeenCalledOnce();
      });
    });

    it('最早那条就失败了：水位线不动，不越过它前面撤销掉的变更', async () => {
      const [, failed] = ['undone', 'r2'].map(entityId =>
        change({ type: 'INSERT', entityId, patch: { id: entityId } })
      );
      const ctx = setup({ changes: [failed] });
      ctx.remoteAdapter.create.mockImplementationOnce(() => throwError(() => new Error('422')));

      expect(await flush(ctx)).toMatchObject({ replayed: 0, watermark: null });
      expect(ctx.syncRepo.update).not.toHaveBeenCalled();
    });

    // 水位线整批不动的话，下一轮会把**已经推上去**的行重新判定一次 —— 那时远端的
    // `updatedAt` 是我们自己刚写进去的时刻，比本地变更还新，LWW 一比就判本地输：
    // 一次成功的推送被报成冲突，本地缓存还要被「修复」回远端行。
    it('失败轮次把水位线推到最早一条未结算变更之前', async () => {
      const changes = [
        change({ type: 'UPDATE', entityId: 'r1', patch: { title: 'a' } }),
        change({ type: 'UPDATE', entityId: 'r2', patch: { title: 'b' } })
      ];
      const ctx = setup({
        changes,
        sync: { lastPushedChangeId: null },
        remoteMetadata: [
          { id: 'r1', updatedAt: '2026-03-01T09:00:00Z' },
          { id: 'r2', updatedAt: '2026-03-01T09:00:00Z' }
        ]
      });
      // 假件按水位线过滤，第二轮才是真实的「重新取待推行」
      ctx.changeRepo.find.mockImplementation(async (query: unknown) => {
        const rule = rulesOf(query).find(item => item.field === 'id' && item.operator === '>');
        const floor = typeof rule?.value === 'number' ? rule.value : 0;
        return changes.filter(row => row.id > floor);
      });
      ctx.remoteAdapter.update.mockImplementationOnce((_e: string, id: string, patch: Record<string, unknown>) =>
        of({ id, ...patch })
      );
      ctx.remoteAdapter.update.mockImplementationOnce(() =>
        throwError(() => Object.assign(new Error('Unprocessable'), { status: 422 }))
      );

      const first = await flush(ctx);

      expect(first.replayed).toBe(1);
      expect(first.failures).toHaveLength(1);
      // r1（id=1）结算了，r2（id=2）没有 —— 水位线只能推到 1
      expect(first.watermark).toBe(1);
      // 本轮没推完，`lastPushedAt` 是展示字段，不该记成一次完整的推送
      expect(ctx.syncRepo.update).toHaveBeenCalledWith(
        ctx.syncRow,
        expect.not.objectContaining({ lastPushedAt: expect.anything() })
      );

      // 第二轮：r1 已在远端，服务端写入时刻比本地变更新
      ctx.remoteAdapter.fetchMetadata.mockReturnValue(
        of([
          { id: 'r1', updatedAt: '2026-03-01T11:00:00Z' },
          { id: 'r2', updatedAt: '2026-03-01T09:00:00Z' }
        ])
      );
      ctx.remoteAdapter.update.mockImplementation((_e: string, id: string, patch: Record<string, unknown>) =>
        of({ id, ...patch })
      );

      const second = await flush(ctx);

      // 关键断言：r1 一个字都不该再出现。整批不推水位线时它会是 conflicts: ['r1']
      expect(second.conflicts).toEqual([]);
      expect(second.originalCount).toBe(1);
      expect(second.replayed).toBe(1);
      expect(second.watermark).toBe(2);
    });

    // 一条都没结算时水位线原地不动：推过去就等于把没送出去的写扔掉
    it('第一条就失败时水位线一步都不挪', async () => {
      const ctx = setup({
        changes: [
          change({ type: 'UPDATE', entityId: 'r1', patch: { title: 'a' } }),
          change({ type: 'UPDATE', entityId: 'r2', patch: { title: 'b' } })
        ],
        sync: { lastPushedChangeId: null },
        remoteMetadata: [
          { id: 'r1', updatedAt: '2026-03-01T09:00:00Z' },
          { id: 'r2', updatedAt: '2026-03-01T09:00:00Z' }
        ]
      });
      ctx.remoteAdapter.update.mockReturnValueOnce(
        throwError(() => Object.assign(new Error('Unprocessable'), { status: 422 }))
      );

      const result = await flush(ctx);

      expect(result.watermark).toBeNull();
      expect(ctx.syncRepo.update).not.toHaveBeenCalled();
    });

    // 离线攒下的待推行没有上限。一次几千个 id 塞进 `id in (...)` 会把请求撑到网关 413
    // 或 URL 长度上限之外 —— 适配器侧 `fetchMetadata` 分的是**响应**的页，请求里那串 id
    // 原样透传，切分只能由调用方来做。
    it('元数据探测按 100 个 id 一块切开，串行发', async () => {
      const changes = Array.from({ length: 250 }, (_, index) =>
        change({ type: 'UPDATE', entityId: `r${index}`, patch: { title: 't' } })
      );
      const ctx = setup({ changes, sync: { lastPushedChangeId: null } });

      await flush(ctx);

      expect(ctx.remoteAdapter.fetchMetadata).toHaveBeenCalledTimes(3);
      // 假件的 `fetchMetadata` 没声明形参，实参类型得自己还原
      const sizes = ctx.remoteAdapter.fetchMetadata.mock.calls.map(call => {
        const [, query] = call as unknown as [string, { rules: [{ value: string[] }] }];
        return query.rules[0].value.length;
      });
      expect(sizes).toEqual([100, 100, 50]);
    });

    // 半张元数据表比没有更危险：缺席的 id 会被判成「远端没有这一行」，
    // UPDATE 于是降级成 INSERT，DELETE 直接丢弃
    it('某一块探测失败即整轮跳过，后面几块不再打', async () => {
      const changes = Array.from({ length: 250 }, (_, index) =>
        change({ type: 'UPDATE', entityId: `r${index}`, patch: { title: 't' } })
      );
      const ctx = setup({ changes, sync: { lastPushedChangeId: null } });
      ctx.remoteAdapter.fetchMetadata.mockReturnValueOnce(of([]));
      ctx.remoteAdapter.fetchMetadata.mockReturnValueOnce(throwError(() => new TypeError('Failed to fetch')));

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.fetchMetadata).toHaveBeenCalledTimes(2);
      expect(ctx.remoteAdapter.update).not.toHaveBeenCalled();
      expect(ctx.remoteAdapter.create).not.toHaveBeenCalled();
      expect(result.failures).toHaveLength(1);
      expect(ctx.reachability.online).toBe(false);
    });

    it('远端不可达时立刻停手，剩下的动作不再白跑', async () => {
      const ctx = setup({
        changes: [
          change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1' } }),
          change({ type: 'INSERT', entityId: 'r2', patch: { id: 'r2' } })
        ]
      });
      ctx.remoteAdapter.create.mockReturnValueOnce(throwError(() => new TypeError('Failed to fetch')));

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.create).toHaveBeenCalledTimes(1);
      expect(ctx.reachability.online).toBe(false);
      expect(result.watermark).toBeNull();
    });

    // 一次成功的重放就是「已恢复」的证据；不上报的话退避会一直排下去
    it('重放成功把可达性翻回在线', async () => {
      const ctx = setup({
        changes: [change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1' } })]
      });
      ctx.reachability.report(new TypeError('Failed to fetch'));
      expect(ctx.reachability.online).toBe(false);

      await flush(ctx);

      expect(ctx.reachability.online).toBe(true);
    });
  });

  describe('入口守卫', () => {
    it('非 querycache 的仓库直接拒绝', async () => {
      const ctx = setup({ entityType: VersionedRecipe });

      await expect(flushQueryCacheOutbox(ctx.rx, NAMESPACE, 'VersionedRecipe')).rejects.toThrow(/querycache/);
    });

    // US-026 AC#10：入口按生效策略判定，不看装饰器原值
    it('装饰器声明 Full、实例覆盖为 QueryCache：照常重放', async () => {
      const ctx = setup({
        entityType: VersionedRecipe,
        syncOverride: { type: SyncType.QueryCache, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } },
        changes: [change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1' } })]
      });

      await flushQueryCacheOutbox(ctx.rx, NAMESPACE, 'VersionedRecipe');

      expect(ctx.remoteAdapter.create).toHaveBeenCalledTimes(1);
    });

    it('装饰器声明 QueryCache、实例覆盖为纯本地：拒绝进入出站管道', async () => {
      const ctx = setup({
        syncOverride: { type: SyncType.None, local: { adapter: 'sqlite' } },
        changes: [change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1' } })]
      });

      await expect(flush(ctx)).rejects.toThrow(/querycache/);
      expect(ctx.remoteAdapter.create).not.toHaveBeenCalled();
    });

    it('同步开关关掉时什么都不做', async () => {
      const ctx = setup({
        changes: [change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1' } })],
        sync: { enabled: false }
      });

      const result = await flush(ctx);

      expect(ctx.remoteAdapter.create).not.toHaveBeenCalled();
      expect(result).toMatchObject({ replayed: 0, watermark: null, skipped: expect.stringContaining('disabled') });
    });

    // 恢复连接常常连着来好几个信号（navigator online 事件 + 首次探测成功），
    // 每个都起一轮 flush 会让同一批变更被并发重放两次
    it('同一仓库并发调用只跑一轮', async () => {
      const ctx = setup({
        changes: [change({ type: 'INSERT', entityId: 'r1', patch: { id: 'r1' } })]
      });

      const [first, second] = await Promise.all([flush(ctx), flush(ctx)]);

      expect(ctx.remoteAdapter.create).toHaveBeenCalledTimes(1);
      expect(second).toBe(first);
    });
  });

  // 在线读写对非 public 命名空间用 `namespace:entity` 定位远端资源与本地缓存表（`createQueryCachePrimary`）；
  // 离线重放必须用同一个标识。用裸实体名的话，HTTP 的 `resources` 映射把它路由到同名的公共资源上：
  // 写进了别人的表，调用却算成功、水位照推，tenant_a 那几笔离线写从此再也不会重放。
  describe('非 public 命名空间按 namespace:entity 定位远端与本地缓存', () => {
    const TENANT = 'tenant_a';
    const TENANT_IDENTIFIER = 'tenant_a:CachedRecipe';
    const SERVER_TIME = '2026-03-01T12:00:00.000Z';

    interface RemoteRow {
      id: string;
      title?: string;
      servings?: number;
      updatedAt: string;
    }

    /**
     * 按实体标识分资源存行的远端：公共的 `CachedRecipe` 与 `tenant_a:CachedRecipe` 是两份数据，
     * 没配资源的标识直接拒（同 HTTP 适配器缺 `resources` 映射时的行为）。
     */
    const scopedRemote = (seed: Record<string, RemoteRow[]>) => {
      const stores = new Map(
        Object.entries(seed).map(([identifier, rows]) => [identifier, new Map(rows.map(row => [row.id, { ...row }]))])
      );
      const storeOf = (identifier: string): Map<string, RemoteRow> => {
        const store = stores.get(identifier);
        if (store === undefined) throw new Error(`no REST resource configured for "${identifier}"`);
        return store;
      };
      const idsOf = (query: unknown): string[] => (query as { rules: [{ value: string[] }] }).rules[0].value;
      const adapter = {
        fetchMetadata: vi.fn((identifier: string, query: unknown) =>
          defer(() =>
            of(
              [...storeOf(identifier).values()]
                .filter(row => idsOf(query).includes(row.id))
                .map(({ id, updatedAt }) => ({ id, updatedAt }))
            )
          )
        ),
        findByIds: vi.fn((identifier: string, ids: string[]) =>
          defer(() => of(ids.flatMap(id => [storeOf(identifier).get(id)].filter(row => row !== undefined))))
        ),
        create: vi.fn((identifier: string, data: Record<string, unknown>) =>
          defer(() => {
            const row = { ...data, updatedAt: SERVER_TIME } as RemoteRow;
            storeOf(identifier).set(row.id, row);
            return of(row);
          })
        ),
        update: vi.fn((identifier: string, id: string, patch: Record<string, unknown>) =>
          defer(() => {
            const store = storeOf(identifier);
            const row = { ...store.get(id), ...patch, id, updatedAt: SERVER_TIME } as RemoteRow;
            store.set(id, row);
            return of(row);
          })
        ),
        delete: vi.fn((identifier: string, ids: string[]) =>
          defer(() => {
            const store = storeOf(identifier);
            ids.forEach(id => store.delete(id));
            return of(undefined);
          })
        )
      };
      return { adapter, stores };
    };

    /** 两个命名空间都注册、只灌 tenant_a 的变更行，并换上分资源的远端 */
    const setupTenant = (changes: AiaoRxChange[], seed: Record<string, RemoteRow[]>) => {
      const ctx = setup({
        changes,
        entities: [CachedRecipe, TenantRecipe],
        sync: { id: `${TENANT}:CachedRecipe:${BRANCH}`, namespace: TENANT, lastPushedChangeId: null }
      });
      const remote = scopedRemote(seed);
      Object.assign(ctx.rx, { remoteAdapter$: of(remote.adapter) });
      return { ctx, remote };
    };

    const publicRows = (): RemoteRow[] => [
      { id: 'r2', title: '公共的 r2', updatedAt: '2026-03-01T09:00:00.000Z' },
      { id: 'r3', title: '公共的 r3', updatedAt: '2026-03-01T09:00:00.000Z' }
    ];

    it('INSERT / UPDATE / DELETE 都打到 tenant_a:CachedRecipe，同名公共实体一行不动', async () => {
      const { ctx, remote } = setupTenant(
        [
          change({ namespace: TENANT, type: 'INSERT', entityId: 'r1', patch: { title: '离线新建' } }),
          change({ namespace: TENANT, type: 'UPDATE', entityId: 'r2', patch: { title: '离线改过' } }),
          change({ namespace: TENANT, type: 'DELETE', entityId: 'r3', inversePatch: { id: 'r3' } })
        ],
        {
          CachedRecipe: publicRows(),
          [TENANT_IDENTIFIER]: [
            { id: 'r2', title: 'tenant 的 r2', updatedAt: '2026-03-01T09:00:00.000Z' },
            { id: 'r3', title: 'tenant 的 r3', updatedAt: '2026-03-01T09:00:00.000Z' }
          ]
        }
      );

      const result = await flushQueryCacheOutbox(ctx.rx, TENANT, 'CachedRecipe');

      expect(result).toMatchObject({
        repository: { namespace: TENANT, entity: 'CachedRecipe' },
        replayed: 3,
        failures: [],
        watermark: 3
      });
      const writtenIdentifiers = [
        ...remote.adapter.fetchMetadata.mock.calls,
        ...remote.adapter.create.mock.calls,
        ...remote.adapter.update.mock.calls,
        ...remote.adapter.delete.mock.calls
      ].map(([identifier]) => identifier);
      expect(new Set(writtenIdentifiers)).toEqual(new Set([TENANT_IDENTIFIER]));
      expect([...(remote.stores.get(TENANT_IDENTIFIER)?.values() ?? [])]).toEqual([
        { id: 'r2', title: '离线改过', updatedAt: SERVER_TIME },
        { id: 'r1', title: '离线新建', updatedAt: SERVER_TIME }
      ]);
      // 写错目标不能算成功：公共资源一行都没被动过
      expect([...(remote.stores.get('CachedRecipe')?.values() ?? [])]).toEqual(publicRows());
    });

    it('KEEP_REMOTE 的 upsert 修复与远端已删的 drop 修复都按 tenant_a:CachedRecipe 定位本地缓存', async () => {
      const tenantRow = { id: 'r1', title: 'tenant 远端的新值', updatedAt: '2026-03-01T11:00:00.000Z' };
      const { ctx, remote } = setupTenant(
        [
          change({ namespace: TENANT, type: 'UPDATE', entityId: 'r1', patch: { title: '离线改过' } }),
          change({ namespace: TENANT, type: 'UPDATE', entityId: 'r2', patch: { title: '离线改过' } })
        ],
        {
          CachedRecipe: [
            { id: 'r1', title: '公共的 r1', updatedAt: '2026-03-01T09:00:00.000Z' },
            { id: 'r2', title: '公共的 r2', updatedAt: '2026-03-01T09:00:00.000Z' }
          ],
          [TENANT_IDENTIFIER]: [tenantRow]
        }
      );

      const result = await flushQueryCacheOutbox(ctx.rx, TENANT, 'CachedRecipe');

      expect(result).toMatchObject({ replayed: 0, discarded: 2, conflicts: ['r1'], failures: [], watermark: 2 });
      expect(remote.adapter.findByIds).toHaveBeenCalledWith(TENANT_IDENTIFIER, ['r1']);
      expect(ctx.localAdapter.upsertMany).toHaveBeenCalledWith(TENANT_IDENTIFIER, [tenantRow]);
      expect(ctx.localAdapter.deleteByIds).toHaveBeenCalledWith(TENANT_IDENTIFIER, ['r2']);
      // 本地系统表的条件仍按独立的 namespace / entity 两列查：取待推行与修复前的复核都是
      // 查最新变更号的那一次不带条件
      const changeRules = ctx.changeQueries
        .filter(query => rulesOf(query).length > 0)
        .map(query => rulesOf(query).filter(rule => rule.field !== 'id'));
      // 选取、认领之后的复查、推进水位线之前查重做复活的、修缓存之前再看有没有更新的写入
      expect(changeRules).toHaveLength(4);
      for (const rules of changeRules) {
        expect(rules).toEqual(
          expect.arrayContaining([
            { field: 'namespace', operator: '=', value: TENANT },
            { field: 'entity', operator: '=', value: 'CachedRecipe' }
          ])
        );
      }
      expect(remote.adapter.update).not.toHaveBeenCalled();
    });
  });
});

describe('queryCacheEntityIdentifier', () => {
  // 读引擎包的在线读写与出站重放共用这个公开函数：public 写裸实体名，其余命名空间带前缀
  it('public 用裸实体名，其余命名空间写成 namespace:entity', () => {
    expect(queryCacheEntityIdentifier('public', 'CachedRecipe')).toBe('CachedRecipe');
    expect(queryCacheEntityIdentifier('tenant_a', 'CachedRecipe')).toBe('tenant_a:CachedRecipe');
  });
});

describe('countQueryCacheOutbox', () => {
  /** 计数查询的顶层 and 规则（含末尾那个仓库 OR 组），不复用只认字段规则的 `rulesOf` */
  const countRulesOf = (query: unknown): unknown[] => (query as { where: { rules: unknown[] } }).where.rules;

  it('返回 QueryCache 仓库当前分支上的待推行数', async () => {
    const ctx = setup({ changeCount: 3, sync: {} });

    await expect(countQueryCacheOutbox(ctx.rx)).resolves.toBe(3);
  });

  // 这一条盯的是 `SyncStateHub` 相加的前提：口径取的是 `push` 的补集，
  // 走版本管理器推送的仓库不能在这里再被数一遍
  it('没有 offlineWrite 且不可 push 的仓库时返回 0，且一次都不查', async () => {
    const ctx = setup({ changeCount: 9, entityType: VersionedRecipe });

    await expect(countQueryCacheOutbox(ctx.rx)).resolves.toBe(0);
    expect(ctx.countChanges).not.toHaveBeenCalled();
  });

  it('查询条件与 flush 取行口径一致：同分支、未回滚、未推送、水位线之后', async () => {
    const ctx = setup({ sync: { lastPushedChangeId: 7 } });

    await countQueryCacheOutbox(ctx.rx);

    expect(countRulesOf(ctx.countQueries[0])).toEqual([
      { field: 'branchId', operator: '=', value: BRANCH },
      { field: 'revertChangeId', operator: '=', value: null },
      { field: 'remoteId', operator: '=', value: null },
      { field: 'rejectedAt', operator: '=', value: null },
      {
        combinator: 'or',
        rules: [
          {
            combinator: 'and',
            rules: [
              { field: 'namespace', operator: '=', value: NAMESPACE },
              { field: 'entity', operator: '=', value: 'CachedRecipe' },
              { field: 'id', operator: '>', value: 7 }
            ]
          }
        ]
      }
    ]);
  });

  it('同步开关关掉的仓库不计入积压', async () => {
    const ctx = setup({ changeCount: 4, sync: { enabled: false } });

    await expect(countQueryCacheOutbox(ctx.rx)).resolves.toBe(0);
    expect(ctx.countChanges).not.toHaveBeenCalled();
  });

  it('积压计数查询需排除已被拒绝的变更（rejectedAt 非空）', async () => {
    // 红：`countQueryCacheOutbox` 目前只按 `remoteId = null` 过滤，被拒变更的 remoteId
    // 也一直是 null、永远不会再被推送——查询条件里还没有 `rejectedAt = null` 这条规则，
    // 所以此刻断言会在数组里找不到它而失败。
    const ctx = setup({ sync: { lastPushedChangeId: 7 } });

    await countQueryCacheOutbox(ctx.rx);

    expect(countRulesOf(ctx.countQueries[0])).toContainEqual({ field: 'rejectedAt', operator: '=', value: null });
  });
});

// 推送变更日志的那条路已经按外键排好次序（`push-write-order.ts`），这条路没有：每个仓库各自先删后写，写入按新建的先后。
// 这里钉的是现状，哪天排了次序，下面的断言要跟着改
describe('现状：离线期间挪动、删上级，重放时不看外键', () => {
  const moved = (from: string | null, to: string) => ({ patch: { parentId: to }, inversePatch: { parentId: from } });

  it('子行挪走、旧上级删掉：先发删除，远端连子行一起删；下一轮把本地那份也清掉', async () => {
    const rows = new Map<string, string | null>([
      ['old', null],
      ['new', null],
      ['child', 'old']
    ]);
    const ctx = setup({
      changes: [
        change({ type: 'UPDATE', entityId: 'child', ...moved('old', 'new') }),
        change({ type: 'DELETE', entityId: 'old', inversePatch: { parentId: null } })
      ],
      sync: {}
    });
    cascadingRemote(ctx, rows);

    const first = await flush(ctx);
    expect([...rows.keys()]).toEqual(['new']);
    expect(first.failures.map(({ entityId }) => entityId)).toEqual(['child']);
    expect(ctx.localAdapter.deleteByIds).not.toHaveBeenCalled();

    const second = await flush(ctx);
    expect(second).toMatchObject({ failures: [], conflicts: [], discarded: 1 });
    expect(ctx.localAdapter.deleteByIds.mock.calls.flat()).toContainEqual(['child']);
  });

  it('上级与子行在两张表里：上级那张先重放时一样丢，子行那张先重放就不丢', async () => {
    const replay = async (order: readonly ('folders' | 'files')[]): Promise<string[]> => {
      const rows = new Map<string, string | null>([
        ['old', null],
        ['new', null],
        ['child', 'old']
      ]);
      const folders = change({ type: 'DELETE', entityId: 'old', inversePatch: { parentId: null } });
      const files = change({ type: 'UPDATE', entityId: 'child', ...moved('old', 'new') });
      const pending = { folders, files };
      for (const table of order) {
        const ctx = setup({ changes: [pending[table]], sync: {} });
        cascadingRemote(ctx, rows);
        await flush(ctx);
      }
      return [...rows.keys()];
    };
    expect(await replay(['folders', 'files'])).toEqual(['new']);
    expect(await replay(['files', 'folders'])).toEqual(['new', 'child']);
  });

  it('先建的挪进后建的：先发先建的，远端说上级不存在，之后每一轮都停在这里，不丢', async () => {
    const rows = new Map<string, string | null>();
    const ctx = setup({
      changes: [
        change({ type: 'INSERT', entityId: 'inner', patch: { parentId: null } }),
        change({ type: 'INSERT', entityId: 'outer', patch: { parentId: null } }),
        change({ type: 'UPDATE', entityId: 'inner', ...moved(null, 'outer') })
      ],
      sync: {}
    });
    cascadingRemote(ctx, rows);

    for (let round = 0; round < 2; round += 1) {
      const { failures } = await flush(ctx);
      expect(failures.map(({ entityId }) => entityId)).toEqual(['inner']);
      expect(rows.size).toBe(0);
    }
    expect(ctx.localAdapter.deleteByIds).not.toHaveBeenCalled();
  });
});
