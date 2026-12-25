/**
 * @fileoverview US-332：`importCommitsToBranch()` 的命令体——把一段远端提交导入一条非激活分支，业务表与激活分支都不动。
 *
 * @remarks
 * 实现目标是 `src/working-tree/import-to-branch-command.ts`。底层是 `createCommitGraphProbe()` 那个不执行 SQL 的替身：
 * 写下的变更日志行只以 `INSERT` 语句的形态留在探针上；「切到目标分支时导入的内容随重放落到业务表上」由一致性套件
 * （`import-to-branch.suite.ts`）在真实后端上证。这一组钉的是命令体自己的判定与写法：
 *
 * 1. **被拒是返回值、零写入**：目标被检出、凭据过期、工作树不干净、批次与内容不过、不是快进、实体不能写、前像对不上、
 *    CAS 落空，每一种都在第一条写语句之前返回（CAS 落空时那条 CAS 是唯一一条写语句）。
 * 2. **不碰业务表**：一次 `mergeChanges` 都不发；单元写成目标分支名下的变更日志行，表集标记 `inactive_branch`，
 *    整次导入共用一个事务 id，只剩簿记字段的更新不写，更新补丁去掉簿记字段。
 * 3. **前像按目标分支算**：业务表是激活分支的数据，叠上「切到目标分支」的增量才是目标分支的那一行。
 * 4. **空分支起步按目标分支数行**：业务表行数叠上切换增量的插入与删除。
 * 5. **浅导入与加深**（US-329）在目标分支上同样成立。
 * 6. **捕获运行时装着时**：目标分支名下的变更行记成已认领，挂载点 1 不把它们当成激活分支上的写来捕获（布景替库落下这些行）。
 */

import { AiaoRxChange, createEntitySyncResolver, SyncType, WorktreeTableSet } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import type { CommitChangeUnitContent } from '../../commit/change-unit.js';
import { CommitBranchRef } from '../../commit/commit-branch-ref.entity.js';
import { CommitChangeSet } from '../../commit/commit-change-set.entity.js';
import type { CommitExchangeRecord } from '../../commit/commit-exchange.js';
import { CommitForkPoint } from '../../commit/commit-fork-point.entity.js';
import { CommitShallow } from '../../commit/commit-shallow.entity.js';
import { Commit } from '../../commit/commit.entity.js';
import { buildAdvanceHeadCas } from '../../commit/write-commit.js';
import type { CommitImportBatchProblem, CommitShallowBase } from '../../working-tree/import-command.js';
import {
  importWorkingTreeCommitsToBranch,
  type CommitBranchImportOptions
} from '../../working-tree/import-to-branch-command.js';
import { WorkingTreeEntry } from '../../working-tree/working-tree-entry.entity.js';
import { WorkingTreeState } from '../../working-tree/working-tree-state.entity.js';
import { fakeTableRef } from '../fixtures/fake-table-ref.js';
import {
  answerBusinessSelect,
  environmentOf,
  NOTE,
  recordOf,
  seedBranch,
  seedLocalCommit,
  unitOf,
  writesOf,
  writeStatementsOf
} from './fixtures/exchange-records.js';
import {
  createWorkingTreeScene,
  SCENE_BRANCH_ID,
  SceneNote,
  type WorkingTreeScene,
  type WorkingTreeSceneOptions
} from './fixtures/working-tree-scene.js';

/** 本地历史：系统根节点 → H（两条分支共同的头）。 */
const ROOT = '01937000-0000-7000-8000-000000000000';
const H = '01937000-0000-7000-8000-000000000001';
/** 目标分支自己的系统根节点：一次用户提交都没有的分支。 */
const TRUNK_ROOT = '01937000-0000-7000-8000-000000000002';

/** 远端提交 id。 */
const R1 = '01937000-0000-7000-8000-0000000000a1';
const R2 = '01937000-0000-7000-8000-0000000000a2';
const REMOTE_ROOT = '01937000-0000-7000-8000-0000000000f0';
/** 浅边界之外、本机没下载的提交。 */
const BEYOND = '01937000-0000-7000-8000-0000000000e1';
const FURTHER = '01937000-0000-7000-8000-0000000000e2';

/** 导入的目标：一条没人检出的分支。 */
const TRUNK = 'trunk';
/** 目标分支此刻的 HEAD revision；激活分支停在 3，两者故意不同。 */
const TRUNK_REVISION = 5;

/** 变更日志行的物理表；导入写下的行只以这张表上的 `INSERT` 留痕。 */
const CHANGE_TABLE = fakeTableRef(AiaoRxChange);

/** 往变更日志里塞一行；切换增量由这些行算。 */
const changeRow = (
  id: number,
  branchId: string,
  type: AiaoRxChange['type'],
  entityId: string,
  patch: Record<string, unknown> | null,
  inversePatch: Record<string, unknown> | null
) => ({
  id,
  branchId,
  type,
  namespace: NOTE.namespace,
  entity: NOTE.name,
  entityId,
  patch,
  inversePatch,
  revertChangeId: null,
  rejectedAt: null,
  transactionId: null
});

