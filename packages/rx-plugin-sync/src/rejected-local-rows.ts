/**
 * @fileoverview 在写回执的事务里读本机的行：一行引用谁、谁引用它，哪些还有没推上去的改动。
 */
import {
  AiaoRxChange,
  type AiaoRxEntityId,
  type EntityMetadata,
  type EntityType,
  getAiaoRxChangeEntityIdQueryValues,
  getEntityMetadata,
  parseAiaoRxChangeKey,
  PropertyType,
  repositoryKey,
  type TransactionExecutor
} from '@aiao/rx';
import { foreignKeysTo, REFERENCE_QUERY_CHUNK } from './bucket-cleanup-references.js';
import { buildDependencyGraph } from './dependency-graph.js';
import type { Row } from './push-unique-values.js';

/** 本机的一行，不一定还在 */
export interface RowRef {
  readonly repository: string;
  readonly id: unknown;
}

/** 本机现有的一行 */
export interface LocalRow extends RowRef {
  readonly row: Row;
}

/** 外键值与主键值在两边的类型可能不同（数字与它的字符串），比的时候都按字符串 */
export const rowKeyOf = ({ repository, id }: RowRef): string => `${repository}:${String(id)}`;

/**
 * 变更的行键说的是哪一行
 *
 * @param key - 见 `getAiaoRxChangeKey`
 */
export const rowRefOf = (key: string): RowRef => {
  const [namespace, entity, id] = parseAiaoRxChangeKey(key);
  return { repository: repositoryKey({ namespace, entity }), id };
};

/**
 * 远端的行里，日期与大整数是字符串或数字；拿去查本机要换成本机的类型
 *
 * @param metadata - 这张表
 * @param field - 字段
 * @param value - 远端的值，不为空
 */
export const toLocalValue = (metadata: EntityMetadata, field: string, value: unknown): unknown => {
  const type = metadata.propertyMap.get(field)?.type;
  if (type === PropertyType.date) return new Date(value as string);
  return type === PropertyType.bigint ? BigInt(value as string) : value;
};

const tupleOf = (row: Row, fields: readonly string[]): string =>
  JSON.stringify(fields.map(field => (row[field] == null ? null : String(row[field]))));

/** 写回执的事务里看到的本机的行 */
export class RejectedLocalRows {
  readonly #executor: TransactionExecutor;
  readonly #entities: ReadonlyMap<string, EntityType>;
  readonly #branchIds: readonly string[];
  readonly #pushable: ReadonlySet<string>;
  readonly #parents: ReadonlyMap<string, readonly { readonly to: string; readonly field: string }[]>;

