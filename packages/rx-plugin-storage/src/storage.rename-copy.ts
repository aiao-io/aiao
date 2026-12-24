import { isDurabilityLostError, settleCommitted } from '@aiao/rx';
import { StorageConflictError } from './errors.js';
import { StorageFileMeta } from './file-meta.entity.js';
import {
  getDirectoryPathFromOpfsPath,
  isOpfsPathInsideDirectory,
  joinDirectoryAndFileName,
  joinDirectoryPath,
  normalizeDirectoryPath,
  normalizeRelativeOpfsPath,
  validateStorageName
} from './paths.js';
import {
  finishCommitted,
  randomToken,
  restoreFromBackup,
  strandedContentError,
  throwAfterRollback,
  type DirectoryCopyJournal,
  type RenameOptions,
  type StorageFileState,
  type StorageMetaChanges,
  type StrandedContent
} from './storage.helpers.js';
import {
  discardFileState,
  readFileIfExists,
  restoreFileState,
  writeBlobWithoutRollback,
  type StorageFileOpsHost
} from './storage.ops.js';

export async function renameLocked(
  host: StorageFileOpsHost,
  fileId: string,
  newName: string,
  targetOpfsPath: string,
  options: RenameOptions
): Promise<StorageFileMeta> {
  // 锁内重读：排队期间 meta 可能已被前一个持锁者改动
  const meta = await host.getRequiredMeta(fileId);
  const targetMeta = await host.findMetaByOpfsPath(targetOpfsPath);
  if (targetMeta && targetMeta.id !== fileId && options.overwrite !== true) {
    throw new StorageConflictError(targetOpfsPath);
  }
  if (!targetMeta && options.overwrite !== true && (await host.hasFile(targetOpfsPath))) {
    throw new StorageConflictError(targetOpfsPath);
  }
  const original = host.getMetaPatch(meta);
  const replaced = targetMeta && targetMeta.id !== fileId ? [targetMeta] : [];
  const plan: RenamePlan = {
    sourcePath: original.opfsPath,
    targetPath: targetOpfsPath,
    commit: {
      removed: replaced,
      updated: [{ meta, patch: { ...original, name: validateStorageName(newName), opfsPath: targetOpfsPath } }]
    },
    revert: { updated: [{ meta, patch: original }], created: replaced }
  };
  const supportsMove = await host.filesystem.supportsFileMove(original.opfsPath);
  const previousTarget = await readFileIfExists(host, targetOpfsPath);
  const renaming =
    supportsMove ? renameFileWithMove(host, plan, previousTarget) : renameFileWithCopy(host, plan, previousTarget);
  await settleCommitted(renaming, () => discardFileState(host, previousTarget));
  return meta;
}

/** 一次重命名：从哪搬到哪，以及元数据怎么改、怎么改回去 */
interface RenamePlan {
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly commit: StorageMetaChanges;
  readonly revert: StorageMetaChanges;
}

/**
 * 撤回一次元数据已经提交的复制式重命名：先把元数据改回去，再做其余的撤回步骤。
 *
 * @param host - 文件操作 Host
 * @param error - 让重命名做不下去的错误
 * @param plan - 从哪搬到哪，以及元数据怎么改回去
 * @param backup - 被覆盖的旧目标的备份；没有旧目标就不给
 * @param rollbacks - 元数据改回去之后的撤回步骤
 * @throws 总是抛出：撤回成功抛 `error`，否则抛 `AggregateError`，见 {@link throwAfterRollback}
 *
 * @remarks
 * 元数据改不回去时，它指向的就是目标里的内容：其余步骤会删掉或换掉那份内容，一步都不做，错误里点名位置。
 * 已经改回去、只是没写进持久存储时照常撤回，这个错误一并抛出。
 */
async function undoCommittedRename(
  host: StorageFileOpsHost,
  error: unknown,
  { sourcePath, targetPath, revert }: RenamePlan,
  backup: StrandedContent['backup'],
  rollbacks: ReadonlyArray<() => Promise<void>>
): Promise<never> {
  try {
    await host.writeMetas(revert);
  } catch (revertError) {
    if (isDurabilityLostError(revertError)) {
      return throwAfterRollback(error, () => Promise.reject(revertError), ...rollbacks);
    }
    const failure = `Could not move the metadata from ${targetPath} back to ${sourcePath}`;
    const stranded = strandedContentError(failure, { source: targetPath, backup }, revertError);
    return throwAfterRollback(error, () => Promise.reject(stranded));
  }
  return throwAfterRollback(error, ...rollbacks);
}

