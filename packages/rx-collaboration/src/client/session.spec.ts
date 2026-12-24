import { createClient, type Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollaborationError } from '../model.js';
import { workbenchCopy } from './device-copy.js';
import { AuthSession, authSession, registerAuthSession } from './session.js';
import { TaskLedger, type TaskEntry } from './task-ledger.js';
import { memoryStorage } from './team.testing.js';

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }));
const sessions: AuthSession[] = [];
function browserStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
    removeItem: (key: string) => map.delete(key)
  };
}
const hour = 3_600_000;
/** 平台会话层（US-237）的本机身份记录：Admin 以 `admin-collaboration-session:<接口前缀>` 为键前缀。 */
const RECORD_KEY = 'admin-collaboration-session:/test:identity';
/** Supabase 认证客户端的替身：本机会话是 `user` 的，`getUser` 按 `confirmed` 决定邮箱是否已验证。 */
function authClient(user = 'alice', confirmed = true) {
  let listener: (event: string, session: Session | null) => void = () => undefined;
  const session = {
    access_token: `access-${user}`,
    expires_at: Math.floor((Date.now() + hour) / 1000),
    user: { id: user, email: `${user}@example.test` }
  } as unknown as Session;
  const auth = {
    getSession: vi.fn(async () => ({ data: { session }, error: null })),
    getUser: vi.fn(async () => ({
      data: { user: { id: user, email: `${user}@example.test`, email_confirmed_at: confirmed ? 'now' : null } },
      error: null
    })),
    signInWithOtp: vi.fn(async () => ({ error: null as unknown })),
    verifyOtp: vi.fn(async () => ({ data: { session }, error: null as unknown })),
    refreshSession: vi.fn(async () => ({ data: { session }, error: null })),
    signOut: vi.fn(async () => ({ error: null })),
    onAuthStateChange: vi.fn((callback: typeof listener) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    })
  };
  vi.mocked(createClient).mockReturnValue({ auth } as unknown as ReturnType<typeof createClient>);
  return { auth, session, emit: (event: string, value: Session | null) => listener(event, value) };
}
function create(
  base = '/test',
  config = vi.fn(async () => ({ supabaseUrl: 'http://auth.test', supabaseKey: 'public' }))
) {
  const session = new AuthSession(base, { loadConfig: config });
  sessions.push(session);
  const events: string[] = [];
  session.addEventListener('identity', () => events.push(session.user?.id ?? 'none'));
  return { session, config, events };
}
beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('localStorage', browserStorage());
});
afterEach(() => {
  sessions.splice(0).forEach(session => session.dispose());
  vi.unstubAllGlobals();
  vi.mocked(createClient).mockReset();
});

