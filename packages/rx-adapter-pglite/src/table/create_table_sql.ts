import {
  advancedIndexStatements,
  compileCheckConstraint,
  compileConditionalUniqueIndex,
  compileExclusionConstraint,
  conditionalUniqueIndexesOf,
  EntityIndexMetadataOptions,
  EntityMetadata,
  EntityPropertyMetadata,
  EntityRelationManyToOneMetadata,
  EntityRelationMetadata,
  EnumProperty,
  exclusionRangeExpressionPG,
  generatedColumnDefinitions,
  getEntityColumnName,
  isAdvancedIndex,
  isConditionalUniqueIndex,
  plainIndexesUsing,
  PropertyType,
  RelationKind,
  UUIDProperty,
  WorktreeTableSet
} from '@aiao/rx';
import { isFunction, isString } from '@aiao/utils';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { isCurrentTimestampDefault } from '../entity/encrypted-defaults.js';
import {
  AiaoRxAdapterPGliteError,
  aiaoRxColumnTypeToPGliteType,
  aiaoRxColumnTypeToPGliteTypeIndexName,
  getSqlValue,
  getTableColumnIndexName,
  quoteIdentifier,
  quoteLiteral,
  transformValueJsToPGlite
} from '../pglite.utils.js';
import { getSchemaName, getTableNameByMetadata } from '../table-name-resolver.js';

const getPropertyDefaultSql = (property: EntityPropertyMetadata): string | undefined => {
  const defaultValue = property.default;
  if (isFunction(defaultValue) || property.type === PropertyType.binary) return undefined;

  if (isCurrentTimestampDefault(defaultValue)) return ' DEFAULT now()';

  const transformed = transformValueJsToPGlite(defaultValue, property);
  if (transformed === null) return ' DEFAULT NULL';
  if (property.type === PropertyType.json || property.type === PropertyType.keyValue) {
    if (!isString(transformed)) {
      throw new AiaoRxAdapterPGliteError(`Property "${property.name}" has an invalid JSON default value.`);
    }
    return ` DEFAULT ${getSqlValue(JSON.parse(transformed))}`;
  }
  if (property.type === PropertyType.stringArray || property.type === PropertyType.numberArray) {
    return ` DEFAULT ${getSqlValue(transformed)}`;
  }
  if (isString(transformed)) return ` DEFAULT ${quoteLiteral(transformed)}`;
  if (typeof transformed === 'boolean' || typeof transformed === 'number' || typeof transformed === 'bigint') {
    return ` DEFAULT ${String(transformed)}`;
  }
  throw new AiaoRxAdapterPGliteError(`Property "${property.name}" has an unsupported literal default value.`);
};

/** 列类型自带的取值检查；没有就是 `undefined`。加密列存的是密文，对不上明文清单。 */
const getPropertyCheckSql = (property: EntityPropertyMetadata): string | undefined => {
  if (property.type !== PropertyType.enum || property.encrypted === true) return undefined;
  const values = (property as unknown as EnumProperty).enum;
  if (!values || values.length === 0) return undefined;
  const enumValues = values.map(v => `'${String(v).replace(/'/g, "''")}'`).join(', ');
  return `CHECK ("${property.columnName}" IN (${enumValues}))`;
};

const getPropertyColumnSql = (property: EntityPropertyMetadata): string => {
  const pgType = aiaoRxColumnTypeToPGliteType(property);
  let columnSQL = `"${property.columnName}"`;
  if (!(property as UUIDProperty).primary) columnSQL += ` ${pgType}`;
  else if (property.type === PropertyType.integer) columnSQL += ' serial PRIMARY KEY';
  else columnSQL += ` ${pgType} PRIMARY KEY`;

  // 加密列不写 DEFAULT：DDL 里的默认值是明文，会原样进 pg catalog；缺省时库端补上的明文还解不开。
  // 缺省的加密列由写入侧在加密前按元数据补默认值、随整行封成信封（见 entity/encrypted-defaults 的 fillEncryptedDefaults）
  if (property.encrypted !== true && Reflect.get(property, 'default') !== undefined) {
    columnSQL += getPropertyDefaultSql(property) ?? '';
  }
  return property.nullable ? columnSQL : `${columnSQL} NOT NULL`;
};

