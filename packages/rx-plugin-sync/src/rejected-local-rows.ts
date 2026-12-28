/**
 * @fileoverview 在写回执的事务里读本机的行：一行引用谁、谁引用它，哪些还有没推上去的改动。
 *
 * @remarks
 * 业务表只有当前分支的一份。别的分支看到的行，是它加上切过去要落的增删改，见 {@link RejectedLocalRows.seenAfter}。
 */
import {
  AiaoRxChange,
  type AiaoRxEntityId,
  AiaoRxSync,
  type EntityMetadata,
  type EntityType,
  getAiaoRxChangeEntityIdQueryValues,
  getEntityColumnName,
  getEntityMetadata,
  getEntityStatus,
  parseAiaoRxChangeKey,
  PropertyType,
  quoteSqlIdentifier,
  repositoryKey,
  sqlStringLiteral,
  type SwitchVersionActions,
  type TransactionExecutor
} from '@aiao/rx';
import { type BranchReach, RowLog } from '@aiao/rx-plugin-history';
import { foreignKeysTo, REFERENCE_QUERY_CHUNK, type ReferencingForeignKey } from './bucket-cleanup-references.js';
import { buildDependencyGraph } from './dependency-graph.js';
import { compactPushEntries } from './push-entries.js';
import type { Row } from './push-unique-values.js';
import { isBeyondPushed, type PushedUpTo } from './push-watermark.js';

/** 本机的一行，不一定还在 */
export interface RowRef {
  readonly repository: string;
  readonly id: unknown;
}

/** 本机现有的一行 */
export interface LocalRow extends RowRef {
  readonly row: Row;
}

/** 照一条外键挂在别人下面的一行 */
export interface HangingRow extends LocalRow {
  readonly reference: ReferencingForeignKey;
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

function* chunksOf<T>(items: readonly T[], size: number = REFERENCE_QUERY_CHUNK): Generator<T[]> {
  for (let start = 0; start < items.length; start += size) yield items.slice(start, start + size);
}

/** 一次查询最多连着写几个 `LIKE`：SQLite 的表达式有层数上限 */
const LIKE_CHUNK = 200;

/** 日志里的 JSON 提到过这个主键，`LIKE` 的写法；两种库对反斜杠的解释不同，要转义的字符都写成通配 */
const mentionOf = (id: unknown): string =>
  `%${JSON.stringify(String(id))
    .slice(1, -1)
    .replace(/["\\%]/g, '_')}%`;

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

/** 每个字段的值都在给出的里面 */
type Wanted = Readonly<Record<string, readonly unknown[]>>;

type ReadRows = (repository: string, wanted: Wanted) => Promise<LocalRow[]>;

/** 切到另一条分支，这一行会变成什么样 */
interface SwitchedRow extends RowRef {
  /** 新建的是整行，修改的只有改了的字段，删掉的没有 */
  readonly patch?: Row;
  readonly isNew: boolean;
}

/** 仓库 → {@link rowKeyOf} → 会变的行 */
type SwitchedRows = ReadonlyMap<string, ReadonlyMap<string, SwitchedRow>>;

const switchedRowsOf = ({ deletes, updates, inserts }: SwitchVersionActions): SwitchedRows => {
  const switched = [
    ...[...deletes.keys()].map(key => ({ ...rowRefOf(key), isNew: false })),
    ...[...updates].map(([key, { patch }]) => ({ ...rowRefOf(key), patch: patch as Row, isNew: false })),
    ...[...inserts].map(([key, { patch }]) => ({ ...rowRefOf(key), patch: patch as Row, isNew: true }))
  ];
  return new Map(
    [...Map.groupBy(switched, ({ repository }) => repository)].map(([repository, rows]) => [
      repository,
      new Map(rows.map(row => [rowKeyOf(row), row]))
    ])
  );
};

/** 同一个值，业务表里与日志里的写法不同，按本机的类型比 */
export const comparableOf = (metadata: EntityMetadata, field: string, value: unknown): string | null => {
  const local = toLocalValue(metadata, field, value);
  if (local === null) return null;
  return local instanceof Date ? String(local.getTime()) : String(local);
};

/** 一行要不要。要找的值先编成集合：两边都有几千个时逐个比，写回执的事务要占着库好几秒 */
const wantedBy = (metadata: EntityMetadata, wanted: Wanted): ((row: Row) => boolean) => {
  const known = Object.entries(wanted).map(
    ([field, values]) => [field, new Set(values.map(value => comparableOf(metadata, field, value)))] as const
  );
  return row => known.every(([field, values]) => values.has(comparableOf(metadata, field, row[field])));
};

/**
 * 几列合起来的编号，外键两头的写法相同
 *
 * @param metadata - 这张表
 * @param row - 这一行
 * @param fields - 哪几列
 * @returns 有一列是空的就没有编号：谁也引用不到它，它也没有引用谁
 */
export const numberOf = (metadata: EntityMetadata, row: Row, fields: readonly string[]): string | undefined => {
  const values = fields.map(field => comparableOf(metadata, field, row[field]));
  return values.includes(null) ? undefined : JSON.stringify(values);
};

/** 写回执的事务里看到的本机的行 */
export class RejectedLocalRows {
  readonly #executor: TransactionExecutor;
  readonly #entities: ReadonlyMap<string, EntityType>;
  readonly #branchIds: readonly string[];
  readonly #pushable: ReadonlySet<string>;
  readonly #parents: ReadonlyMap<string, readonly { readonly to: string; readonly field: string }[]>;
  /** 仓库 → 引用它的与它引用的 */
  readonly #related = new Map<string, Set<string>>();
  readonly #switched: SwitchedRows;
  /** 仓库 → 切过去会改的那几行，改之前的样子；只读一次 */
  readonly #beforeSwitch = new Map<string, Promise<LocalRow[]>>();

