/**
 * @fileoverview 行内改动落库（US-403 AC#14）：三端默认列表交给列表控制器 `onUpdateMany` 的同一份实现。
 */
import type { EntityListRowChanges } from './headless.js';
import type { EntityInstance } from './types.js';

/**
 * 把一批行内改动写进实体实例后一次落库：只写真正变化的字段，落库失败时把字段还原再抛出。
 *
 * @param rows - 按行合并的改动（列表控制器 `onUpdateMany` 收到的那一批）
 * @param persist - 落库，收到有变化的实例集合，通常是 `rx.entityManager.mutations({ update })`
 * @returns 落库完成；没有任何字段变化时不调用 `persist`
 *
 * @example
 * ```typescript
 * createEntityListController({
 *   onUpdateMany: rows =>
 *     applyEntityRowChanges(rows, records =>
 *       rx.entityManager.mutations({ create: new Map(), update: new Map([[Todo, records]]), remove: new Map() })
 *     )
 * });
 * ```
 */
export async function applyEntityRowChanges<T extends EntityInstance>(
  rows: readonly EntityListRowChanges<T>[],
  persist: (records: ReadonlySet<T>) => Promise<unknown>
): Promise<void> {
  const previous = new Map<T, Record<string, unknown>>();
  for (const { record, changes } of rows) {
    const changed = Object.keys(changes).filter(key => record[key] !== changes[key]);
    if (changed.length === 0) continue;
    previous.set(record, Object.fromEntries(changed.map(key => [key, record[key]])));
    Object.assign(record, Object.fromEntries(changed.map(key => [key, changes[key]])));
  }
  if (previous.size === 0) return;
  try {
    await persist(new Set(previous.keys()));
  } catch (error) {
    for (const [record, values] of previous) Object.assign(record, values);
    throw error;
  }
}
