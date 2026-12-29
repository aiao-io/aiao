import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxError,
  AiaoRxMigration,
  AiaoRxSync,
  Entity,
  EntityBase,
  isEntityMatchWhere,
  RX_REMOTE_REBIND_NAME,
  WorktreeTableSet,
  type AiaoRxAdapterRemoteBase,
  type RuleGroup,
  type SwitchVersionActions
} from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import {
  assertRemoteBackendIs,
  bindRemoteBackend,
  boundRemoteBackend,
  instantiateSyncRecord,
  rebindRemoteBackend,
  RemoteBackendMismatchError,
  settleRemoteBackend
} from '../remote-backend.js';
import { AiaoRxSyncBucketProgress, AiaoRxSyncBucketRow } from '../scoped-sync.entity.js';
import type { SyncManager } from '../SyncManager.js';
import { noIdentityDeclared } from './fixtures/no-identity-declared.js';

@Entity({ name: 'Todo', properties: [] })
class Todo extends EntityBase {}

const syncRecord = (entity: string, remoteBackendId: string | null, lastPullRemoteChangeId: number | null) =>
  Object.assign(Object.create(AiaoRxSync.prototype) as AiaoRxSync, {
    id: `public:${entity}:main`,
    namespace: 'public',
    entity,
    branchId: 'main',
    lastPushedChangeId: 7,
    lastPullRemoteChangeId,
    remoteBackendId
  });

interface HarnessOptions {
  backendId: string;
  records: AiaoRxSync[];
  lastError?: Error | null;
  remoteBackendId?: string | null;
}

const createHarness = (options: HarnessOptions) => {
  const update = vi.fn(async (record: AiaoRxSync, patch: Partial<AiaoRxSync>) => Object.assign(record, patch));
  const repository = { find: vi.fn(async () => options.records), update };
  const txUpdate = vi.fn(async (record: AiaoRxSync, patch: Partial<AiaoRxSync>) => Object.assign(record, patch));
  const txRepository = { find: vi.fn(async () => options.records), update: txUpdate };
  /** `rx_migration` 里的行；只认按名字找 */
  const migrations: Pick<AiaoRxMigration, 'name'>[] = [];
  const migrationRepository = {
    find: async ({ where }: { where: { rules: { value: string }[] } }) =>
      migrations.filter(({ name }) => name === where.rules[0].value),
    create: async (record: AiaoRxMigration) => void migrations.push(record)
  };
  const transaction = vi.fn(async (fun: (executor: unknown) => Promise<unknown>) =>
    fun({
      getRepository: (EntityClass: unknown) => (EntityClass === AiaoRxMigration ? migrationRepository : txRepository)
    })
  );
  const reportError = vi.fn();
  const reportSuccess = vi.fn();
  const instantiate = vi.fn((EntityClass: typeof AiaoRxSync) => Object.create(EntityClass.prototype) as AiaoRxSync);
  const sm = {
    remoteBackendId: options.remoteBackendId ?? null,
    rx: {
      entityManager: { instantiate },
      syncState: { reportError, reportSuccess, snapshot: { lastError: options.lastError ?? null } },
      ...noIdentityDeclared
    },
    getRemoteRepositories: async () => ({ adapter: { backendId: async () => options.backendId } }),
    getLocalRepositories: async () => ({ adapter: { getRepository: () => repository, transaction } })
  } as unknown as SyncManager;
  return { sm, update, txUpdate, transaction, reportError, reportSuccess, instantiate, migrations };
};

