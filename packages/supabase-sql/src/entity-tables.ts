import { commentHeader, readTemplate, renderTemplate, SqlTemplateError } from './template.js';

/** 实体的一个属性，只含生成列要用的几项。 */
export interface EntityTableProperty {
  /** 属性名。服务端的列名、日志里的键都是它；`columnName` 只管设备上的库。 */
  readonly name: string;
  /** 属性类型，即 `PropertyType` 的值，例如 `'string'`。 */
  readonly type: string;
  /** 加密的属性在服务端是一段文本，不论声明成什么类型。 */
  readonly encrypted?: boolean;
  /** 是不是主键：别的实体指过来的外键列跟着它的类型。 */
  readonly primary?: boolean;
  /** 允许为空。没写就是必填：设备存不下这一列为空的行。 */
  readonly nullable?: boolean;
  /** 声明的默认值。函数每次算出来的不一样，写不进数据库，当作没有。 */
  readonly default?: unknown;
}

/** 实体的一条关系，只含找外键与多对多中间表要用的几项。 */
export interface EntityTableRelation {
  /** 关系名；外键列叫「关系名 + `Id`」。 */
  readonly name: string;
  /** 关系种类，即 `RelationKind` 的值；`'m:n'` 有一张中间表。 */
  readonly kind: string;
  /** 对方实体的命名空间。 */
  readonly mappedNamespace?: string;
  /** 对方实体的名字。 */
  readonly mappedEntity: string;
  /** 对方实体上指回来的关系名。 */
  readonly mappedProperty: string;
  /** 允许不指着谁。没写就是必填。 */
  readonly nullable?: boolean;
  /** 声明的默认值，只有多对一有。 */
  readonly default?: unknown;
  /** 对方那一行删掉时这一行怎么办，即 `OnDeleteAction` 的值；没写时照 PostgreSQL 的默认，还有行指着就不让删。 */
  readonly onDelete?: string;
}

/** 同步配置：`AiaoRxOptions.sync` 或实体装饰器的 `sync`，只看种类和两端有没有配。 */
export interface EntityTableSync {
  /** 同步方式，即 `SyncType` 的值。 */
  readonly type: string;
  /** 本机一端的配置。 */
  readonly local?: unknown;
  /** 远端的配置。 */
  readonly remote?: unknown;
}

/** 一个实体的定义。`@aiao/rx` 的 `getEntityMetadata(实体类)` 的返回值可以直接传，不用自己抄列。 */
export interface EntityTableMetadata {
  /** 实体名；日志里记的是它。 */
  readonly name: string;
  /** 命名空间，也是服务端的 schema。 */
  readonly namespace: string;
  /** 服务端的表名。 */
  readonly tableName: string;
  /** 抽象实体没有表。 */
  readonly abstract?: boolean;
  /** 实体自己的同步配置；没写时按数据库的默认值。 */
  readonly sync?: EntityTableSync;
  /** 全部普通属性，含继承来的；计算属性与生成列不在里面。 */
  readonly propertyMap: ReadonlyMap<string, EntityTableProperty>;
  /** 全部关系，含继承来的。 */
  readonly relationMap: ReadonlyMap<string, EntityTableRelation>;
  /** 外键在自己这一侧的关系，键是外键列名。 */
  readonly foreignKeyRelationMap: ReadonlyMap<string, EntityTableRelation>;
}

/** {@link entityTablesSql} 的参数。 */
export interface EntityTablesOptions {
  /**
   * 应用的全部实体，不同步的也要传：外键列的类型要看对方的主键。多对多的中间表由两端的关系推出来，不用另外传。
   *
   * 也可以传实例 `init()` 之后的 `rx.config.entities`：插件自己加的实体（例如图的边表）只有那里才有。
   */
  entities: readonly EntityTableMetadata[];
  /** 数据库的默认同步配置，与 `new AiaoRx({ sync })` 传的一样。 */
  sync: EntityTableSync;
  /** 实例单独改过同步方式的实体，与 `new AiaoRx({ syncOverrides })` 传的一样，实体类换成它的元数据。 */
  syncOverrides?: readonly { readonly entity: EntityTableMetadata; readonly sync: EntityTableSync }[];
  /** 末尾通知 PostgREST 重新加载结构缓存，默认 true。 */
  notify?: boolean;
  /** 文件开头的注释行。 */
  header?: readonly string[];
}

/** 一列要守的规矩；没有的不写。 */
interface ColumnRules {
  /** 必填：设备上的列带 `NOT NULL`，存不下它为空的行。 */
  readonly required?: true;
  /** 声明的默认值，写成 JSON；没有值的行取它。 */
  readonly default?: unknown;
  /** 默认值是写入的时刻。 */
  readonly now?: true;
  /** 外键指着哪张表的哪一列：日志里的值指着的行已经不在的，不填。对方只存本机的没有这一项。 */
  readonly parent?: readonly [schema: string, table: string, key: string];
  /** 对方那一行删掉时怎么办。 */
  readonly onDelete?: string;
}