/** 不支持原生 move：把内容写到目标、提交元数据，再删源文件。 */
function renameFileWithCopy(
  host: StorageFileOpsHost,
  plan: RenamePlan,
  previousTarget: StorageFileState
): Promise<void> {
  const { sourcePath, targetPath, commit } = plan;
  const copyAndCommit = async (): Promise<void> => {
    await writeBlobWithoutRollback(host, targetPath, await host.filesystem.readBlob(sourcePath));
    await host.writeMetas(commit);
  };
  const restoreTarget = () => restoreFileState(host, targetPath, previousTarget);

  return finishCommitted(
    copyAndCommit().catch((error: unknown) => throwAfterRollback(error, restoreTarget)),
    () => host.removeFile(sourcePath),
    error => undoCommittedRename(host, error, plan, previousTarget?.backupPath, [restoreTarget])
  );
}

/** 支持原生 move：把源文件移到目标，再提交元数据。 */
async function renameFileWithMove(
  host: StorageFileOpsHost,
  plan: RenamePlan,
  previousTarget: StorageFileState
): Promise<void> {
  const { sourcePath, targetPath, commit } = plan;
  let moved = false;

  try {
    await host.removeFile(targetPath);
    await host.filesystem.moveFile(sourcePath, targetPath);
    moved = true;
    await host.writeMetas(commit);
  } catch (error) {
    return throwAfterRollback(error, async () => {
      if (moved) {
        await moveSourceBack(plan, previousTarget?.backupPath, () => host.filesystem.moveFile(targetPath, sourcePath));
      }
      await restoreFileState(host, targetPath, previousTarget);
    });
  }
}

/**
 * 移动式重命名没提交：把源从目标路径移回去。
 *
 * @throws 移不回去时点名位置：源的唯一一份内容在目标上，这时不能还原目标
 */
async function moveSourceBack(
  { sourcePath, targetPath }: RenamePlan,
  backup: StrandedContent['backup'],
  move: () => Promise<void>
): Promise<void> {
  try {
    await move();
  } catch (error) {
    const failure = `Could not move ${targetPath} back to ${sourcePath}, where its metadata points`;
    throw strandedContentError(failure, { source: targetPath, backup }, error);
  }
}

