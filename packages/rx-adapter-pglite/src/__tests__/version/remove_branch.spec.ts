import { AiaoRx, AiaoRxBranch, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { cleanup_db, generateDbName } from '../test-utils.js';

describe('removeBranch', () => {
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
    adapter = await db.getAdapter('pglite');
    db.use(aiaoRxPluginHistory);
    await db.connect('pglite');
  });

  afterEach(async () => {
    await cleanup_db(adapter);
  });

  afterAll(async () => {
    if (rx) await rx.disconnectAll();
  });

  it('should throw error when trying to remove non-existent branch', async () => {
    await expect(rx.versionManager.removeBranch('non-existent-branch')).rejects.toThrow(
      "Branch 'non-existent-branch' not found"
    );
  });

  it('should throw error when trying to remove main branch', async () => {
    await expect(rx.versionManager.removeBranch('main')).rejects.toThrow('Cannot remove main branch');
  });

  it('should remove branch successfully', async () => {
    const todo = new Todo();
    todo.title = '1';
    await todo.save();
    await rx.versionManager.createBranch('branch_01');
    await rx.versionManager.removeBranch('branch_01');
    const branches = await adapter.getRepository(AiaoRxBranch).find({
      where: {
        combinator: 'and',
        rules: [{ field: 'id', operator: '=', value: 'branch_01' }]
      }
    });
    expect(branches.length).toBe(0);
  });
});
