/**
 * @fileoverview 在分支的变更日志上按数据找一个提交的位置（US-314）。
 *
 * @remarks
 * 真后端上「分支删掉之后仍能从提交建分支」由 `worktreeConformanceSuite` 验；这里用替身钉住找位置的口径：
 * 退到哪一条为止、哪些情形必须说找不到。每条用例的变更日志与提交都手写，两边说的是同一份数据。
 */

import { AiaoRxBranch, AiaoRxChange, getEntityMetadata } from '@aiao/rx';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CommitChangeUnitContent } from '../../commit/change-unit.js';
import { CommitChangeSet } from '../../commit/commit-change-set.entity.js';
import { Commit } from '../../commit/commit.entity.js';
import { buildCommitRows } from '../../commit/write-commit.js';
import { locateCommitPosition, type CommitPosition } from '../../working-tree/commit-position.js';
import { buildDatabaseVersionedDomain } from '../../working-tree/database-versioned-domain.js';
import {
  createWorkingTreeScene,
  SCENE_BRANCH_ID,
  SCENE_SECRET,
  SceneNote,
  type WorkingTreeEntrySeed,
  type WorkingTreeScene
} from './fixtures/working-tree-scene.js';

const NOTE = getEntityMetadata(SceneNote);

type Fields = Record<string, unknown>;
type Step = readonly [entityId: string, patch: Fields | null, inversePatch: Fields | null];

let scene: WorkingTreeScene;

const operationOf = ([, patch, inverse]: Step): CommitChangeUnitContent['operation'] => {
  if (inverse === null) return 'insert';
  return patch === null ? 'delete' : 'update';
};

/** 一个提交；单元按 `steps` 的顺序。时间不参与判定。 */
const commit = (id: string, parentIds: readonly string[], steps: readonly Step[], entity = NOTE): void => {
  const { commit: row, changeSets } = buildCommitRows(scene.database.entityManager, {
    id,
    kind:
      parentIds.length === 0 ? 'baseline'
      : parentIds.length > 1 ? 'merge'
      : 'normal',
    parentIds: [...parentIds],
    message: id,
    author: parentIds.length === 0 ? null : 'alice',
    operationId: `operation-${id}`,
    units: steps.map((step, index) => ({
      unitId: `${id}-${index}`,
      transactionId: null,
      namespace: entity.namespace,
      entity: entity.name,
      entityId: step[0],
      operation: operationOf(step),
      patch: step[1],
      inversePatch: step[2],
      origin: 'local'
    })),
    createdAt: new Date(Date.UTC(2026, 10, 1))
  });
  scene.probe.seed(Commit, [row]);
  scene.probe.seed(CommitChangeSet, changeSets);
};

/** 一条变更日志行。 */
const change = (
  id: number,
  step: Step,
  {
    branchId = SCENE_BRANCH_ID,
    revertChangeId = null as number | null,
    rejectedAt = null as Date | null,
    entity = NOTE
  } = {}
): void => {
  const row = scene.database.entityManager.instantiate(AiaoRxChange);
  Object.assign(row, {
    id,
    branchId,
    type: operationOf(step).toUpperCase(),
    namespace: entity.namespace,
    entity: entity.name,
    entityId: step[0],
    patch: step[1],
    inversePatch: step[2],
    createdAt: new Date(id * 1000),
    // 记下被拒的那次写入，两个时刻一起变
    updatedAt: rejectedAt ?? new Date(id * 1000),
    revertChangeId,
    rejectedAt
  });
  scene.probe.seed(AiaoRxChange, [row]);
};

const entry = ([entityId, patch, inversePatch]: Step): void => {
  const seed: Partial<WorkingTreeEntrySeed> = {
    entityId,
    operation: operationOf([entityId, patch, inversePatch]),
    patch,
    inversePatch
  };
  scene.addEntry(seed);
};

const locate = (commitId: string, headCommitId: string, branchId = SCENE_BRANCH_ID): Promise<CommitPosition> =>
  locateCommitPosition(
    scene.probe.executor,
    {
      domain: buildDatabaseVersionedDomain(scene.adapter, scene.database.config.entities, scene.database.entitySync),
      codec: scene.context.codec
    },
    { branchId, headCommitId, commitId }
  );

const foundAt = (changeId: number | null, branchId = SCENE_BRANCH_ID): CommitPosition => ({
  kind: 'found',
  position: { branchId, changeId }
});

beforeEach(() => {
  scene = createWorkingTreeScene();
});