  /**
   * @param executor - 写回执的事务
   * @param entities - 全部实体
   * @param branchIds - 当前分支及其全部祖先
   * @param pushable - 会推送的仓库；别的仓库的改动一直待推，等不到它们
   */
  constructor(
    executor: TransactionExecutor,
    entities: readonly EntityType[],
    branchIds: readonly string[],
    pushable: ReadonlySet<string>
  ) {
    this.#executor = executor;
    this.#branchIds = branchIds;
    this.#pushable = pushable;
    this.#entities = new Map(
      entities.map(entity => {
        const { namespace, name } = getEntityMetadata(entity);
        return [repositoryKey({ namespace, entity: name }), entity];
      })
    );
    const graph = buildDependencyGraph(entities.map(entity => getEntityMetadata(entity)));
    this.#parents = new Map(
      [...graph].map(([repository, { foreignKeys }]) => [
        repository,
        (foreignKeys ?? []).flatMap(({ to, referencedIdProperty: field }) =>
          field === undefined ? [] : [{ to: repositoryKey(to), field }]
        )
      ])
    );
  }

  metadataOf(repository: string): EntityMetadata {
    return getEntityMetadata(this.#entities.get(repository)!);
  }

  /** 这一行引用的上级；多列的外键不看 */
  parentsOf(repository: string, row: Row): RowRef[] {
    return this.#parents.get(repository)!.flatMap(({ to, field }) => {
      const id = row[field];
      if (id === undefined || id === null) return [];
      return [{ repository: to, id: toLocalValue(this.metadataOf(to), 'id', id) }];
    });
  }

  /** 每个字段的值都在给出的里面的行 */
  async find(repository: string, wanted: Readonly<Record<string, readonly unknown[]>>): Promise<LocalRow[]> {
    const [[first, values], ...rest] = Object.entries(wanted);
    const unique = [...new Set(values)];
    const rules = rest.map(([field, value]) => ({ field, operator: 'in', value: [...new Set(value)] }));
    const found: LocalRow[] = [];
    for (let start = 0; start < unique.length; start += REFERENCE_QUERY_CHUNK) {
      const chunk = { field: first, operator: 'in', value: unique.slice(start, start + REFERENCE_QUERY_CHUNK) };
      const rows = await this.#executor
        .getRepository(this.#entities.get(repository)!)
        .find({ where: { combinator: 'and', rules: [chunk, ...rules] } } as never);
      found.push(...rows.map(row => ({ repository, id: (row as { id: unknown }).id, row: row as unknown as Row })));
    }
    return found;
  }

  /**
   * 引用着这几行的行，一行引用自己不算
   *
   * @param parents - 要查的行
   * @returns {@link rowKeyOf} → 引用它的行；没有的不在里面
   */
  async childrenOf(parents: readonly RowRef[]): Promise<ReadonlyMap<string, readonly LocalRow[]>> {
    const children = new Map<string, LocalRow[]>();
    for (const [repository, refs] of Map.groupBy(parents, parent => parent.repository)) {
      const rows = await this.find(repository, { id: refs.map(({ id }) => id) });
      const { namespace, name: entity } = this.metadataOf(repository);
      const references = foreignKeysTo([...this.#entities.values()], { namespace, entity }, () => true);
      for (const { repository: from, properties, mappedProperties } of rows.length > 0 ? references : []) {
        const wanted = properties.map((property, index) => [
          property,
          rows.map(({ row }) => row[mappedProperties[index]])
        ]);
        const byTuple = Map.groupBy(rows, ({ row }) => tupleOf(row, mappedProperties));
        for (const child of await this.find(repositoryKey(from), Object.fromEntries(wanted))) {
          const owners = (byTuple.get(tupleOf(child.row, properties)) ?? []).map(rowKeyOf);
          for (const key of owners.filter(owner => owner !== rowKeyOf(child))) {
            children.set(key, [...(children.get(key) ?? []), child]);
          }
        }
      }
    }
    return children;
  }

  /**
   * 这几行里，哪些还有要推的改动没推上去
   *
   * @param rows - 要查的行
   * @param refused - 这一次被拒、还没标记的变更，不算在内
   * @returns 见 {@link rowKeyOf}
   */
  async unpushedAmong(rows: readonly RowRef[], refused: ReadonlySet<number> = new Set()): Promise<ReadonlySet<string>> {
    const pushable = rows.filter(({ repository }) => this.#pushable.has(repository));
    const found = new Set<string>();
    for (let start = 0; start < pushable.length; start += REFERENCE_QUERY_CHUNK) {
      const ids = pushable.slice(start, start + REFERENCE_QUERY_CHUNK).map(({ id }) => id as AiaoRxEntityId);
      const changes = await this.#executor.getRepository(AiaoRxChange).find({
        where: {
          combinator: 'and',
          rules: [
            { field: 'entityId', operator: 'in', value: getAiaoRxChangeEntityIdQueryValues(ids) },
            { field: 'branchId', operator: 'in', value: [...this.#branchIds] },
            { field: 'remoteId', operator: '=', value: null },
            { field: 'rejectedAt', operator: '=', value: null },
            { field: 'revertChangeId', operator: '=', value: null }
          ]
        } as never
      });
      for (const { id, namespace, entity, entityId } of changes) {
        if (!refused.has(id)) found.add(rowKeyOf({ repository: repositoryKey({ namespace, entity }), id: entityId }));
      }
    }
    return found;
  }
}
