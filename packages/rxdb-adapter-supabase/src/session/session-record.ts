/**
 * @fileoverview 本机身份记录：最近一次在线确认的用户与会话到期时刻（US-237）。离线冷启动只沿用未过期的那份。
 */
import type { SupabaseSessionStorage, SupabaseSessionUser } from './supabase-session.types.js';

const RECORD_VERSION = 1;

/** 本机记下的身份。不存令牌：它只回答「上次在线确认的是谁、到什么时候」。 */
export interface SessionRecord {
  readonly user: SupabaseSessionUser;
  /** 会话到期时刻（毫秒） */
  readonly expiresAt: number;
}

const isUser = (value: unknown): value is SupabaseSessionUser => {
  const user = value as Partial<SupabaseSessionUser> | null;
  return (
    typeof user?.id === 'string' &&
    user.id.length > 0 &&
    (typeof user.email === 'string' || user.email === null) &&
    typeof user.anonymous === 'boolean'
  );
};

const parse = (raw: string): unknown => {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
};

/**
 * 读本机身份记录。
 *
 * @returns 形状不对（别的版本、被改过）时为 `null`，与没有记录一样：它只是一份缓存，不能拿来开别人的库
 */
export function readSessionRecord(storage: SupabaseSessionStorage, key: string): SessionRecord | null {
  const raw = storage.getItem(key);
  if (raw === null) return null;
  const record = parse(raw) as { version?: unknown; user?: unknown; expiresAt?: unknown } | null;
  if (record?.version !== RECORD_VERSION || !isUser(record.user)) return null;
  if (typeof record.expiresAt !== 'number' || !Number.isFinite(record.expiresAt)) return null;
  return { user: record.user, expiresAt: record.expiresAt };
}

/** 写下在线确认过的身份。 */
export function writeSessionRecord(storage: SupabaseSessionStorage, key: string, record: SessionRecord): void {
  const { id, email, anonymous } = record.user;
  storage.setItem(
    key,
    JSON.stringify({ version: RECORD_VERSION, user: { id, email, anonymous }, expiresAt: record.expiresAt })
  );
}

/** 清掉本机身份记录：退出或 Auth 明确拒绝之后。 */
export function clearSessionRecord(storage: SupabaseSessionStorage, key: string): void {
  storage.removeItem(key);
}
