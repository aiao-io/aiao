/**
 * @fileoverview `@aiao/rxdb` 时代落盘的旧名，以及旧名与现名之间的换算（`rxdb` → `rx` 改名，系统 schema 10）。
 *
 * @remarks
 * 用旧名落盘的库有三种来源：npm 上的 0.0.28（系统 schema 7）与 0.0.29（系统 schema 9），以及开发分支上已经标成 8 的库。它们在新代码
 * 第一次 `connect()` 时被就地改成现名（执行步骤在 `legacy-system-upgrade.ts`），升级按目录探测、不看版本号。
 *
 * **旧名只许出现在本文件。** `scripts/audit/legacy-names.mjs` 的账本把本文件登记为迁移模块，别处再写旧名会被拦下；
 * 测试夹具要造旧库时用这里的反向换算，而不是自己再抄一份旧名。本文件不从包入口导出：核心命名门禁与 API 基线都不该看见旧名。
 *
 * 只放名字与纯函数。现名一律从实体元数据或现有常量推出来，不在这里手写第二份：系统表现名由迁移表实体的物理名
 * 推出前缀，密钥环、排他别名、水位前缀各取各自模块的常量。
 *
 * 冻结、**不改名**的落盘值不在这里：变更行 entityId 前缀 `__rxdb_change_id__:`、值信封键、提交与物化的哈希域、
 * 备份归档魔数。它们参与编码或内容寻址，改名即破坏存量数据，见 `requirements/legacy-name-ledger.json` 的 `frozen`。
 */

import {
  AiaoRxMigration,
  capabilityWatermarkName,
  EXCLUSION_VIOLATION_MESSAGE_PREFIX,
  getAiaoRxSystemVersionState,
  getEntityMetadata,
  parseCapabilityWatermark,
  RX_CHANGE_CODEC_VERSION,
  RX_SYSTEM_SCHEMA_VERSION,
  WorktreeTableSet
} from '@aiao/rx';
import { SQLITE_KEYRING_TABLE } from '../keyring/keyring-table.js';
import { quote_sql_identifier } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import { EXCLUSION_EXISTING_ALIAS } from '../table/exclusion_trigger_sql.js';

/**
 * 改名进入的系统 schema 版本。
 *
 * @remarks
 * 旧名库的水位一定低于它；反过来，旧名迁移表里出现不低于它的水位，就只能是升级留下的墓碑（见 {@link isLegacyTombstone}）。
 * 这是一个历史事实，不随 `RX_SYSTEM_SCHEMA_VERSION` 往后走。
 */
export const LEGACY_NAMES_RETIRED_AT_SYSTEM_SCHEMA = 10;

/** 旧名系统表的物理名前缀：`<命名空间>$<表名>`，两段都是 `rxdb`。 */
const LEGACY_SYSTEM_TABLE_PREFIX = 'rxdb$rxdb_';

/** 旧名迁移表（主表集物理名）：连接引导先问它在不在，墓碑也是它。 */
export const LEGACY_MIGRATION_TABLE = 'rxdb$rxdb_migration';

/**
 * 用旧名落过盘的系统表，按历史冻结。
 *
 * @remarks
 * 核心 5 张（迁移、变更、分支、同步游标、授权快照）、同步插件 3 张、工作树插件 12 张。不含密钥环——它没有实体，
 * 名字也不带命名空间前缀，见 {@link LEGACY_KEYRING_TABLE}。
 *
 * 清单只会因为「漏了一张曾经用旧名落盘的表」而变，不会因为现在新加了表而变：改名之后才有的表从来没有旧名。
 * 现名由 {@link currentSystemTableName} 推出，`shared-legacy-upgrade.suite.ts` 把推出来的现名与各实体元数据逐张比对。
 */
export const LEGACY_SYSTEM_TABLES: readonly string[] = [
  LEGACY_MIGRATION_TABLE,
  'rxdb$rxdb_change',
  'rxdb$rxdb_branch',
  'rxdb$rxdb_sync',
  'rxdb$rxdb_grant_state',
  'rxdb$rxdb_sync_bucket_progress',
  'rxdb$rxdb_sync_bucket_row',
  'rxdb$rxdb_sync_identity_binding',
  'rxdb$rxdb_worktree',
  'rxdb$rxdb_commit',
  'rxdb$rxdb_commit_branch_ref',
  'rxdb$rxdb_commit_capability',
  'rxdb$rxdb_commit_change_set',
  'rxdb$rxdb_commit_fork_point',
  'rxdb$rxdb_working_tree_activation',
  'rxdb$rxdb_working_tree_entry',
  'rxdb$rxdb_working_tree_materialization_page',
  'rxdb$rxdb_working_tree_materialization_stage',
  'rxdb$rxdb_working_tree_restore_session',
  'rxdb$rxdb_working_tree_state'
];

