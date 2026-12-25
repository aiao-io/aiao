/**
 * @fileoverview 被远端拒绝的变更不参与重放：切换、对比、合并、合并预览同一口径。
 *
 * @remarks
 * 被拒的那条还留在变更日志里，推送一侧只标记它、把本机的业务行对齐成远端的样子。这里用一张内存表代表业务表：
 * 切换算出来的增删改真的落在它上面，再与夹具重放出来的「不算被拒」的状态逐行比。
 *
 * 两种「本机没有对齐」的情形单独有用例：别的分支上还有同一行没推的改动时，推送一侧只标记、不动本机的行。
 */
import { parseAiaoRxChangeKey } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { compare_branches, preview_merge } from '../branch-compare.js';
import { get_current_branch_last_change } from '../create-branch.js';
import { find_source_changes, squash_source_changes } from '../merge-branch.js';
import { compute_switch_branch_actions, get_branch_max_change } from '../switch-branch-actions.js';
import { MemoryBranchHistory, type MemoryRow } from './fixtures/memory-branch-history.js';

/** 业务表：停在哪条分支上，现在有哪些行 */
class Checkout {
  readonly #history: MemoryBranchHistory;
  #branchId: string;
  readonly rows: Map<string, MemoryRow>;

  /** 打开时表里的样子就是 `branchId` 此刻的状态；之后被拒的、拉下来的由用例自己改 `rows` */
  constructor(history: MemoryBranchHistory, branchId = 'main') {
    this.#history = history;
    this.#branchId = branchId;
    this.rows = history.stateOf(branchId);
  }