type ServerColumn = readonly [name: string, type: string, rules?: ColumnRules];

/** 服务端要有的一张表。 */
interface ServerTable {
  schema: string;
  table: string;
  entity: string;
  /** 中间表的两个外键列，按名字排好序：早先建的中间表没有 id，照它们推出来。 */
  junction?: readonly string[];
  columns: readonly ServerColumn[];
}

/** 属性类型对应的列类型，与 PGlite 适配器给设备建表时用的一致（`entity-tables.spec.ts` 逐个比对）。 */
const columnTypes: ReadonlyMap<string, string> = new Map([
  ['uuid', 'uuid'],
  ['string', 'varchar'],
  ['enum', 'varchar'],
  ['json', 'jsonb'],
  ['keyValue', 'jsonb'],
  ['number', 'double precision'],
  ['integer', 'integer'],
  ['bigint', 'bigint'],
  ['binary', 'bytea'],
  ['boolean', 'boolean'],
  ['date', 'timestamptz'],
  ['stringArray', 'text[]'],
  ['numberArray', 'double precision[]']
]);

/** 中间表除两端外键之外的列：它的实体继承 `EntityBase`，没有别的属性。 */
const junctionColumns: ServerTable['columns'] = [
  ['id', 'uuid'],
  ['createdAt', 'timestamptz', { required: true, now: true }],
  ['updatedAt', 'timestamptz', { required: true, now: true }],
  ['createdBy', 'varchar'],
  ['updatedBy', 'varchar']
];

/** 这两列的默认值是个取当前时刻的函数，数据库里写得出来：`now()`。 */
const clocks: ReadonlySet<string> = new Set(['createdAt', 'updatedAt']);

/** 属性的默认值写成这两种的，意思是写入的时刻，与设备建表时认的一样。 */
const currentTime: ReadonlySet<unknown> = new Set(['CURRENT_TIMESTAMP', 'now()']);

/** 外键的 `ON DELETE` 能写的几种，即 `OnDeleteAction` 的全部取值。 */
const deleteActions: ReadonlySet<string> = new Set(['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT']);

/** 中间表的两端都必填，哪一端删掉都跟着删，与 `@aiao/rx` 生成的中间表实体相同。 */
const junctionEnd = { nullable: false, onDelete: 'CASCADE' } as const;

/** 平台自己的表都在这个命名空间，由平台的脚本建和升级。 */
const platformNamespace = 'rx';

/** PostgreSQL 的名字最多这么多字节，更长的会被截短。 */
const longestName = 63;

type EntityMap = ReadonlyMap<string, EntityTableMetadata>;

const entityKey = (namespace: string | undefined, name: string): string => `${namespace}:${name}`;

const keyOf = (entity: EntityTableMetadata): string => entityKey(entity.namespace, entity.name);

/**
 * 实体按什么方式同步，与 `@aiao/rx` 的 `getSyncType` 同一口径（`entity-tables.spec.ts` 逐种比对）。
 * 数据库的默认值写 `none` 又配了两端，意思是「让实体自己定」：没写 `sync` 的实体照样同步。
 */
function syncTypeOf(own: EntityTableSync | undefined, databaseSync: EntityTableSync): string {
  const { type, local, remote } = own ?? databaseSync;
  if (type !== 'none') return type;
  if (local && remote) return own ? 'none' : 'full';
  if (remote) return 'remote';
  return local ? 'local' : 'none';
}

/** 只有这两种走变更日志。查询缓存与只读远端直接读写 REST，不用登记，远端还可能是视图。 */
const usesChangeLog = (type: string): boolean => type === 'full' || type === 'filter';

function columnType(entity: EntityTableMetadata, property: EntityTableProperty): string {
  if (property.encrypted === true) return 'text';
  const type = columnTypes.get(property.type);
  if (!type) throw new SqlTemplateError(`${entity.name}.${property.name}: unknown property type ${property.type}`);
  return type;
}

/** 关系指向的实体；不在清单里就报错，不猜它的主键是什么类型。 */
function relatedEntity(entities: EntityMap, entity: EntityTableMetadata, relation: EntityTableRelation) {
  const key = entityKey(relation.mappedNamespace, relation.mappedEntity);
  const related = entities.get(key);
  if (!related) throw new SqlTemplateError(`${entity.name}.${relation.name}: ${key} is not among the entities`);
  return related;
}