/** {@link sceneWithTrunk} 的可拨项。 */
interface TrunkSceneOptions extends Pick<WorkingTreeSceneOptions, 'rowsAffected' | 'tableSet' | 'onQuery'> {
  /** 目标分支的头；默认 H */
  readonly trunkHead?: string;
  /** 业务表（激活分支）上的行；默认只有 `note-h` */
  readonly notes?: readonly { readonly id: string; readonly title: string }[];
}

/**
 * 激活分支 `main` 停在 H；目标分支 `trunk` 从 `main` 的根分叉出来，头也在 H，没人检出、工作树干净。
 * 变更日志默认一行都没有：两条分支此刻的数据都等于业务表。
 */
const sceneWithTrunk = (options: TrunkSceneOptions = {}): WorkingTreeScene => {
  const scene = createWorkingTreeScene({
    headCommitId: H,
    headRevision: 3,
    onQuery: options.onQuery ?? answerBusinessSelect,
    rowsAffected: options.rowsAffected,
    tableSet: options.tableSet
  });
  seedLocalCommit(scene, { commitId: ROOT, parentIds: [], kind: 'baseline' });
  seedLocalCommit(scene, { commitId: H, parentIds: [ROOT], units: [unitOf('note-h', 'insert', { title: 'H' }, null)] });
  scene.probe.seed(SceneNote, options.notes ?? [{ id: 'note-h', title: 'H' }]);
  seedBranch(scene, TRUNK, { headCommitId: options.trunkHead ?? H, headRevision: TRUNK_REVISION });
  return scene;
};

/** 目标分支一次用户提交都没有：头是它自己的系统根节点。 */
const sceneWithEmptyTrunk = (notes: TrunkSceneOptions['notes']): WorkingTreeScene => {
  const scene = sceneWithTrunk({ trunkHead: TRUNK_ROOT, notes });
  seedLocalCommit(scene, { commitId: TRUNK_ROOT, parentIds: [], kind: 'branch_baseline' });
  return scene;
};

/** 与目标分支初值对得上的凭据。 */
const CREDENTIALS: CommitBranchImportOptions = { expectedHeadRevision: TRUNK_REVISION };

/** 跑一次导入。 */
const importToTrunk = (
  scene: WorkingTreeScene,
  commits: readonly CommitExchangeRecord[],
  options: CommitBranchImportOptions = CREDENTIALS,
  environment = environmentOf(scene)
) => importWorkingTreeCommitsToBranch(scene.probe.executor, scene.context, environment, TRUNK, commits, options);

/** 变更日志表上的 `INSERT`，事务 id（每次导入新造的 uuid）换成 `<tx>`。 */
const changeInsertsOf = (scene: WorkingTreeScene): string[] =>
  scene.probe.statements
    .filter(sql => sql.startsWith(`INSERT INTO ${CHANGE_TABLE} `))
    .map(sql => sql.slice(sql.indexOf(' VALUES ') + 1).replace(/'[0-9a-f]{8}-[0-9a-f-]{27}'/, "'<tx>'"));

/** 变更日志表上那些 `INSERT` 里的事务 id，去重。 */
const transactionIdsOf = (scene: WorkingTreeScene): string[] => [
  ...new Set(
    scene.probe.statements
      .filter(sql => sql.startsWith(`INSERT INTO ${CHANGE_TABLE} `))
      .flatMap(sql => [...sql.matchAll(/'([0-9a-f]{8}-[0-9a-f-]{27})'/g)].map(match => match[1]))
  )
];

/** 补丁在 `VALUES (…)` 里的字面量。 */
const json = (value: Record<string, unknown>): string => `'${JSON.stringify(value)}'`;

/** 没有这份补丁。 */
const NULL = 'NULL';

/**
 * 一条变更日志行 `VALUES (…)` 的样子：类型、实体身份、目标分支、表集标记、事务、主键、两份补丁（已是字面量）。
 */
const loggedRow = (type: AiaoRxChange['type'], entityId: string, inversePatch: string, patch: string): string =>
  `VALUES ('${type}', '${NOTE.namespace}', '${NOTE.name}', '${TRUNK}', 'inactive_branch', '<tx>', '${entityId}', ` +
  `${inversePatch}, ${patch})`;

/** 每条写语句的头三个词：哪种语句、落在哪张表上。 */
const statementShapesOf = (scene: WorkingTreeScene): string[] =>
  writeStatementsOf(scene).map(sql => sql.split(' ', 3).join(' '));

/** 对不上的那个单元：只报身份与操作。 */
const mismatchAt = (commitId: string, unit: CommitChangeUnitContent) => ({
  ok: false,
  reason: 'precondition_mismatch',
  commitId,
  unitId: unit.unitId,
  namespace: unit.namespace,
  entity: unit.entity,
  entityId: unit.entityId,
  operation: unit.operation
});

/** 变更日志 `INSERT` 里的字面量：字符串去引号、`NULL` 为 `null`，按出现顺序。 */
const literalsOf = (values: string): (string | null)[] =>
  [...values.matchAll(/'((?:[^']|'')*)'|NULL/g)].map(match => match[1]?.replaceAll("''", "'") ?? null);

