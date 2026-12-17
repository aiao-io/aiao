/**
 * @fileoverview 把本次启动的自检结论报给 Rust 侧（US-210 AC#9）。
 *
 * @module services/selfcheck-reporter
 */

import { invoke } from '@tauri-apps/api/core';
import type { BackupProbeMode, BackupProbeResult } from '../backup-probe';
import type { DevToolsProbeResult } from '../devtools-probe';
import type { StorageProbeResult } from '../storage-probe';
import type { WebviewProbeResult } from '../webview-probe';
import { isTauriRuntime } from './tauri-environment';

/**
 * 自检结论的三个取值。
 *
 * @remarks
 * 与 `src-tauri/src/selfcheck.rs` 的 `SelfCheckStatus` 逐字对应，那边有一条单测把这三个
 * 字面量钉死。漂了的表现是「上报了但 Rust 侧反序列化失败」→ 没有报告 → 只能等看门狗超时，
 * 编译器在这条缝上帮不上任何忙。
 */
export type SelfCheckStatus = 'ok' | 'failed' | 'timedOut';

/** 上报给 Rust 侧的结论。 */
export interface SelfCheckOutcome {
  /** 结论本身。 */
  readonly status: SelfCheckStatus;
  /** 本次读回的累计启动次数；只有 `ok` 时有值。 */
  readonly launchCount?: number;
  /** 失败原因或成功时的运行时探针诊断。 */
  readonly message?: string;
  /**
   * 文件存储探针的结果；只有 `ok` 时有值（US-505 AC#1 / AC#3）。
   *
   * @remarks
   * 三个字段名与 `selfcheck.rs` 的 `StorageProbe`（serde `rename_all = "camelCase"`）
   * 逐字对应，那边有一条单测把它们钉死。
   */
  readonly storage?: StorageProbeResult;
  /**
   * webview 能力探针的结果（US-505 AC#6）；只有 `ok` 时有值。
   *
   * @remarks
   * 允许 `null` 而不是「没跑就不带这个字段」：没设 {@link readProbeBaseUrl} 那个环境变量时
   * 探针本来就不该跑，而 `null` 把「跑了但没结果」这种不可能的中间态直接消掉了 ——
   * Rust 侧 `Option<WebviewProbe>` 收 `null` 与收缺字段是同一个 `None`。
   */
  readonly webview?: WebviewProbeResult | null;
  /**
   * DevTools 双 WebView 握手探针的结果（US-905 阶段 1 AC#2）；只有 `ok` 时有值。
   *
   * @remarks
   * 允许 `null` 的理由同 {@link SelfCheckOutcome.webview}：没开这条探针时它本来就不该跑。
   */
  readonly devtools?: DevToolsProbeResult | null;
  /**
   * 备份 / 恢复探针的结果（US-217 AC#18）；只有 `ok` 时有值。
   *
   * @remarks
   * 允许 `null` 的理由同 {@link SelfCheckOutcome.webview}：没设 `DEV_RX_TAURI_BACKUP_PROBE` 时它本来就不该跑。
   */
  readonly backup?: BackupProbeResult | null;
}

/** Rust 侧命令名，由 `#[tauri::command] rx_selfcheck_report` 的函数名决定。 */
const SELFCHECK_COMMAND = 'rx_selfcheck_report';

/** Rust 侧命令名，由 `#[tauri::command] rx_selfcheck_probe_base_url` 的函数名决定。 */
const PROBE_BASE_URL_COMMAND = 'rx_selfcheck_probe_base_url';

/** Rust 侧命令名，由 `#[tauri::command] rx_selfcheck_devtools_probe` 的函数名决定。 */
const DEVTOOLS_PROBE_COMMAND = 'rx_selfcheck_devtools_probe';

/** Rust 侧命令名，由 `#[tauri::command] rx_selfcheck_backup_probe` 的函数名决定。 */
const BACKUP_PROBE_COMMAND = 'rx_selfcheck_backup_probe';

