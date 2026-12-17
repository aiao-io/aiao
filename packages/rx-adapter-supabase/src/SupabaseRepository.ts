/**
 * @fileoverview Supabase Repository 实现
 */

import type { EntityMetadata, EntityRelationMetadata, EntityType, IRepository, RuleGroup } from '@aiao/rx';
import { EntityStaticType, getEntityMetadata, isRuleGroup, normalizeUpdateEntity, RepositoryBase } from '@aiao/rx';

import type { AiaoRxAdapterSupabase } from './AiaoRxAdapterSupabase.js';
import { SupabaseDataError } from './errors.js';
import { assert_postgrest_ok } from './postgrest-error.js';
import { assign_exists_aliases, type ExistsAliases } from './relation_embeds.js';
import { apply_rule_group } from './rule_group_builder.js';
import { resolve_supabase_schema } from './schema.utils.js';
import { transform_row_to_entity } from './transform.js';

type RepositoryRuleGroup = RuleGroup<Record<string, unknown>>;

interface RepositoryRuleView {
  field: string;
  operator: string;
  where?: RepositoryRuleGroup;
}

/** select 里的一条关系嵌入：`<别名>:<表>[!<消歧>][!inner](*, <子嵌入>...)` */
interface RelationEmbed {
  readonly relationName: string;
  /** 有任一 exists / 点路径要求它存在时为 inner；只有 notExists 用到时是左连接 */
  inner: boolean;
  /** 子嵌入，按别名索引 */
  readonly children: Map<string, RelationEmbed>;
}

/** 取或建一条嵌入；同一别名被多处用到时只要有一处要求存在就是 inner */
function ensure_embed(
  embeds: Map<string, RelationEmbed>,
  alias: string,
  relationName: string,
  inner: boolean
): RelationEmbed {
  const existing = embeds.get(alias);
  if (existing) {
    existing.inner ||= inner;
    return existing;
  }
  const created: RelationEmbed = { relationName, inner, children: new Map() };
  embeds.set(alias, created);
  return created;
}

/** 点路径（`orders.items.sku`）沿途的每一跳都是以关系名命名的 inner 嵌入 */
function collect_dotted_embeds(field: string, embeds: Map<string, RelationEmbed>): void {
  let level = embeds;
  for (const relationName of field.split('.').slice(0, -1)) {
    level = ensure_embed(level, relationName, relationName, true).children;
  }
}

/**
 * 过滤 readonly 字段后把 patch 归一为属性名键。
 *
 * @remarks
 * 本适配器的远端列名契约：主键按 `id` 的 columnName 解析（`primary_key_column()`），
 * 其余字段（含外键）的物理列名就是属性名，属性 / 关系上的 columnName 只对本地适配器生效。
 */
function normalize_supabase_update(metadata: EntityMetadata, patch: Record<string, unknown>): Record<string, unknown> {
  const normalized = normalizeUpdateEntity(metadata, patch);
  const result: Record<string, unknown> = {};

  for (const [propertyName, property] of metadata.propertyMap) {
    if (!(property.columnName in normalized)) continue;
    Object.defineProperty(result, propertyName, {
      value: normalized[property.columnName],
      writable: true,
      enumerable: true,
      configurable: true
    });
  }

  const foreignKeyNames = metadata.foreignKeyNames ?? [];
  const foreignKeyColumnNames = metadata.foreignKeyColumnNames ?? foreignKeyNames;
  for (let index = 0; index < foreignKeyNames.length; index++) {
    const columnName = foreignKeyColumnNames[index];
    if (!(columnName in normalized)) continue;
    Object.defineProperty(result, foreignKeyNames[index], {
      value: normalized[columnName],
      writable: true,
      enumerable: true,
      configurable: true
    });
  }

  return result;
}

/**
 * Supabase Repository（Supabase 仓库）
 * 提供对 Supabase 表的 CRUD 操作
 */
export class SupabaseRepository<T extends EntityType> extends RepositoryBase<T> implements IRepository<T> {
  protected readonly metadata: EntityMetadata;

  constructor(
    protected readonly adapter: AiaoRxAdapterSupabase,
    EntityType: T
  ) {
    super(adapter.rx, EntityType);
    this.metadata = getEntityMetadata(EntityType);
  }