/** 唯一字段的单列唯一索引；没有就是 `undefined`。 */
const getPropertyUniqueIndexSql = (
  metadata: EntityMetadata,
  property: EntityPropertyMetadata,
  tableName: string
): string | undefined => {
  if (!property.unique || (property as UUIDProperty).primary) return undefined;
  return `CREATE UNIQUE INDEX ${quoteIdentifier(getTableColumnIndexName(metadata, property))} on ${tableName} (${quoteIdentifier(property.columnName)} ${aiaoRxColumnTypeToPGliteTypeIndexName(property)});`;
};

const _create_table_column_sql = (metadata: EntityMetadata, tableSet: WorktreeTableSet) => {
  const tableName = getTableNameByMetadata(metadata, tableSet);
  let runSQL = `CREATE TABLE ${tableName} (`;
  const properties = Array.from(metadata.propertyMap.values());
  const isSql = (sql: string | undefined): sql is string => sql !== undefined;
  const column_sql = properties.map(getPropertyColumnSql);
  const column_check_sql = properties.map(getPropertyCheckSql).filter(isSql);
  const column_unique_sql = properties
    .map(property => getPropertyUniqueIndexSql(metadata, property, tableName))
    .filter(isSql);

  // 声明式 CHECK（US-030 阶段 A）：读 checkMap（继承合并后的全集，含属性级语法糖），
  // 与 indexMap 同口径——`metadata.checks` 是「仅本类定义」语义，照它建表会静默丢掉
  // 全部继承的 CHECK。
  for (const check of metadata.checkMap.values()) {
    const { name, expression } = compileCheckConstraint(metadata, check);
    column_check_sql.push(`CONSTRAINT ${quoteIdentifier(name)} CHECK (${expression})`);
  }
  const need_column_sql = [...column_sql, ...generatedColumnDefinitions(metadata, 'postgres'), ...column_check_sql];
  if (need_column_sql.length) {
    runSQL += need_column_sql.map(sql => `\n${sql}`).join(',');
    runSQL += '\n);';
  } else {
    throw new AiaoRxAdapterPGliteError('columns is empty!');
  }

  // 添加 columns 里的唯一约束
  if (column_unique_sql.length) {
    runSQL += '\n' + column_unique_sql.join('\n');
  }

  return runSQL;
};

/**
 * 归一化索引列：`lower(COALESCE(CAST(列 AS TEXT), ''))`。
 *
 * @remarks
 * 与 sqlite-core 侧同名函数同一口径 —— `COALESCE` 让含 NULL 的行重新可比
 * （SQL 规定每个 NULL 互不相等，普通 UNIQUE 对这些行一行都拦不住），
 * `lower()` 与树形 UI 的 `toLowerCase()` 同级重名判定对齐。
 *
 * 归一化后表达式的结果类型恒为 `text`，所以**不再**附加 bigint / binary 的 opclass：
 * 那些 opclass 属于原列类型，套在 text 表达式上是类型错误。
 */
const normalizeIndexColumn = (columnSql: string): string => `lower(COALESCE(CAST(${columnSql} AS TEXT), ''))`;

const getIndexColumnSql = (metadata: EntityMetadata, propertyName: string, normalized?: boolean): string => {
  const property = metadata.propertyMap.get(propertyName);
  if (!property) {
    const foreignKeyIndex = metadata.foreignKeyNames?.indexOf(propertyName) ?? -1;
    const columnName = foreignKeyIndex >= 0 ? metadata.foreignKeyColumnNames?.[foreignKeyIndex] : propertyName;
    const column = quoteIdentifier(columnName ?? propertyName);
    return normalized ? normalizeIndexColumn(column) : column;
  }
  const column = quoteIdentifier(property.columnName);
  if (normalized) return normalizeIndexColumn(column);
  if (property.type !== PropertyType.bigint && property.type !== PropertyType.binary) return column;
  return `${column} ${aiaoRxColumnTypeToPGliteTypeIndexName(property)}`;
};

