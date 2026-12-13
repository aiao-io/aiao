/**
 * @fileoverview 给内存库装上「写入前置条件」能力（US-547 组件用例）。
 *
 * 内存适配器没有工作树表，装不上真实的捕获运行时。这里只替两样东西：
 *
 * - 预期分支：一枚可切换的令牌（`switchBranch` 换分支、`switchAway` 切走再切回），`workingTree.status()` 读它；
 * - 捕获钩子的 `assertWritePreconditions`：令牌对不上抛能力插件真实的 `StaleActiveBranchError`；
 *   记录基线交给能力插件真实的 `assertWorkingTreeWritePreconditions` 在内存表上判。
 *
 * 核心写入口（带前置条件时开事务、先核对再写）与表单的判定都是真实代码；三端各一份同口径副本。
 *
 * @internal 仅测试使用
 */
import type { EntityType, RxDB, TransactionExecutor, WorkingTreeWritePreconditionCheck } from '@aiao/rxdb';
import { assertWorkingTreeWritePreconditions, StaleActiveBranchError } from '@aiao/rxdb-plugin-working-tree';
import { firstValueFrom } from 'rxjs';
import { vi } from 'vitest';
import type { InMemoryRxDBAdapter } from './in-memory-rxdb';

/** 测试操纵的工作树现场 */
export interface FakeWritePreconditions {
  /** 库切到另一条分支（激活次数 +1） */
  switchBranch(branchId: string): void;
  /** 甲 → 乙 → 甲：分支标识不变，激活次数 +2 */
  switchAwayAndBack(): void;
  /** 另一个标签页直接改了库里这一行（不经本标签页的实体） */
  otherTabWrites(EntityType: EntityType, id: string, patch: Record<string, unknown>): Promise<void>;
  /** 库里这一行此刻的值 */
  rowOf(EntityType: EntityType, id: string): Promise<Record<string, unknown> | undefined>;
}

/**
 * 给已连接的内存库装上写入前置条件能力
 *
 * @param rxdb - `createInMemoryRxdb()` 造出、已连接的库
 * @param branchId - 起始分支
 */
export const enableFakeWritePreconditions = (rxdb: RxDB, branchId = 'main'): FakeWritePreconditions => {
  const token = { branchId, activationRevision: 1 };
  const hook = {
    assertWritePreconditions: async (executor: TransactionExecutor, check: WorkingTreeWritePreconditionCheck) => {
      const expected = check.expectedBranch;
      const sameBranch = expected?.branchId === null || expected?.branchId === token.branchId;
      if (expected && !(sameBranch && expected.activationRevision === token.activationRevision)) {
        throw new StaleActiveBranchError(expected, { ...token });
      }
      await assertWorkingTreeWritePreconditions(executor, { ...check, expectedBranch: undefined });
    }
  };
  vi.spyOn(rxdb, 'workingTreeCaptureHook', 'get').mockReturnValue(hook as never);
  Object.defineProperty(rxdb, 'workingTree', {
    configurable: true,
    value: { status: async () => ({ ...token, entryCount: 0 }) }
  });
  const table = async (EntityType: EntityType) =>
    ((await firstValueFrom(rxdb.localAdapter$)) as unknown as InMemoryRxDBAdapter).tableFor(EntityType);
  return {
    switchBranch(next) {
      token.branchId = next;
      token.activationRevision += 1;
    },
    switchAwayAndBack() {
      token.activationRevision += 2;
    },
    async otherTabWrites(EntityType, id, patch) {
      const row = (await table(EntityType)).get(id);
      if (!row) throw new Error(`内存表里没有 ${id}`);
      Object.assign(row, patch);
    },
    async rowOf(EntityType, id) {
      const row = (await table(EntityType)).get(id);
      return row ? { ...row } : undefined;
    }
  };
};