  /**
   * 查询多个实体。
   *
   * 自动按 1000 行分页拉取直到 limit 满足或数据耗尽，避免单次请求超过 PostgREST 的默认上限。
   * 当 where 含跨表条件时会附加 `!inner` 关系 SELECT，确保关联过滤生效。
   *
   * @param options - 查询条件（where / orderBy / limit / offset）
   * @returns 满足条件的实体数组（已通过 transform_row_to_entity 还原为类型实例）
   * @throws `NetworkOfflineError` 连不上远端（判离线用 core 的 `isNetworkError`，不要按 `SupabaseDataError` 捕获）
   * @throws {SupabaseDataError} 远端拒绝（RLS / 约束 / 语法等）
   */
  async find(options: EntityStaticType<T, 'findOptions'>): Promise<InstanceType<T>[]> {
    type FindOrder = NonNullable<EntityStaticType<T, 'findOptions'>['orderBy']>[number];
    const where = options.where as unknown as RepositoryRuleGroup;

    const embeds = this.relation_embeds(where);
    const selectFields = this.select_expression('*', embeds);
    // 与关系名不同的别名嵌入只为让同一关系上的几条 exists 各自独立而存在，带回的嵌入行不进实体
    const filterOnlyKeys = new Set(
      [...embeds].filter(([alias, embed]) => alias !== embed.relationName).map(([alias]) => alias)
    );

    const build_query = () => {
      let query = this.get_client().select(selectFields);
      query = apply_rule_group(query, where, this.metadata, this.adapter.rx.schemaManager);

      if (options.orderBy?.length) {
        for (const order of options.orderBy) {
          query = query.order(this.column_name(order.field), this.order_options(order.field, order.sort));
        }
      }

      // 始终以 id 作为稳定排序兜底：无 orderBy 时 PostgREST 不保证跨 range 分页的顺序，
      // 否则结果集 > pageSize 时翻页会出现重复或丢行。
      if (!options.orderBy?.some((order: FindOrder) => order.field === 'id')) {
        query = query.order(this.primary_key_column(), { ascending: true });
      }

      return query;
    };

    const pageSize = 1000;
    const rows: Record<string, unknown>[] = [];
    let from = options.offset ?? 0;
    let remaining = options.limit;

    while (true) {
      const batchSize = remaining === undefined ? pageSize : Math.min(pageSize, remaining);
      if (batchSize <= 0) break;

      const { data, error, status } = await build_query().range(from, from + batchSize - 1);
      assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to find entities');

      const batch = (data ?? []) as unknown as Record<string, unknown>[];
      rows.push(...batch);

      if (batch.length < batchSize) break;

      from += batch.length;
      if (remaining !== undefined) {
        remaining -= batch.length;
        if (remaining <= 0) break;
      }
    }

    return rows.map((row: Record<string, unknown>) =>
      transform_row_to_entity(
        this.EntityType,
        this.metadata,
        Object.fromEntries(Object.entries(row).filter(([key]) => !filterOnlyKeys.has(key)))
      )
    );
  }

  /**
   * 统计满足条件的实体数量。
   *
   * 使用 PostgREST 的 `count=exact` + `head=true`，仅返回计数不下载行数据。
   * 暂不支持 groupBy。
   *
   * @param options - 查询条件（where / groupBy）
   * @returns 实体总数（无匹配时返回 0）
   * @throws {Error} 传入 groupBy（暂未实现）
   * @throws `NetworkOfflineError` 连不上远端（判离线用 core 的 `isNetworkError`，不要按 `SupabaseDataError` 捕获）
   * @throws {SupabaseDataError} 远端拒绝（RLS / 约束 / 语法等）
   */
  async count(options: EntityStaticType<T, 'countOptions'>): Promise<number> {
    if (options.groupBy) throw new Error('groupBy not supported yet');
    const where = options.where as unknown as RepositoryRuleGroup;

    const selectFields = this.buildSelectFields(where);

    let query = this.get_client().select(selectFields, { count: 'exact', head: true });
    query = apply_rule_group(query, where, this.metadata, this.adapter.rx.schemaManager);

    const { count, error, status } = await query;
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to count entities');

    return count ?? 0;
  }

  /**
   * 创建实体并落库。
   *
   * 若 rx.context.userId 存在，会自动注入 createdBy / updatedBy 审计字段。
   *
   * @param entity - 待创建的实体（必须包含主键 id）
   * @returns 创建后的实体（含数据库回填字段如 createdAt，已通过 `transform_row_to_entity` 还原为类型实例）
   * @throws `NetworkOfflineError` 连不上远端（判离线用 core 的 `isNetworkError`，不要按 `SupabaseDataError` 捕获）
   * @throws {SupabaseDataError} 远端拒绝插入（主键冲突 / RLS / 约束等）
   */
  async create(entity: InstanceType<T>): Promise<InstanceType<T>> {
    const entityData = { ...entity } as Record<string, unknown>;
    const primaryKeyColumn = this.primary_key_column();
    if (primaryKeyColumn !== 'id') {
      entityData[primaryKeyColumn] = entity.id;
      delete entityData['id'];
    }
    const userId = this.rx.context.userId;
    if (userId) {
      const createdBy = this.metadata.propertyMap.get('createdBy');
      const updatedBy = this.metadata.propertyMap.get('updatedBy');
      if (createdBy) entityData['createdBy'] = userId;
      if (updatedBy) entityData['updatedBy'] = userId;
    }

    const { data, error, status } = await this.get_client().insert(entityData).select().single();
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to create entity');

    return transform_row_to_entity(this.EntityType, this.metadata, data as Record<string, unknown>);
  }

