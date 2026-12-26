import { AiaoRxError } from '../AiaoRxError.js';
import { getEntityColumnName } from '../entity/entity-field.utils.js';
import type { EntityType } from '../entity/entity.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import type { EntityPropertyMetadata } from '../entity/property-types.interface.js';
import { getEntityMetadata } from '../rx-utils.js';
import type { MigrationColumn, TransactionExecutor } from '../transaction/transaction-executor.interface.js';
import { declaredColumnNames, type EntityTableColumns } from './column-drift.js';
import { AiaoRxMigration } from './migration.js';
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

/** 数据库的原话里有没有点名这张表：PostgreSQL 的表名在引号里，SQLite 的前面带着命名空间。 */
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

const findEntity = (EntityTypes: readonly EntityType[], namespace: string, name: string): EntityType | undefined =>
  EntityTypes.find(EntityType => {
    const metadata = getEntityMetadata(EntityType);
    return metadata.namespace === namespace && metadata.name === name;
  });

const foreignKeyRelation = (metadata: EntityMetadata, column: string) =>
  Array.from(metadata.foreignKeyRelationMap.values()).find(
    relation => 'columnName' in relation && relation.columnName === column
  );

/**
 * 一次升级里，应用迁移经 `addColumn`、`ensureSchema` 动过哪些表与列，两种后端共用（US-045）。
 *
 * @remarks
 * 只比对迁移前后的列会漏掉两种情况：表在中途改了名，迁移之前按新名字读不到它；旧列改名让开之后又补了同名的列，
 * 前后看着都有。所以补过什么要当场记下来。每次升级用一个新的，重试时不沿用。
 */