/** Rust 侧命令名，由 `#[tauri::command] rx_selfcheck_backup_archive_read` 的函数名决定。 */
const BACKUP_ARCHIVE_READ_COMMAND = 'rx_selfcheck_backup_archive_read';

/** Rust 侧命令名，由 `#[tauri::command] rx_selfcheck_backup_archive_append` 的函数名决定。 */
const BACKUP_ARCHIVE_APPEND_COMMAND = 'rx_selfcheck_backup_archive_append';

/**
 * 上报自检结论。**永不 reject。**
 *
 * @param outcome - 本次启动的结论
 * @param runtime - 运行时对象，实际调用传 `globalThis`；参数化是为了让两条分支都能被测到
 *
 * @remarks
 * 非 Tauri 运行时直接返回：`invoke` 会去读 `window.__TAURI_INTERNALS__.invoke`，在浏览器
 * 预览（`nx serve`）里那是一次 `TypeError`。这是**运行时能力**判定，不是「是不是自检模式」
 * 的判定 —— 后者的真相源在 Rust 侧（没设环境变量就查不到观察者），renderer 无条件上报即可。
 * 让 renderer 也去判断一次自检模式的话，判断依据只能是另一份从 Rust 传过来的状态，
 * 于是凭空多出第二个真相源。
 *
 * 失败只写 console：这条调用挂在 app initializer 的链上，而那条链一旦 reject，Angular 会
 * 中止 bootstrap（TAURI-01）。上报失败时 Rust 侧的看门狗仍会给出一份写着 `timedOut` 的报告。
 */
export const reportSelfCheck = async (outcome: SelfCheckOutcome, runtime: unknown): Promise<void> => {
  if (!isTauriRuntime(runtime)) return;
  try {
    await invoke(SELFCHECK_COMMAND, { outcome });
  } catch (error) {
    console.error('self-check report failed', error);
  }
};

/**
 * 问 Rust 侧要 webview 探针的服务根地址。
 *
 * @param runtime - 运行时对象，实际调用传 `globalThis`
 * @returns 根地址；非自检模式、或自检模式下没设那个环境变量时是 `null`
 * @throws 命令调用失败时抛出
 *
 * @remarks
 * 与 {@link reportSelfCheck} 不同，这里**不吞异常**。两者的处境是反的：上报是整条启动链的
 * 最后一步，它失败了 Rust 侧还有看门狗兜住；而这一步失败会让 webview 探针整个不跑，
 * 报告里只剩一个 `webview: null` —— 那与「本来就没开探针」长得一模一样。抛出去由
 * `startLocalDatabase` 落成 `status: 'failed'` + 原因，才看得见是这一步坏了。
 *
 * 非 Tauri 运行时返回 `null` 不是兜底：浏览器预览里根本没有 Rust 侧可问，
 * 「没有探针地址」就是那个环境的事实。
 */
export const readProbeBaseUrl = async (runtime: unknown): Promise<string | null> => {
  if (!isTauriRuntime(runtime)) return null;
  return await invoke<string | null>(PROBE_BASE_URL_COMMAND);
};

/**
 * 问 Rust 侧「这次要不要跑 DevTools 握手探针」（US-905 阶段 1 AC#2）。
 *
 * @param runtime - 运行时对象，实际调用传 `globalThis`
 * @returns 要跑就是 `true`；非自检模式、没设那个环境变量、或不在 Tauri 运行时都是 `false`
 * @throws 命令调用失败时抛出
 *
 * @remarks
 * 与 {@link readProbeBaseUrl} 同一形态与同一取舍：不吞异常。这一步失败会让探针整个不跑，
 * 报告里只剩一个 `devtools: null` —— 那与「本来就没开探针」长得一模一样。
 *
 * 非 Tauri 运行时返回 `false` 不是兜底：浏览器预览里既没有 Rust 侧可问，也没有调试窗口。
 */