/** 补丁列的字面量还原成对象。 */
const patchOf = (literal: string | null): Record<string, unknown> | null =>
  literal === null ? null : (JSON.parse(literal) as Record<string, unknown>);

/**
 * 布景替库执行变更日志那条 `INSERT`：按列序落一行、id 自增，与真实库上的触发器之外的写一样留下痕迹。
 *
 * @remarks
 * 只认导入写变更日志的那一种语句（列序见 `import-to-branch-command.ts` 的 `appendBranchChanges`）；挂载点 1 在事务末尾的增量读
 * 才看得见这些行——不认领的话，它们会被当成本事务里的普通写来捕获。
 */
const materializeChangeInsert = (sql: string, rowsOf: (EntityClass: typeof AiaoRxChange) => object[]): unknown[][] => {
  const values = new RegExp(`^INSERT INTO ${CHANGE_TABLE} \\(.*?\\) VALUES \\((.*)\\)$`).exec(sql)?.[1];
  if (values === undefined) return [];
  const [type, namespace, entity, branchId, tableSetSuffix, transactionId, entityId, inversePatch, patch] =
    literalsOf(values);
  const rows = rowsOf(AiaoRxChange) as { id: number }[];
  rows.push({
    id: Math.max(0, ...rows.map(row => row.id)) + 1,
    ...{ type, namespace, entity, branchId, tableSetSuffix, transactionId, entityId },
    inversePatch: patchOf(inversePatch),
    patch: patchOf(patch),
    revertChangeId: null,
    rejectedAt: null
  } as { id: number });
  return [];
};

describe('被拒是返回值，零写入（US-332）', () => {
  it('挂在可写检出位上：not_main_checkout', async () => {
    const scene = sceneWithTrunk({ tableSet: WorktreeTableSet.of('wt_import', []) });

    expect(await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [H] })])).toEqual({
      ok: false,
      reason: 'not_main_checkout'
    });
    expect(writesOf(scene)).toEqual([]);
  });

  it('目标分支不存在：抛错——目标是调用方建的，缺了不是「被拒」', async () => {
    const scene = sceneWithTrunk();

    await expect(
      importWorkingTreeCommitsToBranch(
        scene.probe.executor,
        scene.context,
        environmentOf(scene),
        'ghost',
        [recordOf({ commitId: R1, parentIds: [H] })],
        CREDENTIALS
      )
    ).rejects.toThrow('分支 ghost 不存在');
    expect(writesOf(scene)).toEqual([]);
  });

  it('目标是主检出位上的激活分支：branch_checked_out，要走 importCommits()', async () => {
    const scene = sceneWithTrunk();

    const result = await importWorkingTreeCommitsToBranch(
      scene.probe.executor,
      scene.context,
      environmentOf(scene),
      SCENE_BRANCH_ID,
      [recordOf({ commitId: R1, parentIds: [H] })],
      { expectedHeadRevision: 3 }
    );

    expect(result).toEqual({ ok: false, reason: 'branch_checked_out' });
    expect(writesOf(scene)).toEqual([]);
  });

  it('目标被可写检出位持有：同样是 branch_checked_out——它的数据在影子表里', async () => {
    const scene = createWorkingTreeScene({ headCommitId: H, headRevision: 3 });
    seedBranch(scene, TRUNK, { headCommitId: H, headRevision: TRUNK_REVISION, activeKey: 'wt-held' });

    expect(await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [H] })])).toEqual({
      ok: false,
      reason: 'branch_checked_out'
    });
    expect(writesOf(scene)).toEqual([]);
  });

  it('HEAD revision 对不上：conflict，带上目标分支的真实值', async () => {
    const scene = sceneWithTrunk();

    const result = await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [H] })], {
      expectedHeadRevision: TRUNK_REVISION - 1
    });

    expect(result).toEqual({
      ok: false,
      reason: 'conflict',
      conflict: { kind: 'head_revision', expected: TRUNK_REVISION - 1, actual: TRUNK_REVISION, branchId: TRUNK }
    });
    expect(writesOf(scene)).toEqual([]);
  });

  it('目标分支的工作树有未提交条目：dirty_working_tree', async () => {
    const scene = sceneWithTrunk();
    scene.addEntry({ branchId: TRUNK });
    (scene.probe.rowsOf(WorkingTreeState) as WorkingTreeState[])
      .filter(row => row.branchId === TRUNK)
      .forEach(row => (row.entryCount = 1));

    expect(await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [H] })])).toEqual({
      ok: false,
      reason: 'dirty_working_tree'
    });
    expect(writesOf(scene)).toEqual([]);
    expect(scene.probe.rowsOf(WorkingTreeEntry)).toHaveLength(1);
  });

  it('目标分支有未结束的恢复会话：同样是 dirty_working_tree', async () => {
    const scene = sceneWithTrunk();
    const session = scene.addRestoreSession({
      targetCommitId: ROOT,
      expectedHeadRevision: TRUNK_REVISION,
      expectedWorkingTreeRevision: 0,
      status: 'active'
    });
    session.branchId = TRUNK;
    session.activeKey = TRUNK;

    expect(await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [H] })])).toEqual({
      ok: false,
      reason: 'dirty_working_tree'
    });
    expect(writesOf(scene)).toEqual([]);
  });

  it('批次形状不对：invalid_batch', async () => {
    const scene = sceneWithTrunk();

    expect(await importToTrunk(scene, [])).toEqual({
      ok: false,
      reason: 'invalid_batch',
      problem: 'empty_batch',
      commitId: null
    });
    expect(writesOf(scene)).toEqual([]);
  });

  it('内容判定不过（指纹与内容不符）：fingerprint_mismatch', async () => {
    const scene = sceneWithTrunk();
    const tampered = { ...recordOf({ commitId: R1, parentIds: [H] }), message: '被改过的消息' };

    expect(await importToTrunk(scene, [tampered])).toEqual({
      ok: false,
      reason: 'fingerprint_mismatch',
      commitId: R1
    });
    expect(writesOf(scene)).toEqual([]);
  });

  it('链首的父不是目标分支的头：not_fast_forward，带上目标分支的头', async () => {
    const scene = sceneWithTrunk();

    expect(await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [ROOT] })])).toEqual({
      ok: false,
      reason: 'not_fast_forward',
      headCommitId: H
    });
    expect(writesOf(scene)).toEqual([]);
  });

  it('要写的实体走通用同步推送：unsupported_entity / synced', async () => {
    const scene = sceneWithTrunk();
    const environment = {
      ...environmentOf(scene),
      entitySync: createEntitySyncResolver({
        type: SyncType.Full,
        local: { adapter: 'local' },
        remote: { adapter: 'remote' }
      })
    };

    const result = await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [H] })], CREDENTIALS, environment);

    expect(result).toMatchObject({ ok: false, reason: 'unsupported_entity', problem: 'synced', commitId: R1 });
    expect(writesOf(scene)).toEqual([]);
  });

  it('HEAD 的 CAS 没命中：conflict，CAS 是唯一一条写语句，节点与变更日志一行都不写', async () => {
    const scene = sceneWithTrunk({ rowsAffected: 0 });

    const result = await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [H] })]);

    expect(result).toEqual({
      ok: false,
      reason: 'conflict',
      conflict: { kind: 'head_revision', expected: TRUNK_REVISION, actual: TRUNK_REVISION, branchId: TRUNK }
    });
    expect(writeStatementsOf(scene)).toEqual([
      buildAdvanceHeadCas(
        fakeTableRef(CommitBranchRef),
        { branchId: TRUNK, branchGeneration: 1, expectedHeadRevision: TRUNK_REVISION },
        R1
      )
    ]);
    expect(scene.probe.saved).toEqual([]);
  });
});

