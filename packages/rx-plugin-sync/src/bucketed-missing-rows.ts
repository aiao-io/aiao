/**
 * @packageDocumentation
 * 分区日志说还在、本地却没有的行：写成新建。
 *
 * @remarks
 * 分区表一张一张地拉，各在各的事务里。别人把文件挪出文件夹、再删掉文件夹：先拉文件夹，删除在本地连带删了
 * 还没挪走的文件；再拉文件，挪动写成修改，修改不到任何一行，也不报错，这台设备从此少一个文件。
 * 分区日志交回的是整行，够建回来。不分区的表在一个事务里一起写，不会这样。
 */
import { parseAiaoRxChangeKey, type EntityType, type SwitchVersionActions, type SwitchVersionChange } from '@aiao/rx';
import { OwnChanges, type PendingByRow } from './pending-log.js';
import { stateOf, type Row } from './pending-merge.js';
import { ParentRows } from './pending-parents.js';
import { asStored, PulledRows } from './pending-rows.js';
import type { PendingScope } from './pending-scope.js';
import type { ConflictActionEntry } from './pull-conflict-utils.js';

/** 要写的修改里，本地没有的那些行：编号 → 变更键 */
async function missingRows(
  { stored }: PendingScope,
  EntityClass: EntityType,
  updates: SwitchVersionActions['updates']
): Promise<ReadonlyMap<string, string>> {
  const missing = new Map<string, string>();
  const rows = [...updates.keys()].map(key => ({ key, id: parseAiaoRxChangeKey(key)[2] }));
  await stored.load(
    EntityClass,
    rows.map(({ id }) => id)
  );
  for (const { key, id } of rows) if (!(await stored.byId(EntityClass, id))) missing.set(String(id), key);
  return missing;
}

/** 本机没推、这次没有让掉的值 */
function keptValues(own: PendingByRow, id: string, written: Row): Row {
  const pending = own.get(id);
  if (!pending) return {};
  const kept = [...stateOf(pending).touched].filter(([field]) => !Object.hasOwn(written, field));
  return Object.fromEntries(kept.map(([field, { patch }]) => [field, (patch as Row)[field]]));
}

/**
 * 要写的修改里，本地已经没有那一行的换成新建
 *
 * @param scope - 见 {@link PendingScope}
 * @param EntityClass - 这个分区的实体
 * @param planned - 这个事务要写的，跟着改
 * @param entries - 分区日志里每行一条，带着整行
 *
 * @remarks
 * 父行不在、或者会与别的行撞上唯一约束的不换：那条修改本来就落空，换了整页都拉不下来。日志后面多半还有它自己的删除。
 */
export async function insertMissing(
  scope: PendingScope,
  EntityClass: EntityType,
  planned: SwitchVersionActions,
  entries: readonly ConflictActionEntry[]
): Promise<void> {
  const missing = await missingRows(scope, EntityClass, planned.updates);
  if (missing.size === 0) return;
  const wholeRows = new Map(entries.map(({ key, change, whenRemoteWins }) => [key, (whenRemoteWins ?? change).patch]));
  const rows = new PulledRows(scope.stored, [planned]);
  const own = new OwnChanges(scope);
  const parents = new ParentRows({ scope, rows, own });
  const pending = await own.of(EntityClass, [...missing.keys()]);
  for (const [id, key] of missing) {
    const written = planned.updates.get(key)!.patch as Row;
    const patch: Row = { ...wholeRows.get(key), ...written, ...keptValues(pending, id, written) };
    const row = { ...asStored(EntityClass, patch), id };
    if (!(await parents.stands(EntityClass, row)) || (await rows.clashes(EntityClass, row))) continue;
    planned.updates.delete(key);
    planned.inserts.set(key, { patch, inversePatch: null } as SwitchVersionChange);
  }
}
