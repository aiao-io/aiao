/**
 * @fileoverview 运行期新建分支时本插件写下的那两行（data-model.md §2.2/§2.5）。
 *
 * @remarks
 * 这是 `branch-commit-rows.ts` 自陈的**第三条入口**——另两条（新库建表、既有库 0004 迁移）
 * 各有自己的 spec。第三条曾经整条漏掉过，代价是 `createBranch()` 之后 `enable()` 在这条分支上
 * 永久失败，而 `working-tree-facade.ts` 承诺的「再调一次 `enable()` 就能补根」对它从不成立。
 *
 * 抽包前这两条断言长在 `packages/rx/src/__tests__/version/create-branch.spec.ts` 里，
 * 因为那时 `create_branch` 自己就写这两行。现在核心只负责**调**
 * {@link AiaoRxSystemContribution.writeBranchRows}（那一侧的契约——调没调、拿到的是不是同一个
 * 执行器、抛错让不让它穿出去——仍由核心那份 spec 守），**写什么**归本包。
 *
 * 所以这里直接调贡献对象上的 `writeBranchRows`，不经 `create_branch`：经过去只会把核心那一段
 * 编排再测一遍，而那段的失败模式与本文件要守的东西没有交集。
 */

import type { EntityManager, EntityType, IRepository, TransactionExecutor, TransactionExecutorFun } from '@aiao/rx';
import { AiaoRx, AiaoRxBranch, SyncType } from '@aiao/rx';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CommitBranchRef } from '../../commit/commit-branch-ref.entity.js';
import { CommitForkPoint } from '../../commit/commit-fork-point.entity.js';
import { AiaoRxPluginWorkingTree } from '../../plugin.js';
import { WorkingTreeActivationState } from '../../working-tree/working-tree-activation-state.entity.js';
import { WorkingTreeState } from '../../working-tree/working-tree-state.entity.js';
import { fakeTableRef } from '../fixtures/fake-table-ref.js';
import { createMockAdapter } from '../fixtures/test-db-setup.js';
import { applyBranchGenerationAdvance, readBranchGenerationRows } from '../working-tree/fixtures/activation-sql.js';

/** 一个挂了 mock 适配器、尚未 `init()` 的宿主。 */
function createDatabase(): AiaoRx {
  const database = new AiaoRx({
    dbName: `rx-write-branch-rows-${Math.random().toString(36).slice(2)}`,
    entities: [],
    sync: { local: { adapter: 'local' }, type: SyncType.None }
  });
  database.adapter('local', db => createMockAdapter(db));
  return database;
}

