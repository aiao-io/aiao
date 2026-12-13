import { CommitErrorCode } from '@aiao/rxdb-plugin-working-tree';
import { describe, expect, it } from 'vitest';
import { CollaborationError, type CommitPage, type CommitSummary } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { attentionActions, type AttentionItem } from './attention.js';
import { localCopyItem } from './local-copy-item.js';
import {
  chainEnd,
  classifyImportRejection,
  localCopyActionBlocked,
  localCopyError,
  localCopyOf,
  localCopyState,
  mergeLocalCopyItem,
  mirrorChanges,
  mirrorRecords,
  mirrorUnitKey,
  type ImportRejection
} from './local-copy-repair.js';

const clean = { entryCount: 0, restoring: false };
const dirty = { entryCount: 2, restoring: false };
const conflict: ImportRejection = {
  ok: false,
  reason: 'conflict',
  conflict: { kind: 'working_tree_revision', expected: 1, actual: 2, branchId: 'main' }
};
/** 每种被拒成因各一份（平台 `CommitImportResult` 的 `ok: false` 分支）。 */
const rejections: Readonly<Record<ImportRejection['reason'], ImportRejection>> = {
  conflict,
  not_main_checkout: { ok: false, reason: 'not_main_checkout' },
  dirty_working_tree: { ok: false, reason: 'dirty_working_tree' },
  invalid_batch: { ok: false, reason: 'invalid_batch', problem: 'empty_batch', commitId: null },
  unsupported_entity: { ok: false, reason: 'unsupported_entity', problem: 'unknown_entity', commitId: 'c1' },
  fingerprint_mismatch: { ok: false, reason: 'fingerprint_mismatch', commitId: 'c1' },
  commit_id_conflict: { ok: false, reason: 'commit_id_conflict', commitId: 'c1' },
  missing_parent: { ok: false, reason: 'missing_parent', commitId: 'c1' },
  not_fast_forward: { ok: false, reason: 'not_fast_forward', headCommitId: 'h' },
  precondition_mismatch: { ok: false, reason: 'precondition_mismatch', commitId: 'c1' }
} as never;

describe('导入被拒的归类（ADMIN-US-236 检测点 2）', () => {
  it('向主干镜像导入：工作树不干净归误写；前像不符、不能快进、缺父、同标识不同内容、指纹不符归重新载入；下发内容的问题按下发处理；工作树检出位不归本故事', () => {
    const mirror = (reason: ImportRejection['reason'], status = clean) =>
      classifyImportRejection(rejections[reason], 'mirror', status);
    expect(mirror('dirty_working_tree')).toEqual({ kind: 'local-copy', subkind: 'mirror' });
    for (const reason of [
      'precondition_mismatch',
      'not_fast_forward',
      'missing_parent',
      'commit_id_conflict',
      'fingerprint_mismatch'
    ] as const)
      expect(mirror(reason), reason).toEqual({ kind: 'local-copy', subkind: 'reload' });
    expect(mirror('invalid_batch')).toEqual({ kind: 'invalid' });
    expect(mirror('unsupported_entity')).toEqual({ kind: 'invalid' });
    expect(mirror('not_main_checkout')).toEqual({ kind: 'unclassified' });
  });

  it('向主干镜像导入时捕获位对不上：重读的工作树有条目或在恢复中归误写，否则只是期间有并发动作、不是副本坏了', () => {
    expect(classifyImportRejection(conflict, 'mirror', dirty)).toEqual({ kind: 'local-copy', subkind: 'mirror' });
    expect(classifyImportRejection(conflict, 'mirror', { entryCount: 0, restoring: true })).toEqual({
      kind: 'local-copy',
      subkind: 'mirror'
    });
    expect(classifyImportRejection(conflict, 'mirror', clean)).toEqual({ kind: 'stale' });
  });

  it('向当前分支导入：本机有修改仍是「先处理本机修改」，不能快进仍按分叉（ADMIN-US-232），只有四种内容成因归重新载入', () => {
    const branch = (reason: ImportRejection['reason']) => classifyImportRejection(rejections[reason], 'branch', dirty);
    expect(branch('dirty_working_tree')).toEqual({ kind: 'dirty' });
    expect(branch('not_fast_forward')).toEqual({ kind: 'conflict' });
    expect(branch('conflict')).toEqual({ kind: 'stale' });
    for (const reason of [
      'precondition_mismatch',
      'missing_parent',
      'commit_id_conflict',
      'fingerprint_mismatch'
    ] as const)
      expect(branch(reason), reason).toEqual({ kind: 'local-copy', subkind: 'reload' });
    expect(branch('invalid_batch')).toEqual({ kind: 'invalid' });
  });
});

