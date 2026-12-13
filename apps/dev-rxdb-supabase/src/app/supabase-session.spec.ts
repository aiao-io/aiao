import { RXDB_ANONYMOUS_SUBJECT } from '@aiao/rxdb';
import type { SupabaseSessionSnapshot, SupabaseSignInAction } from '@aiao/rxdb-adapter-supabase/session';
import { describe, expect, it, vi } from 'vitest';
import {
  DEMO_ACCOUNTS,
  demoIdentityOf,
  signInAnonymousUser,
  signInDemoAccount,
  signOutToVisitor,
  type DemoSessionControl
} from './supabase-session';

const USER_ID = '00000000-0000-4000-8000-0000000000a1';
const [ALICE] = DEMO_ACCOUNTS;

function authError(code: string, message = code): Error {
  return Object.assign(new Error(message), { code });
}

/**
 * 会话层的替身：`signIn` 拿 `auth` 跑应用给的登录方式，交回的错误原样抛出（与会话层同一个约定），
 * 之后按 `confirm` 确认身份（会话层确认失败时这里抛错）。
 */
function sessionWith(auth: Record<string, unknown>, confirm: () => void = () => undefined) {
  const signIn = vi.fn(async (action: SupabaseSignInAction) => {
    const { error } = await action(auth as never);
    if (error) throw error;
    confirm();
    return {} as SupabaseSessionSnapshot;
  });
  const signOut = vi.fn(async () => undefined);
  return { session: { signIn, signOut } satisfies DemoSessionControl, signIn, signOut };
}

const snapshotOf = (user: SupabaseSessionSnapshot['user']): SupabaseSessionSnapshot => ({
  status: user ? 'signed-in' : 'visitor',
  identity: { scope: 'http://localhost:55000', subject: user?.id ?? RXDB_ANONYMOUS_SUBJECT },
  user,
  online: true,
  expiresAt: user ? Date.now() + 3_600_000 : null,
  generation: 1
});

describe('demoIdentityOf', () => {
  // 本地库按这个身份命名（US-035）：回答错了，库就开错了
  it('没有登录用户就是访客：以 anon 身份打开访客的库', () => {
    expect(demoIdentityOf(snapshotOf(null))).toEqual({ kind: 'visitor', subject: RXDB_ANONYMOUS_SUBJECT, email: null });
  });

  it('匿名登录的用户：登录身份，subject 是用户 id', () => {
    expect(demoIdentityOf(snapshotOf({ id: USER_ID, email: null, anonymous: true }))).toEqual({
      kind: 'anonymous',
      subject: USER_ID,
      email: null
    });
  });

  it('账号：带上邮箱', () => {
    expect(demoIdentityOf(snapshotOf({ id: USER_ID, email: ALICE.email, anonymous: false }))).toEqual({
      kind: 'account',
      subject: USER_ID,
      email: ALICE.email
    });
  });
});

describe('signOutToVisitor', () => {
  it('经会话层退出：只清本机会话，不吊销账号在别处的登录', async () => {
    const { session, signOut } = sessionWith({});

    await signOutToVisitor(session);

    expect(signOut).toHaveBeenCalledOnce();
  });
});

describe('signInAnonymousUser', () => {
  it('经会话层匿名登录；被拒（部署没开匿名登录）时抛出', async () => {
    const refused = new Error('Anonymous sign-ins are disabled');
    const signInAnonymously = vi.fn(async () => ({ data: { user: null, session: null }, error: refused }));
    const { session, signIn } = sessionWith({ signInAnonymously });

    await expect(signInAnonymousUser(session)).rejects.toBe(refused);
    expect(signIn).toHaveBeenCalledOnce();
    expect(signInAnonymously).toHaveBeenCalledOnce();
  });
});

