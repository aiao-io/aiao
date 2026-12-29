/**
 * @packageDocumentation
 * 别人删掉的一行，祖先分支上后来又改过，下级分支上却也删掉了：当前分支没有它，祖先分支上还要有。
 */
import type { AiaoRxChange, EntityType } from '@aiao/rx';
import { recreateHidden } from './pending-authors.js';
import { layersOf } from './pending-branches.js';
import { stateOf, type PendingRewrite, type RowMerge } from './pending-merge.js';
import type { PendingScope } from './pending-scope.js';

/** 删掉它的那条分支往上，没推的改动；没有哪条下级分支删掉它时为空 */
function aboveRemoval(pending: readonly AiaoRxChange[]): readonly AiaoRxChange[] {
  const layers = layersOf(pending);
  const removedAt = layers.findIndex(layer => layer.some(({ type }) => type === 'DELETE'));
  return layers.slice(0, Math.max(removedAt, 0)).flat();
}

/**
 * 祖先分支上留下的改动，重新建在祖先分支上，本地的行不动
 *
 * @param scope - 见 {@link PendingScope}
 * @param EntityClass - 这一行的实体
 * @param merge - 这一行定下来的结果；别人删掉的才看
 * @param kept - 没推的改动里留下的，照改写之后的样子
 * @returns 要作废的多了照抄过的那几条
 *
 * @remarks
 * 不建的话，祖先分支推送时只有修改、没有这一行，会被远端退回；在祖先分支上拉取，这一行是留得下来的。
 */
export async function recreateAbove(
  scope: PendingScope,
  EntityClass: EntityType,
  merge: RowMerge,
  kept: readonly PendingRewrite[]
): Promise<RowMerge> {
  const { entry, pending, merged } = merge;
  if (entry.type !== 'DELETE' || scope.reach.size === 1) return merge;
  const above = aboveRemoval(pending);
  const copies = kept.filter(({ change }) => above.includes(change));
  // 没推的里面本来就有新建的，不用再建
  if (copies.length === 0 || above.some(({ type }) => type !== 'UPDATE')) return merge;
  const { before } = stateOf(pending.slice(above.length));
  const written = new Set(copies.flatMap(({ patch }) => Object.keys(patch ?? {})));
  const lastEdits = Object.entries(entry.lastEdits?.patch ?? {}).filter(([field]) => !written.has(field));
  const patch = copies.reduceRight((values, { inversePatch }) => ({ ...values, ...inversePatch }), {
    ...before,
    ...Object.fromEntries(lastEdits)
  });
  const later = await recreateHidden(scope, EntityClass, pending[0].entityId, patch, copies);
  const superseded = [...new Set([...merged.superseded, ...above, ...later])];
  const rewrites = merged.rewrites.filter(({ change }) => !above.includes(change));
  return { ...merge, merged: { ...merged, rewrites, superseded } };
}
