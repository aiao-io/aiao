/**
 * @fileoverview US-329：已知浅边界 `rx_commit_shallow` 的读写——整表读成集合、登记跳过已登记的、删除只删登记过的。
 *
 * @remarks
 * 实现目标是 `src/commit/commit-shallow.ts`。浅边界在导入与加深里怎么挪由 `shallow-import.spec.ts` 钉，这里只守三个原语：
 * 它们各自什么时候一条语句都不发（空集合、全部已登记、一个都没登记）。
 */

import { describe, expect, it } from 'vitest';
import { CommitShallow } from '../../commit/commit-shallow.entity.js';
import { addShallowCommits, readShallowCommitIds, removeShallowCommits } from '../../commit/commit-shallow.js';
import { createWorkingTreeScene, type WorkingTreeScene } from '../working-tree/fixtures/working-tree-scene.js';

/** 一个已登记了 `ids` 的库。 */
const sceneWithShallow = (ids: readonly string[]): WorkingTreeScene => {
  const scene = createWorkingTreeScene();
  scene.probe.seed(
    CommitShallow,
    ids.map(id => Object.assign(scene.database.entityManager.instantiate(CommitShallow), { id }))
  );
  return scene;
};

/** 此刻登记着的提交 id。 */
const registeredOf = (scene: WorkingTreeScene): string[] =>
  (scene.probe.rowsOf(CommitShallow) as CommitShallow[]).map(row => row.id);

describe('readShallowCommitIds()', () => {
  it('不是浅库：空集合', async () => {
    const scene = sceneWithShallow([]);

    expect(await readShallowCommitIds(scene.probe.executor)).toEqual(new Set());
  });

  it('一次整表读出全部边界提交', async () => {
    const scene = sceneWithShallow(['c1', 'c2']);

    expect(await readShallowCommitIds(scene.probe.executor)).toEqual(new Set(['c1', 'c2']));
    expect(scene.probe.finds).toEqual([{ entity: 'CommitShallow', where: { combinator: 'and', rules: [] } }]);
  });
});

describe('addShallowCommits()', () => {
  it('只登记还没登记的，同一批里重复的只登记一次', async () => {
    const scene = sceneWithShallow(['c1']);

    await addShallowCommits(scene.probe.executor, scene.database.entityManager, ['c1', 'c2', 'c2'], new Set(['c1']));

    expect(registeredOf(scene)).toEqual(['c1', 'c2']);
    expect(scene.probe.trace).toEqual(['saveMany']);
  });

  it('全部已登记、或一个都没给：一条写都不发', async () => {
    const scene = sceneWithShallow(['c1']);

    await addShallowCommits(scene.probe.executor, scene.database.entityManager, ['c1'], new Set(['c1']));
    await addShallowCommits(scene.probe.executor, scene.database.entityManager, [], new Set(['c1']));

    expect(registeredOf(scene)).toEqual(['c1']);
    expect(scene.probe.trace).toEqual([]);
  });
});

describe('removeShallowCommits()', () => {
  it('删掉父已补齐的那几个，别的边界不动', async () => {
    const scene = sceneWithShallow(['c1', 'c2', 'c3']);

    await removeShallowCommits(scene.probe.executor, ['c1', 'c3']);

    expect(registeredOf(scene)).toEqual(['c2']);
    expect(scene.probe.trace).toEqual(['find:CommitShallow', 'removeMany']);
  });

  it('空集合：连读都不发（空的 IN () 在各后端写法不同）', async () => {
    const scene = sceneWithShallow(['c1']);

    await removeShallowCommits(scene.probe.executor, []);

    expect(scene.probe.trace).toEqual([]);
    expect(registeredOf(scene)).toEqual(['c1']);
  });

  it('给的提交一个都没登记：只读一次，不发删除', async () => {
    const scene = sceneWithShallow(['c1']);

    await removeShallowCommits(scene.probe.executor, ['c9']);

    expect(scene.probe.trace).toEqual(['find:CommitShallow']);
    expect(registeredOf(scene)).toEqual(['c1']);
  });
});
