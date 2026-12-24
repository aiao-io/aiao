/**
 * @fileoverview 只有同步记录的本地库替身
 *
 * @remarks
 * 核心判断「这个仓库能不能拉」要读当前分支与同步记录。这里只替换本地库，判断走核心的真实代码。
 * 不用 `vi.mock('@aiao/rx')` 替换判断函数：浏览器模式下整包替换偶尔拦不住（2026-12-24 的 main 就红过一次），
 * 而且替身自己写的原因文字会和核心的对不上。
 */
import { AiaoRxBranch, AiaoRxSync, MAIN_BRANCH_ID, type RuleGroup, WorktreeTableSet } from '@aiao/rx';
import { of } from 'rxjs';

/**
 * 给 `AiaoRx` 替身补上读同步记录要用的两个成员
 *
 * @param disabled - 同步关着的仓库键（`namespace:entity`）；其余仓库还没有同步记录，按懒创建口径视为开着
 */
export const localSyncRecords = (disabled: ReadonlySet<string> = new Set()) => {
  const branches = { find: async () => [{ id: MAIN_BRANCH_ID }] };
  const records = {
    find: async ({ where }: { where: RuleGroup<AiaoRxSync> }) => {
      const id = String((where.rules[0] as { value: unknown }).value);
      return disabled.has(id.slice(0, id.lastIndexOf(':'))) ? [{ id, enabled: false }] : [];
    }
  };
  const repositories = new Map<unknown, unknown>([
    [AiaoRxBranch, branches],
    [AiaoRxSync, records]
  ]);
  return {
    worktreeTableSet: WorktreeTableSet.MAIN,
    localAdapter$: of({ getRepository: (EntityType: unknown) => repositories.get(EntityType) })
  };
};