/**
 * 改名（系统 schema 10）之后才有的系统表的现名：从来没有用旧名落过盘，升级时没有要改名的表。
 *
 * @remarks
 * 新加系统表时登记在这里，`shared-legacy-upgrade.suite.ts` 才分得清「改名之后新加的」与「旧名清单漏了的」。
 */
export const SYSTEM_TABLES_BORN_AFTER_RENAME: readonly string[] = ['rx$rx_commit_shallow'];

/** 加密适配器的密钥环单例表旧名（裸表名，没有命名空间前缀）。 */
export const LEGACY_KEYRING_TABLE = 'rxdb_db_keyring';

/** 恢复进行中标记表的旧名：0.0.29 及更早恢复到一半崩溃留下的就是它。 */
export const LEGACY_RESTORE_MARKER_TABLE = 'rxdb$restore_in_progress';

/**
 * 搜索插件 FTS 触发器调用的 CJK bigram 函数旧名。
 *
 * @remarks
 * 旧库里已经落盘的 FTS 触发器按名调用它，升级不改写这些触发器（它们归搜索插件管，插件的漂移检测会按现名重建），
 * 所以客户端要把它与现名同时注册。搜索插件的漂移检测把旧库的触发器都重建过之后，这个别名可以去掉。
 */
export const LEGACY_FTS_BIGRAM_SQL_FUNCTION = 'rxdb_fts_bigram';

/** 排他触发器违约消息的旧前缀（落在触发器正文的字符串字面量里）。 */
const LEGACY_EXCLUSION_VIOLATION_MESSAGE_PREFIX = 'rxdb:exclusion_violation:';

/** 排他触发器里已有行的旧别名。 */
const LEGACY_EXCLUSION_EXISTING_ALIAS = 'rxdb_existing';

/** 迁移表行名的旧前缀与现前缀：只换这一段，后面的内容（版本号、能力三元组、身份键）原样保留。 */
const LEGACY_ROW_NAME_PREFIX = '__rxdb_';
const CURRENT_ROW_NAME_PREFIX = '__rx_';

/** 旧系统 schema 水位行前缀。 */
const LEGACY_SYSTEM_SCHEMA_WATERMARK_PREFIX = '__rxdb_system_schema__:';

/** 旧变更编码水位行前缀。 */
const LEGACY_CHANGE_CODEC_WATERMARK_PREFIX = '__rxdb_change_codec__:';

/** 旧能力认领行前缀；行里的包说明符也要换成现包名。 */
const LEGACY_CAPABILITY_WATERMARK_PREFIX = '__rxdb_capability__:';

/** 要改名的行名族：按前缀认。 */
const LEGACY_ROW_NAME_FAMILIES: readonly string[] = [
  LEGACY_SYSTEM_SCHEMA_WATERMARK_PREFIX,
  LEGACY_CHANGE_CODEC_WATERMARK_PREFIX,
  LEGACY_CAPABILITY_WATERMARK_PREFIX,
  '__rxdb_identity__:'
];

/** 要改名的行名：整名匹配。 */
const LEGACY_ROW_NAMES: readonly string[] = ['__rxdb_identity_claim__'];

/** 旧引导指纹行前缀：指纹换了算法，旧行本就作废，升级时删掉而不是改名。 */
const LEGACY_BOOTSTRAP_ROW_PREFIX = '__rxdb_bootstrap__';

/** 包说明符：旧包族 `@aiao/rxdb-*` 与核心包 `@aiao/rxdb`。 */
const LEGACY_PACKAGE_SCOPE_PREFIX = '@aiao/rxdb-';
const CURRENT_PACKAGE_SCOPE_PREFIX = '@aiao/rx-';
const LEGACY_CORE_PACKAGE = '@aiao/rxdb';
const CURRENT_CORE_PACKAGE = '@aiao/rx';

/** 标识符字符：前后紧挨着它就不是一个完整的名字（`rxdb$rxdb_sync` 不能命中 `rxdb$rxdb_sync_bucket_row` 的前半截）。 */
const IDENTIFIER_CHAR = String.raw`[\p{L}\p{N}_$]`;

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

