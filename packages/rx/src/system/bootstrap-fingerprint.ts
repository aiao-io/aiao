/**
 * @fileoverview 引导指纹：把「表结构 + 迁移集」的标识存进 `rx_migration`，命中时跳过二次连接的重复引导。
 *
 * @remarks
 * 完整引导成功后写一行 `__rx_bootstrap__<指纹>`（与迁移行同表，水位线读法一致）。下一次连接
 * 在未认领能力守卫的同一趟只读事务里读到它，命中时仅跳过已完成的迁移事务。
 * 系统 schema 版本检查与插件引导仍运行，每次连接仍检查物理表存在性与存储约束。
 *
 * 指纹覆盖实体结构（{@link BOOTSTRAP_FINGERPRINT_KEYS}，含 `checks` / `exclusions` / `log`）、
 * 实例级存储声明、系统/接入方两条迁移链的名字与完整引导的步骤版本，任一变化都会失配、回落完整引导。
 *
 * **库里只留一条指纹。** 变更触发器只有一套，由最近一次完整引导按它的结构建出来；别的结构留下的指纹还在的话，
 * 换回那种结构时会凭它走快速路径，用着不认得新列的触发器。所以写指纹的那个事务先删掉全部旧指纹
 * （{@link clearBootstrapFingerprintsSql}），库里唯一的一条就是自己的才算命中（{@link isBootstrapComplete}）。
 */

import {
  FINGERPRINT_KEYS,
  fingerprintSchemaInput,
  pickSchemaFingerprintInput
} from '../backup/schema-fingerprint-encoding.js';
import type { EntityType } from '../entity/entity.interface.js';
import type { EntityStorageOverride } from '../entity/storage-override.js';
import { getEntityMetadata } from '../rx-utils.js';
import { inheritedColumnNames } from './column-drift.js';
import { sqlIntegerLiteral, sqlStringLiteral } from './sql-literal.js';

/**
 * 引导指纹取的实体级键：备份清单那批之外还看约束（`checks` / `exclusions`）与 `log`——
 * 漂移检查与变更触发器都在它的覆盖里。与表集指纹同口径（US-314 B2.6），按「另起一份」的先例独立成表。
 */
const BOOTSTRAP_FINGERPRINT_KEYS = [...FINGERPRINT_KEYS, 'checks', 'exclusions', 'log'];

/**
 * 完整引导的步骤版本。给完整引导加了已有的库也得补做一次的步骤，就加一。
 *
 * @remarks
 * 指纹只说明「写下它的那个版本把引导走完了」。后来的版本多做一步，已有的库凭旧指纹走快速路径，就永远等不到这一步。
 * 版本进指纹之后，旧指纹失配一次，那次打开走完整引导。
 *
 * - 没有版本：0.0.31 及更早
 * - 1：按实体现在的结构重建变更触发器
 * - 2：比对已有表的列；以前缺着列的库也写下了指纹
 * - 3：补上复合外键引用着的唯一索引；以前缺着它的库也写下了指纹
 */
const BOOTSTRAP_STEPS_VERSION = 3;

/** 引导指纹行的 `name` 前缀；与迁移行同表，前缀让读侧按形状认出来。 */
export const BOOTSTRAP_FINGERPRINT_PREFIX = '__rx_bootstrap__';

/** 引导指纹的输入：实体结构、实例级存储声明与两条迁移链的名字。 */
export interface BootstrapFingerprintInput {
  readonly entities: readonly EntityType[];
  readonly entityStorage?: readonly EntityStorageOverride[];
  readonly systemMigrations: readonly string[];
  readonly userMigrations: readonly string[];
}

/** 指纹行的 `name` = 前缀 + 指纹。 */
export const bootstrapFingerprintName = (fingerprint: string): string =>
  `${BOOTSTRAP_FINGERPRINT_PREFIX}${fingerprint}`;

/**
 * 从迁移名集合里读出已存的引导指纹。
 *
 * @param migrationNames - `rx_migration` 全表的 `name` 列，顺序无关
 * @returns 已存指纹的集合。0.0.31 及更早的版本写指纹时不删别人的，所以可能不止一条
 */
export const readBootstrapFingerprints = (migrationNames: readonly string[]): ReadonlySet<string> =>
  new Set(
    migrationNames
      .filter(name => name.startsWith(BOOTSTRAP_FINGERPRINT_PREFIX))
      .map(name => name.slice(BOOTSTRAP_FINGERPRINT_PREFIX.length))
  );

/**
 * 最近一次完整引导是不是按这个指纹做的。
 *
 * @param stored - 库里已存的指纹（{@link readBootstrapFingerprints}）
 * @param fingerprint - 本次引导的指纹
 * @returns 库里只有这一条时为 `true`；还有别的指纹，说明别的结构也引导过，触发器可能是按那种结构建的
 */
export const isBootstrapComplete = (stored: ReadonlySet<string>, fingerprint: string): boolean =>
  stored.size === 1 && stored.has(fingerprint);

/**
 * 删掉全部引导指纹行的语句。
 *
 * @param migrationTable - `rx_migration` 的物理表引用（`TransactionExecutor.tableRef()` 给出）
 * @returns 各后端通用、不带占位符的单条语句
 */
export const clearBootstrapFingerprintsSql = (migrationTable: string): string =>
  `DELETE FROM ${migrationTable} WHERE substr("name", 1, ${sqlIntegerLiteral(BOOTSTRAP_FINGERPRINT_PREFIX.length)}) = ${sqlStringLiteral(BOOTSTRAP_FINGERPRINT_PREFIX)}`;

/**
 * 计算引导指纹。
 *
 * @param input - 见 {@link BootstrapFingerprintInput}
 * @returns 64 位十六进制 SHA-256；与实体声明顺序、迁移声明顺序无关
 */
export const computeBootstrapFingerprint = (input: BootstrapFingerprintInput): string => {
  const declared = new Map(
    (input.entityStorage ?? []).map(({ entity, ...declaration }) => [entity, declaration] as const)
  );
  return fingerprintSchemaInput({
    steps: BOOTSTRAP_STEPS_VERSION,
    schema: pickSchemaFingerprintInput(input.entities, BOOTSTRAP_FINGERPRINT_KEYS, entity => ({
      entityStorage: declared.get(entity),
      inherited: inheritedColumnNames(getEntityMetadata(entity))
    })),
    migrations: {
      system: [...input.systemMigrations].sort(),
      user: [...input.userMigrations].sort()
    }
  });
};
