import {
  advancedIndexStatements,
  compileCheckConstraint,
  compileConditionalUniqueIndex,
  compileExclusionConstraint,
  conditionalUniqueIndexesOf,
  type EntityIndexMetadataOptions,
  EntityMetadata,
  type EntityPropertyMetadata,
  type EntityRelationMetadata,
  generatedColumnDefinitions,
  getEntityColumnName,
  isAdvancedIndex,
  isConditionalUniqueIndex,
  isCurrentTimestampDefault,
  plainIndexesUsing,
  PropertyType,
  type RebuildableIndex,
  RelationKind,
  type WorktreeTableSet
} from '@aiao/rx';
import { isFunction } from '@aiao/utils';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import {
  AiaoRxAdapterSqliteError,
  aiaoRxColumnTypeToSqliteType,
  get_sql_value,
  quote_sql_identifier,
  SQLITE_NOW_ISO_SQL,
  transformValueJsToSqlite
} from '../sqlite-core.utils.js';
import {
  get_entity_index_name,
  get_storage_object_name,
  get_table_name_by_metadata,
  getTableColumnIndexName
} from '../table-name-resolver.js';
import { exclusion_trigger_sql } from './exclusion_trigger_sql.js';

/**
 * 归一化索引列：`lower(COALESCE(CAST(列 AS TEXT), ''))`。
 *
 * @remarks
 * `COALESCE` 负责 NULL —— SQL 规定每个 NULL 互不相等，含 NULL 的行在普通 UNIQUE 下
 * **一行都拦不住**（树形实体的根节点 `parentId IS NULL` 正是这种情况）；
 * `lower()` 负责大小写，与树形 UI 的 `toLowerCase()` 同级重名判定同口径。
 * `CAST(… AS TEXT)` 让非文本列（整数排序值等）也能进同一个表达式。
 *
 * 每列各自包一层，索引仍是**多列元组**，不是拼接成一个字符串。
 *
 * @param quotedColumn - 已加引号的列名
 * @param normalized - 索引是否声明了 `normalized`
 * @returns 索引定义里该列对应的表达式
 */
const normalize_index_column = (quotedColumn: string, normalized: boolean | undefined): string =>
  normalized ? `lower(COALESCE(CAST(${quotedColumn} AS TEXT), ''))` : quotedColumn;

/** 归一化的一列，与 {@link normalize_index_column} 写出来的一样；列名总是带双引号。 */
const NORMALIZED_COLUMN = /lower\(COALESCE\(CAST\("((?:[^"]|"")*)" AS TEXT\), ''\)\)/g;

/**
 * 归一化的索引管的是哪几列：目录里只记着表达式，要从建索引的语句里认。
 *
 * @param sql - `sqlite_master` 里的建索引语句；给列、表改名时 SQLite 会改写里面的名字
 * @returns 按索引里的先后；不是整个索引都由平台的归一化列组成的，是 `undefined`
 */
export const normalized_index_columns = (sql: string): string[] | undefined => {
  const matches = [...sql.matchAll(NORMALIZED_COLUMN)];
  const list = matches.map(([expression]) => expression).join(', ');
  if (matches.length === 0 || !sql.endsWith(`(${list})`)) return undefined;
  return matches.map(([, column]) => column.replaceAll('""', '"'));
};

/**
 * 数一个唯一索引眼里有几组重复的值。
 *
 * @param tableName - 物理表名
 * @param columns - 索引里的物理列名
 * @param normalized - 归一化的：空值也算相同；不归一化的，带空值的行不算
 */
export const duplicate_groups_sql = (tableName: string, columns: readonly string[], normalized: boolean): string => {
  const keys = columns.map(column => normalize_index_column(quote_sql_identifier(column), normalized));
  const filled = normalized ? '' : `WHERE ${keys.map(key => `${key} IS NOT NULL`).join(' AND ')} `;
  return (
    `SELECT count(*) FROM (SELECT 1 FROM ${quote_sql_identifier(tableName)} ${filled}` +
    `GROUP BY ${keys.join(', ')} HAVING count(*) > 1)`
  );
};

