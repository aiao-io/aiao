/**
 * @fileoverview 删父行时，数据库照外键的删除动作连带改写的子行：把它们也变成捕获源。
 *
 * @remarks
 * 挂载点 2 从 `SwitchVersionActions` 派生捕获源，而 `CASCADE` / `SET NULL` / `SET DEFAULT` 改掉的行不在里面，只有数据库
 * 知道。漏掉它们，工作树与业务表对不上：置空的外键在 `discard()` 之后回不来，跟着删掉的行再也找不到，`status()` 却报 clean。
 * 挂载点 1 不需要这一步：触发器开着时，连带的改写也有变更日志。
 *
 * **写之前记下、写之后再读一遍**，不按删除动作推算：子行可能在同一批里改挂到别处，`SET DEFAULT` 写进去什么也只有数据库知道。
 *
 * **直接读业务表，不经 Repository。** Repository 会把加密列解成明文，而条目里存的是密文信封；库锁着的时候它还读不了。
 */

import type { EntityMetadata, EntityType, TransactionExecutor } from '@aiao/rx';
import {
  AiaoRxError,
  getEntityColumnName,
  getEntityMetadata,
  getEntityType,
  OnDeleteAction,
  PropertyType,
  quoteSqlIdentifier,
  sqlStringLiteral
} from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { chunksOf } from '../commit/list-commits.js';
import type { ChangeCaptureSource } from './capture-runtime.js';
import {
  comparablePreImageValue,
  foreignKeyTypeOf,
  selectItemOf,
  type PreImageColumnType
} from './import-precondition.js';
import { encodeWorkingTreePatch, type WorkingTreePatchCodecContext } from './working-tree-patch-codec.js';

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

/** 写之前记下的一行子行 */
interface WatchedRow {
  readonly child: EntityMetadata;
  readonly entityId: string;
  /** 会被改写的外键字段 */
  readonly foreignKeyFields: ReadonlySet<string>;
  /** 会跟着一起删，`before` 是整行 */
  readonly cascades: boolean;
  /** 记下的值，落库形态 */
  readonly before: Record<string, unknown>;
}

type Row = Pick<ChangeCaptureSource, 'namespace' | 'entity' | 'entityId'>;

const keyOf = ({ namespace, entity, entityId }: Row): string => `${namespace} ${entity} ${entityId}`;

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

/** 与变更日志记的列一致：全部属性与外键，不含主键 */
const loggedFieldsOf = (metadata: EntityMetadata): string[] =>
  [...new Set([...metadata.propertyMap.keys(), ...metadata.foreignKeyNames])].filter(field => field !== 'id');

const columnOf = (metadata: EntityMetadata, field: string): string => {
  const column = getEntityColumnName(metadata, field);
  if (column === undefined) throw new AiaoRxError(`${metadata.namespace}:${metadata.name} 没有字段 ${field}`);
  return column;
};

const columnsOf = (metadata: EntityMetadata, fields: readonly string[]): string =>
  fields.map(field => quoteSqlIdentifier(columnOf(metadata, field))).join(', ');

/** 驱动交回的原始值 → 变更日志里解码之后的值 */
const loggedValueOf = (type: PreImageColumnType | undefined, raw: unknown): unknown => {
  if (raw === null || raw === undefined) return null;
  if (type === PropertyType.binary) return raw;
  const value = comparablePreImageValue(type, raw, 'row');
  return type === PropertyType.bigint ? BigInt(value as string) : value;
};

/** 一次 `mergeChanges` 前后的两次读 */
class ForeignKeyRewriteWatch {
  readonly #executor: TransactionExecutor;
  readonly #entities: readonly EntityMetadata[];
  readonly #codec: WorkingTreePatchCodecContext;
  /** 这一批自己写的行 → 写了哪些列；自己删的行是 `null` */
  readonly #written: ReadonlyMap<string, Readonly<Record<string, unknown>> | null>;
  readonly #watched = new Map<string, WatchedRow>();

  constructor(executor: TransactionExecutor, entities: readonly EntityType[], sources: readonly ChangeCaptureSource[]) {
    this.#executor = executor;
    this.#entities = entities.map(EntityClass => getEntityMetadata(EntityClass));
    this.#written = new Map(sources.map(source => [keyOf(source), source.type === 'DELETE' ? null : source.patch]));
    const resolve = (name: string, namespace: string) =>
      this.#entities.find(metadata => metadata.name === name && metadata.namespace === namespace);
    this.#codec = { resolveTargetMetadata: resolve, resolveEntityMetadata: resolve };
  }

