/**
 * @fileoverview 会话层（US-237）：一页一个客户端、登录确认、会话恢复与离线身份、身份代次、跨标签页、退出拦截与库名。
 *
 * @remarks
 * 全部用替身，不连真栈：supabase-js 客户端、本机存储、跨标签页通道与在线状态都由测试注入。两个会话对象共用同一份存储与
 * 同一个通道集线器，就是同一个浏览器里的两个标签页；supabase-js 自己的跨标签页广播由测试在另一个标签页的认证替身上重放。
 */
import { AiaoRxError, getAiaoRxIdentityDatabaseName, RX_ANONYMOUS_SUBJECT, type AiaoRx } from '@aiao/rx';
import type { Session } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSupabase } from '../AiaoRxAdapterSupabase.js';
import {
  SupabaseSession,
  SupabaseSessionError,
  type SupabaseSessionChannel,
  type SupabaseSessionOptions,
  type SupabaseSessionSnapshot
} from '../session.js';
import { testJwt } from './realtime-test-tokens.js';

const URL_ = ' https://project-a.supabase.co/ ';
const SCOPE = 'https://project-a.supabase.co';
const ALICE = '00000000-0000-4000-8000-0000000000a1';
const BOB = '00000000-0000-4000-8000-0000000000b2';
const hour = 3_600_000;

type AuthEvent = 'INITIAL_SESSION' | 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED';
const retryable = (status = 0) =>
  Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status });
const rejected = () => Object.assign(new Error('invalid JWT'), { name: 'AuthApiError', status: 401 });
/** supabase-js 的提交守卫丢弃了这次刷新：刷新途中本机存储被别的标签页换掉（它先刷新成功）或清掉（并发退出）。 */
const discarded = () => Object.assign(new Error('Refresh discarded'), { name: 'AuthRefreshDiscardedError', status: 0 });

/** 一个用户的 supabase-js 会话；`expiresIn` 毫秒之后过期。 */
function sessionOf(user: string, options: { expiresIn?: number; email?: string | null; anonymous?: boolean } = {}) {
  return {
    access_token: testJwt({ role: 'authenticated', sub: user }),
    expires_at: Math.floor((Date.now() + (options.expiresIn ?? hour)) / 1000),
    user: {
      id: user,
      email: options.email === undefined ? `${user}@example.test` : options.email,
      is_anonymous: options.anonymous === true
    }
  } as unknown as Session;
}

/** supabase-js 客户端的替身：本机存着 `stored` 这份会话，`getUser` 按 `confirmed` 报告邮箱是否已验证。 */
function fakeSupabase(stored: Session | null = null, confirmed = true) {
  let listener: (event: AuthEvent, session: Session | null) => void = () => undefined;
  const realtime = {
    setAuth: vi.fn(async () => undefined),
    accessTokenValue: stored?.access_token ?? testJwt({ role: 'anon' })
  };
  const userOf = (session: Session) => ({
    id: session.user.id,
    email: session.user.email ?? undefined,
    email_confirmed_at: confirmed && session.user.email ? 'now' : undefined,
    is_anonymous: session.user.is_anonymous
  });
  const auth = {
    getSession: vi.fn(async () => ({ data: { session: stored }, error: null as unknown })),
    getUser: vi.fn(async (token?: string) => {
      const session = stored && stored.access_token === token ? stored : null;
      return session ?
          { data: { user: userOf(session) }, error: null as unknown }
        : { data: { user: null }, error: rejected() as unknown };
    }),
    signOut: vi.fn(async () => {
      stored = null;
      realtime.accessTokenValue = testJwt({ role: 'anon' });
      return { error: null };
    }),
    refreshSession: vi.fn(async () => ({ data: { session: stored }, error: null as unknown })),
    onAuthStateChange: vi.fn((callback: typeof listener) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    })
  };
  const client = { auth, realtime, supabaseUrl: SCOPE };
  return {
    client,
    auth,
    realtime,
    /** 换掉本机存着的会话（登录、换号），随后可以 `emit` 对应的事件 */
    store(session: Session | null) {
      stored = session;
      realtime.accessTokenValue = session?.access_token ?? testJwt({ role: 'anon' });
    },
    emit: (event: AuthEvent, session: Session | null) => listener(event, session)
  };
}

