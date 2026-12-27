/**
 * @fileoverview 退回改掉了上级被引用的列，数据库顺手改到的下级：写进退回清单，也补进变更日志；数据库不改、又没了上级的，说出是谁。
 *
 * @remarks
 * 推送途中才挂上来的、只在本机的、别的分支上的下级都不在被拒的行里，外键动作却照样改到它们。写表时关着触发器，
 * 这一笔不记下来的话，照日志重放插回去的还是旧外键，切分支时提交不了。
 *
 * 改到的值也写进清单：退回清单说的就是这几行写完之后的样子，不留给数据库自己算。
 *
 * 一种下级不跟着走：远端手里就是它现在这个号（写这几列的最后一笔有回执），号又由这次退回的另一个上级接手。写回原值。
 *
 * 外键没写 `CASCADE`、`SET_NULL` 的，数据库不改下级，上级一让开就提交不了，切到那条分支也一样每次都失败。
 * 这样的上级不能退，由 `rejected-alignment-blocked.ts` 从清单里拿掉。
 *
 * 删除不用管：下面还挂着不走的行时，上级根本不删，也见那里。同一批里要删的下级也不跟着改：
 * 又删又改，日志里就多出一笔修改，照日志重放会把删掉的行算回来。
 */
import { getAiaoRxChangeKey, OnUpdateAction, type SwitchVersionActions } from '@aiao/rx';
import type { BranchReach } from '@aiao/rx-plugin-history';
import type { ReferencingForeignKey } from './bucket-cleanup-references.js';
import type { Row } from './push-unique-values.js';
import {
  comparableOf,
  type LocalRow,
  numberOf,
  type RejectedLocalRows,
  rowKeyOf,
  rowRefOf
} from './rejected-local-rows.js';
import { type AlignmentRecord, cascadedRecordOf } from './rejected-records.js';

/** 写表时会动到的一行；`row` 是写表之前的样子 */
interface Touched extends LocalRow {
  /** 清单里写给它的 */
  written: Row;
  /** 数据库改到、清单里原来没写的 */
  cascaded: Row;
  /** 清单里哪几行让它变的，见 {@link rowKeyOf} */
  readonly roots: Set<string>;
}

/** 上级让出了编号，下级却不会跟着改 */
interface Detached {
  readonly child: Touched;
  readonly parent: Touched;
  readonly reference: ReferencingForeignKey;
}

const afterOf = ({ row, written, cascaded }: Touched): Row => ({ ...row, ...cascaded, ...written });

const ACTING: ReadonlySet<string | undefined> = new Set([OnUpdateAction.CASCADE, OnUpdateAction.SET_NULL]);

/** 清单要改的行，写之前的样子 */
async function writtenRowsOf(rows: RejectedLocalRows, { updates }: SwitchVersionActions): Promise<Touched[]> {
  const refs = [...updates].map(([key, { patch }]) => ({ ...rowRefOf(key), written: patch as Row }));
  const touched: Touched[] = [];
  for (const [repository, sameRepository] of Map.groupBy(refs, ref => ref.repository)) {
    const found = await rows.find(repository, { id: sameRepository.map(({ id }) => id) });
    const current = new Map(found.map(local => [rowKeyOf(local), local.row]));
    for (const ref of sameRepository) {
      const row = current.get(rowKeyOf(ref));
      if (row) touched.push({ ...ref, row, cascaded: {}, roots: new Set([rowKeyOf(ref)]) });
    }
  }
  return touched;
}

/** 清单与数据库的外键动作一路往下走 */
export class Cascades {
  readonly #rows: RejectedLocalRows;
  readonly #reach: BranchReach;
  /** {@link rowKeyOf} → 那一行 */
  readonly #touched: Map<string, Touched>;
  /** 清单写完之后的行：上级让出的号由谁接手，看它们 */
  readonly #incoming: ReadonlyMap<string, readonly Row[]>;
  /** 仓库与几列 → 清单写完之后占着的号，用到时才算 */
  readonly #taken = new Map<string, ReadonlySet<string | undefined>>();
  /** 清单要删的行 */
  readonly #leaving: ReadonlySet<string>;
  readonly #detached: Detached[] = [];

