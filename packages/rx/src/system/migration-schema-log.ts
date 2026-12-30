import { AiaoRxError } from '../AiaoRxError.js';
import { getEntityColumnName } from '../entity/entity-field.utils.js';
import type { EntityType } from '../entity/entity.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import { getEntityMetadata } from '../rx-utils.js';
import type { TransactionExecutor } from '../transaction/transaction-executor.interface.js';
import { declaredColumnNames, type EntityTableColumns } from './column-drift.js';
import { AiaoRxMigration } from './migration.js';
import type {
  ReferencedIndexBuild,
  ReferencedIndexDeclaration,
  ReferencedKey,
  UnindexedReason,
  UnindexedReference
} from './referenced-index.js';
import { isSystemEntity } from './system-entities.js';

/** 正在跑的迁移：每条迁移执行之前先在同一个事务里登记自己，最新的一条就是它。 */
const runningMigrationName = async (executor: TransactionExecutor): Promise<string> => {
  const [record] = await executor.getRepository(AiaoRxMigration).find({
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'id', sort: 'desc' }],
    limit: 1
  });
  return record.name;
};

/**
 * 迁移写的语句与表的结构对不上：名字已经被占、没有这一列、缺必填值。
 *
 * SQLite 系列与 PostgreSQL 的说法不同，两种都列。唯一冲突、取值检查、应用自己抛的错误都不在内。
 */
const STRUCTURE_MISMATCH =
  /already exists|already another table|duplicate column name|no such column|has no column named|column .* does not exist|not[ -]null constraint/i;

/** SQLite 写一张表时，发现引用它的表（第一个名字）的外键在它这里对不上。 */
const FOREIGN_KEY_MISMATCH = /foreign key mismatch - "([^"]+)" referencing/;

/** SQLite 写出了重复的值，点名的是表与列：`<表>.<列>, <表>.<列>`。 */
const SQLITE_UNIQUE_VIOLATION = /UNIQUE constraint failed: (.+)$/s;

/** PostgreSQL 写出了重复的值，点名的是索引。 */
const POSTGRES_UNIQUE_VIOLATION = /violates unique constraint "([^"]+)"/;

/** 建不了唯一索引的原因与办法，接在「引用了哪几列」后面。 */
const unindexedReasonText = (target: string, reason: UnindexedReason): string => {
  if (reason.kind === 'duplicated') {
    return (
      `这几列上还没有唯一索引，旧数据里又有 ${reason.groups} 组重复的值，建不上。` +
      `在迁移里先把重复的值改成不同的，或者删掉多余的行，再重新连接。`
    );
  }
  if (reason.kind === 'advanced') {
    return (
      `这几列上没有唯一索引。${target} 把它声明成了高级索引（写了 method 或 dialects），平台不给已有的表补建。` +
      `在迁移里自己建，名字用 ${reason.name}；或者声明成普通的唯一索引，再重新连接。`
    );
  }
  if (reason.kind === 'occupied') {
    return (
      `这几列上还没有唯一索引。库里已经有个同名的 ${reason.name}，是另外几列，又有别的外键正靠着它，换不掉。` +
      `给新的换一个名字；引用它的实体还在用的，原来的索引也要照旧声明。再重新连接。`
    );
  }
  return (
    `这几列上没有唯一索引，${target} 也没有声明外键用得上的唯一索引。` +
    `给它声明一个恰好由这几列组成的，不要用 normalized，再重新连接。`
  );
};

/** 平台在迁移途中给旧表补建的唯一索引，以及是哪条迁移里建的。 */
interface BuiltIndex extends ReferencedKey {
  readonly name: string;
  readonly migration: string;
}

const indexedText = ({ target, columns, name, migration }: BuiltIndex): string =>
  `迁移 ${migration} 里，平台建了复合外键引用 ${target.namespace}/${target.name} 的 ${columns.join('、')} 的表，` +
  `给这几列补建了唯一索引 ${name}。`;