describe('版本图损坏与本机副本错误的识别', () => {
  it('平台的 commit_graph_corrupted 异常（含只带 code 与 branchId 的普通 Error）归重新载入，带分支与版本；其余异常不认', () => {
    const corrupted = Object.assign(new Error('Commit graph of branch task/x/1 is corrupted'), {
      code: CommitErrorCode.commit_graph_corrupted,
      branchId: 'task/x/1',
      commitId: 'c9'
    });
    expect(localCopyOf(corrupted)).toEqual({
      subkind: 'reload',
      cause: 'commit_graph_corrupted',
      branchId: 'task/x/1',
      commitId: 'c9',
      entryCount: null
    });
    const bare = Object.assign(new Error('x'), { code: 'commit_graph_corrupted' });
    expect(localCopyOf(bare)).toMatchObject({ subkind: 'reload', branchId: null, commitId: null });
    expect(localCopyOf(Object.assign(new Error('x'), { code: CommitErrorCode.branch_not_materialized }))).toBeNull();
    expect(localCopyOf({ code: 'commit_graph_corrupted' })).toBeNull();
    expect(localCopyOf(new CollaborationError('conflict', '本机历史与服务端不一致，无法导入云端版本'))).toBeNull();
    expect(localCopyOf(new Error('boom'))).toBeNull();
  });

  it('本机副本错误（code 为 local-copy）原样读回成因；消息是词条原文，不带平台英文', () => {
    const fault = { subkind: 'mirror', cause: 'mirror-write', branchId: null, commitId: null, entryCount: 2 } as const;
    const error = localCopyError(fault);
    expect(error).toBeInstanceOf(CollaborationError);
    expect(error.code).toBe('local-copy');
    expect(error.message).toBe('本机副本需要修复，修改没有丢');
    expect(localCopyOf(error)).toEqual(fault);
    const reload = localCopyError({ ...fault, subkind: 'reload', cause: 'precondition_mismatch', entryCount: null });
    expect(reload.message).toBe('本机副本与云端对不上，需要重新载入');
    expect(localCopyOf(reload)).toMatchObject({ subkind: 'reload', cause: 'precondition_mismatch' });
  });
});

const summary = (id: string, parent: string | null): CommitSummary => ({
  id,
  parentIds: parent === null ? [] : [parent],
  kind: 'merge',
  authorId: null,
  message: id,
  createdAt: '2026-12-01T00:00:00.000Z'
});
const page = (commits: CommitSummary[], nextBefore: string | null = null): CommitPage => ({ commits, nextBefore });

describe('沿第一父链走到哪里（本机主干头不在云端主干上，检测点 2）', () => {
  it('走到了终点：最旧的一个的第一父就是终点', () => {
    expect(chainEnd(page([summary('c3', 'c2'), summary('c2', 'local')]), 'local')).toBe('until');
  });
  it('走到了根也没遇到终点：确定不在这条链上；空页（起点云端不认识）同样', () => {
    expect(chainEnd(page([summary('c2', 'c1'), summary('c1', null)]), 'local')).toBe('root');
    expect(chainEnd(page([]), 'local')).toBe('root');
  });
  it('一页没读完（还有更早的）：不下结论，不当作不在链上', () => {
    expect(chainEnd(page([summary('c2', 'c1')], 'c2'), 'local')).toBe('unknown');
  });
});