describe('什么都不做的成功：新头已在目标分支的历史里', () => {
  it('新头就是目标分支的头：零写入，HEAD revision 不涨', async () => {
    const scene = sceneWithTrunk();

    const result = await importToTrunk(scene, [
      recordOf({ commitId: ROOT, parentIds: [], kind: 'baseline' }),
      recordOf({ commitId: H, parentIds: [ROOT], units: [unitOf('note-h', 'insert', { title: 'H' }, null)] })
    ]);

    expect(result).toEqual({
      ok: true,
      headCommitId: H,
      headRevision: TRUNK_REVISION,
      importedCount: 0,
      appliedCount: 0
    });
    expect(writesOf(scene)).toEqual([]);
  });

  it('新头是目标分支头的祖先：contained，零写入', async () => {
    const scene = sceneWithTrunk({ trunkHead: R1 });
    seedLocalCommit(scene, { commitId: R1, parentIds: [H] });

    const result = await importToTrunk(scene, [recordOf({ commitId: ROOT, parentIds: [], kind: 'baseline' })]);

    expect(result).toEqual({
      ok: true,
      headCommitId: R1,
      headRevision: TRUNK_REVISION,
      importedCount: 0,
      appliedCount: 0
    });
    expect(writesOf(scene)).toEqual([]);
  });
});