let tableNamePairs: ReadonlyMap<string, string> | undefined;

/**
 * 旧名 → 现名的全表（系统表 + 密钥环），第一次用到时才算：实体元数据在模块求值时可能还没登记完。
 *
 * @returns 旧名 → 现名
 * @throws Error 迁移表实体的物理名不再以旧名的同一个后缀结尾时——前缀就推不出来了，必须回来改这里
 */
const legacyToCurrentTables = (): ReadonlyMap<string, string> => {
  if (tableNamePairs) return tableNamePairs;
  const suffix = LEGACY_MIGRATION_TABLE.slice(LEGACY_SYSTEM_TABLE_PREFIX.length);
  const currentMigrationTable = get_table_name_by_metadata(getEntityMetadata(AiaoRxMigration), WorktreeTableSet.MAIN);
  if (!currentMigrationTable.endsWith(suffix)) {
    throw new Error(`系统表现名 ${currentMigrationTable} 不再以 ${suffix} 结尾，推不出旧名对应的现名前缀`);
  }
  const currentPrefix = currentMigrationTable.slice(0, currentMigrationTable.length - suffix.length);
  const pairs = new Map<string, string>(
    LEGACY_SYSTEM_TABLES.map(legacy => [legacy, `${currentPrefix}${legacy.slice(LEGACY_SYSTEM_TABLE_PREFIX.length)}`])
  );
  pairs.set(LEGACY_KEYRING_TABLE, SQLITE_KEYRING_TABLE);
  tableNamePairs = pairs;
  return pairs;
};

/**
 * 旧名系统表（或旧名密钥环）的现名。
 *
 * @param legacyTable - {@link LEGACY_SYSTEM_TABLES} 之一，或 {@link LEGACY_KEYRING_TABLE}
 * @returns 现名
 * @throws Error 给的不是一张已知的旧名表时
 */
export const currentSystemTableName = (legacyTable: string): string => {
  const current = legacyToCurrentTables().get(legacyTable);
  if (current === undefined) throw new Error(`${legacyTable} 不是已知的旧名系统表`);
  return current;
};

/**
 * 现名系统表的旧名：{@link currentSystemTableName} 的反向，供测试夹具造旧库。
 *
 * @param currentTable - 现名
 * @returns 旧名；这张表没有旧名（改名之后才有，或不是系统表）时为 `undefined`
 */
export const legacySystemTableName = (currentTable: string): string | undefined => {
  for (const [legacy, current] of legacyToCurrentTables()) {
    if (current === currentTable) return legacy;
  }
  return undefined;
};

/**
 * 一段 SQL 文本里，把作为完整标识符出现的名字按表换掉（一遍扫完，换出来的结果不会被再换一次）。
 *
 * @param sql - SQL 文本
 * @param pairs - 原名 → 新名
 * @returns 换过之后的文本
 */
const renameIdentifiers = (sql: string, pairs: ReadonlyMap<string, string>): string => {
  if (pairs.size === 0) return sql;
  const alternatives = [...pairs.keys()].map(escapeRegExp).join('|');
  const pattern = new RegExp(`(?<!${IDENTIFIER_CHAR})(?:${alternatives})(?!${IDENTIFIER_CHAR})`, 'gu');
  return sql.replace(pattern, name => pairs.get(name) ?? name);
};

/** 触发器正文里要换的标识符：旧名系统表与排他别名（旧 → 现）。 */
const triggerIdentifierPairs = (): ReadonlyMap<string, string> =>
  new Map([...legacyToCurrentTables(), [LEGACY_EXCLUSION_EXISTING_ALIAS, EXCLUSION_EXISTING_ALIAS]]);

/**
 * 把触发器正文里的旧名换成现名：系统表引用、排他触发器的违约消息前缀与已有行别名。
 *
 * @param sql - `sqlite_master.sql` 里的 `CREATE TRIGGER` 文本
 * @returns 换过之后的文本；没有旧名时原样返回（调用方据此判断这条触发器要不要重建）
 *
 * @remarks
 * 只换完整标识符与违约消息字面量的开头，冻结的落盘值（变更行 entityId 前缀、值信封键）不在换的范围里，
 * 它们出现在变更触发器的字符串字面量里，必须原样保留。FTS 触发器调用的 bigram 函数旧名也不换，理由见
 * {@link LEGACY_FTS_BIGRAM_SQL_FUNCTION}。
 */