describe('locateCommitPosition()：沿主线逐个提交找得回各自的位置', () => {
  beforeEach(() => {
    commit('root', [], []);
    commit(
      'c1',
      ['root'],
      [
        ['a', { title: 'A1' }, null],
        ['b', { title: 'B1' }, null]
      ]
    );
    commit(
      'c2',
      ['c1'],
      [
        ['a', { title: 'A2' }, { title: 'A1' }],
        ['b', null, { title: 'B1' }]
      ]
    );
    commit('c3', ['c2'], [['a', { title: 'A4' }, { title: 'A2' }]]);
    change(1, ['a', { title: 'A1' }, null]);
    change(2, ['b', { title: 'B1' }, null]);
    change(3, ['a', { title: 'A2' }, { title: 'A1' }]);
    change(4, ['b', null, { title: 'B1' }]);
    // c3 里的一个单元在日志上是两次写：中间那一刻的数据不属于任何提交
    change(5, ['a', { title: 'A3' }, { title: 'A2' }]);
    change(6, ['a', { title: 'A4' }, { title: 'A3' }]);
  });

  it.each([
    ['c3', 6],
    ['c2', 4],
    ['c1', 2],
    ['root', null]
  ] as const)('%s：停在 %s', async (commitId, changeId) => {
    await expect(locate(commitId, 'c3')).resolves.toEqual(foundAt(changeId));
  });

  it('还有没提交的改动：先退回 HEAD 再往前找', async () => {
    change(7, ['a', { title: '草稿' }, { title: 'A4' }]);
    change(8, ['c', { title: '草稿新建' }, null]);
    entry(['a', { title: '草稿' }, { title: 'A4' }]);
    entry(['c', { title: '草稿新建' }, null]);

    await expect(locate('c3', 'c3')).resolves.toEqual(foundAt(6));
    await expect(locate('c1', 'c3')).resolves.toEqual(foundAt(2));
  });

  it('只动了簿记字段的变更不算差异：停在离 tip 最近的那一处', async () => {
    change(7, ['a', { updatedAt: '2026-02-02' }, { updatedAt: '2026-01-01' }]);

    await expect(locate('c3', 'c3')).resolves.toEqual(foundAt(7));
    await expect(locate('c2', 'c3')).resolves.toEqual(foundAt(4));
  });

  it('位置落在继承段上：交回那一段所在的分支，不是出发的那条', async () => {
    const branch = scene.database.entityManager.instantiate(AiaoRxBranch);
    Object.assign(branch, { id: 'child', activated: false, parentId: SCENE_BRANCH_ID, fromChangeId: 6 });
    scene.probe.seed(AiaoRxBranch, [branch]);
    commit('d', ['c3'], [['a', { title: 'D' }, { title: 'A4' }]]);
    change(9, ['a', { title: 'D' }, { title: 'A4' }], { branchId: 'child' });
    // 分叉之后父分支又走了一步：不在 child 的谱系里
    change(10, ['a', { title: '父分支后来' }, { title: 'A4' }]);

    await expect(locate('d', 'd', 'child')).resolves.toEqual(foundAt(9, 'child'));
    await expect(locate('c3', 'd', 'child')).resolves.toEqual(foundAt(6));
  });

  it('那次提交的变更后来被撤销、换成了别的改动：日志里拼不出那份数据，rewritten', async () => {
    const rows = scene.probe.rowsOf(AiaoRxChange) as AiaoRxChange[];
    for (const row of rows.filter(({ id }) => id >= 3)) row.revertChangeId = 20;
    change(21, ['a', { title: '改走了' }, { title: 'A1' }]);
    // HEAD 仍是 c3，工作树记着与它的差异
    entry(['a', { title: '改走了' }, { title: 'A4' }]);
    entry(['b', { title: 'B1' }, null]);

    await expect(locate('c3', 'c3')).resolves.toEqual({ kind: 'rewritten' });
    await expect(locate('c1', 'c3')).resolves.toEqual(foundAt(2));
  });
});

describe('locateCommitPosition()：同一行删了又建', () => {
  it('删除之前、两者之间、重建之后三处分得开', async () => {
    commit('root', [], []);
    commit('c1', ['root'], [['a', { title: '旧' }, null]]);
    commit('c2', ['c1'], [['a', null, { title: '旧' }]]);
    commit('c3', ['c2'], [['a', { title: '新' }, null]]);
    change(1, ['a', { title: '旧' }, null]);
    change(2, ['a', null, { title: '旧' }]);
    change(3, ['a', { title: '新' }, null]);

    await expect(locate('c3', 'c3')).resolves.toEqual(foundAt(3));
    await expect(locate('c2', 'c3')).resolves.toEqual(foundAt(2));
    await expect(locate('c1', 'c3')).resolves.toEqual(foundAt(1));
  });
});

