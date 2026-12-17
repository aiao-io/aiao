/**
 * @fileoverview SQLite 宿主版本门槛（US-030 AC#7）。
 *
 * 声明式 CHECK 的后续阶段与插件触发器要拼动态错误消息，依赖 SQLite 3.47.0
 * （2024-10-21）起的 `RAISE(ABORT, msg)` 接受表达式；低于门槛的宿主在 `init()`
 * 即 fail-fast，点名实际版本与门槛，不退化为常量错误消息。
 *
 * 判定是纯函数、可注入版本号：单元测试直接喂版本字符串，`connect()` 侧的集成
 * 检查用 `SELECT sqlite_version()` 的结果喂进来（见 {@link AiaoRxAdapterSqliteBase}）。
 */

import { AiaoRxAdapterSqliteError } from '../sqlite-core.utils.js';

/** 声明式 CHECK 约束（及后续触发器动态消息）要求的 SQLite 最低宿主版本。 */
export const SQLITE_MIN_HOST_VERSION = '3.47.0';

/**
 * 从字符串中搜索 `x.y.z` 版本号。
 *
 * @remarks
 * 不锚定字符串开头：包装宿主返回的 `v3.53.0` / `SQLite 3.53.0` 这类带前缀的形态
 * 也要能解出；解析不出时返回 `null`（畸形版本按不达标处理，不静默放行）。
 */
export const parseSqliteVersion = (version: string): [number, number, number] | null => {
  const match = /(?:\D|^)(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

/** 比较两个 `x.y.z` 版本号：`a < b` 返回 -1，相等 0，`a > b` 返回 1；畸形视为 0.0.0。 */
export const compareSqliteVersion = (a: string, b: string): number => {
  const [aMajor, aMinor, aPatch] = parseSqliteVersion(a) ?? [0, 0, 0];
  const [bMajor, bMinor, bPatch] = parseSqliteVersion(b) ?? [0, 0, 0];
  return aMajor - bMajor || aMinor - bMinor || aPatch - bPatch;
};

/**
 * 断言 SQLite 宿主版本达标。
 *
 * @param version - `SELECT sqlite_version()` 的实际版本
 * @param declaringEntities - 声明了存储约束、因而触发门槛的实体名（判定见 `declaresStorageConstraints`），消息逐个点名
 * @param minVersion - 门槛，默认 {@link SQLITE_MIN_HOST_VERSION}
 * @throws {@link AiaoRxAdapterSqliteError} 实际版本低于门槛时，消息点名实际版本、门槛、会触发门槛的全部声明种类
 *   与声明它们的实体。理由文本由 `minVersion` 派生，提高门槛时消息不会自相矛盾；只声明热字段（生成列 /
 *   高级索引，常见于 `entityStorage` 覆盖）的应用不会被误导去只删 `checks`
 */
export const assertSqliteHostVersion = (
  version: string,
  declaringEntities: readonly string[],
  minVersion: string = SQLITE_MIN_HOST_VERSION
): void => {
  if (compareSqliteVersion(version, minVersion) >= 0) return;
  throw new AiaoRxAdapterSqliteError(
    `SQLite host version ${version} is below the required minimum ${minVersion}: ` +
      `declarative storage constraints (checks, exclusions, conditional unique indexes, generated columns, advanced indexes) ` +
      `need SQLite ${minVersion}+ (RAISE() with expressions); declared by: ${declaringEntities.join(', ')}. ` +
      `Upgrade the host SQLite, or remove those declarations from the entity metadata and entityStorage overrides.`
  );
};
