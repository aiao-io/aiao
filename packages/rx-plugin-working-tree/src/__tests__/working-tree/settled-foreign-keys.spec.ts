import {
  AiaoRx,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  SyncType,
  type EntityType,
  type TransactionExecutor
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { settleForeignKeys } from '../../working-tree/settled-foreign-keys.js';
import { patchCodecOf } from '../../working-tree/stored-patch.js';
import type { WorkingTreeEntry } from '../../working-tree/working-tree-entry.entity.js';
import { encodeWorkingTreePatch } from '../../working-tree/working-tree-patch-codec.js';
import { createMockAdapter } from '../fixtures/test-db-setup.js';

@Entity({
  name: 'SettledPlace',
  properties: [{ name: 'serial', type: PropertyType.bigint }],
  indexes: [{ name: 'serial', properties: ['serial'], unique: true }]
})
class SettledPlace extends EntityBase {}

@Entity({
  name: 'SettledParcel',
  properties: [
    { name: 'label', type: PropertyType.string },
    { name: 'serial', type: PropertyType.bigint, nullable: true }
  ],
  foreignKeys: [
    { name: 'by_serial', properties: ['serial'], mappedEntity: 'SettledPlace', mappedProperties: ['serial'] }
  ]
})
class SettledParcel extends EntityBase {}

const database = new AiaoRx({
  dbName: 'settled-foreign-keys',
  entities: [SettledPlace, SettledParcel],
  sync: { local: { adapter: 'local' }, type: SyncType.None }
});
database.adapter('local', db => createMockAdapter(db));
database.init();
const codec = patchCodecOf(database.schemaManager);

/** 业务表里包裹的号，按主键；`pulled` 是本库提交里有拉来的单元的实体 */
const executorOver = (serials: Readonly<Record<string, string | null>>, pulled: readonly string[] = []) => {
  const queries: string[] = [];
  const executor = {
    getRepository: () => ({ find: async () => [] }),
    tableRef: (EntityClass: EntityType) => `<${getEntityMetadata(EntityClass).name}>`,
    query: async (sql: string) => {
      queries.push(sql);
      if (!sql.includes('<SettledParcel>')) return { rows: pulled.map(entity => ['public', entity]) };
      return { rows: Object.entries(serials).filter(([id]) => sql.includes(`'${id}'`)) };
    }
  } as unknown as TransactionExecutor;
  return { executor, queries };
};

const entry = (entity: string, entityId: string, values: Partial<WorkingTreeEntry>): WorkingTreeEntry =>
  ({
    namespace: 'public',
    entity,
    entityId,
    patch: null,
    inversePatch: null,
    origin: 'local',
    ...values
  }) as WorkingTreeEntry;

const BIG = '9007199254740993';

/** 大整数在条目里的写法 */
const stored = (value: string) =>
  encodeWorkingTreePatch(codec, { namespace: 'public', entity: 'SettledParcel' }, { serial: BigInt(value) })!['serial'];

describe('settleForeignKeys：照业务表改正条目里写着的外键', () => {
  it('提交：改成此刻的值，别的列与对得上的不动', async () => {
    const stale = { label: '包裹', serial: stored('1') };
    const entries = [
      entry('SettledParcel', 'p1', { patch: stale, inversePatch: { serial: stored('7') } }),
      entry('SettledParcel', 'p2', { patch: { serial: stored('2') } }),
      entry('SettledParcel', 'p3', { patch: { serial: stored('3') } }),
      entry('SettledParcel', 'p4', { patch: { label: '只改了名' } }),
      entry('SettledPlace', 'x', { patch: { serial: stored('9') } })
    ];
    const { executor, queries } = executorOver({ p1: BIG, p2: '2', p3: null, p4: '4' });
    expect(await settleForeignKeys(executor, codec, entries, 'patch')).toBe(true);
    expect(entries.map(({ patch }) => patch)).toEqual([
      { label: '包裹', serial: stored(BIG) },
      { serial: stored('2') },
      { serial: null },
      { label: '只改了名' },
      { serial: stored('9') }
    ]);
    expect(entries[0].inversePatch).toEqual({ serial: stored('7') });
    expect(stale.serial, '不改条目原来的那个对象').toEqual(stored('1'));
    expect(queries.filter(sql => sql.includes('<SettledParcel>'))).toHaveLength(1);
  });

  it('恢复动手之前：改的是旧值；业务表里没有的行不动', async () => {
    const entries = [
      entry('SettledParcel', 'p1', { patch: { serial: stored('5') }, inversePatch: { serial: stored('1') } }),
      entry('SettledParcel', 'gone', { inversePatch: { serial: stored('1') } })
    ];
    const { executor } = executorOver({ p1: '6' });
    expect(await settleForeignKeys(executor, codec, entries, 'inversePatch')).toBe(true);
    expect(entries[0]).toMatchObject({ patch: { serial: stored('5') }, inversePatch: { serial: stored('6') } });
    expect(entries[1].inversePatch).toEqual({ serial: stored('1') });
  });

  it.each<[string, WorkingTreeEntry, readonly string[]]>([
    ['这一条是拉来的', entry('SettledParcel', 'p1', { patch: { serial: stored('1') }, origin: 'remote_sync' }), []],
    ['提交里有拉来的单元', entry('SettledParcel', 'p1', { patch: { serial: stored('1') } }), ['SettledParcel']],
    ['没有谁写外键', entry('SettledParcel', 'p1', { patch: { label: '改名' } }), []]
  ])('%s：不核对，一条也不改', async (_title, parcel, pulled) => {
    const before = { ...parcel.patch };
    const { executor, queries } = executorOver({ p1: '6' }, pulled);
    expect(await settleForeignKeys(executor, codec, [parcel], 'patch')).toBe(false);
    expect(parcel.patch).toEqual(before);
    expect(queries.some(sql => sql.includes('<SettledParcel>'))).toBe(false);
  });
});