export const readDevToolsProbeEnabled = async (runtime: unknown): Promise<boolean> => {
  if (!isTauriRuntime(runtime)) return false;
  return await invoke<boolean>(DEVTOOLS_PROBE_COMMAND);
};

/** Rust 侧命令名，由 `#[tauri::command] rx_devtools_recycle_window` 的函数名决定。 */
const RECYCLE_DEVTOOLS_WINDOW_COMMAND = 'rx_devtools_recycle_window';

/**
 * 请主进程以**同一个 label** 把调试窗口关掉再建一次（US-905 阶段 1 AC#4）。
 *
 * @param runtime - 运行时对象，实际调用传 `globalThis`
 * @throws 命令不存在（release 构建）或探针没开时抛出
 *
 * @remarks
 * 关窗与重开只有主进程做得到，而这套 e2e 是进程级驱动、没有 WebDriver 可用。
 * 该命令在 release 里根本不注册（`#[cfg(dev)]`），且 dev 里还要探针已开才放行。
 */
export const recycleDevToolsWindow = async (runtime: unknown): Promise<void> => {
  if (!isTauriRuntime(runtime)) return;
  await invoke(RECYCLE_DEVTOOLS_WINDOW_COMMAND);
};

/** Rust 侧命令名，由 `#[tauri::command] rx_devtools_probe_impostor` 的函数名决定。 */
const PROBE_IMPOSTOR_COMMAND = 'rx_devtools_probe_impostor';

/**
 * 开一扇 label 不在白名单里的真窗口去敲中继，回报它被拒了几次（US-905 阶段 1 AC#3）。
 *
 * @param runtime - 运行时对象，实际调用传 `globalThis`
 * @returns 那扇窗活着期间被拒的帧数；非 Tauri 运行时为 0
 * @throws 命令不存在（release 构建）或探针没开时抛出
 */
export const probeImpostorWindow = async (runtime: unknown): Promise<number> => {
  if (!isTauriRuntime(runtime)) return 0;
  return await invoke<number>(PROBE_IMPOSTOR_COMMAND);
};

/**
 * 问 Rust 侧「这次要不要跑备份探针，跑哪一半」（US-217 AC#18）。
 *
 * @param runtime - 运行时对象，实际调用传 `globalThis`
 * @returns 模式；非自检模式、没设那个环境变量、或不在 Tauri 运行时都是 `null`
 * @throws 命令调用失败时抛出
 *
 * @remarks
 * 与 {@link readProbeBaseUrl} 同一取舍：不吞异常。吞成 `null` 的话，restore 那一跑会连上一个空库、
 * 启动计数从 1 数起，报告却写着 `ok`。
 */
export const readBackupProbeMode = async (runtime: unknown): Promise<BackupProbeMode | null> => {
  if (!isTauriRuntime(runtime)) return null;
  return await invoke<BackupProbeMode | null>(BACKUP_PROBE_COMMAND);
};

/**
 * 从备份归档的 `offset` 处读至多 `length` 字节；读到末尾时给空块。
 *
 * @param offset - 起始偏移
 * @param length - 至多读多少字节（Rust 侧上限 1 MiB）
 * @returns 这一块；Rust 侧以原始字节（`tauri::ipc::Response`）回应
 * @throws 不在 restore 模式，或读文件失败时抛出
 */
export const readBackupArchiveChunk = async (offset: number, length: number): Promise<Uint8Array> =>
  new Uint8Array(await invoke<ArrayBuffer>(BACKUP_ARCHIVE_READ_COMMAND, { offset, length }));

/**
 * 把一块追加到备份归档末尾。
 *
 * @param chunk - 这一块；作为原始请求体交出去，Rust 侧只收 `InvokeBody::Raw`
 * @throws 不在 backup 模式，或写文件失败时抛出
 */
export const appendBackupArchiveChunk = async (chunk: Uint8Array): Promise<void> => {
  await invoke(BACKUP_ARCHIVE_APPEND_COMMAND, chunk);
};
