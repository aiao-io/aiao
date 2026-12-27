/**
 * @fileoverview 退回改掉了上级被引用的列，数据库顺手改到的下级：写进退回清单，也补进变更日志。
 *
 * @remarks
 * 推送途中才挂上来的、只在本机的、别的分支上的下级都不在被拒的行里，外键动作却照样改到它们。写表时关着触发器，
 * 这一笔不记下来的话，照日志重放插回去的还是旧外键，切分支时提交不了。
 *
 * 改到的值也写进清单：退回清单说的就是这几行写完之后的样子，不留给数据库自己算。
 *
 * 一种下级不跟着走：远端手里就是它现在这个号（写这几列的最后一笔有回执），号又由这次退回的另一个上级接手。写回原值。
 *
 * 删除不用管：下面还挂着不走的行时，上级根本不删，见 `rejected-alignment-blocked.ts`。同一批里要删的下级也不跟着改：
 * 又删又改，日志里就多出一笔修改，照日志重放会把删掉的行算回来。
 */
import { getAiaoRxChangeKey, OnUpdateAction, repositoryKey, type SwitchVersionActions } from '@aiao/rx';
import type { BranchReach } from '@aiao/rx-plugin-history';
import type { ReferencingForeignKey } from './bucket-cleanup-references.js';
import type { Row } from './push-unique-values.js';
import { comparableOf, type RejectedLocalRows, rowKeyOf, type RowRef, rowRefOf } from './rejected-local-rows.js';
import { type AlignmentRecord, cascadedRecordOf } from './rejected-records.js';

/** 写表时会动到的一行 */
interface Touched extends RowRef {
  /** 写表之前的样子 */
  readonly before: Row;
  /** 清单里写给它的 */
  written: Row;
  /** 数据库改到、清单里原来没写的 */
  cascaded: Row;
}

const afterOf = ({ before, written, cascaded }: Touched): Row => ({ ...before, ...cascaded, ...written });

/** 几列合起来的值 */
const tupleOf = (rows: RejectedLocalRows, repository: string, row: Row, fields: readonly string[]): string => {
  const metadata = rows.metadataOf(repository);
  return JSON.stringify(fields.map(field => comparableOf(metadata, field, row[field])));
};

const ACTING: ReadonlySet<string> = new Set([OnUpdateAction.CASCADE, OnUpdateAction.SET_NULL]);

/** 清单要改的行，写之前的样子 */
async function writtenRowsOf(rows: RejectedLocalRows, { updates }: SwitchVersionActions): Promise<Touched[]> {
  const refs = [...updates].map(([key, { patch }]) => ({ ...rowRefOf(key), written: patch as Row }));
  const touched: Touched[] = [];
  for (const [repository, sameRepository] of Map.groupBy(refs, ref => ref.repository)) {
    const found = await rows.find(repository, { id: sameRepository.map(({ id }) => id) });
    const current = new Map(found.map(local => [rowKeyOf(local), local.row]));
    for (const ref of sameRepository) {
      const before = current.get(rowKeyOf(ref));
      if (before) touched.push({ ...ref, before, cascaded: {} });
    }
  }
  return touched;
}

/** 清单与数据库的外键动作一路往下走 */
class Cascades {
  readonly #rows: RejectedLocalRows;
  readonly #reach: BranchReach;
  /** {@link rowKeyOf} → 那一行 */
  readonly #touched: Map<string, Touched>;
  /** 清单写完之后的行：上级让出的号由谁接手，看它们 */
  readonly #incoming: ReadonlyMap<string, readonly Row[]>;
  /** 仓库与几列 → 清单写完之后占着的号，用到时才算 */
  readonly #taken = new Map<string, ReadonlySet<string>>();
  /** 清单要删的行 */
  readonly #leaving: ReadonlySet<string>;
  /** 改过、还没看下级的行 */
  readonly #queue: Touched[];

  constructor(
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
    this.#queue = [...written];
  }

