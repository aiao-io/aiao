/**
 * @fileoverview 重放写入多发了哪些语句：没有唯一约束的实体一条不多，没有换手的只多一次读取，每一项删除先读一次要删的行。
 */

import { AiaoRx, Entity, EntityBase, getEntityMetadata, PropertyType, SyncType, WorktreeTableSet } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import type { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import type { SwitchVersionSqlItem, SwitchWriteTarget } from '../../version/switch-result.interface.js';
import { applySwitchWrites } from '../../version/switch-writes.js';

@Entity({ name: 'SwitchPlain', log: false, properties: [{ name: 'title', type: PropertyType.string }] })
class SwitchPlain extends EntityBase {
  title!: string;
}

@Entity({ name: 'SwitchNamed', log: false, properties: [{ name: 'name', type: PropertyType.string, unique: true }] })
class SwitchNamed extends EntityBase {
  name!: string;
}

const entities = [SwitchPlain, SwitchNamed];
new AiaoRx({
  dbName: 'switch-writes',
  entities,
  sync: { local: { adapter: 'local' }, type: SyncType.None }
}).init();

const target: SwitchWriteTarget = {
  tableSet: WorktreeTableSet.MAIN,
  includesCascades: false,
  schema: () => entities.map(getEntityMetadata)
};

/** 每行一条写入语句，语句就叫 `WRITE <id>` */
const itemOf = (
  EntityClass: typeof SwitchPlain | typeof SwitchNamed,
  names: Record<string, string>
): SwitchVersionSqlItem => ({
  metadata: getEntityMetadata(EntityClass),
  ids: new Set(Object.keys(names)),
  changes: new Map(),
  params: [],
  sql: Object.keys(names)
    .map(id => `WRITE ${id}`)
    .join('---STATEMENT_SEPARATOR---'),
  rows: Object.entries(names).map(([id, name]) => ({ id, values: { name } }))
});

/** 记下发出去的语句；读现值时交回 `stored` */
const recordingSink = (stored: Record<string, string> = {}) => {
  type Query = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; affectedRows: number; fields: [] }>;
  const query = vi.fn<Query>(async sql => ({
    rows: sql.startsWith('SELECT') ? Object.entries(stored).map(([id, f0]) => ({ id, f0 })) : [{ sql }],
    affectedRows: 1,
    fields: []
  }));
  const statements = () => query.mock.calls.map(([sql]) => (sql.startsWith('SELECT') ? 'READ' : sql));
  return { sink: { query } as unknown as AiaoRxAdapterPGlite, query, statements };
};

describe('applySwitchWrites：语句数与次序', () => {
  it('没有唯一约束的实体：原次序，一条不多', async () => {
    const { sink, statements } = recordingSink();
    await applySwitchWrites(
      sink,
      [],
      [itemOf(SwitchPlain, { a: '甲', b: '乙' }), itemOf(SwitchPlain, { c: '丙' })],
      target
    );
    expect(statements()).toEqual(['WRITE a', 'WRITE b', 'WRITE c']);
  });

  it('有唯一约束、没有换手：原次序，几行都只多一次读取', async () => {
    const { sink, query, statements } = recordingSink({ b: '旧乙', c: '旧丙' });
    await applySwitchWrites(
      sink,
      [],
      [itemOf(SwitchNamed, { a: '甲' }), itemOf(SwitchNamed, { b: '乙', c: '丙' })],
      target
    );
    expect(statements()).toEqual(['READ', 'WRITE a', 'WRITE b', 'WRITE c']);
    expect(query.mock.calls[0][1]).toEqual([['a', 'b', 'c']]);
  });

  it('改名后新建同名：只换先后，不拆索引；每项的结果仍归各项', async () => {
    const { sink, statements } = recordingSink({ b: '甲' });
    const [inserts, updates] = [itemOf(SwitchNamed, { a: '甲' }), itemOf(SwitchNamed, { b: '旧甲' })];
    await applySwitchWrites(sink, [], [inserts, updates], target);
    expect(statements()).toEqual(['READ', 'WRITE b', 'WRITE a']);
    expect(inserts.successResults?.rows).toEqual([{ sql: 'WRITE a' }]);
    expect(updates.successResults?.rows).toEqual([{ sql: 'WRITE b' }]);
  });

  it('没有子行离开要删的父行：先删除再写入，每一项删除仍是一条语句，只多读一次要删的行', async () => {
    const { sink, query, statements } = recordingSink({ x: '子' });
    const removal = { ...itemOf(SwitchPlain, { x: '子', y: '丑' }), sql: 'DELETE', rows: undefined };
    await applySwitchWrites(sink, [removal], [itemOf(SwitchPlain, { a: '甲' })], target);
    expect(statements()).toEqual(['READ', 'DELETE', 'WRITE a']);
    expect(query.mock.calls.slice(0, 2).map(([, params]) => params)).toEqual([[['x', 'y']], [['x', 'y']]]);
    expect(removal.successResults?.rows, '只有库里真有的那一行').toEqual([{ id: 'x', f0: '子' }]);
  });

  it('几项删除：全部读完才开始删，前一项的级联带不走后一项的行', async () => {
    const { sink, statements } = recordingSink();
    const [parents, children] = ['父', '子'].map(name => ({
      ...itemOf(SwitchPlain, { [name]: name }),
      sql: `DELETE ${name}`
    }));
    await applySwitchWrites(sink, [parents, children], [], target);
    expect(statements()).toEqual(['READ', 'READ', 'DELETE 父', 'DELETE 子']);
  });
});
