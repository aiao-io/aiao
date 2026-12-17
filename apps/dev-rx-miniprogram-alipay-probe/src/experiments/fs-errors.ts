/**
 * @fileoverview 交给 adapter 的同步 FS（正式 host 的 `getFileSystemManager()`）：错误原文与 adapter VFS 判定的契合度。
 *
 * adapter 的文件 VFS 靠正则识别「文件不存在」「目录已存在」与「撞配额」；正式 host 把支付宝的错误码归一成正则认得的文案，
 * 每个文件垫 1 字节帧头让空文件也有字节可写。这里逐个 VFS 实际会碰到的场景制造错误，记原文并给出判定；
 * VFS 碰不到的场景（例如写进不存在的目录：VFS 先建根目录、库文件平铺其下）不在这里判，平台原样由 rawFs 记录。
 */
import type { MiniProgramFileSystemManager } from '@aiao/rx-adapter-miniprogram/runtime';
import { adapterErrorText, describeError } from '../describe-error.js';
import type { Probe } from '../probe.js';
import { VFS_MISSING_FILE_PATTERN, VFS_QUOTA_EXCEEDED_PATTERN, vfsSaysAlreadyExists } from '../vfs-classifiers.js';

/** 一条文件系统探测。 */
export interface FsProbe {
  readonly op: string;
  /** 这一步对 adapter 而言「正确」的表现。 */
  readonly expectation: string;
  readonly asExpected: boolean;
  /** 抛错时 adapter `isMissingFileError` 的判定。 */
  readonly vfsSaysMissing?: boolean;
  /** 抛错时 adapter `mkdirRecursive` 的判定。 */
  readonly vfsSaysExists?: boolean;
  /** 抛错时 adapter `isQuotaExceededError` 的判定。 */
  readonly vfsSaysQuota?: boolean;
  readonly outcome: Probe<unknown>;
}

/** 正式 host FS 实验的结果。 */
export interface FileSystemReport {
  readonly directory: string;
  readonly probes: readonly FsProbe[];
}

/** 超过文档「单个文件 10M」的写入量。 */
export const OVER_SINGLE_FILE_BYTES = 11 * 1024 * 1024;

/** 超限写入那条探测的名字，判定矩阵时按它找。 */
export const OVER_SINGLE_FILE_OP = 'writeFileSync(11 MiB)';

/** 往返样本：覆盖 0x00、0xFF 与高位字节；base64 期望值手算。 */
const ROUND_TRIP_BYTES = [0x00, 0xff, 0x10, 0x80, 0x7f, 0x41];
const ROUND_TRIP_BASE64 = 'AP8QgH9B';

type Expectation = 'missing' | 'exists-or-ok' | 'exists' | 'quota-or-ok' | 'ok';

const EXPECTATION_TEXT: Record<Expectation, string> = {
  missing: '抛错，且 VFS 判定为「不存在」',
  'exists-or-ok': '不抛错，或抛错且 VFS 判定为「已存在」',
  exists: '抛错，且 VFS 判定为「已存在」',
  'quota-or-ok': '不抛错且整块落盘，或抛错且 VFS 判定为「撞配额」',
  ok: '成功'
};

function judge(expectation: Expectation, error: unknown, threw: boolean): Omit<FsProbe, 'op' | 'outcome'> {
  const text = threw ? adapterErrorText(error) : undefined;
  const vfsSaysMissing = text === undefined ? undefined : VFS_MISSING_FILE_PATTERN.test(text);
  const vfsSaysExists = text === undefined ? undefined : vfsSaysAlreadyExists(text);
  const vfsSaysQuota = text === undefined ? undefined : VFS_QUOTA_EXCEEDED_PATTERN.test(text);
  const verdicts: Record<Expectation, boolean> = {
    missing: threw && vfsSaysMissing === true,
    'exists-or-ok': !threw || vfsSaysExists === true,
    exists: threw && vfsSaysExists === true,
    'quota-or-ok': !threw || vfsSaysQuota === true,
    ok: !threw
  };
  return {
    expectation: EXPECTATION_TEXT[expectation],
    asExpected: verdicts[expectation],
    vfsSaysMissing,
    vfsSaysExists,
    vfsSaysQuota
  };
}

