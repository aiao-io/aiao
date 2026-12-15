/**
 * RLS 自检查哪些表：只查经远端同步的表
 *
 * 同步插件等贡献的系统表（rx_migration、rx_sync、rx_sync_bucket_progress……）是纯本地簿记，
 * 远端根本没有；只存本地的业务实体也一样。把它们拿去远端查，默认模式下每次连接都误报，
 * `failureMode: 'throw'` 时连接直接失败（US-036 AC#4 暴露）。
 *
 * 没有实体经 Supabase 同步的实例（只接身份与授权，US-238）连日志表与分支表也不查：服务端可以根本没装日志同步。
 */
import { AiaoRx, Entity, EntityBase, PropertyType, SyncType, type EntityType, type SyncOptions } from '@aiao/rx';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { PublicCatalogItem, Todo } from '@aiao/rx-test/entities';
import { describe, expect, it } from 'vitest';
import { resolveRlsCheckTables } from '../supabase.rls.js';

@Entity({
  name: 'LocalDraft',
  tableName: 'local_draft',
  sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class LocalDraft extends EntityBase {
  declare title: string;
}

/** 两侧都声明了却是 `SyncType.None`：不同步（与系统表同一口径），从不碰远端 */
@Entity({
  name: 'PairedDraft',
  tableName: 'paired_draft',
  sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class PairedDraft extends EntityBase {
  declare title: string;
}

/**
 * 实体上的远端名只是占位：日志同步一律经实例的远端（`config.sync.remote`）走，照样同步、照样要查。
 * `push-receipts.spec.ts` 的 `RlsTodo` 就是这样声明的
 */
@Entity({
  name: 'PlaceholderRecord',
  tableName: 'placeholder_record',
  sync: { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class PlaceholderRecord extends EntityBase {
  declare title: string;
}

function createDatabase(
  entities: EntityType[] = [Todo, LocalDraft, PublicCatalogItem],
  sync: SyncOptions = { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
): AiaoRx {
  const rx = new AiaoRx({
    dbName: `rls-check-tables-${crypto.randomUUID()}`,
    entities,
    sync,
    syncOverrides:
      entities.includes(PublicCatalogItem) ?
        [
          {
            entity: PublicCatalogItem,
            sync: { type: SyncType.QueryCache, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
          }
        ]
      : []
  });
  rx.use(aiaoRxPluginSync);
  return rx;
}

describe('resolveRlsCheckTables', () => {
  it('默认清单：日志表、分支表与经远端同步的业务表；不含系统表与只存本地的实体', () => {
    const rx = createDatabase();
    const entities = [...rx.systemEntities, Todo, LocalDraft, PublicCatalogItem];

    expect(resolveRlsCheckTables([], entities, rx.entitySync)).toEqual([
      { schema: 'public', table: 'rx_change' },
      { schema: 'public', table: 'rx_branch' },
      { schema: 'public', table: 'todos' },
      { schema: 'public', table: 'catalog_items_public' }
    ]);
  });

  it('两侧都声明却 SyncType.None 的实体不查；实体上的远端名只是占位，照样查', () => {
    const entities = [Todo, PairedDraft, PlaceholderRecord];
    const rx = createDatabase(entities);

    expect(resolveRlsCheckTables([], [...rx.systemEntities, ...entities], rx.entitySync)).toEqual([
      { schema: 'public', table: 'rx_change' },
      { schema: 'public', table: 'rx_branch' },
      { schema: 'public', table: 'todos' },
      { schema: 'public', table: 'placeholder_record' }
    ]);
  });

  it('没有实体经 Supabase 同步（只接身份与授权，US-238）：空清单，日志表与分支表也不查', () => {
    const entities = [LocalDraft, PairedDraft];
    const rx = createDatabase(entities, {
      type: SyncType.None,
      local: { adapter: 'wa-sqlite' },
      remote: { adapter: 'supabase' }
    });

    expect(resolveRlsCheckTables([], [...rx.systemEntities, ...entities], rx.entitySync)).toEqual([]);
  });

  it('显式给出的表原样检查（去重、补默认 schema），不看实体', () => {
    const rx = createDatabase();

    expect(
      resolveRlsCheckTables([{ table: 'todo' }, { schema: 'public', table: 'todo' }], [LocalDraft], rx.entitySync)
    ).toEqual([{ schema: 'public', table: 'todo' }]);
  });
});
