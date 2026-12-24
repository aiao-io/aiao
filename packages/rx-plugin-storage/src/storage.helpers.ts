import { isDurabilityLostError, settleCommitted, type AiaoRx } from '@aiao/rx';
import { StorageFileMeta } from './file-meta.entity.js';
import type { StorageFilesystemFactory } from './filesystem/storage-filesystem.js';

export const DEFAULT_PREVIEW_LIMIT_BYTES = 50 * 1024 * 1024;
export type StorageMetaEntityType = typeof StorageFileMeta;
export type StorageFindWhere = {
  combinator: 'and';
  rules: Array<{
    field: 'id' | 'opfsPath';
    operator: '=';
    value: string;
  }>;
};
export type StorageFindOptions = {
  where: StorageFindWhere;
  limit?: number;
  offset?: number;
};
export type LocalAdapterName = Parameters<AiaoRx['connect']>[0];
export type StorageMetaPatch = Pick<StorageFileMeta, 'name' | 'mimeType' | 'size' | 'opfsPath' | 'contentVersion'>;
/**
 * 一笔事务里的元数据改动。
 *
 * @remarks
 * 按 `removed` → `updated` → `created` 的顺序写：`opfsPath` 有唯一约束，让位的行要先走。
 */
export interface StorageMetaChanges {
  readonly removed?: readonly StorageFileMeta[];
  readonly updated?: ReadonlyArray<{ readonly meta: StorageFileMeta; readonly patch: StorageMetaPatch }>;
  readonly created?: readonly StorageFileMeta[];
}
export type StorageFileState = { readonly backupPath: string } | null;
export type DirectoryCopyJournal = {
  files: Array<{ opfsPath: string; previous: StorageFileState }>;
  createdDirectories: string[];
};
export const EMPTY_WHERE: StorageFindWhere = { combinator: 'and', rules: [] };

/** Storage 插件安装选项。 */
export interface AiaoRxStoragePluginOptions {
  /** 存储根目录名；默认值为 `files`。 */
  rootDir?: string;
  /** 允许创建预览 URL 的最大字节数；默认值为 50 MiB。 */
  previewLimitBytes?: number;
  /**
   * 文件内容落盘用的后端工厂；缺省即浏览器 OPFS。
   *
   * @remarks
   * 桌面宿主用它把内容写进应用数据目录（US-504），使 metadata 与文件同属一个备份域。
   */
  filesystem?: StorageFilesystemFactory;
}

/** 文件上传选项。 */
export interface UploadOptions {
  /** 目标目录；默认值为根目录 `/`。 */
  path?: string;
  /** 同路径已存在时是否原位替换内容并递增 `contentVersion`。 */
  overwrite?: boolean;
}

/** 文件下载选项。 */
export interface DownloadOptions {
  /** 保存对话框或浏览器下载使用的建议文件名；默认使用 metadata 中的名称。 */
  suggestedName?: string;
}

/** metadata 列表查询选项。 */
export interface ListOptions {
  /**
   * 要列出的目录，省略即整库。
   *
   * @remarks
   * `''` 与 `'/'` 等价，都表示根目录 —— 二者都会被 {@link normalizeDirectoryPath} 规范化为 `'/'`。
   * 想要「根目录及其全部子目录」请显式传 {@link ListOptions.recursive}，
   * 不要靠省略 `path` 来表达（STOR-005）。
   */
  path?: string;
  /**
   * 是否连同子目录一起返回。
   *
   * @defaultValue false（只返回 `path` 下的直属文件）
   * @remarks
   * 省略 `path` 时本选项无意义：不限定目录本就返回整库全部 metadata。
   */
  recursive?: boolean;
}

/** 目录创建选项。 */
export interface CreateDirectoryOptions {
  /** 新目录的父路径；默认值为根目录 `/`。 */
  path?: string;
}

/** 文件或目录重命名选项。 */
export interface RenameOptions {
  /**
   * 是否完整替换同名目标。
   *
   * 文件替换保留源 metadata ID；目录替换删除目标独有文件和 metadata，不做树合并。
   */
  overwrite?: boolean;
}

/**
 * 远程拉取选项。
 *
 * `fetch()` 通过它把远程 URL 缓存到 OPFS，并把 Blob 同步返回。
 */
export interface FetchRemoteOptions {
  /** 远程资源 URL，需返回 2xx；非 2xx 抛 {@link StorageFetchError}。 */
  url: string;
  /**
   * 强制覆盖返回 Blob 的 MIME 类型。
   *
   * 未提供时 fetch 将使用响应的 `Content-Type` 头（自动 strip `; charset=...` 等参数）；
   * 两者都缺失会抛 {@link StorageMimeTypeMissingError}，不做 `application/octet-stream` 兜底。
   */
  mimeType?: string;
  /** 透传给底层 fetch 的 AbortSignal；触发时抛 `AbortError`。 */
  signal?: AbortSignal;
}