describe('全局登录会话', () => {
  it('初始化读取公开配置、建立认证客户端，本机会话经 getUser 确认后写下缓存授权；重复初始化只做一次', async () => {
    const { auth } = authClient();
    const { session, config, events } = create();
    await Promise.all([session.initialize(), session.initialize()]);
    expect(config).toHaveBeenCalledTimes(1);
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createClient).mock.calls[0]).toEqual([
      'http://auth.test',
      'public',
      {
        auth: {
          storageKey: 'admin-collaboration-auth:http://auth.test',
          detectSessionInUrl: false,
          autoRefreshToken: true
        }
      }
    ]);
    expect(auth.getUser).toHaveBeenCalledWith('access-alice');
    expect(session.user).toEqual({ id: 'alice', email: 'alice@example.test', verified: true });
    expect(session.online).toBe(true);
    expect(JSON.parse(localStorage.getItem(RECORD_KEY)!).user.id).toBe('alice');
    expect(events).toEqual(['alice']);
  });
  it('读不到公开配置时初始化失败，下一次调用会重新尝试', async () => {
    authClient();
    const config = vi
      .fn()
      .mockRejectedValueOnce(new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试'))
      .mockResolvedValue({ supabaseUrl: 'http://auth.test', supabaseKey: 'public' });
    const { session } = create('/test', config);
    await expect(session.initialize()).rejects.toMatchObject({ code: 'unavailable' });
    await session.initialize();
    expect(session.user?.id).toBe('alice');
  });
  it('邮箱没有验证的账号不算登录：身份为空，本机会话随之清掉，不留半登录状态', async () => {
    const { auth } = authClient('alice', false);
    const { session } = create();
    await session.initialize();
    expect(session.user).toBeNull();
    expect(localStorage.getItem(RECORD_KEY)).toBeNull();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
  it('发送验证码后给出提示；验证码登录成功后清掉提示；GoTrue 的错误换成产品词条', async () => {
    const { auth } = authClient();
    const { session } = create();
    await session.initialize();
    await session.sendCode('alice@example.test');
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'alice@example.test',
      options: { shouldCreateUser: true }
    });
    expect([session.message, session.messageTone]).toEqual(['验证码已发送，请检查邮箱', 'success']);
    await session.verify('alice@example.test', '123456');
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: 'alice@example.test', token: '123456', type: 'email' });
    expect(session.message).toBe('');
    auth.verifyOtp.mockResolvedValueOnce({
      data: { session: null as unknown as Session },
      error: Object.assign(new Error('Token has expired or is invalid'), { code: 'otp_expired', status: 403 })
    });
    await expect(session.verify('alice@example.test', '000000')).rejects.toMatchObject({
      code: 'invalid',
      message: '验证码已过期或无效，请重新获取'
    });
  });
  it('任意登录方式：signIn() 等平台会话层确认身份之后才返回，成功后清掉提示', async () => {
    const { auth, session: supabaseSession } = authClient();
    auth.getSession.mockResolvedValueOnce({ data: { session: null as unknown as Session }, error: null });
    const { session } = create();
    await session.initialize();
    expect(session.user).toBeNull();
    session.notify('上一次的提示', 'error');
    const signInWithPassword = vi.fn(async () => ({ data: { session: supabaseSession }, error: null }));
    await session.signIn(signInWithPassword);
    expect(signInWithPassword).toHaveBeenCalledWith(auth);
    expect(session.user?.id).toBe('alice');
    expect(session.message).toBe('');
  });
  it('signIn() 失败时原样抛出登录方式的错误，不建立身份；初始化之前调用按未配置拒绝', async () => {
    const { auth } = authClient();
    auth.getSession.mockResolvedValueOnce({ data: { session: null as unknown as Session }, error: null });
    const { session } = create();
    await expect(session.signIn(vi.fn())).rejects.toMatchObject({ code: 'configuration' });
    await session.initialize();
    const refused = Object.assign(new Error('Invalid login credentials'), { code: 'invalid_credentials' });
    await expect(session.signIn(async () => ({ data: { session: null }, error: refused }))).rejects.toThrow(
      'Invalid login credentials'
    );
    expect(session.user).toBeNull();
  });
  it('可以传入建客户端的函数：平台统一登录的 SDK 建的客户端由会话层持有，不再另建一个', async () => {
    const { auth } = authClient();
    const createClientOf = vi.fn(() => ({ auth }) as unknown as ReturnType<typeof createClient>);
    const session = new AuthSession('/test', {
      loadConfig: async () => ({ supabaseUrl: 'http://auth.test', supabaseKey: 'public' }),
      createClient: createClientOf
    });
    sessions.push(session);
    await session.initialize();
    expect(createClientOf).toHaveBeenCalledWith('http://auth.test', 'public', expect.anything());
    expect(createClient).not.toHaveBeenCalled();
    expect(session.user?.id).toBe('alice');
  });
  it('应用启动时登记自己建的会话，authSession() 之后都取到它；已经有了再登记就报错，不会出现两个会话', () => {
    const session = new AuthSession('/registered');
    sessions.push(session);
    registerAuthSession(session);
    expect(authSession('/registered')).toBe(session);
    expect(() => registerAuthSession(new AuthSession('/registered'))).toThrow(/already/);
  });
  it('清理设备数据前可先运行退出检查，拒绝时不触碰数据', async () => {
    authClient();
    const { session } = create();
    await session.initialize();
    const guard = vi.fn(() => {
      throw new CollaborationError('unsaved', '先在编辑界面里保存或取消未保存的输入');
    });
    session.guardLogout(guard);

    expect(() => session.assertCanLogout()).toThrowError('先在编辑界面里保存或取消未保存的输入');
    expect(guard).toHaveBeenCalledOnce();
    expect(session.user?.id).toBe('alice');
  });
  it('清理流程退出：前置检查已通过，不重复运行守卫', async () => {
    const { auth } = authClient();
    const { session } = create();
    await session.initialize();
    const guard = vi.fn();
    session.guardLogout(guard);

    session.assertCanLogout();
    await session.logoutAfterCheck();

    expect(guard).toHaveBeenCalledOnce();
    expect(session.user).toBeNull();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('退出：先跑登记过的检查（被拒绝时保持登录），再清除身份与缓存授权、清除本机会话', async () => {
    const { auth } = authClient();
    const { session, events } = create();
    await session.initialize();
    const unguard = session.guardLogout(() => {
      throw new CollaborationError('unsaved', '先在编辑界面里保存或取消未保存的输入');
    });
    await expect(session.logout()).rejects.toMatchObject({ code: 'unsaved' });
    expect(session.user?.id).toBe('alice');
    unguard();
    await session.logout();
    expect(session.user).toBeNull();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(localStorage.getItem(RECORD_KEY)).toBeNull();
    expect(events).toEqual(['alice', 'none']);
  });
  it('同一浏览器的另一个页面退出同一账号时，本页随之退出', async () => {
    authClient();
    const { session } = create();
    await session.initialize();
    const other = create().session;
    await other.initialize();
    await other.logout();
    await vi.waitFor(() => expect(session.user).toBeNull());
  });
  it('离线冷启动只信任未过期的缓存授权，不访问 Auth；过期即保持未登录', async () => {
    const { auth } = authClient();
    await create().session.initialize();
    vi.stubGlobal('navigator', { onLine: false });
    const cold = create();
    await cold.session.initialize();
    expect(cold.session.user?.id).toBe('alice');
    expect(cold.session.online).toBe(false);
    expect(cold.config).not.toHaveBeenCalled();
    expect(auth.getUser).toHaveBeenCalledTimes(1);
    const grant = JSON.parse(localStorage.getItem(RECORD_KEY)!);
    localStorage.setItem(RECORD_KEY, JSON.stringify({ ...grant, expiresAt: 1 }));
    const expired = create();
    await expired.session.initialize();
    expect(expired.session.user).toBeNull();
  });
  it('离线时 supabase-js 恢复出本机会话（SIGNED_IN）也绕不过缓存授权：授权过期仍未登录，有效时到期时间以授权为准', async () => {
    const { session: stored, emit } = authClient();
    await create().session.initialize();
    vi.stubGlobal('navigator', { onLine: false });
    const key = RECORD_KEY;
    const grant = JSON.parse(localStorage.getItem(key)!) as { expiresAt: number };
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    localStorage.setItem(key, JSON.stringify({ ...grant, expiresAt: 1 }));
    const expired = create();
    await expired.session.initialize();
    emit('SIGNED_IN', stored);
    await settle();
    expect(expired.session.user).toBeNull();
    expect(expired.events).toEqual([]);
    localStorage.setItem(key, JSON.stringify(grant));
    const valid = create();
    await valid.session.initialize();
    emit('SIGNED_IN', { ...stored, expires_at: Math.floor((Date.now() + 5 * hour) / 1000) } as Session);
    await settle();
    expect(valid.session.user?.id).toBe('alice');
    expect(valid.session.expiresAt).toBe(grant.expiresAt);
  });
  it('首次使用（没有缓存的公开配置）离线时拒绝', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await expect(create().session.initialize()).rejects.toMatchObject({ code: 'offline' });
  });
  it('离线时会话自然过期（SIGNED_OUT）保留已确认的身份，在线时随之退出', async () => {
    const { emit } = authClient();
    const { session } = create();
    await session.initialize();
    vi.stubGlobal('navigator', { onLine: false });
    emit('SIGNED_OUT', null);
    expect(session.user?.id).toBe('alice');
    vi.stubGlobal('navigator', { onLine: true });
    emit('SIGNED_OUT', null);
    expect(session.user).toBeNull();
  });
  it('在线确认身份时网络失败（请求被中断、断网、网关 5xx）不算会话失效：不退出、不清缓存授权，按离线沿用它', async () => {
    authClient('alice');
    await create().session.initialize();
    const grant = localStorage.getItem(RECORD_KEY);
    const { auth } = authClient('alice');
    auth.getUser.mockResolvedValue({
      data: { user: null },
      error: Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 })
    } as never);
    const { session, events } = create();
    await session.initialize();
    expect(session.user?.id).toBe('alice');
    expect(session.online).toBe(false);
    expect(events).toEqual(['alice']);
    expect(localStorage.getItem(RECORD_KEY)).toBe(grant);
  });
  it('在线确认身份时网络失败、本机也没有缓存授权：保持未登录，但不当作会话失效抛错', async () => {
    const { auth } = authClient('alice');
    auth.getUser.mockResolvedValue({
      data: { user: null },
      error: Object.assign(new Error('Bad Gateway'), { name: 'AuthRetryableFetchError', status: 502 })
    } as never);
    const { session } = create();
    await expect(session.initialize()).resolves.toBeUndefined();
    expect(session.user).toBeNull();
    expect(localStorage.getItem(RECORD_KEY)).toBeNull();
  });
  it('联网后刷新会话时网络又断了：保持已确认的身份、标为离线，不按会话失效退出', async () => {
    const { auth } = authClient('alice');
    const { session } = create();
    await session.initialize();
    auth.refreshSession.mockResolvedValue({
      data: { session: null },
      error: Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 })
    } as never);
    await expect(session.reconnect()).resolves.toBeUndefined();
    expect(session.user?.id).toBe('alice');
    expect(session.online).toBe(false);
    expect(localStorage.getItem(RECORD_KEY)).not.toBeNull();
  });
  it('离线沿用的身份联网确认之后再派发一次 identity：团队协作据此从离线切到在线', async () => {
    authClient('alice');
    await create().session.initialize();
    vi.stubGlobal('navigator', { onLine: false });
    const { session, events } = create();
    await session.initialize();
    expect([session.user?.id, session.online]).toEqual(['alice', false]);
    vi.stubGlobal('navigator', { onLine: true });
    await session.reconnect();
    expect(session.online).toBe(true);
    expect(events).toEqual(['alice', 'alice']);
  });
  it('后端拒绝了会话（命令入口报 unauthenticated）：不跑退出拦截，身份立即清掉，本机会话随之清除', async () => {
    const { auth } = authClient('alice');
    const { session, events } = create();
    await session.initialize();
    session.guardLogout(() => {
      throw new CollaborationError('unsaved', '先在编辑界面里保存或取消未保存的输入');
    });
    session.signOut();
    expect(session.user).toBeNull();
    expect(events).toEqual(['alice', 'none']);
    await vi.waitFor(() => expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' }));
    expect(localStorage.getItem(RECORD_KEY)).toBeNull();
  });
  it('联网后刷新会话并重新确认身份', async () => {
    const { auth } = authClient();
    const { session } = create();
    await session.initialize();
    await session.reconnect();
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(auth.getUser).toHaveBeenCalledTimes(2);
    expect(session.online).toBe(true);
  });
  it('应用共用一个会话：同一接口前缀拿到同一个实例', () => {
    expect(authSession('/shared-test')).toBe(authSession('/shared-test'));
    expect(authSession('/shared-test')).not.toBe(authSession('/another-test'));
    authSession('/shared-test').dispose();
    authSession('/another-test').dispose();
  });
});

