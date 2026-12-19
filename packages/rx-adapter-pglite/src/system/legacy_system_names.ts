/**
 * @fileoverview `@aiao/rxdb` 时代（0.0.28 的系统 schema 7、0.0.29 的 9，以及开发分支上标成 8 的库）PGlite 系统对象的旧名，
 * 与旧名 → 现名的改写规则。
 *
 * @remarks
 * **旧名只出现在这个模块里。** 升级（`upgrade_legacy_system_names.ts`）、密钥环的读路径护栏、恢复后的核对都从这里取旧名，
 * 别处一个 `rxdb` 字面量都不写：旧名散在各处，删兼容窗口时就找不全。模块不从包入口导出——它不是公开 API，
 * 进了入口就进了 api-baseline，还要过核心的公开导出命名门禁。
 *
 * 规则只有一条：系统标识符里的 `rxdb` 段换成 `rx`（schema `rxdb` → `rx`、表 `rxdb_X` → `rx_X`、索引
 * `idx_rxdb_rxdb_X_…` → `idx_rx_rx_X_…`、外键 `rxdb.rxdb_X_…_fk` → `rx.rx_X_…_fk`、迁移表行名 `__rxdb_…` → `__rx_…`）。
 * 例外两类，都写在下面：
 * - 名字超过 63 字节被 PostgreSQL 截短过的索引：截短发生在拼接之后，旧名少了的那几个字节规则推不回来，
 *   要按实体元数据逐条登记（{@link LEGACY_TRUNCATED_INDEX_RENAMES}）；
 * - PostgreSQL 自己起的名字（主键 `<表>_pkey`、序列 `<表>_<列>_seq`、非空约束 `<表>_<列>_not_null`）：
 *   按 PostgreSQL 的取名算法用现名重算（{@link makePostgresObjectName}），不做字符串替换。
 *
 * D 类冻结值（变更行 `entityId` 前缀 `__rxdb_change_id__:`、值信封键 `$rxdbChangeValue`）**不在**改写范围：
 * 触发器函数体的改写只换系统表名与 GUC 两个记号，见 {@link LEGACY_TRIGGER_BODY_REWRITES}。
 *
 * 旧 → 新清单（PGlite）：
 * | 对象 | 旧名 | 现名 | 怎么改 |
 * | --- | --- | --- | --- |
 * | 系统 schema | `rxdb` | `rx` | `ALTER SCHEMA … RENAME`；之后重建只含墓碑迁移表的 `rxdb` |
 * | 系统表 | `rxdb.rxdb_X`（由 {@link CURRENT_SYSTEM_TABLE_NAMES} 反推） | `rx.rx_X` | 按目录逐张 `RENAME` |
 * | 密钥环 | `rxdb_db_keyring`（`search_path`，即 `public`） | `rx_db_keyring` | 同事务 `RENAME`，读路径另有护栏 |
 * | 序列 | `rxdb_change_id_seq`、`rxdb_migration_id_seq` | `rx_change_id_seq`、`rx_migration_id_seq` | {@link makePostgresObjectName} 重算 |
 * | 主键 / 非空约束 | `<旧表>_pkey`、`<旧表>_<列>_not_null` | `<现表>_pkey`、`<现表>_<列>_not_null` | 同上 |
 * | 外键 | `rxdb.rxdb_X_<列>_fk` | `rx.rx_X_<列>_fk` | 换段 |
 * | 索引 | `idx_rxdb_rxdb_X_<属性>`、`idx_rxdb_X_<索引>` | `idx_rx_rx_X_<属性>`、`idx_rx_X_<索引>` | 换段；截短的查 {@link LEGACY_TRUNCATED_INDEX_RENAMES} |
 * | 通知触发器 / 频道 | `rxdb_{change,branch,migration}_notify_trigger`、`rxdb_*_notify` | `rx_*_notify_trigger`、`rx_*_notify` | 删旧重建；频道随表名 |
 * | 变更触发器函数体 | `"rxdb"."rxdb_change"`、`rxdb.transaction_id` | `"rx"."rx_change"`、`rx.transaction_id` | 重建，或只换这两个记号 |
 * | 迁移表行名 | `__rxdb_…`（能力行包名 `@aiao/rxdb-…`） | `__rx_…`（`@aiao/rx-…`） | 改写；旧引导指纹删除 |
 * | 恢复标记 IndexedDB 库 | {@link LEGACY_PGLITE_RESTORE_MARKER_DATABASE} | `rx-pglite-restore` | 两边都读、都删，只写现名 |
 */