  /** 从这一批要删的行出发，沿外键往下记；跟着删的行接着往下找 */
  async watch(sources: readonly ChangeCaptureSource[]): Promise<void> {
    let removed: readonly Row[] = sources.filter(({ type }) => type === 'DELETE');
    while (removed.length > 0) {
      const next: Row[] = [];
      for (const parent of this.#entities) next.push(...(await this.#watchChildrenOf(parent, removed)));
      removed = next;
    }
  }

  /** 写完之后再读一遍：不见了的是跟着删的，外键变了的是被改写的 */
  async rewritten(): Promise<ChangeCaptureSource[]> {
    const sources: ChangeCaptureSource[] = [];
    for (const child of this.#entities) {
      const watched = [...this.#watched.values()].filter(row => row.child === child);
      for (const chunk of chunksOf(watched)) sources.push(...(await this.#compare(child, chunk)));
    }
    return sources;
  }

  async #watchChildrenOf(parent: EntityMetadata, removed: readonly Row[]): Promise<Row[]> {
    const ids = removed
      .filter(({ entity, namespace }) => entity === parent.name && namespace === parent.namespace)
      .map(({ entityId }) => entityId);
    if (ids.length === 0) return [];
    const cascaded: Row[] = [];
    for (const foreignKey of rewritingForeignKeysInto(this.#entities, parent)) {
      const { child, fields, mappedFields, cascades } = foreignKey;
      for (const chunk of chunksOf(ids)) {
        const parents =
          `SELECT ${columnsOf(parent, mappedFields)} FROM ${this.#tableRef(parent)} ` +
          `WHERE ${columnsOf(parent, ['id'])} IN (${chunk.map(sqlStringLiteral).join(', ')})`;
        const rows = await this.#read(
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
  #remember({ child, fields, cascades }: RewritingForeignKey, row: Row, before: Record<string, unknown>): boolean {
    const key = keyOf(row);
    // 这一批自己删的行已经在捕获源里，它的子行也从它自己出发找
    if (this.#written.get(key) === null) return false;
    const seen = this.#watched.get(key);
    this.#watched.set(key, {
      child,
      entityId: row.entityId,
      foreignKeyFields: new Set([...(seen?.foreignKeyFields ?? []), ...fields]),
      cascades: cascades || seen?.cascades === true,
      before: { ...seen?.before, ...before }
    });
    return cascades && !seen?.cascades;
  }

  async #compare(child: EntityMetadata, watched: readonly WatchedRow[]): Promise<ChangeCaptureSource[]> {
    const fields = [...new Set(watched.flatMap(row => [...row.foreignKeyFields]))];
    const ids = watched.map(row => sqlStringLiteral(row.entityId)).join(', ');
    const rows = await this.#read(child, fields, `${columnsOf(child, ['id'])} IN (${ids})`);
    return watched.flatMap((row): ChangeCaptureSource[] => {
      const source = { id: null, transactionId: null, namespace: child.namespace, entity: child.name };
      const { entityId, before } = row;
      const after = rows.get(entityId);
      if (!after) return [{ ...source, type: 'DELETE', entityId, patch: null, inversePatch: before }];
      const written = this.#written.get(keyOf({ ...source, entityId })) ?? {};
      const changed = [...row.foreignKeyFields].filter(
        field => !Object.hasOwn(written, field) && !isEqual(before[field], after[field])
      );
      if (changed.length === 0) return [];
      const pick = (values: Record<string, unknown>) =>
        Object.fromEntries(changed.map(field => [field, values[field]]));
      return [{ ...source, type: 'UPDATE', entityId, patch: pick(after), inversePatch: pick(before) }];
    });
  }

  #tableRef(metadata: EntityMetadata): string {
    return this.#executor.tableRef(getEntityType(metadata));
  }

  /** 读一批行：主键 → 这些字段的落库形态 */
  async #read(
    metadata: EntityMetadata,
    fields: readonly string[],
    where: string
  ): Promise<Map<string, Record<string, unknown>>> {
    const columns = fields.map(field => ({ column: columnOf(metadata, field), type: this.#typeOf(metadata, field) }));
    const selected = [columnsOf(metadata, ['id']), ...columns.map(selectItemOf)].join(', ');
    const { rows } = await this.#executor.query(`SELECT ${selected} FROM ${this.#tableRef(metadata)} WHERE ${where}`);
    const target = { namespace: metadata.namespace, entity: metadata.name };
    return new Map(
      rows.map(([id, ...values]) => {
        const row = fields.map((field, index) => [field, loggedValueOf(columns[index].type, values[index])]);
        return [String(id), encodeWorkingTreePatch(this.#codec, target, Object.fromEntries(row)) ?? {}];
      })
    );
  }

  /** 加密列存的是密文文本，按原样读，不按声明的类型还原 */
  #typeOf(metadata: EntityMetadata, field: string): PreImageColumnType | undefined {
    const property = metadata.propertyMap.get(field);
    if (!property) return foreignKeyTypeOf(this.#codec, metadata, field);
    return property.encrypted === true ? undefined : property.type;
  }
}

/**
 * 记下这一批删除会连带改写的子行
 *
 * @param executor - 业务写所在的事务
 * @param entities - 这个库注册的全部实体
 * @param sources - 这一批自己要写的
 * @returns 写完之后调用一次，交回数据库连带改写的那些；没有要删的行、或没有外键指着它们时，一条查询都不发
 */
export const watchForeignKeyRewrites = async (
  executor: TransactionExecutor,
  entities: readonly EntityType[],
  sources: readonly ChangeCaptureSource[]
): Promise<() => Promise<ChangeCaptureSource[]>> => {
  const watch = new ForeignKeyRewriteWatch(executor, entities, sources);
  await watch.watch(sources);
  return () => watch.rewritten();
};
