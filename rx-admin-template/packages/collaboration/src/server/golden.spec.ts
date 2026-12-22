import { describe, expect, it } from 'vitest';
import { uuidv7 } from '../commit.js';
import { AdminTestStack } from './admin-stack.testing.js';
import {
  historyAdmin,
  historySchema,
  replayHistory,
  type HistoryDriver,
  type HistoryStats
} from './history.testing.js';

/** 内存里的整套服务端上的驱动：推送、预览与合并经平台的命令入口，与 PostgreSQL 集成用例共用同一套随机历史与全量快照对照。 */
function stackDriver(workspace: AdminTestStack): HistoryDriver {
  let serial = 0;
  const env = () => ({ now: Date.now(), id: () => uuidv7() });
  return {
    run: command => workspace.run(historyAdmin, { ...command, operationId: `operation-${++serial}` } as never, env()),
    summary: () => workspace.summary(historyAdmin),
    records: () => workspace.records(historyAdmin),
    commit: id => workspace.commit(historyAdmin, id),
    candidate: id => workspace.candidate(historyAdmin, id),
    history: query => workspace.history(historyAdmin, query),
    mergesCarriedSquashed: false
  };
}

describe('candidates and commit content against the full-snapshot algorithm', () => {
  const totals: HistoryStats = { commits: 0, merges: 0, conflicts: 0, resolved: 0, forks: 0, checks: 0 };
  const seeds = Array.from({ length: 40 }, (_, index) => index + 1);
  /** 跑完全程的种子：覆盖率只对全部种子都跑完的总数有意义。 */
  const completed: number[] = [];
  it.each(seeds)(
    'random history, seed %i: candidates, shared records and every commit equal the snapshots',
    async seed => {
      const workspace = AdminTestStack.create(
        {
          teamId: 'team',
          appId: 'assets',
          name: 'Team',
          bootstrapKey: 'seed',
          admin: historyAdmin,
          schema: historySchema
        },
        { now: Date.now(), id: () => uuidv7() }
      );
      const stats = await replayHistory(seed, stackDriver(workspace));
      for (const key of Object.keys(totals) as (keyof HistoryStats)[]) totals[key] += stats[key];
      completed.push(seed);
    }
  );
  it('the replayed histories cover merges, resolved conflicts, failed checks, forks and long shared chains', () => {
    // 有种子失败或被过滤掉时总数不完整，覆盖率断言不能照常通过、掩盖回归
    expect(
      [...completed].sort((a, b) => a - b),
      'every seed must replay before coverage is judged'
    ).toEqual(seeds);
    expect(totals.merges).toBeGreaterThan(40);
    expect(totals.conflicts).toBeGreaterThan(5);
    expect(totals.resolved).toBeGreaterThan(3);
    expect(totals.checks).toBeGreaterThan(3);
    expect(totals.forks).toBeGreaterThan(5);
    expect(totals.commits).toBeGreaterThan(300);
  });
});
