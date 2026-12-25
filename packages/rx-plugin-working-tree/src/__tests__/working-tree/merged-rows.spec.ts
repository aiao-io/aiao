/**
 * @fileoverview `merged-rows.ts` —— 旧值从哪来、从哪些行找起、读哪些列、值怎么落。
 *
 * 数据库真的照外键改写的整条链路在 `workingTreeCaptureConformanceSuite`，六个后端都跑；这里的表在内存里。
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
import { rowKeyOf, type BranchRow, type BranchRows } from '../../working-tree/branch-rows.js';
import type { ChangeCaptureSource } from '../../working-tree/capture-runtime.js';
import { watchMergedRows } from '../../working-tree/merged-rows.js';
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
  dbName: 'merged-rows',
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

type Tables = Partial<Record<'RewriteParent' | 'RewriteNode' | 'RewriteSite', Record<string, unknown>[]>>;

const quoted = (list: string): string[] =>
  [...list.matchAll(/'((?:[^']|'')*)'/g)].map(([, id]) => id.replaceAll("''", "'"));
const columnsIn = (list: string): string[] => [...list.matchAll(/"(\w+)"/g)].map(([, column]) => column);

/** 内存表，只认这个模块会发的两种条件：按主键，按外键指着的父行 */
const executorOver = (tables: Tables) => {
  const state = { tables, queries: [] as string[] };
  const rowsOf = (entity: string) => state.tables[entity as keyof Tables] ?? [];
  const byIds = (entity: string, ids: string) => rowsOf(entity).filter(row => quoted(ids).includes(String(row['id'])));
  const matching = (entity: string, where: string): Record<string, unknown>[] => {
    const nested = /^\((.*?)\) IN \(SELECT (.*?) FROM <(\w+)> WHERE "id" IN \((.*)\)\)$/.exec(where);
    if (!nested) return byIds(entity, /^"id" IN \((.*)\)$/.exec(where)![1]);
    const [, own, mapped, parent, ids] = nested;
    const keys = byIds(parent, ids).map(row => columnsIn(mapped).map(column => row[column]));
    return rowsOf(entity).filter(row =>
      keys.some(key => columnsIn(own).every((column, index) => row[column] != null && row[column] === key[index]))
    );
  };
  const executor = {
    tableRef: (EntityClass: EntityType) => `<${getEntityMetadata(EntityClass).name}>`,
    query: async (sql: string) => {
      state.queries.push(sql);
      const [, selected, entity, where] = /^SELECT (.*?) FROM <(\w+)> WHERE (.*)$/.exec(sql)!;
      const columns = columnsIn(selected);
      return { columns, rows: matching(entity, where).map(row => columns.map(column => row[column])) };
    }
  } as unknown as TransactionExecutor;
  return { executor, state };
};

/** 写之前是 `before`、写之后是 `after`；清单里的与补上的各是什么 */
const captured = async (before: Tables, after: Tables, sources: ChangeCaptureSource[], branch?: BranchRows) => {
  const { executor, state } = executorOver(before);
  const merged = await watchMergedRows(executor, database.config.entities, sources, branch);
  state.tables = after;
  return { sources: merged.sources, rewritten: await merged.rewritten(), queries: state.queries };
};