/** 同一个浏览器：一份本机存储、一个跨标签页通道集线器。 */
function browser() {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key)
  };
  type Listener = (event: { readonly data: unknown }) => void;
  const channels = new Set<{ name: string; listeners: Set<Listener> }>();
  const createChannel = (name: string): SupabaseSessionChannel => {
    const entry = { name, listeners: new Set<Listener>() };
    channels.add(entry);
    return {
      postMessage: (data: unknown) => {
        for (const other of channels) {
          if (other === entry || other.name !== name) continue;
          for (const listener of other.listeners) listener({ data: structuredClone(data) });
        }
      },
      addEventListener: (_type: 'message', listener: Listener) => void entry.listeners.add(listener),
      close: () => void channels.delete(entry)
    };
  };
  let online = true;
  return {
    map,
    storage,
    createChannel,
    setOnline: (value: boolean) => {
      online = value;
    },
    isOnline: () => online
  };
}

const opened: SupabaseSession[] = [];
afterEach(() => {
  for (const session of opened.splice(0)) session.dispose();
});

/** 一个标签页上的会话对象。 */
function tab(
  place: ReturnType<typeof browser>,
  supabase: ReturnType<typeof fakeSupabase>,
  options: Partial<SupabaseSessionOptions> = {}
) {
  const createClient = vi.fn(() => supabase.client as never);
  const session = new SupabaseSession({
    url: URL_,
    key: 'public-anon-key',
    storage: place.storage,
    createChannel: place.createChannel,
    isOnline: place.isOnline,
    createClient,
    ...options
  });
  opened.push(session);
  const changes: SupabaseSessionSnapshot[] = [];
  session.identityChange$.subscribe(snapshot => changes.push(snapshot));
  return { session, createClient, changes };
}

/** 等后台的确认（认证事件触发的 `getUser`）走完。 */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('一页一个客户端（AC#1）', () => {
  it('启动只建一个 supabase-js 客户端，并发启动也只建一次；客户端与适配器用的是同一个实例', async () => {
    const supabase = fakeSupabase(sessionOf(ALICE));
    const { session, createClient } = tab(browser(), supabase);
    await Promise.all([session.start(), session.start()]);
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(createClient.mock.calls[0]?.[0]).toBe('https://project-a.supabase.co/');
    expect(session.client).toBe(supabase.client);
  });

  it('启动与认证事件同时确认同一令牌只发一次请求，确认后重新校验', async () => {
    const stored = sessionOf(ALICE);
    const supabase = fakeSupabase(stored);
    const { session } = tab(browser(), supabase);
    supabase.auth.getSession.mockImplementationOnce(async () => {
      supabase.emit('SIGNED_IN', stored);
      return { data: { session: stored }, error: null };
    });
    expect((await session.start()).identity?.subject).toBe(ALICE);
    expect(supabase.auth.getUser).toHaveBeenCalledTimes(1);
    supabase.emit('TOKEN_REFRESHED', stored);
    await settle();
    expect(supabase.auth.getUser).toHaveBeenCalledTimes(2);
  });

  it('启动之前取客户端：报 not_started，而不是悄悄另建一个', () => {
    const { session } = tab(browser(), fakeSupabase());
    expect(() => session.client).toThrow(SupabaseSessionError);
    expect(() => session.client).toThrow(expect.objectContaining({ code: 'not_started' }));
  });
});

