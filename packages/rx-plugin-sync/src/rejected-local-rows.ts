/**
 * @fileoverview 在写回执的事务里读本机的行：一行引用谁、谁引用它，哪些还有没推上去的改动。
 */
import {
  AiaoRxChange,
  type AiaoRxEntityId,
  AiaoRxSync,
  type EntityMetadata,
  type EntityType,
  getAiaoRxChangeEntityIdQueryValues,
  getEntityMetadata,
  getEntityStatus,
  parseAiaoRxChangeKey,
  PropertyType,
  repositoryKey,
  type TransactionExecutor
} from '@aiao/rx';
import { foreignKeysTo, REFERENCE_QUERY_CHUNK } from './bucket-cleanup-references.js';
import { buildDependencyGraph } from './dependency-graph.js';
import { compactPushEntries } from './push-entries.js';
import type { Row } from './push-unique-values.js';
import { type PushStart, pushStartOf } from './push-watermark.js';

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
 * @param value - 远端的值
 */
export const toLocalValue = (metadata: EntityMetadata, field: string, value: unknown): unknown => {
  if (value === null || value === undefined) return null;
  const type = metadata.propertyMap.get(field)?.type;
  if (type === PropertyType.date) return new Date(value as string);
  return type === PropertyType.bigint ? BigInt(value as string) : value;
};

/**
 * 远端的行按列名来，换成属性名，与变更日志一致
 *
 * @param metadata - 这张表
 * @param row - 远端的一行
 */
export const toPropertyNames = (metadata: EntityMetadata, row: Row): Row => {
  const { columnNameToPropertyName, foreignKeyColumnNames, foreignKeyNames } = metadata;
  const foreignKeys = new Map(foreignKeyColumnNames.map((column, index) => [column, foreignKeyNames[index]]));
  return Object.fromEntries(
    Object.entries(row).map(([column, value]) => [
      columnNameToPropertyName.get(column) ?? foreignKeys.get(column) ?? column,
      value
    ])
  );
};

function* chunksOf<T>(items: readonly T[]): Generator<T[]> {
  for (let start = 0; start < items.length; start += REFERENCE_QUERY_CHUNK) {
    yield items.slice(start, start + REFERENCE_QUERY_CHUNK);
  }
}

/** 库里的那一行；交回的实例是共用的，上面可能还有界面上没保存的改动 */
const storedRowOf = (entity: object): { readonly id: unknown; readonly row: Row } => {
  const row = getEntityStatus(entity).origin as Row;
  return { id: row['id'], row };
};

