/**
 * @fileoverview 被拒的行要退回远端的样子，本机却有别的行挡着：这样的行不退，免得写回执的事务每次都失败。
 *
 * @remarks
 * 三种挡法：
 *
 * - 它在远端的上级，本机已经没有了，退回去外键不成立；
 * - 它在远端的唯一值，本机正被另一行占着；
 * - 要从本机删掉它，下面却还挂着别的行：不许删上级的会报错，会一起带走的则丢掉那几行。
 *
 * 挡路的那一行多半是途中才改出来的：它还有没推的改动时先不结清，下一轮连它一起推、一起结清；只标记不退的话，
 * 本机就一直停在远端没有收下的样子上。挡路的那一行自己也留到下一轮的，跟着留。
 *
 * 看不出来的：算不出占着什么值的唯一约束（表达式索引、区间排他），与引用上级的多列外键。
 */
import type { SwitchVersionActions } from '@aiao/rx';
import { type UniqueClaim, uniqueClaimsOf } from './push-unique-values.js';
import { type RejectedLocalRows, rowKeyOf, type RowRef, rowRefOf, toLocalValue } from './rejected-local-rows.js';

/** 一行要怎么动，动完之后引用谁、占着哪些唯一值 */
interface Move extends RowRef {
  /** 见 `getAiaoRxChangeKey` */
  readonly key: string;
  readonly parents: readonly RowRef[];
  readonly claims: readonly UniqueClaim[];
}

/** 一条唯一约束里的一个值 */
const slotOf = (repository: string, { name, value }: UniqueClaim): string => `${repository}|${name}|${value}`;

/** 退回之后还挡着的行 */
class Blockers {
  readonly #actions: SwitchVersionActions;
  readonly #moves: ReadonlyMap<string, Move>;
  /** 要引用的上级里本机有的 */
  readonly #present = new Set<string>();
  /** 唯一值 → 占着它的行 */
  readonly #holders = new Map<string, RowRef>();
  /** 要删的行 → 引用它的行 */
  #children: ReadonlyMap<string, readonly RowRef[]> = new Map();

  private constructor(actions: SwitchVersionActions, moves: readonly Move[]) {
    this.#actions = actions;
    this.#moves = new Map(moves.map(move => [rowKeyOf(move), move]));
  }

  static async read(rows: RejectedLocalRows, actions: SwitchVersionActions, moves: readonly Move[]): Promise<Blockers> {
    const blockers = new Blockers(actions, moves);
    await blockers.#readParents(rows);
    await blockers.#readHolders(rows);
    blockers.#children = await rows.childrenOf(moves.filter(({ key }) => actions.deletes.has(key)));
    return blockers;
  }

