/**
 * @fileoverview 固定种子的随机序列：在几条分支上改、推、切换，推完之后切到哪条分支再切回来，业务表都不变。
 *
 * @remarks
 * 每次写下的值都不重复，看值就知道是谁写的：`v` 开头的是本机写的，`r` 开头的是别人写的。
 * 别人只改本机没有留下算数改动的行：拉到的值不进变更日志，本机也改过同一行时，切走再切回会变回日志里的旧值，与被拒无关。
 * 这里跑得快、种子多，只看重放；真库上连推送一起跑的在 `rx-adapter-electron` 的 `rejected-alignment-random.spec.ts`。
 */
import { expect, it } from 'vitest';
import type { MemoryRow } from './fixtures/memory-branch-history.js';
import { MemoryDevice } from './fixtures/memory-device.js';

const SEEDS = 1000;
const STEPS = 40;
const ROWS = ['a', 'b', 'c'];
const FIELDS = ['title', 'note'];
const BRANCHES = 4;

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

const outline = (rows: ReadonlyMap<string, MemoryRow>): string[] =>
  [...rows].map(([id, { title, note }]) => `${id} ${String(title)} ${String(note)}`).sort();

const runScenario = async (seed: number): Promise<void> => {
  const pick = chooserOf(seed);
  const device = new MemoryDevice();
  const remote = new Map(ROWS.slice(1).map((id): [string, MemoryRow] => [id, { title: 'r', note: 'r' }]));
  for (const [id, row] of remote) device.rows.set(id, { ...row });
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

  /** 别人改一处，本机当场拉到 */
  const editRemote = (): void => {
    const entityId = pick(ROWS);
    const row = remote.get(entityId);
    if (!row || device.history.isTouched(entityId)) return;
    const patch = { [pick(FIELDS)]: `r${++written}` };
    Object.assign(row, patch);
    if (device.rows.has(entityId)) device.pull(entityId, patch);
    log.push(`别人改 ${entityId}：${JSON.stringify(row)}`);
  };

  const fork = (): void => {
    if (branches.length === BRANCHES) return;
    const id = `f${branches.length}`;
    log.push(`从 ${device.branchId} 分出 ${id}`);
    device.branch(id);
    branches.push(id);
  };

  const switchBranch = async (): Promise<void> => {
    const to = pick(branches);
    if (to !== device.branchId) await device.switchTo(to);
    log.push(`切到 ${to}：${JSON.stringify([...device.rows])}`);
  };

  const push = async (): Promise<void> => {
    device.push(remote, ({ branchId, entityId, changes }) => {
      if (branchId !== 'main') return false;
      // 远端没有的行改不了
      const isRefused = (changes[0].type !== 'INSERT' && !remote.has(entityId)) || pick([true, false]);
      log.push(`推 ${entityId} ${changes.map(({ id }) => id)}：${isRefused ? '被拒' : '接受'}`);
      for (const { type, patch } of isRefused ? [] : changes) {
        if (type === 'DELETE') remote.delete(entityId);
        else remote.set(entityId, { ...remote.get(entityId), ...patch });
      }
      return isRefused;
    });
    const [home, rows] = [device.branchId, outline(device.rows)];
    log.push(`本机 ${rows}；远端 ${outline(remote)}`);
    for (const branchId of branches.filter(id => id !== home)) {
      await device.switchTo(branchId);
      await device.switchTo(home);
      expect(outline(device.rows), [...log, `${home} → ${branchId} → ${home}`].join('\n')).toEqual(rows);
    }
    if (home === 'main') expect(rows, log.join('\n')).toEqual(outline(remote));
  };

  for (let step = 0; step < STEPS; step++) {
    await pick([edit, edit, edit, editRemote, fork, push, switchBranch, switchBranch])();
  }
};

it('推送之后来回切换，业务表都不变；停在 main 上与远端一致', async () => {
  for (let seed = 1; seed <= SEEDS; seed++) await runScenario(seed);
});
