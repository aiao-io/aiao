import { AiaoRxBackupError } from './backup-error.js';
import {
  RX_BACKUP_FORMAT,
  RX_BACKUP_FORMAT_VERSION,
  type AiaoRxBackupCompatibility,
  type AiaoRxBackupManifest
} from './backup.interface.js';

type Json = Record<string, unknown>;

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const HEX_64 = /^[0-9a-f]{64}$/;
const LEGACY_BACKUP_FORMAT = 'rxdb-backup' as const;

const invalid = (field: string, actual?: unknown): AiaoRxBackupError =>
  new AiaoRxBackupError('incompatible_archive', `Backup manifest field "${field}" is missing or invalid`, {
    details: { field, actual }
  });

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const objectAt = (node: Json, key: string, field: string): Json => {
  const value = node[key];
  if (!isObject(value)) throw invalid(field, value);
  return value;
};

const stringAt = (node: Json, key: string, field: string, pattern?: RegExp): string => {
  const value = node[key];
  if (typeof value !== 'string' || value.length === 0) throw invalid(field, value);
  if (pattern && !pattern.test(value)) throw invalid(field, value);
  return value;
};

const integerAt = (node: Json, key: string, field: string): number => {
  const value = node[key];
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw invalid(field, value);
  return value as number;
};

const literalAt = <T>(node: Json, key: string, field: string, expected: T): T => {
  if (node[key] !== expected) throw invalid(field, node[key]);
  return expected;
};

/** 归档的系统 schema 版本能恢复的下界：0.0.28 发布的值；更旧的升级路径不可达。 */
const RESTORABLE_SYSTEM_SCHEMA_MIN = 7;

const stringListAt = (node: Json, key: string, field: string): string[] => {
  const value = node[key];
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) throw invalid(field, value);
  return [...value];
};

const compatibleFormatAt = (node: Json): typeof RX_BACKUP_FORMAT => {
  const format = node['format'];
  if (format === RX_BACKUP_FORMAT || format === LEGACY_BACKUP_FORMAT) return RX_BACKUP_FORMAT;
  throw invalid('format', format);
};

const compatibleObjectAt = (node: Json, currentKey: string, legacyKey: string, field: string): Json => {
  const current = node[currentKey];
  const legacy = node[legacyKey];
  if (current !== undefined && legacy !== undefined) {
    if (!isObject(current) || !isObject(legacy) || JSON.stringify(current) !== JSON.stringify(legacy)) {
      throw invalid(field, { [currentKey]: current, [legacyKey]: legacy });
    }
    return current;
  }
  if (current !== undefined) return objectAt(node, currentKey, field);
  return objectAt(node, legacyKey, field);
};

/** 可选的约束指纹：旧归档没有这一项（不写进结果），出现了就按 64 位小写十六进制严格校验。 */
const parseConstraintFingerprint = (root: Json): Pick<AiaoRxBackupManifest, 'constraintFingerprint'> =>
  'constraintFingerprint' in root ?
    { constraintFingerprint: stringAt(root, 'constraintFingerprint', 'constraintFingerprint', HEX_64) }
  : {};

const parseEncryption = (root: Json): AiaoRxBackupManifest['encryption'] => {
  if (!('encryption' in root)) throw invalid('encryption');
  if (root['encryption'] === null) return null;
  const encryption = objectAt(root, 'encryption', 'encryption');
  return { authDomain: stringAt(encryption, 'authDomain', 'encryption.authDomain') };
};

/**
 * 校验并规范化归档 manifest。
 *
 * @remarks
 * 逐字段检查类型与取值；任何缺失、多出语义或格式版本不认识都报 `incompatible_archive`，
 * `details.field` 用点路径指出第一个出问题的字段。返回值是新对象，不引用输入。
 *
 * @param value - `JSON.parse` 的结果
 * @returns 结构合格的 manifest
 * @throws AiaoRxBackupError `incompatible_archive`
 */
