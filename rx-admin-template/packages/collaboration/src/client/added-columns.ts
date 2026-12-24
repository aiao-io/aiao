/**
 * 旧的本机副本补上新列（ADMIN-US-292）。
 *
 * 应用给已有的实体加了可空字段之后，平台打开旧副本时只补缺的表（`AiaoRx.#ensureEntityTables`），不补缺的列，而变更触发器按新的
 * 实体定义生成：这个实体的新增、修改、删除与导入都会以「没有这一列」失败。这里给出一条接入方迁移，由 `teamDatabaseOptions()`
 * 带上，在平台补表与重建触发器之前把缺的列加好。
 *
 * 列的写法与 `rx-adapter-sqlite-core` 新建表时逐项相同（`create_table_sql.ts`），`added-columns.spec.ts` 逐列核对升级上来的与新建的
 * 副本。只认提交通道放得下的字段类型（见 `channel-entities.ts`）与 SQLite 系的本地适配器，工作台副本没有别的。
 */
import {
  AiaoRxMigration,
  getEntityMetadata,
  PropertyType,
  quoteSqlIdentifier,
  RelationKind,
  sqlStringLiteral,
  type AiaoRxOptions,
  type EntityMetadata,
  type EntityPropertyMetadata,
  type EntityRelationMetadata,
  type EntityType,
  type TransactionExecutor
} from '@aiao/rx';
import { shortHash } from './short-hash.js';

/** 一列：列名、`ADD COLUMN` 里跟在列名后面的部分，以及唯一索引用的声明名。 */
interface ColumnPlan {
  readonly name: string;
  /** 取值类型与约束；外键指向的表要等事务里才知道物理名，所以是函数 */
  readonly definition: (executor: TransactionExecutor) => string;
  /** 声明了唯一时，唯一索引名里的属性名或关联名 */
  readonly uniqueName?: string;
  /** 参与全文搜索 */
  readonly searchable: boolean;
}

/** 一个实体的表与它该有的列。 */
interface TablePlan {
  readonly entity: EntityType;
  readonly columns: readonly ColumnPlan[];
}

/** 单值关联：外键列在本实体的表上。 */
type SingleRelation = Extract<EntityRelationMetadata, { kind: RelationKind.ONE_TO_ONE | RelationKind.MANY_TO_ONE }>;

type Migration = NonNullable<AiaoRxOptions['migrations']>[number];

/** 提交通道放得下的字段类型在 SQLite 里的列类型。 */
const columnTypes: Readonly<Partial<Record<PropertyType, string>>> = {
  [PropertyType.string]: 'TEXT',
  [PropertyType.enum]: 'TEXT',
  [PropertyType.uuid]: 'TEXT',
  [PropertyType.date]: 'TEXT',
  [PropertyType.number]: 'REAL',
  [PropertyType.integer]: 'INTEGER',
  [PropertyType.boolean]: 'INTEGER'
};

function columnType(entity: string, property: EntityPropertyMetadata): string {
  const type = columnTypes[property.type];
  if (type === undefined || property.encrypted === true)
    throw new Error(
      `${entity}.${property.name}: a "${property.type}" column cannot be added to an existing workbench copy`
    );
  return type;
}

/** 取值域约束：布尔与枚举。补出来的列总是可空的，枚举因此写成「为空或在取值里」。 */
function columnCheck(property: EntityPropertyMetadata, column: string): string {
  if (property.type === PropertyType.boolean) return ` CHECK (${column} in(0,1))`;
  const values = 'enum' in property ? (property.enum ?? []) : [];
  if (property.type !== PropertyType.enum || values.length === 0) return '';
  const list = values.map(value => sqlStringLiteral(String(value))).join(',');
  return ` CHECK (${column} IS NULL OR ${column} IN(${list}))`;
}

function propertyColumn(metadata: EntityMetadata, property: EntityPropertyMetadata): ColumnPlan {
  const name = property.columnName;
  return {
    name,
    definition: () => `${columnType(metadata.name, property)}${columnCheck(property, quoteSqlIdentifier(name))}`,
    ...(property.unique ? { uniqueName: property.name } : {}),
    searchable: 'searchable' in property && property.searchable === true
  };
}

function relationColumn(
  metadata: EntityMetadata,
  relation: SingleRelation,
  entities: readonly EntityType[]
): ColumnPlan {
  const namespace = relation.mappedNamespace ?? metadata.namespace;
  const target = entities.find(entity => {
    const mapped = getEntityMetadata(entity);
    return mapped.name === relation.mappedEntity && mapped.namespace === namespace;
  });
  const id = target && getEntityMetadata(target).propertyMap.get('id');
  if (!target || !id)
    throw new Error(`${metadata.name}.${relation.name}: "${namespace}/${relation.mappedEntity}" is not registered`);
  const cascade = [
    relation.onDelete ? ` ON DELETE ${relation.onDelete}` : '',
    relation.onUpdate ? ` ON UPDATE ${relation.onUpdate}` : ''
  ].join('');
  return {
    name: relation.columnName,
    definition: executor =>
      `${columnType(relation.mappedEntity, id)} REFERENCES ${executor.tableRef(target)}(${quoteSqlIdentifier(id.columnName)})${cascade}`,
    ...(relation.unique || relation.kind === RelationKind.ONE_TO_ONE ? { uniqueName: relation.name } : {}),
    searchable: false
  };
}