describe('落盘：只推进目标分支的头与变更日志，业务表一行不动', () => {
  /** 两个远端提交：插入、带簿记字段的更新；删除、只剩簿记字段的更新。 */
  const twoCommits = () => {
    const first = recordOf({
      commitId: R1,
      parentIds: [H],
      units: [
        unitOf('note-a', 'insert', { title: 'A' }, null),
        unitOf(
          'note-h',
          'update',
          { title: 'H1', updatedAt: '2026-11-01T00:00:00.000Z' },
          { title: 'H', updatedAt: '2026-10-01T00:00:00.000Z' }
        )
      ]
    });
    const second = recordOf({
      commitId: R2,
      parentIds: [R1],
      units: [
        unitOf('note-a', 'delete', null, { title: 'A' }),
        unitOf(
          'note-h',
          'update',
          { updatedAt: '2026-11-02T00:00:00.000Z' },
          { updatedAt: '2026-11-01T00:00:00.000Z' },
          { unitId: 'unit-note-h-touch' }
        )
      ]
    });
    return [first, second];
  };

  it('先打目标分支 HEAD 的 CAS，再写变更日志行，最后推目标分支的工作树基线', async () => {
    const scene = sceneWithTrunk();

    const result = await importToTrunk(scene, twoCommits());

    expect(result).toEqual({
      ok: true,
      headCommitId: R2,
      headRevision: TRUNK_REVISION + 1,
      importedCount: 2,
      appliedCount: 2
    });
    expect(writeStatementsOf(scene)[0]).toBe(
      buildAdvanceHeadCas(
        fakeTableRef(CommitBranchRef),
        { branchId: TRUNK, branchGeneration: 1, expectedHeadRevision: TRUNK_REVISION },
        R2
      )
    );
    expect(statementShapesOf(scene)).toEqual([
      `UPDATE ${fakeTableRef(CommitBranchRef)} SET`,
      `INSERT INTO ${CHANGE_TABLE}`,
      `INSERT INTO ${CHANGE_TABLE}`,
      `INSERT INTO ${CHANGE_TABLE}`,
      `UPDATE ${fakeTableRef(WorkingTreeState)} SET`
    ]);
    expect(writeStatementsOf(scene).at(-1)).toContain(`'${R2}'`);
  });

  it('单元写成目标分支名下的变更日志行：表集标记 inactive_branch、共用一个事务 id，更新去掉簿记字段，只剩簿记字段的更新不写', async () => {
    const scene = sceneWithTrunk();

    await importToTrunk(scene, twoCommits());

    expect(changeInsertsOf(scene)).toEqual([
      loggedRow('INSERT', 'note-a', NULL, json({ title: 'A' })),
      loggedRow('UPDATE', 'note-h', json({ title: 'H', updatedAt: '2026-10-01T00:00:00.000Z' }), json({ title: 'H1' })),
      loggedRow('DELETE', 'note-a', json({ title: 'A' }), NULL)
    ]);
    expect(transactionIdsOf(scene)).toHaveLength(1);
  });

  it('业务表与激活分支一格不动：一次 mergeChanges 都不发，激活分支的头与业务行原样', async () => {
    const scene = sceneWithTrunk();

    await importToTrunk(scene, twoCommits());

    expect(scene.probe.executor.mergeChanges).not.toHaveBeenCalled();
    expect(scene.probe.rowsOf(SceneNote)).toEqual([{ id: 'note-h', title: 'H' }]);
    expect(scene.probe.rowsOf(CommitBranchRef)).toContainEqual(
      expect.objectContaining({ id: SCENE_BRANCH_ID, headCommitId: H, headRevision: 3 })
    );
  });

  it('提交节点原样入库，每个叠上的提交在目标分支名下记一次分叉点', async () => {
    const scene = sceneWithTrunk();

    await importToTrunk(scene, twoCommits());

    expect((scene.probe.rowsOf(Commit) as Commit[]).map(commit => commit.id)).toEqual([ROOT, H, R1, R2]);
    expect(
      (scene.probe.rowsOf(CommitForkPoint) as CommitForkPoint[]).map(row => ({ id: row.id, branchId: row.branchId }))
    ).toEqual([
      { id: R1, branchId: TRUNK },
      { id: R2, branchId: TRUNK }
    ]);
  });
});