export class MigrationSchemaLog {
  readonly #registered: readonly EntityType[];
  readonly #added = new Map<EntityType, Set<string>>();
  /** 平台在迁移途中建的表，以及是哪条迁移建的 */
  readonly #created = new Map<EntityType, string>();
  /** 平台建的表里，迁移点过名的列 */
  readonly #named = new Map<EntityType, Set<string>>();
  readonly #skipped: { readonly EntityType: EntityType; readonly column: string; readonly migration: string }[] = [];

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
    const columns = this.#added.get(EntityType) ?? new Set<string>();
    this.#added.set(EntityType, columns.add(column));
  }

  /**
   * 记下因为表还不存在而没有补的一列。
   *
   * @param executor - 迁移所在的事务，用来查是哪条迁移
   * @param EntityType - 已注册的业务实体
   * @param column - 物理列名
   */
  async columnSkipped(executor: TransactionExecutor, EntityType: EntityType, column: string): Promise<void> {
    this.#skipped.push({ EntityType, column, migration: await runningMigrationName(executor) });
  }

  /**
   * 记下平台在迁移途中建出来的表。
   *
   * @param executor - 迁移所在的事务，用来查是哪条迁移
   * @param EntityTypes - 刚建了表的实体
   */
  async tablesCreated(executor: TransactionExecutor, EntityTypes: readonly EntityType[]): Promise<void> {
    const migration = await runningMigrationName(executor);
    for (const EntityType of EntityTypes) this.#created.set(EntityType, migration);
  }

  /**
   * `addColumn` 点名的列已经在了，它的回填是不是还没跑过。
   *
   * @param EntityType - 已注册的业务实体
   * @param column - 迁移里的列定义
   * @returns 表是这次升级里平台建的、这一列第一次被点名，就是 `true`
   *
   * @remarks
   * 平台照实体现在的结构建表，后来才加的列一开始就在里面，可前面的迁移写进去的行没有这一列的值。
   * 逐版升级的库在这里会补列、回填；跳过几版的也要回填，两条路的数据才一样。
   *
   * 字段后来换过类型的不算：旧迁移是按旧类型填的，填不进现在的列。
   */
  awaitsBackfill(EntityType: EntityType, column: MigrationColumn): boolean {
    if (!this.#created.has(EntityType) || this.#added.get(EntityType)?.has(column.name)) return false;
    const named = this.#named.get(EntityType) ?? new Set<string>();
    if (named.has(column.name)) return false;
    this.#named.set(EntityType, named.add(column.name));
    return this.#declaredType(getEntityMetadata(EntityType), column.name) === column.type;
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
    if (problems.length === 0) return;
    const migration = await runningMigrationName(executor);
    throw new AiaoRxError(problems.map(problem => `迁移 ${migration} 建不了 ${problem}`).join('\n'));
  }

  /**
   * 跑应用迁移；失败的原话里点名了平台途中建的表时，补上那张表是哪条迁移建的、怎么改。
   *
   * @param migrate - 执行应用迁移
   * @throws {@link AiaoRxError} 失败与平台途中建的表有关；`cause` 是原来的错误。其余的原样抛出
   *
   * @remarks
   * 平台照实体现在的结构建表。后来的版本给它改过名的话，跳过几版直接升级时改名那条迁移会撞上这张表，
   * 而数据库只说名字重复，看不出是哪条迁移先建的。
   */
  async runMigrations(migrate: () => Promise<void>): Promise<void> {
    try {
      await migrate();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const items = [...this.#created]
        .map(([EntityType, migration]) => ({ metadata: getEntityMetadata(EntityType), migration }))
        .filter(({ metadata }) => namesTable(message, metadata.tableName))
        .map(
          ({ metadata: { namespace, name, tableName }, migration }) =>
            `- 迁移 ${migration}：${namespace}/${name}（表 ${tableName}）`
        );
      if (items.length === 0) throw error;
      throw new AiaoRxError(
        `${message}\n这次升级里，平台在迁移途中按实体现在的结构建过这张表：\n${items.join('\n')}\n` +
          `后来的版本改过这个实体的话，迁移会和它对不上。表改过名的，在上面这条迁移的开头先把旧表改成现在的名字` +
          `（旧表还在才改）；字段改过名的，改名之前先看新列在不在，已经在的就把旧列的值搬过去，再删掉旧列；` +
          `加过必填字段的，第一批数据改到 connect() 之后写。`,
        { cause: error }
      );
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
    return declaredColumnNames(after.metadata).filter(column => added.has(column) && !after.missing.includes(column));
  }

  /**
   * 应用迁移这一次补上的列：`addColumn` 补的，加上迁移之前缺、现在有了的（手写 `ALTER TABLE` 或改名得来）。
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
    const appeared = (before?.missing ?? []).filter(column => !after.missing.includes(column));
    return [...new Set([...this.addedColumns(EntityType, after), ...appeared])];
  }

  /**
   * 确认没有哪条迁移的 `addColumn` 是被表名晃过去的。
   *
   * @param existing - 迁移跑完之后已经有表的实体
   * @throws {@link AiaoRxError} 补列时按现在的表名找不到表，后来的迁移才把旧表改成这个名字，又没有再补这一列
   */
  assertNothingLost(existing: ReadonlySet<EntityType>): void {
    const lost = this.#skipped
      .filter(({ EntityType }) => existing.has(EntityType) && !this.#created.has(EntityType))
      .filter(({ EntityType, column }) => !this.#added.get(EntityType)?.has(column));
    if (lost.length === 0) return;
    const items = lost.map(({ EntityType, column, migration }) => {
      const { namespace, name, tableName } = getEntityMetadata(EntityType);
      return `- 迁移 ${migration}：${namespace}/${name}.${column}，那时还没有表 ${tableName}`;
    });
    throw new AiaoRxError(
      `有迁移的 addColumn 没找到表，后来的迁移才把表改成现在的名字，这些列没有在那时补上，回填也跟着跳过了，库停在升级之前：\n` +
        `${items.join('\n')}\n` +
        `addColumn 与 tableRef 用的是实体现在的表名。在这几条迁移的开头先把旧表改成现在的名字（旧表还在才改），后来改名的那条迁移也加上同样的检查，再重新连接。`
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

  /** 一列在实体里声明的类型；外键列是对端主键的类型。 */
  #declaredType(metadata: EntityMetadata, column: string): EntityPropertyMetadata['type'] | undefined {
    const property = Array.from(metadata.propertyMap.values()).find(({ columnName }) => columnName === column);
    if (property) return property.type;
    const target = this.referencedEntity(metadata, column);
    return target && getEntityMetadata(target).propertyMap.get('id')?.type;
  }
}
