import { describe, expect, it } from 'vitest';
import { logs_every_cascade, RECORDED_CASCADES_SUFFIX, type ReplayedRange } from '../logged-cascades.js';
import { compute_switch_branch_actions, type SwitchBranchActionReaders } from '../switch-branch-actions.js';
import { MemoryBranchHistory } from './fixtures/memory-branch-history.js';

/** main 上两行；从它分出 feature，在上面各改一次。当前激活的是 main */
const forked = (): MemoryBranchHistory => {
  const history = new MemoryBranchHistory();
  history.insert('main', 'a', { code: 'A' });
  history.insert('main', 'b', { code: 'B' });
  history.branch('feature', 'main');
  history.update('feature', 'a', { code: 'X' });
  history.update('feature', 'b', { code: 'Y' });
  return history;
};

const switchTo = async (history: MemoryBranchHistory, branchId: string): Promise<boolean | undefined> =>
  (await compute_switch_branch_actions(history.readers(), branchId)).includesCascades;

describe('切分支：级联改动记齐了没有', () => {
  it('没拉取过、没撤销过：记齐了，去和回都是', async () => {
    const history = forked();
    expect(await switchTo(history, 'feature')).toBe(true);
    history.activate('feature');
    expect(await switchTo(history, 'main')).toBe(true);
  });

  it('只有一条变更，没有谁带动谁：不查同步记录', async () => {
    const history = new MemoryBranchHistory();
    history.insert('main', 'a', { code: 'A' });
    history.branch('feature', 'main');
    history.update('feature', 'a', { code: 'X' });
    const readers: SwitchBranchActionReaders = {
      ...history.readers(),
      syncRepository: { find: () => Promise.reject(new Error('不该查')) }
    };
    expect((await compute_switch_branch_actions(readers, 'feature')).includesCascades).toBe(false);
  });

  it('这一段开始之后拉取过：没记齐；在它之前拉取的不算', async () => {
    const history = new MemoryBranchHistory();
    history.insert('main', 'a', { code: 'A' });
    history.pull();
    history.branch('feature', 'main');
    history.update('feature', 'a', { code: 'X' });
    history.update('feature', 'a', { code: 'Y' });
    expect(await switchTo(history, 'feature')).toBe(true);
    history.pull();
    expect(await switchTo(history, 'feature')).toBe(false);
  });

  it('推送被拒绝过，被拒的行照远端改回来不记日志：没记齐', async () => {
    const history = forked();
    history.reject(3);
    expect(await switchTo(history, 'feature')).toBe(false);
  });

  it.each([
    ['要走到的那条', 'feature'],
    ['要离开的那条', 'main']
  ])('%s分支上撤销过：被带动的那几条可能还留着，没记齐', async (_title, branchId) => {
    const history = forked();
    const undone = history.update(branchId, 'a', { code: 'Z' });
    history.update(branchId, 'b', { code: 'W' });
    expect(await switchTo(history, 'feature')).toBe(true);
    history.revert(undone);
    expect(await switchTo(history, 'feature')).toBe(false);
  });

  it('分叉之前撤销过的不在这一段里：不影响', async () => {
    const history = new MemoryBranchHistory();
    history.insert('main', 'a', { code: 'A' });
    history.revert(history.update('main', 'a', { code: 'Z' }));
    history.insert('main', 'b', { code: 'B' });
    history.branch('feature', 'main');
    history.update('feature', 'a', { code: 'X' });
    history.update('feature', 'b', { code: 'Y' });
    expect(await switchTo(history, 'feature')).toBe(true);
  });

  it('导入到没有激活的分支的，不是触发器写下的：没记齐', async () => {
    const history = forked();
    history.importInsert('feature', 'c', { code: 'C' });
    expect(await switchTo(history, 'feature')).toBe(false);
  });

  it.each([
    ['导入时证明过记齐了的', RECORDED_CASCADES_SUFFIX, true],
    ['在别的检出位里改的：那套表收不到主库后来的拉取', 'wt_a1', false]
  ])('%s：%s', async (_title, suffix, isRecorded) => {
    const history = forked();
    history.importInsert('feature', 'c', { code: 'C' }, suffix);
    expect(await switchTo(history, 'feature')).toBe(isRecorded);
  });
});

describe('撤销与重做：级联改动记齐了没有', () => {
  /** 撤销或重做编号在 `ids` 里的那几条 */
  const undoOf = async (history: MemoryBranchHistory, ids: readonly number[]): Promise<boolean> => {
    const { changeRepository, syncRepository } = history.readers();
    const every = await changeRepository.find({ where: { combinator: 'and', rules: [] } });
    const changes = every.filter(({ id }) => ids.includes(id));
    const range: ReplayedRange = { branchId: 'main', fromId: Math.min(...ids), stray: 'active' };
    return logs_every_cascade({ changeRepository, syncRepository }, { changes, ranges: [range] });
  };

  it('后面没有别的改动，或都撤销掉了：记齐了', async () => {
    const history = new MemoryBranchHistory();
    const ids = [history.insert('main', 'a', { code: 'A' }), history.insert('main', 'b', { code: 'B' })];
    expect(await undoOf(history, ids)).toBe(true);
    history.revert(history.update('main', 'a', { code: 'X' }));
    expect(await undoOf(history, ids)).toBe(true);
  });

  it('后面还有生效的改动，或拉取过：没记齐', async () => {
    const history = new MemoryBranchHistory();
    const ids = [history.insert('main', 'a', { code: 'A' }), history.insert('main', 'b', { code: 'B' })];
    history.update('main', 'a', { code: 'X' });
    expect(await undoOf(history, ids)).toBe(false);

    const pulled = new MemoryBranchHistory();
    const pair = [pulled.insert('main', 'a', { code: 'A' }), pulled.insert('main', 'b', { code: 'B' })];
    pulled.pull();
    expect(await undoOf(pulled, pair)).toBe(false);
  });
});