describe('快进链落在本库已有的提交上：在激活分支上提交过、被服务端快进进主干的那些', () => {
  /** 激活分支上提交过的 L1（H 之后，两个单元）；它在激活分支名下已有分叉点。 */
  const L1 = '01937000-0000-7000-8000-0000000000c1';

  const sceneWithLocalL1 = (units: readonly CommitChangeUnitContent[]): WorkingTreeScene => {
    const scene = sceneWithTrunk();
    seedLocalCommit(scene, { commitId: L1, parentIds: [H], units });
    const forkPoint = scene.database.entityManager.instantiate(CommitForkPoint);
    Object.assign(forkPoint, {
      id: L1,
      branchId: SCENE_BRANCH_ID,
      changeId: 7,
      revertedCount: 0,
      maxRevertChangeId: null
    });
    scene.probe.seed(CommitForkPoint, [forkPoint]);
    // 分叉点指着的那条变更还在激活分支名下：记录没指空，沿用
    const change = scene.database.entityManager.instantiate(AiaoRxChange);
    Object.assign(change, { id: 7, branchId: SCENE_BRANCH_ID, revertChangeId: null, rejectedAt: null });
    scene.probe.seed(AiaoRxChange, [change]);
    return scene;
  };

  const L1_UNITS = [unitOf('note-p', 'insert', { title: 'P' }, null), unitOf('note-q', 'insert', { title: 'Q' }, null)];

  it('不在批次里的那一个从本库读单元，按 sequence 写成变更日志行；它已有的分叉点沿用', async () => {
    const scene = sceneWithLocalL1(L1_UNITS);
    // 落库行的读出顺序不是 sequence 顺序：写成变更日志行的次序只能由 sequence 定
    scene.probe.rowsOf(CommitChangeSet).reverse();

    const result = await importToTrunk(scene, [recordOf({ commitId: R2, parentIds: [L1] })]);

    expect(result).toEqual({
      ok: true,
      headCommitId: R2,
      headRevision: TRUNK_REVISION + 1,
      importedCount: 1,
      appliedCount: 2
    });
    expect(changeInsertsOf(scene)).toEqual([
      loggedRow('INSERT', 'note-p', NULL, json({ title: 'P' })),
      loggedRow('INSERT', 'note-q', NULL, json({ title: 'Q' })),
      loggedRow('INSERT', `note-${R2.slice(-2)}`, NULL, json({ title: 'x' }))
    ]);
    expect(
      (scene.probe.rowsOf(CommitForkPoint) as CommitForkPoint[]).map(row => ({ id: row.id, branchId: row.branchId }))
    ).toEqual([
      { id: L1, branchId: SCENE_BRANCH_ID },
      { id: R2, branchId: TRUNK }
    ]);
  });

  it('它已有的分叉点指空了（提交时所在的分支删掉过）：改指到目标分支上，不沿用', async () => {
    const scene = sceneWithLocalL1(L1_UNITS);
    scene.probe.rowsOf(AiaoRxChange).splice(0);

    await importToTrunk(scene, [recordOf({ commitId: R2, parentIds: [L1] })]);

    expect(
      (scene.probe.rowsOf(CommitForkPoint) as CommitForkPoint[]).map(row => ({ id: row.id, branchId: row.branchId }))
    ).toEqual([
      { id: L1, branchId: TRUNK },
      { id: R2, branchId: TRUNK }
    ]);
  });

  it('批次里的提交本库全有：一个节点都不写，变更日志照样写——落没落到目标分支上看可达性，不是存在性', async () => {
    const scene = sceneWithLocalL1(L1_UNITS);

    const result = await importToTrunk(scene, [recordOf({ commitId: L1, parentIds: [H], units: L1_UNITS })]);

    expect(result).toEqual({
      ok: true,
      headCommitId: L1,
      headRevision: TRUNK_REVISION + 1,
      importedCount: 0,
      appliedCount: 1
    });
    expect(scene.probe.saved.filter(row => row instanceof Commit)).toEqual([]);
    expect(changeInsertsOf(scene)).toHaveLength(2);
  });

  it('本库那个提交指向客户端已经去掉的实体：unsupported_entity / unregistered，零写入', async () => {
    const ghost = unitOf('ghost-1', 'insert', { name: '?' }, null, { entity: 'Ghost' });
    const scene = sceneWithLocalL1([ghost]);

    const result = await importToTrunk(scene, [recordOf({ commitId: R2, parentIds: [L1] })]);

    expect(result).toEqual({
      ok: false,
      reason: 'unsupported_entity',
      problem: 'unregistered',
      commitId: L1,
      namespace: NOTE.namespace,
      entity: 'Ghost'
    });
    expect(writesOf(scene)).toEqual([]);
  });
});

describe('目标分支之外的历史坏了：第一父链走不通就不是快进，不挂起、不判损坏', () => {
  const C1 = '01937000-0000-7000-8000-0000000000d1';
  const C2 = '01937000-0000-7000-8000-0000000000d2';
  const GONE = '01937000-0000-7000-8000-0000000000d9';

  it('本库的第一父链成环：not_fast_forward', async () => {
    const scene = sceneWithTrunk();
    seedLocalCommit(scene, { commitId: C1, parentIds: [C2] });
    seedLocalCommit(scene, { commitId: C2, parentIds: [C1] });

    expect(await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [C1] })])).toEqual({
      ok: false,
      reason: 'not_fast_forward',
      headCommitId: H
    });
    expect(writesOf(scene)).toEqual([]);
  });

  it('本库的第一父链指向一个读不回来的提交：not_fast_forward', async () => {
    const scene = sceneWithTrunk();
    seedLocalCommit(scene, { commitId: C1, parentIds: [GONE] });

    expect(await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [C1] })])).toEqual({
      ok: false,
      reason: 'not_fast_forward',
      headCommitId: H
    });
    expect(writesOf(scene)).toEqual([]);
  });
});

