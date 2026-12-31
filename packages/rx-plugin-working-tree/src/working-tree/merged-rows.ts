/**
 * @fileoverview 一次 `mergeChanges` 对本地的行实际改了什么：捕获源照本地写之前、写之后的样子定，不照变更清单抄。
 *
 * @remarks
 * 清单与本地的行对不上有两种：
 *
 * - **旧值不是本机的。** 清单里的 `inversePatch` 是写下变更的那台设备当时的旧值，它可能没拉到本机推的改动。照抄进条目，
 *   `discard()` 就把那台设备的旧值写回来，不是 HEAD，随后还会推给所有设备。清单里的新建也可能是重建，那一行本机早就有。
 * - **有些改写清单里没有。** 删父行时数据库照外键的 `CASCADE` / `SET NULL` / `SET DEFAULT` 连带改写子行。漏掉它们，
 *   置空的外键放弃之后回不来，跟着删掉的行再也找不到，`status()` 却报 clean。
 *
 * 所以旧值取本机这一行写之前的；重建的行、会被连带改写的行，写完再读一遍，按实际变化记。不按删除动作推算：
 * 子行可能在同一批里改挂到别处，`SET DEFAULT` 写进去什么也只有数据库知道。
 *
 * 切过分支的库里，本机的行可能带着别的分支拉来的内容。这时本机的行与清单里的旧值对得上才算数，对不上的（值不一样，或一边说有这一行、
 * 另一边说没有）照这条分支自己的记录定，见 `branch-rows.ts`。
 */

import type { EntityMetadata, EntityType, TransactionExecutor } from '@aiao/rx';
import { OnDeleteAction, sqlStringLiteral } from '@aiao/rx';
import { chunksOf } from '../commit/list-commits.js';
import { rowKeyOf as keyOf, type BranchRows } from './branch-rows.js';
import type { ChangeCaptureSource } from './capture-runtime.js';
import { columnsOf, loggedFieldsOf, StoredRowReader, type StoredRow } from './stored-rows.js';
import { UNTRACKED_BOOKKEEPING_FIELDS } from './versioned-domain.js';

/** 删被引用行时会改写子行的删除动作；其余的要么拦下删除，要么什么都不改 */
const REWRITING_ACTIONS: ReadonlySet<string | undefined> = new Set([
  OnDeleteAction.CASCADE,
  OnDeleteAction.SET_NULL,
  OnDeleteAction.SET_DEFAULT
]);

/** 一条会改写子行的外键 */
interface RewritingForeignKey {
  /** 持有外键的实体 */
  readonly child: EntityMetadata;
  /** 本侧的外键字段 */
  readonly fields: readonly string[];
  /** 父行上对应的字段 */
  readonly mappedFields: readonly string[];
  /** 子行跟着一起删 */
  readonly cascades: boolean;
}

/** 写之前记下、写之后要再读一遍的一行 */
interface WatchedRow {
  readonly metadata: EntityMetadata;
  readonly entityId: string;
  /** 要比的字段 */
  readonly fields: ReadonlySet<string>;
  /** 会跟着一起删，`before` 是整行 */
  readonly cascades: boolean;
  /** 写之前的值 */
  readonly before: StoredRow;
}

type Row = Pick<ChangeCaptureSource, 'namespace' | 'entity' | 'entityId'>;

const isOf = (metadata: EntityMetadata, { namespace, entity }: Row): boolean =>
  entity === metadata.name && namespace === metadata.namespace;