import { capabilityWatermarkName, parseCapabilityWatermark, RX_CAPABILITY_WATERMARK_PREFIX } from '@aiao/rx';

/** 0.0.29 及更早的系统 schema：全部系统表都在它下面。升级之后它只剩一张墓碑迁移表。 */
export const LEGACY_SYSTEM_SCHEMA = 'rxdb';

/** 旧名迁移表；升级后在 {@link LEGACY_SYSTEM_SCHEMA} 里留下的墓碑表也叫这个名字。 */
export const LEGACY_MIGRATION_TABLE = 'rxdb_migration';

/** 旧名迁移表的完全限定名，可直接拼进 SQL。 */
export const LEGACY_MIGRATION_TABLE_REFERENCE = `"${LEGACY_SYSTEM_SCHEMA}"."${LEGACY_MIGRATION_TABLE}"`;

/** 旧名的变更日志表。墓碑残渣里它有行，说明旧客户端真的在这库上写过，不能当残渣删。 */
export const LEGACY_CHANGE_TABLE = 'rxdb_change';

/** 旧名的分支表，理由同 {@link LEGACY_CHANGE_TABLE}。 */
export const LEGACY_BRANCH_TABLE = 'rxdb_branch';

/**
 * 现名的系统表全集（核心 5 + 同步插件 3 + 工作树插件 13），旧名由 {@link toLegacySystemName} 反推。
 *
 * @remarks
 * 运行时的升级不靠这张表：它按目录枚举旧 schema 里的每一张 `rxdb_` 表，按规则改名，所以没装某个插件的进程
 * 照样把那个插件的表改对。这张表是规则的对照：spec 断言它与三处实体元数据逐张相等、且规则在它上面可逆，
 * 新增系统表时漏改规则会在那里红。密钥环表不是实体，单列在 {@link LEGACY_KEYRING_TABLE}。
 */
export const CURRENT_SYSTEM_TABLE_NAMES: readonly string[] = Object.freeze([
  'rx_branch',
  'rx_change',
  'rx_migration',
  'rx_sync',
  'rx_grant_state',
  'rx_sync_bucket_progress',
  'rx_sync_bucket_row',
  'rx_sync_identity_binding',
  'rx_worktree',
  'rx_commit',
  'rx_commit_branch_ref',
  'rx_commit_capability',
  'rx_commit_change_set',
  'rx_commit_fork_point',
  'rx_commit_shallow',
  'rx_working_tree_activation',
  'rx_working_tree_entry',
  'rx_working_tree_materialization_page',
  'rx_working_tree_materialization_stage',
  'rx_working_tree_restore_session',
  'rx_working_tree_state'
]);

/** 旧名的密钥环单例表：裸 SQL 建在 `search_path` 的第一个 schema（`public`）里，不在系统 schema 下。 */
export const LEGACY_KEYRING_TABLE = 'rxdb_db_keyring';

/** 0.0.29 及更早的事务 ID GUC：旧触发器函数体按这个名字读事务 ID。 */
export const LEGACY_TRANSACTION_ID_SETTING = 'rxdb.transaction_id';

/** 0.0.29 及更早的恢复标记 IndexedDB 库名。崩溃留下的旧标记同样表示「上次恢复没做完」。 */
export const LEGACY_PGLITE_RESTORE_MARKER_DATABASE = 'rxdb-pglite-restore';