describe('前像按目标分支的数据核对：业务表叠上「切到目标分支」的增量', () => {
  /**
   * 激活分支 `main` 上插入过 `note-m`、`note-n`（业务表里有）；目标分支从 `main` 的根分叉，自己插入了 `note-t`、`note-u`，
   * 改过 `note-h`、`note-k`。于是在目标分支上：`note-m` / `note-n` 不在，`note-t` / `note-u` 在，`note-h` 的标题是 `H-trunk`。
   */
  const sceneWithDivergedTrunk = (): WorkingTreeScene => {
    const scene = sceneWithTrunk({
      notes: [
        { id: 'note-h', title: 'H' },
        { id: 'note-k', title: 'K' },
        { id: 'note-m', title: 'M' },
        { id: 'note-n', title: 'N' }
      ]
    });
    scene.probe.seed(AiaoRxChange, [
      changeRow(1, SCENE_BRANCH_ID, 'INSERT', 'note-m', { title: 'M' }, null),
      changeRow(2, SCENE_BRANCH_ID, 'INSERT', 'note-n', { title: 'N' }, null),
      changeRow(3, TRUNK, 'INSERT', 'note-t', { title: 'T' }, null),
      changeRow(4, TRUNK, 'INSERT', 'note-u', { title: 'U' }, null),
      changeRow(5, TRUNK, 'UPDATE', 'note-h', { title: 'H-trunk' }, { title: 'H' }),
      changeRow(6, TRUNK, 'UPDATE', 'note-k', { title: 'K-trunk' }, { title: 'K' })
    ]);
    return scene;
  };

  it('前像按业务表（激活分支）算的提交被拒：目标分支上那一行已经是另一个值', async () => {
    const scene = sceneWithDivergedTrunk();
    const unit = unitOf('note-h', 'update', { title: 'H2' }, { title: 'H' });

    const result = await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [H], units: [unit] })]);

    expect(result).toEqual(mismatchAt(R1, unit));
    expect(writesOf(scene)).toEqual([]);
  });

  it('前像按目标分支算的提交放行：改目标分支改过的行、改只在目标分支上的行、插回目标分支上没有的行', async () => {
    const scene = sceneWithDivergedTrunk();
    const units = [
      unitOf('note-h', 'update', { title: 'H2' }, { title: 'H-trunk' }),
      unitOf('note-t', 'update', { title: 'T2' }, { title: 'T' }),
      unitOf('note-m', 'insert', { title: 'M2' }, null)
    ];

    const result = await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [H], units })]);

    expect(result).toMatchObject({ ok: true, headCommitId: R1, appliedCount: 1 });
    expect(changeInsertsOf(scene)).toEqual([
      loggedRow('UPDATE', 'note-h', json({ title: 'H-trunk' }), json({ title: 'H2' })),
      loggedRow('UPDATE', 'note-t', json({ title: 'T' }), json({ title: 'T2' })),
      loggedRow('INSERT', 'note-m', NULL, json({ title: 'M2' }))
    ]);
    expect(scene.probe.executor.mergeChanges).not.toHaveBeenCalled();
  });

  it('只在激活分支上的行，在目标分支上不在：改它的提交被拒', async () => {
    const scene = sceneWithDivergedTrunk();
    const unit = unitOf('note-m', 'update', { title: 'M2' }, { title: 'M' });

    const result = await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [H], units: [unit] })]);

    expect(result).toEqual(mismatchAt(R1, unit));
    expect(writesOf(scene)).toEqual([]);
  });
});

describe('空的目标分支：链可以从另一个根开始（行数按目标分支算）', () => {
  /** 远端从它自己的根开始的一段链。 */
  const remoteChain = () => [
    recordOf({ commitId: REMOTE_ROOT, parentIds: [], kind: 'baseline' }),
    recordOf({
      commitId: R1,
      parentIds: [REMOTE_ROOT],
      units: [unitOf('note-m', 'insert', { title: '远端的 M' }, null)]
    })
  ];

  it('业务表上的行都只在激活分支上（切到目标分支会删掉）：目标分支是空的，整条链入库、叠上', async () => {
    const scene = sceneWithEmptyTrunk([
      { id: 'note-m', title: 'M' },
      { id: 'note-n', title: 'N' }
    ]);
    scene.probe.seed(AiaoRxChange, [
      changeRow(1, SCENE_BRANCH_ID, 'INSERT', 'note-m', { title: 'M' }, null),
      changeRow(2, SCENE_BRANCH_ID, 'INSERT', 'note-n', { title: 'N' }, null)
    ]);

    const result = await importToTrunk(scene, remoteChain());

    expect(result).toEqual({
      ok: true,
      headCommitId: R1,
      headRevision: TRUNK_REVISION + 1,
      importedCount: 2,
      appliedCount: 2
    });
    expect(changeInsertsOf(scene)).toEqual([loggedRow('INSERT', 'note-m', NULL, json({ title: '远端的 M' }))]);
  });

  it('业务表上有不归任何分支变更的行（目标分支上也在）：不是空分支，not_fast_forward', async () => {
    const scene = sceneWithEmptyTrunk([
      { id: 'note-m', title: 'M' },
      { id: 'note-h', title: 'H' }
    ]);
    scene.probe.seed(AiaoRxChange, [changeRow(1, SCENE_BRANCH_ID, 'INSERT', 'note-m', { title: 'M' }, null)]);

    expect(await importToTrunk(scene, remoteChain())).toEqual({
      ok: false,
      reason: 'not_fast_forward',
      headCommitId: TRUNK_ROOT
    });
    expect(writesOf(scene)).toEqual([]);
  });
});