/** 声明的默认值，与设备建表时写进列定义的是同一批：函数、加密的、二进制的没有。 */
function declaredDefault(property: Omit<EntityTableProperty, 'name'>): ColumnRules {
  const { default: value, encrypted, type } = property;
  if (value === undefined || value === null || typeof value === 'function') return {};
  if (encrypted === true || type === 'binary') return {};
  if (currentTime.has(value)) return { now: true };
  return { default: typeof value === 'bigint' ? value.toString() : value };
}

/** 一条规矩都没有的列只写名字和类型。 */
function column(name: string, type: string, rules: ColumnRules): ServerColumn {
  return Object.keys(rules).length ? [name, type, rules] : [name, type];
}

const requiredUnless = (nullable: boolean | undefined): ColumnRules => (nullable === true ? {} : { required: true });

function propertyColumn(entity: EntityTableMetadata, property: EntityTableProperty): ServerColumn {
  const type = columnType(entity, property);
  // 主键不会缺，也不会为空
  if (property.primary === true) return [property.name, type];
  const clock = type === 'timestamptz' && clocks.has(property.name);
  return column(property.name, type, {
    ...requiredUnless(property.nullable),
    ...(clock ? { now: true } : declaredDefault(property))
  });
}

/** 指向一个实体的外键列：类型跟着它的主键；它的行在服务端的，写明指着哪一列、它删掉时怎么办。 */
function foreignKeyColumn(
  name: string,
  relation: Pick<EntityTableRelation, 'nullable' | 'default' | 'onDelete'>,
  target: EntityTableMetadata,
  onServer: boolean
): ServerColumn {
  const primary = [...target.propertyMap.values()].find(property => property.primary === true);
  if (!primary) throw new SqlTemplateError(`${target.name}: no primary property`);
  const { nullable, default: value, onDelete } = relation;
  if (onDelete !== undefined && !deleteActions.has(onDelete)) {
    throw new SqlTemplateError(`${name}: unknown onDelete action ${onDelete}`);
  }
  const type = columnType(target, primary);
  return column(name, type, {
    ...requiredUnless(nullable),
    ...declaredDefault({ type: primary.type, default: value }),
    ...(onServer && { parent: [target.namespace, target.tableName, primary.name], ...(onDelete && { onDelete }) })
  });
}

function entityTable(
  entities: EntityMap,
  entity: EntityTableMetadata,
  staysLocal: (entity: EntityTableMetadata) => boolean
): ServerTable {
  if (!entity.propertyMap.has('id'))
    throw new SqlTemplateError(`${entity.name}: a synced entity needs an "id" property`);
  const properties = [...entity.propertyMap.values()].map(property => propertyColumn(entity, property));
  const foreignKeys = [...entity.foreignKeyRelationMap].map(([name, relation]) => {
    const target = relatedEntity(entities, entity, relation);
    return foreignKeyColumn(name, relation, target, !staysLocal(target));
  });
  return {
    schema: entity.namespace,
    table: entity.tableName,
    entity: entity.name,
    columns: [...properties, ...foreignKeys]
  };
}

/** 一条多对多关系的中间表：命名、两端外键与 `@aiao/rx` 生成的中间表实体相同。 */
function junctionTable(entities: EntityMap, entity: EntityTableMetadata, relation: EntityTableRelation) {
  const other = relatedEntity(entities, entity, relation);
  const reverse = other.relationMap.get(relation.mappedProperty);
  const pointsBack =
    reverse?.kind === relation.kind &&
    reverse.mappedProperty === relation.name &&
    entityKey(reverse.mappedNamespace, reverse.mappedEntity) === keyOf(entity);
  if (!pointsBack) {
    throw new SqlTemplateError(`${entity.name}.${relation.name}: ${keyOf(other)} has no relation pointing back`);
  }
  const name = [entity.name, other.name].sort().join('_');
  const [toOther, toEntity] = [`${relation.name}Id`, `${relation.mappedProperty}Id`];
  const table: ServerTable = {
    schema: [...new Set([entity.namespace, other.namespace])].sort().join('_'),
    table: name,
    entity: name,
    junction: [toOther, toEntity].sort(),
    columns: [
      ...junctionColumns,
      foreignKeyColumn(toOther, junctionEnd, other, true),
      foreignKeyColumn(toEntity, junctionEnd, entity, true)
    ]
  };
  return { table, ends: [entity, other] };
}

/** 全部多对多中间表，键与实体相同；从两端各走到一次，后一次与前一次是同一张。 */
function junctionTables(entities: EntityMap) {
  const relations = [...entities.values()].flatMap(entity =>
    [...entity.relationMap.values()].filter(relation => relation.kind === 'm:n').map(relation => ({ entity, relation }))
  );
  return new Map(
    relations.map(({ entity, relation }) => {
      const junction = junctionTable(entities, entity, relation);
      return [entityKey(junction.table.schema, junction.table.entity), junction] as const;
    })
  );
}

