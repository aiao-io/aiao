/**
 * @fileoverview 桩实例上的「有实体经 Supabase 同步」（US-238）
 *
 * @remarks
 * 适配器的日志同步方法（拉取、推送、分区、分支）与变更频道只在实例里有实体经它同步时才放行；一个都没有时它只接身份与授权。
 * 只测这些方法本身的用例，把这两个字段并进手搭的 `RxDB` 替身即可，不必各自声明实体与同步配置。
 */
import { createEntitySyncResolver, SyncType, type EntitySyncResolver, type EntityType } from '@aiao/rxdb';
import { Todo } from '@aiao/rxdb-test/entities';

/** 库级同步：两端俱全，没有自己 `sync` 的实体经 Supabase 全量同步 */
export const SUPABASE_FULL_SYNC: EntitySyncResolver = createEntitySyncResolver({
  type: SyncType.Full,
  local: { adapter: 'local' },
  remote: { adapter: 'supabase' }
});

/**
 * `RxDB` 替身上「有实体经 Supabase 同步」的两个字段
 *
 * @param entities - 实例的实体；默认一个 `Todo`
 * @returns 并进替身的 `config.entities` 与 `entitySync`
 */
export function syncedInstanceFields(entities: readonly EntityType[] = [Todo]): {
  config: { entities: EntityType[] };
  entitySync: EntitySyncResolver;
} {
  return { config: { entities: [...entities] }, entitySync: SUPABASE_FULL_SYNC };
}
