import type { AiaoRxAdapterRemoteBase, RemoteChange } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import { pullAncestorBranchChanges } from '../pull-ancestor-changes.js';
import { createRacingBranchLog } from './fixtures/racing-branch-log.js';

const changeOf = (id: number, branchId: string): RemoteChange => ({
  id,
  namespace: 'public',
  entity: 'Note',
  entityId: `note-${id}`,
  branchId,
  type: 'UPDATE',
  patch: { title: `v${id}` },
  inversePatch: null,
  createdAt: new Date(id),
  updatedAt: new Date(id)
});

type BranchRead = (sinceId: number, limit: number, branchId: string | undefined) => Promise<RemoteChange[]>;

/** 只有 `pullChanges` 的远端替身，记下每次请求的分支与游标 */
const createRemote = (read: BranchRead) => {
  const requests: [branchId: string | undefined, sinceId: number][] = [];
  const pullChanges = vi.fn(
    async (sinceId: number, limit = 1000, _repositories?: string[], _filter?: unknown, branchId?: string) => {
      requests.push([branchId, sinceId]);
      return read(sinceId, limit, branchId);
    }
  );
  return { remote: { pullChanges } as unknown as AiaoRxAdapterRemoteBase, requests };
};

const pull = (remote: AiaoRxAdapterRemoteBase, branchIds: readonly string[], sinceId = 0, limit = 1000) =>
  pullAncestorBranchChanges(remote, { namespace: 'public', entity: 'Note', sinceId, limit }, branchIds);

const idsOf = (changes: readonly RemoteChange[]): number[] => changes.map(change => change.id);

/** 没有人同时提交的远端：每次读到的都是同一份日志 */
const quietLog =
  (log: readonly RemoteChange[]): BranchRead =>
  async (sinceId, limit, branchId) =>
    log.filter(change => change.branchId === branchId && change.id > sinceId).slice(0, limit);