export const currentTriggerSql = (sql: string): string =>
  renameIdentifiers(sql, triggerIdentifierPairs())
    .split(`'${LEGACY_EXCLUSION_VIOLATION_MESSAGE_PREFIX}`)
    .join(`'${EXCLUSION_VIOLATION_MESSAGE_PREFIX}`);

/**
 * {@link currentTriggerSql} 的反向，供测试夹具造旧库：系统表、密钥环、排他别名与违约前缀、FTS bigram 函数换回旧名。
 *
 * @param sql - 现名库里的 `CREATE` 文本
 * @param ftsBigramFunction - 现名 bigram 函数名（由调用方从 `fts5` 模块取，本文件不 import 它，免得与它成环）
 * @returns 旧名文本；索引名不在这里换，见 {@link legacyIndexName}
 */
export const legacySchemaSql = (sql: string, ftsBigramFunction: string): string => {
  const pairs = new Map<string, string>([...triggerIdentifierPairs()].map(([legacy, current]) => [current, legacy]));
  pairs.set(ftsBigramFunction, LEGACY_FTS_BIGRAM_SQL_FUNCTION);
  return renameIdentifiers(sql, pairs)
    .split(`'${EXCLUSION_VIOLATION_MESSAGE_PREFIX}`)
    .join(`'${LEGACY_EXCLUSION_VIOLATION_MESSAGE_PREFIX}`);
};

/**
 * 旧名系统表上的索引改名之后叫什么：索引名里嵌的是物理表名（`idx_<物理表名>_<属性>`），把那一段换成现名。
 *
 * @param indexName - 旧索引名
 * @param legacyTable - 索引所在的旧名表
 * @returns 新索引名；索引名里不含旧表名时原样返回
 */
export const currentIndexName = (indexName: string, legacyTable: string): string =>
  indexName.split(legacyTable).join(currentSystemTableName(legacyTable));

/**
 * {@link currentIndexName} 的反向，供测试夹具造旧库。
 *
 * @param indexName - 现索引名
 * @param currentTable - 索引所在的现名表
 * @returns 旧索引名；这张表没有旧名时原样返回
 */
export const legacyIndexName = (indexName: string, currentTable: string): string => {
  const legacy = legacySystemTableName(currentTable);
  return legacy === undefined ? indexName : indexName.split(currentTable).join(legacy);
};

