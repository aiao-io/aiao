import type { AiaoRx } from '@aiao/rx';
import {
  AiaoRxBackupError,
  AiaoRxMigration,
  getAiaoRxBackupAuthDomain,
  getAiaoRxBackupConstraintFingerprint,
  getAiaoRxBackupSchemaFingerprint,
  getAiaoRxSystemVersionState,
  getEntityMetadata,
  RX_CHANGE_CODEC_VERSION,
  RX_SYSTEM_SCHEMA_VERSION,
  WorktreeTableSet,
  type AiaoRxBackupCompatibility,
  type AiaoRxSystemVersionState
} from '@aiao/rx';
import { PGlite, type Results } from '@electric-sql/pglite';
import { ADAPTER_NAME, type PGliteClientOptions } from '../pglite.interface.js';
import { LEGACY_MIGRATION_TABLE_REFERENCE, upgradeLegacyMigrationNames } from '../system/legacy_system_names.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';

/** 归档里记录的引擎名。 */
export const PGLITE_BACKUP_ENGINE = 'postgres';

/** 能执行只读查询的最小接口：PGlite 实例与 {@link IPGliteClient} 都满足。 */
export interface PGliteQueryable {
  query<T>(query: string, params?: unknown[]): Promise<Results<T>>;
}

/** 引擎版本与数据格式兼容键。 */
export interface PGliteEngineInfo {
  /** `SHOW server_version` 的原文。 */
  readonly version: string;
  /** `postgres-<major>`：PostgreSQL 只保证同一大版本内数据目录可互通。 */
  readonly compatibility: string;
}

/** 数据目录所在的存储后端；只有这两种声明支持备份与恢复。 */
export type PGliteBackupStorage =
  | { readonly kind: 'memory' }
  | {
      readonly kind: 'idb';
      /** `idb://` 之后的部分。 */
      readonly name: string;
      /** 规范化的 `dataDir` 原文，锁名与恢复标记都以它为键。 */
      readonly storageKey: string;
    };

/**
 * 由 `SHOW server_version` 的原文算出引擎信息。
 *
 * @remarks
 * 桌面 host 在目标库还不存在时就要回答引擎版本，拿到的是版本原文而不是可查询的运行时，
 * 所以兼容键的算法单独导出，两端共用。
 *
 * @param version - `SHOW server_version` 的原文，例如 `17.5`
 * @returns 引擎信息
 */
export const toPGliteEngineInfo = (version: string): PGliteEngineInfo => ({
  version,
  compatibility: `${PGLITE_BACKUP_ENGINE}-${version.split('.')[0]}`
});

/**
 * 读引擎版本并算出兼容键。
 *
 * @param db - 已就绪的 PGlite 或客户端
 * @returns 引擎信息
 */
export const readPGliteEngineInfo = async (db: PGliteQueryable): Promise<PGliteEngineInfo> => {
  const result = await db.query<{ server_version: string }>('SHOW server_version');
  return toPGliteEngineInfo(result.rows[0].server_version);
};

let probe: Promise<PGliteEngineInfo> | undefined;

/**
 * 当前 realm 里 PGlite 运行时的引擎信息。
 *
 * @remarks
 * 恢复必须在写入目标之前判定兼容性，而那时目标还不存在，只能另起一个一次性内存实例问版本。
 * 同一个 bundle 里 PGlite 的 PostgreSQL 版本是固定的，所以结果按 realm 缓存；失败不缓存。
 *
 * @returns 引擎信息
 */
export const probePGliteEngineInfo = (): Promise<PGliteEngineInfo> => {
  probe ??= (async () => {
    const pg = new PGlite();
    try {
      await pg.waitReady;
      return await readPGliteEngineInfo(pg);
    } finally {
      await pg.close();
    }
  })().catch((error: unknown) => {
    probe = undefined;
    throw error;
  });
  return probe;
};

/**
 * 读迁移表的全部行名，按现名口径给出。
 *
 * @param db - 已就绪的 PGlite 或等价的查询入口
 * @returns 行名；旧名库的行名已换成现名前缀（旧引导指纹不计入）
 *
 * @remarks
 * 旧归档（`@aiao/rxdb` 0.0.28、0.0.29 及开发分支上的 8）恢复出来的是**旧名库**：迁移表叫 `rxdb.rxdb_migration`，行名是
 * 旧名 `__rxdb_…`，要等恢复之后首次 `connect()` 才改成现名。恢复后的核对跑在那之前，所以先探：现名迁移表在就读现名表——
 * 升级过的库旁边还留着旧名墓碑表，那里只有两行水位、没有身份绑定，读它会把一个绑定了身份的库看成未绑定；
 * 只有旧名表时才读旧名表，并把行名换成现名口径交给核心核对。两张都不在时照旧读现名表，让查询报错，
 * 由调用方归为损坏的归档。
 */