  async walk(): Promise<ReadonlyMap<string, Touched>> {
    // 数组一边遍历一边追加，走到没有新改到的为止
    for (const parent of this.#queue) {
      for (const reference of this.#rows.referencesTo(parent.repository)) await this.#follow(parent, reference);
    }
    return this.#touched;
  }

  /** 照一条外键，上级这次改动会带到哪些下级 */
  async #follow(parent: Touched, reference: ReferencingForeignKey): Promise<void> {
    const { properties, mappedProperties, onUpdate } = reference;
    if (!onUpdate || !ACTING.has(onUpdate) || mappedProperties.some(field => parent.before[field] == null)) return;
    const after = afterOf(parent);
    const held = tupleOf(this.#rows, parent.repository, parent.before, mappedProperties);
    if (held === tupleOf(this.#rows, parent.repository, after, mappedProperties)) return;

    const repository = repositoryKey(reference.repository);
    const wanted = properties.map((field, index) => [field, [parent.before[mappedProperties[index]]]]);
    const found = await this.#rows.find(repository, Object.fromEntries(wanted));
    const children = found.filter(child => !this.#leaving.has(rowKeyOf(child)));
    const isTaken = this.#takenIn(parent.repository, mappedProperties).has(held);
    const staying = isTaken ? await this.#rows.remoteHeldAmong(children, properties, this.#reach) : new Set<string>();
    const values = properties.map((field, index) => {
      return [field, onUpdate === OnUpdateAction.SET_NULL ? null : after[mappedProperties[index]]] as const;
    });
    for (const child of children) {
      const node = this.#nodeOf(child, child.row);
      const free = values.filter(([field]) => !(field in node.written));
      if (staying.has(rowKeyOf(child))) {
        node.written = { ...node.written, ...Object.fromEntries(free.map(([field]) => [field, node.before[field]])) };
        continue;
      }
      const current = afterOf(node);
      const changed = free.filter(([field]) => {
        const metadata = this.#rows.metadataOf(repository);
        return comparableOf(metadata, field, current[field]) !== comparableOf(metadata, field, after[field] ?? null);
      });
      if (changed.length === 0) continue;
      node.cascaded = { ...node.cascaded, ...Object.fromEntries(changed) };
      this.#queue.push(node);
    }
  }

  /** 清单写完之后，这几列上占着的号 */
  #takenIn(repository: string, fields: readonly string[]): ReadonlySet<string> {
    const key = JSON.stringify([repository, ...fields]);
    const known = this.#taken.get(key);
    if (known) return known;
    const taken = new Set(
      (this.#incoming.get(repository) ?? []).map(row => tupleOf(this.#rows, repository, row, fields))
    );
    this.#taken.set(key, taken);
    return taken;
  }

  #nodeOf(ref: RowRef, before: Row): Touched {
    const key = rowKeyOf(ref);
    const known = this.#touched.get(key);
    if (known) return known;
    const node = { repository: ref.repository, id: ref.id, before, written: {}, cascaded: {} };
    this.#touched.set(key, node);
    return node;
  }
}

/**
 * 把数据库顺手改到的下级写进清单
 *
 * @param rows - 这条分支上的行，还没写过
 * @param reach - 哪条分支
 * @param actions - 退回清单，就地改
 * @returns 日志里要补的
 */
export async function followCascades(
  rows: RejectedLocalRows,
  reach: BranchReach,
  actions: SwitchVersionActions
): Promise<AlignmentRecord[]> {
  const written = await writtenRowsOf(rows, actions);
  const touched = await new Cascades(rows, reach, written, actions).walk();
  const records: AlignmentRecord[] = [];
  for (const row of touched.values()) {
    const patch = { ...row.cascaded, ...row.written };
    if (Object.keys(patch).length === 0) continue;
    const metadata = rows.metadataOf(row.repository);
    const { namespace, name: entity } = metadata;
    const key = getAiaoRxChangeKey({ namespace, entity, entityId: row.id } as never);
    actions.updates.set(key, { patch, inversePatch: null });
    const record = cascadedRecordOf(metadata, row.id, row.before, row.cascaded, reach);
    if (record) records.push(record);
  }
  return records;
}