export async function renameDirectoryLocked(
  host: StorageFileOpsHost,
  directoryPath: string,
  newName: string,
  options: RenameOptions
): Promise<string> {
  const sourcePath = normalizeDirectoryPath(directoryPath);
  if (sourcePath === '/') {
    throw new Error('Root directory cannot be renamed');
  }

  const targetPath = normalizeDirectoryPath(
    joinDirectoryPath(getDirectoryPathFromOpfsPath(sourcePath.slice(1)), newName)
  );

  if (targetPath === sourcePath) {
    return sourcePath;
  }

  const targetExists = await host.hasDirectory(targetPath);
  if (targetExists && options.overwrite !== true) {
    throw new Error(`Directory already exists at path: ${targetPath}`);
  }

  const allMetas = await host.getAllMetas();
  const sourcePrefix = normalizeRelativeOpfsPath(sourcePath);
  const targetPrefix = normalizeRelativeOpfsPath(targetPath);
  const moves = allMetas
    .filter(meta => isOpfsPathInsideDirectory(meta.opfsPath, sourcePath))
    .map(meta => {
      const original = host.getMetaPatch(meta);
      const relativeOpfsPath = original.opfsPath.slice(sourcePrefix.length).replace(/^\//, '');
      const opfsPath = [targetPrefix, relativeOpfsPath].filter(Boolean).join('/');
      return { meta, original, moved: { ...original, opfsPath } };
    });

  const targetMetas = allMetas.filter(meta => isOpfsPathInsideDirectory(meta.opfsPath, targetPath));
  if (options.overwrite !== true && targetMetas.length > 0) {
    throw new StorageConflictError(targetMetas[0].opfsPath);
  }

  const canMoveSource = await host.filesystem.supportsDirectoryMove(sourcePath);
  const canMoveTarget = targetExists ? await host.filesystem.supportsDirectoryMove(targetPath) : true;
  const plan: DirectoryRenamePlan = {
    sourcePath,
    targetPath,
    targetExists,
    originalPaths: moves.map(move => move.original.opfsPath),
    commit: { removed: targetMetas, updated: moves.map(({ meta, moved }) => ({ meta, patch: moved })) },
    revert: { updated: moves.map(({ meta, original }) => ({ meta, patch: original })), created: targetMetas }
  };
  if (canMoveSource && canMoveTarget) return renameDirectoryWithMove(host, plan);
  return renameDirectoryWithCopy(host, plan);
}

/** 一次目录重命名 */
interface DirectoryRenamePlan extends RenamePlan {
  readonly targetExists: boolean;
  /** 源目录里已登记文件的路径 */
  readonly originalPaths: readonly string[];
}

/** 复制式目录重命名留下的副本：撤回按它来 */
interface DirectoryCopyRenameProgress {
  /** 被覆盖的旧目标的备份目录；目标原本不存在时为 `null` */
  readonly backupPath: string | null;
  readonly copyJournal: DirectoryCopyJournal;
}

/**
 * 不支持原生目录 move 时的复制式重命名：备份被覆盖的旧目标 → 复制源到目标 → 改 meta → 删源。
 *
 * @remarks
 * 改 meta 之前失败，源目录一个字节都没动过，按日志撤掉目标即可。
 * 删源本身失败时源目录可能已经删掉了一部分 —— `StorageFilesystem.removeDirectory` 只承诺递归删除与
 * 不存在时幂等，没有失败原子性 —— 这时目标里复制出来的那份才是唯一完整的副本，撤回必须先拿它把源补齐，
 * 见 {@link recoverFromSourceRemovalFailure}。
 */
async function renameDirectoryWithCopy(host: StorageFileOpsHost, plan: DirectoryRenamePlan): Promise<string> {
  const { sourcePath, targetPath, targetExists } = plan;
  const backupJournal: DirectoryCopyJournal = { files: [], createdDirectories: [] };
  const progress: DirectoryCopyRenameProgress = {
    backupPath: targetExists ? `/.rx-storage-journal-${Date.now()}-${randomToken()}` : null,
    copyJournal: { files: [], createdDirectories: [] }
  };
  const { backupPath } = progress;

  if (backupPath) {
    try {
      await copyDirectory(host, targetPath, backupPath, backupJournal);
    } catch (error) {
      return throwAfterRollback(
        error,
        () => rollbackDirectoryCopy(host, backupJournal),
        () => host.removeDirectoryPath(backupPath)
      );
    }
  }

  const copyAndCommit = async (): Promise<void> => {
    if (targetExists) await host.removeDirectoryPath(targetPath);
    await copyDirectory(host, sourcePath, targetPath, progress.copyJournal);
    await host.writeMetas(plan.commit);
  };
  const renaming = finishCommitted(
    copyAndCommit().catch((error: unknown) => throwAfterRollback(error, ...rollbackCopyRename(host, plan, progress))),
    () => host.removeDirectoryPath(sourcePath),
    error => recoverFromSourceRemovalFailure(host, error, plan, progress)
  );
  await settleCommitted(renaming, async () => {
    await discardDirectoryJournal(host, progress.copyJournal);
    await discardDirectoryJournal(host, backupJournal);
    if (backupPath) await host.removeDirectoryPath(backupPath);
  });
  return targetPath;
}

/**
 * 撤回一次复制式重命名的动作清单：删掉目标副本、从备份还原被覆盖的旧目标。
 *
 * @remarks
 * 只能在源目录完整、meta 指着源时用 —— 第一步删的是目标里那份副本，否则它就是 meta 指向的、或唯一完整的那一份。
 */
function rollbackCopyRename(
  host: StorageFileOpsHost,
  plan: DirectoryRenamePlan,
  progress: DirectoryCopyRenameProgress
): Array<() => Promise<void>> {
  return [
    () => rollbackDirectoryCopy(host, progress.copyJournal),
    () => host.removeDirectoryPath(plan.targetPath),
    () => restoreDirectoryBackup(host, progress.backupPath, plan.targetPath)
  ];
}

/**
 * 删源半途失败之后的撤回。
 *
 * @param error - 删源抛出的原始错误
 *
 * @remarks
 * 递归删除可能已经删掉了源里的一部分文件。照常撤回会先删掉目标里的副本，已经从源里删掉的那些文件就再也
 * 找不回来，meta 却被搬回去指向它们 —— 「meta 在、文件不在」。所以先用目标副本把源补齐，并确认每个已登记文件
 * 都回到了原路径，再把 meta 搬回去；这之后才走常规撤回。
 *
 * 补齐或搬回 meta 失败时一个副本都不删：目标原样保留、meta 继续指向目标（文件照样读得到），被覆盖的旧目标也留在备份目录里；
 * 抛出的错误点名这些位置，由调用方处置。补不齐时源目录可能只剩一部分，那里没有任何 meta 指向它。
 */
async function recoverFromSourceRemovalFailure(
  host: StorageFileOpsHost,
  error: unknown,
  plan: DirectoryRenamePlan,
  progress: DirectoryCopyRenameProgress
): Promise<never> {
  const { sourcePath, targetPath, originalPaths } = plan;
  const { backupPath } = progress;
  try {
    await refillDirectory(host, targetPath, sourcePath);
    await assertFilesBackAtOrigin(host, originalPaths);
  } catch (refillError) {
    const failure = `Could not restore the source ${sourcePath}, its metadata points to ${targetPath}`;
    const stranded = strandedContentError(failure, { source: targetPath, backup: backupPath }, refillError);
    return throwAfterRollback(error, () => Promise.reject(stranded));
  }
  return undoCommittedRename(host, error, plan, backupPath, rollbackCopyRename(host, plan, progress));
}

/**
 * 用一份完整副本把目录补齐：只补缺的，已经在的原件一字不动。
 *
 * @remarks
 * 不复用 {@link copyDirectory}：那一个会给每个已存在的文件先做回滚快照再覆盖。这里既不该覆盖幸存的原件，
 * 也没有要回滚的东西 —— 补进去的每个文件本就是原件的副本，补到一半失败时补进去的那些照样是对的。
 */
async function refillDirectory(host: StorageFileOpsHost, fromPath: string, toPath: string): Promise<void> {
  await host.filesystem.ensureDirectory(toPath);
  for await (const { name, kind } of host.filesystem.list(fromPath)) {
    if (kind === 'directory') {
      await refillDirectory(host, joinDirectoryPath(fromPath, name), joinDirectoryPath(toPath, name));
      continue;
    }
    const toOpfsPath = joinDirectoryAndFileName(toPath, name);
    if (await host.hasFile(toOpfsPath)) continue;
    const file = await host.filesystem.readBlob(joinDirectoryAndFileName(fromPath, name));
    await writeBlobWithoutRollback(host, toOpfsPath, file);
  }
}

/** 确认每个已登记文件都回到了重命名之前的路径；缺一个就不算补齐 */
async function assertFilesBackAtOrigin(host: StorageFileOpsHost, originalPaths: readonly string[]): Promise<void> {
  for (const opfsPath of originalPaths) {
    if (!(await host.hasFile(opfsPath))) {
      throw new Error(`Storage file was not restored to its original path: ${opfsPath}`);
    }
  }
}

/** 支持原生目录 move：把被覆盖的旧目标移到备份目录、把源移到目标，再提交 meta。 */
async function renameDirectoryWithMove(host: StorageFileOpsHost, plan: DirectoryRenamePlan): Promise<string> {
  const { sourcePath, targetPath, targetExists } = plan;
  const parentPath = getDirectoryPathFromOpfsPath(targetPath.slice(1));
  const backupName = host.createTemporaryFilePath('directory');
  const backupPath = joinDirectoryPath(parentPath, backupName);
  let targetMoved = false;
  let sourceMoved = false;
  const moveAndCommit = async (): Promise<void> => {
    if (targetExists) {
      await host.filesystem.moveDirectory(targetPath, backupPath);
      targetMoved = true;
    }
    await host.filesystem.moveDirectory(sourcePath, targetPath);
    sourceMoved = true;
    await host.writeMetas(plan.commit);
  };
  const moveBack = async (): Promise<void> => {
    const backup = targetMoved ? backupPath : null;
    if (sourceMoved) {
      await moveSourceBack(plan, backup, () => host.filesystem.moveDirectory(targetPath, sourcePath));
    }
    if (backup) await restoreFromBackup(targetPath, backup, () => host.filesystem.moveDirectory(backup, targetPath));
  };

  const renaming = moveAndCommit().catch((error: unknown) => throwAfterRollback(error, moveBack));
  await settleCommitted(renaming, async () => {
    if (targetMoved) await host.removeDirectoryPath(backupPath);
  });
  return targetPath;
}

/**
 * 把被覆盖的旧目标从备份目录写回去，写全了才删备份。
 *
 * @throws 写不回去时点名目标与备份目录，见 {@link restoreFromBackup}
 */
async function restoreDirectoryBackup(
  host: StorageFileOpsHost,
  backupPath: string | null,
  targetPath: string
): Promise<void> {
  if (!backupPath) return;
  const restoreJournal: DirectoryCopyJournal = { files: [], createdDirectories: [] };
  await restoreFromBackup(targetPath, backupPath, async () => {
    if (await host.hasDirectory(backupPath)) await copyDirectory(host, backupPath, targetPath, restoreJournal);
  });
  await discardDirectoryJournal(host, restoreJournal);
  await host.removeDirectoryPath(backupPath);
}

async function rollbackDirectoryCopy(host: StorageFileOpsHost, journal: DirectoryCopyJournal): Promise<void> {
  const rollbackErrors: unknown[] = [];
  for (const file of [...journal.files].reverse()) {
    try {
      await restoreFileState(host, file.opfsPath, file.previous);
    } catch (error) {
      rollbackErrors.push(error);
    }
  }

  for (const directoryPath of [...journal.createdDirectories].reverse()) {
    try {
      await host.removeDirectoryPath(directoryPath);
    } catch (error) {
      rollbackErrors.push(error);
    }
  }

  if (rollbackErrors.length > 0) {
    throw new AggregateError(rollbackErrors, 'Failed to roll back copied storage directory');
  }
}

async function discardDirectoryJournal(host: StorageFileOpsHost, journal: DirectoryCopyJournal): Promise<void> {
  const errors: unknown[] = [];
  for (const file of journal.files) {
    try {
      await discardFileState(host, file.previous);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) throw new AggregateError(errors, 'Failed to clean storage rollback journal');
}

async function copyDirectory(
  host: StorageFileOpsHost,
  sourcePath: string,
  targetPath: string,
  journal: DirectoryCopyJournal
): Promise<void> {
  const targetExists = await host.hasDirectory(targetPath);
  await host.filesystem.ensureDirectory(targetPath);
  if (!targetExists) {
    journal.createdDirectories.push(targetPath);
  }

  for await (const { name, kind } of host.filesystem.list(sourcePath)) {
    if (kind === 'directory') {
      await copyDirectory(host, joinDirectoryPath(sourcePath, name), joinDirectoryPath(targetPath, name), journal);
      continue;
    }

    const targetOpfsPath = joinDirectoryAndFileName(targetPath, name);
    // 这里已经自己持有快照并登记进 journal，因此写入走不带回滚的那条：
    // 换成 writeBlobToPath 会让它再取一份同样的快照，等于把每个已有目标整份抄两遍。
    const previous = await readFileIfExists(host, targetOpfsPath);
    const file = await host.filesystem.readBlob(joinDirectoryAndFileName(sourcePath, name));
    try {
      await writeBlobWithoutRollback(host, targetOpfsPath, file);
    } catch (error) {
      return throwAfterRollback(error, () => restoreFileState(host, targetOpfsPath, previous));
    }
    journal.files.push({ opfsPath: targetOpfsPath, previous });
  }
}