describe('signInDemoAccount', () => {
  it('账号已存在：直接登录，不注册、不再加入默认租户', async () => {
    const signInWithPassword = vi.fn(async () => ({ data: { session: {} }, error: null }));
    const signUp = vi.fn();
    const onSignedUp = vi.fn();
    const { session } = sessionWith({ signInWithPassword, signUp });

    await signInDemoAccount(session, ALICE, onSignedUp);

    expect(signInWithPassword).toHaveBeenCalledWith({ email: ALICE.email, password: ALICE.password });
    expect(signUp).not.toHaveBeenCalled();
    expect(onSignedUp).not.toHaveBeenCalled();
  });

  it('第一次用：注册拿到会话就加入默认租户，再交给会话层确认身份', async () => {
    const signInWithPassword = vi.fn(async () => ({ data: {}, error: authError('invalid_credentials') }));
    const signUp = vi.fn(async () => ({ data: { session: {} }, error: null }));
    const onSignedUp = vi.fn(async () => undefined);
    const confirm = vi.fn();
    const { session } = sessionWith({ signInWithPassword, signUp }, confirm);

    await signInDemoAccount(session, ALICE, onSignedUp);

    expect(signUp).toHaveBeenCalledWith({ email: ALICE.email, password: ALICE.password });
    expect(onSignedUp).toHaveBeenCalledOnce();
    expect(onSignedUp.mock.invocationCallOrder[0]).toBeLessThan(confirm.mock.invocationCallOrder[0] ?? 0);
  });

  it('注册成功、会话层确认身份失败（例如连不上 Auth）：默认租户已经加入，重试登录不再走注册也不缺这一步', async () => {
    const signInWithPassword = vi.fn(async () => ({ data: {}, error: authError('invalid_credentials') }));
    const signUp = vi.fn(async () => ({ data: { session: {} }, error: null }));
    const onSignedUp = vi.fn(async () => undefined);
    const unreachable = authError('unreachable');
    const { session } = sessionWith({ signInWithPassword, signUp }, () => {
      throw unreachable;
    });

    await expect(signInDemoAccount(session, ALICE, onSignedUp)).rejects.toBe(unreachable);

    expect(onSignedUp).toHaveBeenCalledOnce();
  });

  it('注册成功、加入默认租户失败：错误原样抛出，不再把会话交给会话层确认', async () => {
    const joinFailed = new Error('demo_tenant_members insert denied');
    const confirm = vi.fn();
    const { session } = sessionWith(
      {
        signInWithPassword: vi.fn(async () => ({ data: {}, error: authError('invalid_credentials') })),
        signUp: vi.fn(async () => ({ data: { session: {} }, error: null }))
      },
      confirm
    );

    const onSignedUp = vi.fn(() => Promise.reject(joinFailed));

    await expect(signInDemoAccount(session, ALICE, onSignedUp)).rejects.toBe(joinFailed);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('登录失败但不是凭据错误（例如网络、限流）：原样抛出，不去注册', async () => {
    const limited = authError('over_request_rate_limit');
    const signUp = vi.fn();
    const { session } = sessionWith({ signInWithPassword: vi.fn(async () => ({ data: {}, error: limited })), signUp });

    await expect(signInDemoAccount(session, ALICE, vi.fn())).rejects.toBe(limited);
    expect(signUp).not.toHaveBeenCalled();
  });

  it('注册之后没有会话（部署要求邮箱确认）：报错说明原因，不加入租户', async () => {
    const onSignedUp = vi.fn();
    const { session } = sessionWith({
      signInWithPassword: vi.fn(async () => ({ data: {}, error: authError('invalid_credentials') })),
      signUp: vi.fn(async () => ({ data: { session: null }, error: null }))
    });

    await expect(signInDemoAccount(session, ALICE, onSignedUp)).rejects.toThrow(/邮箱确认/);
    expect(onSignedUp).not.toHaveBeenCalled();
  });
});

describe('DEMO_ACCOUNTS', () => {
  it('两个预置账号分属两个租户', () => {
    expect(DEMO_ACCOUNTS.map(account => account.tenantId)).toEqual(['xinghe', 'jiguang']);
  });
});