/**
 * 触发器函数体里要换掉的两个记号：变更日志表与事务 ID GUC。
 *
 * @remarks
 * 函数体是文本，改表名、改 schema 都不会改写它：漏改的话业务写入要么报「表不存在」，要么新代码设 `rx.transaction_id`、
 * 旧函数读 `rxdb.transaction_id`，撤销分组静默失效。只换这两个带引号的完整记号，D 类冻结的 `__rxdb_change_id__:`、
 * `$rxdbChangeValue` 原样保留——它们参与哈希与解码，改了就破坏存量。
 */
export const LEGACY_TRIGGER_BODY_REWRITES: ReadonlyArray<readonly [legacy: string, current: string]> = Object.freeze([
  ['"rxdb"."rxdb_change"', '"rx"."rx_change"'],
  [`'${LEGACY_TRANSACTION_ID_SETTING}'`, "'rx.transaction_id'"]
]);

/** 旧迁移表行名的公共前缀；现名把它换成 `__rx_`。 */
const LEGACY_MIGRATION_NAME_PREFIX = '__rxdb_';
const CURRENT_MIGRATION_NAME_PREFIX = '__rx_';

/** 旧系统 schema 水位行前缀：墓碑行与「这是不是墓碑」的判定都看它。 */
export const LEGACY_SYSTEM_SCHEMA_WATERMARK_PREFIX = '__rxdb_system_schema__:';

/** 旧变更编码水位行前缀。 */
export const LEGACY_CHANGE_CODEC_WATERMARK_PREFIX = '__rxdb_change_codec__:';

/**
 * 旧引导指纹行前缀。指纹是对系统迁移链求的哈希，改名后的库链不同，旧指纹本来就作废，升级时整行删掉，
 * 让下一次连接完整走一遍引导。
 */
const LEGACY_BOOTSTRAP_FINGERPRINT_PREFIX = '__rxdb_bootstrap__';

/** 旧包名；能力认领行里的包说明符是给用户看的安装提示，旧包名已废弃，升级时一并改写。 */
const LEGACY_PACKAGE_SCOPE = '@aiao/rxdb';
const CURRENT_PACKAGE_SCOPE = '@aiao/rx';

/**
 * 改名发生在系统 schema 10：墓碑表里写的就是这个号，旧客户端（0.0.28 只认到 7、0.0.29 只认到 9）读到它按版本拒绝。
 *
 * @remarks
 * **冻结为 10，不跟 `RX_SYSTEM_SCHEMA_VERSION` 走。** 读墓碑的只有旧名那一代客户端（0.0.28、0.0.29），它们只需要一个比 9 大的号；
 * 而新客户端靠「旧名迁移表里有 ≥ 10 的旧前缀水位」认出墓碑——这个号是旧名那一代写不出来的。
 * 跟着常量涨，未来版本升级的墓碑与本版留下的墓碑就成了两种形状。
 */
export const LEGACY_TOMBSTONE_SYSTEM_SCHEMA_VERSION = 10;

/** 墓碑表里恰好这两行：旧客户端读到系统 schema 10 即抛「版本过高」，不会把库当成新库重建。 */
export const LEGACY_TOMBSTONE_ROWS: readonly string[] = Object.freeze([
  `${LEGACY_SYSTEM_SCHEMA_WATERMARK_PREFIX}${LEGACY_TOMBSTONE_SYSTEM_SCHEMA_VERSION}`,
  `${LEGACY_CHANGE_CODEC_WATERMARK_PREFIX}1`
]);

/**
 * 建墓碑的 DDL：旧 schema + 与 0.0.28 同形的迁移表（`id` 自增主键、`name` 非空且唯一、`executedAt` 非空）。
 *
 * @remarks
 * 形状照抄 0.0.28 的 `RxDBMigration`：旧客户端经仓储读它时按实体元数据列全部列，少一列就是一条 SQL 错误，
 * 而不是干净的版本错误。不复用现名表的结构（`LIKE`）：自增默认值会指到现名序列上，两张表从此共用一个计数器。
 */
