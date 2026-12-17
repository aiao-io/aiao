import { AiaoRx, Entity, EntityBase, getEntityMetadata, PropertyType, SyncType, WorktreeTableSet } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../index.js';
import generate_table_create_sql from '../../table/create_table_sql.js';

describe('create_table_sql - 组合索引 (PGlite)', () => {
  it('应该为组合索引生成正确的 SQL', async () => {
    @Entity({
      name: 'CompositeIdx',
      properties: [
        { name: 'parentId', type: PropertyType.string },
        { name: 'sortOrder', type: PropertyType.string }
      ],
      indexes: [
        {
          name: 'parent_sort',
          properties: ['parentId', 'sortOrder']
        }
      ]
    })
    class CompositeIdx extends EntityBase {
      parentId!: string;
      sortOrder!: string;
    }

    const rx = new AiaoRx({
      dbName: `test-composite-idx-${Date.now()}`,
      context: { userId: 'test' },
      entities: [CompositeIdx],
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

    const metadata = getEntityMetadata(CompositeIdx);
    const sql = generate_table_create_sql(adapter as AiaoRxAdapterPGlite, metadata, WorktreeTableSet.MAIN);

    expect(sql).toContain('CREATE INDEX "idx_CompositeIdx_parent_sort"');
    expect(sql).toContain('"parentId"');
    expect(sql).toContain('"sortOrder"');
  });
});
