import { assertOptionalNonNegativeSafeInteger, EntityMetadata, EntityRelationManyToOneMetadata } from '@aiao/rx';
import type { FindTreeOptions } from '@aiao/rx-plugin-tree';
import type { SetOptional } from 'type-fest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { quoteIdentifier } from '../pglite.utils.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';
import type { FieldAlias } from './json_accessor.js';
import { buildRuleGroupPG, GenerateSqlResult, metadata_resolver } from './query_sql.js';
import { validateEncryptedQuery } from './validate-encrypted-query.js';

/**
 * 递归 CTE 的失控保护上限。
 *
 * @remarks
 * 不传 `FindTreeOptions.level` 时默认不限深度，而 `WITH RECURSIVE … UNION ALL` 没有
 * 天然的终止条件（换 `UNION` 也不行：CTE 选了层级列，同一节点在不同层不算重复行）。
 * 脏数据把 `parentId` 连成环时，少了这道闸门数据库会一直递归下去 —— 在浏览器里
 * 这是不可中断的挂死。所以这是**适配器内部**的兜底常量，不是用户可配的查询深度：
 * 正常树触不到，触到即说明数据有环。
 */
const TREE_RECURSION_MAX_DEPTH = 1000;

interface TreeOptions extends SetOptional<FindTreeOptions, 'entityId'> {
  /**
   * 是否是查询数量
   */
  isCount?: boolean;

  /**
   * 查询子孙节点
   */
  isFindDescendants?: boolean;

  /**
   * 是否查询子节点
   * 计算属性
   */
  hasChildren?: boolean;
}

/**
 * 生成树查询 SQL (使用 PostgreSQL 的递归 CTE)
 */