describe('冷启动没有确认出本机记下的账号：锁定它在此设备上的工作台副本（契约 C01，ADMIN-US-280 AC#6）', () => {
  const workbench = { teamId: 'team', appId: 'app', name: '资产工作台' };
  const branch = (userId: string, taskId: string, unpushed: number): TaskEntry => ({
    context: { userId, teamId: 'team', appId: 'app', taskId },
    name: `分支${taskId}`,
    nameSource: 'user',
    base: 'root',
    branchId: `task/${taskId}/1`,
    remoteHead: 'root',
    registered: false,
    createdAt: 1,
    unpushed,
    behind: 0,
    uploads: [],
    locked: false,
    verifiedAt: 1
  });
  /** 此设备：alice 在线登录过一次（本机记下了她的身份），留有两条分支（未推送 1 项）；bob 也留有一条。 */
  async function device() {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    authClient('alice');
    await create().session.initialize();
    const ledger = new TaskLedger(storage);
    ledger.rememberWorkbench('alice', workbench);
    ledger.write(branch('alice', 'a', 0).context, () => branch('alice', 'a', 0));
    ledger.write(branch('alice', 'b', 1).context, () => branch('alice', 'b', 1));
    ledger.rememberWorkbench('bob', workbench);
    ledger.write(branch('bob', 'c', 2).context, () => branch('bob', 'c', 2));
    return { storage, ledger };
  }
  const locks = (ledger: TaskLedger, userId: string) => ledger.list(userId).map(entry => entry.locked);

  it('Auth 拒绝了本机会话（邮箱已改成未验证）：回到未登录，alice 的分支记录全部锁定、未推送的修改留着，「此设备上的数据」里那一行是已锁定；bob 的不动', async () => {
    const { storage, ledger } = await device();
    authClient('alice', false);
    const { session } = create();
    await session.initialize();
    expect(session.user).toBeNull();
    expect(locks(ledger, 'alice')).toEqual([true, true]);
    expect(workbenchCopy(storage, 'alice')).toMatchObject({ locked: true, unpushed: 1 });
    expect(locks(ledger, 'bob')).toEqual([false]);
  });
  it('本机会话缺失（没有可恢复的会话）、离线冷启动时本机身份已过期：同样锁定；记下的身份照旧在离线时保留，联网后可以重新确认', async () => {
    const { ledger } = await device();
    const { auth } = authClient('alice');
    auth.getSession.mockResolvedValueOnce({ data: { session: null as unknown as Session }, error: null });
    await create().session.initialize();
    expect(locks(ledger, 'alice')).toEqual([true, true]);

    const { ledger: offline } = await device();
    const grant = JSON.parse(localStorage.getItem(RECORD_KEY)!);
    localStorage.setItem(RECORD_KEY, JSON.stringify({ ...grant, expiresAt: 1 }));
    vi.stubGlobal('navigator', { onLine: false });
    const { session } = create();
    await session.initialize();
    expect(session.user).toBeNull();
    expect(locks(offline, 'alice')).toEqual([true, true]);
    expect(localStorage.getItem(RECORD_KEY)).not.toBeNull();
  });
  it('确认出的是本机记下的同一个账号（在线确认、离线沿用未过期的身份、连不上 Auth 按离线沿用）：不锁；从没登录过的设备什么都不动', async () => {
    const { ledger } = await device();
    authClient('alice');
    await create().session.initialize();
    vi.stubGlobal('navigator', { onLine: false });
    await create().session.initialize();
    vi.stubGlobal('navigator', { onLine: true });
    const { auth } = authClient('alice');
    auth.getUser.mockResolvedValue({
      data: { user: null },
      error: Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 })
    } as never);
    const { session } = create();
    await session.initialize();
    expect([session.user?.id, session.online]).toEqual(['alice', false]);
    expect(locks(ledger, 'alice')).toEqual([false, false]);

    // 本机没有记下的身份（从没登录过、或已经退出）：没有要锁的账号，别人的记录不动
    const fresh = new TaskLedger(memoryStorage());
    vi.stubGlobal('localStorage', fresh.storage);
    fresh.write(branch('bob', 'c', 2).context, () => branch('bob', 'c', 2));
    authClient('alice', false);
    await create().session.initialize();
    expect(locks(fresh, 'bob')).toEqual([false]);
  });
  it('确认出的是另一个账号（同一浏览器换了号）：锁定本机记下的那个账号，确认出的账号不锁', async () => {
    const { ledger } = await device();
    authClient('bob');
    const { session } = create();
    await session.initialize();
    expect(session.user?.id).toBe('bob');
    expect(locks(ledger, 'alice')).toEqual([true, true]);
    expect(locks(ledger, 'bob')).toEqual([false]);
  });
});