  /** 挡着这一行的；不动这一行时为空 */
  of(move: Move): RowRef[] {
    if (this.#actions.deletes.has(move.key)) {
      return (this.#children.get(rowKeyOf(move)) ?? []).filter(child => !this.#leaves(child, move));
    }
    if (!this.#isWritten(move)) return [];
    const missing = move.parents.filter(parent => !this.#exists(parent));
    const holders = move.claims.flatMap(claim => {
      const slot = slotOf(move.repository, claim);
      const holder = this.#holders.get(slot);
      return holder && rowKeyOf(holder) !== rowKeyOf(move) && !this.#releases(holder, slot) ? [holder] : [];
    });
    return [...missing, ...holders];
  }

  #isWritten({ key }: Move): boolean {
    return this.#actions.updates.has(key) || this.#actions.inserts.has(key);
  }

  /** 写完之后上级还在：这一次就要删掉它的不算 */
  #exists(parent: RowRef): boolean {
    const move = this.#moves.get(rowKeyOf(parent));
    if (!move) return this.#present.has(rowKeyOf(parent));
    if (this.#actions.deletes.has(move.key)) return false;
    return this.#present.has(rowKeyOf(parent)) || this.#actions.inserts.has(move.key);
  }

  /** 占着唯一值的那一行，这一次也要退、退完就让出来了 */
  #releases(holder: RowRef, slot: string): boolean {
    const move = this.#moves.get(rowKeyOf(holder));
    if (!move) return false;
    if (this.#actions.deletes.has(move.key)) return true;
    return this.#isWritten(move) && !move.claims.some(claim => slotOf(move.repository, claim) === slot);
  }

  /** 下面挂着的那一行，这一次也要删、或者挪走了 */
  #leaves(child: RowRef, parent: Move): boolean {
    const move = this.#moves.get(rowKeyOf(child));
    if (!move) return false;
    if (this.#actions.deletes.has(move.key)) return true;
    return this.#isWritten(move) && !move.parents.some(ref => rowKeyOf(ref) === rowKeyOf(parent));
  }

  async #readParents(rows: RejectedLocalRows): Promise<void> {
    const wanted = Map.groupBy(
      [...this.#moves.values()].flatMap(({ parents }) => parents),
      ({ repository }) => repository
    );
    for (const [repository, parents] of wanted) {
      const found = await rows.find(repository, { id: parents.map(({ id }) => id) });
      for (const parent of found) this.#present.add(rowKeyOf(parent));
    }
  }

  async #readHolders(rows: RejectedLocalRows): Promise<void> {
    for (const [repository, moves] of Map.groupBy(this.#moves.values(), move => move.repository)) {
      const metadata = rows.metadataOf(repository);
      const claims = Map.groupBy(
        moves.flatMap(move => move.claims),
        ({ name }) => name
      );
      for (const sameKey of claims.values()) {
        const wanted = Object.fromEntries(
          sameKey[0].columns.map(field => [field, sameKey.map(({ row }) => toLocalValue(metadata, field, row[field]))])
        );
        for (const holder of await rows.find(repository, wanted)) {
          for (const claim of uniqueClaimsOf(metadata, holder.row)) {
            this.#holders.set(slotOf(repository, claim), holder);
          }
        }
      }
    }
  }
}

/** 退回之后的那一行引用谁、占着哪些唯一值；远端没交回来的字段从本机现在的行补 */
const readMoves = async (
  rows: RejectedLocalRows,
  { updates, inserts, deletes }: SwitchVersionActions
): Promise<Move[]> => {
  const touched = [...deletes.keys(), ...updates.keys(), ...inserts.keys()].map(key => ({ key, ...rowRefOf(key) }));
  const moves: Move[] = [];
  for (const [repository, items] of Map.groupBy(touched, item => item.repository)) {
    const metadata = rows.metadataOf(repository);
    const updated = items.filter(({ key }) => updates.has(key)).map(({ id }) => id);
    const found = updated.length === 0 ? [] : await rows.find(repository, { id: updated });
    const current = new Map(found.map(local => [rowKeyOf(local), local.row]));
    for (const item of items) {
      const patch = (updates.get(item.key) ?? inserts.get(item.key))?.patch;
      const after = patch ? { ...current.get(rowKeyOf(item)), ...patch } : {};
      moves.push({ ...item, parents: rows.parentsOf(repository, after), claims: uniqueClaimsOf(metadata, after) });
    }
  }
  return moves;
};

/** 退不回去的一行，和挡着它的 */
interface Blocked {
  readonly move: Move;
  readonly blocking: readonly RowRef[];
}

/**
 * 退不回去的行里要等的：挡路的有改动要推，或者自己也留到下一次，一行接一行往后传
 *
 * @param blocked - 退不回去的行
 * @param unpushed - 有改动要推的行，见 `rowKeyOf`
 * @param keepable - 能留到下一次的行，见 `getAiaoRxChangeKey`
 */
const waitingAmong = (
  blocked: readonly Blocked[],
  unpushed: ReadonlySet<string>,
  keepable: ReadonlySet<string>
): ReadonlySet<string> => {
  const heldBy = new Map<string, Move[]>();
  for (const { move, blocking } of blocked) {
    for (const row of new Set(blocking.map(rowKeyOf))) {
      const held = heldBy.get(row);
      if (held) held.push(move);
      else heldBy.set(row, [move]);
    }
  }
  const staying = new Set(unpushed);
  const waiting = new Set<string>();
  // Set 一边遍历一边追加，走到没有新的为止
  for (const row of staying) {
    for (const move of heldBy.get(row) ?? []) {
      waiting.add(move.key);
      if (keepable.has(move.key)) staying.add(rowKeyOf(move));
    }
  }
  return waiting;
};

const leaveAlone = ({ updates, inserts, deletes }: SwitchVersionActions, { key }: Move): void => {
  for (const kind of [updates, inserts, deletes]) kind.delete(key);
};

/**
 * 从对齐动作里去掉退不回去的行
 *
 * @param rows - 写回执的事务里看到的本机的行
 * @param actions - 要写的对齐动作，就地改
 * @param settling - 这一次要结清的变更，不算没推的改动
 * @param keepable - 能留到下一次的行，见 `getAiaoRxChangeKey`；别的这一次就结清，等不到它们让开
 * @returns 要等挡路的那一行推完才退得回去的，见 `getAiaoRxChangeKey`；要留到下一次，动作里也已经去掉
 */
export async function dropBlocked(
  rows: RejectedLocalRows,
  actions: SwitchVersionActions,
  settling: ReadonlySet<number>,
  keepable: ReadonlySet<string>
): Promise<ReadonlySet<string>> {
  if (actions.updates.size + actions.inserts.size + actions.deletes.size === 0) return new Set();
  let moves = await readMoves(rows, actions);
  const blockers = await Blockers.read(rows, actions, moves);
  const blocked: Blocked[] = [];

  // 一行不退，挂在它下面的、等它让出唯一值的也就退不了，再看一遍
  for (let count = -1; count !== blocked.length;) {
    count = blocked.length;
    const left: Move[] = [];
    for (const move of moves) {
      const blocking = blockers.of(move);
      if (blocking.length === 0) {
        left.push(move);
        continue;
      }
      leaveAlone(actions, move);
      blocked.push({ move, blocking });
    }
    // 一行挡一行的，倒着走一遍就认完，不用每遍只认出一行
    moves = left.toReversed();
  }
  const unpushed = await rows.unpushedAmong(
    blocked.flatMap(({ blocking }) => blocking),
    settling
  );
  return waitingAmong(blocked, unpushed, keepable);
}