export const LEGACY_TOMBSTONE_DDL: readonly string[] = Object.freeze([
  `CREATE SCHEMA "${LEGACY_SYSTEM_SCHEMA}"`,
  `CREATE TABLE ${LEGACY_MIGRATION_TABLE_REFERENCE} (
    "id" serial PRIMARY KEY,
    "name" varchar NOT NULL,
    "executedAt" timestamptz NOT NULL
  )`,
  `CREATE UNIQUE INDEX "idx_rxdb_rxdb_migration_name" ON ${LEGACY_MIGRATION_TABLE_REFERENCE} ("name")`
]);

/** 往墓碑表写那两行水位；参数 `$1` 是 {@link LEGACY_TOMBSTONE_ROWS}。 */
export const LEGACY_TOMBSTONE_INSERT_SQL = `INSERT INTO ${LEGACY_MIGRATION_TABLE_REFERENCE} ("name", "executedAt")
  SELECT unnest($1::text[]), now()`;

/**
 * 名字超过 63 字节、被 PostgreSQL 截短过的旧索引名 → 现名。
 *
 * @remarks
 * PostgreSQL 先拼全名再截到 63 字节：旧名里每个 `rxdb` 比 `rx` 长 2 字节，截掉的尾巴也就多 2 字节，
 * 规则替换只能得到「现名少两个字符」的样子——`reconcileEntityIndexes` 每次连接按现名
 * `CREATE INDEX IF NOT EXISTS`，名字对不上就再建一份重复索引。这里逐条登记，值由实体元数据按两套名字分别拼接再截短得出，
 * spec 断言与三处系统实体（核心、同步插件、工作树插件）的全部索引逐条相等。不在表里的截短名只可能来自本版本不认识的表，
 * 没有代码会按现名重建它们，按规则改名即可。
 */
export const LEGACY_TRUNCATED_INDEX_RENAMES: ReadonlyMap<string, string> = new Map([
  [
    'idx_rxdb_working_tree_materialization_page_idx_working_tree_mat',
    'idx_rx_working_tree_materialization_page_idx_working_tree_mater'
  ],
  [
    'idx_rxdb_working_tree_materialization_stage_idx_working_tree_ma',
    'idx_rx_working_tree_materialization_stage_idx_working_tree_mate'
  ]
]);

/** 旧名里一个 `rxdb` 段：位于开头或紧跟 `_` / `.`，后面紧跟 `_` / `.`。 */
const LEGACY_SEGMENT = /(^|[_.])rxdb(?=[_.])/g;

/** 现名里一个 `rx` 段，形状同 {@link LEGACY_SEGMENT}。 */
const CURRENT_SEGMENT = /(^|[_.])rx(?=[_.])/g;

/**
 * 旧系统标识符 → 现名：把每个 `rxdb` 段换成 `rx`。
 *
 * @param legacyName - 旧表名、旧索引名、旧外键名等
 * @returns 现名；不含旧段的名字原样返回
 *
 * @example
 * ```ts
 * toCurrentSystemName('idx_rxdb_rxdb_migration_name'); // 'idx_rx_rx_migration_name'
 * toCurrentSystemName('rxdb.rxdb_change_branchId_fk'); // 'rx.rx_change_branchId_fk'
 * ```
 */
export const toCurrentSystemName = (legacyName: string): string => legacyName.replace(LEGACY_SEGMENT, '$1rx');

/**
 * 现名 → 旧系统标识符，{@link toCurrentSystemName} 的逆。用于由现名反推旧名（spec 对照与造旧库夹具）。
 *
 * @param currentName - 现名
 * @returns 旧名
 */
export const toLegacySystemName = (currentName: string): string => currentName.replace(CURRENT_SEGMENT, '$1rxdb');

/**
 * 旧名的索引 → 现名：截短过的按登记表，其余按规则。
 *
 * @param legacyName - 旧索引名
 * @returns 现名
 */
export const toCurrentIndexName = (legacyName: string): string =>
  LEGACY_TRUNCATED_INDEX_RENAMES.get(legacyName) ?? toCurrentSystemName(legacyName);

