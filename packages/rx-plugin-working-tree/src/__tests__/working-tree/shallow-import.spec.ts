/**
 * @fileoverview US-329：浅导入——只收最近一段历史，边界之外那个提交时的数据随批次给出；之后再导入更早的一段即加深。
 *
 * @remarks
 * 实现目标是 `src/working-tree/import-command.ts` 的浅边界那几步（`verifyContent` 收浅父、`planShallowImport`、
 * `shallowBaseOf`、`writeDeepen`）与 `src/commit/commit-shallow.ts`。真实后端上「之后照常提交、切分支、损坏守卫不误报」
 * 由一致性套件（`shallow-import.suite.ts`）证；这里用不执行 SQL 的替身钉判定与写法：
 *
 * 1. **起点数据先叠**：排在第一个提交之前叠到业务表上，链首登记为浅边界。
 * 2. **只放过声明的那一个父**：别的缺父照旧整批 `missing_parent`；起点数据同样过 at-rest 门。
 * 3. **边界上停下**：已登记的边界提交的父读不回来不是损坏，链可以从边界接着往后导。
 * 4. **加深**：只写节点、挪边界，分支头、业务表与工作树一格不动。
 */

import { parseAiaoRxChangeKey } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import { CommitEncryptedAtRestError } from '../../commit/commit-codec.js';
import { CommitShallow } from '../../commit/commit-shallow.entity.js';
import { Commit } from '../../commit/commit.entity.js';
import {
  importWorkingTreeCommits,
  type CommitImportBatchProblem,
  type CommitImportOptions,
  type CommitShallowBase
} from '../../working-tree/import-command.js';
import { restoreWorkingTree } from '../../working-tree/restore-command.js';
import {
  answerBusinessSelect,
  environmentOf,
  recordOf,
  seedLocalCommit,
  unitOf,
  writesOf
} from './fixtures/exchange-records.js';
import {
  createWorkingTreeScene,
  refRowOf,
  SCENE_BRANCH_ID,
  SCENE_SECRET,
  SceneNote,
  stateRowOf,
  type WorkingTreeScene
} from './fixtures/working-tree-scene.js';

const ROOT = '01937000-0000-7000-8000-000000000000';
/** 远端最近一段。 */
const R1 = '01937000-0000-7000-8000-0000000000a1';
const R2 = '01937000-0000-7000-8000-0000000000a2';
/** 边界之外：本机没下载的提交。 */
const BEYOND = '01937000-0000-7000-8000-0000000000e1';
const FURTHER = '01937000-0000-7000-8000-0000000000e2';
const ELSEWHERE = '01937000-0000-7000-8000-0000000000e9';

/** 边界之外那个提交时的数据：一行笔记。 */
const BASE: CommitShallowBase = {
  parentId: BEYOND,
  rows: [unitOf('note-s', 'insert', { title: 'S' }, null, { unitId: 'unit-base-s' })]
};

/** 刚 `enable()` 过、一次都没提交的库：HEAD 是系统根节点，业务表没有行。 */
const sceneAtEmptyBaseline = (): WorkingTreeScene => {
  const scene = createWorkingTreeScene({ headCommitId: ROOT, headRevision: 1, onQuery: answerBusinessSelect });
  seedLocalCommit(scene, { commitId: ROOT, parentIds: [], kind: 'baseline' });
  return scene;
};

/** 已经浅导入过一次的库：HEAD 是 R1，它的父 BEYOND 没下载、R1 登记为浅边界；业务表停在 R1。 */
const sceneAtShallowHead = (): WorkingTreeScene => {
  const scene = createWorkingTreeScene({ headCommitId: R1, headRevision: 2, onQuery: answerBusinessSelect });
  seedLocalCommit(scene, { commitId: R1, parentIds: [BEYOND] });
  scene.probe.seed(SceneNote, [{ id: 'note-a1', title: 'x' }]);
  const registered = scene.database.entityManager.instantiate(CommitShallow);
  registered.id = R1;
  scene.probe.seed(CommitShallow, [registered]);
  return scene;
};

/** 与场景初值对得上的凭据，外加浅边界。 */
const optionsOf = (scene: WorkingTreeScene, shallow?: CommitShallowBase): CommitImportOptions => ({
  expectedBranch: { branchId: SCENE_BRANCH_ID, activationRevision: 0 },
  expectedHeadRevision: refRowOf(scene).headRevision,
  expectedWorkingTreeRevision: stateRowOf(scene).workingTreeRevision,
  shallow
});

const importOnce = (
  scene: WorkingTreeScene,
  commits: Parameters<typeof importWorkingTreeCommits>[3],
  shallow?: CommitShallowBase
) =>
  importWorkingTreeCommits(
    scene.probe.executor,
    scene.context,
    environmentOf(scene),
    commits,
    optionsOf(scene, shallow)
  );

