/**
 * @fileoverview `foreign-key-rewrites.ts` —— 从哪些行找起、读哪些列、值怎么落。
 *
 * 数据库真的照外键改写的整条链路在 `workingTreeCaptureConformanceSuite`，六个后端都跑；这里的执行器是替身。
 */
import {
  AiaoRx,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  SyncType,
  type EntityType,
  type TransactionExecutor
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import type { ChangeCaptureSource } from '../../working-tree/capture-runtime.js';
import { watchForeignKeyRewrites } from '../../working-tree/foreign-key-rewrites.js';
import { decodeWorkingTreePatch } from '../../working-tree/working-tree-patch-codec.js';
import { createMockAdapter } from '../fixtures/test-db-setup.js';

@Entity({
  name: 'RewriteParent',
  properties: [
    { name: 'region', type: PropertyType.string },
    { name: 'code', type: PropertyType.string }
  ],
  indexes: [{ name: 'region_code', properties: ['region', 'code'], unique: true }],
  relations: [{ name: 'nodes', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'RewriteNode', mappedProperty: 'owner' }]
})
class RewriteParent extends EntityBase {}

/** 同时挂在父行与上一级节点下面：前者置空，后者跟着删 */
@Entity({
  name: 'RewriteNode',
  properties: [
    { name: 'serial', type: PropertyType.bigint },
    { name: 'stamp', type: PropertyType.binary, columnName: 'raw_stamp' },
    { name: 'secret', type: PropertyType.json, encrypted: true }
  ],
  relations: [
    {
      name: 'owner',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'RewriteParent',
      mappedProperty: 'nodes',
      nullable: true
    },
    {
      name: 'above',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'RewriteNode',
      mappedProperty: 'below',
      nullable: true,
      onDelete: 'CASCADE'
    },
    { name: 'below', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'RewriteNode', mappedProperty: 'above' }
  ]
} as never)
class RewriteNode extends EntityBase {}

/** 复合外键，删父行时写默认值 */
@Entity({
  name: 'RewriteSite',
  properties: [
    { name: 'region', type: PropertyType.string, default: 'none' },
    { name: 'code', type: PropertyType.string, default: 'none' }
  ],
  relations: [{ name: 'guards', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'RewriteGuard', mappedProperty: 'site' }],
  foreignKeys: [
    {
      name: 'site_parent',
      properties: ['region', 'code'],
      mappedEntity: 'RewriteParent',
      mappedProperties: ['region', 'code'],
      onDelete: 'SET DEFAULT'
    }
  ]
} as never)
class RewriteSite extends EntityBase {}

/** 拦着不让删，不会被改写 */
@Entity({
  name: 'RewriteGuard',
  relations: [
    {
      name: 'site',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'RewriteSite',
      mappedProperty: 'guards',
      onDelete: 'RESTRICT'
    }
  ]
} as never)
class RewriteGuard extends EntityBase {}

const database = new AiaoRx({
  dbName: 'foreign-key-rewrites',
  entities: [RewriteParent, RewriteNode, RewriteSite, RewriteGuard],
  sync: { local: { adapter: 'local' }, type: SyncType.None }
});
database.adapter('local', db => createMockAdapter(db));
database.init();

const source = (
  entity: string,
  entityId: string,
  type: ChangeCaptureSource['type'] = 'DELETE',
  patch: Record<string, unknown> | null = null
): ChangeCaptureSource => ({
  id: null,
  type,
  transactionId: null,
  namespace: 'public',
  entity,
  entityId,
  patch,
  inversePatch: null
});

type Answer = (sql: string) => Record<string, unknown>[];

/** 按语句答话的执行器：把选出来的列逐个从行里取，次序与真实驱动一致 */
const executorOf = (answer: Answer) => {
  const queries: string[] = [];
  const executor = {
    tableRef: (EntityClass: EntityType) => `<${getEntityMetadata(EntityClass).name}>`,
    query: async (sql: string) => {
      queries.push(sql);
      const columns = /^SELECT (.*?) FROM/
        .exec(sql)![1]
        .split(', ')
        .map(item => /"(.*?)"/.exec(item)![1]);
      return { columns, rows: answer(sql).map(row => columns.map(column => row[column])) };
    }
  } as unknown as TransactionExecutor;
  return { executor, queries };
};

const watch = (executor: TransactionExecutor, sources: ChangeCaptureSource[]) =>
  watchForeignKeyRewrites(executor, database.config.entities, sources);

describe('watchForeignKeyRewrites', () => {
  it('没有要删的行，或指着它的外键不改写子行：一条查询都不发', async () => {
    const { executor, queries } = executorOf(() => []);
    const rewritten = await watch(executor, [
      source('RewriteParent', 'p1', 'UPDATE', { code: 'x' }),
      source('RewriteSite', 's1')
    ]);
    expect(await rewritten()).toEqual([]);
    expect(queries).toEqual([]);
  });

  it('只置空的行只读外键，写之后变了才算；主键里的引号照样转义', async () => {
    let written = false;
    const { executor, queries } = executorOf(sql => {
      if (!sql.includes('FROM <RewriteNode>')) return [];
      return [
        { id: 'n1', ownerId: written ? null : "p'1" },
        { id: 'n2', ownerId: "p'1" }
      ];
    });
    const rewritten = await watch(executor, [source('RewriteParent', "p'1")]);
    written = true;
    expect(await rewritten()).toEqual([
      { ...source('RewriteNode', 'n1', 'UPDATE', { ownerId: null }), inversePatch: { ownerId: "p'1" } }
    ]);
    expect(queries[0]).toBe(
      `SELECT "id", "ownerId" FROM <RewriteNode> WHERE ("ownerId") IN ` +
        `(SELECT "id" FROM <RewriteParent> WHERE "id" IN ('p''1'))`
    );
  });

  it('复合外键按父行上对应的列找，写进去的默认值以库里读到的为准', async () => {
    let written = false;
    const { executor, queries } = executorOf(sql =>
      sql.includes('FROM <RewriteSite>') ?
        [{ id: 's1', region: written ? 'none' : 'eu', code: written ? 'none' : 'a' }]
      : []
    );
    const rewritten = await watch(executor, [source('RewriteParent', 'p1')]);
    written = true;
    expect(await rewritten()).toEqual([
      {
        ...source('RewriteSite', 's1', 'UPDATE', { region: 'none', code: 'none' }),
        inversePatch: { region: 'eu', code: 'a' }
      }
    ]);
    expect(queries.some(sql => sql.includes(`WHERE ("region", "code") IN (SELECT "region", "code" FROM`))).toBe(true);
  });

  it('跟着删的行记整行：bigint 与字节带信封，加密列留密文，不含主键', async () => {
    let written = false;
    const stamp = new Uint8Array([0, 255]);
    const { executor } = executorOf(sql => {
      if (written || !sql.includes(`IN ('n1')`)) return [];
      return [{ id: 'n2', serial: '9007199254740993', raw_stamp: stamp, secret: '密文', aboveId: 'n1', ownerId: null }];
    });
    const rewritten = await watch(executor, [source('RewriteNode', 'n1')]);
    written = true;
    const [removed, ...rest] = await rewritten();
    expect(rest).toEqual([]);
    expect(removed).toMatchObject({ type: 'DELETE', entityId: 'n2', patch: null });
    expect(Object.keys(removed.inversePatch!)).not.toContain('id');
    // 落库的是 JSON：带着裸 bigint 会当场抛
    const stored: unknown = JSON.parse(JSON.stringify(removed.inversePatch));
    const resolve = (name: string, namespace: string) => database.schemaManager.getEntityMetadata(name, namespace);
    expect(
      decodeWorkingTreePatch({ resolveTargetMetadata: resolve }, { namespace: 'public', entity: 'RewriteNode' }, stored)
    ).toMatchObject({ serial: 9007199254740993n, stamp, secret: '密文', aboveId: 'n1', ownerId: null });
  });

  it('先按置空记过、后来才知道会跟着删的行：补成整行，再往下找', async () => {
    let written = false;
    const { executor } = executorOf(sql => {
      if (written) return [];
      if (sql.includes('("ownerId") IN')) return [{ id: 'n2', ownerId: 'p1' }];
      if (sql.includes(`IN ('n1')`)) return [{ id: 'n2', ownerId: 'p1', aboveId: 'n1', serial: 2 }];
      if (sql.includes(`IN ('n2')`)) return [{ id: 'n3', ownerId: null, aboveId: 'n2', serial: 3 }];
      return [];
    });
    const rewritten = await watch(executor, [source('RewriteParent', 'p1'), source('RewriteNode', 'n1')]);
    written = true;
    const removed = await rewritten();
    expect(removed.map(({ entityId, type }) => [entityId, type])).toEqual([
      ['n2', 'DELETE'],
      ['n3', 'DELETE']
    ]);
    for (const { inversePatch } of removed) expect(inversePatch).toHaveProperty('serial');
  });

  it('互相挂着的行不会一直找下去；这一批自己删的行不重复', async () => {
    let written = false;
    const { executor } = executorOf(sql => {
      if (written) return [];
      if (sql.includes(`IN ('n1')`)) return [{ id: 'n2', aboveId: 'n1', serial: 2 }];
      if (sql.includes(`IN ('n2')`))
        return [
          { id: 'n1', aboveId: 'n2' },
          { id: 'n2', aboveId: 'n2' }
        ];
      return [];
    });
    const rewritten = await watch(executor, [source('RewriteNode', 'n1')]);
    written = true;
    expect((await rewritten()).map(({ entityId }) => entityId)).toEqual(['n2']);
  });

  it('这一批自己写过的外键以那次写为准', async () => {
    let written = false;
    const { executor } = executorOf(sql =>
      sql.includes('FROM <RewriteNode>') ? [{ id: 'n1', ownerId: written ? 'p2' : 'p1' }] : []
    );
    const rewritten = await watch(executor, [
      source('RewriteParent', 'p1'),
      source('RewriteNode', 'n1', 'UPDATE', { ownerId: 'p2' })
    ]);
    written = true;
    expect(await rewritten()).toEqual([]);
  });
});