  /**
   * 按 id 部分更新实体。
   *
   * 若 rx.context.userId 存在，会自动注入 updatedBy 审计字段。
   * 服务端的触发器/默认值会回填到返回结果。
   *
   * 用户 patch 先由 `normalizeUpdateEntity` 过滤 readonly 字段，系统审计字段随后单独注入。
   *
   * @param entity - 目标实体（仅取 id 用于定位行）
   * @param patch - 增量字段（不含 id）
   * @returns 更新后的实体（已通过 `transform_row_to_entity` 还原为类型实例）
   * @throws `NetworkOfflineError` 连不上远端（判离线用 core 的 `isNetworkError`，不要按 `SupabaseDataError` 捕获）
   * @throws {SupabaseDataError} 行不存在 / RLS 拒绝
   */
  async update(entity: InstanceType<T>, patch: Partial<InstanceType<T>>): Promise<InstanceType<T>> {
    const patchData = normalize_supabase_update(this.metadata, patch as Record<string, unknown>);
    const userId = this.rx.context.userId;
    // 按属性名写，与 create 及归一后的 patch 同口径：非主键字段的远端列名就是属性名
    if (userId && this.metadata.propertyMap.has('updatedBy')) patchData['updatedBy'] = userId;
    const { data, error, status } = await this.get_client()
      .update<Record<string, unknown>>(patchData)
      .eq(this.primary_key_column(), entity.id)
      .select()
      .single();
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to update entity');
    return transform_row_to_entity(this.EntityType, this.metadata, data as Record<string, unknown>);
  }

  /**
   * 按 id 硬删除实体（无软删 / tombstone）。
   *
   * 返回原始 entity 引用方便链式处理；如需服务端回填字段请改用 find/update。
   *
   * @param entity - 目标实体（仅取 id 用于定位行）
   * @returns 传入的 entity（删除成功后原样返回）
   * @throws `NetworkOfflineError` 连不上远端（判离线用 core 的 `isNetworkError`，不要按 `SupabaseDataError` 捕获）
   * @throws {SupabaseDataError} RLS 拒绝，或删除的行与目标 id 不符
   */
  async remove(entity: InstanceType<T>): Promise<InstanceType<T>> {
    const primaryKeyColumn = this.primary_key_column();
    const { data, error, status } = await this.get_client()
      .delete()
      .eq(primaryKeyColumn, entity.id)
      .select(primaryKeyColumn)
      .single();
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to remove entity');
    const deletedRow = data as unknown as Record<string, unknown> | null;
    if (deletedRow?.[primaryKeyColumn] !== entity.id)
      throw new SupabaseDataError('Failed to remove entity: deleted row did not match');
    return entity;
  }

  /**
   * 构建包含关系条件所需嵌入的 SELECT 字段。
   *
   * @param where - 查询条件
   * @param fields - 根实体需要返回的列
   * @returns 含关系嵌入的 PostgREST SELECT 表达式
   */
  buildSelectFields(where: RepositoryRuleGroup | undefined, fields: string = '*'): string {
    return this.select_expression(fields, this.relation_embeds(where));
  }

  // ============================================
  // 私有方法
  // ============================================

  protected primary_key_column(): string {
    return this.metadata.propertyMap?.get('id')?.columnName ?? 'id';
  }

  protected column_name(field: string): string {
    return field === 'id' ? this.primary_key_column() : field;
  }

  /**
   * 排序选项：可空列显式写 NULLS 方向
   *
   * @remarks
   * 约定 NULL 是最小值（asc 靠前、desc 靠后），与 SQLite / PGlite、JS 比较器 `compareOrderValues` 以及
   * `Repository.findByCursor` 的游标谓词一致；PostgREST 默认随 PostgreSQL 相反。非空列不写：结果相同，
   * 且显式 NULLS 方向会挡住默认 btree 索引的正向扫描。不在 propertyMap 里的字段（外键）按可空处理。
   */
  private order_options(field: string, sort: 'asc' | 'desc'): { ascending: boolean; nullsFirst?: boolean } {
    const ascending = sort === 'asc';
    const property = this.metadata.propertyMap.get(field);
    if (property && !property.nullable) return { ascending };
    return { ascending, nullsFirst: ascending };
  }

  /** 根实体的列加上全部关系嵌入 */
  private select_expression(fields: string, embeds: Map<string, RelationEmbed>): string {
    return embeds.size === 0 ? fields : [fields, ...this.render_embeds(embeds, this.metadata)].join(', ');
  }

