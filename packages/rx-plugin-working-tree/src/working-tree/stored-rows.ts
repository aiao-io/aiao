/**
 * @fileoverview 读业务表里此刻的行，值照变更日志的落库形态交回。
 *
 * @remarks
 * **直接读业务表，不经 Repository。** Repository 会把加密列解成明文，而工作树条目里存的是密文信封；库锁着的时候它还读不了。
 */

import type { EntityMetadata, EntityType, TransactionExecutor } from '@aiao/rx';
import {
  AiaoRxError,
  getEntityColumnName,
  getEntityMetadata,
  getEntityType,
  PropertyType,
  quoteSqlIdentifier,
  sqlStringLiteral
} from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { chunksOf } from '../commit/list-commits.js';
import {
  comparablePreImageValue,
  foreignKeyTypeOf,
  selectItemOf,
  type PreImageColumnType
} from './import-precondition.js';
import { encodeWorkingTreePatch, type WorkingTreePatchCodecContext } from './working-tree-patch-codec.js';

/** 一行里要的那几个字段，落库形态 */
export type StoredRow = Readonly<Record<string, unknown>>;

/**
 * 变更日志记的字段：全部属性与外键，不含主键
 *
 * @param metadata - 实体元数据
 */
export const loggedFieldsOf = (metadata: EntityMetadata): string[] =>
  [...new Set([...metadata.propertyMap.keys(), ...metadata.foreignKeyNames])].filter(field => field !== 'id');

const columnOf = (metadata: EntityMetadata, field: string): string => {
  const column = getEntityColumnName(metadata, field);
  if (column === undefined) throw new AiaoRxError(`${metadata.namespace}:${metadata.name} 没有字段 ${field}`);
  return column;
};

/**
 * 这些字段的物理列，加好引号、逗号隔开
 *
 * @param metadata - 实体元数据
 * @param fields - 字段名
 * @throws {@link AiaoRxError} 有不认得的字段时
 */
export const columnsOf = (metadata: EntityMetadata, fields: readonly string[]): string =>
  fields.map(field => quoteSqlIdentifier(columnOf(metadata, field))).join(', ');

/** 驱动交回的原始值 → 变更日志里解码之后的值 */
const loggedValueOf = (type: PreImageColumnType | undefined, raw: unknown): unknown => {
  if (raw === null || raw === undefined) return null;
  if (type === PropertyType.binary) return raw;
  const value = comparablePreImageValue(type, raw, 'row');
  return type === PropertyType.bigint ? BigInt(value as string) : value;
};

/** 在一个事务里读业务表的行 */
export class StoredRowReader {
  readonly #executor: TransactionExecutor;
  readonly #codec: WorkingTreePatchCodecContext;
  /** 这个库注册的全部实体 */
  readonly entities: readonly EntityMetadata[];

  /**
   * @param executor - 业务写所在的事务
   * @param entities - 这个库注册的全部实体
   */
  constructor(executor: TransactionExecutor, entities: readonly EntityType[]) {
    this.#executor = executor;
    this.entities = entities.map(EntityClass => getEntityMetadata(EntityClass));
    const resolve = (name: string, namespace: string) =>
      this.entities.find(metadata => metadata.name === name && metadata.namespace === namespace);
    this.#codec = { resolveTargetMetadata: resolve, resolveEntityMetadata: resolve };
  }

  /**
   * 表引用，已加引号
   *
   * @param metadata - 实体元数据
   */
  tableRef(metadata: EntityMetadata): string {
    return this.#executor.tableRef(getEntityType(metadata));
  }

  /**
   * 按条件读
   *
   * @param metadata - 实体元数据
   * @param fields - 要哪些字段
   * @param where - 条件，字面量已转义
   * @returns 主键 → 这些字段的值
   */
  async readWhere(metadata: EntityMetadata, fields: readonly string[], where: string): Promise<Map<string, StoredRow>> {
    const columns = fields.map(field => ({ column: columnOf(metadata, field), type: this.#typeOf(metadata, field) }));
    const selected = [columnsOf(metadata, ['id']), ...columns.map(selectItemOf)].join(', ');
    const { rows } = await this.#executor.query(`SELECT ${selected} FROM ${this.tableRef(metadata)} WHERE ${where}`);
    const target = { namespace: metadata.namespace, entity: metadata.name };
    return new Map(
      rows.map(([id, ...values]) => {
        const row = fields.map((field, index) => [field, loggedValueOf(columns[index].type, values[index])]);
        return [String(id), encodeWorkingTreePatch(this.#codec, target, Object.fromEntries(row)) ?? {}];
      })
    );
  }

  /**
   * 按主键读；没有的行不在结果里
   *
   * @param metadata - 实体元数据
   * @param fields - 要哪些字段
   * @param ids - 主键
   * @returns 主键 → 这些字段的值
   */
  async readByIds(
    metadata: EntityMetadata,
    fields: readonly string[],
    ids: readonly string[]
  ): Promise<Map<string, StoredRow>> {
    const found = new Map<string, StoredRow>();
    for (const chunk of chunksOf(ids)) {
      const where = `${columnsOf(metadata, ['id'])} IN (${chunk.map(sqlStringLiteral).join(', ')})`;
      for (const [id, row] of await this.readWhere(metadata, fields, where)) found.set(id, row);
    }
    return found;
  }

  /**
   * 远端日志里的一份字段值，换成落库形态
   *
   * @param metadata - 实体元数据
   * @param values - 字段值
   */
  storedForm(metadata: EntityMetadata, values: Readonly<Record<string, unknown>>): StoredRow {
    return encodeWorkingTreePatch(this.#codec, { namespace: metadata.namespace, entity: metadata.name }, values) ?? {};
  }

  /**
   * 两个落库形态的值是不是同一个；时间按时刻比，不比写法
   *
   * @param metadata - 实体元数据
   * @param field - 字段名
   * @param left - 一边的值
   * @param right - 另一边的值
   */
  isSame(metadata: EntityMetadata, field: string, left: unknown, right: unknown): boolean {
    const type = this.#typeOf(metadata, field);
    const comparable = type === PropertyType.bigint || type === PropertyType.binary ? undefined : type;
    return isEqual(
      comparablePreImageValue(comparable, left, 'unit'),
      comparablePreImageValue(comparable, right, 'unit')
    );
  }

  /** 加密列存的是密文文本，按原样读，不按声明的类型还原 */
  #typeOf(metadata: EntityMetadata, field: string): PreImageColumnType | undefined {
    const property = metadata.propertyMap.get(field);
    if (!property) return foreignKeyTypeOf(this.#codec, metadata, field);
    return property.encrypted === true ? undefined : property.type;
  }
}
