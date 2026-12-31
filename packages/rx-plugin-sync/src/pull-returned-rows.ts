/**
 * @packageDocumentation
 * 拉下来的、别人重新建回来的行：它的唯一值在本地可能已经给了别的行。
 *
 * @remarks
 * 一边删掉「红」、推了上去，另一边没拉就改过「红」，或者往里面放了东西：「红」重新建到远端，见 `pending-fit.ts` 与
 * `pending-parents.ts`。删的这一边这时可能已经另建了一个「红」，还没推。拉下来的撞上唯一约束，整个事务回滚，
 * 水位不动，之后每次拉取都停在同一个地方。
 *
 * 照「本机删了、还没推」办：删除补记一次，去和拉下来的比。唯一值占着，写不下去，就照旧删着，推上去远端也没有了。
 *
 * 只管重新建的：那一条是补记的，看得出这一行以前有过，见 `restatedAt`。两台设备各建了一个同名的，没有哪一行该让，
 * 照旧由约束去判。
 */
import { compactChanges, getAiaoRxChangeKey, type AiaoRxEntityId, type EntityType, type RemoteChange } from '@aiao/rx';
import { uppermostOf } from './pending-branches.js';
import { loadRowLogs, OwnChanges, restate } from './pending-log.js';
import { isRestated } from './pending-merge.js';
import { idOf, PulledRows, rivalFieldsOf, withoutId, type PlannedRow } from './pending-rows.js';
import type { PendingScope } from './pending-scope.js';
import { createEmptyActions } from './pull-conflict-utils.js';

/** 撞上唯一约束、照旧删着的一行 */
interface ClashingRow extends PlannedRow {
  /** 占着它的唯一值的行，是在哪条分支上写的 */
  readonly branchId: string | undefined;
}

/** 这些行里，落库之后会与别的行撞上唯一约束的；本机对它还有没推的不算，它照常裁决 */
async function clashingRows(
  scope: PendingScope,
  EntityClass: EntityType,
  rows: PulledRows,
  returned: readonly PlannedRow[]
): Promise<ClashingRow[]> {
  const ids = returned.map(({ id }) => id);
  await scope.stored.load(EntityClass, ids);
  const after = await Promise.all(ids.map(id => rows.byId(EntityClass, id)));
  const present = after.filter(row => row !== undefined);
  await rows.loadRivals(EntityClass, present);
  const rivals = new Map<string, AiaoRxEntityId[]>();
  for (const row of present) {
    const taken = await rows.rivalsOf(EntityClass, row);
    if (taken.length > 0) rivals.set(String(idOf(row)), taken.map(idOf));
  }
  if (rivals.size === 0) return [];
  const pending = await new OwnChanges(scope).of(EntityClass, [...ids, ...[...rivals.values()].flat()]);
  const clashing = returned.filter(({ id }) => rivals.has(String(id)) && !pending.has(String(id)));
  return clashing.map(row => {
    const changes = rivals.get(String(row.id))!.flatMap(id => pending.get(String(id)) ?? []);
    const branchId = uppermostOf(
      scope.reach,
      changes.map(change => change.branchId)
    );
    return { ...row, branchId };
  });
}

/**
 * 重新建回来的行，唯一值在本地已经给了别的行的，补记一次删除；接下来就和本机刚删、还没推的一样
 *
 * @param scope - 见 {@link PendingScope}
 * @param EntityClass - 这些变更的实体
 * @param foreign - 这一批里别人的改动，按远端 id 递增
 * @returns 补记了几行；没有推的改动在这之后再读
 *
 * @remarks
 * 删除记在占着唯一值的那一行的分支上：占着它的只在下级分支上时，祖先分支上的照样回来。
 */
export async function repeatDeletes(
  scope: PendingScope,
  EntityClass: EntityType,
  foreign: readonly RemoteChange[]
): Promise<number> {
  const recreated = new Set(
    foreign.filter(change => change.type === 'INSERT' && isRestated(change)).map(change => getAiaoRxChangeKey(change))
  );
  if (recreated.size === 0 || rivalFieldsOf(EntityClass).size === 0) return 0;
  const rows = new PulledRows(scope.stored, [compactChanges([...foreign], createEmptyActions())]);
  const returned = [...rows.plannedFor(EntityClass).values()].filter(
    ({ key, type }) => type === 'INSERT' && recreated.has(key)
  );
  const clashing = await clashingRows(scope, EntityClass, rows, returned);
  await loadRowLogs(
    scope,
    clashing.map(({ id }) => ({ EntityClass, id }))
  );
  for (const { id, patch, branchId } of clashing)
    await restate(scope, { EntityClass, id, branchId, type: 'DELETE', patch: null, inversePatch: withoutId(patch) });
  return clashing.length;
}