describe('watchMergedRows：清单里的变更', () => {
  it('旧值取本机这一行的，不用清单里的；只读要写的那几列', async () => {
    const tables = { RewriteParent: [{ id: 'p1', region: 'eu', code: '本机的' }] };
    const theirs = { ...source('RewriteParent', 'p1', 'UPDATE', { code: '别人的' }), inversePatch: { code: '很早的' } };
    const { sources, rewritten, queries } = await captured(tables, tables, [theirs]);
    expect(sources).toEqual([{ ...theirs, inversePatch: { code: '本机的' } }]);
    expect(rewritten).toEqual([]);
    expect(queries).toEqual([`SELECT "id", "code" FROM <RewriteParent> WHERE "id" IN ('p1')`]);
  });

  it('删除带上本机的整行；补丁里有不认得的字段也不拦', async () => {
    const { sources } = await captured(
      {
        RewriteSite: [
          { id: 's1', region: 'eu', code: 'a' },
          { id: 's2', region: 'us', code: 'b' }
        ]
      },
      {},
      [source('RewriteSite', 's1'), source('RewriteSite', 's2', 'UPDATE', { code: 'c', gone: 1 })]
    );
    expect(sources[0].inversePatch).toMatchObject({ region: 'eu', code: 'a' });
    expect(sources[1].inversePatch).toEqual({ code: 'b' });
  });

  it('本机没有的行：新建没有旧值可退，修改与删除什么也没写到', async () => {
    const created = { ...source('RewriteSite', 's1', 'INSERT', { code: 'a' }), inversePatch: { code: '很早的' } };
    const { sources, rewritten } = await captured({}, { RewriteSite: [{ id: 's1', code: 'a' }] }, [
      created,
      source('RewriteSite', 's2', 'UPDATE', { code: 'c' }),
      source('RewriteSite', 's3')
    ]);
    expect(sources).toEqual([{ ...created, inversePatch: null }]);
    expect(rewritten).toEqual([]);
  });

  it('新建的其实是本机已有的行：记成修改，只记写完真的变了的列', async () => {
    const { sources, rewritten } = await captured(
      { RewriteSite: [{ id: 's1', region: 'eu', code: 'a', createdBy: '我' }] },
      { RewriteSite: [{ id: 's1', region: 'none', code: 'b', createdBy: '我' }] },
      [source('RewriteSite', 's1', 'INSERT', { id: 's1', code: 'b', createdBy: '别人' })]
    );
    expect(sources).toEqual([]);
    expect(rewritten).toEqual([
      {
        ...source('RewriteSite', 's1', 'UPDATE', { region: 'none', code: 'b' }),
        inversePatch: { region: 'eu', code: 'a' }
      }
    ]);
  });
});