  /**
   * @param executor - 写回执的事务
   * @param entities - 全部实体
   * @param branchIds - 当前分支及其全部祖先，当前分支在最前
   * @param pushable - 会推送的仓库；别的仓库的改动一直待推，等不到它们
   * @param switched - 看的是另一条分支时，切过去会变的行；缺省是当前分支
   */
  constructor(
    executor: TransactionExecutor,
    entities: readonly EntityType[],
    branchIds: readonly string[],
    pushable: ReadonlySet<string>,
    switched: SwitchedRows = new Map()
  ) {
    this.#executor = executor;
    this.#branchIds = branchIds;
    this.#pushable = pushable;
    this.#switched = switched;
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
    const relate = (from: string, to: string): void => {
      this.#related.set(from, (this.#related.get(from) ?? new Set()).add(to));
    };
    for (const [repository, { foreignKeys }] of graph) {
      for (const { to } of foreignKeys ?? []) {
        relate(repository, repositoryKey(to));
        relate(repositoryKey(to), repository);
      }
    }
  }

  /**
   * 照另一条分支的样子看
   *
   * @param actions - 从当前分支切过去要落的增删改
   */
  seenAfter(actions: SwitchVersionActions): RejectedLocalRows {
    const entities = [...this.#entities.values()];
    return new RejectedLocalRows(this.#executor, entities, this.#branchIds, this.#pushable, switchedRowsOf(actions));
  }

  /** 这几个仓库，连同它们引用的，和一层层引用着它们的：级联能走多远，就要看到多远 */
  withRelated(repositories: Iterable<string>): ReadonlySet<string> {
    const given = [...repositories];
    const referencing = new Set(given);
    // Set 一边遍历一边追加，走到没有新的下级为止
    for (const repository of referencing) {
      for (const reference of this.referencesTo(repository)) referencing.add(repositoryKey(reference.repository));
    }
    return new Set([...referencing, ...given.flatMap(repository => [...(this.#related.get(repository) ?? [])])]);
  }

  metadataOf(repository: string): EntityMetadata {
    return getEntityMetadata(this.#entities.get(repository)!);
  }

  /** 引用这个仓库的全部外键 */
  referencesTo(repository: string): ReferencingForeignKey[] {
    const { namespace, name: entity } = this.metadataOf(repository);
    return foreignKeysTo([...this.#entities.values()], { namespace, entity }, () => true);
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
  async find(repository: string, wanted: Wanted): Promise<LocalRow[]> {
    const switched = this.#switched.get(repository);
    if (!switched) return this.#read(repository, wanted);
    let before = this.#beforeSwitch.get(repository);
    if (!before) this.#beforeSwitch.set(repository, (before = this.#readUpdated(repository, switched, this.#read)));
    return this.#afterSwitch(repository, wanted, await this.#read(repository, wanted), await before);
  }

  /** 这几行里本机有的，见 {@link rowKeyOf} */
  async presentAmong(rows: readonly RowRef[]): Promise<ReadonlySet<string>> {
    const present = new Set<string>();
    for (const [repository, refs] of Map.groupBy(rows, row => row.repository)) {
      for (const row of await this.find(repository, { id: refs.map(({ id }) => id) })) present.add(rowKeyOf(row));
    }
    return present;
  }

  /**
   * 这几行现在的样子，照变更日志的写法：加密的字段是信封，不是明文
   *
   * @returns {@link rowKeyOf} → 那一行；没有的不在里面
   */
  async loggedFormOf(rows: readonly RowRef[]): Promise<ReadonlyMap<string, Row>> {
    const found = new Map<string, Row>();
    for (const [repository, refs] of Map.groupBy(rows, row => row.repository)) {
      const wanted = { id: refs.map(({ id }) => id) };
      const switched = this.#switched.get(repository) ?? new Map<string, SwitchedRow>();
      const asked = new Set(refs.map(rowKeyOf));
      const mine = new Map([...switched].filter(([key]) => asked.has(key)));
      const before = await this.#readUpdated(repository, mine, this.#readSealed);
      const stored = await this.#readSealed(repository, wanted);
      for (const each of this.#afterSwitch(repository, wanted, stored, before)) found.set(rowKeyOf(each), each.row);
    }
    return found;
  }

  /**
   * 引用着这几行的行，一行引用自己不算
   *
   * @param parents - 要查的行
   * @returns {@link rowKeyOf} → 引用它的行，几条外键都引用着的各算一次；没有的不在里面
   */
  async childrenOf(parents: readonly RowRef[]): Promise<ReadonlyMap<string, readonly HangingRow[]>> {
    const children = new Map<string, HangingRow[]>();
    const add = (parent: string, child: HangingRow): void => {
      const siblings = children.get(parent);
      if (siblings) siblings.push(child);
      else children.set(parent, [child]);
    };
    for (const [repository, refs] of Map.groupBy(parents, parent => parent.repository)) {
      const rows = await this.find(repository, { id: refs.map(({ id }) => id) });
      for (const reference of this.referencesTo(repository)) {
        for (const { child, parent } of await this.hangingOn(repository, rows, reference)) {
          if (rowKeyOf(parent) !== rowKeyOf(child)) add(rowKeyOf(parent), { ...child, reference });
        }
      }
    }
    return children;
  }

  /**
   * 照一条外键挂在这几行下面的行，连同它的上级
   *
   * @param repository - 上级那张表
   * @param parents - 上级，要找的是它们 `row` 里的编号
   * @param reference - 哪条外键
   */
  async hangingOn<T extends LocalRow>(
    repository: string,
    parents: readonly T[],
    { repository: from, properties, mappedProperties }: ReferencingForeignKey
  ): Promise<{ readonly child: LocalRow; readonly parent: T }[]> {
    const childRepository = repositoryKey(from);
    const hanging: { child: LocalRow; parent: T }[] = [];
    // 被引用的列有空值的，谁也引用不到
    const numbered = parents.filter(({ row }) => mappedProperties.every(property => row[property] != null));
    for (const chunk of chunksOf(numbered)) {
      const wanted = properties.map((property, index) => [
        property,
        chunk.map(({ row }) => row[mappedProperties[index]])
      ]);
      const byNumber = Map.groupBy(chunk, ({ row }) => numberOf(this.metadataOf(repository), row, mappedProperties));
      for (const child of await this.find(childRepository, Object.fromEntries(wanted))) {
        const holders = byNumber.get(numberOf(this.metadataOf(childRepository), child.row, properties)) ?? [];
        hanging.push(...holders.map(parent => ({ child, parent })));
      }
    }
    return hanging;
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
   * 这几行里，远端手里的这几列就是本机现在的值的：会推送，这条分支上最后一次写它们的改动也有回执
   *
   * @remarks
   * 别的分支上的改动不归这次推送，不能用 {@link pendingOn} 判；没写过它们的行，是拉来的。
   *
   * @param rows - 要查的行
   * @param fields - 哪几列
   * @param reach - 哪条分支
   * @returns 见 {@link rowKeyOf}
   */
  async remoteHeldAmong(
    rows: readonly RowRef[],
    fields: readonly string[],
    reach: BranchReach
  ): Promise<ReadonlySet<string>> {
    const pushable = rows.filter(({ repository }) => this.#pushable.has(repository));
    const logs = await this.logOf(pushable);
    const writes = ({ patch }: AiaoRxChange): boolean => fields.some(field => field in (patch ?? {}));
    const isHeld = (key: string): boolean => {
      const last = new RowLog(logs.get(key) ?? []).changesOn(reach).findLast(writes);
      return !last || last.remoteId != null;
    };
    return new Set(pushable.map(rowKeyOf).filter(isHeld));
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
    const pushedUpTo = await this.#pushedUpTo();
    const pending = new Map<string, AiaoRxChange[]>();
    for (const [key, changes] of unanswered) {
      const later = changes.filter(
        change => isBeyondPushed(change, pushedUpTo.get(repositoryKey(change))) && !refused.has(change.id)
      );
      const sent = [...Map.groupBy(later, ({ branchId }) => branchId!)]
        .flatMap(([branchId, sameBranch]) => compactPushEntries(branchId, sameBranch))
        .flatMap(({ sourceChanges }) => sourceChanges);
      if (sent.length > 0) pending.set(key, sent);
    }
    return pending;
  }

  /** 这几行没撤销的改动，哪条分支上的都算，被拒的也在内：{@link rowKeyOf} → 按变更号升序 */
  logOf(rows: readonly RowRef[]): Promise<ReadonlyMap<string, readonly AiaoRxChange[]>> {
    return this.#changesOn(rows, []);
  }

  /**
   * 日志里提到过这几行的子行
   *
   * @remarks
   * 拉取删掉、挪走的行不进日志，照日志看它们可能还挂在这几行下面。只按文字找，多出来的由调用方照外键再认。
   *
   * @param parents - 要查的行
   * @param after - 从哪条变更之后找起：引用一行的变更总在新建它之后
   * @returns 与 {@link logOf} 同形
   */
  async logUnder(parents: readonly RowRef[], after: number): Promise<ReadonlyMap<string, readonly AiaoRxChange[]>> {
    const children = new Map<string, RowRef>();
    for (const [repository, refs] of Map.groupBy(parents, parent => parent.repository)) {
      const names = this.#childrenNamesOf(repository);
      if (names.length === 0) continue;
      for (const { entityId, ...change } of await this.#changesNaming(names, refs, after)) {
        const child = { repository: repositoryKey(change), id: entityId };
        children.set(rowKeyOf(child), child);
      }
    }
    return this.logOf([...children.values()]);
  }

  /**
   * 一条变更之后，这几条分支上没撤销的变更
   *
   * @param after - 从哪条变更之后算起
   * @param branchIds - 哪几条分支
   * @param repositories - 哪几个仓库
   * @returns 按变更号升序
   */
  async changesAfter(
    after: number,
    branchIds: readonly string[],
    repositories: ReadonlySet<string>
  ): Promise<AiaoRxChange[]> {
    const names = new Set([...repositories].map(repository => this.metadataOf(repository).name));
    const changes = await this.#executor.getRepository(AiaoRxChange).find({
      where: {
        combinator: 'and',
        rules: [
          { field: 'id', operator: '>', value: after },
          { field: 'branchId', operator: 'in', value: [...branchIds] },
          { field: 'entity', operator: 'in', value: [...names] },
          { field: 'revertChangeId', operator: '=', value: null }
        ]
      },
      orderBy: [{ field: 'id', sort: 'asc' }]
    } as never);
    return changes.filter(change => repositories.has(repositoryKey(change)));
  }

  /** 切过去会改的那几行，改之前的样子 */
  readonly #readUpdated = async (
    repository: string,
    switched: ReadonlyMap<string, SwitchedRow>,
    read: ReadRows
  ): Promise<LocalRow[]> => {
    const id = [...switched.values()].filter(({ patch, isNew }) => patch && !isNew).map(row => row.id);
    return id.length === 0 ? [] : read(repository, { id });
  };

  /** 现有的行换成切过去之后的样子 */
  #afterSwitch(
    repository: string,
    wanted: Wanted,
    stored: readonly LocalRow[],
    updated: readonly LocalRow[]
  ): LocalRow[] {
    const switched = this.#switched.get(repository);
    if (!switched) return [...stored];
    const before = new Map(updated.map(local => [rowKeyOf(local), local.row]));
    const changed = [...switched].flatMap(([key, { id, patch, isNew }]) => {
      const row = isNew ? { id } : before.get(key);
      return patch && row ? [{ repository, id, row: { ...row, ...patch } }] : [];
    });
    const isWanted = wantedBy(this.metadataOf(repository), wanted);
    return [...stored.filter(local => !switched.has(rowKeyOf(local))), ...changed.filter(({ row }) => isWanted(row))];
  }

  /** 业务表里的行，加密的字段换成存着的信封 */
  readonly #readSealed: ReadRows = async (repository, wanted) => {
    const rows = await this.#read(repository, wanted);
    const metadata = this.metadataOf(repository);
    const fields = [...metadata.encryptedPropertyMap.keys()];
    if (fields.length === 0 || rows.length === 0) return rows;
    const columns = ['id', ...fields].map(field => quoteSqlIdentifier(getEntityColumnName(metadata, field)!));
    const table = this.#executor.tableRef(this.#entities.get(repository)!);
    const sealed = new Map<string, Row>();
    for (const chunk of chunksOf(rows)) {
      const ids = chunk.map(({ id }) => sqlStringLiteral(String(id))).join(', ');
      const sql = `SELECT ${columns.join(', ')} FROM ${table} WHERE ${columns[0]} IN (${ids})`;
      for (const [id, ...values] of (await this.#executor.query(sql)).rows) {
        sealed.set(String(id), Object.fromEntries(fields.map((field, index) => [field, values[index]])));
      }
    }
    return rows.map(local => ({ ...local, row: { ...local.row, ...sealed.get(String(local.id)) } }));
  };

  /** 业务表里的行 */
  readonly #read: ReadRows = async (repository, wanted) => {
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
  };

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

  /** 每个仓库在各条分支上推到哪条变更；没推过的不在里面 */
  async #pushedUpTo(): Promise<ReadonlyMap<string, PushedUpTo>> {
    const records = await this.#executor.getRepository(AiaoRxSync).find({
      where: { combinator: 'and', rules: [{ field: 'branchId', operator: 'in', value: [...this.#branchIds] }] }
    } as never);
    return new Map(
      [...Map.groupBy(records, repositoryKey)].map(([repository, sameRepository]) => [
        repository,
        new Map(sameRepository.map(({ branchId, lastPushedChangeId }) => [branchId, lastPushedChangeId ?? 0]))
      ])
    );
  }

  /** 引用这个仓库的实体名 */
  #childrenNamesOf(repository: string): string[] {
    return [...this.#parents]
      .filter(([, references]) => references.some(({ to }) => to === repository))
      .map(([child]) => this.metadataOf(child).name);
  }

  /** 这几个实体的变更里，写进去的值提到过这几行的 */
  async #changesNaming(entities: readonly string[], rows: readonly RowRef[], after: number): Promise<AiaoRxChange[]> {
    const names = entities.map(name => sqlStringLiteral(name)).join(', ');
    const table = this.#executor.tableRef(AiaoRxChange);
    const ids: unknown[] = [];
    for (const chunk of chunksOf(rows, LIKE_CHUNK)) {
      const mentioned = chunk.map(({ id }) => `CAST("patch" AS TEXT) LIKE ${sqlStringLiteral(mentionOf(id))}`);
      const sql =
        `SELECT "id" FROM ${table} WHERE "id" > ${after} AND "entity" IN (${names}) ` +
        `AND (${mentioned.join(' OR ')})`;
      for (const [id] of (await this.#executor.query(sql)).rows) ids.push(id);
    }
    const changes: AiaoRxChange[] = [];
    for (const value of chunksOf(ids)) {
      const where = { combinator: 'and', rules: [{ field: 'id', operator: 'in', value }] };
      changes.push(...(await this.#executor.getRepository(AiaoRxChange).find({ where } as never)));
    }
    return changes;
  }
}
