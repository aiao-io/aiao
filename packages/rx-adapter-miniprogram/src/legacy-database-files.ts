/**
 * @fileoverview 改名前（0.0.29 及更早）写下的库目录、库文件名与回滚余量名，以及把它们逐文件升级成现名的迁移。
 *
 * @remarks
 * 0.0.29 及更早的默认库目录是 `${userDataPath}/rxdb-wa-sqlite`，库文件名前缀是 `rxdb-`，回滚余量后缀是 `.rxdb-reserve`；
 * 现名分别是 `rx-wa-sqlite`、`rx-`、`.rx-reserve`（见 `wechat-file-vfs.ts`）。旧名**只**出现在本模块，
 * 本模块也不从包入口导出：它是一段一次性的迁移，不是 API。
 *
 * 小程序文件系统契约里没有 `rename`，也没有列目录：只能按已知的库名逐个探测，每个文件走
 * 「复制 → 读回逐字节比对 → 删旧」。整份库升级期间在现名目录里立一个升级标记，它把两种「新旧并存」分开：
 * - 有标记：上一轮升级被打断。旧名还在的文件以旧名为准重新复制（现名可能只写了一半）；
 *   旧名已经删掉的文件，现名在删旧之前就读回比对过，是完整的。
 * - 没有标记：现名不是本迁移写的（比如退回旧版本后旧客户端又建了一份），拒绝择一，交人工。
 *
 * 可删除条件：确认不再有用户从 0.0.29 及更早版本直接升级到当前版本之后，连同 `wechat-file-vfs.ts`
 * 里唯一的调用点一起删掉。
 */
import { errorMessage } from './error-message.js';

/** 0.0.29 及更早的默认库目录名，接在宿主用户数据目录后面。 */
const LEGACY_DATABASE_DIRECTORY = 'rxdb-wa-sqlite';

/** 0.0.29 及更早的库文件名前缀；编码段与现名相同，只有前缀不同。 */
const LEGACY_FILENAME_PREFIX = 'rxdb-';

/** 0.0.29 及更早的回滚余量后缀，接在主库路径后面。余量是一块全零的占位，不承载数据，升级时直接删掉。 */
const LEGACY_RESERVE_SUFFIX = '.rxdb-reserve';

/**
 * 升级标记的后缀，接在**现名**主库路径后面。
 *
 * @remarks
 * 不以 `.数字` 结尾，不会与任何块重名；也不是 SQLite 会派生的侧车名（`-journal` 等）。
 */
const UPGRADE_MARKER_SUFFIX = '.rx-upgrade';

/**
 * 一份库在宿主上可能有的文件：SQLite 的侧车在前，主库排最后。
 *
 * @remarks
 * 与 `wechat-file-vfs.ts` 里 `clear()` 清理的是同一组后缀。主库最后搬，是为了让「主库在旧名」一直等价于「这份库还没搬完」。
 */
const DATABASE_FILE_SUFFIXES = ['-journal', '-wal', '-shm', ''] as const;

/** 升级用到的同步文件操作；由 `wechat-file-vfs.ts` 用它自己的文件原语实现。 */
export interface LegacyDatabaseFileOperations {
  /** 文件或目录是否存在；缺失返回 `false`，其余错误抛出。 */
  exists(path: string): boolean;
  /** 整份读出文件字节。 */
  read(path: string): Uint8Array;
  /** 整份覆盖写文件。 */
  write(path: string, data: Uint8Array): void;
  /** 删除文件；本来就不存在不算错。 */
  remove(path: string): void;
}

/** 一份库新旧两代的位置。 */
export interface LegacyDatabaseLocation {
  /** 现名库目录。 */
  readonly root: string;
  /** 0.0.29 及更早的库目录：调用方显式传了库目录时与 {@link root} 相同，否则由 {@link legacyDefaultDatabaseRoot} 求出。 */
  readonly legacyRoot: string;
  /** 现名主库路径：`${root}/rx-<编码名>`。 */
  readonly databasePath: string;
  /** 文件名去掉前缀后的编码段，两代相同。 */
  readonly encodedName: string;
}

/** 一个物理文件从旧名到现名。 */
interface FileMove {
  readonly from: string;
  readonly to: string;
}

/**
 * 未显式传库目录时，0.0.29 及更早用的默认库目录。
 *
 * @param userDataPath - 宿主用户数据目录
 * @returns `${userDataPath}/rxdb-wa-sqlite`
 */
export function legacyDefaultDatabaseRoot(userDataPath: string): string {
  return `${userDataPath}/${LEGACY_DATABASE_DIRECTORY}`;
}