  async switchTo(branchId: string): Promise<void> {
    const actions = await compute_switch_branch_actions(this.#history.readers(), branchId, this.#branchId);
    const idOf = (key: string): string => String(parseAiaoRxChangeKey(key)[2]);
    for (const key of actions.deletes.keys()) this.rows.delete(idOf(key));
    for (const [key, { patch }] of actions.inserts) this.rows.set(idOf(key), { ...patch });
    for (const [key, { patch }] of actions.updates) {
      const row = this.rows.get(idOf(key));
      if (row) Object.assign(row, patch);
    }
    this.#branchId = branchId;
  }

  /** 与「不算被拒」的状态逐行相同 */
  expectAt(branchId: string): void {
    expect(this.rows).toEqual(this.#history.stateOf(branchId));
  }
}

/** `main` 上有 a、b 两行，从那里分出 `feature` */
const forked = (): MemoryBranchHistory => {
  const history = new MemoryBranchHistory();
  history.insert('main', 'a', { title: 'A', note: '甲' });
  history.insert('main', 'b', { title: 'B', note: '乙' });
  history.branch('feature', 'main');
  return history;
};

describe('切走再切回：被拒的不再出现', () => {
  it('新建、修改、删除各被拒一条', async () => {
    const history = forked();
    history.reject(
      history.insert('main', 'c', { title: 'C', note: '丙' }),
      history.update('main', 'a', { title: 'A2' }),
      history.delete('main', 'b')
    );
    const checkout = new Checkout(history);
    await checkout.switchTo('feature');
    checkout.expectAt('feature');
    await checkout.switchTo('main');
    checkout.expectAt('main');
    expect(checkout.rows).toEqual(
      new Map([
        ['a', { title: 'A', note: '甲' }],
        ['b', { title: 'B', note: '乙' }]
      ])
    );
  });

  it('对齐之后又拉到别人改的值：切走切回都不动它', async () => {
    const history = forked();
    history.reject(history.update('main', 'a', { title: 'A2' }));
    const checkout = new Checkout(history);
    checkout.rows.get('a')!['title'] = '别人改的';
    await checkout.switchTo('feature');
    expect(checkout.rows.get('a')).toEqual({ title: '别人改的', note: '甲' });
    await checkout.switchTo('main');
    expect(checkout.rows.get('a')).toEqual({ title: '别人改的', note: '甲' });
  });

  it('停在子分支上时父分支的变更被拒：切回父分支不重放它', async () => {
    const history = forked();
    const refused = history.update('main', 'a', { title: 'A2' });
    const checkout = new Checkout(history, 'feature');
    history.reject(refused);
    await checkout.switchTo('main');
    checkout.expectAt('main');
  });

  it('旧版本建的分支，分叉点就是被拒的那条', async () => {
    const history = forked();
    const refused = history.update('main', 'a', { title: 'A2' });
    history.branch('later', 'main', refused);
    history.reject(refused);
    const checkout = new Checkout(history);
    await checkout.switchTo('later');
    checkout.expectAt('later');
    await checkout.switchTo('main');
    checkout.expectAt('main');
  });
});

describe('同一行后来还有改动：不把被拒的值带回来', () => {
  it('后来那条记下的旧值是被拒的值', async () => {
    const history = forked();
    const refused = history.update('main', 'a', { title: 'A2' });
    history.update('main', 'a', { title: 'A3' });
    history.reject(refused);
    const checkout = new Checkout(history);
    await checkout.switchTo('feature');
    checkout.expectAt('feature');
    await checkout.switchTo('main');
    checkout.expectAt('main');
  });

  it('连着几条被拒：退到最早那条之前的值', async () => {
    const history = forked();
    const refused = [
      history.update('main', 'a', { title: 'A2' }),
      history.update('main', 'a', { title: 'A3', note: '甲3' }),
      history.update('main', 'a', { title: 'A4' })
    ];
    history.update('main', 'a', { title: 'A5', note: '甲5' });
    history.reject(...refused);
    const checkout = new Checkout(history);
    await checkout.switchTo('feature');
    checkout.expectAt('feature');
  });

  it('被拒之后拉到别人改的同一个值，再改：旧值是真的，不改正', async () => {
    const history = forked();
    history.reject(history.update('main', 'a', { title: 'A2' }));
    // 拉下来的不进变更日志，后来这条记下的旧值就是拉到的那个
    history.update('main', 'a', { title: 'A3' }, { title: 'A2' });
    const checkout = new Checkout(history);
    await checkout.switchTo('feature');
    expect(checkout.rows.get('a')).toEqual({ title: 'A2', note: '甲' });
  });

  it('后来把这一行删了：退回时整行都没有被拒的值', async () => {
    const history = forked();
    const refused = history.update('main', 'a', { title: 'A2' });
    history.delete('main', 'a');
    history.reject(refused);
    const checkout = new Checkout(history);
    await checkout.switchTo('feature');
    checkout.expectAt('feature');
  });

  it('删除被拒，后来用原来的 id 重建了：退回重建之前的那一行', async () => {
    const history = forked();
    const refused = history.delete('main', 'b');
    history.insert('main', 'b', { title: '重建', note: '新' });
    history.update('main', 'b', { note: '更新' });
    history.reject(refused);
    const checkout = new Checkout(history);
    await checkout.switchTo('feature');
    checkout.expectAt('feature');
    await checkout.switchTo('main');
    checkout.expectAt('main');
  });

  it('删除与重建都被拒，后来又改过：退回删除之前的值', async () => {
    const history = forked();
    const refused = [history.delete('main', 'b'), history.insert('main', 'b', { title: '重建', note: '新' })];
    history.update('main', 'b', { note: '更新' });
    history.reject(...refused);
    const checkout = new Checkout(history);
    await checkout.switchTo('feature');
    checkout.expectAt('feature');
  });
});

describe('子分支也改过同一行：主分支那条只标记，本机没有对齐', () => {
  it('子分支改过，切回主分支、再切到更早分出的分支', async () => {
    const history = forked();
    const refused = history.update('main', 'a', { title: 'A2' });
    history.branch('later', 'main');
    history.update('later', 'a', { title: 'A3', note: '甲3' });
    const checkout = new Checkout(history, 'later');
    history.reject(refused);
    await checkout.switchTo('main');
    checkout.expectAt('main');
    await checkout.switchTo('later');
    checkout.expectAt('later');
    await checkout.switchTo('feature');
    checkout.expectAt('feature');
  });

  it('子分支改的是别的字段：切回主分支，被拒的值一起退掉', async () => {
    const history = forked();
    const refused = history.update('main', 'a', { title: 'A2' });
    history.branch('later', 'main');
    history.update('later', 'a', { note: '甲3' });
    const checkout = new Checkout(history, 'later');
    history.reject(refused);
    // 表里还是被拒的标题
    checkout.rows.get('a')!['title'] = 'A2';
    await checkout.switchTo('main');
    checkout.expectAt('main');
  });

  it('停在主分支上，别的分支没推的改动挡住了对齐：切走时撤干净', async () => {
    const history = forked();
    const refused = [history.update('main', 'a', { title: 'A2' }), history.delete('main', 'b')];
    history.update('feature', 'a', { note: '甲3' });
    history.update('feature', 'b', { note: '乙3' });
    const checkout = new Checkout(history);
    history.reject(...refused);
    checkout.rows.get('a')!['title'] = 'A2';
    checkout.rows.delete('b');
    await checkout.switchTo('feature');
    checkout.expectAt('feature');
    await checkout.switchTo('main');
    checkout.expectAt('main');
  });

  it('被拒的新建，子分支把它删了：切回主分支不再建出来', async () => {
    const history = forked();
    const refused = history.insert('main', 'c', { title: 'C', note: '丙' });
    history.branch('later', 'main');
    history.delete('later', 'c');
    const checkout = new Checkout(history, 'later');
    history.reject(refused);
    await checkout.switchTo('main');
    checkout.expectAt('main');
  });
});

describe('对比、合并、合并预览同一口径', () => {
  it('被拒的不算差异', async () => {
    const history = forked();
    history.reject(history.update('main', 'a', { title: 'A2' }), history.delete('main', 'b'));
    history.update('feature', 'a', { note: '甲3' });
    const { entries } = await compare_branches(history.readers(), 'main', 'feature');
    expect(entries).toEqual([
      expect.objectContaining({
        entityId: 'a',
        operation: 'UPDATE',
        patch: { note: '甲3' },
        inversePatch: { note: '甲' }
      })
    ]);
  });

  it('后来的改动记着被拒的值：差异里的旧值是远端那一份', async () => {
    const history = forked();
    const refused = history.update('main', 'a', { title: 'A2' });
    history.update('main', 'a', { title: 'A3' });
    history.reject(refused);
    const { entries } = await compare_branches(history.readers(), 'main', 'feature');
    expect(entries).toEqual([
      expect.objectContaining({
        entityId: 'a',
        operation: 'UPDATE',
        patch: { title: 'A' },
        inversePatch: { title: 'A3' }
      })
    ]);
  });

  it.each(['squash', 'normal'] as const)('合并（%s）：被拒的不合过来，也不计数', async strategy => {
    const history = forked();
    history.reject(history.update('feature', 'a', { title: 'A2' }), history.delete('feature', 'b'));
    const { branchRepository, changeRepository } = history.readers();
    const branches = await branchRepository.find({ where: { combinator: 'and', rules: [] } });
    const changes = await find_source_changes(
      changeRepository,
      branches.find(({ id }) => id === 'feature')!
    );
    expect(changes).toEqual([]);
    expect(squash_source_changes(changes)).toEqual({ inserts: new Map(), updates: new Map(), deletes: new Map() });
    await expect(preview_merge(history.readers(), 'feature', 'main', { strategy })).resolves.toMatchObject({
      merged: 0,
      entries: []
    });
  });

  it('合并预览：目标上被拒的改动不算目标改过，不标成覆盖', async () => {
    const history = forked();
    history.reject(history.update('main', 'a', { title: 'A2' }));
    history.update('feature', 'a', { title: 'F' });
    const { entries } = await preview_merge(history.readers(), 'feature', 'main');
    expect(entries).toEqual([
      expect.objectContaining({ entityId: 'a', patch: { title: 'F' }, inversePatch: { title: 'A' }, conflict: null })
    ]);
  });
});

describe('分支停在哪：不停在被拒的那条上', () => {
  it('新分支的分叉点跳过被拒的', async () => {
    const history = forked();
    const kept = history.update('main', 'a', { title: 'A2' });
    history.reject(history.update('main', 'a', { title: 'A3' }));
    const { changeRepository } = history.readers();
    await expect(get_branch_max_change(changeRepository, 'main')).resolves.toMatchObject({ id: kept });
    await expect(get_current_branch_last_change(changeRepository as never, 'main')).resolves.toMatchObject({
      id: kept
    });
  });

  it('全被拒了就是没有自有变更', async () => {
    const history = forked();
    history.reject(history.update('feature', 'a', { title: 'A2' }));
    const { changeRepository } = history.readers();
    await expect(get_branch_max_change(changeRepository, 'feature')).resolves.toBeUndefined();
  });
});