export const generate_tree_sql = (
  adapter: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  options: TreeOptions
): GenerateSqlResult => {
  const { isCount, isFindDescendants, entityId, where: rule_group } = options;
  validateEncryptedQuery(
    metadata,
    { where: rule_group },
    (name, namespace) => adapter.rx.schemaManager.getEntityMetadata(name, namespace ?? metadata.namespace),
    field => (field.startsWith('children.') ? field.slice('children.'.length) : field)
  );
  // `== null` 而非 `!entityId`：整数主键 `0`（以及 `''`）是合法 id，
  // truthy 判断会把它当成「没传 entityId」，整条查询退化成根节点查询。
  // 与 sqlite-core 的 `query_tree_sql.ts` 同口径（PGL-005）
  const isFindRoot = entityId == null;
  const table_name = getTableNameByMetadata(metadata, adapter.tableSet);
  const parentRelation = metadata.relationMap.get('parent') as EntityRelationManyToOneMetadata | undefined;
  const parentColumnName = parentRelation?.columnName ?? 'parentId';

  let children_where = '';
  // level 按 FindTreeOptions 契约解析：未设置 → 不限深度（退到内部失控保护上限），
  // 显式 level=N → c.level < N。assertOptionalNonNegativeSafeInteger 保证插值进来的一定是非负整数
  //（这里无法参数化：它在递归成员的比较式里）。
  const level = assertOptionalNonNegativeSafeInteger(
    options.level,
    `tree query 'level' must be a non-negative integer, received: ${String(options.level)}`
  );
  const level_sql = `c.level < ${level ?? TREE_RECURSION_MAX_DEPTH}`;
  const children_where_conditions = [level_sql];
  const params: unknown[] = [];

  // 先添加 entityId 参数(如果需要)
  if (!isFindRoot) {
    params.push(entityId);
  }

  if (rule_group) {
    // 在树查询中,'children' 是 SQL 表别名,不是实体关系
    // 需要将 'children.fieldName' 映射为 'children."fieldName"'
    const fieldAliasMap = new Map<string, FieldAlias>();

    const collectFieldAliases = (rule: unknown): void => {
      if (typeof rule !== 'object' || rule === null) return;
      if ('rules' in rule && Array.isArray(rule.rules)) {
        rule.rules.forEach(collectFieldAliases);
        return;
      }
      if (!('field' in rule) || typeof rule.field !== 'string' || !rule.field.startsWith('children.')) return;

      const actualField = rule.field.substring('children.'.length);
      const property = metadata.propertyMap.get(actualField);
      const columnName = property?.columnName ?? actualField;
      fieldAliasMap.set(rule.field, { text: `children.${quoteIdentifier(columnName)}` });
    };

    collectFieldAliases(rule_group);

    // 裸字段限定到递归成员 children：递归表 c 与它列同名，未限定会报 42702 列名歧义（RV-045）
    const whereClause = buildRuleGroupPG(
      rule_group,
      params,
      fieldAliasMap,
      metadata,
      'children',
      metadata_resolver(adapter)
    );
    if (whereClause) {
      children_where_conditions.push(whereClause);
    }
  }

  const children_where_query = children_where_conditions.filter(Boolean).join(' AND ');
  if (children_where_query) {
    children_where = `WHERE ${children_where_query}`;
  }

  let select = '*';

  if (isCount) {
    if (isFindRoot) {
      select = 'count(*) AS count';
    } else {
      // 非根计数靠「减掉起点自己」得到后代/祖先数。起点不存在、或已被删除时递归 CTE 返回 0 行，
      // 裸 `count(*) - 1` 会把 -1 交给调用方（RV-079）。
      // 与 sqlite-core 同契约：节点不存在 ≡ 空集，用下界钳在 0 的写法而不是盲减 1。
      // PostgreSQL 的 `max()` 是聚合函数、不接受两个标量参数（SQLite 的 `max(a,b)` 在这里行不通），
      // 标量二元最大值用 `GREATEST`。
      select = 'GREATEST(count(*) - 1, 0) AS count';
    }
  } else if (options.hasChildren) {
    select = `__children.*, EXISTS(SELECT 1 FROM ${table_name} __sub WHERE __sub."${parentColumnName}" = __children.id) AS "hasChildren"`;
  }

  const where = isFindRoot ? `"${parentColumnName}" IS NULL` : `id = $1`;

  // PostgreSQL 使用双引号标识符,并且支持递归 CTE
  // 显式转换 id 为 UUID 类型以避免类型匹配错误
  const sql = `WITH RECURSIVE __children AS (
  SELECT *, 0 AS level
  FROM ${table_name}
  WHERE ${where}
  UNION ALL
  SELECT children.*, c.level + 1 AS level
  FROM ${table_name} children
  JOIN __children c ON ${
    // 不做 ::uuid 强转：连接的是同一张表的 id 与 parentId，类型天然一致。
    // 硬编码 uuid 会让整型主键（或 text 主键）的树实体在 JOIN 处直接报类型错误，100% 失败。
    isFindDescendants ? `children."${parentColumnName}" = c.id` : `children.id = c."${parentColumnName}"`
  }
  ${children_where}
)

SELECT ${select} FROM __children${isCount ? '' : ' ORDER BY level, id'};`;

  return {
    sql,
    params
  };
};

/**
 * 查询子孙节点
 */
export const generate_entity_find_descendants_sql = (
  adapter: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  options: FindTreeOptions
) =>
  generate_tree_sql(adapter, metadata, {
    ...options,
    isFindDescendants: true,
    hasChildren: metadata.features?.tree?.hasChildren
  });

/**
 * 查询子孙节点数量
 */
export const generate_entity_count_descendants_sql = (
  adapter: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  options: FindTreeOptions
) => generate_tree_sql(adapter, metadata, { ...options, isFindDescendants: true, isCount: true });

/**
 * 查询祖先节点
 */
export const generate_entity_find_ancestors_sql = (
  adapter: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  options: FindTreeOptions
) =>
  generate_tree_sql(adapter, metadata, {
    ...options,
    isFindDescendants: false,
    hasChildren: metadata.features?.tree?.hasChildren
  });

/**
 * 查询祖先节点数量
 */
export const generate_entity_count_ancestors_sql = (
  adapter: AiaoRxAdapterPGlite,
  metadata: EntityMetadata,
  options: FindTreeOptions
) => generate_tree_sql(adapter, metadata, { ...options, isFindDescendants: false, isCount: true });