describe('身份与适配器的 callerIdentity() 同一口径（AC#3）', () => {
  it('scope 是项目 URL 的 origin（去掉尾斜杠与首尾空白），subject 是确认过的用户；按身份给出库名', async () => {
    const { session } = tab(browser(), fakeSupabase(sessionOf(ALICE)));
    await session.start();
    expect(session.snapshot).toMatchObject({
      status: 'signed-in',
      online: true,
      identity: { scope: SCOPE, subject: ALICE }
    });
    expect(session.databaseName('todo')).toBe(getAiaoRxIdentityDatabaseName('todo', { scope: SCOPE, subject: ALICE }));
  });

  it('适配器用会话层的客户端：它报告的调用者身份与会话层给出的逐字相同（登录与访客两种）', async () => {
    const signedIn = tab(browser(), fakeSupabase(sessionOf(ALICE)));
    await signedIn.session.start();
    const adapter = new AiaoRxAdapterSupabase({} as AiaoRx, { client: signedIn.session.client as never });
    await expect(adapter.callerIdentity()).resolves.toEqual(signedIn.session.snapshot.identity);

    const visitor = tab(browser(), fakeSupabase(), { visitor: true });
    await visitor.session.start();
    const anon = new AiaoRxAdapterSupabase({} as AiaoRx, { client: visitor.session.client as never });
    expect(visitor.session.snapshot.identity).toEqual({ scope: SCOPE, subject: RX_ANONYMOUS_SUBJECT });
    await expect(anon.callerIdentity()).resolves.toEqual(visitor.session.snapshot.identity);
  });
});

describe('没有会话时', () => {
  it('启用访客：以 anon 身份访问公开数据，有库名；不启用：未登录，没有身份，取库名报 no_identity', async () => {
    const visitor = tab(browser(), fakeSupabase(), { visitor: true });
    await visitor.session.start();
    expect(visitor.session.snapshot).toMatchObject({ status: 'visitor', user: null });
    expect(visitor.session.databaseName('todo')).toBe(
      getAiaoRxIdentityDatabaseName('todo', { scope: SCOPE, subject: RX_ANONYMOUS_SUBJECT })
    );

    const signedOut = tab(browser(), fakeSupabase());
    await signedOut.session.start();
    expect(signedOut.session.snapshot).toMatchObject({ status: 'signed-out', identity: null, user: null });
    expect(() => signedOut.session.databaseName('todo')).toThrow(expect.objectContaining({ code: 'no_identity' }));
  });
});