/** 此刻登记的浅边界。 */
const shallowIdsOf = (scene: WorkingTreeScene): string[] =>
  (scene.probe.rowsOf(CommitShallow) as CommitShallow[]).map(row => row.id);

/** 每次 `mergeChanges` 插入的行 id。 */
const insertedIdsPerMerge = (scene: WorkingTreeScene): string[][] =>
  vi
    .mocked(scene.probe.executor.mergeChanges)
    .mock.calls.map(([actions]) => [...actions.inserts.keys()].map(key => String(parseAiaoRxChangeKey(key)[2])));

describe('浅导入：起点数据先叠，链首登记为浅边界（US-329）', () => {
  it('父没下载的提交在声明了浅边界时放行：起点数据排在第一个提交之前叠上，链首登记为浅边界', async () => {
    const scene = sceneAtEmptyBaseline();
    const first = recordOf({ commitId: R1, parentIds: [BEYOND] });
    const second = recordOf({ commitId: R2, parentIds: [R1] });

    const result = await importOnce(scene, [first, second], BASE);

    expect(result).toEqual({ ok: true, headCommitId: R2, headRevision: 2, importedCount: 2, appliedCount: 2 });
    expect(insertedIdsPerMerge(scene)).toEqual([['note-s'], ['note-a1'], ['note-a2']]);
    expect(shallowIdsOf(scene)).toEqual([R1]);
    expect((scene.probe.rowsOf(Commit) as Commit[]).map(commit => commit.id)).toEqual([ROOT, R1, R2]);
  });

  it('缺的父不是声明的那一个：照旧 missing_parent，零写入', async () => {
    const scene = sceneAtEmptyBaseline();

    const result = await importOnce(scene, [recordOf({ commitId: R1, parentIds: [ELSEWHERE] })], BASE);

    expect(result).toEqual({ ok: false, reason: 'missing_parent', commitId: R1, parentId: ELSEWHERE });
    expect(writesOf(scene)).toEqual([]);
  });

  it('起点数据同样过 at-rest 门：加密列里躺着明文时抛，零写入', async () => {
    const scene = sceneAtEmptyBaseline();
    const leaked: CommitShallowBase = {
      parentId: BEYOND,
      rows: [
        unitOf('secret-1', 'insert', { label: 'x', secret: '明文' }, null, {
          entity: SCENE_SECRET.name,
          namespace: SCENE_SECRET.namespace
        })
      ]
    };

    await expect(importOnce(scene, [recordOf({ commitId: R1, parentIds: [BEYOND] })], leaked)).rejects.toBeInstanceOf(
      CommitEncryptedAtRestError
    );
    expect(writesOf(scene)).toEqual([]);
  });
});

describe('起点数据的形状：与提交单元同一套规则，不合即 invalid_batch（US-329）', () => {
  it.each<[string, CommitImportBatchProblem, unknown]>([
    ['插入缺正向补丁', 'invalid_unit', [unitOf('note-s', 'insert', null, null)]],
    ['修改缺反向补丁', 'invalid_unit', [unitOf('note-s', 'update', { title: 'S' }, null)]],
    ['删除缺反向补丁', 'invalid_unit', [unitOf('note-s', 'delete', null, null)]],
    ['rows 不是数组', 'invalid_units', null]
  ])('%s：%s，commitId 为 null，零写入', async (_case, problem, rows) => {
    const scene = sceneAtEmptyBaseline();
    const malformed = { parentId: BEYOND, rows: rows as CommitShallowBase['rows'] };

    const result = await importOnce(scene, [recordOf({ commitId: R1, parentIds: [BEYOND] })], malformed);

    expect(result).toEqual({ ok: false, reason: 'invalid_batch', problem, commitId: null });
    expect(writesOf(scene)).toEqual([]);
  });

  it('加深时起点数据不叠，形状照样判：带了坏单元即 invalid_batch，边界不挪', async () => {
    const scene = sceneAtShallowHead();

    const result = await importOnce(scene, [recordOf({ commitId: BEYOND, parentIds: [FURTHER] })], {
      parentId: FURTHER,
      rows: [unitOf('note-s', 'insert', null, null)]
    });

    expect(result).toEqual({ ok: false, reason: 'invalid_batch', problem: 'invalid_unit', commitId: null });
    expect(writesOf(scene)).toEqual([]);
    expect(shallowIdsOf(scene)).toEqual([R1]);
  });
});