const readMigrationNamesOfEitherLayout = async (db: PGliteQueryable): Promise<string[]> => {
  const currentTable = getTableNameByMetadata(getEntityMetadata(AiaoRxMigration), WorktreeTableSet.MAIN);
  const probe = await db.query<{ current: boolean; legacy: boolean }>(
    `SELECT to_regclass($1::text) IS NOT NULL AS "current", to_regclass($2::text) IS NOT NULL AS "legacy"`,
    [currentTable, LEGACY_MIGRATION_TABLE_REFERENCE]
  );
  const [layout] = probe.rows;
  const legacyOnly = layout !== undefined && !layout.current && layout.legacy;
  const table = legacyOnly ? LEGACY_MIGRATION_TABLE_REFERENCE : currentTable;
  const result = await db.query<{ name: string }>(`SELECT "name" FROM ${table}`);
  const names = result.rows.map(row => row.name);
  return legacyOnly ? upgradeLegacyMigrationNames(names) : names;
};

/**
 * 读库里的系统表结构 / 变更编码水位。
 *
 * @param db - 已就绪的 PGlite 或客户端
 * @returns 水位；旧名库（恢复出来、尚未升级）按旧名迁移表读
 */
export const readPGliteSystemVersionState = async (db: PGliteQueryable): Promise<AiaoRxSystemVersionState> =>
  getAiaoRxSystemVersionState(await readMigrationNamesOfEitherLayout(db));

/**
 * 读库里迁移表的全部行名：恢复时交给核心核对身份绑定（US-040）。迁移表只有几行。
 *
 * @param db - 已在恢复出的数据目录上启动的 PGlite 或等价的查询入口
 * @returns `rx_migration."name"` 全列；旧名库读 `rxdb_migration` 并换成现名口径
 */
export const readPGliteMigrationNames = (db: PGliteQueryable): Promise<string[]> =>
  readMigrationNamesOfEitherLayout(db);

/**
 * 按规范化后的 `dataDir` 判定存储后端。
 *
 * @param dataDir - {@link resolvePGliteInitOptions} 的 `dataDir`
 * @param operation - 用于错误信息
 * @returns 存储后端
 * @throws AiaoRxBackupError `unsupported_combination` OPFS-AHP、Node 文件系统等尚未交付的后端
 */
export const resolvePGliteBackupStorage = (dataDir: string | undefined, operation: string): PGliteBackupStorage => {
  if (dataDir === undefined || dataDir === 'memory://') return { kind: 'memory' };
  if (dataDir.startsWith('idb://') && dataDir.length > 'idb://'.length) {
    return { kind: 'idb', name: dataDir.slice('idb://'.length), storageKey: dataDir };
  }
  throw new AiaoRxBackupError('unsupported_combination', `PGlite ${operation} does not support storage "${dataDir}"`, {
    details: { field: 'dataDir', actual: dataDir }
  });
};

/**
 * 归档记录的扩展名：用户配置的扩展，去掉适配器自己强制注入的 `live`。
 *
 * @param options - 用户选项
 * @returns 排序后的扩展名
 */
export const pgliteBackupExtensions = (options: PGliteClientOptions): string[] =>
  Object.keys(options.extensions ?? {})
    .filter(name => name !== 'live')
    .sort();

/**
 * 目标侧的兼容性期望。
 *
 * @param rx - 目标实例（会被 `init()`，但不会连接）
 * @param options - 目标 adapter 选项
 * @returns 兼容性期望
 */
export const pgliteTargetCompatibility = async (
  rx: AiaoRx,
  options: PGliteClientOptions
): Promise<AiaoRxBackupCompatibility> => {
  rx.init();
  const engine = await probePGliteEngineInfo();
  return {
    adapterName: ADAPTER_NAME,
    engine: PGLITE_BACKUP_ENGINE,
    engineCompatibility: engine.compatibility,
    extensions: pgliteBackupExtensions(options),
    systemSchemaVersion: RX_SYSTEM_SCHEMA_VERSION,
    changeCodecVersion: RX_CHANGE_CODEC_VERSION,
    schemaFingerprint: getAiaoRxBackupSchemaFingerprint(rx),
    constraintFingerprint: getAiaoRxBackupConstraintFingerprint(rx),
    authDomain: getAiaoRxBackupAuthDomain(rx)
  };
};