describe('登录（AC#2）', () => {
  it('要求邮箱已验证：验证过的得到登录身份并记下本机身份；没验证的不算登录、清掉本机会话，不留半登录状态', async () => {
    const place = browser();
    const confirmedSupabase = fakeSupabase(null, true);
    const { session } = tab(place, confirmedSupabase, { requireConfirmedEmail: true });
    await session.start();
    const signedIn = await session.signIn(async () => {
      confirmedSupabase.store(sessionOf(ALICE));
      return { data: { session: sessionOf(ALICE) }, error: null };
    });
    expect(signedIn).toMatchObject({
      status: 'signed-in',
      user: { id: ALICE, email: `${ALICE}@example.test`, anonymous: false }
    });

    const otherPlace = browser();
    const unconfirmed = fakeSupabase(null, false);
    const pending = tab(otherPlace, unconfirmed, { requireConfirmedEmail: true });
    await pending.session.start();
    await expect(
      pending.session.signIn(async () => {
        unconfirmed.store(sessionOf(BOB));
        return { data: { session: sessionOf(BOB) }, error: null };
      })
    ).rejects.toMatchObject({ code: 'email_not_confirmed' });
    expect(pending.session.snapshot).toMatchObject({ status: 'signed-out', identity: null });
    expect(unconfirmed.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect([...otherPlace.map.keys()]).toEqual([]);
  });

  it('登录方式由应用给：返回的错误原样抛出；拿不到会话（例如要求邮箱确认的注册）报 no_session', async () => {
    const supabase = fakeSupabase();
    const { session } = tab(browser(), supabase);
    await session.start();
    const failure = Object.assign(new Error('Invalid login credentials'), {
      name: 'AuthApiError',
      code: 'invalid_credentials'
    });
    await expect(session.signIn(async () => ({ data: { session: null }, error: failure }))).rejects.toBe(failure);
    await expect(session.signIn(async () => ({ data: { session: null }, error: null }))).rejects.toMatchObject({
      code: 'no_session'
    });
    expect(session.snapshot.status).toBe('signed-out');
  });

  it('匿名登录的用户是登录身份，标为匿名', async () => {
    const supabase = fakeSupabase();
    const { session } = tab(browser(), supabase, { visitor: true });
    await session.start();
    const anonymous = sessionOf(ALICE, { email: null, anonymous: true });
    await session.signIn(async () => {
      supabase.store(anonymous);
      return { data: { session: anonymous }, error: null };
    });
    expect(session.snapshot).toMatchObject({ status: 'signed-in', user: { id: ALICE, email: null, anonymous: true } });
  });
});

describe('会话恢复与离线身份（AC#4、AC#11）', () => {
  it('在线恢复：Auth 确认之后写下本机身份，只有用户 id、邮箱、是否匿名与到期时间，不存令牌', async () => {
    const place = browser();
    const stored = sessionOf(ALICE);
    await tab(place, fakeSupabase(stored)).session.start();
    const records = [...place.map.values()];
    expect(records).toHaveLength(1);
    const record = JSON.parse(records[0] ?? '') as Record<string, unknown>;
    expect(record).toEqual({
      version: 1,
      user: { id: ALICE, email: `${ALICE}@example.test`, anonymous: false },
      expiresAt: (stored.expires_at ?? 0) * 1000
    });
    expect(JSON.stringify(record)).not.toContain(stored.access_token);
  });

  it('Auth 明确拒绝（令牌无效、用户不在了）：退出、清掉本机身份与本机会话', async () => {
    const place = browser();
    await tab(place, fakeSupabase(sessionOf(ALICE))).session.start();
    const revoked = fakeSupabase(sessionOf(ALICE));
    revoked.auth.getUser.mockResolvedValue({ data: { user: null }, error: rejected() });
    const { session } = tab(place, revoked);
    await session.start();
    expect(session.snapshot).toMatchObject({ status: 'signed-out', identity: null });
    expect(revoked.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect([...place.map.keys()]).toEqual([]);
  });

  it('离线冷启动：本机身份未过期就报它、标为离线，不发任何网络请求；已过期报未登录', async () => {
    const place = browser();
    await tab(place, fakeSupabase(sessionOf(ALICE))).session.start();
    place.setOnline(false);
    const offline = fakeSupabase(sessionOf(ALICE));
    const { session } = tab(place, offline);
    await session.start();
    expect(session.snapshot).toMatchObject({
      status: 'signed-in',
      online: false,
      identity: { scope: SCOPE, subject: ALICE }
    });
    expect(offline.auth.getSession).not.toHaveBeenCalled();
    expect(offline.auth.getUser).not.toHaveBeenCalled();

    const expiredPlace = browser();
    await tab(expiredPlace, fakeSupabase(sessionOf(ALICE, { expiresIn: -hour }))).session.start();
    expiredPlace.setOnline(false);
    const expired = tab(expiredPlace, fakeSupabase(sessionOf(ALICE)));
    await expired.session.start();
    expect(expired.session.snapshot).toMatchObject({ status: 'signed-out', identity: null });
  });

  it('在线时连不上 Auth（请求中断、断网、网关 5xx）不算会话失效：沿用本机身份、标为离线，本机身份不清', async () => {
    const place = browser();
    await tab(place, fakeSupabase(sessionOf(ALICE))).session.start();
    const record = [...place.map.values()][0];
    const flaky = fakeSupabase(sessionOf(ALICE));
    flaky.auth.getUser.mockResolvedValue({ data: { user: null }, error: retryable() });
    const { session } = tab(place, flaky);
    await session.start();
    expect(session.snapshot).toMatchObject({ status: 'signed-in', online: false, identity: { subject: ALICE } });
    expect(flaky.auth.signOut).not.toHaveBeenCalled();
    expect([...place.map.values()]).toEqual([record]);
  });

  it('连不上 Auth、本机也没有身份：报未登录（启用访客时是访客），不抛错', async () => {
    const flaky = fakeSupabase(sessionOf(ALICE));
    flaky.auth.getUser.mockResolvedValue({ data: { user: null }, error: retryable(502) });
    const { session } = tab(browser(), flaky, { visitor: true });
    await expect(session.start()).resolves.toMatchObject({ status: 'visitor' });
    expect(flaky.auth.signOut).not.toHaveBeenCalled();
  });

  it('联网后刷新会话：成功就重新确认；连不上 Auth 只标为离线、保留身份；明确拒绝才退出', async () => {
    const supabase = fakeSupabase(sessionOf(ALICE));
    const { session } = tab(browser(), supabase);
    await session.start();
    supabase.auth.refreshSession.mockResolvedValueOnce({ data: { session: null }, error: retryable() });
    await session.reconnect();
    expect(session.snapshot).toMatchObject({ status: 'signed-in', online: false, identity: { subject: ALICE } });
    await session.reconnect();
    expect(session.snapshot).toMatchObject({ status: 'signed-in', online: true });
    supabase.auth.refreshSession.mockResolvedValueOnce({ data: { session: null }, error: rejected() });
    await session.reconnect();
    expect(session.snapshot).toMatchObject({ status: 'signed-out', identity: null });
  });

  it('两个标签页同时联网刷新、另一页先提交：本页的刷新被丢弃时改用本机存储里的新会话重新确认，不退出；存储已被清掉（并发退出）才退出', async () => {
    const supabase = fakeSupabase(sessionOf(ALICE));
    const { session } = tab(browser(), supabase);
    await session.start();
    // 另一页先刷新成功、换掉了本机存储里的令牌；本页的刷新被提交守卫丢弃
    const rotated = sessionOf(ALICE);
    supabase.auth.refreshSession.mockImplementationOnce(async () => {
      supabase.store(rotated);
      return { data: { session: null }, error: discarded() };
    });
    await session.reconnect();
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
    expect(session.snapshot).toMatchObject({ status: 'signed-in', online: true, identity: { subject: ALICE } });
    // 并发退出清掉了存储：同样被丢弃，这时随之退出
    supabase.auth.refreshSession.mockImplementationOnce(async () => {
      supabase.store(null);
      return { data: { session: null }, error: discarded() };
    });
    await session.reconnect();
    expect(session.snapshot).toMatchObject({ status: 'signed-out', identity: null });
  });

  it('登录交回了会话、确认身份时连不上 Auth：联网后刷新这份会话重新确认，不一直卡在访客', async () => {
    const supabase = fakeSupabase();
    const { session } = tab(browser(), supabase, { visitor: true });
    await session.start();
    // 在线确认过的访客：没有待确认的会话，联网只更新在线状态
    await session.reconnect();
    expect(supabase.auth.refreshSession).not.toHaveBeenCalled();

    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: retryable() });
    await expect(
      session.signIn(async () => {
        supabase.store(sessionOf(ALICE));
        return { data: { session: sessionOf(ALICE) }, error: null };
      })
    ).rejects.toMatchObject({ code: 'unreachable' });
    expect(session.snapshot).toMatchObject({ status: 'visitor', user: null, online: false });

    await session.reconnect();
    expect(supabase.auth.refreshSession).toHaveBeenCalledOnce();
    expect(session.snapshot).toMatchObject({ status: 'signed-in', online: true, identity: { subject: ALICE } });
  });

  it('离线时 supabase-js 报会话自然过期（SIGNED_OUT）：已确认的身份留着；在线时随之退出', async () => {
    const place = browser();
    const supabase = fakeSupabase(sessionOf(ALICE));
    const { session } = tab(place, supabase);
    await session.start();
    place.setOnline(false);
    supabase.emit('SIGNED_OUT', null);
    expect(session.snapshot).toMatchObject({ status: 'signed-in', identity: { subject: ALICE } });
    place.setOnline(true);
    supabase.emit('SIGNED_OUT', null);
    expect(session.snapshot).toMatchObject({ status: 'signed-out', identity: null });
  });
});