describe('watchMergedRows：切过分支的库', () => {
  /** 这条分支自己记录的样子；`asked` 是问过哪些行 */
  const branchWith = (rows: Record<string, BranchRow>) => {
    const asked: string[][] = [];
    const read = async (sources: readonly ChangeCaptureSource[]) => {
      asked.push(sources.map(({ entityId }) => entityId));
      return new Map(sources.map(source => [rowKeyOf(source), rows[source.entityId]]));
    };
    return { branch: { read } as unknown as BranchRows, asked };
  };
  const site = (id: string, code: string) => ({ id, region: 'eu', code });

  it('本地的行就是清单里的旧值：不去查；时间写法不同、审计列不同也算一样', async () => {
    const { branch, asked } = branchWith({});
    const tables = {
      RewriteSite: [{ ...site('s1', '旧的'), updatedBy: '我' }, site('s2', '要删')],
      RewriteParent: [site('p1', 'a')]
    };
    const { sources } = await captured(
      tables,
      tables,
      [
        {
          ...source('RewriteSite', 's1', 'UPDATE', { code: '新的', updatedBy: '别人' }),
          inversePatch: { code: '旧的' }
        },
        { ...source('RewriteSite', 's2'), inversePatch: { region: 'eu', code: '要删' } },
        source('RewriteSite', 's3', 'INSERT', { id: 's3', code: '加的' })
      ],
      branch
    );
    expect(sources.map(({ entityId }) => entityId)).toEqual(['s1', 's2', 's3']);
    expect(asked).toEqual([]);
  });

  it('长整数与字节列：和清单里的旧值一样就不去查，不一样才查', async () => {
    const { branch, asked } = branchWith({ n2: { exists: true, values: {} } });
    const node = (id: string, serial: string) => ({ id, serial, raw_stamp: Uint8Array.of(1, 2) });
    const tables = { RewriteNode: [node('n1', '9007199254740993'), node('n2', '9007199254740995')] };
    const listed = { serial: 9007199254740993n, stamp: Uint8Array.of(1, 2) };
    const change = { serial: 1n, stamp: Uint8Array.of(3) };
    await captured(
      tables,
      tables,
      ['n1', 'n2'].map(id => ({ ...source('RewriteNode', id, 'UPDATE', change), inversePatch: listed })),
      branch
    );
    expect(asked).toEqual([['n2']]);
  });

  it('对不上的一次问完：值不一样、本地多一行、本地少一行、清单没给旧值', async () => {
    const { branch, asked } = branchWith({
      s1: { exists: true, values: { code: '提交过的' } },
      s2: { exists: false, values: {} },
      s3: { exists: true, values: { region: 'us', code: '提交过的' } },
      s4: { exists: true, values: {} }
    });
    const tables = {
      RewriteSite: [site('s1', '带来的'), site('s2', '带来的'), site('s4', '本地的'), site('s5', '一样')]
    };
    const added = source('RewriteSite', 's2', 'INSERT', { id: 's2', region: 'eu', code: '带来的' });
    const { sources, rewritten } = await captured(
      tables,
      tables,
      [
        { ...source('RewriteSite', 's1', 'UPDATE', { code: '别人的' }), inversePatch: { code: '很早的' } },
        added,
        { ...source('RewriteSite', 's3'), inversePatch: { region: 'eu', code: '很早的' } },
        source('RewriteSite', 's4', 'UPDATE', { code: '别人的' }),
        { ...source('RewriteSite', 's5', 'UPDATE', { code: '别人的' }), inversePatch: { code: '一样' } }
      ],
      branch
    );
    expect(asked).toEqual([['s1', 's2', 's3', 's4']]);
    expect(sources.map(({ entityId, type, inversePatch }) => [entityId, type, inversePatch])).toEqual([
      ['s1', 'UPDATE', { code: '提交过的' }],
      ['s2', 'INSERT', null],
      ['s3', 'DELETE', { region: 'us', code: '提交过的' }],
      ['s4', 'UPDATE', { code: '本地的' }],
      ['s5', 'UPDATE', { code: '一样' }]
    ]);
    expect(rewritten).toEqual([]);
  });

  it('这条分支没写过的字段用清单里的旧值；这条分支没有的行，修改与删除不记', async () => {
    const { branch } = branchWith({
      s1: { exists: true, values: { region: 'us' } },
      s2: { exists: false, values: {} }
    });
    const tables = { RewriteSite: [site('s1', '带来的'), site('s2', '带来的')] };
    const { sources } = await captured(
      tables,
      tables,
      [
        { ...source('RewriteSite', 's1'), inversePatch: { region: 'eu', code: '日志里的' } },
        { ...source('RewriteSite', 's2', 'UPDATE', { code: '别人的' }), inversePatch: { code: '日志里的' } }
      ],
      branch
    );
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ entityId: 's1', inversePatch: { region: 'us', code: '日志里的' } });
  });

  it('删掉又重建成原样：提交里的时间写法不同，不算改过', async () => {
    const createdAt = '2026-01-01T00:00:00+00:00';
    const { branch } = branchWith({ s1: { exists: true, values: { region: 'eu', code: '原样', createdAt } } });
    const row = { ...site('s1', '原样'), createdAt: '2026-01-01T00:00:00.000Z' };
    const rebuilt = { ...source('RewriteSite', 's1', 'INSERT', row), inversePatch: { region: 'eu', code: '对不上' } };
    const { sources, rewritten } = await captured({ RewriteSite: [row] }, { RewriteSite: [row] }, [rebuilt], branch);
    expect(sources).toEqual([]);
    expect(rewritten).toEqual([]);
  });

  it('删掉又重建、带过来的行里已经是新值：照这条分支的样子记成修改', async () => {
    const { branch } = branchWith({ s1: { exists: true, values: { region: 'eu', code: '提交过的' } } });
    const tables = { RewriteSite: [site('s1', '重建的')] };
    const rebuilt = {
      ...source('RewriteSite', 's1', 'INSERT', { id: 's1', region: 'eu', code: '重建的' }),
      inversePatch: { region: 'eu', code: '提交过的' }
    };
    const { sources, rewritten } = await captured(tables, tables, [rebuilt], branch);
    expect(sources).toEqual([]);
    expect(rewritten).toEqual([
      { ...source('RewriteSite', 's1', 'UPDATE', { code: '重建的' }), inversePatch: { code: '提交过的' } }
    ]);
  });
});

