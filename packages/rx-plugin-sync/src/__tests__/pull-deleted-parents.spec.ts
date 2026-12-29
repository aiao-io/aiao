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

/** 按租户分开的清单与条目：外键连租户一起指过去 */
@Entity({
  name: 'GoneTenantList',
  properties: [{ name: 'tenantId', type: PropertyType.string }],
  indexes: [{ name: 'tenant_list', properties: ['id', 'tenantId'], unique: true }]
})
class GoneTenantList extends EntityBase {}

@Entity({
  name: 'GoneTenantItem',
  properties: [
    { name: 'tenantId', type: PropertyType.string },
    { name: 'listId', type: PropertyType.uuid, nullable: true }
  ],
  foreignKeys: [
    {
      name: 'tenant_item_list',
      properties: ['listId', 'tenantId'],
      mappedEntity: 'GoneTenantList',
      mappedProperties: ['id', 'tenantId'],
      onDelete: 'SET NULL'
    }
  ]
} as never)
class GoneTenantItem extends EntityBase {}

const log = (id: number, entity: string, entityId: string, over: Partial<RemoteChange> = {}): RemoteChange =>
  ({ id, namespace: 'public', entity, entityId, branchId: 'main', type: 'UPDATE', patch: {}, ...over }) as RemoteChange;
const moved = (id: number, listId: string, over: Partial<RemoteChange> = {}): RemoteChange =>
  log(id, 'GoneItem', 'item', { patch: { title: '条目', listId }, ...over });
const removed = (id: number, listId: string): RemoteChange =>
  log(id, 'GoneList', listId, { type: 'DELETE', patch: null });