  /**
   * 查询条件里的关系过滤需要的嵌入（用于 EXISTS 查询的 INNER JOIN），按别名索引
   *
   * @remarks
   * 别名由 {@link assign_exists_aliases} 定：同一层里几条 exists 指向同一关系时各有各的嵌入，
   * `apply_rule_group` 编译过滤时用的是同一份规划，挂过滤的路径与这里的嵌入一一对应。
   */
  private relation_embeds(where: RepositoryRuleGroup | undefined): Map<string, RelationEmbed> {
    const embeds = new Map<string, RelationEmbed>();
    this.collect_embeds(where, this.metadata, assign_exists_aliases(where), embeds);
    return embeds;
  }

  /**
   * 收集一层嵌入里的关系过滤
   *
   * @remarks
   * exists 的关系名按**当前层**实体解析：子条件属于关联实体，拿根实体去查第二层的关系名必然落空，
   * 那条嵌入就进不了 select，PostgREST 随即以「不是本次请求的嵌入资源」拒绝整个查询。
   */
  private collect_embeds(
    ruleGroup: RepositoryRuleGroup | undefined,
    metadata: EntityMetadata,
    aliases: ExistsAliases,
    embeds: Map<string, RelationEmbed>
  ): void {
    for (const rule of ruleGroup?.rules ?? []) {
      if (isRuleGroup(rule)) {
        this.collect_embeds(rule as unknown as RepositoryRuleGroup, metadata, aliases, embeds);
        continue;
      }
      const ruleView = rule as unknown as RepositoryRuleView;
      if (ruleView.field.includes('.')) {
        collect_dotted_embeds(ruleView.field, embeds);
        continue;
      }
      if (ruleView.operator !== 'exists' && ruleView.operator !== 'notExists') continue;
      const relation = metadata.relationMap?.get(ruleView.field);
      if (!relation) continue;

      const alias = aliases.get(rule) ?? ruleView.field;
      const embed = ensure_embed(embeds, alias, ruleView.field, ruleView.operator === 'exists');
      const related = this.related_metadata(relation);
      if (ruleView.where && related) this.collect_embeds(ruleView.where, related, aliases, embed.children);
    }
  }

  /**
   * 关系另一端实体的元数据；目标实体未注册时为 `undefined`。
   *
   * @remarks
   * 解析不到就不再往下推嵌入路径，不拿当前层的元数据去猜：关系本身不存在的查询会在
   * `apply_rule_group` 构造过滤时以「Relation not found」显式失败。
   */
  private related_metadata(relation: EntityRelationMetadata): EntityMetadata | undefined {
    return this.adapter.rx.schemaManager.getEntityMetadata(relation.mappedEntity, relation.mappedNamespace ?? '');
  }

  /**
   * 拼一层嵌入的 SELECT 片段
   * 支持嵌套：`orders` 下挂 `items` → `orders:order!inner(*, items:order_item!inner(*))`
   */
  private render_embeds(embeds: Map<string, RelationEmbed>, source: EntityMetadata | undefined): string[] {
    return [...embeds].map(([alias, embed]) => this.render_embed(alias, embed, source));
  }

  private render_embed(alias: string, embed: RelationEmbed, source: EntityMetadata | undefined): string {
    const relation = source?.relationMap?.get(embed.relationName);
    if (!source || !relation) return `${alias}(id)`;

    const target = this.related_metadata(relation);
    const children = this.render_embeds(embed.children, target);
    const inner = embed.inner ? '!inner' : '';
    return `${this.embed_head(alias, embed.relationName, relation, source, target)}${inner}(${['*', ...children].join(', ')})`;
  }

  /** `<别名>:<表>[!<消歧>]`：m:1 / 1:1 用外键约束名、m:n 用中间表名消歧，1:m 不需要 */
  private embed_head(
    alias: string,
    relationName: string,
    relation: EntityRelationMetadata,
    source: EntityMetadata,
    target: EntityMetadata | undefined
  ): string {
    const table = target?.tableName ?? relation.mappedEntity;
    if (relation.kind === 'm:1' || relation.kind === '1:1') {
      return `${alias}:${table}!${`${source.tableName}_${relationName}Id_fkey`.toLowerCase()}`;
    }
    if (relation.kind === 'm:n') {
      return `${alias}:${table}!${this.get_join_table_name(source.name, relation.mappedEntity)}`;
    }
    return `${alias}:${table}`;
  }

  /** 获取 m:n 中间表名（按字母顺序） */
  private get_join_table_name(a: string, b: string): string {
    return [a, b].sort().join('_');
  }

  /** 获取带 schema 的 client */
  private get_client() {
    const schema = resolve_supabase_schema(this.metadata.namespace);
    return schema ?
        this.adapter.client.schema(schema).from(this.metadata.tableName)
      : this.adapter.client.from(this.metadata.tableName);
  }
}
