/**
 * @fileoverview 待推变更压缩成条目：一行在一条分支上的几条变更合成一次写入。
 */
import {
  type AiaoRxChange,
  AiaoRxError,
  compactChanges,
  getAiaoRxChangeKey,
  type SwitchVersionActions,
  type SwitchVersionChange
} from '@aiao/rx';

/** 压缩之后是哪一种写入 */
export type CompactedActionKind = 'deletes' | 'updates' | 'inserts';

/** 一行压缩之后的一次写入 */
export interface CompactedPushEntry {
  /** 源变更所属分支，也是这一条推送时的目标分支 */
  readonly branchId: string;
  readonly actionKind: CompactedActionKind;
  readonly key: string;
  readonly action: SwitchVersionChange;
  /** 合进来的源变更，按变更号升序 */
  readonly sourceChanges: readonly AiaoRxChange[];
}

/** 这一行的原始 id；条目键里的 id 段是编码过的身份键 */
export const entryIdOf = (entry: CompactedPushEntry): string => String(entry.sourceChanges[0].entityId);

/**
 * 压缩一张表在一条分支上的变更
 *
 * @param branchId - 变更所属分支
 * @param changes - 按变更号升序
 * @returns 每行至多一条，删除在前，然后是修改、新建；新建又删掉的抵消，不出现
 */
export function compactPushEntries(branchId: string, changes: readonly AiaoRxChange[]): CompactedPushEntry[] {
  const actions: SwitchVersionActions = { deletes: new Map(), updates: new Map(), inserts: new Map() };
  compactChanges(
    changes.map(c => ({
      id: c.id,
      namespace: c.namespace,
      entity: c.entity,
      entityId: c.entityId,
      type: c.type as 'INSERT' | 'UPDATE' | 'DELETE',
      branchId: c.branchId,
      patch: c.patch,
      inversePatch: c.inversePatch,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt
    })),
    actions
  );
  const changesByKey = Map.groupBy(changes, change => getAiaoRxChangeKey(change));
  return (['deletes', 'updates', 'inserts'] as const).flatMap(actionKind =>
    [...actions[actionKind]].map(([key, action]) => {
      const sourceChanges = changesByKey.get(key);
      if (!sourceChanges) throw new AiaoRxError(`Missing source changes for compacted action: ${key}`);
      return { branchId, actionKind, key, action, sourceChanges };
    })
  );
}