const isSingle = (relation: EntityRelationMetadata): relation is SingleRelation =>
  relation.kind === RelationKind.ONE_TO_ONE || relation.kind === RelationKind.MANY_TO_ONE;

function tablePlan(entity: EntityType, entities: readonly EntityType[]): TablePlan {
  const metadata = getEntityMetadata(entity);
  return {
    entity,
    columns: [
      ...[...metadata.propertyMap.values()].map(property => propertyColumn(metadata, property)),
      ...[...metadata.relationMap.values()]
        .filter(isSingle)
        .map(relation => relationColumn(metadata, relation, entities))
    ]
  };
}

/**
 * 拆掉一张表的全文索引与它的安装记录，由搜索插件在这次连接里按新的字段重建并回填。
 *
 * @remarks
 * `@aiao/rx-plugin-search` 把索引了哪些字段写进安装记录的名字，与实体此刻的声明不同就拒绝安装（`SearchSchemaMismatchError`，要接入方
 * 自己迁移）。不拆的话这台设备的搜索一直不可用，直到重建副本。对象与记录的名字是那个插件的约定，`added-columns.browser.spec.ts`
 * 用真的插件核对；没装过搜索的副本里它们都不存在，什么都不会发生。
 */
async function dropSearchIndex(executor: TransactionExecutor, table: string): Promise<void> {
  const index = `_fts_${table}`;
  for (const trigger of ['_ai', '_ad', '_au'])
    await executor.query(`DROP TRIGGER IF EXISTS ${quoteSqlIdentifier(index + trigger)}`);
  await executor.query(`DROP TABLE IF EXISTS ${quoteSqlIdentifier(index)}`);
  const installed = sqlStringLiteral(`fts5__${table}__v`);
  await executor.query(
    `DELETE FROM ${executor.tableRef(AiaoRxMigration)} WHERE substr(name, 1, length(${installed})) = ${installed}`
  );
}

/** 给一张已有的表补上缺的列；表还不存在（新增的实体）时什么都不做，由平台随后按新定义建出来。 */
async function addMissingColumns(executor: TransactionExecutor, { entity, columns }: TablePlan): Promise<void> {
  const table = executor.tableRef(entity);
  const { rows } = await executor.query(`PRAGMA table_info(${table})`);
  if (rows.length === 0) return;
  const physical = table.slice(1, -1);
  const existing = new Set(rows.map(row => String(row[1])));
  const missing = columns.filter(({ name }) => !existing.has(name));
  for (const column of missing) {
    const name = quoteSqlIdentifier(column.name);
    await executor.query(`ALTER TABLE ${table} ADD COLUMN ${name} ${column.definition(executor)}`);
    if (column.uniqueName === undefined) continue;
    const index = quoteSqlIdentifier(`idx_${physical}_${column.uniqueName}`);
    await executor.query(`CREATE UNIQUE INDEX ${index} ON ${table}(${name})`);
  }
  if (missing.some(({ searchable }) => searchable)) await dropSearchIndex(executor, physical);
}

/**
 * 给旧的本机副本补上注册清单里有、表里没有的列。
 *
 * @remarks
 * 补出来的列一律可空、没有默认值，已有记录的新字段为空：与主干上加字段之前的记录相同。字段在这台设备打开之前又被收紧成必填的，
 * 也照这样补，已有记录的值由之后的拉取填上。
 *
 * 迁移按名字只跑一次，名字因此带上全部列的散列：列变了就是新的一条，每一版应用第一次打开旧副本时跑一遍，缺什么补什么；新建的副本
 * 由平台记成已经跑过。它在平台的引导事务里执行，失败时整批回滚，副本保持原样。
 *
 * @param entities - 交给 `AiaoRxOptions.entities` 的实体（克隆之后的那一份）
 * @returns 一条接入方迁移
 */
export function addedColumnsMigration(entities: readonly EntityType[]): Migration {
  const tables = entities.map(entity => tablePlan(entity, entities));
  const shape = tables.map(({ entity, columns }) => {
    const { namespace, name } = getEntityMetadata(entity);
    return [namespace, name, columns.map(column => column.name)];
  });
  return {
    name: `admin-added-columns-${shortHash(JSON.stringify(shape))}`,
    up: async executor => {
      for (const table of tables) await addMissingColumns(executor, table);
    },
    // 补出来的列留着无害，平台目前也不调用 down()
    down: async () => undefined
  };
}