describe('「本机副本需要修复」条目（ADMIN-US-236 AC#1、AC#3）', () => {
  it('误写：一条 local-copy / mirror，写明条数与修改没有丢，动作是搬到新分支，详情只有成因码', () => {
    const item = localCopyItem({ subkind: 'mirror', cause: 'mirror-write', at: 5, count: 2 });
    expect(item).toEqual({
      id: 'local-copy:mirror',
      kind: 'local-copy',
      subkind: 'mirror',
      branchId: null,
      branchName: null,
      createdAt: 5,
      reason: '有 {v0} 条修改存到了不该存的位置，修改没有丢',
      values: { v0: 2 },
      actions: [attentionActions['move-mirror']],
      details: [{ label: '错误码', value: 'mirror-write' }],
      blocks: false,
      relatesTo: null
    });
  });

  it('重新载入：写明将保留的未推送条数与涉及的分支；损坏的是当前分支时挂在它上面并拦它的命令；详情不带平台消息', () => {
    const item = localCopyItem({
      subkind: 'reload',
      unfinished: false,
      cause: 'commit_graph_corrupted',
      at: 7,
      unpushed: 5,
      branches: ['调价', '补货'],
      current: { taskId: 't1', name: '调价' },
      branchId: 'task/t1/abc',
      commitId: 'c9'
    });
    expect(item).toMatchObject({
      id: 'local-copy:reload',
      kind: 'local-copy',
      subkind: 'reload',
      branchId: 't1',
      branchName: '调价',
      reason: '本机副本与云端对不上，需要重新载入；将保留 {v0} 项未推送的修改，涉及分支：{v1}',
      values: { v0: 5, v1: '调价、补货' },
      actions: [attentionActions.reload],
      blocks: true
    });
    expect(item.details).toEqual([
      { label: '错误码', value: 'commit_graph_corrupted' },
      { label: '分支', value: 'task/t1/abc' },
      { label: '版本', value: 'c9' }
    ]);
    expect(JSON.stringify(item)).not.toMatch(/corrupted at|Commit graph/);
    const none = localCopyItem({
      subkind: 'reload',
      unfinished: false,
      cause: 'main-off-chain',
      at: 7,
      unpushed: 0,
      branches: [],
      current: null,
      branchId: null,
      commitId: null
    });
    expect(none).toMatchObject({
      reason: '本机副本与云端对不上，需要重新载入；此设备没有未推送的修改',
      branchId: null,
      blocks: false,
      details: [{ label: '错误码', value: 'main-off-chain' }]
    });
    expect(none.values).toBeUndefined();
  });

  it('同一子类再登记：产生时间不变，拦当前分支的那次保留，成因并列', () => {
    const first = localCopyItem({
      subkind: 'reload',
      unfinished: false,
      cause: 'commit_graph_corrupted',
      at: 1,
      unpushed: 1,
      branches: ['调价'],
      current: { taskId: 't1', name: '调价' },
      branchId: 'task/t1/abc',
      commitId: null
    });
    const later = localCopyItem({
      subkind: 'reload',
      unfinished: false,
      cause: 'main-off-chain',
      at: 9,
      unpushed: 3,
      branches: ['调价', '补货'],
      current: null,
      branchId: null,
      commitId: null
    });
    const merged = mergeLocalCopyItem(first, later);
    expect(merged).toMatchObject({ createdAt: 1, blocks: true, branchId: 't1', values: { v0: 3 } });
    expect(merged.details.map(detail => detail.value)).toEqual([
      'commit_graph_corrupted',
      'task/t1/abc',
      'main-off-chain'
    ]);
    expect(mergeLocalCopyItem(undefined, later)).toBe(later);
  });

  it('停用原因的现场：有条目即停拉取；只有挂在当前分支上、拦命令的那条才停推送', () => {
    const mirror = localCopyItem({ subkind: 'mirror', cause: 'mirror-write', at: 1, count: 1 });
    const blocking: AttentionItem = { ...mirror, id: 'local-copy:reload', branchId: 't1', blocks: true };
    expect(localCopyState([], 't1')).toEqual({ pull: false, push: false });
    expect(localCopyState([mirror], 't1')).toEqual({ pull: true, push: false });
    expect(localCopyState([blocking], 't1')).toEqual({ pull: true, push: true });
    expect(localCopyState([blocking], 't2')).toEqual({ pull: true, push: false });
    expect(localCopyState([{ ...blocking, kind: 'diverged' }], 't1')).toEqual({ pull: false, push: false });
  });

  it('条目动作的停用原因：没有编辑权时搬到新分支写明放不回分支；重新载入与继续修复不看编辑权（没有编辑权时在导出之后停下，AC#10）', () => {
    expect(localCopyActionBlocked('reload', true)).toBeNull();
    expect(localCopyActionBlocked('reload', false)).toBeNull();
    expect(localCopyActionBlocked('resume', false)).toBeNull();
    expect(localCopyActionBlocked('move-mirror', true)).toBeNull();
    expect(localCopyActionBlocked('move-mirror', false)).toBe(
      '没有编辑权，修改放不回分支：重新载入本机副本时可以先导出再放弃'
    );
    expect(localCopyActionBlocked('fork', false)).toBeNull();
  });
});