/**
 * 从 `Content-Type` 头中剥离参数（charset / boundary 等），仅保留 `type/subtype`。
 *
 * `image/jpeg; charset=binary` → `image/jpeg`
 */
export const stripMimeParameters = (value: string): string => {
  const semicolon = value.indexOf(';');
  return (semicolon === -1 ? value : value.slice(0, semicolon)).trim().toLowerCase();
};

/**
 * 生成临时文件名里的随机段。
 *
 * @remarks
 * 用 `crypto.getRandomValues` 而不是 `crypto.randomUUID`：后者只在安全上下文里有定义，
 * 而本插件在 `http://` 的本地调试页上也要能跑。`Math.random()` 同样不行 ——
 * 它在多个上下文之间没有任何不相撞的保证，而这正是这段随机数存在的全部理由。
 */
export const randomToken = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
};

/** 浏览目录时返回的子目录条目。 */
export interface StorageDirectoryEntry {
  /** 用于可辨识联合的目录标记。 */
  kind: 'directory';
  /** 目录名称。 */
  name: string;
  /** 以 `/` 开头的 storage 绝对路径。 */
  path: string;
}

/** 浏览目录时返回的文件条目。 */
export interface StorageFileEntry {
  /** 用于可辨识联合的文件标记。 */
  kind: 'file';
  /** 文件名称。 */
  name: string;
  /** 以 `/` 开头的 storage 绝对路径。 */
  path: string;
  /** 与 OPFS 文件对应的持久化 metadata。 */
  meta: StorageFileMeta;
}

/** {@link AiaoRxFileStorage.listEntries} 返回的目录或文件条目。 */
export type StorageBrowserEntry = StorageDirectoryEntry | StorageFileEntry;

/**
 * 等待 `task`，但在 `signal` abort 时**只拒绝本次等待**，不影响 `task` 自身。
 *
 * @remarks
 * STOR-003：多个调用方共享同一个 in-flight 下载时，跟随者取消自己的 signal
 * 不应该、也不能取消别人共用的下载；反过来，跟随者的 signal 也不能被无视 ——
 * 早先直接 `await inFlight` 就是后者，跟随者 abort 后仍会一直挂到下载结束。
 */
export const raceAbortSignal = <T>(task: Promise<T>, signal?: AbortSignal): Promise<T> => {
  if (!signal) return task;
  signal.throwIfAborted();

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    task.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
};