/**
 * 实体声明的普通索引（含组合索引）的名字：`idx_<表名>_<索引名>`，未截短。
 *
 * @param metadata - 实体元数据（只读 `tableName`）
 * @param index - 索引声明（只读 `name`）
 * @returns 索引名；超过 63 字节时 PostgreSQL 建索引时会截短
 *
 * @remarks
 * 单独导出是为了让旧名升级与它的对照用例拿到与建表**同一个**拼法：系统表改名后，截短过的旧索引名要按这个拼法
 * 用现名重算（见 `system/legacy_system_names.ts` 的 `LEGACY_TRUNCATED_INDEX_RENAMES`）。
 */
export const entityIndexName = (
  metadata: Pick<EntityMetadata, 'tableName'>,
  index: { readonly name: string }
): string => `idx_${metadata.tableName}_${index.name}`;

/** 一个普通索引的建索引语句。 */
const getEntityIndexSql = (
  metadata: EntityMetadata,
  index: EntityIndexMetadataOptions,
  tableName: string,
  ifNotExists: boolean
): string => {
  const columns =
    index.properties?.map(prop => getIndexColumnSql(metadata, prop, index.normalized)).join(', ') ||
    getIndexColumnSql(metadata, index.name, index.normalized);
  const uniqueKeyword = index.unique ? 'UNIQUE ' : '';
  const existenceKeyword = ifNotExists ? 'IF NOT EXISTS ' : '';
  return `CREATE ${uniqueKeyword}INDEX ${existenceKeyword}${quoteIdentifier(entityIndexName(metadata, index))} ON ${tableName}(${columns});`;
};

/**
 * 实体声明的普通索引（含组合索引），`idx_` 前缀。
 *
 * @remarks
 * 带 `where` 的条件唯一索引不在这里：它是存储约束，只随建表创建（{@link create_table_conditional_unique_indexes_sql}），
 * 已有表上只走漂移检查——`reconcileEntityIndexes` 用本函数补建，补建不能替用户迁移悄悄加约束（US-030）。
 */
export const create_table_indexes_sql = (
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet,
  ifNotExists = false
): string => {
  let indexSql = '';
  const tableName = getTableNameByMetadata(metadata, tableSet);

  // 添加实体定义的索引（包括组合索引）
  if (metadata.indexMap && metadata.indexMap.size > 0) {
    metadata.indexMap.forEach(index => {
      if (isConditionalUniqueIndex(index) || isAdvancedIndex(metadata, index)) return;
      indexSql += `\n${getEntityIndexSql(metadata, index, tableName, ifNotExists)}`;
    });
  }
  return indexSql;
};

/**
 * 条件唯一索引（US-030 阶段 B）：确定性名 `uq_` + 部分索引 `WHERE`，只随建表创建。
 *
 * @remarks
 * 列表达式与 `idx_` 同一口径（{@link getIndexColumnSql}：外键列、`normalized`、bigint / binary 的
 * 运算符类）；`where` 是核心编译的只拼字面量的谓词，与 SQLite 侧同一条。
 */
export const create_table_conditional_unique_indexes_sql = (
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet
): string => {
  const tableName = getTableNameByMetadata(metadata, tableSet);
  let indexSql = '';
  for (const index of conditionalUniqueIndexesOf(metadata)) {
    const { name, where } = compileConditionalUniqueIndex(metadata, index);
    const columns = (index.properties?.length ? index.properties : [index.name])
      .map(prop => getIndexColumnSql(metadata, prop, index.normalized))
      .join(', ');
    indexSql += `\nCREATE UNIQUE INDEX ${quoteIdentifier(name)} ON ${tableName}(${columns}) WHERE ${where};`;
  }
  return indexSql;
};