describe('误写搬走时要写回的修改（ADMIN-US-236 步骤二）', () => {
  const entry = (
    operation: 'insert' | 'update' | 'delete',
    entityId: string,
    patch: Record<string, unknown> | null,
    entity = 'AssetCategory'
  ) => ({
    namespace: 'public',
    entity,
    entityId,
    operation,
    patch,
    inversePatch: operation === 'insert' ? null : {},
    unitId: `unit-${entityId}`
  });

  it('新增带整条记录字段、修改只带补丁里改到的记录字段（系统字段不带）、删除不带字段；取值来自读出的当前值而不是补丁原文', () => {
    const current = {
      a: { entity: 'AssetCategory', fields: { name: '新的', description: null } },
      b: { entity: 'Asset', fields: { name: '笔记本', purchaseDate: '2026-01-02T03:04:05.000Z', purchasePrice: 12 } }
    };
    const changes = mirrorChanges(
      [
        entry('insert', 'a', { name: '新的', createdAt: 'x', id: 'a' }),
        entry(
          'update',
          'b',
          { purchaseDate: 1767323045000, purchasePrice: '12', updatedAt: 'y', updatedBy: 'u' },
          'Asset'
        ),
        entry('delete', 'c', null)
      ],
      current,
      assetSchema
    );
    expect(changes).toEqual([
      { operation: 'insert', entity: 'AssetCategory', id: 'a', fields: { name: '新的', description: null } },
      {
        operation: 'update',
        entity: 'Asset',
        id: 'b',
        fields: { purchaseDate: '2026-01-02T03:04:05.000Z', purchasePrice: 12 }
      },
      { operation: 'delete', entity: 'AssetCategory', id: 'c' }
    ]);
  });

  it('条目的身份按实体、记录与单元标识：同一条记录放弃之后再写（新的单元标识）是另一个条目', () => {
    const first = entry('insert', 'a', { name: '甲' });
    expect(mirrorUnitKey(first)).toBe(mirrorUnitKey({ ...first, patch: { name: '乙' } }));
    expect(mirrorUnitKey(first)).not.toBe(mirrorUnitKey({ ...first, unitId: 'unit-later' }));
    expect(mirrorUnitKey(first)).not.toBe(mirrorUnitKey({ ...first, entityId: 'b' }));
    expect(mirrorUnitKey(first)).not.toBe(mirrorUnitKey({ ...first, entity: 'Asset' }));
  });

  it('补丁里只有系统字段的修改不写回；补丁里有清单不认识的字段、读不到当前值时整组拒绝，一条都不交出', () => {
    const current = { b: { entity: 'Asset', fields: { name: '笔记本' } } };
    expect(mirrorChanges([entry('update', 'b', { updatedAt: 'y' }, 'Asset')], current, assetSchema)).toEqual([]);
    expect(() => mirrorChanges([entry('insert', 'zz', { name: 'x' })], current, assetSchema)).toThrow(
      expect.objectContaining({ code: 'internal' })
    );
    expect(() => mirrorChanges([entry('update', 'b', { colour: 'red' }, 'Asset')], current, assetSchema)).toThrow(
      expect.objectContaining({ code: 'invalid' })
    );
    expect(() => mirrorChanges([entry('delete', 'q', null, 'Unknown')], current, assetSchema)).toThrow(
      expect.objectContaining({ code: 'invalid' })
    );
  });
});

describe('遮罩上列出的误写记录（ADMIN-US-236 AC#1）', () => {
  it('按记录折叠（同一条记录的多次改动只列一行），显示名取标题字段的改后值，删除取改前值；不列记录标识与错误码', () => {
    const unit = (
      entityId: string,
      operation: 'insert' | 'update' | 'delete',
      patch: Record<string, unknown> | null,
      inversePatch: Record<string, unknown> | null
    ) => ({ namespace: 'public', entity: 'AssetCategory', entityId, operation, patch, inversePatch });
    const records = mirrorRecords(
      [
        unit('r2', 'insert', { name: '乙', description: null }, null),
        unit('r1', 'update', { name: '甲（改）' }, { name: '甲' }),
        unit('r2', 'update', { description: '说明' }, { description: null }),
        unit('r3', 'delete', null, { name: '丙', description: null })
      ],
      assetSchema
    );
    expect(records).toEqual([
      { entity: 'AssetCategory', name: '甲（改）' },
      { entity: 'AssetCategory', name: '乙' },
      { entity: 'AssetCategory', name: '丙' }
    ]);
    expect(JSON.stringify(records)).not.toMatch(/r1|r2|r3/);
  });
});