/**
 * 包说明符里的旧包名换成现名：`@aiao/rxdb-plugin-x` → `@aiao/rx-plugin-x`。别家的包原样返回。
 *
 * @param specifier - 能力认领行里的包说明符
 * @returns 现名包说明符
 */
export const upgradeLegacyPackageSpecifier = (specifier: string): string => {
  if (specifier === LEGACY_PACKAGE_SCOPE) return CURRENT_PACKAGE_SCOPE;
  if (!specifier.startsWith(`${LEGACY_PACKAGE_SCOPE}-`)) return specifier;
  return CURRENT_PACKAGE_SCOPE + specifier.slice(LEGACY_PACKAGE_SCOPE.length);
};

/**
 * 一行旧迁移表行名在现名库里该叫什么。
 *
 * @param name - 旧迁移表里的一行 `name`
 * @returns 现名；`null` 表示这一行要删（旧引导指纹）；用户自己的迁移名原样返回
 *
 * @remarks
 * 所有 `__rxdb_` 前缀的行（系统 schema / 变更编码水位、能力认领、身份绑定）只换前缀；能力认领行再把包说明符里的
 * 旧包名换成现名，否则未认领能力守卫报出的安装提示指向一个已经废弃的包。
 */
export const upgradeLegacyMigrationName = (name: string): string | null => {
  if (name.startsWith(LEGACY_BOOTSTRAP_FINGERPRINT_PREFIX)) return null;
  if (!name.startsWith(LEGACY_MIGRATION_NAME_PREFIX)) return name;
  const renamed = CURRENT_MIGRATION_NAME_PREFIX + name.slice(LEGACY_MIGRATION_NAME_PREFIX.length);
  if (!renamed.startsWith(RX_CAPABILITY_WATERMARK_PREFIX)) return renamed;
  const claim = parseCapabilityWatermark(renamed);
  if (!claim) return renamed;
  return capabilityWatermarkName({ ...claim, packageSpecifier: upgradeLegacyPackageSpecifier(claim.packageSpecifier) });
};

/** 一行迁移表记录：改写行名要用到的两列。 */
export interface LegacyMigrationRow {
  readonly id: number;
  readonly name: string;
}

/** 旧迁移表行名改写成现名的计划：先删、再改。 */
export interface LegacyMigrationRowRewrite {
  /** 要删的行：旧引导指纹，以及改名后与更早一行同名的重复行。 */
  readonly deletes: readonly number[];
  /** 要改名的行（`name` 是改后的现名）。 */
  readonly updates: readonly LegacyMigrationRow[];
}

/**
 * 算出旧迁移表行名改写成现名的计划。
 *
 * @param rows - 迁移表全部行
 * @returns 先删后改的计划；执行顺序不能反，否则改名撞上待删行的唯一索引
 *
 * @remarks
 * 改写之后可能撞名：0.0.28 写的 `__rxdb_capability__:workingTree:1:@aiao/rxdb-plugin-working-tree` 与包改名之后的开发构建
 * 写的 `__rxdb_capability__:workingTree:1:@aiao/rx-plugin-working-tree` 在同一个库里并存，改写后是同一行。
 * 它们说的是同一件事，留 `id` 最小的那一行（最先落库、`executedAt` 最接近真实执行时刻），与 `migrateSystemSchema` 去重
 * 同一口径；其余删掉，否则 `name` 上的唯一索引让改写失败、整个升级回滚。
 */
export const planLegacyMigrationRowRewrite = (rows: readonly LegacyMigrationRow[]): LegacyMigrationRowRewrite => {
  const keepers = new Map<string, LegacyMigrationRow>();
  const deletes: number[] = [];
  for (const row of [...rows].sort((left, right) => left.id - right.id)) {
    const target = upgradeLegacyMigrationName(row.name);
    if (target === null || keepers.has(target)) {
      deletes.push(row.id);
      continue;
    }
    keepers.set(target, row);
  }
  const updates = [...keepers]
    .filter(([target, row]) => target !== row.name)
    .map(([target, row]) => ({ id: row.id, name: target }));
  return { deletes, updates };
};

