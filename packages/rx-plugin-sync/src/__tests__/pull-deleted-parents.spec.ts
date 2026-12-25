/**
 * @fileoverview `pull-deleted-parents.ts` —— 父行在远端删掉、外键被置空，日志里没有这一笔。
 *
 * 整条链路的用例在 PGlite 的 `sync-own-later-changes.spec.ts`。
 */
import { Entity, EntityBase, PropertyType, RelationKind, type RemoteChange } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import { settleDeletedParents, type DeletedParentSource } from '../pull-deleted-parents.js';

@Entity({
  name: 'GoneList',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    { name: 'items', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'GoneItem', mappedProperty: 'list' },
    { name: 'owned', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'GoneItem', mappedProperty: 'owner' }
  ]
})
class GoneList extends EntityBase {}

@Entity({
  name: 'GoneItem',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    { name: 'list', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'GoneList', mappedProperty: 'items', nullable: true },
    { name: 'owner', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'GoneList', mappedProperty: 'owned' }
  ]
})
class GoneItem extends EntityBase {}

const log = (id: number, entity: string, entityId: string, over: Partial<RemoteChange> = {}): RemoteChange =>
  ({ id, namespace: 'public', entity, entityId, branchId: 'main', type: 'UPDATE', patch: {}, ...over }) as RemoteChange;
const moved = (id: number, listId: string, over: Partial<RemoteChange> = {}): RemoteChange =>
  log(id, 'GoneItem', 'item', { patch: { title: '条目', listId }, ...over });
const removed = (id: number, listId: string): RemoteChange =>
  log(id, 'GoneList', listId, { type: 'DELETE', patch: null });

const settle = async (
  changes: RemoteChange[],
  { local = [] as string[], remote = [] as Record<string, unknown>[], mine = [] as number[] } = {}
) => {
  const remoteRows = vi.fn(async () => remote);
  const read = () => ({
    find: async ({ where }: { where: { rules: { value: unknown[] }[] } }) =>
      local.filter(id => where.rules[0].value.includes(id)).map(id => ({ id }))
  });
  const settled = await settleDeletedParents(
    {
      entities: [GoneList, GoneItem],
      read: read as unknown as DeletedParentSource['read'],
      selectForeign: async all => all.filter(({ id }) => !mine.includes(id)),
      remoteRows
    },
    changes
  );
  return { patches: changes.map(change => settled(change).patch), remoteRows };
};

describe('settleDeletedParents', () => {
  it('同一批里后来删了父行：只置空这一处，不问远端，不动入参', async () => {
    const change = moved(1, 'p2');
    const { patches, remoteRows } = await settle([change, removed(2, 'p2')], { local: ['p2'] });
    expect(patches[0]).toEqual({ title: '条目', listId: null });
    expect(change.patch).toEqual({ title: '条目', listId: 'p2' });
    expect(remoteRows).not.toHaveBeenCalled();
  });

  it('删掉之后又重建、再挂上去的，照挂；之前挂的那次仍置空', async () => {
    const changes = [moved(1, 'p2'), removed(2, 'p2'), log(3, 'GoneList', 'p2', { type: 'INSERT' }), moved(4, 'p2')];
    const { patches } = await settle(changes);
    expect([patches[0], patches[3]]).toMatchObject([{ listId: null }, { listId: 'p2' }]);
  });

  it('父行不在本地：远端的子行已经不指着它，或子行自己也没了，才置空', async () => {
    const changes = [moved(1, 'p2')];
    expect((await settle(changes, { remote: [{ id: 'item', listId: null }] })).patches[0]).toMatchObject({
      listId: null
    });
    expect((await settle(changes, { remote: [{ id: 'item', listId: 'p3' }] })).patches[0]).toMatchObject({
      listId: null
    });
    expect((await settle(changes)).patches[0]).toMatchObject({ listId: null });
    expect((await settle(changes, { remote: [{ id: 'item', listId: 'p2' }] })).patches[0]).toMatchObject({
      listId: 'p2'
    });
    // 没有读这一列的权限：判不了
    expect((await settle(changes, { remote: [{ id: 'item' }] })).patches[0]).toMatchObject({ listId: 'p2' });
  });

  it('父行在本地、或在这一批里新来：不问远端', async () => {
    const present = await settle([moved(1, 'p2')], { local: ['p2'] });
    const arriving = await settle([log(1, 'GoneList', 'p2', { type: 'INSERT' }), moved(2, 'p2')]);
    for (const { patches, remoteRows } of [present, arriving]) {
      expect(patches.at(-1)).toMatchObject({ listId: 'p2' });
      expect(remoteRows).not.toHaveBeenCalled();
    }
  });

  it('别的分支上的变更：远端业务表里没有它们，不拿来判', async () => {
    const { patches, remoteRows } = await settle([moved(1, 'p2', { branchId: 'work' })]);
    expect(patches[0]).toMatchObject({ listId: 'p2' });
    expect(remoteRows).not.toHaveBeenCalled();
  });

  it('本机推的删除不算数：父行在当前分支里可能还在', async () => {
    const { patches } = await settle([moved(1, 'p2'), removed(2, 'p2')], { local: ['p2'], mine: [2] });
    expect(patches[0]).toMatchObject({ listId: 'p2' });
  });

  it('外键不是 SET NULL：不动', async () => {
    const change = log(1, 'GoneItem', 'item', { patch: { ownerId: 'p2' } });
    const { patches, remoteRows } = await settle([change, removed(2, 'p2')]);
    expect(patches[0]).toEqual({ ownerId: 'p2' });
    expect(remoteRows).not.toHaveBeenCalled();
  });
});