/** 写进 DDL 的默认值；没有就是空串。 */
const property_default_sql = (property: EntityPropertyMetadata): string => {
  // UUID 主键需要在数据库端生成默认值
  if (property.type === PropertyType.uuid && property.primary) return ` DEFAULT (lower(hex(randomblob(16))))`;
  // 加密列不写 DEFAULT：DDL 里的默认值是明文，会原样进 sqlite_master 与库文件；缺省时库端补上的
  // 明文还解不开。单条 INSERT 在写入前按元数据补默认值、随整行封成信封（见 insert_sql）
  if (
    property.encrypted === true ||
    property.default === undefined ||
    isFunction(property.default) ||
    property.type === PropertyType.binary
  )
    return '';
  if (isCurrentTimestampDefault(property.default)) return ` DEFAULT(${SQLITE_NOW_ISO_SQL})`;
  const defaultValue = transformValueJsToSqlite(property.default, property);
  // 数字类型（INTEGER/REAL）不加引号
  const numeric =
    property.type === PropertyType.boolean ||
    property.type === PropertyType.integer ||
    property.type === PropertyType.number ||
    property.type === PropertyType.bigint;
  return ` DEFAULT ${numeric ? defaultValue : get_sql_value(defaultValue)}`;
};

/** 列类型自带的取值检查；没有就是 `undefined`。 */
const property_check_sql = (property: EntityPropertyMetadata): string | undefined => {
  if (property.encrypted === true) return undefined;
  const quotedColumn = quote_sql_identifier(property.columnName);
  switch (property.type) {
    case PropertyType.json:
    case PropertyType.keyValue:
    case PropertyType.stringArray:
    case PropertyType.numberArray:
      return `CHECK ( JSON_VALID(${quotedColumn})=1 )`;
    case PropertyType.boolean:
      return `CHECK (${quotedColumn} in(0,1))`;
    case PropertyType.enum: {
      if (!('enum' in property) || !property.enum || property.enum.length === 0) return undefined;
      const enumValues = property.enum.map(v => get_sql_value(String(v))).join(',');
      // 不能写成 `IN(...,null)`：值不在列表时 `IN` 遇 NULL 返回 NULL(unknown)，
      // 而 CHECK 约束对 NULL 是**放行**的 —— 整个约束会接受任意非法值。
      // 必须把可空性与取值域拆开判断（SQLC-006）
      return property.nullable ?
          `CHECK (${quotedColumn} IS NULL OR ${quotedColumn} IN(${enumValues}))`
        : `CHECK (${quotedColumn} in(${enumValues}))`;
    }
    default:
      return undefined;
  }
};

const property_column_sql = (property: EntityPropertyMetadata): string => {
  let columnSQL = `${quote_sql_identifier(property.columnName)} ${aiaoRxColumnTypeToSqliteType(property)}`;
  if (property.type === PropertyType.integer && property.primary) columnSQL += ' PRIMARY KEY AUTOINCREMENT';
  if (
    (property.type === PropertyType.uuid ||
      property.type === PropertyType.string ||
      property.type === PropertyType.bigint) &&
    property.primary
  )
    columnSQL += ' PRIMARY KEY';
  return `${columnSQL}${property_default_sql(property)}${property.nullable ? '' : ' NOT NULL'}`;
};

/** 外键落在本表上的关系。 */
type ForeignKeyRelation = Extract<EntityRelationMetadata, { kind: RelationKind.ONE_TO_ONE | RelationKind.MANY_TO_ONE }>;

const foreign_key_relations = (metadata: EntityMetadata): ForeignKeyRelation[] =>
  Array.from(metadata.relationMap.values()).filter(
    (relation): relation is ForeignKeyRelation =>
      relation.kind === RelationKind.ONE_TO_ONE || relation.kind === RelationKind.MANY_TO_ONE
  );

