import { AiaoRx, getEntityMetadata, getEntityStatus, SyncType } from '@aiao/rx';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';
import { MenuLarge } from '@aiao/rx-test/entities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { PGliteExecuteResult, transaction_pglite_result } from '../transaction_pglite_result.js';

describe('transaction_pglite_result residual computed/forcedUpdate', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeAll(async () => {
    const db = new AiaoRx({
      context: { userId: 'userId' },
      dbName: `transaction-pglite-residual-${Date.now()}`,
      entities: [MenuLarge],
      sync: {
        local: { adapter: 'pglite' },
        type: SyncType.None
      }
    });
    // 树实体的 `TreeRepository` 由 `@aiao/rx-plugin-tree` 注册，不装插件 `init()` 直接抛。
    db.use(aiaoRxPluginTree);
    db.adapter('pglite', async d => new AiaoRxAdapterPGlite(d, { store: 'memory' }));
    rx = db;
    adapter = await rx.getAdapter('pglite');
    await rx.connect('pglite');
  });

  afterAll(async () => {
    if (rx) await rx.disconnectAll();
  });

  it('updates computed properties even when forcedUpdate is false', async () => {
    const meta = getEntityMetadata(MenuLarge);
    expect(meta.computedPropertyMap?.size ?? 0).toBeGreaterThan(0);

    const id = `menu-residual-${Date.now()}`;
    const createResult: PGliteExecuteResult = {
      rows: [{ id, title: 'root', hasChildren: false }],
      rowsAffected: 1,
      elapsed: 1
    };
    const [entity] = await transaction_pglite_result(adapter, MenuLarge, createResult);
    expect((entity as { hasChildren?: boolean }).hasChildren).toBe(false);

    const second: PGliteExecuteResult = {
      rows: [{ id, title: 'root-changed', hasChildren: true }],
      rowsAffected: 1,
      elapsed: 1
    };
    await transaction_pglite_result(adapter, MenuLarge, second, false);

    // computed 属性会刷新；非强制字段继续使用缓存。
    expect((entity as { hasChildren?: boolean }).hasChildren).toBe(true);
    expect((entity as { title?: string }).title).toBe('root');
    expect(getEntityStatus(entity).local).toBe(true);
  });
});