describe('身份代次（AC#5）', () => {
  it('身份变一次代次加一、发一次身份变化：登录、换号、退出都算，上下线与重复确认不算', async () => {
    const place = browser();
    const supabase = fakeSupabase();
    const { session, changes } = tab(place, supabase, { visitor: true });
    await session.start();
    const start = session.snapshot.generation;
    await session.signIn(async () => {
      supabase.store(sessionOf(ALICE));
      return { data: { session: sessionOf(ALICE) }, error: null };
    });
    await session.reconnect();
    await session.signIn(async () => {
      supabase.store(sessionOf(BOB));
      return { data: { session: sessionOf(BOB) }, error: null };
    });
    await session.signOut();
    expect(changes.map(change => change.identity?.subject)).toEqual([ALICE, BOB, RX_ANONYMOUS_SUBJECT]);
    expect(changes.map(change => change.generation)).toEqual([start + 1, start + 2, start + 3]);
    expect(session.isCurrent(start + 2)).toBe(false);
    expect(session.isCurrent(start + 3)).toBe(true);
  });

  it('换号途中晚到的旧确认被丢弃：先发出的确认后返回，也不会把身份改回上一个账号', async () => {
    const supabase = fakeSupabase(sessionOf(ALICE));
    const { session } = tab(browser(), supabase);
    await session.start();
    let releaseAlice: () => void = () => undefined;
    supabase.auth.getUser.mockImplementationOnce(
      (token?: string) =>
        new Promise(resolve => {
          releaseAlice = () =>
            resolve({
              data: { user: { id: ALICE, email: `${ALICE}@example.test`, email_confirmed_at: 'now' } as never },
              error: null
            });
          void token;
        })
    );
    supabase.emit('TOKEN_REFRESHED', sessionOf(ALICE));
    await settle();
    await session.signIn(async () => {
      supabase.store(sessionOf(BOB));
      return { data: { session: sessionOf(BOB) }, error: null };
    });
    releaseAlice();
    await settle();
    expect(session.snapshot.identity?.subject).toBe(BOB);
  });
});

