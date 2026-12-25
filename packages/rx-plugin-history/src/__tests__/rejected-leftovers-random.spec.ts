/**
 * @fileoverview 固定种子的随机序列：在几条分支上改、推、切换，被拒的值不跟着切走，对齐得来的值不被盖掉。
 *
 * @remarks
 * 每次写下的值都不重复，看值就知道是谁写的：`v` 开头的是本机写的，`r` 开头的是远端别人改的、只会经对齐进到本机。
 * 分支都从 `main` 分出。推送时停在下级的下级上，有一种情形日志里推不回来，见 `rejected-leftovers.ts`。
 */
import { expect, it } from 'vitest';
import type { MemoryRow } from './fixtures/memory-branch-history.js';
import { MemoryDevice } from './fixtures/memory-device.js';

const SEEDS = 1000;
const STEPS = 40;
const ROWS = ['a', 'b', 'c'];
const FIELDS = ['title', 'note'];
const CHILDREN = ['f1', 'f2', 'f3'];

type Chooser = <T>(items: readonly T[]) => T;

/** mulberry32：同一个种子选出同一串 */
const chooserOf = (seed: number): Chooser => {
  let state = seed;
  return items => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return items[((mixed ^ (mixed >>> 14)) >>> 0) % items.length];
  };
};

const cellsOf = (rows: ReadonlyMap<string, MemoryRow>) =>
  [...rows].flatMap(([entityId, row]) => Object.entries(row).map(([field, value]) => ({ entityId, field, value })));

const runScenario = async (seed: number): Promise<void> => {
  const pick = chooserOf(seed);
  const device = new MemoryDevice();
  const remote = new Map<string, MemoryRow>();
  const branches = ['main'];
  const log = [`种子 ${seed}`];
  let written = 0;

  const edit = (): void => {
    const entityId = pick(ROWS);
    const patch = Object.fromEntries(FIELDS.map(field => [field, `v${++written}`]));
    const field = pick(FIELDS);
    if (!device.rows.has(entityId)) device.insert(entityId, patch);
    else if (pick([0, 1, 2, 3, 4, 5]) === 0) device.delete(entityId);
    else device.update(entityId, { [field]: patch[field] });
    log.push(`${device.branchId} 改 ${entityId}：${JSON.stringify(device.rows.get(entityId) ?? '删掉')}`);
  };

  const editRemote = (): void => {
    const row = remote.get(pick(ROWS));
    if (row) row[pick(FIELDS)] = `r${++written}`;
  };

  const fork = (): void => {
    if (device.branchId !== 'main' || branches.length > CHILDREN.length) return;
    const id = CHILDREN[branches.length - 1];
    device.branch(id);
    branches.push(id);
    log.push(`分出 ${id}`);
  };

  const push = (): void =>
    device.push(remote, ({ branchId, entityId, changes }) => {
      // 远端没有的行改不了
      const isGone = branchId === 'main' && changes[0].type !== 'INSERT' && !remote.has(entityId);
      const isRefused = isGone || pick([true, false]);
      log.push(`推 ${branchId} ${entityId} ${changes.map(({ id }) => id)}：${isRefused ? '被拒' : '接受'}`);
      if (isRefused || branchId !== 'main') return isRefused;
      for (const { type, patch } of changes) {
        if (type === 'DELETE') remote.delete(entityId);
        else remote.set(entityId, { ...remote.get(entityId), ...patch });
      }
      return false;
    });

  const switchBranch = async (): Promise<void> => {
    const [from, to] = [device.branchId, pick(branches)];
    if (from === to) return;
    const aligned = cellsOf(device.rows).filter(({ value }) => String(value).startsWith('r'));
    const [left, entered] = [new Set(device.history.seenBy(from)), new Set(device.history.seenBy(to))];
    const moved = [...left.symmetricDifference(entered)];
    await device.switchTo(to);
    log.push(`切 ${from} → ${to}：${JSON.stringify([...device.rows])}`);
    const isRewritten = ({ entityId, field }: { entityId: string; field: string }): boolean =>
      moved.some(
        change =>
          change.rejectedAt === null &&
          change.entityId === entityId &&
          (change.type !== 'UPDATE' || field in change.patch!)
      );
    const cells = cellsOf(device.rows);
    expect(cells, log.join('\n')).toEqual(expect.arrayContaining(aligned.filter(cell => !isRewritten(cell))));
    const refused = new Set(
      moved.filter(({ rejectedAt }) => rejectedAt).flatMap(({ patch }) => Object.values(patch ?? {}))
    );
    expect(
      cells.filter(({ value }) => refused.has(value)),
      log.join('\n')
    ).toEqual([]);
  };

  for (let step = 0; step < STEPS; step++) {
    await pick([edit, edit, edit, editRemote, fork, push, switchBranch, switchBranch])();
  }
};

it('来回切换之后，业务表里没有被拒的值，对齐得来的值都还在', async () => {
  for (let seed = 1; seed <= SEEDS; seed++) await runScenario(seed);
});
