import { AiaoRx, Entity, EntityBase, getEntityMetadata, PropertyType, SyncType, WorktreeTableSet } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../index.js';
import generate_table_create_sql from '../../table/create_table_sql.js';

describe('create_table_sql - 单列索引 (PGlite)', () => {
  it('应该为单列索引生成正确的 SQL', async () => {
    @Entity({
      name: 'SingleIdx',
      properties: [
        { name: 'name', type: PropertyType.string },
        { name: 'age', type: PropertyType.number }
      ],
      indexes: [
        {
          name: 'name_idx',
          properties: ['name']
        }
      ]
    })
    class SingleIdx extends EntityBase {
      name!: string;
      age!: number;
    }

    const rx = new AiaoRx({
      dbName: `test-single-idx-${Date.now()}`,
      context: { userId: 'test' },
      entities: [SingleIdx],
      sync: {
        local: { adapter: 'pglite' },
        type: SyncType.None
      }
    });

    rx.adapter('pglite', async db => {
      return new AiaoRxAdapterPGlite(db, { store: 'memory' });
    }).init();

    const adapter = await rx.getAdapter('pglite');
    await rx.connect('pglite');

    const metadata = getEntityMetadata(SingleIdx);
    const sql = generate_table_create_sql(adapter as AiaoRxAdapterPGlite, metadata, WorktreeTableSet.MAIN);

    expect(sql).toContain('CREATE INDEX "idx_SingleIdx_name_idx"');
    expect(sql).toContain('"name"');
  });
});
