import { applyChanges } from '../changes.js';
import { withFingerprint } from '../commit.js';
import { unitsOf } from '../commit.testing.js';
import { demand, type DataRow, type Identity } from '../model.js';
import { rowAt } from '../records.js';
import { recordKeys } from '../schema.js';
import { mergeMessage } from './team-rules.js';
import type { WorkspaceReads } from './workspace-reads.testing.js';

/**
 * 在内存工作区里写下一个升级前形状的合并版本（ADMIN-US-275 AC#6 的旧数据）：种类 `merge`，第一父是此刻的主干头、
 * 第二父是来源分支的头，作者是合并人，单元是合并预览相对主干头的增量，版本行带合并预览标识——与压缩合并之前的服务端
 * 写下的版本逐字段同形。共享记录、键索引、主干头与变更请求的状态随之推进，与当时的合并命令一致；审计与回执不写（用例不读）。
 * 要求变更请求的合并预览是当前的（目标就是此刻的主干头）。
 *
 * @param space - 内存工作区，或内存里的整套服务端（写完之后不能再对它发命令）
 * @param prId - 要合并的变更请求
 * @param merger - 合并人
 * @param id - 合并版本的标识
 * @returns 合并版本的标识
 */
export async function legacyMerge(space: WorkspaceReads, prId: string, merger: Identity, id: string): Promise<string> {
  const state = space.state;
  const pr = state.prs[prId];
  const candidate = state.candidates[pr.candidateId!];
  demand(candidate.target === state.head, 'stale', '合并预览已过期，请重新预览、检查和审核');
  const record = withFingerprint({
    commitId: id,
    parentIds: [state.head, candidate.source],
    kind: 'merge',
    message: mergeMessage(pr.title),
    authorId: merger.id,
    createdAt: new Date(Date.UTC(2026, 10, 30)).toISOString(),
    units: unitsOf(candidate.changes, id)
  });
  const ids = [...new Set(candidate.changes.map(change => change.entityId))];
  const final = applyChanges(await space.store.shared(ids), candidate.changes);
  const written = ids.flatMap(recordId => {
    const row = rowAt(final, recordId);
    return row ? [[recordId, row] as [string, DataRow]] : [];
  });
  space.store.add({ record, candidateId: candidate.id });
  await space.store.apply({
    upsert: Object.fromEntries(written),
    remove: ids.filter(recordId => !rowAt(final, recordId)),
    keys: written.flatMap(([recordId, row]) => recordKeys(state.schema, row).map(key => ({ ...key, recordId })))
  });
  state.head = id;
  pr.status = 'merged';
  pr.revision++;
  return id;
}
