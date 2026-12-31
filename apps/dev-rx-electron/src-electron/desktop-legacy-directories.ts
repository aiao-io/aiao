/**
 * @fileoverview 改名前（0.0.29 及更早）的应用数据目录布局升级成现名。
 *
 * @remarks
 * 0.0.29 及更早把库、文件与 PGlite 数据根放在 `userData` 下的另一组目录名里（旧名只出现在本模块）。
 * 新宿主按现名找不到它们，等于「库没了」——不报任何错，只是旧数据整个看不见。所以主进程在
 * 打开任何库之前先把它们改名过来。
 *
 * 本文件不 import `electron`：目录根作为参数传入，升级规则因此能在 vitest 里用真实文件系统驱动。
 *
 * 可删除条件：确认不再有用户从 0.0.29 及更早版本直接升级——即每一份装机都至少经过一次带本迁移的版本。
 * 删除时连同 `main.ts` 里唯一的调用点，以及 Tauri 宿主 `paths.rs` 里的同名迁移一起删。
 *
 * @module desktop-legacy-directories
 */

import { lstatSync, readdirSync, renameSync, rmdirSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import { DESKTOP_STORAGE_DIRECTORY } from './desktop-file-bridge.js';
import { DESKTOP_PGLITE_DIRECTORY } from './desktop-pglite-bridge.js';
import { DESKTOP_DATABASE_DIRECTORY } from './desktop-sqlite-bridge.js';

/**
 * 0.0.29 及更早的目录名与现名一一对应。
 *
 * @remarks
 * 前两对与 Tauri 宿主的 `LEGACY_DIRECTORIES` 相同（两个宿主的布局必须一致，否则同一份备份换个宿主恢复就找不到文件）；
 * PGlite 数据根只有 Electron 宿主有。
 */
const LEGACY_DESKTOP_DIRECTORIES = [
  ['rxdb-data', DESKTOP_DATABASE_DIRECTORY],
  ['rxdb-files', DESKTOP_STORAGE_DIRECTORY],
  ['rxdb-pglite', DESKTOP_PGLITE_DIRECTORY]
] as const;

/** 对一个旧目录做了什么。 */
export interface DesktopDirectoryUpgrade {
  /** 旧目录名（相对 `userData`）。 */
  readonly legacy: string;
  /** 现目录名（相对 `userData`）。 */
  readonly current: string;
  /** `renamed`：只有旧名，已改名成现名；`removed-empty-legacy`：现名已在而旧名是空目录，已删除旧名。 */
  readonly action: 'renamed' | 'removed-empty-legacy';
}

/** 条目本身的信息，不跟随符号链接；没有时为 `undefined`，不存在以外的错误原样抛出。 */
const entryAt = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false });

const errorCode = (error: unknown): unknown => (error instanceof Error && 'code' in error ? error.code : undefined);

const conflict = (userDataPath: string, legacy: string, current: string): Error =>
  new Error(
    `改名前的 ${legacy} 与现在的 ${current} 同时存在且 ${legacy} 非空（${userDataPath}）；` +
      '拒绝择一，请确认保留哪一份、删掉另一份后再启动'
  );

/** 只探测、不动手：冲突在这里就抛出，调用方因此能保证冲突时一个目录都不动。 */
function planLegacyDirectory(
  userDataPath: string,
  legacy: string,
  current: string
): DesktopDirectoryUpgrade | undefined {
  const legacyEntry = entryAt(join(userDataPath, legacy));
  if (legacyEntry === undefined || legacyEntry.isFile()) return undefined;
  if (entryAt(join(userDataPath, current)) === undefined) return { legacy, current, action: 'renamed' };
  if (readdirSync(join(userDataPath, legacy)).length === 0) return { legacy, current, action: 'removed-empty-legacy' };
  throw conflict(userDataPath, legacy, current);
}

function runUpgrade(userDataPath: string, step: DesktopDirectoryUpgrade): void {
  const legacyPath = join(userDataPath, step.legacy);
  try {
    if (step.action === 'renamed') renameSync(legacyPath, join(userDataPath, step.current));
    // `rmdir` 只删空目录：探测之后若有人往里写了东西，这里失败而不是连内容一起删掉
    else rmdirSync(legacyPath);
  } catch (error) {
    const code = errorCode(error);
    if (step.action === 'removed-empty-legacy' && (code === 'ENOTEMPTY' || code === 'EEXIST')) {
      throw conflict(userDataPath, step.legacy, step.current);
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`改名前的 ${step.legacy} 升级为 ${step.current} 失败：${reason}`, { cause: error });
  }
}

/**
 * 在打开任何库之前，把改名前的目录布局升级成现名。
 *
 * @remarks
 * 旧目录升级规则（Tauri `rust/src/paths.rs` 与 Electron `desktop-legacy-directories.ts` 逐字相同）：
 * 1. 只有旧名：同级 rename 成现名（同一文件系统，原子）；
 * 2. 只有现名，或两者都没有：什么都不做（幂等）；
 * 3. 两者都在且旧名是空目录：删掉空的旧目录（它不承载任何数据）；
 * 4. 两者都在且旧名非空：拒绝启动并报告，交人工处理，不择一；
 * 5. rename 或删除失败（如 Windows 上目录被占用）：原样报错，不降级成复制；
 * 6. 旧名处是普通文件：它不是平台写的（平台只在这里建过目录），当作没有旧名，不动它、照常启动。
 *
 * 全部目录先探测一遍，确认没有第 4 种情形之后才动手：冲突时一个目录都不动。
 *
 * 崩溃遗留的临时产物跟着目录一起搬，由文件 host 创建时的启动清扫回收（它同时认新旧两种后缀）。
 *
 * @param userDataPath - 应用数据目录，Electron 下即 `app.getPath('userData')`
 * @returns 实际做了的步骤，按库、文件、PGlite 的顺序；无事可做时为空数组
 * @throws 两代都有数据时，或改名、删除失败时；抛出时冲突的那一对一个都没动
 */
export function upgradeLegacyDesktopDirectories(userDataPath: string): readonly DesktopDirectoryUpgrade[] {
  const steps = LEGACY_DESKTOP_DIRECTORIES.flatMap(
    ([legacy, current]) => planLegacyDirectory(userDataPath, legacy, current) ?? []
  );
  for (const step of steps) runUpgrade(userDataPath, step);
  return steps;
}