const settle = async (
  changes: RemoteChange[],
  { local = [] as string[], remote = [] as Record<string, unknown>[], mine = [] as number[], later = changes } = {}
) => {
  const remoteRows = vi.fn(async () => remote);
  /** 一页一条 */
  const logAfter = vi.fn(async ({ entity }: { entity: string }, sinceId: number) =>
    later.filter(change => change.entity === entity && change.id > sinceId).slice(0, 1)
  );
  const read = () => ({
    find: async ({ where }: { where: { rules: { value: unknown[] }[] } }) =>
      local.filter(id => where.rules[0].value.includes(id)).map(id => ({ id }))
  });
  const settled = await settleDeletedParents(
    {
      entities: [GoneList, GoneItem, GoneTenantList, GoneTenantItem],
      read: read as unknown as DeletedParentSource['read'],
      selectForeign: async all => all.filter(({ id }) => !mine.includes(id)),
      remoteRows,
      logAfter
    },
    changes
  );
  return { patches: changes.map(change => settled(change).patch), remoteRows, logAfter };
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

  it('同一批里先删了父行、子行才指过去：父行还在本地也当作不在', async () => {
    const remote = [{ id: 'item', listId: null }];
    const removedFirst = await settle([removed(1, 'p2'), moved(2, 'p2')], { local: ['p2'], remote });
    expect(removedFirst.patches[1]).toMatchObject({ listId: null });

    const added = log(1, 'GoneList', 'p2', { type: 'INSERT' });
    const comeAndGone = await settle([added, removed(2, 'p2'), moved(3, 'p2')], { remote });
    expect(comeAndGone.patches[2]).toMatchObject({ listId: null });
  });

  it('父行不在本地：远端的子行已经不指着它，才置空', async () => {
    const changes = [moved(1, 'p2')];
    expect((await settle(changes, { remote: [{ id: 'item', listId: null }] })).patches[0]).toMatchObject({
      listId: null
    });
    expect((await settle(changes, { remote: [{ id: 'item', listId: 'p3' }] })).patches[0]).toMatchObject({
      listId: null
    });
    expect((await settle(changes, { remote: [{ id: 'item', listId: 'p2' }] })).patches[0]).toMatchObject({
      listId: 'p2'
    });
    // 没有读这一列的权限：判不了
    expect((await settle(changes, { remote: [{ id: 'item' }] })).patches[0]).toMatchObject({ listId: 'p2' });
  });

  it('远端读不到子行：日志后面看得到它自己的删除才置空；看不到可能是没有读权限，照旧交回', async () => {
    const changes = [moved(1, 'p2'), log(2, 'GoneItem', 'other', { patch: { listId: 'p3' } })];
    const gone = log(9, 'GoneItem', 'item', { type: 'DELETE', patch: null });
    const elsewhere = [log(5, 'GoneItem', 'item'), log(6, 'GoneItem', 'third', { type: 'DELETE', patch: null })];

    const seen = await settle(changes, { later: [...changes, ...elsewhere, gone] });
    expect(seen.patches).toMatchObject([{ listId: null }, { listId: 'p3' }]);
    // 两行一起找，日志只读一遍
    expect(seen.logAfter.mock.calls.map(([, sinceId]) => sinceId)).toEqual([1, 2, 5, 6, 9]);

    const unseen = await settle(changes, { later: [...changes, ...elsewhere] });
    expect(unseen.patches).toMatchObject([{ listId: 'p2' }, { listId: 'p3' }]);
  });

  it('子行之前被删过、后来又有了：之前的删除不算', async () => {
    const changes = [moved(5, 'p2')];
    const before = log(3, 'GoneItem', 'item', { type: 'DELETE', patch: null });
    expect((await settle(changes, { later: [before, ...changes] })).patches[0]).toMatchObject({ listId: 'p2' });
  });

  it('子行读不到、也看不到它的删除：父行后来删过也不置空，可能只是没有读权限', async () => {
    const change = moved(1, 'p2');
    const { patches, logAfter } = await settle([change], { later: [change, removed(2, 'p2')] });
    expect(patches[0]).toMatchObject({ listId: 'p2' });
    expect(new Set(logAfter.mock.calls.map(([{ entity }]) => entity))).toEqual(new Set(['GoneItem']));
    // 没有读这一列的权限，一样判不了
    const hidden = await settle([change], { remote: [{ id: 'item' }], later: [change, removed(2, 'p2')] });
    expect(hidden.patches[0]).toMatchObject({ listId: 'p2' });
  });

  it('远端读得到子行，就不翻子行的日志', async () => {
    const elsewhere = await settle([moved(1, 'p2')], { remote: [{ id: 'item', listId: 'p3' }] });
    expect(elsewhere.logAfter).not.toHaveBeenCalled();
    // 还指着缺失的父行：只看父行后来删没删过
    const pointing = await settle([moved(1, 'p2')], { remote: [{ id: 'item', listId: 'p2' }] });
    expect(pointing.logAfter.mock.calls.map(([{ entity }]) => entity)).toEqual(['GoneList']);
  });

  it('父行删掉之后别人重建、又指回去，重建还没拉到：删除之前挂的那次置空，不卡住', async () => {
    const remote = [{ id: 'item', listId: 'p2' }];
    const rebuilt = [log(8, 'GoneList', 'p2', { type: 'INSERT' }), moved(9, 'p2')];
    const [change, mine] = [moved(1, 'p2'), removed(2, 'p2')];

    // 本机推的删除，与它在同一页
    const together = await settle([change, mine], { remote, mine: [2], later: [change, mine, ...rebuilt] });
    expect(together.patches[0]).toEqual({ title: '条目', listId: null });
    // 删除也在后面几页
    const apart = await settle([change], { remote, later: [change, mine, ...rebuilt] });
    expect(apart.patches[0]).toMatchObject({ listId: null });
    // 重建之后才挂上去的：父行还在，只是本地没有
    const after = await settle([rebuilt[1]], { remote, later: [change, mine, ...rebuilt] });
    expect(after.patches[0]).toMatchObject({ listId: 'p2' });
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

  it('本机建、本机又删的父行都在这一批里：它不会到，挂上去的那次置空', async () => {
    const changes = [log(1, 'GoneList', 'p2', { type: 'INSERT' }), moved(2, 'p2'), removed(3, 'p2')];
    const settledTo = async (listId: string | null, local: string[] = []) =>
      (await settle(changes, { local, remote: [{ id: 'item', listId }], mine: [1, 3] })).patches[1];
    expect(await settledTo(null)).toMatchObject({ listId: null });
    // 远端又指着它：父行后来由别人重建过，再指回去另有一条变更
    expect(await settledTo('p2')).toMatchObject({ listId: null });
    // 在祖先分支上删的，当前分支里还在
    expect(await settledTo(null, ['p2'])).toMatchObject({ listId: 'p2' });
  });

  it('复合外键：不动，不把租户那一列也带空', async () => {
    const change = log(1, 'GoneTenantItem', 'item', { patch: { tenantId: 't', listId: 'p2' } });
    const { patches, remoteRows } = await settle([
      change,
      log(2, 'GoneTenantList', 'p2', { type: 'DELETE', patch: null })
    ]);
    expect(patches[0]).toEqual({ tenantId: 't', listId: 'p2' });
    expect(remoteRows).not.toHaveBeenCalled();
  });

  it('外键不是 SET NULL：不动', async () => {
    const change = log(1, 'GoneItem', 'item', { patch: { ownerId: 'p2' } });
    const { patches, remoteRows } = await settle([change, removed(2, 'p2')]);
    expect(patches[0]).toEqual({ ownerId: 'p2' });
    expect(remoteRows).not.toHaveBeenCalled();
  });
});