/** 字段的值在这几个里面；空值在 SQL 里和谁都不相等，要另外问 */
const isAmong = (field: string, values: readonly unknown[]): object => {
  const among = { field, operator: 'in', value: values.filter(value => value !== null) };
  if (among.value.length === values.length) return among;
  return { combinator: 'or', rules: [among, { field, operator: '=', value: null }] };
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
   * @param branchIds - 当前分支及其全部祖先，当前分支在最前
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
    const rules = rest.map(([field, value]) => isAmong(field, [...new Set(value)]));
    const found: LocalRow[] = [];
    for (const value of chunksOf([...new Set(values)])) {
      const rows = await this.#executor
        .getRepository(this.#entities.get(repository)!)
        .find({ where: { combinator: 'and', rules: [isAmong(first, value), ...rules] } } as never);
      for (const { id, row } of rows.map(storedRowOf)) found.push({ repository, id, row });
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
    const add = (parent: string, child: LocalRow): void => {
      const siblings = children.get(parent);
      if (siblings) siblings.push(child);
      else children.set(parent, [child]);
    };
    for (const [repository, refs] of Map.groupBy(parents, parent => parent.repository)) {
      const rows = await this.find(repository, { id: refs.map(({ id }) => id) });
      const { namespace, name: entity } = this.metadataOf(repository);
      const references = foreignKeysTo([...this.#entities.values()], { namespace, entity }, () => true);
      for (const { repository: from, properties, mappedProperties } of references) {
        // 被引用的列有空值的，谁也引用不到
        const referenced = rows.filter(({ row }) => mappedProperties.every(property => row[property] != null));
        if (referenced.length === 0) continue;
        const wanted = properties.map((property, index) => [
          property,
          referenced.map(({ row }) => row[mappedProperties[index]])
        ]);
        const byTuple = Map.groupBy(referenced, ({ row }) => tupleOf(row, mappedProperties));
        for (const child of await this.find(repositoryKey(from), Object.fromEntries(wanted))) {
          const owners = (byTuple.get(tupleOf(child.row, properties)) ?? []).map(rowKeyOf);
          for (const owner of owners) if (owner !== rowKeyOf(child)) add(owner, child);
        }
      }
    }
    return children;
  }

  /**
   * 这几行里，哪些还有改动要推，见 {@link pendingOn}；不会推送的仓库不算，等不到它们
   *
   * @param rows - 要查的行
   * @param refused - 这一次被拒、还没标记的变更，不算在内
   * @returns 见 {@link rowKeyOf}
   */
  async unpushedAmong(rows: readonly RowRef[], refused: ReadonlySet<number>): Promise<ReadonlySet<string>> {
    const pending = await this.pendingOn(
      rows.filter(({ repository }) => this.#pushable.has(repository)),
      refused
    );
    return new Set(pending.keys());
  }

  /**
   * 当前分支与它的祖先上，这几行还要再推的改动
   *
   * @remarks
   * 与推送挑变更同一个口径：水位线之后、没有拿到回执的。新建又删掉、互相抵消的不算：它们什么都不发，永远拿不到回执。
   *
   * @param rows - 要查的行
   * @param refused - 这一次被拒、还没标记的变更，不算在内
   * @returns {@link rowKeyOf} → 按变更号升序；没有的不在里面
   */
  async pendingOn(
    rows: readonly RowRef[],
    refused: ReadonlySet<number>
  ): Promise<ReadonlyMap<string, readonly AiaoRxChange[]>> {
    const unanswered = await this.#changesOn(rows, [
      { field: 'branchId', operator: 'in', value: [...this.#branchIds] },
      { field: 'remoteId', operator: '=', value: null },
      { field: 'rejectedAt', operator: '=', value: null }
    ]);
    const starts = await this.#pushStarts();
    const pending = new Map<string, AiaoRxChange[]>();
    for (const [key, changes] of unanswered) {
      const later = changes.filter(change => {
        const start = starts.get(repositoryKey(change));
        const after = change.branchId === this.#branchIds[0] ? start?.own : start?.ancestors;
        return change.id > (after ?? 0) && !refused.has(change.id);
      });
      const sent = [...Map.groupBy(later, ({ branchId }) => branchId!)]
        .flatMap(([branchId, sameBranch]) => compactPushEntries(branchId, sameBranch))
        .flatMap(({ sourceChanges }) => sourceChanges);
      if (sent.length > 0) pending.set(key, sent);
    }
    return pending;
  }

  /** 这几行没标记过被拒的改动，哪条分支上的都算，这一次被拒的也在内：{@link rowKeyOf} → 按变更号升序 */
  standingOn(rows: readonly RowRef[]): Promise<ReadonlyMap<string, readonly AiaoRxChange[]>> {
    return this.#changesOn(rows, [{ field: 'rejectedAt', operator: '=', value: null }]);
  }

  /** 这几行没撤销的变更里符合条件的，按变更号升序 */
  async #changesOn(rows: readonly RowRef[], rules: readonly object[]): Promise<Map<string, AiaoRxChange[]>> {
    const wanted = new Set(rows.map(rowKeyOf));
    const found = new Map<string, AiaoRxChange[]>();
    for (const chunk of chunksOf(rows)) {
      const ids = getAiaoRxChangeEntityIdQueryValues(chunk.map(({ id }) => id as AiaoRxEntityId));
      const changes = await this.#executor.getRepository(AiaoRxChange).find({
        where: {
          combinator: 'and',
          rules: [
            { field: 'entityId', operator: 'in', value: ids },
            { field: 'revertChangeId', operator: '=', value: null },
            ...rules
          ]
        },
        orderBy: [{ field: 'id', sort: 'asc' }]
      } as never);
      const byRow = Map.groupBy(changes, change =>
        rowKeyOf({ repository: repositoryKey(change), id: change.entityId })
      );
      for (const [key, sameRow] of byRow) if (wanted.has(key)) found.set(key, sameRow);
    }
    return found;
  }

  /** 每个仓库下一次推送从哪条变更之后挑起，见 {@link pushStartOf} */
  async #pushStarts(): Promise<ReadonlyMap<string, PushStart>> {
    const records = await this.#executor.getRepository(AiaoRxSync).find({
      where: { combinator: 'and', rules: [{ field: 'branchId', operator: 'in', value: [...this.#branchIds] }] }
    } as never);
    const starts = new Map<string, PushStart>();
    for (const [repository, sameRepository] of Map.groupBy(records, repositoryKey)) {
      const pushed = new Map(sameRepository.map(({ branchId, lastPushedChangeId }) => [branchId, lastPushedChangeId]));
      const [own, ...ancestors] = this.#branchIds.map(branchId => pushed.get(branchId) ?? null);
      starts.set(repository, pushStartOf(own, ancestors));
    }
    return starts;
  }
}