describe('locateCommitPosition()：日志里有被远端拒绝的变更', () => {
  const RENAME = ['n1', { title: 'B' }, { title: 'A' }] as const;

  beforeEach(() => {
    commit('c1', [], [['n1', { title: 'A' }, null]]);
    change(1, ['n1', { title: 'A' }, null]);
  });

  it('不停在被拒的那条上', async () => {
    commit('c2', ['c1'], [['n2', { title: 'N' }, null]]);
    change(2, RENAME, { rejectedAt: new Date(2500) });
    change(3, ['n2', { title: 'N' }, null]);

    await expect(locate('c1', 'c2')).resolves.toEqual(foundAt(1));
    await expect(locate('c2', 'c2')).resolves.toEqual(foundAt(3));
  });

  it('后来那条的旧值是被拒的值：退回去时不停在带着它的提交上，更早的提交照样找得到', async () => {
    commit('c2', ['c1'], [RENAME]);
    commit('c3', ['c2'], [['n1', { title: 'C' }, { title: 'B' }]]);
    // 第 3 条写在第 2 条被拒之前
    change(2, RENAME, { rejectedAt: new Date(3500) });
    change(3, ['n1', { title: 'C' }, { title: 'B' }]);

    await expect(locate('c3', 'c3')).resolves.toEqual(foundAt(3));
    await expect(locate('c2', 'c3')).resolves.toEqual({ kind: 'rewritten' });
    await expect(locate('c1', 'c3')).resolves.toEqual(foundAt(1));
  });
});

describe('locateCommitPosition()：一页装不下的变更', () => {
  it('跨页接着读，不漏不重', async () => {
    commit('root', [], []);
    commit('c1', ['root'], [['a', { title: '0' }, null]]);
    commit('c2', ['c1'], [['a', { title: '1200' }, { title: '0' }]]);
    change(1, ['a', { title: '0' }, null]);
    for (let step = 1; step <= 1200; step += 1) {
      change(step + 1, ['a', { title: String(step) }, { title: String(step - 1) }]);
    }

    await expect(locate('c1', 'c2')).resolves.toEqual(foundAt(1));
    // 分支末尾一次、有没有被拒的一次、三页
    expect(scene.probe.trace.filter(call => call === 'find:AiaoRxChange')).toHaveLength(5);
  });
});

describe('locateCommitPosition()：找不到就说找不到', () => {
  it('提交只经合并侧枝可达：never_applied，变更日志一条都不读', async () => {
    commit('root', [], []);
    commit('side', ['root'], [['s', { title: 'S' }, null]]);
    commit('main', ['root'], [['a', { title: 'A' }, null]]);
    commit('merge', ['main', 'side'], [['s', { title: 'S' }, null]]);

    await expect(locate('side', 'merge')).resolves.toEqual({ kind: 'never_applied' });
    expect(scene.probe.trace).not.toContain('find:AiaoRxChange');
  });

  it('路径上有本进程认不出的实体：比不了，never_applied', async () => {
    commit('root', [], []);
    commit('c1', ['root'], [['x', { title: 'X' }, null]], { ...NOTE, name: 'Unknown' } as typeof NOTE);

    await expect(locate('root', 'c1')).resolves.toEqual({ kind: 'never_applied' });
  });

  describe('目标之后改过加密列', () => {
    const seedSecretCommits = (): void => {
      commit('root', [], []);
      commit('c1', ['root'], [['s', { label: '一', secret: '信封-1' }, null]], SCENE_SECRET);
      commit('c2', ['c1'], [['s', { secret: '信封-2' }, { secret: '信封-1' }]], SCENE_SECRET);
    };

    it('日志与提交记的是同一份信封（在这条分支上直接改的）：找得到', async () => {
      seedSecretCommits();
      change(1, ['s', { label: '一', secret: '信封-1' }, null], { entity: SCENE_SECRET });
      change(2, ['s', { secret: '信封-2' }, { secret: '信封-1' }], { entity: SCENE_SECRET });

      await expect(locate('c1', 'c2')).resolves.toEqual(foundAt(1));
    });

    it('信封不同（导入时重新加密过）：判不出是不是同一个值，undecidable，不当成相同', async () => {
      seedSecretCommits();
      change(1, ['s', { label: '一', secret: '重加密-1' }, null], { entity: SCENE_SECRET });
      change(2, ['s', { secret: '重加密-2' }, { secret: '重加密-1' }], { entity: SCENE_SECRET });

      await expect(locate('c1', 'c2')).resolves.toEqual({ kind: 'undecidable' });
      // 目标自己带着密文不要紧：它之后没有东西要撤
      await expect(locate('c2', 'c2')).resolves.toEqual(foundAt(2));
    });
  });
});
