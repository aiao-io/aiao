/**
 * @packageDocumentation
 * 别人交来的与本机现在的一样：整行重新交来一遍，没有动过什么，不用写。
 */
import type { AiaoRxEntityId, EntityType, SwitchVersionActions } from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { BOOKKEEPING } from './pending-merge.js';
import { asStored } from './pending-rows.js';
import type { PendingScope } from './pending-scope.js';

/** 一行别人交来的、本机也有没推的改动 */
export interface ContestedRow {
  readonly EntityClass: EntityType;
  readonly id: AiaoRxEntityId;
}

/**
 * 本机有没推的改动的行里，要写的与库里一样的，去掉
 *
 * @param scope - 见 {@link PendingScope}
 * @param planned - 这个事务要写的，跟着改
 *
 * @remarks
 * 写下去一样没变，却把本机没提交的修改记成来自同步，还清空撤销历史。加密列比不出来，当作不一样。
 *
 * 写之前才去掉：这一页要不要连后面的一起写、父行留不留，还要看别人交来了哪些行。
 */
export async function dropEchoes(scope: PendingScope, planned: SwitchVersionActions): Promise<void> {
  for (const [key, { EntityClass, id }] of scope.contested) {
    const update = planned.updates.get(key);
    const row = update && (await scope.stored.byId(EntityClass, id));
    if (!row) continue;
    const written = Object.entries(asStored(EntityClass, { ...update.patch }));
    if (written.every(([field, value]) => BOOKKEEPING.has(field) || isEqual(value, row[field] ?? null)))
      planned.updates.delete(key);
  }
}