/** 外键落在本表上的关系。 */
type ForeignKeyRelation = Extract<EntityRelationMetadata, { kind: RelationKind.ONE_TO_ONE | RelationKind.MANY_TO_ONE }>;

const getForeignKeyRelations = (metadata: EntityMetadata): ForeignKeyRelation[] =>
  Array.from(metadata.relationMap.values()).filter(
    (relation): relation is ForeignKeyRelation =>
      relation.kind === RelationKind.ONE_TO_ONE || relation.kind === RelationKind.MANY_TO_ONE
  );

/** 一个关系的外键列、外键约束与唯一索引，各一条语句。 */
interface RelationSql {
  /** 按声明加列：带非空与默认值 */
  readonly column: string;
  /** 加成可空列，没有默认值 */
  readonly nullableColumn: string;
  readonly constraint: string;
  readonly uniqueIndex?: string;
}

/** 关系的常量默认值，主要用于 AiaoRxChange 表；没有就是空串。 */
const getRelationDefaultSql = (relation: ForeignKeyRelation, primaryProperty: EntityPropertyMetadata): string => {
  if (relation.kind !== RelationKind.MANY_TO_ONE) return '';
  const relationDefault = (relation as EntityRelationManyToOneMetadata).default;
  if (relationDefault === undefined || isFunction(relationDefault)) return '';
  const defaultValue = transformValueJsToPGlite(relationDefault, primaryProperty);
  return ` DEFAULT ${typeof defaultValue === 'bigint' ? String(defaultValue) : quoteLiteral(String(defaultValue))}`;
};

const getRelationOnDeleteSql = (relation: ForeignKeyRelation): string => {
  if (relation.onDelete) return ` ON DELETE ${relation.onDelete}`;
  if (relation.kind !== RelationKind.MANY_TO_ONE) return '';
  return relation.nullable ? ' ON DELETE SET NULL' : ' ON DELETE CASCADE';
};