/** SQLite 点名的是不是正好这张表的这几列。 */
const violatesColumns = (violated: string, { target, columns }: BuiltIndex): boolean => {
  const names = violated.split(', ');
  return (
    names.length === columns.length &&
    columns.every(column => names.includes(`${target.namespace}$${target.tableName}.${column}`))
  );
};

/** 数据库的原话。SQLite 系列的适配器把失败的语句放在前面（`… failed for SQL "<语句>": <原话>`），语句里的字不算。 */
const databaseReason = (message: string): string => message.slice(message.lastIndexOf('": ') + 1);

/** 报错里有没有点名这张表：PostgreSQL 的表名在引号里，SQLite 的前面带着命名空间。 */
const namesTable = (message: string, tableName: string): boolean =>
  message.includes(`"${tableName}"`) || message.split(/["'\s.:;,()]+/).some(word => word.endsWith(`$${tableName}`));

/** 外键列里有值、对端却没有那一行。 */
export interface DanglingReferences {
  /** 外键列所在的实体 */
  readonly metadata: EntityMetadata;
  /** 物理列名 */
  readonly column: string;
  /** 有几行 */
  readonly rows: number;
}

/** 迁移要加、要删的一列，那时按现在的表名还找不到表，什么也没做。 */
export interface SkippedColumn {
  readonly EntityType: EntityType;
  /** 物理列名 */
  readonly column: string;
  readonly method: 'addColumn' | 'dropColumn';
  /** 是哪条迁移 */
  readonly migration: string;
}

/** 平台在迁移途中建的一张表。 */
interface CreatedTable {
  /** 是哪条迁移建的 */
  readonly migration: string;
  /** 表改名之后也不变的标识，见 `StoredNames.tables` */
  readonly id: number | undefined;
}

const findEntity = (EntityTypes: readonly EntityType[], namespace: string, name: string): EntityType | undefined =>
  EntityTypes.find(EntityType => {
    const metadata = getEntityMetadata(EntityType);
    return metadata.namespace === namespace && metadata.name === name;
  });

/** 实体声明了这一列，表里也有。 */
const declaresColumn = ({ metadata, missing }: EntityTableColumns, column: string): boolean =>
  declaredColumnNames(metadata).includes(column) && !missing.includes(column);

const foreignKeyRelation = (metadata: EntityMetadata, column: string) =>
  Array.from(metadata.foreignKeyRelationMap.values()).find(
    relation => 'columnName' in relation && relation.columnName === column
  );

/**
 * 一次升级里，应用迁移经 `addColumn`、`dropColumn`、`ensureSchema` 动过哪些表与列，两种后端共用（US-045）。
 *
 * @remarks
 * 只比对迁移前后的列会漏掉两种情况：表在中途改了名，迁移之前按新名字读不到它；旧列改名让开之后又补了同名的列，
 * 前后看着都有。所以补过什么要当场记下来。每次升级用一个新的，重试时不沿用。
 */
export class MigrationSchemaLog {
  readonly #registered: readonly EntityType[];
  readonly #added = new Map<EntityType, Set<string>>();
  readonly #dropped = new Map<EntityType, Set<string>>();
  readonly #created = new Map<EntityType, CreatedTable>();
  readonly #indexed: BuiltIndex[] = [];
  #skipped: readonly SkippedColumn[] = [];

  /**
   * @param registered - 已注册的业务实体
   */
  constructor(registered: readonly EntityType[]) {
    this.#registered = registered;
  }

  /**
   * 迁移点名的实体，在这个实例上注册的是哪个类。
   *
   * @param EntityType - 迁移点名的实体
   * @returns 没有注册就是 `undefined`：实体后来停用了，它的表还在，旧迁移照样给它补列
   * @throws {@link AiaoRxError} 系统实体：它们的表由系统迁移负责
   */
  registeredEntity(EntityType: EntityType): EntityType | undefined {
    const { namespace, name } = getEntityMetadata(EntityType);
    if (isSystemEntity(EntityType)) throw new AiaoRxError(`${namespace}/${name} 是系统实体，应用的迁移不能改它的表`);
    return findEntity(this.#registered, namespace, name);
  }

  /**
   * 外键列引用的业务实体。
   *
   * @param metadata - 外键列所在的实体
   * @param column - 物理列名
   * @returns 引用的是系统实体时是 `undefined`，它的表早就建好了
   */
  referencedEntity(metadata: EntityMetadata, column: string): EntityType | undefined {
    const relation = foreignKeyRelation(metadata, column);
    return (
      relation && findEntity(this.#registered, relation.mappedNamespace ?? metadata.namespace, relation.mappedEntity)
    );
  }

  /**
   * 记下 `addColumn` 补上的一列。
   *
   * @param EntityType - 已注册的业务实体
   * @param column - 物理列名
   */
  columnAdded(EntityType: EntityType, column: string): void {
    this.#settleSkipped(EntityType, column);
    const columns = this.#added.get(EntityType) ?? new Set<string>();
    this.#added.set(EntityType, columns.add(column));
  }

  /**
   * 记下因为表还不存在而没有补、没有删的一列。
   *
   * @param executor - 迁移所在的事务，用来查是哪条迁移
   * @param EntityType - 已注册的业务实体
   * @param column - 物理列名
   * @param method - 迁移调用的是哪个方法
   */
  async columnSkipped(
    executor: TransactionExecutor,
    EntityType: EntityType,
    column: string,
    method: SkippedColumn['method']
  ): Promise<void> {
    const migration = await runningMigrationName(executor);
    this.#skipped = [...this.#skipped, { EntityType, column, method, migration }];
  }

  /**
   * 记下跑过 `dropColumn` 之后表里没有了的一列，本来就没有的也算；后来的迁移又加了同名的，它的索引照样要建。
   *
   * @param EntityType - 已注册的业务实体
   * @param column - 物理列名
   */
  columnDropped(EntityType: EntityType, column: string): void {
    this.#settleSkipped(EntityType, column);
    this.#added.get(EntityType)?.delete(column);
    const columns = this.#dropped.get(EntityType) ?? new Set<string>();
    this.#dropped.set(EntityType, columns.add(column));
  }

  /**
   * 被表名晃过去的列：迁移要加、要删它时按现在的表名找不到表，后来的迁移才把旧表改成这个名字，又没有再管它。
   *
   * @param existing - 迁移跑完之后已经有表的实体，与表的标识（见 `StoredNames.tables`）
   * @returns 平台途中建的表不算，它没有旧行；后来的迁移把它换成了改过名的旧表的，照样算。有没有丢东西还要看表里现在
   * 有没有这一列，由适配器去查
   */
  skippedColumns(existing: ReadonlyMap<EntityType, number | undefined>): SkippedColumn[] {
    return this.#skipped.filter(
      ({ EntityType }) => existing.has(EntityType) && !this.isCreatedTable(EntityType, existing.get(EntityType))
    );
  }

  /**
   * 记下平台在迁移途中建出来的表。
   *
   * @param executor - 迁移所在的事务，用来查是哪条迁移
   * @param tables - 刚建了表的实体，与表的标识（见 `StoredNames.tables`）
   */
  async tablesCreated(
    executor: TransactionExecutor,
    tables: ReadonlyMap<EntityType, number | undefined>
  ): Promise<void> {
    const migration = await runningMigrationName(executor);
    for (const [EntityType, id] of tables) this.#created.set(EntityType, { migration, id });
  }

  /**
   * 记下平台在迁移途中给旧表补建的唯一索引：之后的迁移与它冲突时，说明它是哪来的。
   *
   * @param build - 刚建的索引，名字是库里存的那个
   * @param executor - 迁移所在的事务，用来查是哪条迁移
   */
  async indexesBuilt(
    build: readonly ReferencedIndexBuild<ReferencedIndexDeclaration>[],
    executor: TransactionExecutor
  ): Promise<void> {
    if (build.length === 0) return;
    const migration = await runningMigrationName(executor);
    this.#indexed.push(...build.map(({ target, index: { name, columns } }) => ({ target, name, columns, migration })));
  }

  /**
   * 实体现在的这张表，是不是平台在迁移途中建的那一张；后来的迁移把它换成了改过名的旧表的，不是。
   *
   * @param EntityType - 已注册的业务实体
   * @param id - 表的标识（见 `StoredNames.tables`）
   */
  isCreatedTable(EntityType: EntityType, id: number | undefined): boolean {
    const created = this.#created.get(EntityType);
    return created !== undefined && created.id === id;
  }

  /** 平台在迁移途中建了表的实体。 */
  createdTables(): EntityType[] {
    return [...this.#created.keys()];
  }

  /**
   * 确认要建的表，它的复合外键引用的列在对端都有了。
   *
   * @param executor - 迁移所在的事务，用来查是哪条迁移
   * @param created - 马上要建表的实体
   * @param tables - 已有的表
   * @throws {@link AiaoRxError} 缺列：那一列由更晚的迁移补，或者要等全部迁移跑完才自动补
   */
  async assertReferencedColumns(
    executor: TransactionExecutor,
    created: readonly EntityMetadata[],
    tables: readonly EntityTableColumns[]
  ): Promise<void> {
    const problems = created.flatMap(({ namespace, name, foreignKeys = [] }) =>
      foreignKeys.flatMap(({ name: foreignKey, mappedNamespace, mappedEntity, mappedProperties }) => {
        const target = tables.find(
          ({ metadata }) => metadata.namespace === mappedNamespace && metadata.name === mappedEntity
        );
        const missing = mappedProperties
          .map(field => target && getEntityColumnName(target.metadata, field))
          .filter(column => column !== undefined && target?.missing.includes(column));
        if (missing.length === 0) return [];
        const targetName = `${mappedNamespace}/${mappedEntity}`;
        return [
          `${namespace}/${name} 的表：复合外键 ${foreignKey} 引用了 ${targetName} 的 ${missing.join('、')}，` +
            `旧表里还没有。先用 addColumn 给 ${targetName} 补上，再建这张表。`
        ];
      })
    );
    await this.#refuseTables(problems, executor);
  }

  /**
   * 确认要建的表，它的复合外键引用的旧列上都有唯一索引，或者能照声明建上。
   *
   * @param blocked - 建不了索引的；没有就是空数组
   * @param executor - 迁移所在的事务，用来查是哪条迁移；迁移都跑完了就不给
   * @throws {@link AiaoRxError} 旧数据有重复的值，实体没有声明唯一索引，或者声明的那个平台不能建
   */
  async assertReferencesIndexed(blocked: readonly UnindexedReference[], executor?: TransactionExecutor): Promise<void> {
    const problems = blocked.map(({ metadata, foreignKey, target, columns, reason }) => {
      const targetName = `${target.namespace}/${target.name}`;
      return (
        `${metadata.namespace}/${metadata.name} 的表：复合外键 ${foreignKey} 引用了 ${targetName} 的 ` +
        `${columns.join('、')}，${unindexedReasonText(targetName, reason)}`
      );
    });
    await this.#refuseTables(problems, executor);
  }

  /**
   * 跑应用迁移；失败的原因在平台途中建的表、索引上，或者在以前的版本留下的外键上时，补上来历与怎么改。
   *
   * @param migrate - 执行应用迁移
   * @throws {@link AiaoRxError} 失败的语句与平台途中建的表的结构对不上，外键引用的列还没有或者没有唯一索引，
   * 或者写出了平台途中建的唯一索引不许有的重复值；`cause` 是原来的错误。其余的原样抛出
   *
   * @remarks
   * 平台照实体现在的结构建表。后来的版本给它改过名的话，跳过几版直接升级时改名那条迁移会撞上这张表，
   * 而数据库只说名字重复，看不出是哪条迁移先建的。
   *
   * 要报错里看得出是哪张表才补得上。PostgreSQL 查询或改名一个不存在的列时只说列名，那种原样抛出。
   */
  async runMigrations(migrate: () => Promise<void>): Promise<void> {
    try {
      await migrate();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const explanation = this.#explainFailure(message);
      if (explanation === undefined) throw error;
      throw new AiaoRxError(`${message}\n${explanation}`, { cause: error });
    }
  }

  /**
   * `addColumn` 在这张表上补的、现在仍声明着又还在表里的列。
   *
   * @param EntityType - 已注册的业务实体
   * @param after - 表的现状
   */
  addedColumns(EntityType: EntityType, after: EntityTableColumns): string[] {
    const added = this.#added.get(EntityType) ?? new Set<string>();
    return declaredColumnNames(after.metadata).filter(column => added.has(column) && declaresColumn(after, column));
  }

  /**
   * 应用迁移这一次补上的列：`addColumn` 补的，加上迁移之前缺、或者途中 `dropColumn` 删过，现在有了的
   * （手写 `ALTER TABLE` 或改名得来）。
   *
   * @param EntityType - 已注册的业务实体
   * @param before - 迁移之前的现状；那时表还没建（或还叫别的名字）就是 `undefined`
   * @param after - 现状
   *
   * @remarks
   * 迁移只管加列，声明里要求的索引由平台补建。以前的升级就补上的列不在内：那时没建的唯一索引，
   * 旧数据可能早就不满足了。
   */
  migratedColumns(EntityType: EntityType, before: EntityTableColumns | undefined, after: EntityTableColumns): string[] {
    const absent = [...(before?.missing ?? []), ...(this.#dropped.get(EntityType) ?? [])];
    const appeared = absent.filter(column => declaresColumn(after, column));
    return [...new Set([...this.addedColumns(EntityType, after), ...appeared])];
  }

  /**
   * 确认没有哪条迁移的 `addColumn`、`dropColumn` 是被表名晃过去的。
   *
   * @param lost - {@link MigrationSchemaLog.skippedColumns} 里的，去掉要删而表里已经没有的
   * @throws {@link AiaoRxError} 有这样的列。不能等迁移跑完再替应用补、替应用删：同一条迁移里回填、搬走旧值的语句，
   * 那时也没找到表，多半跟着跳过了，这时再删就把旧值丢了
   */
  assertNothingLost(lost: readonly SkippedColumn[]): void {
    if (lost.length === 0) return;
    const items = lost.map(({ EntityType, column, method, migration }) => {
      const { namespace, name, tableName } = getEntityMetadata(EntityType);
      return `- 迁移 ${migration} 的 ${method}：${namespace}/${name}.${column}，那时还没有表 ${tableName}`;
    });
    throw new AiaoRxError(
      `有迁移的 addColumn、dropColumn 没找到表，后来的迁移才把表改成现在的名字。这些列没有在那时加上、删掉，` +
        `同一条迁移里回填、搬走旧值的语句也可能跟着跳过了，库停在升级之前：\n` +
        `${items.join('\n')}\n` +
        `addColumn、dropColumn 与 tableRef 用的是实体现在的表名。在这几条迁移的开头先把旧表改成现在的名字（旧表还在才改），后来改名的那条迁移也加上同样的检查，再重新连接。`
    );
  }

  /**
   * 确认补出来的外键列都引用得到对端的行。
   *
   * @param dangling - 引用不到的列；没有就是空数组
   * @throws {@link AiaoRxError} 有引用不到的行：迁移回填时这一列还是普通字段，后来才改成关系
   */
  assertReferencesExist(dangling: readonly DanglingReferences[]): void {
    if (dangling.length === 0) return;
    const items = dangling.map(({ metadata, column, rows }) => {
      const relation = foreignKeyRelation(metadata, column);
      const target = `${relation?.mappedNamespace ?? metadata.namespace}/${relation?.mappedEntity}`;
      return `- ${metadata.namespace}/${metadata.name}.${column}：有 ${rows} 行引用了 ${target} 里没有的行`;
    });
    throw new AiaoRxError(
      `迁移补上的外键列里有找不到对端的值，外键建不上，库停在升级之前：\n${items.join('\n')}\n` +
        `在迁移里先把被引用的行写好，或者把这些行的这一列改成空、把这些行删掉，再重新连接。`
    );
  }

  /** 这一列后来又加上、又删掉了：之前跳过的都不算数了。 */
  #settleSkipped(EntityType: EntityType, column: string): void {
    this.#skipped = this.#skipped.filter(skipped => skipped.EntityType !== EntityType || skipped.column !== column);
  }

  /** 有建不了的表就报错；还在跑迁移的话，点名是哪一条。 */
  async #refuseTables(problems: readonly string[], executor: TransactionExecutor | undefined): Promise<void> {
    if (problems.length === 0) return;
    const prefix = executor ? `迁移 ${await runningMigrationName(executor)} 建不了` : '建不了';
    throw new AiaoRxError(problems.map(problem => `${prefix} ${problem}`).join('\n'));
  }

  /** 迁移的失败与平台途中建的表有什么关系；没有关系就是 `undefined`。 */
  #explainFailure(message: string): string | undefined {
    const reason = databaseReason(message);
    const referencing = FOREIGN_KEY_MISMATCH.exec(reason)?.[1];
    if (referencing !== undefined) return this.#explainForeignKeyMismatch(referencing);
    if (STRUCTURE_MISMATCH.test(reason))
      return this.#explainStructureMismatch(message) ?? this.#explainExistingIndex(reason);
    return this.#explainUniqueViolation(reason);
  }

  /** 报错里点了名的、平台途中建的表。 */
  #createdTablesIn(message: string): { readonly metadata: EntityMetadata; readonly migration: string }[] {
    return [...this.#created]
      .map(([EntityType, { migration }]) => ({ metadata: getEntityMetadata(EntityType), migration }))
      .filter(({ metadata }) => namesTable(message, metadata.tableName));
  }

  /**
   * 途中补建的、叫这个名字的索引。
   *
   * PostgreSQL 的索引名每个命名空间各算各的，报错里又不带命名空间：别的命名空间里有同名的表，就分不出说的是哪一个。
   * SQLite 的索引名里写着命名空间，分得清。
   */
  #builtIndexNamed(name: string): BuiltIndex | undefined {
    return this.#indexed.find(
      ({ target, name: built }) =>
        built === name &&
        (name.includes(`${target.namespace}$`) ||
          !this.#registered
            .map(getEntityMetadata)
            .some(other => other.tableName === target.tableName && other.namespace !== target.namespace))
    );
  }

  #explainUniqueViolation(reason: string): string | undefined {
    const columns = SQLITE_UNIQUE_VIOLATION.exec(reason)?.[1];
    const name = POSTGRES_UNIQUE_VIOLATION.exec(reason)?.[1];
    const violated =
      columns === undefined ?
        name && this.#builtIndexNamed(name)
      : this.#indexed.find(index => violatesColumns(columns, index));
    if (!violated) return undefined;
    return `${indexedText(violated)}之后的迁移不能再写出重复的值，中途暂时重复也不行：直接改成最后各不相同的值，再重新连接。`;
  }

  #explainExistingIndex(reason: string): string | undefined {
    const [existing] = reason.split(/["\s]+/).flatMap(word => this.#builtIndexNamed(word) ?? []);
    if (!existing) return undefined;
    const { target } = existing;
    const advice =
      reason.includes('already exists') ? '再建同名的索引，要加上 IF NOT EXISTS' : (
        `删掉它用到的列，要先用 DROP INDEX IF EXISTS 删掉它；换完列再用 ensureSchema 点名引用 ${target.namespace}/${target.name} 的实体，索引会当场建回来`
      );
    return `${indexedText(existing)}之后的迁移${advice}。改好再重新连接。`;
  }

  #explainStructureMismatch(message: string): string | undefined {
    const items = this.#createdTablesIn(message).map(
      ({ metadata: { namespace, name, tableName }, migration }) =>
        `- 迁移 ${migration}：${namespace}/${name}（表 ${tableName}）`
    );
    if (items.length === 0) return undefined;
    return (
      `这次升级里，平台在迁移途中按实体现在的结构建过这张表：\n${items.join('\n')}\n` +
      `后来的版本改过这个实体的话，迁移会和它对不上。表改过名的，在上面这条迁移的开头先把旧表改成现在的名字` +
      `（旧表还在才改）；字段改过名的，改名之前先看新列在不在，已经在的就把旧列的值搬过去，再删掉旧列；` +
      `加过必填字段的，第一批数据改到 connect() 之后写。`
    );
  }

  /**
   * `addColumn` 补外键列时，SQLite 要先建对端的表；那张表自己的复合外键引用的列可能还没补上，或者早就有、唯一索引却建不上。
   *
   * 回填不能让应用跟着补列一起挪：已经跑过这条迁移的设备不会再跑它，后来那条里的回填一挪走，它们的值就没了。
   *
   * 不是这次建的，分不出是迁移刚删了索引，还是以前的版本没有查索引就建了表，两种都写。有重复的值时要先删掉那张表：
   * 外键还在，被引用的那几列一行也改不了。
   */
  #explainForeignKeyMismatch(referencing: string): string {
    const [created] = this.#createdTablesIn(`"${referencing}"`);
    if (!created) {
      return (
        `${referencing} 的复合外键引用的列上现在没有唯一索引，外键两头的表都写不了。\n` +
        `- 这条迁移刚删掉它的：不要删，直接把值改成最后各不相同的。\n` +
        `- 以前就没有的（0.0.32 及更早的版本建表时不查）：在这条迁移的开头用 CREATE UNIQUE INDEX IF NOT EXISTS 按声明的名字与列先建上。` +
        `库里有同名、列不同的，先用 DROP INDEX IF EXISTS 删掉它；它正被别的外键用着的不能删，给新的换一个名字。` +
        `有重复的值建不上，先查 ${referencing}：是空的就用 DROP TABLE 删掉，再改重复的值；还要用的表与索引，迁移跑完后平台会建好。` +
        `里面有数据的不要删。`
      );
    }
    const { metadata, migration } = created;
    const references = (metadata.foreignKeys ?? []).map(({ mappedNamespace, mappedEntity, mappedProperties }) => {
      const target = findEntity(this.#registered, mappedNamespace, mappedEntity);
      const columns = mappedProperties.map(
        field => (target && getEntityColumnName(getEntityMetadata(target), field)) ?? field
      );
      return `${mappedNamespace}/${mappedEntity} 的 ${columns.join('、')}`;
    });
    return (
      `迁移 ${migration} 里，平台建了 ${metadata.namespace}/${metadata.name} 的表。它的复合外键引用了 ${references.join('，')}，` +
      `那边的旧表里还缺其中的列，或者这几列上还没有唯一索引，补好之前，外键两头的表都写不了。\n` +
      `在迁移 ${migration} 的开头先补好：\n` +
      `- 缺列的，用 addColumn 补上，只补列。后来的迁移要给它们回填的，回填留在原处，但不看 addColumn 的返回值：` +
      `先用 ensureSchema 点名这个实体，再只填空着的行。\n` +
      `- 列都在的，先把重复的值改好；实体没有声明唯一索引的，声明一个恰好由这几列组成的；` +
      `声明里写了 method 或 dialects 的，平台不替旧表建，在迁移里自己建。\n` +
      `- 后来的迁移删掉过这个索引的，再写这几列之前，先用 ensureSchema 点名 ${metadata.namespace}/${metadata.name}，索引会当场建回来。`
    );
  }
}