describe('已登记的浅边界：父读不回来不是损坏', () => {
  it('从浅边界接着往后导：损坏守卫在边界停下，起点数据不再叠，边界不动', async () => {
    const scene = sceneAtShallowHead();

    const result = await importOnce(scene, [recordOf({ commitId: R2, parentIds: [R1] })]);

    expect(result).toEqual({ ok: true, headCommitId: R2, headRevision: 3, importedCount: 1, appliedCount: 1 });
    expect(insertedIdsPerMerge(scene)).toEqual([['note-a2']]);
    expect(shallowIdsOf(scene)).toEqual([R1]);
  });
});

describe('加深：导入一段正好以边界提交的父为头的更早历史', () => {
  it('只写节点、挪边界：补齐了父的边界提交移除，这批里父仍没下载的成为新边界；分支头与业务表不动', async () => {
    const scene = sceneAtShallowHead();

    const result = await importOnce(scene, [recordOf({ commitId: BEYOND, parentIds: [FURTHER] })], {
      parentId: FURTHER,
      rows: []
    });

    expect(result).toEqual({ ok: true, headCommitId: R1, headRevision: 2, importedCount: 1, appliedCount: 0 });
    expect(shallowIdsOf(scene)).toEqual([BEYOND]);
    expect(scene.probe.executor.mergeChanges).not.toHaveBeenCalled();
    expect(scene.probe.statements.filter(sql => !sql.startsWith('SELECT '))).toEqual([]);
    expect(refRowOf(scene)).toMatchObject({ headCommitId: R1, headRevision: 2 });
  });

  it('只补齐了其中一个边界：别的边界提交照旧登记着', async () => {
    const scene = sceneAtShallowHead();
    seedLocalCommit(scene, { commitId: R2, parentIds: [ELSEWHERE] });
    const other = scene.database.entityManager.instantiate(CommitShallow);
    other.id = R2;
    scene.probe.seed(CommitShallow, [other]);

    const result = await importOnce(scene, [recordOf({ commitId: BEYOND, parentIds: [FURTHER] })], {
      parentId: FURTHER,
      rows: []
    });

    expect(result).toMatchObject({ ok: true, headCommitId: R1, appliedCount: 0 });
    expect(shallowIdsOf(scene).sort()).toEqual([BEYOND, R2].sort());
  });
});

describe('合并提交在浅边界上：一个父没下载，另一个父本库已有', () => {
  it('加深补齐了没下载的那个父：另一个父本库已有，这个边界提交的父就齐了，从边界上移除', async () => {
    const scene = createWorkingTreeScene({ headCommitId: R1, headRevision: 2, onQuery: answerBusinessSelect });
    seedLocalCommit(scene, { commitId: ROOT, parentIds: [], kind: 'baseline' });
    seedLocalCommit(scene, { commitId: R1, parentIds: [BEYOND, ROOT] });
    const registered = scene.database.entityManager.instantiate(CommitShallow);
    registered.id = R1;
    scene.probe.seed(CommitShallow, [registered]);

    const result = await importOnce(scene, [recordOf({ commitId: BEYOND, parentIds: [FURTHER] })], {
      parentId: FURTHER,
      rows: []
    });

    expect(result).toMatchObject({ ok: true, headCommitId: R1, importedCount: 1, appliedCount: 0 });
    expect(shallowIdsOf(scene)).toEqual([BEYOND]);
  });
});

describe('恢复到浅边界之外：beyond_shallow_boundary（US-329）', () => {
  const restoreTo = (scene: WorkingTreeScene, commitId: string) =>
    restoreWorkingTree(scene.probe.executor, scene.context, { commitId }, optionsOf(scene));

  it('本库没有目标、当前分支的历史截在浅边界上：先加深再试，零写入', async () => {
    const scene = sceneAtShallowHead();

    expect(await restoreTo(scene, BEYOND)).toEqual({ ok: false, reason: 'beyond_shallow_boundary' });
    expect(writesOf(scene)).toEqual([]);
  });

  it('本库有目标、只是不在这条分支上：仍是 unreachable_target', async () => {
    const scene = sceneAtShallowHead();
    seedLocalCommit(scene, { commitId: ELSEWHERE, parentIds: [], kind: 'baseline' });

    expect(await restoreTo(scene, ELSEWHERE)).toEqual({ ok: false, reason: 'unreachable_target' });
  });

  it('分支还没有根（HEAD 为空）：unreachable_target，不往浅边界上猜', async () => {
    const scene = createWorkingTreeScene({ headCommitId: null, onQuery: answerBusinessSelect });
    const registered = scene.database.entityManager.instantiate(CommitShallow);
    registered.id = R1;
    scene.probe.seed(CommitShallow, [registered]);

    expect(await restoreTo(scene, BEYOND)).toEqual({ ok: false, reason: 'unreachable_target' });
  });
});
