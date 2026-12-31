/**
 * @fileoverview 被拒的行要用的唯一值，本机哪几行占着、又该跟着照远端写一遍；用户自己写过的不动
 */
import {
  type AiaoRxChange,
  Entity,
  EntityBase,
  getAiaoRxChangeKey,
  getEntityMetadata,
  MAIN_BRANCH_ID,
  PropertyType,
  repositoryKey,
  type SwitchVersionActions
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { type LocalRow, type RejectedLocalRows, rowKeyOf, type RowRef } from '../rejected-local-rows.js';
import { addStaleRows, staleHoldersOf, stillStale } from '../rejected-stale-holders.js';

@Entity({
  name: 'StaleSlot',
  namespace: 'stale',
  properties: [{ name: 'title', type: PropertyType.string, unique: true }]
})
class StaleSlot extends EntityBase {}

@Entity({ name: 'StaleNote', namespace: 'stale', properties: [{ name: 'title', type: PropertyType.string }] })
class StaleNote extends EntityBase {}

const { namespace, name: entity } = getEntityMetadata(StaleSlot);
const repository = repositoryKey({ namespace, entity });
const keyOf = (id: string): string => getAiaoRxChangeKey({ namespace, entity, entityId: id } as AiaoRxChange);

type Logged = Pick<AiaoRxChange, 'id' | 'branchId' | 'remoteId'>;

/** 远端收下了的一条 */
const accepted: Logged = { id: 1, branchId: MAIN_BRANCH_ID, remoteId: 9 };
/** 还没有回执的一条 */
const unanswered: Logged = { id: 2, branchId: MAIN_BRANCH_ID, remoteId: null };

/** 本机现在的行：行 id → 名字；`logs` 是它们的变更 */
const localRowsOf = (
  titles: Readonly<Record<string, string>>,
  logs: Readonly<Record<string, readonly Logged[]>> = {}
): RejectedLocalRows => {
  const rows: LocalRow[] = Object.entries(titles).map(([id, title]) => ({ repository, id, row: { id, title } }));
  const logged = new Map(Object.entries(logs).map(([id, changes]) => [rowKeyOf({ repository, id }), changes]));
  return {
    metadataOf: (name: string) => getEntityMetadata(name === repository ? StaleSlot : StaleNote),
    find: async (_: string, wanted: Readonly<Record<string, readonly unknown[]>>) =>
      rows.filter(({ row }) => Object.entries(wanted).every(([field, values]) => values.includes(row[field]))),
    logOf: async (asked: readonly RowRef[]) =>
      new Map(asked.map(rowKeyOf).flatMap(key => (logged.has(key) ? [[key, logged.get(key)]] : []))),
    presentAmong: async (asked: readonly RowRef[]) =>
      new Set(asked.map(rowKeyOf).filter(key => rows.some(row => rowKeyOf(row) === key)))
  } as unknown as RejectedLocalRows;
};

const idsOf = (refs: readonly RowRef[]): unknown[] => refs.map(({ id }) => id);

describe('staleHoldersOf', () => {
  const remote = [{ id: '甲', title: 'b' }];

  it('占着的那一行没有自己的改动，或者远端都收下了：算', async () => {
    const titles = { 甲: 'a', 乙: 'b', 丙: 'c' };
    expect(idsOf(await staleHoldersOf(localRowsOf(titles), repository, remote, new Set()))).toEqual(['乙']);
    const rows = localRowsOf(titles, { 乙: [accepted, unanswered] });
    expect(idsOf(await staleHoldersOf(rows, repository, remote, new Set([unanswered.id])))).toEqual(['乙']);
  });

  it.each([
    ['还有没回执的', unanswered],
    ['在别的分支上写过', { ...accepted, branchId: 'work' }]
  ])('占着的那一行%s：不算', async (_why, change) => {
    const rows = localRowsOf({ 甲: 'a', 乙: 'b' }, { 乙: [accepted, change] });
    expect(await staleHoldersOf(rows, repository, remote, new Set())).toEqual([]);
  });

  it('占着它的就是这一行自己，或者这张表没有唯一约束：没有谁', async () => {
    expect(await staleHoldersOf(localRowsOf({ 甲: 'b' }), repository, remote, new Set())).toEqual([]);
    expect(await staleHoldersOf(localRowsOf({ 乙: 'b' }), 'stale:StaleNote', remote, new Set())).toEqual([]);
  });
});

it('远端往返期间用户又改过的那一行：不照远端写', async () => {
  const stale = new Map([
    [keyOf('乙'), { id: '乙', title: 'c' }],
    [keyOf('丙'), undefined]
  ]);
  const rows = localRowsOf({ 乙: 'b', 丙: 'c' }, { 乙: [accepted, unanswered], 丙: [accepted] });
  expect([...(await stillStale(rows, stale)).keys()]).toEqual([keyOf('丙')]);
});

it('照远端的来，远端没有的删掉；这条分支上没有的行不动', async () => {
  const actions: SwitchVersionActions = { deletes: new Map(), updates: new Map(), inserts: new Map() };
  const stale = new Map([
    [keyOf('乙'), { id: '乙', title: 'c' }],
    [keyOf('丙'), undefined],
    [keyOf('丁'), { id: '丁', title: 'd' }]
  ]);
  await addStaleRows(actions, localRowsOf({ 乙: 'b', 丙: 'c' }), stale);
  expect([...actions.updates]).toEqual([[keyOf('乙'), { patch: { id: '乙', title: 'c' }, inversePatch: null }]]);
  expect([...actions.deletes.keys()]).toEqual([keyOf('丙')]);
  expect(actions.inserts.size).toBe(0);
});