const getRelationSql = (
  adapter: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  relation: ForeignKeyRelation,
  tableSet: WorktreeTableSet
): RelationSql => {
  if (!relation.mappedEntity) {
    throw new AiaoRxAdapterPGliteError(`Relation '${relation.name}' is missing mapped entity metadata`);
  }
  const mappedMetadata = adapter.rx.schemaManager.getEntityMetadata(
    relation.mappedEntity,
    relation.mappedNamespace ?? metadata.namespace
  );
  if (!mappedMetadata) {
    throw new AiaoRxAdapterPGliteError(`Mapped entity metadata '${relation.mappedEntity}' not found`);
  }
  const primaryProperty = Array.from(mappedMetadata.propertyMap.values()).find(
    property => (property as UUIDProperty).primary
  );
  if (!primaryProperty) {
    throw new AiaoRxAdapterPGliteError(`Mapped entity '${relation.mappedEntity}' has no primary property`);
  }

  const { columnName } = relation;
  const tableName = getTableNameByMetadata(metadata, tableSet);
  const nullableColumn = `ALTER TABLE ${tableName} ADD COLUMN "${columnName}" ${aiaoRxColumnTypeToPGliteType(primaryProperty)}`;

  // 约束名取主表集那一份：外键约束名只在同一张表内唯一，影子表集原样沿用不会撞（US-314）。拿影子 schema 拼的话
  // 名字更长，63 字节截断提前落到表名中间，同一张中间表的两条外键会截成同一个名字
  const mainTableName = getTableNameByMetadata(metadata, WorktreeTableSet.MAIN);
  const fkName = `${mainTableName}_${columnName}_fk`.replace(/"/g, '');
  const mappedTableName = getTableNameByMetadata(mappedMetadata, tableSet);

  // 一对一关系需要唯一索引
  const unique = relation.unique || relation.kind === RelationKind.ONE_TO_ONE;
  const opclass =
    primaryProperty.type === PropertyType.bigint ? ` ${aiaoRxColumnTypeToPGliteTypeIndexName(primaryProperty)}` : '';
  return {
    column: `${nullableColumn}${relation.nullable ? '' : ' NOT NULL'}${getRelationDefaultSql(relation, primaryProperty)};`,
    nullableColumn: `${nullableColumn};`,
    constraint:
      `ALTER TABLE ${tableName} ADD CONSTRAINT "${fkName}" FOREIGN KEY ("${columnName}")` +
      ` REFERENCES ${mappedTableName}("${primaryProperty.columnName}")${getRelationOnDeleteSql(relation)}` +
      ` DEFERRABLE INITIALLY DEFERRED;`,
    ...(unique && {
      uniqueIndex: `CREATE UNIQUE INDEX "${getTableColumnIndexName(metadata, relation)}" ON ${tableName}("${columnName}"${opclass});`
    })
  };
};

/** 约束与索引由 `create_tables_statements` 挪到全部建表之后：外键指向的表这时可能还没建。 */
const _create_table_relations_sql = (
  adapter: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet
): string =>
  getForeignKeyRelations(metadata)
    .map(relation => getRelationSql(adapter, metadata, relation, tableSet))
    .flatMap(({ column, constraint, uniqueIndex }) => [column, constraint, ...(uniqueIndex ? [uniqueIndex] : [])])
    .map(sql => `\n${sql}`)
    .join('');

/** 物理列名对应的声明：外键列找关系，其余找属性。 */
const getColumnDeclaration = (
  metadata: EntityMetadata,
  columnName: string
): EntityPropertyMetadata | ForeignKeyRelation => {
  const declaration = [...getForeignKeyRelations(metadata), ...metadata.propertyMap.values()].find(
    candidate => candidate.columnName === columnName
  );
  if (!declaration) throw new AiaoRxAdapterPGliteError(`实体 ${metadata.name} 没有声明列 ${columnName}`);
  return declaration;
};

/** 加一个可空列：没有默认值，带列类型自带的取值检查；不带分号。 */
export const addNullablePropertySql = (
  metadata: EntityMetadata,
  property: EntityPropertyMetadata,
  tableSet: WorktreeTableSet
): string => {
  const check = getPropertyCheckSql(property);
  return (
    `ALTER TABLE ${getTableNameByMetadata(metadata, tableSet)} ADD COLUMN ` +
    `${quoteIdentifier(property.columnName)} ${aiaoRxColumnTypeToPGliteType(property)}${check ? ` ${check}` : ''}`
  );
};

/**
 * 把一列补成可空列的语句：没有默认值，取值检查、外键约束与唯一索引和新建的表一样。
 *
 * @param adapter - 适配器实例
 * @param metadata - 实体元数据
 * @param columnName - 声明里的列名
 * @param tableSet - 补在哪一套业务表上
 * @returns 按顺序执行的语句，不带分号；给应用写进迁移
 */
export const addNullableColumnStatements = (
  adapter: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  columnName: string,
  tableSet: WorktreeTableSet
): string[] => {
  const tableName = getTableNameByMetadata(metadata, tableSet);
  const statementsOf = (...statements: (string | undefined)[]): string[] =>
    statements.filter(sql => sql !== undefined).map(sql => sql.replace(/;$/, ''));

  const declaration = getColumnDeclaration(metadata, columnName);
  if ('kind' in declaration) {
    const { nullableColumn, constraint, uniqueIndex } = getRelationSql(adapter, metadata, declaration, tableSet);
    return statementsOf(nullableColumn, constraint, uniqueIndex);
  }
  return statementsOf(
    addNullablePropertySql(metadata, declaration, tableSet),
    getPropertyUniqueIndexSql(metadata, declaration, tableName)
  );
};

/** 按声明补一批列要执行的语句。 */
export interface AddedColumnStatements {
  /** 加列；排在建缺的表之前 */
  readonly columns: readonly string[];
  /** 外键约束；引用的表可能这一次才建，所以排在建表之后 */
  readonly foreignKeys: readonly string[];
}

/**
 * 把一批列按声明补进已有的表：默认值、非空、取值检查与外键约束都和新建的表一样。
 *
 * @param adapter - 适配器实例
 * @param metadata - 实体元数据
 * @param columnNames - 声明里的列名；必须是能自动补的（核心的 `columnDriftReason` 说了算）
 * @param tableSet - 补在哪一套业务表上
 * @returns 每条语句带分号；索引另见 {@link newColumnIndexStatements}
 */
export const addColumnStatements = (
  adapter: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  columnNames: readonly string[],
  tableSet: WorktreeTableSet
): AddedColumnStatements => {
  const tableName = getTableNameByMetadata(metadata, tableSet);
  const columns: string[] = [];
  const foreignKeys: string[] = [];
  for (const columnName of columnNames) {
    const declaration = getColumnDeclaration(metadata, columnName);
    if ('kind' in declaration) {
      const { column, constraint } = getRelationSql(adapter, metadata, declaration, tableSet);
      columns.push(column);
      foreignKeys.push(constraint);
      continue;
    }
    const check = getPropertyCheckSql(declaration);
    columns.push(
      `ALTER TABLE ${tableName} ADD COLUMN ${getPropertyColumnSql(declaration)}${check ? ` ${check}` : ''};`
    );
  }
  return { columns, foreignKeys };
};

/**
 * 有了新列之后要建的索引：新列自己的唯一索引，以及用到新列的普通索引。
 *
 * @param adapter - 适配器实例
 * @param metadata - 实体元数据
 * @param added - 平台刚补上的列
 * @param migrated - 应用迁移这一次补上的列；迁移可能照报错给的语句建过它的唯一索引，先删再建
 * @param tableSet - 建在哪一套业务表上
 * @returns 每条语句带分号
 *
 * @remarks
 * 排在建缺的表之前：新实体的复合外键可能引用这里的唯一索引，PostgreSQL 要求它先存在。
 *
 * 普通索引同名的先删掉：库里那个可能是不含新列的旧定义。平台刚补上的列不会有自己的唯一索引，
 * 名字被占就是别的列在用（字段改过名），让它报错，不替应用删。
 */
export const newColumnIndexStatements = (
  adapter: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  added: readonly string[],
  migrated: readonly string[],
  tableSet: WorktreeTableSet
): string[] => {
  const tableName = getTableNameByMetadata(metadata, tableSet);
  const schema = quoteIdentifier(getSchemaName(metadata, tableSet));
  const dropIndex = (name: string): string => `DROP INDEX IF EXISTS ${schema}.${quoteIdentifier(name)};`;
  const uniqueIndexes = [...added, ...migrated].map(columnName => {
    const declaration = getColumnDeclaration(metadata, columnName);
    return 'kind' in declaration ?
        getRelationSql(adapter, metadata, declaration, tableSet).uniqueIndex
      : getPropertyUniqueIndexSql(metadata, declaration, tableName);
  });
  return [
    ...migrated.map(column => dropIndex(getTableColumnIndexName(metadata, getColumnDeclaration(metadata, column)))),
    ...uniqueIndexes.filter(sql => sql !== undefined),
    ...plainIndexesUsing(metadata, [...added, ...migrated]).flatMap(index => [
      dropIndex(entityIndexName(metadata, index)),
      getEntityIndexSql(metadata, index, tableName, false)
    ])
  ];
};

const _create_table_foreign_keys_sql = (
  adapter: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  tableSet: WorktreeTableSet
): string => {
  let sql = '';
  const tableName = getTableNameByMetadata(metadata, tableSet);

  for (const foreignKey of metadata.foreignKeys ?? []) {
    const mappedMetadata = adapter.rx.schemaManager.getEntityMetadata(
      foreignKey.mappedEntity,
      foreignKey.mappedNamespace
    );
    if (!mappedMetadata) {
      throw new AiaoRxAdapterPGliteError(
        `实体 ${metadata.name} 的外键 ${foreignKey.name} 找不到引用实体 ${foreignKey.mappedEntity}`
      );
    }
    const columns = foreignKey.properties.map(property => {
      const column = getEntityColumnName(metadata, property);
      if (!column)
        throw new AiaoRxAdapterPGliteError(`实体 ${metadata.name} 的外键 ${foreignKey.name} 找不到字段 ${property}`);
      return quoteIdentifier(column);
    });
    const mappedColumns = foreignKey.mappedProperties.map(property => {
      const column = getEntityColumnName(mappedMetadata, property);
      if (!column) {
        throw new AiaoRxAdapterPGliteError(
          `实体 ${metadata.name} 的外键 ${foreignKey.name} 找不到引用字段 ${foreignKey.mappedEntity}.${property}`
        );
      }
      return quoteIdentifier(column);
    });
    const constraintName = `${metadata.tableName}_${foreignKey.name}_fk`;
    sql += `\nALTER TABLE ${tableName} ADD CONSTRAINT ${quoteIdentifier(constraintName)} FOREIGN KEY (${columns.join(', ')}) REFERENCES ${getTableNameByMetadata(mappedMetadata, tableSet)}(${mappedColumns.join(', ')})`;
    if (foreignKey.onDelete) sql += ` ON DELETE ${foreignKey.onDelete}`;
    if (foreignKey.onUpdate) sql += ` ON UPDATE ${foreignKey.onUpdate}`;
    sql += ' DEFERRABLE INITIALLY DEFERRED;';
  }

  return sql;
};

/**
 * 区间排他（US-030 阶段 C）：`EXCLUDE USING gist`，相等列的 `=` 靠 btree_gist（适配器 connect 时启用）。
 *
 * @remarks
 * 不写进 `CREATE TABLE`：相等列可以是关系外键，而关系列在建表之后才由 {@link _create_table_relations_sql}
 * 以 `ADD COLUMN` 加上。以 `ADD CONSTRAINT` 单列一条，`create_tables_statements` 把它与外键一起排到
 * 全部建表语句之后。区间维的表达式（含倒置区间映射成 'empty'）由核心给出，与 SQLite 触发器同一语义。
 */
const _create_table_exclusions_sql = (metadata: EntityMetadata, tableSet: WorktreeTableSet): string => {
  const tableName = getTableNameByMetadata(metadata, tableSet);
  let sql = '';
  for (const exclusion of metadata.exclusionMap.values()) {
    const { name, equal, ranges } = compileExclusionConstraint(metadata, exclusion);
    const elements = [
      ...equal.map(column => `${quoteIdentifier(column.column)} WITH =`),
      ...ranges.map(range => `${exclusionRangeExpressionPG(range)} WITH &&`)
    ];
    sql += `\nALTER TABLE ${tableName} ADD CONSTRAINT ${quoteIdentifier(name)} EXCLUDE USING gist (${elements.join(', ')});`;
  }
  return sql;
};

export default (adapter: AiaoRxAdapterPGlite, metadata: EntityMetadata, tableSet: WorktreeTableSet) => {
  let create_table_sql = '';
  create_table_sql += _create_table_column_sql(metadata, tableSet);
  create_table_sql += _create_table_relations_sql(adapter, metadata, tableSet);
  create_table_sql += _create_table_foreign_keys_sql(adapter, metadata, tableSet);
  create_table_sql += _create_table_exclusions_sql(metadata, tableSet);
  create_table_sql += create_table_indexes_sql(metadata, tableSet);
  create_table_sql +=
    '\n' + advancedIndexStatements(metadata, 'postgres', getTableNameByMetadata(metadata, tableSet)).join('\n');
  create_table_sql += create_table_conditional_unique_indexes_sql(metadata, tableSet);
  return create_table_sql;
};