describe('缓存的公开配置', () => {
  const CONFIG_KEY = 'admin-collaboration-config:/test';
  it('缓存值损坏（不是 JSON）或形状不对时视为没有缓存：构造不抛错、清掉坏值，离线首开按「首次使用」拒绝', async () => {
    for (const broken of [
      '{"supabaseUrl": "http://auth',
      '"hello"',
      '{}',
      'null',
      '{"supabaseUrl":"http://auth.test","supabaseKey":1}'
    ]) {
      localStorage.setItem(CONFIG_KEY, broken);
      const { session } = create();
      expect(session.databaseIdentity(), broken).toBeNull();
      expect(localStorage.getItem(CONFIG_KEY), broken).toBeNull();
    }
    localStorage.setItem(CONFIG_KEY, '{oops');
    vi.stubGlobal('navigator', { onLine: false });
    await expect(create().session.initialize()).rejects.toMatchObject({ code: 'offline' });
    expect(localStorage.getItem(CONFIG_KEY)).toBeNull();
  });
  it('命令入口给出的公开配置形状不对时按「未配置」拒绝，不写进缓存', async () => {
    authClient();
    const config = vi.fn(async () => ({ supabaseUrl: 'http://auth.test' }) as never);
    await expect(create('/test', config).session.initialize()).rejects.toMatchObject({ code: 'configuration' });
    expect(createClient).not.toHaveBeenCalled();
    expect(localStorage.getItem(CONFIG_KEY)).toBeNull();
  });
  it('浏览器自认在线但命令入口连不上（假在线）：沿用缓存的公开配置，交给会话层按离线沿用未过期的本机身份', async () => {
    authClient('alice');
    await create().session.initialize();
    const { auth } = authClient('alice');
    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 })
    } as never);
    const unreachable = vi
      .fn()
      .mockRejectedValue(new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试'));
    const { session, events } = create('/test', unreachable);
    await session.initialize();
    expect(unreachable).toHaveBeenCalledTimes(1);
    expect([session.user?.id, session.online]).toEqual(['alice', false]);
    expect(events).toEqual(['alice']);
  });
  it('命令入口连不上且本机没有缓存配置时照常报错；服务明确答复的失败（未配置等）不改用缓存', async () => {
    const unreachable = vi
      .fn()
      .mockRejectedValue(new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试'));
    await expect(create('/test', unreachable).session.initialize()).rejects.toMatchObject({ code: 'unavailable' });
    authClient('alice');
    await create().session.initialize();
    const misconfigured = vi
      .fn()
      .mockRejectedValue(new CollaborationError('configuration', '协作服务尚未配置或响应格式不正确'));
    await expect(create('/test', misconfigured).session.initialize()).rejects.toMatchObject({ code: 'configuration' });
  });

  /** 用宿主自己的 `loadConfig` 冷启动一次；此设备已缓存过公开配置，alice 的本机身份没过期，Auth 也连不上。 */
  async function coldStart(loadConfig: () => Promise<never>) {
    authClient('alice');
    await create().session.initialize();
    const { auth } = authClient('alice');
    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 })
    } as never);
    const session = new AuthSession('/test', { loadConfig });
    sessions.push(session);
    return session;
  }
  // 各浏览器断网、超时与中止时 fetch 实际抛出的错误；Safari 对 AbortSignal.timeout() 也抛 AbortError
  it.each([
    ['Chromium 断网', new TypeError('Failed to fetch')],
    ['Firefox 断网', new TypeError('NetworkError when attempting to fetch resource.')],
    ['Safari 断网', new TypeError('Load failed')],
    ['AbortSignal.timeout() 到时', new DOMException('signal timed out', 'TimeoutError')],
    ['Safari 的超时与 AbortController 中止', new DOMException('Fetch is aborted', 'AbortError')]
  ])('宿主自己的 loadConfig 直接用 fetch，连不上时同样沿用缓存的公开配置：%s', async (_name, error) => {
    const session = await coldStart(() => Promise.reject(error));
    await session.initialize();
    expect([session.user?.id, session.online]).toEqual(['alice', false]);
  });
  it('宿主自己的 loadConfig 不是 async、同步抛出 unavailable 时也沿用缓存', async () => {
    const session = await coldStart(() => {
      throw new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试');
    });
    await session.initialize();
    expect([session.user?.id, session.online]).toEqual(['alice', false]);
  });
  it.each([
    ['宿主代码的错误', new TypeError("Cannot read properties of undefined (reading 'supabaseUrl')")],
    ['地址写错', new TypeError("Failed to execute 'fetch' on 'Window': Failed to parse URL from http://")],
    ['答复不是 JSON', new SyntaxError('Unexpected token \'<\', "<!doctype "... is not valid JSON')],
    ['带 HTTP 状态的答复', Object.assign(new Error('Forbidden'), { status: 403 })]
  ])('有缓存也不掩盖别的错误，原样抛出：%s', async (_name, error) => {
    const session = await coldStart(() => Promise.reject(error));
    await expect(session.initialize()).rejects.toBe(error);
  });
  // 配置接口答复 JSON `null`，或实现里漏了 return：连得上，不能当成连不上
  describe.each([
    ['null', null],
    ['undefined', undefined]
  ])('宿主自己的 loadConfig 交回 %s', (_name, value) => {
    const empty = async () => value as never;
    it('有缓存也按「未配置」拒绝，不改用缓存', async () => {
      const session = await coldStart(empty);
      await expect(session.initialize()).rejects.toMatchObject({ code: 'configuration' });
    });
    it('没有缓存时按「未配置」拒绝，不报「首次使用需要联网登录」', async () => {
      const session = new AuthSession('/test', { loadConfig: empty });
      sessions.push(session);
      await expect(session.initialize()).rejects.toMatchObject({ code: 'configuration' });
      expect(localStorage.getItem(CONFIG_KEY)).toBeNull();
    });
  });
  it('连不上而此设备没有缓存的公开配置：原样抛出 loadConfig 的错误', async () => {
    const error = new TypeError('Failed to fetch');
    await expect(create('/test', vi.fn().mockRejectedValue(error)).session.initialize()).rejects.toBe(error);
  });
});