/**
 * 把旧迁移表的全部行名换成现名口径，供只读的核对使用（恢复后的版本与身份核对）。
 *
 * @param names - 旧迁移表的全部行名
 * @returns 现名口径的行名；旧引导指纹不计入
 */
export const upgradeLegacyMigrationNames = (names: readonly string[]): string[] =>
  names.map(upgradeLegacyMigrationName).filter((name): name is string => name !== null);

/**
 * 这一行是不是墓碑留下的水位：旧前缀的系统 schema 水位、且版本不低于改名发生的那一版。
 *
 * @param name - 旧名迁移表里的一行 `name`
 * @returns 是墓碑水位为 `true`
 *
 * @remarks
 * 旧名那一代（0.0.28、0.0.29）只写得出 ≤ 9 的旧前缀水位；看到 ≥ 10 就说明这张旧名迁移表是本模块的升级留下的，
 * 表里别的东西都是旧客户端被拒之前写下的残渣。
 */
export const isLegacyTombstoneWatermark = (name: string): boolean => {
  if (!name.startsWith(LEGACY_SYSTEM_SCHEMA_WATERMARK_PREFIX)) return false;
  const version = Number(name.slice(LEGACY_SYSTEM_SCHEMA_WATERMARK_PREFIX.length));
  return Number.isSafeInteger(version) && version >= LEGACY_TOMBSTONE_SYSTEM_SCHEMA_VERSION;
};

/** PostgreSQL 的标识符上限：`NAMEDATALEN - 1` 字节。 */
const MAX_IDENTIFIER_BYTES = 63;

const utf8 = new TextEncoder();

/**
 * 按 PostgreSQL 的 `pg_mbcliplen` 截短：不超过 `maxBytes` 字节，且不切断多字节字符。
 *
 * @param value - 原字符串
 * @param maxBytes - 字节上限，默认是标识符上限 63
 * @returns 截短后的字符串
 */
export const clipIdentifierBytes = (value: string, maxBytes: number = MAX_IDENTIFIER_BYTES): string => {
  let result = '';
  let bytes = 0;
  for (const character of value) {
    bytes += utf8.encode(character).length;
    if (bytes > maxBytes) break;
    result += character;
  }
  return result;
};

/**
 * PostgreSQL 给隐式对象起名的算法（`makeObjectName`）：`<名1>_<名2>_<标签>`，超长时先截较长的那一段。
 *
 * @param name1 - 表名
 * @param name2 - 列名；主键这类不带列的对象传 `null`
 * @param label - `pkey` / `seq` / `not_null` 等
 * @returns PostgreSQL 会为这个对象起的名字
 *
 * @remarks
 * 主键、`serial` 序列、PostgreSQL 18 的具名非空约束都由它起名，表改名时它们**不**跟着改。按旧名做字符串替换在不截短时
 * 碰巧对，截短时就错：旧表名多两个字节，截短点落在别处（`rx_working_tree_restore_ses_expectedWorkingTreeRevisio_not_null`
 * 这类）。这里照 PostgreSQL 源码（`src/backend/commands/indexcmds.c`）用现名重算，结果与新库逐字相同——
 * 端到端用例拿升级库与新库的目录逐项比对。重名时 PostgreSQL 还会追加序号，系统表上没有那种撞名，不处理。
 */
export const makePostgresObjectName = (name1: string, name2: string | null, label: string): string => {
  const overhead = (name2 === null ? 0 : 1) + label.length + 1;
  const available = MAX_IDENTIFIER_BYTES - overhead;
  let name1Bytes = utf8.encode(name1).length;
  let name2Bytes = name2 === null ? 0 : utf8.encode(name2).length;
  while (name1Bytes + name2Bytes > available) {
    if (name1Bytes > name2Bytes) name1Bytes--;
    else name2Bytes--;
  }
  const head = clipIdentifierBytes(name1, name1Bytes);
  const middle = name2 === null ? '' : `_${clipIdentifierBytes(name2, name2Bytes)}`;
  return `${head}${middle}_${label}`;
};