export const readStreamChunk = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal?: AbortSignal
): Promise<ReadableStreamReadResult<Uint8Array>> => {
  if (!signal) return reader.read();
  signal.throwIfAborted();

  let onAbort: (() => void) | undefined;
  const abort = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });

  try {
    return await Promise.race([reader.read(), abort]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
};

/**
 * 「按 fileId 锁住它当前所在路径」的最大尝试次数。
 *
 * @remarks
 * 每次尝试都要重读一次 metadata，因此上限不能太大；而路径被连续改名到用光配额，
 * 只可能是调用方在打转。宁可报冲突让上层重试，也不在锁上无界地兜圈子。
 */
export const MAX_PATH_RELOCK_ATTEMPTS = 8;

/** 排队期间路径被改：这把锁保护的已经不是要动的那条路径。 */
export const RELOCK = Symbol('relock');

export const metaNotFoundError = (fileId: string): Error => new Error(`Storage file meta not found: ${fileId}`);

/**
 * 元数据还没提交就报没落盘时换成的错误：不带那个错误码，调用方才不会当成「已经生效」。
 *
 * @param cause - 原来的错误，放在 `cause` 里
 * @returns 要抛出的错误
 */
export const notCommittedError = (cause: unknown): Error =>
  new Error('Storage metadata was not committed: the local database could not persist earlier writes', { cause });

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** 撤回没做成时，各份内容现在留在哪；没有的那份不给 */
export interface StrandedContent {
  /** 源的完整内容 */
  readonly source?: string;
  /** 被覆盖的旧内容的备份 */
  readonly backup?: string | null;
}

/**
 * 撤回没做成的错误：写明各份内容现在留在哪，调用方才取得回来。撤回里凡是要点名位置的，都用它。
 *
 * @param failure - 哪一步没做成
 * @param stranded - 各份内容现在的路径
 * @param cause - 原来的错误：放在 `cause` 里，消息也接在后面
 * @returns 要抛出的错误
 */
export const strandedContentError = (failure: string, { source, backup }: StrandedContent, cause: unknown): Error => {
  const located = [failure];
  if (source) located.push(`the source content is at ${source}`);
  if (backup) located.push(`the overwritten content is kept at ${backup}`);
  return new Error([...located, messageOf(cause)].join('; '), { cause });
};

/**
 * 从备份还原被覆盖的旧内容。
 *
 * @param path - 要还原的文件或目录
 * @param backup - 备份的路径
 * @param restore - 怎么还原
 * @throws 还原不了时抛 {@link strandedContentError}：备份是旧内容唯一的一份，调用方不能删
 */
export async function restoreFromBackup(path: string, backup: string, restore: () => Promise<unknown>): Promise<void> {
  try {
    await restore();
  } catch (error) {
    throw strandedContentError(`Could not restore ${path}`, { backup }, error);
  }
}

/**
 * 撤回已经做过的步骤，再抛出原始错误；撤回又失败时抛 `AggregateError`，第一个仍是原始错误，消息里带上每一个。
 *
 * @param error - 让操作做不下去的错误
 * @param rollbacks - 按顺序执行的撤回步骤，前一步失败不影响后一步
 *
 * @remarks
 * 元数据已经提交、只是没写进持久存储时（{@link isDurabilityLostError}）不撤回，直接抛出：
 * 元数据已经指向新的文件体，把文件体删掉或还原，它指向的就是不存在的或旧的内容。
 * 一次操作只提交一次元数据（见 {@link StorageMetaChanges}），所以这个错误说明整次操作都已生效。
 * 提交之前的连接与查询也会报没落盘，服务已经换成不带这个错误码的错误，见 {@link notCommittedError}。
 */
export async function throwAfterRollback(error: unknown, ...rollbacks: Array<() => Promise<void>>): Promise<never> {
  if (isDurabilityLostError(error)) throw error;

  const rollbackErrors: unknown[] = [];
  for (const rollback of rollbacks) {
    try {
      await rollback();
    } catch (rollbackError) {
      rollbackErrors.push(rollbackError);
    }
  }

  if (rollbackErrors.length > 0) {
    const errors = [error, ...rollbackErrors];
    throw new AggregateError(errors, errors.map(messageOf).join('; '));
  }

  throw error;
}

/**
 * 元数据提交之后再做一步文件操作；这一步失败就撤回整次操作。
 *
 * @param committing - 提交元数据；没提交时要撤回什么，由调用方接在它后面
 * @param finish - 提交之后的那一步文件操作
 * @param undo - `finish` 失败时撤回整次操作，并抛出错误
 * @returns `committing` 的结果
 *
 * @remarks
 * 元数据没写进持久存储时照样执行 `finish`，但它失败也不撤回：元数据这时多半写不回去，
 * 而它指向的文件体已经就位。抛出的仍是没落盘的错误，`finish` 的错误打到控制台。
 */
export async function finishCommitted<T>(
  committing: Promise<T>,
  finish: () => Promise<void>,
  undo: (error: unknown) => Promise<never>
): Promise<T> {
  try {
    await committing;
  } catch {
    return settleCommitted(committing, finish);
  }

  try {
    await finish();
  } catch (error) {
    return undo(error);
  }
  return committing;
}

/**
 * 等一步操作结束，成败都清理它用过的临时文件。
 *
 * @param operation - 用到临时文件的操作
 * @param cleanup - 清理临时文件
 * @returns `operation` 的结果
 * @throws `operation` 自己的错误；它成功、只有清理失败时，抛清理的错误
 *
 * @remarks
 * 操作失败、清理又失败时，抛的仍是操作的错误，清理的错误打到控制台：调用方按错误类型与错误码决定怎么办，
 * 尤其是 `DURABILITY_LOST` 说明不必重做。
 */
export async function cleanupAfter<T>(operation: Promise<T>, cleanup: () => Promise<void>): Promise<T> {
  try {
    await operation;
  } catch (error) {
    await Promise.resolve()
      .then(cleanup)
      .catch((cleanupError: unknown) => console.error('[cleanupAfter] 操作失败，临时文件也没删掉:', cleanupError));
    throw error;
  }
  await cleanup();
  return operation;
}

/**
 * 清理 `showSaveFilePicker` 拿到的可写流。
 *
 * @remarks
 * 这条路径上的句柄来自用户选择的**存储根之外**的位置，不经 {@link StorageFilesystem}，
 * 因此这里保留独立的收尾逻辑。语义与后端写入句柄的 `abort()` 一致：优先 `abort()`，
 * 没有则 `close()`，两者的异常都吞掉 —— 再抛一次会盖住真正的失败原因。
 */
export async function cleanupFailedWritable(
  writable: Pick<FileSystemWritableFileStream, 'close'> & {
    abort?: (reason?: unknown) => Promise<void>;
  },
  error: unknown
): Promise<void> {
  if (typeof writable.abort === 'function') {
    try {
      await writable.abort(error);
    } catch {
      return;
    }
    return;
  }

  try {
    await writable.close();
  } catch {
    return;
  }
}