export const parseAiaoRxBackupManifest = (value: unknown): AiaoRxBackupManifest => {
  if (!isObject(value)) throw invalid('manifest', value);
  const format = compatibleFormatAt(value);
  const formatVersion = literalAt(value, 'formatVersion', 'formatVersion', RX_BACKUP_FORMAT_VERSION);
  const createdAt = stringAt(value, 'createdAt', 'createdAt', ISO_TIMESTAMP);
  const scope = objectAt(value, 'scope', 'scope');
  const adapter = objectAt(value, 'adapter', 'adapter');
  const rx = compatibleObjectAt(value, 'rx', 'rxdb', 'rx');
  return {
    format,
    formatVersion,
    createdAt,
    scope: {
      database: literalAt(scope, 'database', 'scope.database', 'included'),
      externalFiles: literalAt(scope, 'externalFiles', 'scope.externalFiles', 'excluded')
    },
    adapter: {
      name: stringAt(adapter, 'name', 'adapter.name'),
      engine: stringAt(adapter, 'engine', 'adapter.engine'),
      engineVersion: stringAt(adapter, 'engineVersion', 'adapter.engineVersion'),
      engineCompatibility: stringAt(adapter, 'engineCompatibility', 'adapter.engineCompatibility'),
      extensions: stringListAt(adapter, 'extensions', 'adapter.extensions'),
      storage: stringAt(adapter, 'storage', 'adapter.storage')
    },
    rx: {
      version: stringAt(rx, 'version', 'rx.version'),
      systemSchemaVersion: integerAt(rx, 'systemSchemaVersion', 'rx.systemSchemaVersion'),
      changeCodecVersion: integerAt(rx, 'changeCodecVersion', 'rx.changeCodecVersion')
    },
    schemaFingerprint: stringAt(value, 'schemaFingerprint', 'schemaFingerprint', HEX_64),
    ...parseConstraintFingerprint(value),
    encryption: parseEncryption(value)
  };
};

const mismatch = (field: string, expected: unknown, actual: unknown): AiaoRxBackupError =>
  new AiaoRxBackupError('incompatible_archive', `Backup archive is incompatible with the target: ${field} differs`, {
    details: { field, expected, actual }
  });

const assertEncryption = (manifest: AiaoRxBackupManifest, expected: AiaoRxBackupCompatibility): void => {
  const actual = manifest.encryption?.authDomain ?? null;
  if (actual === expected.authDomain) return;
  if (actual === null || expected.authDomain === null) throw mismatch('encryption', expected.authDomain, actual);
  throw new AiaoRxBackupError('auth_domain_mismatch', 'Encrypted backup belongs to a different authentication domain', {
    details: { field: 'encryption.authDomain', expected: expected.authDomain, actual }
  });
};

/**
 * 判定归档能否恢复到目标配置。
 *
 * @remarks
 * 相等性检查：adapter 名、引擎、引擎数据兼容键、系统表结构版本、变更编码版本、实体结构指纹；
 * 归档带约束指纹时它也要相等（0.0.28 及更早的归档没有这一项，只比其余各项）。
 * 扩展只要求归档用到的全部由目标提供。AiaoRx 版本、引擎完整版本、源存储后端、创建时间只记录不比较。
 * 加密归档要求目标认证域完全相同（`auth_domain_mismatch`），一边加密一边不加密报 `incompatible_archive`。
 *
 * @param manifest - {@link parseAiaoRxBackupManifest} 的结果
 * @param expected - 目标侧期望
 * @throws AiaoRxBackupError `incompatible_archive` / `auth_domain_mismatch`
 */
export const assertAiaoRxBackupCompatible = (
  manifest: AiaoRxBackupManifest,
  expected: AiaoRxBackupCompatibility
): void => {
  const pairs: ReadonlyArray<[string, unknown, unknown]> = [
    ['adapter.name', expected.adapterName, manifest.adapter.name],
    ['adapter.engine', expected.engine, manifest.adapter.engine],
    ['adapter.engineCompatibility', expected.engineCompatibility, manifest.adapter.engineCompatibility],
    ['rx.systemSchemaVersion', expected.systemSchemaVersion, manifest.rx.systemSchemaVersion],
    ['rx.changeCodecVersion', expected.changeCodecVersion, manifest.rx.changeCodecVersion],
    ['schemaFingerprint', expected.schemaFingerprint, manifest.schemaFingerprint]
  ];
  for (const [field, want, got] of pairs) {
    // 系统 schema 版本不要求严格相等：[0.0.28 的 7, 目标] 内的归档恢复出旧结构的库，首次 connect() 时升级。
    // 变更编码版本没有升级阶梯（旧客户端读不懂新负载），仍严格相等。
    const ok =
      field === 'rx.systemSchemaVersion' ?
        want === got ||
        (typeof got === 'number' && typeof want === 'number' && got >= RESTORABLE_SYSTEM_SCHEMA_MIN && got < want)
      : want === got;
    if (!ok) throw mismatch(field, want, got);
  }
  const { constraintFingerprint } = manifest;
  if (constraintFingerprint !== undefined && constraintFingerprint !== expected.constraintFingerprint) {
    throw mismatch('constraintFingerprint', expected.constraintFingerprint, constraintFingerprint);
  }
  const missing = manifest.adapter.extensions.filter(name => !expected.extensions.includes(name));
  if (missing.length > 0) throw mismatch('adapter.extensions', expected.extensions, manifest.adapter.extensions);
  assertEncryption(manifest, expected);
};
