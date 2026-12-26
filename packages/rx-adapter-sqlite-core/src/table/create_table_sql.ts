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

/** 加一个可空列：没有默认值，带列类型自带的取值检查；不带分号。 */
export const add_nullable_property_sql = (
  metadata: EntityMetadata,
  property: EntityPropertyMetadata,
  tableSet: WorktreeTableSet
): string => {
  const check = property_check_sql({ ...property, nullable: true } as EntityPropertyMetadata);
  return (
    `ALTER TABLE ${quote_sql_identifier(get_table_name_by_metadata(metadata, tableSet))} ADD COLUMN ` +
    `${quote_sql_identifier(property.columnName)} ${aiaoRxColumnTypeToSqliteType(property)}${check ? ` ${check}` : ''}`
  );
};

/**
 * 把一列补成可空列的语句：没有默认值，取值检查、外键引用与唯一索引和新建的表一样。
 *
 * @param adapter - 适配器实例
 * @param metadata - 实体元数据
 * @param columnName - 声明里的列名
 * @param tableSet - 补在哪一套业务表上
 * @returns 按顺序执行的语句，不带分号；给应用写进迁移
 */
export const add_nullable_column_statements = (
  adapter: AiaoRxAdapterSqliteBase,
  metadata: EntityMetadata,
  columnName: string,
  tableSet: WorktreeTableSet
): string[] => {
  const declaration = column_declaration(metadata, columnName);
  const index = column_unique_index_sql(metadata, declaration, tableSet)?.replace(/;$/, '');
  const withUniqueIndex = (sql: string): string[] => (index ? [sql, index] : [sql]);
  if (!('kind' in declaration)) return withUniqueIndex(add_nullable_property_sql(metadata, declaration, tableSet));
  const { type, references } = relation_target_sql(adapter, metadata, declaration, tableSet);
  const tableName = quote_sql_identifier(get_table_name_by_metadata(metadata, tableSet));
  return withUniqueIndex(
    `ALTER TABLE ${tableName} ADD COLUMN ${quote_sql_identifier(columnName)} ${type}${references}`
  );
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
 * @returns 一条语句，带分号；索引另见 {@link new_column_index_sql}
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
export interface DeclaredIndex {
  /** 物理名，不带引号 */
  readonly name: string;
  /** 用到的物理列名，按声明的先后 */
  readonly columns: readonly string[];
  readonly unique: boolean;
  /** 索引里是归一化之后的表达式，不是列本身：外键引用不了它 */
  readonly normalized: boolean;
  /** 单列唯一索引：字段、关系自己的 `unique`，或一对一关系 */
  readonly ofColumn: boolean;
  /** 带分号 */
  readonly create: string;
}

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
  return [
    ...declarations.flatMap(declaration => {
      const create = column_unique_index_sql(metadata, declaration, tableSet);
      if (!create) return [];
      const name = getTableColumnIndexName(metadata, declaration, tableSet);
      return [{ name, columns: [declaration.columnName], unique: true, normalized: false, ofColumn: true, create }];
    }),
    ...plainIndexesUsing(metadata, columns).map(index => ({
      name: get_entity_index_name(metadata, index.name, tableSet),
      columns: (index.properties?.length ? index.properties : [index.name]).map(
        field => getEntityColumnName(metadata, field) ?? field
      ),
      unique: index.unique === true,
      normalized: index.normalized === true,
      ofColumn: false,
      create: entity_index_sql(metadata, index, tableSet)
    }))
  ];
};

/**
 * 有了新列之后要建的索引：新列自己的唯一索引，以及用到新列的普通索引。
 *
 * @param metadata - 实体元数据
 * @param added - 平台刚补上的列
 * @param migrated - 应用迁移这一次补上的列；迁移可能照报错给的语句建过它的唯一索引，先删再建
 * @param tableSet - 建在哪一套业务表上
 *
 * @remarks
 * 普通索引同名的先删掉：库里那个可能是不含新列的旧定义。平台刚补上的列不会有自己的唯一索引，
 * 名字被占就是别的列在用（字段改过名），让它报错，不替应用删。
 */
export const new_column_index_sql = (
  metadata: EntityMetadata,
  added: readonly string[],
  migrated: readonly string[],
  tableSet: WorktreeTableSet
): string[] =>
  new_column_indexes(metadata, added, migrated, tableSet).flatMap(({ index, replaces }) =>
    replaces ? replace_index_sql(index) : [index.create]
  );

/**
 * 有了新列之后要建的索引，以及要不要先删掉同名的，见 {@link new_column_index_sql}。
 *
 * @param metadata - 实体元数据
 * @param added - 平台刚补上的列
 * @param migrated - 应用迁移这一次补上的列
 * @param tableSet - 建在哪一套业务表上
 */
export const new_column_indexes = (
  metadata: EntityMetadata,
  added: readonly string[],
  migrated: readonly string[],
  tableSet: WorktreeTableSet
): { readonly index: DeclaredIndex; readonly replaces: boolean }[] => {
  const uses = ({ columns }: DeclaredIndex, candidates: readonly string[]): boolean =>
    columns.some(column => candidates.includes(column));
  return declared_indexes(metadata, tableSet)
    .filter(index => uses(index, [...added, ...migrated]))
    .map(index => ({ index, replaces: !(index.ofColumn && uses(index, added)) }));
};

/**
 * 先删掉同名的索引，再按声明建；两条语句，都带分号。
 *
 * @param index - 实体声明的索引
 */
export const replace_index_sql = ({ name, create }: DeclaredIndex): string[] => [
  `DROP INDEX IF EXISTS ${quote_sql_identifier(name)};`,
  create
];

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