function fsProbe(op: string, expectation: Expectation, task: () => unknown): FsProbe {
  const startedAt = Date.now();
  try {
    const value = task();
    return {
      op,
      ...judge(expectation, undefined, false),
      outcome: { ok: true, ms: Date.now() - startedAt, value: value ?? null }
    };
  } catch (error) {
    const outcome = { ok: false, ms: Date.now() - startedAt, error: describeError(error) } as const;
    return { op, ...judge(expectation, error, true), outcome };
  }
}

/** 按逻辑字节（不含帧头）报文件大小；正式 host 的 FS 没有 `statSync`。 */
export type LogicalSize = (path: string) => number;

function roundTrip(fileSystem: MiniProgramFileSystemManager, path: string): { base64: string; matches: boolean } {
  fileSystem.writeFileSync(path, Uint8Array.from(ROUND_TRIP_BYTES).buffer);
  const base64 = fileSystem.readFileSync(path, 'base64');
  fileSystem.unlinkSync(path);
  if (base64 !== ROUND_TRIP_BASE64) throw new Error(`读回 ${base64}，期望 ${ROUND_TRIP_BASE64}`);
  return { base64, matches: true };
}

function writeEmpty(fileSystem: MiniProgramFileSystemManager, path: string): { base64: string } {
  fileSystem.writeFileSync(path, new ArrayBuffer(0));
  const base64 = fileSystem.readFileSync(path, 'base64');
  fileSystem.unlinkSync(path);
  if (base64 !== '') throw new Error(`读回 ${base64}，期望空串`);
  return { base64 };
}

/**
 * 超过文档单文件上限的一次写入。文档说会拦（10028），iOS 真机调试实测单文件 12 MiB 都写得进；
 * 对 adapter 而言两样都行：拦下时 VFS 报 `SQLITE_FULL`，没拦就得真落盘这么多字节，不能报成功却只写一截。
 */
function writeOverLimit(
  fileSystem: MiniProgramFileSystemManager,
  logicalSize: LogicalSize,
  path: string
): { written: number } {
  fileSystem.writeFileSync(path, new ArrayBuffer(OVER_SINGLE_FILE_BYTES));
  const written = logicalSize(path);
  // 先删再判：别让它占着配额干扰后面的实验
  fileSystem.unlinkSync(path);
  if (written !== OVER_SINGLE_FILE_BYTES)
    throw new Error(`写入没报错，落盘 ${written} 字节，期望 ${OVER_SINGLE_FILE_BYTES}`);
  return { written };
}

/**
 * 在 `directory`（调用方已建好的空目录）里逐条探测。
 *
 * @param fileSystem - 交给 adapter 的那一个，即正式 host 的 FS
 * @param directory - 实验目录
 * @param logicalSize - 读文件的逻辑大小，核对超限写入是否整块落盘
 */
export function runFileSystemExperiment(
  fileSystem: MiniProgramFileSystemManager,
  directory: string,
  logicalSize: LogicalSize
): FileSystemReport {
  const missing = `${directory}/missing.bin`;
  const probes: FsProbe[] = [
    fsProbe('accessSync(不存在的文件)', 'missing', () => fileSystem.accessSync(missing)),
    fsProbe('readFileSync(不存在的文件)', 'missing', () => fileSystem.readFileSync(missing, 'base64')),
    fsProbe('unlinkSync(不存在的文件)', 'missing', () => fileSystem.unlinkSync(missing)),
    fsProbe('mkdirSync(已存在的目录, true)', 'exists-or-ok', () => fileSystem.mkdirSync(directory, true)),
    fsProbe('mkdirSync(已存在的目录, false)', 'exists', () => fileSystem.mkdirSync(directory, false)),
    fsProbe('mkdirSync(多级新目录, true)', 'ok', () => fileSystem.mkdirSync(`${directory}/a/b/c`, true)),
    fsProbe('writeFileSync + readFileSync(base64) 往返', 'ok', () =>
      roundTrip(fileSystem, `${directory}/round-trip.bin`)
    ),
    // VFS 新建文件时先写一个空文件（`writeFileSync(create)`）
    fsProbe('writeFileSync(空 ArrayBuffer)', 'ok', () => writeEmpty(fileSystem, `${directory}/empty.bin`)),
    fsProbe(OVER_SINGLE_FILE_OP, 'quota-or-ok', () =>
      writeOverLimit(fileSystem, logicalSize, `${directory}/over-limit.bin`)
    )
  ];
  return { directory, probes };
}