/** 要同步的表。中间表跟随两端：有一端不出本机，它也不出本机；否则按数据库的默认值。 */
function syncedTables({ entities, sync, syncOverrides = [] }: EntityTablesOptions): ServerTable[] {
  const byKey: EntityMap = new Map(entities.map(entity => [keyOf(entity), entity]));
  const overrides = new Map(syncOverrides.map(override => [keyOf(override.entity), override.sync]));
  const typeOf = (entity: EntityTableMetadata) => syncTypeOf(overrides.get(keyOf(entity)) ?? entity.sync, sync);
  const staysLocal = (entity: EntityTableMetadata) => ['local', 'none'].includes(typeOf(entity));
  const junctions = junctionTables(byKey);
  const declared = [...byKey]
    .filter(([key, entity]) => !junctions.has(key) && !entity.abstract && entity.namespace !== platformNamespace)
    .filter(([, entity]) => usesChangeLog(typeOf(entity)))
    .map(([, entity]) => entityTable(byKey, entity, staysLocal));
  const joined = usesChangeLog(syncTypeOf(undefined, sync)) ? [...junctions.values()] : [];
  return [...declared, ...joined.filter(({ ends }) => !ends.some(staysLocal)).map(({ table }) => table)];
}

/** 名字都要放得进 PostgreSQL；一张表的日志只能记在一个实体名下。 */
function checkTables(tables: readonly ServerTable[]): void {
  if (!tables.length)
    throw new SqlTemplateError('no entity syncs through the change log: pass the sync options in use');
  const owners = new Map<string, string>();
  for (const { schema, table, entity, columns } of tables) {
    const long = [schema, table, ...columns.map(([name]) => name)].find(name => Buffer.byteLength(name) > longestName);
    if (long) throw new SqlTemplateError(`${entity}: "${long}" is longer than ${longestName} bytes`);
    const name = `${schema}.${table}`;
    const owner = owners.get(name);
    if (owner) throw new SqlTemplateError(`${name} is the table of both ${owner} and ${entity}`);
    owners.set(name, entity);
  }
}

/** 一张表写成 JSON，一列一行，改动看得清；`$` 换成转义，不会碰上包着它的 `$tables$`。 */
function tableJson({ columns, ...table }: ServerTable): string {
  const lines = columns.map(column => `    ${JSON.stringify(column)}`).join(',\n');
  return `  ${JSON.stringify(table).slice(0, -1)},"columns":[\n${lines}\n  ]}`.replaceAll('$', '\\u0024');
}

/**
 * 照应用的实体定义生成「补齐」脚本：升级旧库时，把服务端的表补到应用要的样子，不留事情让人手工补。
 *
 * 只管走变更日志同步的实体（`full`、`filter`），做这几件事，已经齐了的不动，再跑一次什么都不变：
 * - 应用声明成 JSON、键值或数组，表里却是文本的列，改成 `jsonb`；
 * - 缺的列加上，允许为空，带上声明的默认值；外键列照声明的关系建外键，不建索引；
 * - 只在旧日志 `rx_change` 里有的值，填回新加的列，不触发业务表的触发器，不动更新时间，不写日志；外键指着的那一行
 *   已经不在的不填；
 * - 应用要求必填、表里却允许为空又没有默认值的列，带上声明的默认值；已经空着的行由后一步重建日志填；
 * - 没登记同步的表，用 `rx_enable_sync_for_table` 登记上。
 *
 * 早先建的多对多中间表没有 `id`，照两端的编号推出来，与设备算的（`junctionEntityId`）是同一个。
 *
 * 要人定的不代做：服务器上没有的表，登录用户只能按列读写的表缺的列，必填又没有值可填的列，要改类型却还被视图、策略
 * 这些用着的列。连同别的问题一次列全再报错，什么都不改。
 *
 * 输出不带 `BEGIN` / `COMMIT`：升级命令把几份脚本包在一个事务里，见包 README「照实体定义补齐旧库」。
 *
 * @param options - 参数
 * @returns SQL
 * @throws SqlTemplateError 没有要同步的实体、属性类型或 `onDelete` 不认识、关系的另一端不在清单里、两个实体用同一张表，或名字太长
 *
 * @example
 * ```ts
 * const sql = entityTablesSql({
 *   entities: [Todo, Project].map(getEntityMetadata),
 *   sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: 'supabase' } }
 * });
 * ```
 */
export function entityTablesSql(options: EntityTablesOptions): string {
  const tables = syncedTables(options);
  checkTables(tables);
  return renderTemplate(readTemplate('entity-tables'), {
    header: commentHeader(options.header),
    tables: tables.map(tableJson).join(',\n'),
    notify: options.notify ?? true
  });
}
