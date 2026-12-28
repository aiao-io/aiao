/**
 * @fileoverview 被拒的行要退回远端的样子，本机却有别的行挡着：这样的行不退，免得写回执的事务每次都失败。
 *
 * @remarks
 * 四种挡法：
 *
 * - 它在远端的上级，本机已经没有了，或者这一次也退不回去、让不回原来的编号，退回去外键不成立；
 * - 它在远端的唯一值，本机正被另一行占着；
 * - 要从本机删掉它，下面却还挂着别的行：不许删上级的会报错，会一起带走的则丢掉那几行；
 * - 要改回它的编号，下面却还有按编号引用着它的行，外键又不让数据库跟着改，见 {@link Cascades.stranded}。
 *
 * 挡路的那一行多半是途中才改出来的：它还有没推的改动时先不结清，下一轮连它一起推、一起结清；只标记不退的话，
 * 本机就一直停在远端没有收下的样子上。挡路的那一行自己也留到下一轮的，跟着留。
 *
 * 看不出来的：算不出占着什么值的唯一约束（表达式索引、区间排他）；按编号引用的上级，在这一次之前就已经不在本机了。
 */
import { OnDeleteAction, repositoryKey, type SwitchVersionActions } from '@aiao/rx';
import type { BranchReach } from '@aiao/rx-plugin-history';
import type { ReferencingForeignKey } from './bucket-cleanup-references.js';
import { type Row, type UniqueClaim, uniqueClaimsOf } from './push-unique-values.js';
import { Cascades } from './rejected-cascades.js';
import {
  type HangingRow,
  type LocalRow,
  numberOf,
  type RejectedLocalRows,
  rowKeyOf,
  type RowRef,
  rowRefOf,
  toLocalValue
} from './rejected-local-rows.js';

/** 一行要怎么动，动完之后引用谁、占着哪些唯一值 */
interface Move extends RowRef {
  /** 见 `getAiaoRxChangeKey` */
  readonly key: string;
  /** 动之前的样子；新建的与要删的没有 */
  readonly before: Row | undefined;
  /** 动完之后的样子；要删的是空的 */
  readonly after: Row;
  readonly parents: readonly RowRef[];
  readonly claims: readonly UniqueClaim[];
}

/** 一条唯一约束里的一个值 */
const slotOf = (repository: string, { name, value }: UniqueClaim): string => `${repository}|${name}|${value}`;

/** 一张表里、几列合起来的一个编号，见 `numberOf` */
const numberKeyOf = (repository: string, fields: readonly string[], number: string | undefined): string =>
  JSON.stringify([repository, fields, number]);

/** 退回之后还挡着的行 */
class Blockers {
  readonly #rows: RejectedLocalRows;
  readonly #actions: SwitchVersionActions;
  readonly #moves: ReadonlyMap<string, Move>;
  /** 要引用的上级里本机有的 */
  readonly #present = new Set<string>();
  /** 唯一值 → 占着它的行 */
  readonly #holders = new Map<string, RowRef>();
  /** 编号 → 要换到这个编号上来的行，见 {@link numberKeyOf} */
  readonly #arriving = new Map<string, Move>();
  /** 要删的行 → 引用它的行 */
  #children: ReadonlyMap<string, readonly HangingRow[]> = new Map();

  private constructor(rows: RejectedLocalRows, actions: SwitchVersionActions, moves: readonly Move[]) {
    this.#rows = rows;
    this.#actions = actions;
    this.#moves = new Map(moves.map(move => [rowKeyOf(move), move]));
    for (const [repository, sameRepository] of Map.groupBy(moves, move => move.repository)) {
      for (const reference of rows.referencesTo(repository)) this.#addArriving(sameRepository, reference);
    }
  }

  static async read(rows: RejectedLocalRows, actions: SwitchVersionActions, moves: readonly Move[]): Promise<Blockers> {
    const blockers = new Blockers(rows, actions, moves);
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
    return [...missing, ...this.#absentUppersOf(move), ...move.claims.flatMap(claim => this.#holderOf(move, claim))];
  }

  /** 占着这个唯一值、又不让出来的另一行 */
  #holderOf(move: Move, claim: UniqueClaim): RowRef[] {
    const slot = slotOf(move.repository, claim);
    const holder = this.#holders.get(slot);
    return holder && rowKeyOf(holder) !== rowKeyOf(move) && !this.#releases(holder, slot) ? [holder] : [];
  }

