/**
 * @fileoverview 导入到非激活分支（US-332）与浅导入（US-329）两组用例共用的交换记录与布景。
 *
 * @remarks
 * 形状与 `import-commits.spec.ts` 里那一份相同：单元是落库形态、指纹由写路径同一个函数现算、本库已有的提交经
 * `buildCommitRows()` 造（损坏守卫才认）。底层仍是 `createCommitGraphProbe()` 那个不执行 SQL 的替身，
 * 业务表的 `SELECT … IN (…)` 由 {@link answerBusinessSelect} 按布景塞进去的行应答。
 */

import { AiaoRxBranch, getEntityMetadata, type EntityType } from '@aiao/rx';
import type { CommitChangeUnitContent } from '../../../commit/change-unit.js';
import { computeCommitContentFingerprint } from '../../../commit/change-unit.js';
import { CommitBranchRef } from '../../../commit/commit-branch-ref.entity.js';
import { CommitChangeSet } from '../../../commit/commit-change-set.entity.js';
import type { CommitExchangeRecord } from '../../../commit/commit-exchange.js';
import { deriveImportedCommitOperationId } from '../../../commit/commit-idempotency.js';
import type { CommitKind } from '../../../commit/commit.entity.js';
import { Commit } from '../../../commit/commit.entity.js';
import { buildCommitRows } from '../../../commit/write-commit.js';
import { buildDatabaseVersionedDomain, businessEntitiesOf } from '../../../working-tree/database-versioned-domain.js';
import type { CommitImportEnvironment } from '../../../working-tree/import-command.js';
import { WorkingTreeState } from '../../../working-tree/working-tree-state.entity.js';
import { fakeTableRef } from '../../fixtures/fake-table-ref.js';
import { SceneNote, SceneSecret, type WorkingTreeScene } from './working-tree-scene.js';

/** 场景里的笔记实体身份；单元默认指向它。 */
export const NOTE = getEntityMetadata(SceneNote);

/** 远端那一份时间：与本机时钟无关，原样入库。 */
const REMOTE_TIME = new Date('2026-11-01T08:30:00.000Z');

/**
 * 一个落库形态的单元；身份默认指向 {@link NOTE}。
 *
 * @param entityId - 行主键
 * @param operation - 操作
 * @param patch - 正向补丁
 * @param inversePatch - 反向补丁
 * @param overrides - 要另拨的字段（实体身份、单元 id 等）
 * @returns 单元
 */
export const unitOf = (
  entityId: string,
  operation: CommitChangeUnitContent['operation'],
  patch: Record<string, unknown> | null,
  inversePatch: Record<string, unknown> | null,
  overrides: Partial<CommitChangeUnitContent> = {}
): CommitChangeUnitContent => ({
  unitId: `unit-${entityId}-${operation}`,
  transactionId: null,
  namespace: NOTE.namespace,
  entity: NOTE.name,
  entityId,
  operation,
  patch,
  inversePatch,
  origin: 'local',
  ...overrides
});

/** 一条记录的可拨字段；没给的按种类补默认值，指纹按内容现算。 */
export interface RecordSeed {
  readonly commitId: string;
  readonly parentIds: readonly string[];
  readonly units?: readonly CommitChangeUnitContent[];
  readonly kind?: CommitKind;
}

/**
 * 造一条自洽的交换记录：指纹由写路径同一个函数算。
 *
 * @param seed - 见 {@link RecordSeed}
 * @returns 交换记录
 */
export const recordOf = (seed: RecordSeed): CommitExchangeRecord => {
  const kind = seed.kind ?? (seed.parentIds.length > 1 ? 'merge' : 'normal');
  const system = kind === 'baseline' || kind === 'branch_baseline';
  const message = system ? '远端的基线' : `远端提交 ${seed.commitId.slice(-2)}`;
  const authorId = system ? null : 'server-alice';
  const units =
    seed.units ?? (system ? [] : [unitOf(`note-${seed.commitId.slice(-2)}`, 'insert', { title: 'x' }, null)]);
  return {
    commitId: seed.commitId,
    parentIds: seed.parentIds,
    kind,
    message,
    authorId,
    createdAt: REMOTE_TIME,
    contentFingerprint: computeCommitContentFingerprint({
      kind,
      parentIds: seed.parentIds,
      message,
      author: authorId,
      units
    }),
    units
  };
};

/**
 * 往场景里塞一个本库已有的提交（经写路径的 `buildCommitRows()`，守卫才认）。
 *
 * @param scene - 目标场景
 * @param seed - 见 {@link RecordSeed}
 * @returns 塞进去的提交行
 */
export const seedLocalCommit = (scene: WorkingTreeScene, seed: RecordSeed): Commit => {
  const record = recordOf(seed);
  const { commit, changeSets } = buildCommitRows(scene.database.entityManager, {
    id: record.commitId,
    kind: record.kind,
    parentIds: record.parentIds,
    message: record.message,
    author: record.authorId,
    operationId: deriveImportedCommitOperationId(`local-${record.commitId}`),
    units: record.units
  });
  commit.createdAt = new Date('2026-10-01T00:00:00.000Z');
  scene.probe.seed(Commit, [commit]);
  scene.probe.seed(CommitChangeSet, changeSets);
  return commit;
};

/** 业务表的物理名 → 实体；{@link answerBusinessSelect} 只认这几张表。 */
const BUSINESS_TABLES: ReadonlyMap<string, EntityType> = new Map<string, EntityType>([
  [fakeTableRef(SceneNote), SceneNote],
  [fakeTableRef(SceneSecret), SceneSecret]
]);

/** 语句里一个带引号的列名；`CAST("col" AS TEXT)` 里那一个也是它。 */
const QUOTED_COLUMN = /"([^"]+)"/;

