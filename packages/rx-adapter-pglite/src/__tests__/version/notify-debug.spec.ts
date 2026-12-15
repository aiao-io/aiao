import { AiaoRx, AiaoRxChange, SyncType } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { generateDbName } from '../test-utils.js';

describe('notify trigger debug', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeAll(async () => {
    const db = new AiaoRx({
      dbName: generateDbName(),
      entities: [Todo],
      sync: {
        local: { adapter: 'pglite' },
        type: SyncType.None
      }
    });
    db.adapter(
      'pglite',
      db =>
        new AiaoRxAdapterPGlite(db, {
          store: 'memory'
        })
    );
    rx = db;
    adapter = await rx.getAdapter('pglite');
    await rx.connect('pglite');
  });

  afterAll(async () => {
    if (rx) {
      await rx.disconnectAll();
    }
  });

  it('should have notify_change function', async () => {
    const funcResult = await adapter.query(`
      SELECT proname
      FROM pg_proc
      WHERE proname = 'notify_change'
    `);
    expect(funcResult.rows.length).toBeGreaterThan(0);
  });

  it('should trigger NOTIFY when inserting into AiaoRxChange', async () => {
    const todo = new Todo();
    todo.title = 'test';
    await todo.save();

    await new Promise(resolve => setTimeout(resolve, 1000));

    const changes = await adapter.getRepository(AiaoRxChange).find({
      where: { combinator: 'and', rules: [] }
    });

    expect(changes.length).toBeGreaterThan(0);
  });
});
