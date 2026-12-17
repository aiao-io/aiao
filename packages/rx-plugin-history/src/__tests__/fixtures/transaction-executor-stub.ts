import type { EntityType, SwitchBranchOptions, TransactionExecutor } from '@aiao/rx';
import { getEntityMetadata, quoteSqlIdentifier, WorktreeTableSet } from '@aiao/rx';
import { vi } from 'vitest';

/**
 * 能提供仓库的东西 —— 通常就是被测用例里的 mock 适配器。
 */
interface RepositoryHost {
  getRepository(EntityType: EntityType): unknown;
  /** 宽松签名：被测用例里的 `vi.fn()` 替身类型各异，收紧只会逼出一堆无意义的强转。 */
  mergeChanges?: (...args: never[]) => unknown;
  /**
   * 宿主自己的批量删除。给了就转发过去 ——
   * 被测代码从 `adapter.removeMany()` 改成 `executor.removeMany()` 之后，
   * 那些断言 `mockAdapter.removeMany` 收到什么的用例仍然测的是同一件事。
   */
  removeMany?: (entities: never[]) => unknown;
  /** 同 {@link RepositoryHost.removeMany}。 */
  saveMany?: (entities: never[]) => unknown;
}

/**
 * 为测试替身构造一个 {@link TransactionExecutor} 替身。
 *
 * @param host - 提供仓库与 `mergeChanges` 的宿主（一般是 mock 适配器）
 *
 * @remarks
 * C2 起事务回调收到的是 executor 而非零参/裸 client。测试里常见的
 * `transaction: vi.fn(async fn => fn())` 会让被测代码拿到 `undefined`，
 * 于是在 `executor.getRepository(...)` 处炸成 `Cannot read properties of undefined`。
 *
 * 这个替身把 `getRepository` / `mergeChanges` 转发回宿主，因此既有那些
 * 「打桩 adapter.getRepository / adapter.mergeChanges 再断言事务内读写」的用例语义保持不变 ——
 * 它只补上事务身份这一层，不改变可观测行为。
 *
 * @example
 * ```ts
 * const adapter = { getRepository: vi.fn(), mergeChanges: vi.fn() };
 * const transaction = vi.fn(async (fn: (executor: TransactionExecutor) => Promise<unknown>) =>
 *   fn(createTransactionExecutorStub(adapter))
 * );
 * ```
 */
export const createTransactionExecutorStub = (host: RepositoryHost): TransactionExecutor => {
  const executor = {
    id: 'test-executor',
    state: 'active',
    tableSet: WorktreeTableSet.MAIN,
    query: vi.fn(async () => ({ rowsAffected: 0, rows: [], columns: [] })),
    // 只把逻辑表名加引号，不冒充任何后端的物理命名——挑一种模仿会让单测看起来在验物理
    // 命名，实则只在验这份替身自己。物理命名由各适配器的共享契约套件在真库上验。
    tableRef: (EntityType: EntityType) => quoteSqlIdentifier(getEntityMetadata(EntityType).tableName),
    mutations: vi.fn(async () => []),
    saveMany: vi.fn(async (entities: unknown[]) => {
      await host.saveMany?.(entities as never[]);
      return entities;
    }),
    removeMany: vi.fn(async (entities: unknown[]) => {
      await host.removeMany?.(entities as never[]);
      return entities;
    }),
    getRepository: (EntityType: EntityType) => host.getRepository(EntityType),
    mergeChanges: vi.fn(async (...args: never[]) => {
      await host.mergeChanges?.(...args);
    }),
    run: (fun: (inner: TransactionExecutor) => Promise<unknown>) => fun(executor as TransactionExecutor)
  };
  return executor as unknown as TransactionExecutor;
};

/**
 * 直接构造一个「执行回调并把 executor 替身传进去」的 `transaction` 替身。
 *
 * @param host - 提供仓库与 `mergeChanges` 的宿主
 */
export const createTransactionStub = (host: RepositoryHost) =>
  vi.fn(async (fun: (executor: TransactionExecutor) => Promise<unknown>) => fun(createTransactionExecutorStub(host)));

/**
 * 一个**守契约**的假 `adapter.switchBranch` 实现。
 *
 * @param host - 提供仓库的宿主（一般是 mock 适配器）
 * @param onSwitch - `prepare` 通过之后要顺带做的事，比如把分支的 `activated` 挪过去
 *
 * @remarks
 * 真适配器必须在解析出目标分支之后、动第一行之前 await `options.prepare`
 * （见 `rx-adapter.ts` › `SwitchBranchOptions.prepare`）。假适配器不调的话，每一条切换用例
 * 都会在一个「前置校验被悄悄跳过」的世界里通过——而 `VersionManager.switchBranch` 现在会当场
 * 拒绝这种适配器，于是那些用例只会以一条与被测行为无关的错误挂掉。
 *
 * @example
 * ```ts
 * switchBranch: vi.fn(createSwitchBranchStub({ getRepository }));
 * ```
 */
export const createSwitchBranchStub =
  (host: RepositoryHost, onSwitch?: (branchId: string) => void | Promise<void>) =>
  async ({ branchId, prepare }: SwitchBranchOptions): Promise<void> => {
    // `branchId` 省略表示「作用于当前激活分支」，由真适配器在事务内解析。这份替身没有库可查，
    // 所以只服务显式传分支的调用点；省略分支的用例自己写实现，别让替身编一个出来。
    if (branchId === undefined) throw new Error('createSwitchBranchStub 只服务显式传 branchId 的调用点');
    await prepare({ executor: createTransactionExecutorStub(host), targetBranchId: branchId });
    await onSwitch?.(branchId);
  };