/** 外键列的类型与 `REFERENCES` 子句。 */
const relation_target_sql = (
  adapter: AiaoRxAdapterSqliteBase,
  metadata: EntityMetadata,
  relation: ForeignKeyRelation,
  tableSet: WorktreeTableSet
): { type: string; references: string } => {
  const mappedMetadata = adapter.rx.schemaManager.getEntityMetadata(relation.mappedEntity, relation.mappedNamespace);
  const idProperty = mappedMetadata?.propertyMap.get('id');
  if (!mappedMetadata || !idProperty) {
    throw new AiaoRxAdapterSqliteError(
      `关系 ${metadata.name}.${relation.name} 的映射实体 ${relation.mappedEntity} 缺少 id 属性元数据，无法确定外键列类型`
    );
  }
  const mappedTable = quote_sql_identifier(get_table_name_by_metadata(mappedMetadata, tableSet));
  let references = ` REFERENCES ${mappedTable}(${quote_sql_identifier(idProperty.columnName)})`;
  // 应用级联配置
  if (relation.onDelete) references += ` ON DELETE ${relation.onDelete}`;
  if (relation.onUpdate) references += ` ON UPDATE ${relation.onUpdate}`;
  return { type: aiaoRxColumnTypeToSqliteType(idProperty), references };
};

const relation_column_sql = (
  adapter: AiaoRxAdapterSqliteBase,
  metadata: EntityMetadata,
  relation: ForeignKeyRelation,
  tableSet: WorktreeTableSet
): string => {
  const { type, references } = relation_target_sql(adapter, metadata, relation, tableSet);
  let columnSQL = `${quote_sql_identifier(relation.columnName)} ${type}`;
  // SET NULL 约束时，字段必须允许为 NULL，否则 SQLite 置空会失败
  const mustBeNullable = relation.onDelete === 'SET NULL' || relation.onUpdate === 'SET NULL';
  if (!relation.nullable && !mustBeNullable) columnSQL += ' NOT NULL';
  // 一对多关系支持默认绑定
  if (relation.kind === RelationKind.MANY_TO_ONE) {
    const relDefault = (relation as { default?: unknown }).default;
    if (relDefault !== undefined && !isFunction(relDefault)) {
      // 不按外键列类型分数值/文本两支：外键默认值就是被引用表主键的标量形态，
      // 而 get_sql_value 对数字**返回数字本身**、只给字符串加引号，两支本就是同一个表达式。
      // 属性列那条路径（property_default_sql）确实要分支，因为它先过 transformValueJsToSqlite 再只对文本加引号
      columnSQL += ` DEFAULT ${String(get_sql_value(relDefault))}`;
    }
  }
  return columnSQL + references;
};

/** 唯一字段、唯一关系与一对一关系的单列唯一索引。 */
const column_unique_index_sql = (
  metadata: EntityMetadata,
  declaration: EntityPropertyMetadata | ForeignKeyRelation,
  tableSet: WorktreeTableSet
): string | undefined => {
  const unique = declaration.unique || ('kind' in declaration && declaration.kind === RelationKind.ONE_TO_ONE);
  if (!unique) return undefined;
  const indexName = quote_sql_identifier(getTableColumnIndexName(metadata, declaration, tableSet));
  const tableName = quote_sql_identifier(get_table_name_by_metadata(metadata, tableSet));
  return `CREATE UNIQUE INDEX ${indexName} on ${tableName}(${quote_sql_identifier(declaration.columnName)});`;
};

/** 物理列名对应的声明：外键列找关系，其余找属性。 */
const column_declaration = (
  metadata: EntityMetadata,
  columnName: string
): EntityPropertyMetadata | ForeignKeyRelation => {
  const declaration = [...foreign_key_relations(metadata), ...metadata.propertyMap.values()].find(
    candidate => candidate.columnName === columnName
  );
  if (!declaration) throw new AiaoRxAdapterSqliteError(`实体 ${metadata.name} 没有声明列 ${columnName}`);
  return declaration;
};

/**
 * 加一个可空列：带列类型自带的取值检查；不带分号。
 *
 * @param defaulted - 默认值取自哪个字段，旧行会一起得到它；不给就没有默认值
 */
export const add_nullable_property_sql = (
  metadata: EntityMetadata,
  property: EntityPropertyMetadata,
  tableSet: WorktreeTableSet,
  defaulted?: EntityPropertyMetadata
): string => {
  const check = property_check_sql({ ...property, nullable: true } as EntityPropertyMetadata);
  return (
    `ALTER TABLE ${quote_sql_identifier(get_table_name_by_metadata(metadata, tableSet))} ADD COLUMN ` +
    `${quote_sql_identifier(property.columnName)} ${aiaoRxColumnTypeToSqliteType(property)}${check ? ` ${check}` : ''}` +
    (defaulted ? property_default_sql(defaulted) : '')
  );
};

