import { SupabaseSessionError } from '@aiao/rxdb-adapter-supabase/session';
import { describe, expect, it } from 'vitest';
import { appConfig } from '../app-config';
import { loginFailureOf, storefrontSessionOptions } from './session';

describe('用户端的登录会话（ADMIN-US-285）', () => {
  it('存储键与管理端不同、要求邮箱已验证：同一个浏览器里两边的登录互不顶替（AC#12）', () => {
    const options = storefrontSessionOptions(
      { supabaseUrl: 'http://127.0.0.1:4500', supabaseKey: 'anon' },
      appConfig.storagePrefix
    );
    expect(options.requireConfirmedEmail).toBe(true);
    const keys = [options.storageKey, options.clientOptions?.auth?.storageKey];
    for (const key of keys) {
      expect(key).toMatch(/^aiao\.storefront\./);
      // 管理端的会话层与 supabase-js 认证存储的键（协作包 client/session.ts）
      expect(key).not.toMatch(/^admin-collaboration-/);
    }
    expect(new Set(keys).size).toBe(2);
  });

  it('登录失败按 GoTrue 的错误码与会话层的错误归类', () => {
    expect(loginFailureOf({ code: 'otp_expired', status: 403 })).toBe('invalid');
    expect(loginFailureOf({ code: 'email_address_invalid', status: 400 })).toBe('email');
    expect(loginFailureOf({ code: 'over_email_send_rate_limit', status: 429 })).toBe('limit');
    expect(loginFailureOf({ name: 'AuthRetryableFetchError', status: 0 })).toBe('offline');
    expect(loginFailureOf(new SupabaseSessionError('email_not_confirmed', 'x'))).toBe('unconfirmed');
    expect(loginFailureOf(new SupabaseSessionError('unreachable', 'x'))).toBe('offline');
    expect(loginFailureOf(new SupabaseSessionError('rejected', 'x'))).toBe('failed');
    expect(loginFailureOf(new Error('boom'))).toBe('failed');
  });
});