  #addArriving(moves: readonly Move[], { mappedProperties: fields }: ReferencingForeignKey): void {
    for (const move of moves) {
      const metadata = this.#rows.metadataOf(move.repository);
      const number = numberOf(metadata, move.after, fields);
      if (number === undefined || (move.before && numberOf(metadata, move.before, fields) === number)) continue;
      this.#arriving.set(numberKeyOf(move.repository, fields, number), move);
    }
  }

  /** 按编号引用的上级，本来要换到这个编号上，却退不回去了；编号上有别的行的不算 */
  #absentUppersOf({ repository, after }: Move): Move[] {
    const metadata = this.#rows.metadataOf(repository);
    return metadata.foreignKeys.flatMap(({ properties, mappedNamespace, mappedEntity, mappedProperties: fields }) => {
      const upperRepository = repositoryKey({ namespace: mappedNamespace, entity: mappedEntity });
      const upper = this.#arriving.get(numberKeyOf(upperRepository, fields, numberOf(metadata, after, properties)));
      if (!upper || this.#isWritten(upper)) return [];
      const isOnNumber = ({ columns }: UniqueClaim): boolean =>
        columns.length === fields.length && fields.every(field => columns.includes(field));
      return upper.claims.some(claim => isOnNumber(claim) && this.#holderOf(upper, claim).length > 0) ? [] : [upper];
    });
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

  /**
   * 下面挂着的那一行，这一次也要删、或者挪走了
   *
   * @remarks
   * 按编号引用的，编号会由别的行接手，它不动也有上级。上级一删、数据库就把它一起删掉的除外：接手的还没到，它已经没了。
   */
  #leaves({ reference, ...child }: HangingRow, parent: Move): boolean {
    const move = this.#moves.get(rowKeyOf(child));
    if (!move) return false;
    if (this.#actions.deletes.has(move.key)) return true;
    if (!this.#isWritten(move)) return false;
    const metadata = this.#rows.metadataOf(child.repository);
    const number = numberOf(metadata, move.after, reference.properties);
    if (number !== numberOf(metadata, child.row, reference.properties)) return true;
    if (reference.onDelete === OnDeleteAction.CASCADE) return false;
    const heir = this.#arriving.get(numberKeyOf(parent.repository, reference.mappedProperties, number));
    return heir !== undefined && this.#isWritten(heir);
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
      const claims = moves.flatMap(move => move.claims);
      for (const holder of await rowsHolding(rows, repository, claims)) {
        for (const claim of uniqueClaimsOf(metadata, holder.row)) this.#holders.set(slotOf(repository, claim), holder);
      }
    }
  }
}

/**
 * 本机现在占着这些唯一值的行
 *
 * @param rows - 照哪条分支的样子看
 * @param repository - 哪张表
 * @param claims - 要找的唯一值
 * @returns 几列的约束按每一列各自的值圈，可能多出几行；占着几个值的会重复
 */
export async function rowsHolding(
  rows: RejectedLocalRows,
  repository: string,
  claims: readonly UniqueClaim[]
): Promise<LocalRow[]> {
  const metadata = rows.metadataOf(repository);
  const found: LocalRow[] = [];
  for (const sameKey of Map.groupBy(claims, ({ name }) => name).values()) {
    const wanted = Object.fromEntries(
      sameKey[0].columns.map(field => [field, sameKey.map(({ row }) => toLocalValue(metadata, field, row[field]))])
    );
    found.push(...(await rows.find(repository, wanted)));
  }
  return found;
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
      const before = current.get(rowKeyOf(item));
      const after = patch ? { ...before, ...patch } : {};
      const [parents, claims] = [rows.parentsOf(repository, after), uniqueClaimsOf(metadata, after)];
      moves.push({ ...item, before, after, parents, claims });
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
 * @param reach - 这是哪条分支
 * @param actions - 要写的对齐动作，就地改
 * @param settling - 这一次要结清的变更，不算没推的改动
 * @param keepable - 能留到下一次的行，见 `getAiaoRxChangeKey`；别的这一次就结清，等不到它们让开
 * @returns `waiting` 是要等挡路的那一行推完才退得回去的，见 `getAiaoRxChangeKey`；要留到下一次，动作里也已经去掉。
 *   `cascades` 是剩下的这些会顺手改到的下级，还没写进动作
 */
export async function dropBlocked(
  rows: RejectedLocalRows,
  reach: BranchReach,
  actions: SwitchVersionActions,
  settling: ReadonlySet<number>,
  keepable: ReadonlySet<string>
): Promise<{ readonly waiting: ReadonlySet<string>; readonly cascades: Cascades }> {
  let moves = await readMoves(rows, actions);
  const blockers = await Blockers.read(rows, actions, moves);
  const blocked: Blocked[] = [];
  const drop = (blockingOf: (move: Move) => readonly RowRef[]): void => {
    const left: Move[] = [];
    for (const move of moves) {
      const blocking = blockingOf(move);
      if (blocking.length === 0) {
        left.push(move);
        continue;
      }
      leaveAlone(actions, move);
      blocked.push({ move, blocking });
    }
    // 一行挡一行的，倒着走一遍就认完，不用每遍只认出一行
    moves = left.toReversed();
  };

  for (;;) {
    // 一行不退，挂在它下面的、等它让出唯一值的也就退不了，再看一遍
    for (let count = -1; count !== blocked.length;) {
      count = blocked.length;
      drop(move => blockers.of(move));
    }
    // 级联能走多远，要等退哪些定下来才算得出；算出来又有退不了的，从头再看
    const cascades = await Cascades.along(rows, reach, actions);
    const stranded = cascades.stranded();
    if (stranded.size > 0) {
      drop(move => stranded.get(rowKeyOf(move)) ?? []);
      continue;
    }
    if (blocked.length === 0) return { waiting: new Set(), cascades };
    const blocking = blocked.flatMap(each => each.blocking);
    return { waiting: waitingAmong(blocked, await rows.unpushedAmong(blocking, settling), keepable), cascades };
  }
}