describe('writeBranchRows', () => {
  let entityManager: EntityManager;
  let contribution: AiaoRxPluginWorkingTree['system'];
  let activationRow: WorkingTreeActivationState;
  /** 单例行所在的「表」；`find()` 与那条 UPDATE 读的是同一份，缺行与 `rowsAffected: 0` 因此不会各说各的。 */
  let activationRows: WorkingTreeActivationState[];
  let activationRepository: { find: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
  let branchRepository: { find: ReturnType<typeof vi.fn> };
  /** `create_branch` 先写下的那一行分支；点名提交那一组用例改它的分叉点 */
  let branchRow: AiaoRxBranch;
  /** 分叉点表的「内容」；只有点名提交的那一支会读它 */
  let forkPoints: CommitForkPoint[];
  let saved: InstanceType<EntityType>[];
  let executor: TransactionExecutor;

  beforeEach(() => {
    const database = createDatabase();
    const plugin = new AiaoRxPluginWorkingTree(database);
    contribution = plugin.system;
    // 本插件的系统表由它贡献，`instantiate()` 要它们已经进了 `config.entities`。
    database.use(() => plugin);
    database.init();
    entityManager = database.entityManager;

    activationRow = entityManager.instantiate(WorkingTreeActivationState);
    activationRow.id = 'default';
    activationRow.activationRevision = 0;
    // 非 0 起点：从 0 起的话「发放 seq + 1」与「发放当前分支数 + 1」会给出同一个答案，
    // 而本文件正是要把这两种写法分开（见下方 ABA 那条注释）。
    activationRow.branchGenerationSeq = 3;
    activationRows = [activationRow];
    activationRepository = {
      find: vi.fn(async () => activationRows),
      update: vi.fn(async (entity: object, patch: object) => Object.assign(entity, patch))
    };

    // `create_branch` 在调贡献方**之前**就把这一行写进了同一个事务，贡献方的两条支线
    // （共享源 HEAD / 锚一个 branch_baseline）正是从它的 `parentId` / `fromChangeId` 上判的。
    // 这里给的是一条**无父**分支：本文件守的是「两行落没落下、代际怎么发」，
    // 继承什么归 `__tests__/version/switch-branch-working-tree.spec.ts`。
    branchRow = entityManager.instantiate(AiaoRxBranch);
    branchRow.id = 'feature-x';
    branchRow.activated = false;
    branchRow.activeKey = null;
    branchRow.local = true;
    branchRow.remote = false;
    branchRow.parentId = null;
    branchRow.fromChangeId = null;
    branchRepository = { find: vi.fn(async () => [branchRow]) };
    forkPoints = [];

    saved = [];
    executor = {
      id: 'probe-executor',
      state: 'active',
      // 这个替身只执行代际发放那两条语句：就地 +1，以及紧跟着把号读回来。报出去的
      // `rowsAffected` 就是它真的改动的行数——两者各说各的时，一个「行根本不在、却报命中
      // 1 行」的布景能把 `allocateBranchGeneration` 的缺行守卫整个绕过去，而下面第三条用例
      // 守的正是那道守卫。
      query: vi.fn(async (sql: string) => {
        // 先改后读：反过来的话读回来的是加法之前的数，而那个数正是 `SET seq = seq + 1`
        // 要躲开的——一条语句只会命中其中之一，所以这里的先后只是与真实顺序同向。
        const rowsAffected = applyBranchGenerationAdvance(sql, () => activationRows);
        return { rowsAffected, rows: readBranchGenerationRows(sql, () => activationRows), columns: [] };
      }),
      tableRef: fakeTableRef,
      mutations: vi.fn(async () => []),
      getRepository: (EntityClass: unknown) =>
        (EntityClass === WorkingTreeActivationState ? activationRepository
        : EntityClass === AiaoRxBranch ? branchRepository
        : EntityClass === CommitForkPoint ? { find: vi.fn(async () => forkPoints) }
        : { find: vi.fn(async () => []) }) as unknown as IRepository<EntityType>,
      saveMany: vi.fn(async (entities: InstanceType<EntityType>[]) => {
        saved.push(...entities);
        return entities;
      }),
      removeMany: vi.fn(async entities => entities),
      mergeChanges: vi.fn(async () => undefined),
      run: (fn: TransactionExecutorFun) => fn(executor)
    } as unknown as TransactionExecutor;
  });

  it('新分支同时落下 CommitBranchRef 与 WorkingTreeState', async () => {
    await contribution.writeBranchRows(entityManager, { executor, branchId: 'feature-x' });

    // 只写 rx_branch 一行，`enable()` 里的 readCommitBranchRef 就会在这条分支上抛错，
    // 整条一次性初始化迁移回滚——而 facade 承诺的「再调一次 enable() 补根」永远失效。
    const ref = saved.find(row => row instanceof CommitBranchRef) as CommitBranchRef | undefined;
    const state = saved.find(row => row instanceof WorkingTreeState) as WorkingTreeState | undefined;
    expect({
      refId: ref?.id,
      branchId: ref?.branchId,
      headCommitId: ref?.headCommitId,
      headRevision: ref?.headRevision,
      status: ref?.status,
      corruptedAt: ref?.corruptedAt
    }).toEqual({
      refId: 'feature-x',
      branchId: 'feature-x',
      // `null` 是「还没有根」而不是「空历史」：伪造一个根等于宣称这条分支已初始化过，
      // `enable()` 会据此跳过它，于是它永远拿不到 baseline。
      headCommitId: null,
      headRevision: 0,
      status: 'ok',
      corruptedAt: null
    });
    expect({
      stateId: state?.id,
      branchId: state?.branchId,
      baseHeadCommitId: state?.baseHeadCommitId,
      workingTreeRevision: state?.workingTreeRevision,
      entryCount: state?.entryCount
    }).toEqual({
      stateId: 'feature-x',
      branchId: 'feature-x',
      baseHeadCommitId: null,
      workingTreeRevision: 0,
      entryCount: 0
    });
  });

  it('代际取自 branchGenerationSeq + 1，并写回单调源', async () => {
    await contribution.writeBranchRows(entityManager, { executor, branchId: 'feature-x' });

    // 代际必须全局单调不复用：复用会让持旧 (branchId, headRevision) 的调用方误中新分支（ABA），
    // 而幂等键正是拿它盖住 database 与 branch 两维的。「当前分支数 + 1」是最自然的写法，
    // 也正是删过分支之后会复用旧号的那一种。
    const ref = saved.find(row => row instanceof CommitBranchRef) as CommitBranchRef | undefined;
    expect(ref?.generation).toBe(4);
    // 写回与取号必须同属这一个事务，而且那一步加法得由库来做：读出来加一再写回去的话，
    // 两条并发的 create branch 会读到同一个当前值、写下同一个新号（`activation-state.ts`）。
    // 所以既要看到单调源真的前进了，也要看到它不是经 ORM 前进的。
    expect(activationRow.branchGenerationSeq).toBe(4);
    expect(activationRepository.update).not.toHaveBeenCalled();
  });

  describe('点名源提交（从提交建分支，US-314）', () => {
    const forkPointRow = (overrides: Partial<CommitForkPoint> = {}): CommitForkPoint => {
      const row = entityManager.instantiate(CommitForkPoint);
      Object.assign(row, {
        id: 'commit-1',
        branchId: 'main',
        changeId: 7,
        revertedCount: 0,
        maxRevertChangeId: null,
        ...overrides
      });
      return row;
    };
    const createFromCommit = () =>
      contribution.writeBranchRows(entityManager, { executor, branchId: 'feature-x', fromCommitId: 'commit-1' });

    // `create_branch` 照那个提交记下的分叉点写分支行：在 main 的变更 7 处分出去
    beforeEach(() => {
      branchRow.parentId = 'main';
      branchRow.fromChangeId = 7;
    });

    it('HEAD 就是那个提交、工作树为空：不写提交，也不复制条目', async () => {
      forkPoints = [forkPointRow()];

      await createFromCommit();

      const ref = saved.find(row => row instanceof CommitBranchRef) as CommitBranchRef | undefined;
      const state = saved.find(row => row instanceof WorkingTreeState) as WorkingTreeState | undefined;
      expect({ head: ref?.headCommitId, headRevision: ref?.headRevision, generation: ref?.generation }).toEqual({
        head: 'commit-1',
        headRevision: 0,
        generation: 4
      });
      expect({
        base: state?.baseHeadCommitId,
        revision: state?.workingTreeRevision,
        entryCount: state?.entryCount
      }).toEqual({ base: 'commit-1', revision: 0, entryCount: 0 });
      expect(saved.filter(row => !(row instanceof CommitBranchRef) && !(row instanceof WorkingTreeState))).toEqual([]);
    });

    it('点名的提交没有分叉点记录：抛错，一行都不写', async () => {
      await expect(createFromCommit()).rejects.toThrow('commit-1');
      expect(saved).toEqual([]);
    });

    // HEAD 指着一个提交、数据却来自另一处分叉点：切过去读到的与它的历史对不上
    it('分支行上的分叉点与那个提交记下的对不上：抛错，一行都不写', async () => {
      forkPoints = [forkPointRow({ changeId: 8 })];

      await expect(createFromCommit()).rejects.toThrow('不符');
      expect(saved).toEqual([]);
    });
  });

  it('激活态行缺失时抛错，不凭空补一行', async () => {
    activationRows.length = 0;

    // 补一行的话 `branchGenerationSeq` 只能从 0 起，于是这条新分支与既有分支撞号——
    // 而撞号的两条分支在形状上分辨不出来，要到幂等键失效时才显形。
    await expect(contribution.writeBranchRows(entityManager, { executor, branchId: 'feature-x' })).rejects.toThrow();
    expect(saved).toEqual([]);
  });
});