describe('本机库的身份（ADMIN-US-222）', () => {
  it('确认身份之后：后端是 Supabase 项目 URL 的 origin，主体是账号 id；退出之后没有身份', async () => {
    authClient('bob');
    const { session } = create();
    await session.initialize();
    expect(session.databaseIdentity()).toEqual({ scope: 'http://auth.test', subject: 'bob' });
    session.signOut();
    expect(session.databaseIdentity()).toBeNull();
  });
  it('初始化之前取本机记下的最近一次确认的身份与公开配置：应用在首屏之前就能按身份建库，不访问网络', async () => {
    authClient('alice');
    await create().session.initialize();
    const fresh = create();
    expect(fresh.session.databaseIdentity()).toEqual({ scope: 'http://auth.test', subject: 'alice' });
    expect(fresh.config).not.toHaveBeenCalled();
  });
  it('从没登录过（本机没有记下的身份或配置）时没有身份', () => {
    expect(create().session.databaseIdentity()).toBeNull();
  });
  it('后端标识与 rx-adapter-supabase 的 callerIdentity() 同一口径：只取 URL 的 origin，路径与尾斜杠不算', async () => {
    authClient('alice');
    const config = vi.fn(async () => ({ supabaseUrl: 'https://project.supabase.co/rest/v1/', supabaseKey: 'public' }));
    const { session } = create('/test', config);
    await session.initialize();
    expect(session.databaseIdentity()?.scope).toBe('https://project.supabase.co');
  });
  it('初始化确认出另一个账号时，按确认出的账号给出', async () => {
    authClient('alice');
    await create().session.initialize();
    authClient('carol');
    const next = create();
    await next.session.initialize();
    expect(next.session.databaseIdentity()?.subject).toBe('carol');
  });
  it('按用户取库身份：会话就是这个用户时给出；会话换了人或已退出时按会话失效拒绝，不替别人打开库', async () => {
    authClient('bob');
    const { session } = create();
    await session.initialize();
    expect(session.databaseIdentityFor('bob')).toEqual({ scope: 'http://auth.test', subject: 'bob' });
    expect(() => session.databaseIdentityFor('alice')).toThrow(
      expect.objectContaining({ code: 'unauthenticated', message: '会话已失效，请重新登录' })
    );
    session.signOut();
    expect(() => session.databaseIdentityFor('bob')).toThrow(expect.objectContaining({ code: 'unauthenticated' }));
  });
});