  private constructor(
    rows: RejectedLocalRows,
    reach: BranchReach,
    written: readonly Touched[],
    { inserts, deletes }: SwitchVersionActions
  ) {
    this.#rows = rows;
    this.#reach = reach;
    this.#touched = new Map(written.map(row => [rowKeyOf(row), row]));
    const incoming = [
      ...written.map(row => ({ repository: row.repository, row: afterOf(row) })),
      ...[...inserts].map(([key, { patch }]) => ({ repository: rowRefOf(key).repository, row: patch as Row }))
    ];
    this.#incoming = new Map(
      [...Map.groupBy(incoming, ({ repository }) => repository)].map(([repository, same]) => [
        repository,
        same.map(({ row }) => row)
      ])
    );
    this.#leaving = new Set([...deletes.keys()].map(key => rowKeyOf(rowRefOf(key))));
  }

  /**
   * 照一份退回清单走一遍，不改它
   *
   * @param rows - 这条分支上的行，还没写过
   * @param reach - 哪条分支
   * @param actions - 退回清单
   */
  static async along(rows: RejectedLocalRows, reach: BranchReach, actions: SwitchVersionActions): Promise<Cascades> {
    const cascades = new Cascades(rows, reach, await writtenRowsOf(rows, actions), actions);
    await cascades.#walk();
    return cascades;
  }

  /**
   * 写完之后没了上级的下级：外键不让数据库改它，让出来的号也没有别的行接手
   *
   * @returns 清单里让上级改号的行 → 挡着它的下级；见 {@link rowKeyOf}
   */
  stranded(): ReadonlyMap<string, readonly LocalRow[]> {
    const pairs = this.#detached
      .filter(each => this.#isStranded(each))
      .flatMap(({ child, parent }) => [...parent.roots].map(root => ({ root, child })));
    return new Map(
      [...Map.groupBy(pairs, ({ root }) => root)].map(([root, same]) => [root, same.map(({ child }) => child)])
    );
  }

  /**
   * 把数据库顺手改到的下级写进清单
   *
   * @param actions - 走的那份清单，就地改
   * @returns 日志里要补的
   */
  writeInto(actions: SwitchVersionActions): AlignmentRecord[] {
    const records: AlignmentRecord[] = [];
    for (const touched of this.#parentsFirst()) {
      const patch = { ...touched.cascaded, ...touched.written };
      if (Object.keys(patch).length === 0) continue;
      const metadata = this.#rows.metadataOf(touched.repository);
      const { namespace, name: entity } = metadata;
      const key = getAiaoRxChangeKey({ namespace, entity, entityId: touched.id } as never);
      // 原来就有的也挪到最后，先后才照这里排的来
      actions.updates.delete(key);
      actions.updates.set(key, { patch, inversePatch: null });
      // 不记日志的表，它自己挂上来的那一笔也不在日志里；单补这一条，切到更早的分支就照它改回被拒的号
      if (metadata.log === false) continue;
      const record = cascadedRecordOf(metadata, touched.id, touched.row, touched.cascaded, this.#reach);
      if (record) records.push(record);
    }
    return records;
  }

  /** 一层层往下走，走到没有新改到的为止；同一层挂在同一张表下面的一起查，几千个上级不用查几千次 */
  async #walk(): Promise<void> {
    for (let layer = [...this.#touched.values()]; layer.length > 0;) {
      const next = new Set<Touched>();
      for (const [repository, parents] of Map.groupBy(layer, parent => parent.repository)) {
        for (const reference of this.#rows.referencesTo(repository)) {
          for (const child of await this.#follow(repository, parents, reference)) next.add(child);
        }
      }
      layer = [...next];
    }
  }

  /** 照一条外键，几个上级这次改动会带到哪些下级 */
  async #follow(repository: string, parents: readonly Touched[], reference: ReferencingForeignKey): Promise<Touched[]> {
    const { properties, mappedProperties } = reference;
    const parentNumberOf = (row: Row) => numberOf(this.#rows.metadataOf(repository), row, mappedProperties);
    const moved = parents.filter(parent => parentNumberOf(parent.row) !== parentNumberOf(afterOf(parent)));
    if (moved.length === 0) return [];
    const hanging = (await this.#rows.hangingOn(repository, moved, reference))
      .filter(({ child }) => !this.#leaving.has(rowKeyOf(child)))
      .map(({ child, parent }) => ({ child: this.#nodeOf(child), parent, reference }));
    if (!ACTING.has(reference.onUpdate)) {
      this.#detached.push(...hanging);
      return [];
    }
    const taken = this.#takenIn(repository, mappedProperties);
    const contested = hanging.filter(({ parent }) => taken.has(parentNumberOf(parent.row))).map(({ child }) => child);
    const staying = await this.#rows.remoteHeldAmong(contested, properties, this.#reach);
    const carried: Touched[] = [];
    for (const { child, parent } of hanging) {
      if (staying.has(rowKeyOf(child))) {
        const kept = Object.fromEntries(properties.map(field => [field, child.row[field]]));
        child.written = { ...kept, ...child.written };
      } else if (this.#carry(child, parent, reference)) {
        carried.push(child);
      }
    }
    return carried;
  }

  /** 上级把下级的外键带到新号上，或者清空；清单里写了的列以清单为准。没有带动什么时为 `false` */
  #carry(child: Touched, parent: Touched, { properties, mappedProperties, onUpdate }: ReferencingForeignKey): boolean {
    const metadata = this.#rows.metadataOf(child.repository);
    const [current, upper] = [afterOf(child), afterOf(parent)];
    const changed = properties
      .map((field, index) => {
        return [field, onUpdate === OnUpdateAction.SET_NULL ? null : upper[mappedProperties[index]]] as const;
      })
      .filter(
        ([field, value]) =>
          !(field in child.written) &&
          comparableOf(metadata, field, current[field]) !== comparableOf(metadata, field, value)
      );
    if (changed.length === 0) return false;
    child.cascaded = { ...child.cascaded, ...Object.fromEntries(changed) };
    for (const root of parent.roots) child.roots.add(root);
    return true;
  }

  /** 走完了还挂在让出的号下面，也没有谁接手 */
  #isStranded({ child, parent, reference: { properties, mappedProperties } }: Detached): boolean {
    const held = numberOf(this.#rows.metadataOf(parent.repository), parent.row, mappedProperties);
    const wanted = numberOf(this.#rows.metadataOf(child.repository), afterOf(child), properties);
    return wanted === held && !this.#takenIn(parent.repository, mappedProperties).has(held);
  }

  /**
   * 会动到的行，同一张表里上级在下级前面；不同的表已经是父先子后
   *
   * @remarks
   * 编号接力时，下级先写好、旧主人后让出，刚写好的外键又被数据库带走。它的上级已经在号上了再写它，就不会。
   */
  #parentsFirst(): Touched[] {
    return [...Map.groupBy(this.#touched.values(), ({ repository }) => repository)].flatMap(([repository, nodes]) => {
      const metadata = this.#rows.metadataOf(repository);
      const own = metadata.foreignKeys.find(
        ({ mappedNamespace, mappedEntity }) => mappedNamespace === metadata.namespace && mappedEntity === metadata.name
      );
      if (!own) return nodes;
      const holders = new Map(nodes.map(node => [numberOf(metadata, afterOf(node), own.mappedProperties), node]));
      holders.delete(undefined);
      const byUpper = Map.groupBy(nodes, node => holders.get(numberOf(metadata, afterOf(node), own.properties)));
      const ordered = new Set(byUpper.get(undefined));
      // Set 一边遍历一边追加，走到没有新的下级为止；绕成一圈的没有谁在最上面，照原来的先后
      for (const upper of ordered) for (const node of byUpper.get(upper) ?? []) ordered.add(node);
      return [...new Set([...ordered, ...nodes])];
    });
  }

  /** 清单写完之后，这几列上占着的号 */
  #takenIn(repository: string, fields: readonly string[]): ReadonlySet<string | undefined> {
    const key = JSON.stringify([repository, ...fields]);
    const known = this.#taken.get(key);
    if (known) return known;
    const metadata = this.#rows.metadataOf(repository);
    const taken = new Set((this.#incoming.get(repository) ?? []).map(row => numberOf(metadata, row, fields)));
    this.#taken.set(key, taken);
    return taken;
  }

  #nodeOf(child: LocalRow): Touched {
    const key = rowKeyOf(child);
    const known = this.#touched.get(key);
    if (known) return known;
    const node = { ...child, written: {}, cascaded: {}, roots: new Set<string>() };
    this.#touched.set(key, node);
    return node;
  }
}
