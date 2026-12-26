import { AiaoRxError } from '../AiaoRxError.js';
import type { EntityType } from '../entity/entity.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import { getEntityMetadata } from '../rx-utils.js';
import type { TransactionExecutor } from '../transaction/transaction-executor.interface.js';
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
  readonly #created = new Set<EntityType>();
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
   * @param EntityTypes - 刚建了表的实体
   */
  tablesCreated(EntityTypes: readonly EntityType[]): void {
    for (const EntityType of EntityTypes) this.#created.add(EntityType);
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
   * @throws {@link AiaoRxError} 补列时按现在的表名找不到表，后来的迁移才把旧表改成这个名字：这一列与它的回填都被跳过了
   */
  assertNothingLost(existing: ReadonlySet<EntityType>): void {
    const lost = this.#skipped.filter(({ EntityType }) => existing.has(EntityType) && !this.#created.has(EntityType));
    if (lost.length === 0) return;
    const items = lost.map(({ EntityType, column, migration }) => {
      const { namespace, name, tableName } = getEntityMetadata(EntityType);
      return `- 迁移 ${migration}：${namespace}/${name}.${column}，那时还没有表 ${tableName}`;
    });
    throw new AiaoRxError(
      `有迁移的 addColumn 没找到表，后来的迁移才把表改成现在的名字，这些列和它们的回填都被跳过了，库停在升级之前：\n` +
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
        `在迁移里先把被引用的行写好，或者把这些行的这一列改成空，再重新连接。`
    );
  }
}