/**
 * 替身对前像核对那条 `SELECT <列> FROM <表> WHERE <主键> IN (<字面量>)` 的应答。
 *
 * @param sql - 发出的语句
 * @param rowsOf - 探针各表当前的行
 * @returns 按语句里的列序取值的行；认不出的语句交回空结果集
 */
export const answerBusinessSelect = (sql: string, rowsOf: (EntityClass: EntityType) => object[]): unknown[][] => {
  const match = /^SELECT (.+) FROM (\S+) WHERE \S+ IN \((.*)\)$/.exec(sql);
  const EntityClass = match ? BUSINESS_TABLES.get(match[2]) : undefined;
  if (!match || !EntityClass) return [];
  const columns = match[1].split(', ').map(column => QUOTED_COLUMN.exec(column)?.[1] ?? column);
  const ids = new Set([...match[3].matchAll(/'((?:[^']|'')*)'/g)].map(literal => literal[1].replaceAll("''", "'")));
  return (rowsOf(EntityClass) as Record<string, unknown>[])
    .filter(row => ids.has(String(row['id'])))
    .map(row => columns.map(column => row[column] ?? null));
};

/**
 * 与捕获运行时同一个构造：版本化域、业务实体、同步配置解析器。
 *
 * @param scene - 场景
 * @returns 导入环境
 */
export const environmentOf = (scene: WorkingTreeScene): CommitImportEnvironment => ({
  domain: buildDatabaseVersionedDomain(scene.adapter, scene.database.config.entities, scene.database.entitySync),
  businessEntities: businessEntitiesOf(scene.database.config.entities),
  findMetadata: (entity, namespace) => scene.database.schemaManager.getEntityMetadata(entity, namespace),
  entitySync: scene.database.entitySync
});

/** 执行器上会改持久状态的那几种调用（`query` 另按语句判）。 */
const WRITE_STEPS: ReadonlySet<string> = new Set(['saveMany', 'removeMany', 'mergeChanges', 'mutations']);

/**
 * 发出的写语句，按顺序；前像核对与损坏守卫的 `SELECT` 不在其中。
 *
 * @param scene - 场景
 * @returns 写语句
 */
export const writeStatementsOf = (scene: WorkingTreeScene): string[] =>
  scene.probe.statements.filter(sql => !sql.startsWith('SELECT '));

/**
 * 执行器上的写：写语句在前，落行与改业务表的调用在后。被拒的导入一样都不该有。
 *
 * @param scene - 场景
 * @returns 写语句与写调用
 */
export const writesOf = (scene: WorkingTreeScene): string[] => [
  ...writeStatementsOf(scene),
  ...scene.probe.trace.filter(step => WRITE_STEPS.has(step))
];

/** {@link seedBranch} 的可拨字段；没给的是「从激活分支的分叉点建出、没人检出、工作树干净」的一条分支。 */
export interface BranchSeed {
  /** 父分支；默认场景的激活分支 `main` */
  readonly parentId?: string | null;
  /** 分叉点变更 id；默认 `null`（父分支的根） */
  readonly fromChangeId?: number | null;
  /** 是不是主检出位上的激活分支；默认 `false` */
  readonly activated?: boolean;
  /** 持有它的检出位；默认 `null`（没人持有） */
  readonly activeKey?: string | null;
  /** 分支头；默认 `null` */
  readonly headCommitId?: string | null;
  /** 分支头的 revision；默认 0 */
  readonly headRevision?: number;
  /** 工作树里的未提交条数（冗余列）；默认 0 */
  readonly entryCount?: number;
  /** 建分支的时间；分支汇总按它排序 */
  readonly createdAt?: Date;
}

/**
 * 往场景里再塞一条分支：分支行、头行与工作树状态行，三张表各一行，与迁移 0004 给每条分支建的一致。
 *
 * @param scene - 目标场景
 * @param branchId - 分支 id
 * @param seed - 见 {@link BranchSeed}
 * @returns 三行，供用例就地改
 */
export const seedBranch = (
  scene: WorkingTreeScene,
  branchId: string,
  seed: BranchSeed = {}
): { readonly branch: AiaoRxBranch; readonly ref: CommitBranchRef; readonly state: WorkingTreeState } => {
  const { entityManager } = scene.database;
  const branch = entityManager.instantiate(AiaoRxBranch);
  branch.id = branchId;
  branch.activated = seed.activated ?? false;
  branch.activeKey = seed.activeKey ?? null;
  branch.local = true;
  branch.remote = false;
  branch.parentId = seed.parentId === undefined ? scene.branchId : seed.parentId;
  branch.fromChangeId = seed.fromChangeId ?? null;
  branch.createdAt = seed.createdAt ?? new Date('2026-02-01T00:00:00.000Z');
  scene.probe.seed(AiaoRxBranch, [branch]);

  const ref = entityManager.instantiate(CommitBranchRef);
  ref.id = branchId;
  ref.branchId = branchId;
  ref.generation = 1;
  ref.headCommitId = seed.headCommitId ?? null;
  ref.headRevision = seed.headRevision ?? 0;
  ref.status = 'ok';
  ref.corruptedAt = null;
  scene.probe.seed(CommitBranchRef, [ref]);

  const state = entityManager.instantiate(WorkingTreeState);
  state.id = branchId;
  state.branchId = branchId;
  state.baseHeadCommitId = seed.headCommitId ?? null;
  state.workingTreeRevision = 0;
  state.entryCount = seed.entryCount ?? 0;
  state.updatedAt = new Date('2026-01-01T00:00:00.000Z');
  scene.probe.seed(WorkingTreeState, [state]);
  return { branch, ref, state };
};