const pick = (row: StoredRow, fields: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(fields.filter(field => Object.hasOwn(row, field)).map(field => [field, row[field]]));

const rewritingForeignKeysInto = (entities: readonly EntityMetadata[], parent: EntityMetadata): RewritingForeignKey[] =>
  entities.flatMap(child =>
    [
      ...child.foreignKeyRelations.map(relation => ({
        entity: relation.mappedEntity,
        namespace: relation.mappedNamespace ?? child.namespace,
        onDelete: relation.onDelete as string | undefined,
        fields: [`${relation.name}Id`],
        mappedFields: ['id']
      })),
      ...child.foreignKeys.map(foreignKey => ({
        entity: foreignKey.mappedEntity,
        namespace: foreignKey.mappedNamespace,
        onDelete: foreignKey.onDelete as string | undefined,
        fields: foreignKey.properties,
        mappedFields: foreignKey.mappedProperties
      }))
    ]
      .filter(({ entity, namespace }) => entity === parent.name && namespace === parent.namespace)
      .filter(({ onDelete }) => REWRITING_ACTIONS.has(onDelete))
      .map(({ fields, mappedFields, onDelete }) => ({
        child,
        fields,
        mappedFields,
        cascades: onDelete === OnDeleteAction.CASCADE
      }))
  );

/** 要读这一条的哪些字段：修改只要它写的，新建与删除要整行 */
const fieldsBefore = (metadata: EntityMetadata, { type, patch }: ChangeCaptureSource): string[] => {
  const logged = loggedFieldsOf(metadata);
  return type === 'UPDATE' ? logged.filter(field => Object.hasOwn(patch ?? {}, field)) : logged;
};

/** 清单里的一条对到本地的行上；重建的行另外按写完的样子记，不在这里 */
const settle = (source: ChangeCaptureSource, before: StoredRow | undefined): ChangeCaptureSource[] => {
  // 本地没有这一行：新建没有旧值可退，修改与删除什么也没写到
  if (!before) return source.type === 'INSERT' ? [{ ...source, inversePatch: null }] : [];
  if (source.type === 'INSERT') return [];
  if (source.type === 'DELETE') return [{ ...source, inversePatch: before }];
  return [{ ...source, inversePatch: pick(before, Object.keys(source.patch ?? {})) }];
};

/** 两边本来就不一样的列：簿记列不进版本控制，两个审计列只读，拉来的修改写不到它们 */
const DIVERGING_FIELDS: ReadonlySet<string> = new Set([...UNTRACKED_BOOKKEEPING_FIELDS, 'createdBy', 'updatedBy']);

/** 一次 `mergeChanges` 前后的两次读 */
class MergedRowWatch {
  readonly #reader: StoredRowReader;
  readonly #branch: BranchRows | undefined;
  /** 这一批自己写的行 → 写了哪些列；自己删的行是 `null` */
  readonly #written = new Map<string, StoredRow | null>();
  readonly #watched = new Map<string, WatchedRow>();

  constructor(reader: StoredRowReader, branch: BranchRows | undefined) {
    this.#reader = reader;
    this.#branch = branch;
  }

  /** 把清单里的每一条对到写之前的行上，并记下写完要再读的行 */
  async settle(sources: readonly ChangeCaptureSource[]): Promise<ChangeCaptureSource[]> {
    const local = await this.#localRows(sources);
    const before = this.#branch ? await this.#ownRows(this.#branch, sources, local) : local;
    for (const metadata of this.#reader.entities) {
      for (const source of sources.filter(({ type }) => type === 'INSERT')) {
        const row = isOf(metadata, source) ? before.get(keyOf(source)) : undefined;
        if (row) this.#watchRecreated(metadata, source, row);
      }
    }
    const settled = sources.flatMap(source => settle(source, before.get(keyOf(source))));
    for (const source of settled) this.#written.set(keyOf(source), source.type === 'DELETE' ? null : source.patch);
    await this.#watchChildren(settled.filter(({ type }) => type === 'DELETE'));
    return settled;
  }

  /** 写完之后再读一遍：不见了的是跟着删的，值变了的是被改写的 */
  async rewritten(): Promise<ChangeCaptureSource[]> {
    const sources: ChangeCaptureSource[] = [];
    for (const metadata of this.#reader.entities) {
      const watched = [...this.#watched.values()].filter(row => row.metadata === metadata);
      if (watched.length === 0) continue;
      const rows = await this.#reader.readByIds(
        metadata,
        [...new Set(watched.flatMap(row => [...row.fields]))],
        watched.map(row => row.entityId)
      );
      sources.push(...watched.flatMap(row => this.#compare(row, rows.get(row.entityId))));
    }
    return sources;
  }

  /** 这一批要写的行，业务表里现在的样子 */
  async #localRows(sources: readonly ChangeCaptureSource[]): Promise<Map<string, StoredRow>> {
    const local = new Map<string, StoredRow>();
    for (const metadata of this.#reader.entities) {
      const own = sources.filter(source => isOf(metadata, source));
      if (own.length === 0) continue;
      const rows = await this.#reader.readByIds(
        metadata,
        [...new Set(own.flatMap(source => fieldsBefore(metadata, source)))],
        own.map(({ entityId }) => entityId)
      );
      for (const source of own) {
        const row = rows.get(source.entityId);
        if (row) local.set(keyOf(source), row);
      }
    }
    return local;
  }

  /** 本地的行和清单对不上的，换成这条分支自己记录的样子；它没写过的字段用清单里的旧值，清单也没有的才用本地的 */
  async #ownRows(
    branch: BranchRows,
    sources: readonly ChangeCaptureSource[],
    local: ReadonlyMap<string, StoredRow>
  ): Promise<ReadonlyMap<string, StoredRow>> {
    const metadataOf = new Map(
      this.#reader.entities.flatMap(metadata =>
        sources.filter(source => isOf(metadata, source)).map(source => [source, metadata] as const)
      )
    );
    const doubtful = [...metadataOf].filter(
      ([source, metadata]) => !this.#agrees(metadata, source, local.get(keyOf(source)))
    );
    if (doubtful.length === 0) return local;
    const recorded = await branch.read(
      doubtful.map(([source]) => source),
      local
    );
    const rows = new Map(local);
    for (const [source, metadata] of doubtful) {
      const key = keyOf(source);
      const { exists, values } = recorded.get(key)!;
      const listed = this.#reader.storedForm(metadata, source.inversePatch ?? {});
      if (exists) rows.set(key, pick({ ...local.get(key), ...listed, ...values }, loggedFieldsOf(metadata)));
      else rows.delete(key);
    }
    return rows;
  }

  /** 本地的行就是清单里的旧值：有没有这一行、要写的字段都一样 */
  #agrees(metadata: EntityMetadata, source: ChangeCaptureSource, row: StoredRow | undefined): boolean {
    const { type, inversePatch } = source;
    if (!row || !inversePatch) return !row && !inversePatch && type === 'INSERT';
    const listed = this.#reader.storedForm(metadata, inversePatch);
    return fieldsBefore(metadata, source)
      .filter(field => !DIVERGING_FIELDS.has(field))
      .every(field => Object.hasOwn(listed, field) && this.#reader.isSame(metadata, field, row[field], listed[field]));
  }

  /** 重建：有的列适配器不覆盖，没给的列补默认值，写完看实际变了什么 */
  #watchRecreated(metadata: EntityMetadata, source: Row, before: StoredRow): void {
    const fields = new Set(Object.keys(before));
    this.#watched.set(keyOf(source), { metadata, entityId: source.entityId, fields, cascades: false, before });
  }

  /** 从要删的行出发，沿外键往下记；跟着删的行接着往下找 */
  async #watchChildren(deletes: readonly Row[]): Promise<void> {
    let removed = deletes;
    while (removed.length > 0) {
      const next: Row[] = [];
      for (const parent of this.#reader.entities) next.push(...(await this.#watchChildrenOf(parent, removed)));
      removed = next;
    }
  }

  async #watchChildrenOf(parent: EntityMetadata, removed: readonly Row[]): Promise<Row[]> {
    const ids = removed.filter(row => isOf(parent, row)).map(({ entityId }) => entityId);
    if (ids.length === 0) return [];
    const cascaded: Row[] = [];
    for (const foreignKey of rewritingForeignKeysInto(this.#reader.entities, parent)) {
      const { child, fields, mappedFields, cascades } = foreignKey;
      for (const chunk of chunksOf(ids)) {
        const parents =
          `SELECT ${columnsOf(parent, mappedFields)} FROM ${this.#reader.tableRef(parent)} ` +
          `WHERE ${columnsOf(parent, ['id'])} IN (${chunk.map(sqlStringLiteral).join(', ')})`;
        const rows = await this.#reader.readWhere(
          child,
          cascades ? loggedFieldsOf(child) : fields,
          `(${columnsOf(child, fields)}) IN (${parents})`
        );
        for (const [entityId, before] of rows) {
          const row = { namespace: child.namespace, entity: child.name, entityId };
          if (this.#remember(foreignKey, row, before)) cascaded.push(row);
        }
      }
    }
    return cascaded;
  }

  /** @returns 头一次知道这一行会跟着删，要接着往下找 */
  #remember({ child, fields, cascades }: RewritingForeignKey, row: Row, before: StoredRow): boolean {
    const key = keyOf(row);
    // 这一批自己删的行已经在捕获源里，它的子行也从它自己出发找
    if (this.#written.get(key) === null) return false;
    const seen = this.#watched.get(key);
    this.#watched.set(key, {
      metadata: child,
      entityId: row.entityId,
      fields: new Set([...(seen?.fields ?? []), ...fields]),
      cascades: cascades || seen?.cascades === true,
      before: { ...seen?.before, ...before }
    });
    return cascades && !seen?.cascades;
  }

  #compare({ metadata, entityId, fields, before }: WatchedRow, after: StoredRow | undefined): ChangeCaptureSource[] {
    const { namespace, name: entity } = metadata;
    const source = { id: null, transactionId: null, namespace, entity, entityId };
    if (!after) return [{ ...source, type: 'DELETE', patch: null, inversePatch: before }];
    const written = this.#written.get(keyOf(source)) ?? {};
    const changed = [...fields].filter(
      field => !Object.hasOwn(written, field) && !this.#reader.isSame(metadata, field, before[field], after[field])
    );
    if (changed.length === 0) return [];
    return [{ ...source, type: 'UPDATE', patch: pick(after, changed), inversePatch: pick(before, changed) }];
  }
}

/** {@link watchMergedRows} 的结果 */
export interface MergedRows {
  /** 清单里的变更，对到本地的行上之后；重建的行不在这里 */
  readonly sources: readonly ChangeCaptureSource[];
  /** 写完之后调用一次：重建的行实际变了什么，数据库照外键连带改写了什么 */
  readonly rewritten: () => Promise<ChangeCaptureSource[]>;
}

/**
 * 写之前读一遍这一批会碰到的行
 *
 * @param executor - 业务写所在的事务
 * @param entities - 这个库注册的全部实体
 * @param sources - 这一批要写的、要捕获的
 * @param branch - 这条分支自己的记录；只有切过分支的库在拉取时给，不给就只看本地的行
 * @returns 见 {@link MergedRows}
 */
export const watchMergedRows = async (
  executor: TransactionExecutor,
  entities: readonly EntityType[],
  sources: readonly ChangeCaptureSource[],
  branch?: BranchRows
): Promise<MergedRows> => {
  const watch = new MergedRowWatch(new StoredRowReader(executor, entities), branch);
  return { sources: await watch.settle(sources), rewritten: () => watch.rewritten() };
};