/**
 * 把一列加成可空列：没有默认值，取值检查与外键引用和新建的表一样；唯一索引不在内。
 *
 * @param adapter - 适配器实例
 * @param metadata - 实体元数据
 * @param columnName - 声明里的列名
 * @param tableSet - 补在哪一套业务表上
 * @returns 一条语句，不带分号
 */
export const add_nullable_column_sql = (
  adapter: AiaoRxAdapterSqliteBase,
  metadata: EntityMetadata,
  columnName: string,
  tableSet: WorktreeTableSet
): string => {
  const declaration = column_declaration(metadata, columnName);
  if (!('kind' in declaration)) return add_nullable_property_sql(metadata, declaration, tableSet);
  const { type, references } = relation_target_sql(adapter, metadata, declaration, tableSet);
  const tableName = quote_sql_identifier(get_table_name_by_metadata(metadata, tableSet));
  return `ALTER TABLE ${tableName} ADD COLUMN ${quote_sql_identifier(columnName)} ${type}${references}`;
};

/** 实体声明的一个普通索引（含组合索引）。 */
const entity_index_sql = (
  metadata: EntityMetadata,
  index: EntityIndexMetadataOptions,
  tableSet: WorktreeTableSet
): string => {
  const columns =
    index.properties
      ?.map(name =>
        normalize_index_column(quote_sql_identifier(getEntityColumnName(metadata, name) ?? name), index.normalized)
      )
      .join(', ') || quote_sql_identifier(index.name);
  const indexName = quote_sql_identifier(get_entity_index_name(metadata, index.name, tableSet));
  const tableName = quote_sql_identifier(get_table_name_by_metadata(metadata, tableSet));
  return `CREATE ${index.unique ? 'UNIQUE ' : ''}INDEX ${indexName} ON ${tableName}(${columns});`;
};

/**
 * 把一列按声明补进已有的表：默认值、非空、取值检查与外键引用都和新建的表一样。
 *
 * @param adapter - 适配器实例
 * @param metadata - 实体元数据
 * @param columnName - 声明里的列名；必须是能自动补的（核心的 `columnDriftReason` 说了算）
 * @param tableSet - 补在哪一套业务表上
 * @returns 一条语句，带分号；索引另见 {@link new_column_indexes}
 *
 * @remarks
 * 默认值是当前时刻的列补成没有默认值：SQLite 加列时不收这种表达式。新增时由写入侧补上（见 `insert_sql`）。
 */
export const add_column_sql = (
  adapter: AiaoRxAdapterSqliteBase,
  metadata: EntityMetadata,
  columnName: string,
  tableSet: WorktreeTableSet
): string => {
  const alter = `ALTER TABLE ${quote_sql_identifier(get_table_name_by_metadata(metadata, tableSet))} ADD COLUMN`;
  const declaration = column_declaration(metadata, columnName);
  if ('kind' in declaration) return `${alter} ${relation_column_sql(adapter, metadata, declaration, tableSet)};`;
  if (isCurrentTimestampDefault(declaration.default)) {
    return `${add_nullable_property_sql(metadata, declaration, tableSet)};`;
  }
  const check = property_check_sql(declaration);
  return `${alter} ${property_column_sql(declaration)}${check ? ` ${check}` : ''};`;
};

/** 实体声明的一个唯一索引或普通索引，以及怎么建它。 */
export type DeclaredIndex = RebuildableIndex;

/**
 * 实体声明的单列唯一索引与普通索引（含组合索引），给已有的表补建用。
 *
 * @param metadata - 实体元数据
 * @param tableSet - 建在哪一套业务表上
 *
 * @remarks
 * 条件唯一索引与高级索引不在内：它们是存储约束，已有的表上只查漂移，由迁移处理（US-030）。
 */
