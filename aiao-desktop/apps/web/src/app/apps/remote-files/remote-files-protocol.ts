import type { GatewayFrame } from '../../services/gateway-connections';

/** 远程文件（ADESK-US-219）网关帧的桌面侧形状；只接受校验过的字段，其余一律当作协议错误。 */
export type RemoteFileKind = 'file' | 'directory' | 'link' | 'other';

export interface RemoteRoot {
  readonly id: string;
  readonly name: string;
}

export interface RemoteFileEntry {
  readonly root: string;
  readonly path: string;
  readonly kind: RemoteFileKind;
  readonly size?: number;
  readonly mtime?: number;
  readonly version?: string;
  readonly linked?: boolean;
}

export interface RemoteFileRemoval {
  readonly root: string;
  readonly path: string;
}

export interface RemoteIndexPage {
  readonly cursor: string;
  readonly reset: boolean;
  readonly more: boolean;
  readonly truncated: boolean;
  readonly roots: readonly RemoteRoot[];
  readonly upserts: readonly RemoteFileEntry[];
  readonly removals: readonly RemoteFileRemoval[];
}

export interface RemoteFileStat {
  readonly root: string;
  readonly path: string;
  readonly size: number;
  readonly mtime: number;
  readonly version: string;
  readonly hash: string;
}

/** 经网关确认卡的写操作（D-35：远程写操作全部确认）。 */
export const REMOTE_OPERATIONS = ['copy', 'mkdir', 'rename', 'move', 'delete', 'upload'] as const;
export type RemoteOperation = (typeof REMOTE_OPERATIONS)[number];

/**
 * 网关发来的确认卡。`path` 是被操作的条目；新建与上传时是目标目录（空串为授权目录顶层）。
 * 其余字段按操作出现：复制、移动带 `destination`，新建、改名、上传带 `name`，删除带 `entry` 与大小或条目数，上传带 `replace`。
 */
export interface RemoteConfirmation {
  readonly id: string;
  readonly requestId: string;
  readonly operation: RemoteOperation;
  readonly root: string;
  readonly path: string;
  readonly destination?: string;
  readonly name?: string;
  readonly size?: number;
  readonly items?: number;
  readonly entry?: 'file' | 'directory';
  readonly replace?: boolean;
}

/** 网关回的结构化原因；桌面只认这些，未知原因按 `unavailable` 处理。 */
export const REMOTE_FILE_ERRORS = [
  'refused',
  'missing',
  'conflict',
  'exists',
  'too_large',
  'busy',
  'denied',
  'expired',
  'cancelled',
  'disabled',
  'invalid',
  'unsupported',
  'unavailable',
  'disconnected',
  'timeout',
  'corrupt'
] as const;
export type RemoteFileErrorCode = (typeof REMOTE_FILE_ERRORS)[number];

export class RemoteFilesError extends Error {
  constructor(readonly code: RemoteFileErrorCode) {
    super(`Remote files request failed: ${code}`);
    this.name = 'RemoteFilesError';
  }
}

export function errorCodeOf(value: unknown): RemoteFileErrorCode {
  return REMOTE_FILE_ERRORS.find(code => code === value) ?? 'unavailable';
}

const text = (value: unknown, max = 4096): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const KINDS: readonly string[] = ['file', 'directory', 'link', 'other'];

function entryOf(value: unknown): RemoteFileEntry | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (!text(row['root'], 16) || !text(row['path']) || typeof row['kind'] !== 'string' || !KINDS.includes(row['kind']))
    return null;
  const kind = row['kind'] as RemoteFileKind;
  if (kind !== 'file') return { root: row['root'], path: row['path'], kind };
  if (!count(row['size']) || !count(row['mtime']) || !text(row['version'], 64)) return null;
  return {
    root: row['root'],
    path: row['path'],
    kind,
    size: row['size'],
    mtime: row['mtime'],
    version: row['version'],
    ...(row['linked'] === true && { linked: true })
  };
}

function removalOf(value: unknown): RemoteFileRemoval | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  return text(row['root'], 16) && text(row['path']) ? { root: row['root'], path: row['path'] } : null;
}

function rootOf(value: unknown): RemoteRoot | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  return text(row['id'], 16) && text(row['name'], 255) ? { id: row['id'], name: row['name'] } : null;
}

function all<T>(value: unknown, parse: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const rows = value.map(parse);
  return rows.every(row => row !== null) ? (rows as T[]) : null;
}

/** 解析一页索引；任何一行不合法都整页拒绝，免得把半份索引当成完整的。 */
export function readIndexPage(frame: GatewayFrame): RemoteIndexPage {
  const upserts = all(frame['upserts'], entryOf);
  const removals = all(frame['removals'], removalOf);
  const roots = all(frame['roots'], rootOf);
  if (
    !text(frame['cursor'], 64) ||
    typeof frame['reset'] !== 'boolean' ||
    typeof frame['more'] !== 'boolean' ||
    typeof frame['truncated'] !== 'boolean' ||
    !upserts ||
    !removals ||
    !roots
  )
    throw new RemoteFilesError('corrupt');
  return {
    cursor: frame['cursor'],
    reset: frame['reset'],
    more: frame['more'],
    truncated: frame['truncated'],
    roots,
    upserts,
    removals
  };
}

export function readStat(frame: GatewayFrame): RemoteFileStat {
  const entry = frame['entry'] as Record<string, unknown> | undefined;
  if (
    !entry ||
    !text(entry['root'], 16) ||
    !text(entry['path']) ||
    !count(entry['size']) ||
    !count(entry['mtime']) ||
    !text(entry['version'], 64) ||
    typeof entry['hash'] !== 'string' ||
    !/^[\da-f]{64}$/u.test(entry['hash'])
  )
    throw new RemoteFilesError('corrupt');
  return {
    root: entry['root'],
    path: entry['path'],
    size: entry['size'],
    mtime: entry['mtime'],
    version: entry['version'],
    hash: entry['hash']
  };
}

/** 按操作核对确认卡的字段；缺字段或类型不对的卡不显示（对应的请求按超时处理）。 */
export function readConfirmation(frame: GatewayFrame): RemoteConfirmation | null {
  const { id, requestId, operation, root, path, destination, name, size, items, entry, replace } = frame;
  if (!text(id, 64) || !text(requestId, 64) || !text(root, 16) || typeof path !== 'string' || path.length > 4096)
    return null;
  if (!REMOTE_OPERATIONS.some(known => known === operation)) return null;
  const base = { id, requestId, operation: operation as RemoteOperation, root, path };
  switch (operation) {
    case 'copy':
      return text(path) && typeof destination === 'string' && count(size) ? { ...base, destination, size } : null;
    case 'move':
      return text(path) && typeof destination === 'string' ? { ...base, destination } : null;
    case 'mkdir':
    case 'rename':
      return text(name, 255) && (operation === 'mkdir' || text(path)) ? { ...base, name } : null;
    case 'upload':
      return text(name, 255) && count(size) && typeof replace === 'boolean' ? { ...base, name, size, replace } : null;
    default:
      if (!text(path)) return null;
      if (entry === 'file' && count(size)) return { ...base, entry, size };
      return entry === 'directory' && count(items) ? { ...base, entry, items } : null;
  }
}

/** 索引条目的稳定键：同一网关内按授权目录与相对路径唯一。 */
export const entryKey = (entry: Pick<RemoteFileEntry, 'root' | 'path'>): string => `${entry.root}/${entry.path}`;