/** 与 `wechat-file-vfs.ts` 的 `chunkPath` 同形：逻辑文件 `P` 的第 `index` 块存成 `P.index`。 */
function chunkPath(path: string, index: number): string {
  return `${path}.${index}`;
}

/**
 * 一个逻辑文件在宿主上的全部物理文件：单文件本身，或从 `.0` 起连续的块。
 *
 * @remarks
 * 块按块号**倒序**排，`.0` 最后：`.0` 是分块文件的存在标记，最后搬才能让「旧名 `.0` 还在」一直等价于
 * 「旧文件还没搬完」，被打断后剩下的旧块也仍是从 `.0` 起的连续一段，下次照样探测得到。
 * 没有 `.0` 的残块按分块布局的约定本来就不属于任何文件，不搬。
 */
function physicalFiles(operations: LegacyDatabaseFileOperations, from: string, to: string): FileMove[] {
  const moves: FileMove[] = operations.exists(from) ? [{ from, to }] : [];
  let end = 0;
  while (operations.exists(chunkPath(from, end))) end++;
  for (let index = end - 1; index >= 0; index--) {
    moves.push({ from: chunkPath(from, index), to: chunkPath(to, index) });
  }
  return moves;
}

/** 现名下是否已经有这份库的任何文件。 */
function hasCurrentFiles(operations: LegacyDatabaseFileOperations, databasePath: string): boolean {
  return DATABASE_FILE_SUFFIXES.some(suffix => {
    const path = `${databasePath}${suffix}`;
    return operations.exists(path) || operations.exists(chunkPath(path, 0));
  });
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) return false;
  return true;
}

/**
 * 搬一个文件：先删现名上可能残留的半份副本，再复制、读回比对，最后删旧。
 *
 * @remarks
 * 先删现名是为了配额：上一轮写了一半的副本还占着空间，留着它再写一份，撞配额的机会平白翻倍。
 * 删旧放在比对之后：旧文件一旦删掉，现名就是这个文件唯一的一份，必须已经确认完整。
 */
function moveFile(operations: LegacyDatabaseFileOperations, move: FileMove): void {
  try {
    operations.remove(move.to);
    const data = operations.read(move.from);
    operations.write(move.to, data);
    if (!sameBytes(operations.read(move.to), data)) throw new Error('读回不一致');
    operations.remove(move.from);
  } catch (error) {
    throw new Error(`升级改名前的库文件 ${move.from} → ${move.to} 失败: ${errorMessage(error)}`, { cause: error });
  }
}

/**
 * 在打开库之前，把 0.0.29 及更早写下的这份库的文件逐个升级成现名。
 *
 * @param operations - 宿主文件系统上的同步文件操作
 * @param location - 这份库新旧两代的位置
 * @throws 新旧两代同时存在而没有升级标记时抛出，两边都不动；复制、比对或删除失败时抛出，
 *   旧文件保持完整，下次打开从中断处继续
 *
 * @remarks
 * 幂等：只有现名、或什么都没有时不写任何东西。未显式传库目录且旧目录不存在时只探测这一次，
 * 绝大多数打开走的就是这条路。
 */
export function upgradeLegacyDatabaseFiles(
  operations: LegacyDatabaseFileOperations,
  location: LegacyDatabaseLocation
): void {
  const { root, legacyRoot, databasePath, encodedName } = location;
  // 旧目录从不被本迁移删除，它不存在就说明这台设备上从来没有过旧版本的库
  if (legacyRoot !== root && !operations.exists(legacyRoot)) return;

  const legacyPath = `${legacyRoot}/${LEGACY_FILENAME_PREFIX}${encodedName}`;
  const legacyReserve = `${legacyPath}${LEGACY_RESERVE_SUFFIX}`;
  const marker = `${databasePath}${UPGRADE_MARKER_SUFFIX}`;
  const moves = DATABASE_FILE_SUFFIXES.flatMap(suffix =>
    physicalFiles(operations, `${legacyPath}${suffix}`, `${databasePath}${suffix}`)
  );
  const resuming = operations.exists(marker);

  if (moves.length > 0 && !resuming) {
    if (hasCurrentFiles(operations, databasePath)) {
      throw new Error(
        `小程序库文件升级冲突：旧名 ${legacyPath} 与现名 ${databasePath} 同时存在，拒绝择一；请确认保留哪一份后删掉另一份再打开`
      );
    }
    operations.write(marker, new Uint8Array(0));
  }
  // 余量只是占位，先删掉它把配额让给下面的复制
  if (operations.exists(legacyReserve)) operations.remove(legacyReserve);
  for (const move of moves) moveFile(operations, move);
  if (moves.length > 0 || resuming) operations.remove(marker);
}
