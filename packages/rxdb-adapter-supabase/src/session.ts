/**
 * @fileoverview `@aiao/rxdb-adapter-supabase/session`：Supabase 会话层（US-237）。
 */
export { SupabaseSessionError, type SupabaseSessionErrorCode } from './session/supabase-session-error.js';
export { SupabaseSession } from './session/supabase-session.js';
export type {
  SupabaseSessionChannel,
  SupabaseSessionOptions,
  SupabaseSessionSnapshot,
  SupabaseSessionStatus,
  SupabaseSessionStorage,
  SupabaseSessionUser,
  SupabaseSignInAction,
  SupabaseSignInResult
} from './session/supabase-session.types.js';