/** `CREATE [UNIQUE] INDEX [IF NOT EXISTS] <名字> ON …` 里的名字那一段。 */
const INDEX_NAME_PATTERN =
  /^(\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?)("(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|[^\s(]+)(\s+ON\b)/i;

/**
 * 把 `CREATE INDEX` 文本里的索引名换掉，其余部分（表、列、`WHERE`）原样保留。
 *
 * @param sql - `sqlite_master.sql` 里的建索引文本
 * @param indexName - 新索引名
 * @returns 换过名字的建索引文本
 * @throws Error 文本不是一条认得出名字的 `CREATE INDEX` 时（SQLite 没有 `RENAME INDEX`，只能删了按新名重建，认不出来就不能猜）
 */
export const renameIndexSql = (sql: string, indexName: string): string => {
  const match = INDEX_NAME_PATTERN.exec(sql);
  if (!match) throw new Error(`认不出建索引语句里的索引名：${sql}`);
  return `${match[1]}${quote_sql_identifier(indexName)}${match[3]}${sql.slice(match[0].length)}`;
};

/**
 * 能力认领行里的包说明符换成现包名：旧包族 `@aiao/rxdb-*` → `@aiao/rx-*`，核心包同理；第三方包名原样。
 *
 * @param packageSpecifier - 行里记的包说明符
 * @returns 现包名
 */
const currentPackageSpecifier = (packageSpecifier: string): string => {
  if (packageSpecifier === LEGACY_CORE_PACKAGE) return CURRENT_CORE_PACKAGE;
  if (!packageSpecifier.startsWith(LEGACY_PACKAGE_SCOPE_PREFIX)) return packageSpecifier;
  return `${CURRENT_PACKAGE_SCOPE_PREFIX}${packageSpecifier.slice(LEGACY_PACKAGE_SCOPE_PREFIX.length)}`;
};

/** {@link currentPackageSpecifier} 的反向。 */
const legacyPackageSpecifier = (packageSpecifier: string): string => {
  if (packageSpecifier === CURRENT_CORE_PACKAGE) return LEGACY_CORE_PACKAGE;
  if (!packageSpecifier.startsWith(CURRENT_PACKAGE_SCOPE_PREFIX)) return packageSpecifier;
  return `${LEGACY_PACKAGE_SCOPE_PREFIX}${packageSpecifier.slice(CURRENT_PACKAGE_SCOPE_PREFIX.length)}`;
};

/**
 * 认领行换包说明符：先按现前缀读出三元组，换掉第三段再编回去（三段的切法只在核心里有一份）。
 *
 * @param name - 已换成现前缀的认领行
 * @param mapSpecifier - 包说明符的换法
 * @returns 新行名
 */
const withPackageSpecifier = (name: string, mapSpecifier: (specifier: string) => string): string => {
  const claim = parseCapabilityWatermark(name);
  if (!claim) throw new Error(`${name} 不是能力认领行`);
  return capabilityWatermarkName({ ...claim, packageSpecifier: mapSpecifier(claim.packageSpecifier) });
};

/**
 * 旧迁移表里一行的现名。
 *
 * @param name - 旧库迁移表 `name` 列的一行
 * @returns 现名；`null` 表示这行要删（旧引导指纹）；`undefined` 表示这行不带旧名（用户迁移、搜索插件的安装记录……），原样保留
 * @throws MalformedAiaoRxCapabilityWatermarkError 旧认领行读不出三元组时（与核心守卫同口径：读不懂就不放行）
 */
export const currentMigrationRowName = (name: string): string | null | undefined => {
  if (name.startsWith(LEGACY_BOOTSTRAP_ROW_PREFIX)) return null;
  const known = LEGACY_ROW_NAME_FAMILIES.some(prefix => name.startsWith(prefix)) || LEGACY_ROW_NAMES.includes(name);
  if (!known) return undefined;
  const renamed = `${CURRENT_ROW_NAME_PREFIX}${name.slice(LEGACY_ROW_NAME_PREFIX.length)}`;
  return name.startsWith(LEGACY_CAPABILITY_WATERMARK_PREFIX) ?
      withPackageSpecifier(renamed, currentPackageSpecifier)
    : renamed;
};

/**
 * {@link currentMigrationRowName} 的反向，供测试夹具造旧库：现名的行名族与引导指纹行换回旧前缀，能力行换回旧包名。
 *
 * @param name - 现库迁移表 `name` 列的一行
 * @returns 旧名；不属于这些行名族的行原样返回
 */
export const legacyMigrationRowName = (name: string): string => {
  const legacyBootstrap = `${CURRENT_ROW_NAME_PREFIX}${LEGACY_BOOTSTRAP_ROW_PREFIX.slice(LEGACY_ROW_NAME_PREFIX.length)}`;
  if (name.startsWith(legacyBootstrap)) {
    return `${LEGACY_BOOTSTRAP_ROW_PREFIX}${name.slice(legacyBootstrap.length)}`;
  }
  const legacy = `${LEGACY_ROW_NAME_PREFIX}${name.slice(CURRENT_ROW_NAME_PREFIX.length)}`;
  if (!name.startsWith(CURRENT_ROW_NAME_PREFIX) || currentMigrationRowName(legacy) === undefined) return name;
  if (!legacy.startsWith(LEGACY_CAPABILITY_WATERMARK_PREFIX)) return legacy;
  const current = withPackageSpecifier(name, legacyPackageSpecifier);
  return `${LEGACY_ROW_NAME_PREFIX}${current.slice(CURRENT_ROW_NAME_PREFIX.length)}`;
};

/**
 * 旧前缀的系统 schema 水位行。
 *
 * @param version - 版本号
 * @returns 行名
 */
export const legacySystemSchemaWatermark = (version: number): string =>
  `${LEGACY_SYSTEM_SCHEMA_WATERMARK_PREFIX}${version}`;

/**
 * 旧前缀的变更编码水位行。
 *
 * @param version - 版本号
 * @returns 行名
 */
export const legacyChangeCodecWatermark = (version: number): string =>
  `${LEGACY_CHANGE_CODEC_WATERMARK_PREFIX}${version}`;

/**
 * 升级后留在旧名迁移表（墓碑）里的两行：当前系统 schema 与变更编码的旧前缀水位。
 *
 * @returns 两个行名
 *
 * @remarks
 * 0.0.28、0.0.29 的客户端重开升级过的库，按旧名问「迁移表在不在」得到「在」，读到这两行，在 `migrateSystemSchema()`
 * 里按版本号拒绝打开（`stored=10, supported=7` 或 `supported=9`），与它今天遇到更高版本的库是同一条路径，业务数据一行不动。
 * 不留这张表，它会把库当成新库去建表，报的是「表已存在」，而且不保证不改库。
 */
export const legacyTombstoneRowNames = (): readonly string[] => [
  legacySystemSchemaWatermark(RX_SYSTEM_SCHEMA_VERSION),
  legacyChangeCodecWatermark(RX_CHANGE_CODEC_VERSION)
];

/**
 * 旧前缀的水位行（系统 schema 或变更编码）。
 *
 * @param name - 迁移表的一行
 * @returns 是否为旧前缀水位行
 */
const isLegacyWatermarkRow = (name: string): boolean =>
  name.startsWith(LEGACY_SYSTEM_SCHEMA_WATERMARK_PREFIX) || name.startsWith(LEGACY_CHANGE_CODEC_WATERMARK_PREFIX);

/**
 * 旧名迁移表是不是升级留下的墓碑：里面有不低于改名版本的系统 schema 水位。
 *
 * @param names - 旧名迁移表的全部行名
 * @returns 是否为墓碑
 * @throws UnsupportedAiaoRxSystemVersionError 水位行的版本段读不出来时（与核心读水位同一个原语）
 *
 * @remarks
 * 真正的旧库水位只会是 7、8、9：改名就发生在 10，旧代码写不出 10。墓碑之后被旧客户端重开过，会多出它在被版本号
 * 拒绝之前写下的行（能力认领、插件迁移名），它们不影响这个判断。
 */
export const isLegacyTombstone = (names: readonly string[]): boolean => {
  const watermarks = names.filter(isLegacyWatermarkRow).map(name => currentMigrationRowName(name));
  const state = getAiaoRxSystemVersionState(watermarks.filter((name): name is string => typeof name === 'string'));
  return state.schemaVersion >= LEGACY_NAMES_RETIRED_AT_SYSTEM_SCHEMA;
};

/**
 * 墓碑是否干净：只剩旧前缀的水位行。被旧客户端重开过的墓碑会多出别的行，要清回来。
 *
 * @param names - 旧名迁移表的全部行名
 * @returns 是否为干净的墓碑
 */
export const isCanonicalLegacyTombstone = (names: readonly string[]): boolean =>
  isLegacyTombstone(names) && names.every(isLegacyWatermarkRow);

/** 墓碑里只留旧前缀水位行；其余行（旧客户端被拒之前写下的）要删。 */
export const isLegacyTombstoneResidueRow = (name: string): boolean => !isLegacyWatermarkRow(name);

/**
 * 旧名升级要做什么，只看目录：
 *
 * - `none`：没有旧名迁移表。新库、已经是现名的库都在这里。
 * - `upgrade`：旧名迁移表在、现名迁移表不在，旧名迁移表不是墓碑：就地改名。
 * - `cleanup-tombstone`：两张都在，旧名那张是墓碑：库已经升级过，清掉旧客户端重开时留下的残渣。
 * - `cleanup-empty`：两张都在，旧名那张是空表：删掉空表。
 * - `conflict`：两张都在且旧名那张有真实内容，或者只剩一张墓碑却没有现名迁移表：不择一，报错。
 */
export type LegacyUpgradeAction = 'none' | 'upgrade' | 'cleanup-tombstone' | 'cleanup-empty' | 'conflict';

/**
 * 按目录判定旧名升级要做什么（不看版本号）。
 *
 * @param legacyMigrationRows - 旧名迁移表的全部行名；表不存在时为 `undefined`
 * @param currentMigrationTableExists - 现名迁移表在不在
 * @returns 要做的事，见 {@link LegacyUpgradeAction}
 *
 * @remarks
 * 墓碑却没有现名迁移表的库不能当旧库升级：把墓碑改成现名迁移表，库会带着一张只有水位行的迁移表被当成现名库打开，
 * 接入方迁移全部重跑。这种库只能是被人动过，报错交人处理。
 */
export const decideLegacyUpgrade = (
  legacyMigrationRows: readonly string[] | undefined,
  currentMigrationTableExists: boolean
): LegacyUpgradeAction => {
  if (legacyMigrationRows === undefined) return 'none';
  if (isLegacyTombstone(legacyMigrationRows)) return currentMigrationTableExists ? 'cleanup-tombstone' : 'conflict';
  if (!currentMigrationTableExists) return 'upgrade';
  return legacyMigrationRows.length === 0 ? 'cleanup-empty' : 'conflict';
};
