import { AiaoRx, encodeAiaoRxChangeEntityId, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { ENTITIES, User } from '@aiao/rx-test/shop';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import rx_adapter_switch_transaction_id from '../version/switch_transaction_id.js';

describe('事务 ID 上下文', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;
  const dbName = `switch-tx-test-${Date.now()}`;

  beforeAll(async () => {
    rx = new AiaoRx({
      dbName,
      context: { userId: 'test-user' },
      entities: [...ENTITIES],
      sync: {
        local: { adapter: 'pglite' },
        type: SyncType.None
      }
    });

    rx.adapter('pglite', async db => {
      adapter = new AiaoRxAdapterPGlite(db, { store: 'memory' });
      return adapter;
    });

    rx.use(aiaoRxPluginHistory);
    await rx.connect('pglite');
  });

  afterAll(async () => {
    await rx.disconnectAll();
  });

  it('只生成一条参数化的 transaction-local setting，不生成 trigger DDL', () => {
    const transactionId = '123e4567-e89b-12d3-a456-426614174000';
    const statement = rx_adapter_switch_transaction_id(transactionId);

    expect(statement).toEqual({
      sql: "SELECT set_config('rx.transaction_id', $1::text, true)",
      params: [transactionId]
    });
    expect(statement.sql).not.toMatch(/CREATE|DROP|ALTER/i);
  });

  it('日志事务把 executor ID 写入 change，且不改变当前分支', async () => {
    const branchId = 'feature-transaction-setting';
    await rx.versionManager.createBranch(branchId);
    await rx.versionManager.switchBranch(branchId);

    const user = rx.entityManager.instantiate(User);
    user.name = 'Transaction Context User';
    user.age = 30;
    let transactionId = '';

    await adapter.transaction(async executor => {
      transactionId = executor.id;
      await executor.saveMany([user]);
    });

    const result = await adapter.query<{ branchId: string; transactionId: string | null }>(
      `SELECT "branchId", "transactionId" FROM "rx"."rx_change" WHERE "entityId" = $1`,
      [encodeAiaoRxChangeEntityId(user.id)]
    );

    expect(result.rows).toEqual([{ branchId, transactionId }]);
  });
});