describe('pullAncestorBranchChanges 的各条分支不在同一个快照里', () => {
  it('main 读完之后别人先后提交了 main 的 101 与 feature 的 102：交回的最大 id 之前一条都不缺', async () => {
    const { read } = createRacingBranchLog({
      firstBranch: 'main',
      late: [changeOf(101, 'main'), changeOf(102, 'feature')]
    });
    const { remote } = createRemote(read);

    expect(idsOf(await pull(remote, ['feature', 'main'], 100))).toEqual([101, 102]);
  });

  it('补读看到的更晚的提交不带进这一页：别的分支没有读到那么远，留给下一次从水位线接着拉', async () => {
    const log = [changeOf(1, 'feature')];
    const { remote } = createRemote(async (sinceId, limit, branchId) => {
      const rows = await quietLog(log)(sinceId, limit, branchId);
      // main 第一次读完之后，别人先后提交了 feature 的 2 与 main 的 3
      if (branchId === 'main' && log.length === 1) log.push(changeOf(2, 'feature'), changeOf(3, 'main'));
      return rows;
    });

    const first = await pull(remote, ['feature', 'main']);
    const second = await pull(remote, ['feature', 'main'], first.at(-1)?.id);

    expect([idsOf(first), idsOf(second)]).toEqual([[1], [2, 3]]);
  });

  it('补读把这一页撑过 limit 时照旧截断，截掉的留给下一页', async () => {
    const { read } = createRacingBranchLog({
      firstBranch: 'main',
      late: [changeOf(1, 'main'), changeOf(2, 'main'), changeOf(3, 'feature')]
    });
    const { remote } = createRemote(read);

    const first = await pull(remote, ['feature', 'main'], 0, 2);
    const second = await pull(remote, ['feature', 'main'], first.at(-1)?.id, 2);

    expect([idsOf(first), idsOf(second)]).toEqual([[1, 2], [3]]);
  });

  describe('请求数', () => {
    it('只有一条分支时只发一次请求', async () => {
      const { remote, requests } = createRemote(quietLog([changeOf(1, 'main')]));

      expect(idsOf(await pull(remote, ['main']))).toEqual([1]);
      expect(requests).toEqual([['main', 0]]);
    });

    it('没有新变更时每条分支一次请求，不补读', async () => {
      const { remote, requests } = createRemote(quietLog([changeOf(1, 'main'), changeOf(2, 'feature')]));

      expect(await pull(remote, ['feature', 'main'], 2)).toEqual([]);
      expect(requests).toEqual([
        ['feature', 2],
        ['main', 2]
      ]);
    });

    it('只补读没有读到页尾的分支，从它自己读到的地方接着读', async () => {
      const { remote, requests } = createRemote(
        quietLog([changeOf(1, 'root'), changeOf(2, 'main'), changeOf(3, 'feature')])
      );

      expect(idsOf(await pull(remote, ['feature', 'main', 'root']))).toEqual([1, 2, 3]);
      expect(requests).toEqual([
        ['feature', 0],
        ['main', 0],
        ['root', 0],
        ['main', 2],
        ['root', 1]
      ]);
    });

    it('一条分支自己就占满这一页时，页尾之后的部分不用补读', async () => {
      const { remote, requests } = createRemote(
        quietLog([changeOf(1, 'main'), changeOf(2, 'main'), changeOf(3, 'main'), changeOf(4, 'feature')])
      );

      expect(idsOf(await pull(remote, ['feature', 'main'], 0, 2))).toEqual([1, 2]);
      expect(requests).toEqual([
        ['feature', 0],
        ['main', 0]
      ]);
    });
  });

  /**
   * 穷举：3 条分支、4 条变更的全部归属，乘以这些变更在前 6 次读取之间的全部提交时机，乘以三种页长。
   * 按调用方的口径逐页推进水位线，直到远端排空。
   */
  it('任意提交时机下，逐页推进水位线都不漏、不重、不乱序，且每次拉取的请求数有上限', async () => {
    const branchIds = ['feature', 'main', 'root'];
    const total = 4;
    const problems: string[] = [];

    /** 把 `rest` 条提交分到 `slots` 次读取之前的全部分法 */
    const schedulesOf = (rest: number, slots: number): number[][] =>
      slots === 0 ?
        [[]]
      : Array.from({ length: rest + 1 }, (_, count) => count).flatMap(count =>
          schedulesOf(rest - count, slots - 1).map(tail => [count, ...tail])
        );
    const schedules = schedulesOf(total, 6);

    const drain = async (owners: readonly string[], schedule: readonly number[], limit: number) => {
      const label = `${owners.join(',')} | ${schedule.join('')} | limit ${limit}`;
      const pending = owners.map((branchId, index) => changeOf(index + 1, branchId));
      const log: RemoteChange[] = [];
      let reads = 0;
      const { remote, requests } = createRemote(async (sinceId, size, branchId) => {
        // 剧本之外的读取之前全部提交完，保证最后排得空
        log.push(...pending.splice(0, schedule[reads++] ?? pending.length));
        return quietLog(log)(sinceId, size, branchId);
      });

      const consumed: number[] = [];
      for (let round = 0; round < 40 && (consumed.length < total || pending.length > 0); round++) {
        const committedBefore = log.length;
        const requestsBefore = requests.length;
        const page = idsOf(await pull(remote, branchIds, consumed.at(-1) ?? 0, limit));
        consumed.push(...page);
        if (requests.length - requestsBefore > 2 * branchIds.length - 1) problems.push(`${label}：请求太多`);
        // 不满一页就是告诉调用方「拉完了」：至少要覆盖拉取开始之前已提交的
        if (page.length < limit && consumed.length < committedBefore) problems.push(`${label}：没拉完却报拉完`);
      }
      if (consumed.join() !== '1,2,3,4') problems.push(`${label}：得到 ${consumed.join()}`);
    };

    for (let assignment = 0; assignment < branchIds.length ** total; assignment++) {
      const owners = Array.from(
        { length: total },
        (_, index) => branchIds[Math.floor(assignment / branchIds.length ** index) % branchIds.length]
      );
      for (const schedule of schedules) for (const limit of [1, 2, 5]) await drain(owners, schedule, limit);
    }

    expect(schedules).toHaveLength(210);
    expect(problems.slice(0, 5)).toEqual([]);
  }, 60_000);
});
