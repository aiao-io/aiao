/**
 * @fileoverview 重放写入多发了哪些语句：没有唯一约束的实体一条不多，没有换手的只多一次读取。
 */

import { AiaoRx, Entity, EntityBase, getEntityMetadata, PropertyType, SyncType, WorktreeTableSet } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import type { SqlStatementSink } from '../../version/execute-sql-statements.js';
import type { SwitchVersionSqlItem, SwitchWriteTarget } from '../../version/switch-result.utils.js';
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

/** 每行一条写入语句 `WRITE <id>`，整项写完读回一次 `BACK <第一行的 id>` */
const itemOf = (EntityClass: typeof SwitchPlain | typeof SwitchNamed, names: Record<string, string>) => {
  const ids = Object.keys(names);
  return {
    metadata: getEntityMetadata(EntityClass),
    ids: new Set(ids),
    changes: new Map(),
    statements: ids.map(id => ({ sql: `WRITE ${id}`, params: [] })),
    selectStatements: [{ sql: `BACK ${ids[0]}`, params: [] }],
    rows: ids.map(id => ({ id, values: { name: names[id] } }))
  } as unknown as SwitchVersionSqlItem;
};

/** 记下发出去的语句；读现值时交回 `stored` */
const recordingSink = (stored: Record<string, string> = {}) => {
  const execute = vi.fn<SqlStatementSink['execute']>(async sql => ({
    sql,
    rowsAffected: 1,
    elapsed: 0,
    results: sql.startsWith('SELECT') ? [{ columns: ['id', 'name'], rows: Object.entries(stored) }] : []
  }));
  const statements = () => execute.mock.calls.map(([sql]) => (sql.startsWith('SELECT') ? 'READ' : sql));
  return { sink: { execute } as unknown as SqlStatementSink, execute, statements };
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
    expect(statements()).toEqual(['WRITE a', 'WRITE b', 'BACK a', 'WRITE c', 'BACK c']);
  });

  it('有唯一约束、没有换手：原次序，几行都只多一次读取', async () => {
    const { sink, execute, statements } = recordingSink({ b: '旧乙', c: '旧丙' });
    await applySwitchWrites(
      sink,
      [],
      [itemOf(SwitchNamed, { a: '甲' }), itemOf(SwitchNamed, { b: '乙', c: '丙' })],
      target
    );
    expect(statements()).toEqual(['READ', 'WRITE a', 'BACK a', 'WRITE b', 'WRITE c', 'BACK b']);
    expect(execute.mock.calls[0][1]).toEqual(['a', 'b', 'c']);
  });

  it('改名后新建同名：只换先后，不拆索引', async () => {
    const { sink, statements } = recordingSink({ b: '甲' });
    await applySwitchWrites(sink, [], [itemOf(SwitchNamed, { a: '甲' }), itemOf(SwitchNamed, { b: '旧甲' })], target);
    expect(statements().filter(sql => !sql.startsWith('BACK'))).toEqual(['READ', 'WRITE b', 'WRITE a']);
  });

  it('没有子行离开要删的父行：先删除再写入，每一项删除仍是现成的一条，不多读', async () => {
    const { sink, statements } = recordingSink();
    const removal = {
      metadata: getEntityMetadata(SwitchPlain),
      ids: new Set(['x', 'y']),
      changes: new Map(),
      statements: [{ sql: 'DELETE x y', params: [] }],
      selectStatements: [{ sql: 'BACK x', params: [] }]
    } as unknown as SwitchVersionSqlItem;
    await applySwitchWrites(sink, [removal], [itemOf(SwitchPlain, { a: '甲' })], target);
    expect(statements()).toEqual(['BACK x', 'DELETE x y', 'WRITE a', 'BACK a']);
  });

  it('几项删除：全部读完才开始删，前一项的级联带不走后一项的行', async () => {
    const { sink, statements } = recordingSink();
    const removals = ['父', '子'].map(
      name =>
        ({
          metadata: getEntityMetadata(SwitchPlain),
          ids: new Set([name]),
          changes: new Map(),
          statements: [{ sql: `DELETE ${name}`, params: [] }],
          selectStatements: [{ sql: `BACK ${name}`, params: [] }]
        }) as unknown as SwitchVersionSqlItem
    );
    await applySwitchWrites(sink, removals, [], target);
    expect(statements()).toEqual(['BACK 父', 'BACK 子', 'DELETE 父', 'DELETE 子']);
  });

  it('退回保存点也失败：两个错误都报出来', async () => {
    const { sink, execute } = recordingSink({ a: '甲', b: '乙' });
    const [writeError, rollbackError] = [new Error('写入失败'), new Error('连接已断')];
    execute.mockImplementation(async sql => {
      if (sql.startsWith('WRITE')) throw writeError;
      if (sql.startsWith('ROLLBACK TO')) throw rollbackError;
      const rows =
        sql.includes('sqlite_master') ?
          [['CREATE UNIQUE INDEX x ON y (z)']]
        : [
            ['a', '甲'],
            ['b', '乙']
          ];
      return { sql, rowsAffected: 0, elapsed: 0, results: [{ columns: [], rows }] };
    });
    const failure = await applySwitchWrites(sink, [], [itemOf(SwitchNamed, { a: '乙', b: '甲' })], target).catch(
      (error: unknown) => error
    );
    expect(failure).toBeInstanceOf(AggregateError);
    expect(failure).toMatchObject({ errors: [writeError, rollbackError], cause: writeError });
  });
});
