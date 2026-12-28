/**
 * @fileoverview 退不回去的行，哪些要等到下一次推送：挡路的那一行自己也要等的，跟着一起等，一次就认完
 */
import {
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  repositoryKey,
  type SwitchVersionActions
} from '@aiao/rx';
import type { BranchReach } from '@aiao/rx-plugin-history';
import { describe, expect, it } from 'vitest';
import { dropBlocked } from '../rejected-alignment-blocked.js';
import { type LocalRow, type RejectedLocalRows, rowKeyOf, type RowRef } from '../rejected-local-rows.js';

@Entity({
  name: 'BlockedSlot',
  namespace: 'blocked',
  properties: [{ name: 'title', type: PropertyType.string, unique: true }]
})
class BlockedSlot extends EntityBase {}

const metadata = getEntityMetadata(BlockedSlot);
const repository = repositoryKey({ namespace: metadata.namespace, entity: metadata.name });
const keyOf = (id: string): string => `${metadata.namespace}:${metadata.name}:${id}`;

/** 本机现在的行：行 id → 名字 */
const localRowsOf = (titles: Readonly<Record<string, string>>, unpushed: readonly string[]): RejectedLocalRows => {
  const rows: LocalRow[] = Object.entries(titles).map(([id, title]) => ({ repository, id, row: { id, title } }));
  const pending = new Set(unpushed.map(id => rowKeyOf({ repository, id })));
  return {
    metadataOf: () => metadata,
    parentsOf: () => [],
    referencesTo: () => [],
    childrenOf: async () => new Map(),
    find: async (_: string, wanted: Readonly<Record<string, readonly unknown[]>>) =>
      rows.filter(({ row }) => Object.entries(wanted).every(([field, values]) => values.includes(row[field]))),
    unpushedAmong: async (asked: readonly RowRef[]) => new Set(asked.map(rowKeyOf).filter(row => pending.has(row)))
  } as unknown as RejectedLocalRows;
};

/** 每行改回这个名字 */
const renames = (titles: Readonly<Record<string, string>>): SwitchVersionActions => ({
  deletes: new Map(),
  updates: new Map(
    Object.entries(titles).map(([id, title]) => [keyOf(id), { patch: { title }, inversePatch: null } as never])
  ),
  inserts: new Map()
});

const NOTHING: ReadonlySet<number> = new Set();
/** 没有外键，用不到分支 */
const REACH = {} as BranchReach;

// 甲乙丙丁依次往后挪了一个名字，全部被拒；新来的占了甲原来的
const SHIFTED = { 甲: 'p1', 乙: 'p2', 丙: 'p3', 丁: 'p4', 新: 'p0' };
const BEFORE = { 丁: 'p3', 丙: 'p2', 乙: 'p1', 甲: 'p0' };

describe('dropBlocked', () => {
  it('挡路的行自己也要等：一整串一次就认完', async () => {
    const actions = renames(BEFORE);
    const { waiting } = await dropBlocked(
      localRowsOf(SHIFTED, ['新']),
      REACH,
      actions,
      NOTHING,
      new Set(Object.keys(BEFORE).map(keyOf))
    );
    expect([...waiting].sort()).toEqual(['甲', '乙', '丙', '丁'].map(keyOf).sort());
    expect(actions.updates.size).toBe(0);
  });

  it('挡路的行没有改动要推：一整串都不退，也不等', async () => {
    const actions = renames(BEFORE);
    const { waiting } = await dropBlocked(
      localRowsOf(SHIFTED, []),
      REACH,
      actions,
      NOTHING,
      new Set(Object.keys(BEFORE).map(keyOf))
    );
    expect([...waiting]).toEqual([]);
    expect(actions.updates.size).toBe(0);
  });

  it('当中有一行留不到下一次：等到它为止，它后面的等不来', async () => {
    const actions = renames(BEFORE);
    const { waiting } = await dropBlocked(
      localRowsOf(SHIFTED, ['新']),
      REACH,
      actions,
      NOTHING,
      new Set(['甲', '丙', '丁'].map(keyOf))
    );
    expect([...waiting].sort()).toEqual(['甲', '乙'].map(keyOf).sort());
  });

  it('没有谁挡着的照样退', async () => {
    const actions = renames({ ...BEFORE, 戊: 'p9' });
    const rows = localRowsOf({ ...SHIFTED, 戊: 'p8' }, ['新']);
    const { waiting } = await dropBlocked(rows, REACH, actions, NOTHING, new Set(Object.keys(BEFORE).map(keyOf)));
    expect(waiting.has(keyOf('戊'))).toBe(false);
    expect([...actions.updates.keys()]).toEqual([keyOf('戊')]);
  });
});
