/**
 * @fileoverview 删父行之前把要离开的子行带进同一轮：什么时候补拉、补拉到哪里、带不带进来。
 */

import {
  AiaoRx,
  Entity,
  EntityBase,
  getEntityMetadata,
  OnDeleteAction,
  PropertyType,
  RelationKind,
  repositoryKey,
  SyncType,
  type EntityType,
  type RemoteChange,
  type RepositoryIdentifier
} from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import { buildDependencyGraph } from '../dependency-graph.js';
import {
  closeDepartures,
  commonPrefix,
  findEndangeredRows,
  type EndangeredRow,
  type LocalRowReader
} from '../pull-departures.js';

const namespace = 'departures';
const title = { name: 'title', type: PropertyType.string } as const;

@Entity({ name: 'Shelf', namespace, log: false, properties: [title] })
class Shelf extends EntityBase {}

@Entity({ name: 'Author', namespace, log: false, properties: [title] })
class Author extends EntityBase {}

@Entity({
  name: 'Book',
  namespace,
  log: false,
  properties: [title],
  relations: [
    {
      name: 'shelf',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Shelf',
      mappedProperty: 'books',
      onDelete: OnDeleteAction.CASCADE
    },
    { name: 'author', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Author', mappedProperty: 'books' }
  ]
})
class Book extends EntityBase {}

/** 可空多对一，默认 `SET NULL` */
@Entity({
  name: 'Tag',
  namespace,
  log: false,
  properties: [title],
  relations: [
    { name: 'shelf', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Shelf', mappedProperty: 'tags', nullable: true }
  ]
})
class Tag extends EntityBase {}

const entities: EntityType[] = [Shelf, Author, Book, Tag];
new AiaoRx({
  dbName: 'pull-departures',
  entities,
  sync: { local: { adapter: 'local' }, type: SyncType.None }
}).init();
const graph = buildDependencyGraph(entities.map(getEntityMetadata));

const change = (
  id: number,
  entity: string,
  entityId: string,
  type: RemoteChange['type'],
  patch: Record<string, unknown> | null = null
): RemoteChange => ({ id, namespace, entity, entityId, type, patch, inversePatch: null }) as unknown as RemoteChange;

type Rows = ReadonlyMap<EntityType, ReadonlyArray<Record<string, unknown>>>;

/** 只认 `字段 in [...]` 的本地读 */
const readerOf = (stored: Rows) => {
  const reads: string[] = [];
  const read: LocalRowReader = EntityClass => ({
    find: (async ({ where }: { where: { rules: { field: string; value: unknown[] }[] } }) => {
      const [{ field, value }] = where.rules;
      reads.push(`${getEntityMetadata(EntityClass).name}.${field}`);
      return (stored.get(EntityClass) ?? []).filter(row => value.includes(row[field]));
    }) as never
  });
  return { read, reads };
};

interface TestRepo extends RepositoryIdentifier {
  readonly lastPullRemoteChangeId: number;
}

const repoOf = (entity: string, lastPullRemoteChangeId = 0): TestRepo => ({
  namespace,
  entity,
  lastPullRemoteChangeId
});

/** 远端日志、本地现有的行、能不能打开别的仓库；交回补齐之后的一轮与补拉记录 */
const close = async (input: {
  members: TestRepo[];
  changes: RemoteChange[];
  log?: RemoteChange[];
  stored: Rows;
  complete?: boolean;
  closed?: readonly string[];
}) => {
  const { read } = readerOf(input.stored);
  const fetchThrough = vi.fn(async (repo: TestRepo, sinceId: number, throughId: number) =>
    (input.log ?? []).filter(({ entity, id }) => entity === repo.entity && id > sinceId && id <= throughId)
  );
  const result = await closeDepartures(
    graph,
    {
      members: new Map(
        input.members.map(repo => [repositoryKey(repo), { repo, sinceId: repo.lastPullRemoteChangeId }])
      ),
      changes: input.changes,
      complete: input.complete ?? false
    },
    {
      endangered: changes => findEndangeredRows(entities, read, changes),
      open: async repository => (input.closed?.includes(repository.entity) ? undefined : repoOf(repository.entity)),
      fetchThrough
    }
  );
  return {
    ids: result.changes.map(({ id }) => id),
    joined: result.joined.map(({ entity }) => entity),
    fetched: fetchThrough.mock.calls.map(([repo, sinceId, throughId]) => [repo.entity, sinceId, throughId])
  };
};

const removeShelf = change(9, 'Shelf', 's1', 'DELETE');
const bookOnShelf: Rows = new Map<EntityType, Record<string, unknown>[]>([
  [Shelf, [{ id: 's1' }]],
  [Book, [{ id: 'b1', shelfId: 's1', authorId: 'a1' }]]
]);

describe('findEndangeredRows', () => {
  const keysOf = (rows: EndangeredRow[]) => rows.map(({ key, blocks }) => [key, blocks]);

  it('没有删除：不读库', async () => {
    const { read, reads } = readerOf(bookOnShelf);
    expect(await findEndangeredRows(entities, read, [change(1, 'Shelf', 's1', 'UPDATE', { title: '改' })])).toEqual([]);
    expect(reads).toEqual([]);
  });

  it('本地没有要删的行：不往下找', async () => {
    const { read, reads } = readerOf(new Map());
    expect(await findEndangeredRows(entities, read, [removeShelf])).toEqual([]);
    expect(reads).toEqual(['Shelf.id']);
  });

  it('跟着删的与挡着删的分得开，SET NULL 不算', async () => {
    const { read } = readerOf(
      new Map([...bookOnShelf, [Author, [{ id: 'a1' }]], [Tag, [{ id: 't1', shelfId: 's1' }]]])
    );
    expect(keysOf(await findEndangeredRows(entities, read, [removeShelf]))).toEqual([['departures:Book:b1', false]]);
    expect(keysOf(await findEndangeredRows(entities, read, [change(9, 'Author', 'a1', 'DELETE')]))).toEqual([
      ['departures:Book:b1', true]
    ]);
  });

  it.each([
    ['改挂了', change(3, 'Book', 'b1', 'UPDATE', { shelfId: 's2' }), []],
    ['删掉了', change(3, 'Book', 'b1', 'DELETE'), []],
    ['只改了别的字段', change(3, 'Book', 'b1', 'UPDATE', { title: '改' }), [['departures:Book:b1', false]]]
  ] as const)('这一轮里子行%s', async (_name, childChange, expected) => {
    const { read } = readerOf(bookOnShelf);
    expect(keysOf(await findEndangeredRows(entities, read, [childChange, removeShelf]))).toEqual(expected);
  });
});

describe('closeDepartures', () => {
  const moved = change(5, 'Book', 'b1', 'UPDATE', { shelfId: 's2' });

  it('子行没有别的变更：只问一次，照旧跟着父行删', async () => {
    const round = { members: [repoOf('Shelf')], changes: [removeShelf], stored: bookOnShelf };
    expect(await close(round)).toEqual({ ids: [9], joined: [], fetched: [['Book', 0, 9]] });
  });

  it('子行挪走了：连同它的仓库与别的上级一起带进来，删除之后的变更不带', async () => {
    const author = change(4, 'Author', 'a2', 'INSERT', { title: '新作者' });
    const later = change(12, 'Book', 'b1', 'UPDATE', { title: '后来改的' });
    const result = await close({
      members: [repoOf('Shelf')],
      changes: [removeShelf],
      log: [author, moved, later],
      stored: bookOnShelf
    });
    expect(result).toEqual({
      ids: [4, 5, 9],
      joined: ['Book', 'Author'],
      fetched: [
        ['Book', 0, 9],
        ['Author', 0, 9]
      ]
    });
  });

  it('远端也删了、本地会跟着父行删的：不必带进来', async () => {
    const result = await close({
      members: [repoOf('Shelf')],
      changes: [removeShelf],
      log: [change(5, 'Book', 'b1', 'DELETE')],
      stored: bookOnShelf
    });
    expect(result).toMatchObject({ ids: [9], joined: [] });
  });

  it('远端也删了、但挡着父行的：带进来', async () => {
    const result = await close({
      members: [repoOf('Author')],
      changes: [change(9, 'Author', 'a1', 'DELETE')],
      log: [change(5, 'Book', 'b1', 'DELETE')],
      stored: new Map([...bookOnShelf, [Author, [{ id: 'a1' }]]])
    });
    expect(result).toMatchObject({ ids: [5, 9], joined: ['Book'] });
  });

  it('拉不了的仓库：不问远端，照原样删', async () => {
    const result = await close({
      members: [repoOf('Shelf')],
      changes: [removeShelf],
      log: [moved],
      stored: bookOnShelf,
      closed: ['Book']
    });
    expect(result).toEqual({ ids: [9], joined: [], fetched: [] });
  });

  it('各仓库分别读的：子表读完之后才挪走的那条，从读到的地方接着补', async () => {
    const renamed = change(3, 'Book', 'b1', 'UPDATE', { title: '改' });
    const result = await close({
      members: [repoOf('Shelf'), repoOf('Book', 1)],
      changes: [renamed, removeShelf],
      log: [renamed, moved],
      stored: bookOnShelf
    });
    expect(result).toEqual({ ids: [3, 5, 9], joined: [], fetched: [['Book', 3, 9]] });
  });

  it('同一次查询读的：已经齐了，不再问远端', async () => {
    const result = await close({
      members: [repoOf('Shelf'), repoOf('Book')],
      changes: [removeShelf],
      stored: bookOnShelf,
      complete: true
    });
    expect(result).toEqual({ ids: [9], joined: [], fetched: [] });
  });
});

describe('commonPrefix', () => {
  const page = (...ids: number[]) => ids.map(id => change(id, 'Shelf', `s${id}`, 'UPDATE'));

  it('截到拉得最近的那个满页为止；没有满页时全留下', () => {
    const idsOf = (changes: RemoteChange[]) => changes.map(({ id }) => id);
    expect(idsOf(commonPrefix([page(1, 9), page(2, 4), page(7)], 2))).toEqual([1, 2, 4]);
    expect(idsOf(commonPrefix([page(1, 9), page(7), []], 3))).toEqual([1, 9, 7]);
  });
});