describe('跨标签页（AC#6）', () => {
  it('一个标签页退出：另一个收到同一个身份变化，离线也一样；它的库名还是原账号的，本机数据不归会话层管', async () => {
    const place = browser();
    const first = tab(place, fakeSupabase(sessionOf(ALICE)), { visitor: true });
    const second = tab(place, fakeSupabase(sessionOf(ALICE)), { visitor: true });
    await first.session.start();
    await second.session.start();
    const aliceDatabase = second.session.databaseName('todo');
    // 两个标签页都在本机还没记下身份时打开：启动确认出 Alice 本身就是一次身份变化，只看之后的
    const started = second.changes.length;
    place.setOnline(false);
    await first.session.signOut();
    expect(second.changes.slice(started).map(change => change.identity?.subject)).toEqual([RX_ANONYMOUS_SUBJECT]);
    expect(second.session.snapshot.status).toBe('visitor');
    expect(aliceDatabase).toBe(getAiaoRxIdentityDatabaseName('todo', { scope: SCOPE, subject: ALICE }));
  });

  it('一个标签页退出：其他标签页也注销自己的 supabase-js 会话，按标签页隔离的会话存储里随后的令牌刷新不会把账号确认回来', async () => {
    const place = browser();
    const first = tab(place, fakeSupabase(sessionOf(ALICE)));
    // 各标签页各存一份会话（sessionStorage、persistSession: false）：第一个标签页的注销清不掉第二个的
    const secondSupabase = fakeSupabase(sessionOf(ALICE));
    const second = tab(place, secondSupabase);
    await first.session.start();
    await second.session.start();

    await first.session.signOut();
    expect(secondSupabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });

    secondSupabase.emit('TOKEN_REFRESHED', sessionOf(ALICE));
    await settle();
    expect(second.session.snapshot).toMatchObject({ status: 'signed-out', identity: null });
  });

  it('一个标签页换成 B：supabase-js 把登录广播到另一个标签页，另一个确认之后收到同一个身份变化', async () => {
    const place = browser();
    const firstSupabase = fakeSupabase(sessionOf(ALICE));
    const secondSupabase = fakeSupabase(sessionOf(ALICE));
    const first = tab(place, firstSupabase);
    const second = tab(place, secondSupabase);
    await first.session.start();
    await second.session.start();
    const started = second.changes.length;
    await first.session.signIn(async () => {
      firstSupabase.store(sessionOf(BOB));
      return { data: { session: sessionOf(BOB) }, error: null };
    });
    secondSupabase.store(sessionOf(BOB));
    secondSupabase.emit('SIGNED_IN', sessionOf(BOB));
    await settle();
    expect(first.changes.at(-1)?.identity?.subject).toBe(BOB);
    expect(second.changes.slice(started).map(change => change.identity?.subject)).toEqual([BOB]);
  });
});