export const declared_indexes = (metadata: EntityMetadata, tableSet: WorktreeTableSet): DeclaredIndex[] => {
  const declarations = [...metadata.propertyMap.values(), ...foreign_key_relations(metadata)];
  const columns = declarations.map(({ columnName }) => columnName);
  const drop_sql = (name: string): string => `DROP INDEX IF EXISTS ${quote_sql_identifier(name)};`;
  return [
    ...declarations.flatMap((declaration): DeclaredIndex[] => {
      const create = column_unique_index_sql(metadata, declaration, tableSet);
      if (!create) return [];
      const name = getTableColumnIndexName(metadata, declaration, tableSet);
      const drop = drop_sql(name);
      return [
        { name, columns: [declaration.columnName], unique: true, normalized: false, ofColumn: true, drop, create }
      ];
    }),
    ...plainIndexesUsing(metadata, columns).map(index => ({
      name: get_entity_index_name(metadata, index.name, tableSet),
      columns: (index.properties?.length ? index.properties : [index.name]).map(
        field => getEntityColumnName(metadata, field) ?? field
      ),
      unique: index.unique === true,
      // 没写 `properties` 的，建出来是普通的索引，见 {@link entity_index_sql}
      normalized: index.normalized === true && index.properties !== undefined && index.properties.length > 0,
      ofColumn: false,
      drop: drop_sql(get_entity_index_name(metadata, index.name, tableSet)),
      create: entity_index_sql(metadata, index, tableSet)
    }))
  ];
};

/**
 * 有了新列之后要建的索引：新列自己的唯一索引，以及用到新列的普通索引。
 *
 * @param metadata - 实体元数据
 * @param columns - 平台或应用迁移这一次补上的列
 * @param tableSet - 建在哪一套业务表上
 */
export const new_column_indexes = (
  metadata: EntityMetadata,
  columns: readonly string[],
  tableSet: WorktreeTableSet
): DeclaredIndex[] =>
  declared_indexes(metadata, tableSet).filter(index => index.columns.some(column => columns.includes(column)));

/**
 * 创建表的列的 SQL（包含外键约束）
 * @param adapter
 * @param metadata
 * @returns
 */