describe('远端身份', () => {
  describe('bindRemoteBackend', () => {
    it('把还没绑定的记录绑到远端当前身份，已绑定的不动', async () => {
      const legacy = syncRecord('Todo', null, 42);
      const current = syncRecord('Tag', 'backend-a', 9);
      const harness = createHarness({ backendId: 'backend-a', records: [legacy, current] });

      await expect(bindRemoteBackend(harness.sm)).resolves.toBe('backend-a');

      expect(harness.update).toHaveBeenCalledTimes(1);
      expect(harness.update).toHaveBeenCalledWith(legacy, { remoteBackendId: 'backend-a' });
      expect(legacy).toMatchObject({ remoteBackendId: 'backend-a', lastPullRemoteChangeId: 42 });
      expect(harness.reportError).not.toHaveBeenCalled();
    });

    it('有记录绑在别的身份上：抛错、写进 lastError，一行都不写', async () => {
      const records = [
        syncRecord('Todo', 'backend-old', 500),
        syncRecord('Tag', 'backend-old', 300),
        syncRecord('User', 'backend-older', 100),
        syncRecord('Note', null, null)
      ];
      const harness = createHarness({ backendId: 'backend-new', records });

      const error = await bindRemoteBackend(harness.sm).catch((rejection: unknown) => rejection);

      expect(error).toBeInstanceOf(RemoteBackendMismatchError);
      expect(error).toBeInstanceOf(AiaoRxError);
      expect(error).toMatchObject({
        name: 'RemoteBackendMismatchError',
        backendId: 'backend-new',
        boundBackendIds: ['backend-old', 'backend-older']
      });
      expect((error as Error).message).toContain('rebindRemoteBackend()');
      expect(harness.reportError).toHaveBeenCalledWith(error);
      expect(harness.update).not.toHaveBeenCalled();
    });
  });

  describe('rebindRemoteBackend', () => {
    it('在一个事务里清空不属于新远端的拉取游标并改绑，推送水位不动', async () => {
      const stale = syncRecord('Todo', 'backend-old', 500);
      const legacy = syncRecord('Tag', null, 300);
      const current = syncRecord('User', 'backend-new', 12);
      const harness = createHarness({ backendId: 'backend-new', records: [stale, legacy, current] });

      await expect(rebindRemoteBackend(harness.sm)).resolves.toEqual({
        backendId: 'backend-new',
        previousBackendIds: ['backend-old'],
        rebound: 2
      });

      expect(harness.transaction).toHaveBeenCalledTimes(1);
      expect(harness.update).not.toHaveBeenCalled();
      expect(harness.txUpdate).toHaveBeenCalledTimes(2);
      expect(stale).toMatchObject({
        remoteBackendId: 'backend-new',
        lastPullRemoteChangeId: null,
        lastPushedChangeId: 7
      });
      expect(legacy).toMatchObject({
        remoteBackendId: 'backend-new',
        lastPullRemoteChangeId: null,
        lastPushedChangeId: 7
      });
      expect(current).toMatchObject({ remoteBackendId: 'backend-new', lastPullRemoteChangeId: 12 });
    });

    it('进度清零了就在库里留下一行，再改绑一次也只有一行', async () => {
      const records = [syncRecord('Todo', 'backend-old', 500)];
      const harness = createHarness({ backendId: 'backend-new', records });

      await rebindRemoteBackend(harness.sm);
      expect(harness.migrations.map(({ name }) => name)).toEqual([RX_REMOTE_REBIND_NAME]);

      records[0].remoteBackendId = 'backend-old';
      await rebindRemoteBackend(harness.sm);
      expect(harness.migrations).toHaveLength(1);
    });

    it('本来就绑在这个远端上：没有进度清零，不留', async () => {
      const harness = createHarness({ backendId: 'backend-new', records: [syncRecord('Todo', 'backend-new', 12)] });

      await expect(rebindRemoteBackend(harness.sm)).resolves.toMatchObject({ rebound: 0 });

      expect(harness.migrations).toEqual([]);
    });

    it('清理旧分区时使用同实体当前同步记录的推送水位', async () => {
      const current = syncRecord('Todo', 'backend-new', 12);
      current.lastPushedChangeId = 100;
      const progress = Object.assign(Object.create(AiaoRxSyncBucketProgress.prototype), {
        id: 'public:Todo:main:bucket-a:all',
        namespace: 'public',
        entity: 'Todo',
        branchId: 'main',
        bucket: 'bucket-a',
        filterFingerprint: 'all',
        remoteBackendId: 'backend-old'
      }) as AiaoRxSyncBucketProgress;
      const bucketRow = Object.assign(Object.create(AiaoRxSyncBucketRow.prototype), {
        id: 'public:Todo:main:bucket-a:all:a',
        namespace: 'public',
        entity: 'Todo',
        branchId: 'main',
        bucket: 'bucket-a',
        filterFingerprint: 'all',
        entityId: 'a'
      }) as AiaoRxSyncBucketRow;
      const alreadyPushedChange = Object.assign(Object.create(AiaoRxChange.prototype), {
        id: 50,
        namespace: 'public',
        entity: 'Todo',
        branchId: 'main',
        entityId: 'a',
        remoteId: null,
        rejectedAt: null,
        revertChangeId: null
      }) as AiaoRxChange;
      const rowFind = vi.fn().mockResolvedValueOnce([bucketRow]).mockResolvedValue([]);
      const rowRemove = vi.fn(async () => undefined);
      const progressRemove = vi.fn(async () => undefined);
      const mergeChanges = vi.fn(async (actions: SwitchVersionActions) => {
        void actions;
        return { results: [] };
      });
      const syncRepository = {
        find: vi.fn(async () => [current]),
        update: vi.fn(async (record: AiaoRxSync, patch: Partial<AiaoRxSync>) => Object.assign(record, patch))
      };
      const progressRepository = {
        find: vi.fn(async () => [progress]),
        remove: progressRemove
      };
      const rowRepository = { find: rowFind, remove: rowRemove };
      const changeRepository = {
        find: vi.fn(async ({ where }: { where: RuleGroup }) =>
          [alreadyPushedChange].filter(change => isEntityMatchWhere(change, where))
        )
      };
      const branchRepository = { find: vi.fn(async () => [{ id: 'main', parentId: null }]) };
      const entityRepository = { find: vi.fn(async () => [{ id: 'a' }]) };
      const repositories = new Map<unknown, unknown>([
        [AiaoRxSync, syncRepository],
        [AiaoRxSyncBucketProgress, progressRepository],
        [AiaoRxSyncBucketRow, rowRepository],
        [AiaoRxChange, changeRepository],
        [AiaoRxBranch, branchRepository],
        [Todo, entityRepository]
      ]);
      const executor = {
        tableSet: WorktreeTableSet.MAIN,
        getRepository: vi.fn((type: unknown) => repositories.get(type)),
        mergeChanges
      };
      const transaction = vi.fn(async (callback: (value: unknown) => Promise<unknown>) => callback(executor));
      const sm = {
        rx: {
          // 没有实体引用 Todo：清理不被外键挡住
          config: { entities: [] },
          entityManager: { instantiate: vi.fn(() => Object.create(AiaoRxSync.prototype)) },
          schemaManager: { getEntityType: vi.fn(() => Todo) },
          syncState: { reportSuccess: vi.fn(), snapshot: { lastError: null } },
          ...noIdentityDeclared
        },
        getRemoteRepositories: async () => ({ adapter: { backendId: async () => 'backend-new' } }),
        getLocalRepositories: async () => ({ adapter: { transaction } })
      } as unknown as SyncManager;

      await expect(rebindRemoteBackend(sm)).resolves.toMatchObject({
        backendId: 'backend-new',
        previousBackendIds: ['backend-old'],
        rebound: 0
      });

      expect(rowRemove).toHaveBeenCalledWith(bucketRow);
      expect(progressRemove).toHaveBeenCalledWith(progress);
      expect(mergeChanges).toHaveBeenCalledTimes(1);
      const actions = mergeChanges.mock.calls[0][0] as { deletes: Map<string, unknown> };
      expect([...actions.deletes.keys()]).toEqual(['public:Todo:a']);
    });

    it('改绑之后清掉那条远端身份错误', async () => {
      const harness = createHarness({
        backendId: 'backend-new',
        records: [],
        lastError: new RemoteBackendMismatchError('backend-new', ['backend-old'])
      });

      await rebindRemoteBackend(harness.sm);

      expect(harness.reportSuccess).toHaveBeenCalledTimes(1);
    });

    it('改绑提交了、没写进持久存储：错误照抛，那条远端身份错误照样清掉', async () => {
      const harness = createHarness({
        backendId: 'backend-new',
        records: [],
        lastError: new RemoteBackendMismatchError('backend-new', ['backend-old'])
      });
      const lost = Object.assign(new Error('quota'), { code: 'DURABILITY_LOST' });
      harness.transaction.mockRejectedValueOnce(lost);

      await expect(rebindRemoteBackend(harness.sm)).rejects.toBe(lost);

      expect(harness.reportSuccess).toHaveBeenCalledTimes(1);
    });

    it('别的错误留在面板上：改绑与它无关', async () => {
      const harness = createHarness({ backendId: 'backend-new', records: [], lastError: new Error('offline') });

      await rebindRemoteBackend(harness.sm);

      expect(harness.reportSuccess).not.toHaveBeenCalled();
    });
  });

  describe('assertRemoteBackendIs', () => {
    const remoteOf = (backendId: string) =>
      ({ backendId: async () => backendId }) as unknown as AiaoRxAdapterRemoteBase;

    it('远端此刻就是给定的身份：放行，不碰面板', async () => {
      const harness = createHarness({ backendId: 'backend-a', records: [] });

      await expect(assertRemoteBackendIs(harness.sm, remoteOf('backend-a'), 'backend-a')).resolves.toBeUndefined();

      expect(harness.reportError).not.toHaveBeenCalled();
    });

    // 不读同步记录：分支物化把身份冻在意图里，首次物化时本地一条记录都没有
    it('对不上：抛错并写进 lastError，旧身份就是给定的那一个', async () => {
      const harness = createHarness({ backendId: 'backend-b', records: [] });

      const error = await assertRemoteBackendIs(harness.sm, remoteOf('backend-b'), 'backend-a').catch(
        (rejection: unknown) => rejection
      );

      expect(error).toBeInstanceOf(RemoteBackendMismatchError);
      expect(error).toMatchObject({ backendId: 'backend-b', boundBackendIds: ['backend-a'] });
      expect(harness.reportError).toHaveBeenCalledWith(error);
    });
  });

  it('新建的同步记录盖上最近一次核实的远端身份', () => {
    const harness = createHarness({ backendId: 'backend-a', records: [], remoteBackendId: 'backend-a' });

    const record = instantiateSyncRecord(harness.sm);

    expect(record).toBeInstanceOf(AiaoRxSync);
    expect(record.remoteBackendId).toBe('backend-a');
    expect(harness.instantiate).toHaveBeenCalledWith(AiaoRxSync);
  });
});