describe('退出拦截（AC#7）', () => {
  it('拦截成立时不退出，身份与本机会话都不变；撤销拦截之后照常退出', async () => {
    const supabase = fakeSupabase(sessionOf(ALICE));
    const { session } = tab(browser(), supabase);
    await session.start();
    const unsaved = new Error('还有没保存的输入');
    const release = session.guardSignOut(() => {
      throw unsaved;
    });
    await expect(session.signOut()).rejects.toBe(unsaved);
    expect(session.snapshot).toMatchObject({ status: 'signed-in', identity: { subject: ALICE } });
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
    release();
    await session.signOut();
    expect(session.snapshot.status).toBe('signed-out');
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});

describe('库名上限（AC#8）', () => {
  it('基础名加身份后缀超出本地后端的上限：取库名时就报错，写明上限与实际长度', async () => {
    const { session } = tab(browser(), fakeSupabase(sessionOf(ALICE)));
    await session.start();
    expect(session.databaseName('a'.repeat(28), { maxBytes: 49 })).toMatch(/^a{28}-[0-9a-f]{16}$/);
    expect(() => session.databaseName('a'.repeat(29), { maxBytes: 49 })).toThrow(AiaoRxError);
    expect(() => session.databaseName('a'.repeat(29), { maxBytes: 49 })).toThrow(/50 bytes.*at most 49 bytes/);
  });
});

describe('身份的到期时刻', () => {
  it('在线确认取会话的到期时刻，离线沿用本机记录的；令牌刷新后随之更新、代次不变；没有登录用户时为 null', async () => {
    const place = browser();
    const supabase = fakeSupabase(sessionOf(ALICE));
    const { session, changes } = tab(place, supabase, { visitor: true });
    await session.start();
    const first = session.snapshot;
    expect(first.expiresAt).toBe((sessionOf(ALICE).expires_at ?? 0) * 1000);

    const refreshed = sessionOf(ALICE, { expiresIn: 3 * hour });
    supabase.store(refreshed);
    supabase.emit('TOKEN_REFRESHED', refreshed);
    await settle();
    expect(session.snapshot.expiresAt).toBe((refreshed.expires_at ?? 0) * 1000);
    expect(session.snapshot.generation).toBe(first.generation);

    place.setOnline(false);
    const offline = tab(place, fakeSupabase(sessionOf(ALICE)), { visitor: true });
    await offline.session.start();
    expect(offline.session.snapshot.expiresAt).toBe((refreshed.expires_at ?? 0) * 1000);

    await session.signOut();
    expect(session.snapshot.expiresAt).toBeNull();
    expect(changes.at(-1)?.expiresAt).toBeNull();
  });
});

describe('后端拒绝了会话（invalidate）', () => {
  it('不跑退出拦截：清掉本机身份与本机会话，发出身份变化，同一个浏览器的其他标签页随之退出', async () => {
    const place = browser();
    const firstSupabase = fakeSupabase(sessionOf(ALICE));
    const first = tab(place, firstSupabase);
    const second = tab(place, fakeSupabase(sessionOf(ALICE)));
    await first.session.start();
    await second.session.start();
    first.session.guardSignOut(() => {
      throw new Error('还有没保存的输入');
    });

    await first.session.invalidate();

    expect(first.session.snapshot).toMatchObject({ status: 'signed-out', identity: null });
    expect(first.changes.at(-1)?.identity).toBeNull();
    expect(firstSupabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect([...place.map.keys()]).toEqual([]);
    expect(second.session.snapshot.status).toBe('signed-out');
  });
});

describe('首屏之前', () => {
  it('启动之前就给出本机记下的最近一次身份（应用要在首屏之前同步建库）；启动确认出同一个人时代次不变', async () => {
    const place = browser();
    await tab(place, fakeSupabase(sessionOf(ALICE))).session.start();
    const { session, changes } = tab(place, fakeSupabase(sessionOf(ALICE)));
    expect(session.snapshot).toMatchObject({
      status: 'starting',
      online: false,
      identity: { scope: SCOPE, subject: ALICE }
    });
    const before = session.snapshot.generation;
    await session.start();
    expect(session.snapshot).toMatchObject({ status: 'signed-in', online: true, generation: before });
    expect(changes).toEqual([]);
  });

  it('释放之后不再响应认证事件与其他标签页', async () => {
    const place = browser();
    const supabase = fakeSupabase(sessionOf(ALICE));
    const first = tab(place, fakeSupabase(sessionOf(ALICE)));
    const second = tab(place, supabase);
    await first.session.start();
    await second.session.start();
    const started = second.changes.length;
    second.session.dispose();
    await first.session.signOut();
    supabase.emit('SIGNED_IN', sessionOf(BOB));
    await settle();
    expect(second.changes.slice(started)).toEqual([]);
  });

  it('建客户端途中释放（严格模式双挂载）：不挂监听、不确认，后来的会话对象记下的身份留着', async () => {
    const place = browser();
    const stale = fakeSupabase();
    let release: (client: never) => void = () => undefined;
    const first = tab(place, stale, {
      createClient: () =>
        new Promise(resolve => {
          release = resolve;
        })
    });
    const starting = first.session.start();
    first.session.dispose();
    await tab(place, fakeSupabase(sessionOf(ALICE))).session.start();
    const records = [...place.map.entries()];
    expect(records).toHaveLength(1);

    release(stale.client as never);
    await starting;
    expect(stale.auth.onAuthStateChange).not.toHaveBeenCalled();
    expect(stale.auth.getSession).not.toHaveBeenCalled();
    expect([...place.map.entries()]).toEqual(records);
  });

  it('确认途中释放：迟到的确认结果不清本机身份、不注销 supabase-js 会话，监听随释放撤掉', async () => {
    const place = browser();
    const stale = fakeSupabase();
    let answer: (result: { data: { session: Session | null }; error: unknown }) => void = () => undefined;
    stale.auth.getSession.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          answer = resolve;
        })
    );
    const first = tab(place, stale);
    const starting = first.session.start();
    await settle();
    first.session.dispose();
    await tab(place, fakeSupabase(sessionOf(ALICE))).session.start();
    const records = [...place.map.entries()];

    answer({ data: { session: null }, error: null });
    await starting;
    expect([...place.map.entries()]).toEqual(records);
    expect(stale.auth.signOut).not.toHaveBeenCalled();
    expect(stale.auth.onAuthStateChange.mock.results[0]?.value.data.subscription.unsubscribe).toHaveBeenCalled();
  });

  it('启动失败后重试：上一次挂上的认证监听与跨标签页通道先撤掉，不留两份', async () => {
    const place = browser();
    const supabase = fakeSupabase(sessionOf(ALICE));
    supabase.auth.getSession.mockRejectedValueOnce(new Error('storage blocked'));
    const closed = vi.fn();
    const createChannel = (name: string): SupabaseSessionChannel => {
      const channel = place.createChannel(name);
      return {
        ...channel,
        close: () => {
          closed();
          channel.close();
        }
      };
    };
    const { session } = tab(place, supabase, { createChannel });

    await expect(session.start()).rejects.toThrow('storage blocked');
    await session.start();

    expect(supabase.auth.onAuthStateChange).toHaveBeenCalledTimes(2);
    expect(supabase.auth.onAuthStateChange.mock.results[0]?.value.data.subscription.unsubscribe).toHaveBeenCalled();
    expect(closed).toHaveBeenCalledOnce();
    expect(session.snapshot).toMatchObject({ status: 'signed-in', identity: { subject: ALICE } });
  });
});