describe('浅导入到目标分支（US-329）', () => {
  /** 浅边界之外那个提交时的数据：一行笔记。 */
  const shallowBase: CommitShallowBase = {
    parentId: BEYOND,
    rows: [unitOf('note-s', 'insert', { title: 'S' }, null, { unitId: 'unit-base-s' })]
  };

  it('只收最近一段：起点数据排在第一个提交之前写成变更日志行，链首登记为浅边界', async () => {
    const scene = sceneWithEmptyTrunk([]);

    const result = await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [BEYOND] })], {
      ...CREDENTIALS,
      shallow: shallowBase
    });

    expect(result).toEqual({
      ok: true,
      headCommitId: R1,
      headRevision: TRUNK_REVISION + 1,
      importedCount: 1,
      appliedCount: 1
    });
    expect(changeInsertsOf(scene)).toEqual([
      loggedRow('INSERT', 'note-s', NULL, json({ title: 'S' })),
      loggedRow('INSERT', `note-${R1.slice(-2)}`, NULL, json({ title: 'x' }))
    ]);
    expect(transactionIdsOf(scene)).toHaveLength(1);
    expect((scene.probe.rowsOf(CommitShallow) as CommitShallow[]).map(row => row.id)).toEqual([R1]);
  });

  it.each<[string, CommitImportBatchProblem, unknown]>([
    ['插入缺正向补丁', 'invalid_unit', [unitOf('note-s', 'insert', null, null)]],
    ['修改缺反向补丁', 'invalid_unit', [unitOf('note-s', 'update', { title: 'S' }, null)]],
    ['rows 不是数组', 'invalid_units', null]
  ])('起点数据%s：%s，commitId 为 null，零写入', async (_case, problem, rows) => {
    const scene = sceneWithEmptyTrunk([]);
    const malformed = { parentId: BEYOND, rows: rows as CommitShallowBase['rows'] };

    const result = await importToTrunk(scene, [recordOf({ commitId: R1, parentIds: [BEYOND] })], {
      ...CREDENTIALS,
      shallow: malformed
    });

    expect(result).toEqual({ ok: false, reason: 'invalid_batch', problem, commitId: null });
    expect(writesOf(scene)).toEqual([]);
  });

  it('加深：批次的头正是已登记边界缺的父——只写节点、挪边界，目标分支的头与变更日志不动', async () => {
    const scene = sceneWithTrunk({ trunkHead: R1 });
    seedLocalCommit(scene, { commitId: R1, parentIds: [BEYOND] });
    const registered = scene.database.entityManager.instantiate(CommitShallow);
    registered.id = R1;
    scene.probe.seed(CommitShallow, [registered]);

    const result = await importToTrunk(scene, [recordOf({ commitId: BEYOND, parentIds: [FURTHER] })], {
      ...CREDENTIALS,
      shallow: { parentId: FURTHER, rows: [] }
    });

    expect(result).toEqual({
      ok: true,
      headCommitId: R1,
      headRevision: TRUNK_REVISION,
      importedCount: 1,
      appliedCount: 0
    });
    expect((scene.probe.rowsOf(CommitShallow) as CommitShallow[]).map(row => row.id)).toEqual([BEYOND]);
    expect(changeInsertsOf(scene)).toEqual([]);
    expect(statementShapesOf(scene)).toEqual([]);
  });
});

describe('门面 importCommitsToBranch()（US-332）', () => {
  it('在一笔受管事务里跑，导入环境从宿主现取；不经 commits$ 发事件', async () => {
    const scene = sceneWithTrunk();
    const openTransaction = scene.adapter.transaction;
    const seen: unknown[] = [];
    scene.manager.commits$.subscribe(event => seen.push(event));

    const result = await scene.manager.importCommitsToBranch(
      TRUNK,
      [recordOf({ commitId: R1, parentIds: [H] })],
      CREDENTIALS
    );

    expect(result).toEqual({
      ok: true,
      headCommitId: R1,
      headRevision: TRUNK_REVISION + 1,
      importedCount: 1,
      appliedCount: 1
    });
    expect(openTransaction).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
  });

  it('捕获运行时装着时：目标分支名下的变更行记成已认领，不当成激活分支上的写捕获进它的工作树', async () => {
    const scene = sceneWithTrunk({
      onQuery: (sql, rowsOf) => [...answerBusinessSelect(sql, rowsOf), ...materializeChangeInsert(sql, rowsOf)]
    });
    // 第一次受管调用之后门面补装捕获：之后的每一笔事务都经挂载点 1，事务末尾按变更日志增量捕获
    await scene.manager.status();
    expect(scene.adapter.workingTreeCaptureHook).toBeDefined();

    const result = await scene.manager.importCommitsToBranch(
      TRUNK,
      [recordOf({ commitId: R1, parentIds: [H] })],
      CREDENTIALS
    );

    expect(result).toMatchObject({ ok: true, headCommitId: R1, appliedCount: 1 });
    expect(scene.probe.rowsOf(AiaoRxChange)).toEqual([
      expect.objectContaining({ branchId: TRUNK, tableSetSuffix: 'inactive_branch', entityId: `note-${R1.slice(-2)}` })
    ]);
    expect(scene.probe.rowsOf(WorkingTreeEntry)).toEqual([]);
    expect(await scene.manager.status()).toMatchObject({ branchId: SCENE_BRANCH_ID, entryCount: 0 });
  });
});