describe('watchMergedRows：外键连带改写的行', () => {
  const parent = (id: string, values = {}) => ({ id, region: 'eu', code: 'a', ...values });
  const deleteParent = source('RewriteParent', 'p1');

  it('没有外键指着要删的行，或指着它的不改写子行：只读它自己', async () => {
    const { queries } = await captured({ RewriteSite: [{ id: 's1' }] }, {}, [source('RewriteSite', 's1')]);
    expect(queries).toHaveLength(1);
  });

  it('只置空的行只读外键，写之后变了才算；主键里的引号照样转义', async () => {
    const { rewritten, queries } = await captured(
      {
        RewriteParent: [parent("p'1")],
        RewriteNode: [
          { id: 'n1', ownerId: "p'1" },
          { id: 'n2', ownerId: "p'1" }
        ]
      },
      {
        RewriteNode: [
          { id: 'n1', ownerId: null },
          { id: 'n2', ownerId: "p'1" }
        ]
      },
      [source('RewriteParent', "p'1")]
    );
    expect(rewritten).toEqual([
      { ...source('RewriteNode', 'n1', 'UPDATE', { ownerId: null }), inversePatch: { ownerId: "p'1" } }
    ]);
    expect(queries).toContain(
      `SELECT "id", "ownerId" FROM <RewriteNode> WHERE ("ownerId") IN ` +
        `(SELECT "id" FROM <RewriteParent> WHERE "id" IN ('p''1'))`
    );
  });

  it('复合外键按父行上对应的列找，写进去的默认值以库里读到的为准', async () => {
    const { rewritten } = await captured(
      {
        RewriteParent: [parent('p1')],
        RewriteSite: [
          { id: 's1', region: 'eu', code: 'a' },
          { id: 's2', region: 'eu', code: 'b' }
        ]
      },
      {
        RewriteSite: [
          { id: 's1', region: 'none', code: 'none' },
          { id: 's2', region: 'eu', code: 'b' }
        ]
      },
      [deleteParent]
    );
    expect(rewritten).toEqual([
      {
        ...source('RewriteSite', 's1', 'UPDATE', { region: 'none', code: 'none' }),
        inversePatch: { region: 'eu', code: 'a' }
      }
    ]);
  });

  it('跟着删的行记整行：bigint 与字节带信封，加密列留密文，不含主键', async () => {
    const stamp = new Uint8Array([0, 255]);
    const { rewritten } = await captured(
      {
        RewriteNode: [
          { id: 'n1' },
          { id: 'n2', serial: '9007199254740993', raw_stamp: stamp, secret: '密文', aboveId: 'n1', ownerId: null }
        ]
      },
      {},
      [source('RewriteNode', 'n1')]
    );
    expect(rewritten).toHaveLength(1);
    expect(rewritten[0]).toMatchObject({ type: 'DELETE', entityId: 'n2', patch: null });
    expect(Object.keys(rewritten[0].inversePatch!)).not.toContain('id');
    // 落库的是 JSON：带着裸 bigint 会当场抛
    const stored: unknown = JSON.parse(JSON.stringify(rewritten[0].inversePatch));
    const resolve = (name: string, namespace: string) => database.schemaManager.getEntityMetadata(name, namespace);
    expect(
      decodeWorkingTreePatch({ resolveTargetMetadata: resolve }, { namespace: 'public', entity: 'RewriteNode' }, stored)
    ).toMatchObject({ serial: 9007199254740993n, stamp, secret: '密文', aboveId: 'n1', ownerId: null });
  });

  it('先按置空记过、后来才知道会跟着删的行：补成整行，再往下找', async () => {
    const { rewritten } = await captured(
      {
        RewriteParent: [parent('p1')],
        RewriteNode: [
          { id: 'n1' },
          { id: 'n2', ownerId: 'p1', aboveId: 'n1', serial: 2 },
          { id: 'n3', aboveId: 'n2', serial: 3 }
        ]
      },
      {},
      [deleteParent, source('RewriteNode', 'n1')]
    );
    expect(rewritten.map(({ entityId, type }) => [entityId, type])).toEqual([
      ['n2', 'DELETE'],
      ['n3', 'DELETE']
    ]);
    for (const { inversePatch } of rewritten) expect(inversePatch).toHaveProperty('serial');
  });

  it('互相挂着的行不会一直找下去；这一批自己删的行不重复', async () => {
    const { rewritten } = await captured(
      {
        RewriteNode: [
          { id: 'n1', aboveId: 'n2' },
          { id: 'n2', aboveId: 'n1' }
        ]
      },
      {},
      [source('RewriteNode', 'n1')]
    );
    expect(rewritten.map(({ entityId }) => entityId)).toEqual(['n2']);
  });

  it('这一批自己写过的外键以那次写为准', async () => {
    const { sources, rewritten } = await captured(
      { RewriteParent: [parent('p1')], RewriteNode: [{ id: 'n1', ownerId: 'p1' }] },
      { RewriteNode: [{ id: 'n1', ownerId: 'p2' }] },
      [deleteParent, source('RewriteNode', 'n1', 'UPDATE', { ownerId: 'p2' })]
    );
    expect(sources[1].inversePatch).toEqual({ ownerId: 'p1' });
    expect(rewritten).toEqual([]);
  });
});