const create_table_column_sql = (
  adapter: AiaoRxAdapterSqliteBase,
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet
) => {
  const tableName = get_table_name_by_metadata(metadata, tableSet);
  let runSQL = `CREATE TABLE ${quote_sql_identifier(tableName)} (`;
  const properties = Array.from(metadata.propertyMap.values());
  const relations = foreign_key_relations(metadata);
  const isSql = (sql: string | undefined): sql is string => sql !== undefined;
  const column_sql = [
    ...properties.map(property_column_sql),
    ...relations.map(relation => relation_column_sql(adapter, metadata, relation, tableSet))
  ];
  const column_check_sql = properties.map(property_check_sql).filter(isSql);
  const column_unique_sql = [...properties, ...relations]
    .map(declaration => column_unique_index_sql(metadata, declaration, tableSet))
    .filter(isSql);

  for (const foreignKey of metadata.foreignKeys ?? []) {
    const mappedMetadata = adapter.rx.schemaManager.getEntityMetadata(
      foreignKey.mappedEntity,
      foreignKey.mappedNamespace
    );
    if (!mappedMetadata) {
      throw new AiaoRxAdapterSqliteError(
        `实体 ${metadata.name} 的外键 ${foreignKey.name} 找不到引用实体 ${foreignKey.mappedEntity}`
      );
    }
    const columns = foreignKey.properties.map(property => {
      const column = getEntityColumnName(metadata, property);
      if (!column)
        throw new AiaoRxAdapterSqliteError(`实体 ${metadata.name} 的外键 ${foreignKey.name} 找不到字段 ${property}`);
      return quote_sql_identifier(column);
    });
    const mappedColumns = foreignKey.mappedProperties.map(property => {
      const column = getEntityColumnName(mappedMetadata, property);
      if (!column) {
        throw new AiaoRxAdapterSqliteError(
          `实体 ${metadata.name} 的外键 ${foreignKey.name} 找不到引用字段 ${foreignKey.mappedEntity}.${property}`
        );
      }
      return quote_sql_identifier(column);
    });
    let constraint = `CONSTRAINT ${quote_sql_identifier(foreignKey.name)} FOREIGN KEY (${columns.join(', ')}) REFERENCES ${quote_sql_identifier(get_table_name_by_metadata(mappedMetadata, tableSet))}(${mappedColumns.join(', ')})`;
    if (foreignKey.onDelete) constraint += ` ON DELETE ${foreignKey.onDelete}`;
    if (foreignKey.onUpdate) constraint += ` ON UPDATE ${foreignKey.onUpdate}`;
    column_check_sql.push(constraint);
  }

  // 声明式 CHECK（US-030 阶段 A）：读 checkMap（继承合并后的全集，含属性级语法糖），
  // 与 indexMap 同口径——`metadata.checks` 是「仅本类定义」语义，照它建表会静默丢掉
  // 全部继承的 CHECK。
  for (const check of metadata.checkMap.values()) {
    const { name, expression } = compileCheckConstraint(metadata, check);
    column_check_sql.push(`CONSTRAINT ${quote_sql_identifier(name)} CHECK (${expression})`);
  }

  const need_column_sql = [...column_sql, ...generatedColumnDefinitions(metadata, 'sqlite'), ...column_check_sql];
  if (need_column_sql.length) {
    runSQL += need_column_sql.map(sql => `\n${sql}`).join(',');
    runSQL += '\n);';
  } else {
    throw new AiaoRxAdapterSqliteError('columns is empty!');
  }

  // 添加 columns 里的唯一约束
  if (column_unique_sql.length) {
    runSQL += '\n' + column_unique_sql.join('\n');
  }

  // 添加实体定义的索引（包括组合索引）
  //
  // 读 `indexMap` 而不是 `metadata.indexes`：与同文件对属性的处理保持一致（列读的是
  // `propertyMap`）。`metadata.indexes` 是「仅本类定义」语义，父类索引只进 `indexMap`
  // （见 `metadata-transition.ts`），照 `indexes` 建表会**静默丢掉全部继承索引** ——
  // 查询照常能跑，只是退化成全表扫描，大数据集上才暴露。
  for (const index of metadata.indexMap?.values() ?? []) {
    // 带 where 的条件唯一索引是存储约束，走下方确定性命名的 uq_ 分支，不进 idx_
    if (isConditionalUniqueIndex(index) || isAdvancedIndex(metadata, index)) continue;
    runSQL += `\n${entity_index_sql(metadata, index, tableSet)}`;
  }

  runSQL +=
    '\n' +
    advancedIndexStatements(metadata, 'sqlite', quote_sql_identifier(tableName), name =>
      get_storage_object_name(name, metadata, tableSet)
    ).join('\n');

  // 条件唯一索引（US-030 阶段 B）：确定性名 uq_ + 部分索引 WHERE。读 indexMap（继承合并后的全集）。
  // 名字含 namespace 参与的定义哈希——SQLite 的索引名是库级的，跨 namespace 的同名表不撞名。
  for (const index of conditionalUniqueIndexesOf(metadata)) {
    const { name, columns, normalized, where } = compileConditionalUniqueIndex(metadata, index);
    const columnSql = columns.map(column => normalize_index_column(quote_sql_identifier(column), normalized));
    runSQL += `\nCREATE UNIQUE INDEX ${quote_sql_identifier(get_storage_object_name(name, metadata, tableSet))} ON ${quote_sql_identifier(tableName)}(${columnSql.join(', ')}) WHERE ${where};`;
  }

  // 区间排他（US-030 阶段 C）：SQLite 没有 EXCLUDE，每条落成插入 / 更新两个触发器。
  for (const exclusion of metadata.exclusionMap.values()) {
    runSQL += '\n' + exclusion_trigger_sql(metadata, compileExclusionConstraint(metadata, exclusion), tableSet);
  }

  return runSQL;
};

/**
 * 计算创建表的 sql
 * @param adapter 适配器实例
 * @param metadata 实体元数据
 * @param tableSet 建在哪一套业务表里
 */
export const create_table_sql = (
  adapter: AiaoRxAdapterSqliteBase,
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet
) => {
  return create_table_column_sql(adapter, metadata, tableSet);
};