describe('入口推迟核对远端身份（US-245）', () => {
  it('boundRemoteBackend：全部同步记录绑在同一个身份上时交回它', async () => {
    const harness = createHarness({
      backendId: 'unused',
      records: [syncRecord('Todo', 'backend-a', 5), syncRecord('Tag', 'backend-a', 9)]
    });

    await expect(boundRemoteBackend(harness.sm)).resolves.toBe('backend-a');
  });

  it.each([
    ['没有同步记录', []],
    ['有未绑定的记录', [syncRecord('Todo', 'backend-a', 5), syncRecord('Tag', null, 9)]],
    ['只有未绑定的记录', [syncRecord('Todo', null, 5)]],
    ['绑在不同身份上', [syncRecord('Todo', 'backend-a', 5), syncRecord('Tag', 'backend-b', 9)]]
  ])('boundRemoteBackend：%s时没有可推迟的预期身份', async (_label, records) => {
    const harness = createHarness({ backendId: 'unused', records });

    await expect(boundRemoteBackend(harness.sm)).resolves.toBeUndefined();
  });

  it('settleRemoteBackend：入口推迟了核对时补问一次，之后不再问', async () => {
    const sm = { remoteBackendPending: true } as { remoteBackendPending: boolean; verifyRemoteBackend?: unknown };
    const verifyRemoteBackend = vi.fn(async () => {
      sm.remoteBackendPending = false;
    });
    sm.verifyRemoteBackend = verifyRemoteBackend;

    await settleRemoteBackend(sm as unknown as SyncManager);
    await settleRemoteBackend(sm as unknown as SyncManager);

    expect(verifyRemoteBackend).toHaveBeenCalledOnce();
  });

  it('settleRemoteBackend：入口没推迟、或这一次已经核对过时什么都不做', async () => {
    const verifyRemoteBackend = vi.fn();
    const sm = { remoteBackendPending: false, verifyRemoteBackend } as unknown as SyncManager;

    await settleRemoteBackend(sm);

    expect(verifyRemoteBackend).not.toHaveBeenCalled();
  });
});
