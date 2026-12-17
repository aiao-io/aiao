import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoSync, type AutoSyncEnvironment, type SyncRound, type SyncScope } from './auto-sync';

/** 假的运行环境：可见性与在线状态由用例改，事件由用例派发。 */
function environment() {
  const document = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
  document.visibilityState = 'visible';
  const window = new EventTarget();
  const state = { online: true };
  const env: AutoSyncEnvironment = {
    document: document as unknown as AutoSyncEnvironment['document'],
    window: window as unknown as AutoSyncEnvironment['window'],
    online: () => state.online,
    now: () => Date.now()
  };
  return {
    env,
    hide() {
      document.visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    },
    show() {
      document.visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    },
    goOffline() {
      state.online = false;
      window.dispatchEvent(new Event('offline'));
    },
    goOnline() {
      state.online = true;
      window.dispatchEvent(new Event('online'));
    },
    state
  };
}

const minute = 60_000;

/** 一轮的时机：一个时机原样写，补跑合并的几个时机按到来的先后用 `+` 连起来。 */
const triggersOf = ({ triggers }: SyncRound): string => [...triggers].join('+');

describe('自动同步的编排（ADMIN-US-283、ADMIN-US-285）', () => {
  let rounds: string[];
  let scopes: SyncScope[];
  /** 一轮：记下时机与请求的范围，照请求的范围跑完。 */
  let round: (request: SyncRound) => Promise<SyncScope>;

  beforeEach(() => {
    vi.useFakeTimers();
    rounds = [];
    scopes = [];
    round = async request => {
      rounds.push(triggersOf(request));
      scopes.push(request.scope);
      return request.scope;
    };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 让排队的微任务与到点的定时器都跑完。 */
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it('打开页面就同步一轮，之后页面可见时每个周期一轮', async () => {
    const { env } = environment();
    const sync = new AutoSync(t => round(t), { intervalMs: minute, debounceMs: 800, environment: env });
    sync.start();
    await settle();
    expect(rounds).toEqual(['open']);
    await vi.advanceTimersByTimeAsync(minute);
    expect(rounds).toEqual(['open', 'interval']);
    await vi.advanceTimersByTimeAsync(minute * 2);
    expect(rounds).toEqual(['open', 'interval', 'interval', 'interval']);
    sync.stop();
  });

  it('页面不可见时不定时；回到前台先补一轮，再重新计时', async () => {
    const page = environment();
    const sync = new AutoSync(t => round(t), { intervalMs: minute, debounceMs: 800, environment: page.env });
    sync.start();
    await settle();
    page.hide();
    await vi.advanceTimersByTimeAsync(minute * 3);
    expect(rounds).toEqual(['open']);
    await vi.advanceTimersByTimeAsync(minute / 2);
    page.show();
    await settle();
    expect(rounds).toEqual(['open', 'visible']);
    // 重新计时：回到前台之后满一个周期才是下一轮
    await vi.advanceTimersByTimeAsync(minute - 1);
    expect(rounds).toEqual(['open', 'visible']);
    await vi.advanceTimersByTimeAsync(1);
    expect(rounds).toEqual(['open', 'visible', 'interval']);
    sync.stop();
  });

  it('离线时不发起同步、记下离线；联网恢复立即补一轮', async () => {
    const page = environment();
    const sync = new AutoSync(t => round(t), { intervalMs: minute, debounceMs: 800, environment: page.env });
    sync.start();
    await settle();
    page.goOffline();
    expect(sync.status.offline).toBe(true);
    await vi.advanceTimersByTimeAsync(minute * 2);
    expect(rounds).toEqual(['open']);
    page.goOnline();
    await settle();
    expect(rounds).toEqual(['open', 'online']);
    expect(sync.status.offline).toBe(false);
    sync.stop();
  });

  it('离线打开页面：不同步，状态是离线', async () => {
    const page = environment();
    page.state.online = false;
    const sync = new AutoSync(t => round(t), { intervalMs: minute, debounceMs: 800, environment: page.env });
    sync.start();
    await settle();
    expect(rounds).toEqual([]);
    expect(sync.status).toMatchObject({ offline: true, unreachable: false, lastSuccessAt: null });
    sync.stop();
  });

  it('本机改动去抖：连续的改动合成一轮', async () => {
    const { env } = environment();
    const sync = new AutoSync(t => round(t), { intervalMs: minute, debounceMs: 800, environment: env });
    sync.start();
    await settle();
    sync.localChanged();
    await vi.advanceTimersByTimeAsync(500);
    sync.localChanged();
    await vi.advanceTimersByTimeAsync(500);
    sync.localChanged();
    await vi.advanceTimersByTimeAsync(799);
    expect(rounds).toEqual(['open']);
    await vi.advanceTimersByTimeAsync(1);
    expect(rounds).toEqual(['open', 'local']);
    sync.stop();
  });

  it('实时通知立即同步一轮', async () => {
    const { env } = environment();
    const sync = new AutoSync(t => round(t), { intervalMs: minute, debounceMs: 800, environment: env });
    sync.start();
    await settle();
    sync.notify();
    await settle();
    expect(rounds).toEqual(['open', 'realtime']);
    sync.stop();
  });

  it('同一时刻只跑一轮：进行中的请求合成一轮补跑，补跑带上期间的全部时机（ADMIN-US-288 AC#5）', async () => {
    const { env } = environment();
    const gates: (() => void)[] = [];
    let concurrent = 0;
    let peak = 0;
    const slow = async (request: SyncRound): Promise<SyncScope> => {
      concurrent++;
      peak = Math.max(peak, concurrent);
      rounds.push(triggersOf(request));
      scopes.push(request.scope);
      await new Promise<void>(resolve => gates.push(resolve));
      concurrent--;
      return request.scope;
    };
    const sync = new AutoSync(slow, { intervalMs: minute, debounceMs: 800, environment: env });
    sync.start();
    await settle();
    expect(sync.status.running).toBe(true);
    const a = sync.request('realtime');
    const b = sync.request('online');
    const c = sync.request('action');
    const d = sync.request('online');
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(c).toBe(d);
    gates.shift()?.();
    await settle();
    expect(rounds).toEqual(['open', 'realtime+online+action']);
    expect(scopes).toEqual(['full', 'full']);
    gates.shift()?.();
    await a;
    expect(peak).toBe(1);
    expect(sync.status.running).toBe(false);
    sync.stop();
  });

  it.each([
    ['已覆盖', 'open'],
    ['期间又到达', 'open,realtime'],
    ['还有其他时机', 'open,online+action'],
    ['失败', 'open,realtime'],
    ['仅拉购物车', 'open,realtime']
  ])('完整拉取的通知边界：%s，等待补跑的调用照常结束', async (scenario, expected) => {
    const gate = Promise.withResolvers<void>();
    const sync = new AutoSync(
      async request => {
        rounds.push(triggersOf(request));
        if (rounds.length > 1) return 'full';
        await gate.promise;
        const confirm = request.beginUserPull();
        if (scenario === '期间又到达') sync.notify();
        confirm();
        if (scenario === '失败') throw new Error('failed');
        return scenario === '仅拉购物车' ? 'cart' : 'full';
      },
      { intervalMs: minute, debounceMs: 800, environment: environment().env }
    );
    sync.start();
    const pending = sync.request('realtime');
    if (scenario === '还有其他时机') {
      void sync.request('online');
      void sync.request('action');
    }
    gate.resolve();
    await pending;
    expect(rounds.join(',')).toBe(expected);
    sync.stop();
  });

  it('补跑之前浏览器离线了：不跑这一轮，记下离线；联网恢复另起一轮', async () => {
    const page = environment();
    let release = () => undefined as void;
    const sync = new AutoSync(
      async request => {
        rounds.push(triggersOf(request));
        if (rounds.length === 1) await new Promise<void>(resolve => (release = resolve));
        return request.scope;
      },
      { intervalMs: minute, debounceMs: 800, environment: page.env }
    );
    sync.start();
    await settle();
    const followUp = sync.request('realtime');
    page.state.online = false;
    release();
    await followUp;
    expect(rounds).toEqual(['open']);
    expect(sync.status.offline).toBe(true);
    page.goOnline();
    await settle();
    expect(rounds).toEqual(['open', 'online']);
    sync.stop();
  });

  it('失败时保留状态为暂时连不上、下一个周期自动重试，成功之后提示消失', async () => {
    const { env } = environment();
    let failing = true;
    const onError = vi.fn();
    const sync = new AutoSync(
      async request => {
        rounds.push(triggersOf(request));
        if (failing) throw new TypeError('Failed to fetch');
        return request.scope;
      },
      { intervalMs: minute, debounceMs: 800, environment: env, onError }
    );
    sync.start();
    await settle();
    expect(sync.status).toMatchObject({ unreachable: true, offline: false, lastSuccessAt: null, running: false });
    expect(onError).toHaveBeenCalledWith(expect.any(TypeError));
    await vi.advanceTimersByTimeAsync(minute);
    expect(rounds).toEqual(['open', 'interval']);
    expect(sync.status.unreachable).toBe(true);
    failing = false;
    await vi.advanceTimersByTimeAsync(minute);
    expect(sync.status.unreachable).toBe(false);
    expect(sync.status.lastSuccessAt).toBe(Date.now());
    sync.stop();
  });

  it('一轮失败时浏览器已经离线：标为离线，不是暂时连不上', async () => {
    const page = environment();
    const sync = new AutoSync(
      async () => {
        page.state.online = false;
        throw new TypeError('Failed to fetch');
      },
      { intervalMs: minute, debounceMs: 800, environment: page.env }
    );
    sync.start();
    await settle();
    expect(sync.status).toMatchObject({ offline: true, unreachable: false });
    sync.stop();
  });

  it('上次的内容时间沿用本机记下的；订阅者收到每一次状态变化', async () => {
    const { env } = environment();
    const seen: boolean[] = [];
    const sync = new AutoSync(t => round(t), {
      intervalMs: minute,
      debounceMs: 800,
      environment: env,
      lastSuccessAt: 1234
    });
    expect(sync.status.lastSuccessAt).toBe(1234);
    const stop = sync.subscribe(status => seen.push(status.running));
    sync.start();
    await settle();
    expect(seen).toEqual([true, false]);
    stop();
    sync.stop();
  });

  it('停止之后不再定时、不再响应事件', async () => {
    const page = environment();
    const sync = new AutoSync(t => round(t), { intervalMs: minute, debounceMs: 800, environment: page.env });
    sync.start();
    await settle();
    sync.localChanged();
    sync.stop();
    page.goOffline();
    page.goOnline();
    page.show();
    await vi.advanceTimersByTimeAsync(minute * 3);
    expect(rounds).toEqual(['open']);
  });
});

describe('按时机选一轮的范围（ADMIN-US-288）', () => {
  let rounds: string[];
  let scopes: SyncScope[];
  /** 下一轮失败（抛错）。 */
  let failNext: boolean;
  /** 调用方把这一轮升级成完整同步。 */
  let upgrade: boolean;
  let round: (request: SyncRound) => Promise<SyncScope>;

  beforeEach(() => {
    vi.useFakeTimers();
    rounds = [];
    scopes = [];
    failNext = false;
    upgrade = false;
    round = async request => {
      rounds.push(triggersOf(request));
      scopes.push(request.scope);
      if (failNext) {
        failNext = false;
        throw new TypeError('Failed to fetch');
      }
      return upgrade ? 'full' : request.scope;
    };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const settle = () => vi.advanceTimersByTimeAsync(0);
  /** 打开页面、第一轮（完整）成功之后的自动同步。 */
  async function opened(): Promise<AutoSync> {
    const { env } = environment();
    const sync = new AutoSync(request => round(request), { intervalMs: minute, debounceMs: 800, environment: env });
    sync.start();
    await settle();
    return sync;
  }
  /** 本机改动、去抖到点、这一轮跑完。 */
  async function localChange(sync: AutoSync): Promise<void> {
    sync.localChanged();
    await vi.advanceTimersByTimeAsync(800);
  }

  it('单独的用户库通知不推进整页时间，失败后恢复完整同步', async () => {
    const sync = await opened();
    const lastSuccessAt = sync.status.lastSuccessAt;
    await vi.advanceTimersByTimeAsync(300);
    await sync.request('realtime');
    expect(sync.status).toMatchObject({ running: false, lastSuccessAt });
    failNext = true;
    await sync.request('realtime');
    expect(sync.status.unreachable).toBe(true);
    await sync.request('realtime');
    expect(scopes).toEqual(['full', 'user', 'user', 'full']);
    expect(sync.status.lastSuccessAt).toBe(Date.now());
    sync.stop();
  });

  it('本页完整同步成功过、状态正常：只有本机改动的一轮请求购物车范围，它成功之后内容时间与状态都不变（AC#1）', async () => {
    const sync = await opened();
    const fullAt = sync.status.lastSuccessAt;
    expect(fullAt).toBe(Date.now());
    await vi.advanceTimersByTimeAsync(5_000);
    await localChange(sync);
    expect(rounds).toEqual(['open', 'local']);
    expect(scopes).toEqual(['full', 'cart']);
    expect(sync.status).toMatchObject({ running: false, unreachable: false, lastSuccessAt: fullAt });
    // 别的时机照旧是完整一轮，成功之后更新内容时间
    await vi.advanceTimersByTimeAsync(minute - 5_800);
    expect(rounds).toEqual(['open', 'local', 'interval']);
    expect(scopes).toEqual(['full', 'cart', 'full']);
    expect(sync.status.lastSuccessAt).toBe(Date.now());
    sync.stop();
  });

  it('本页还没有完整同步成功过（本机记着上次的内容时间也一样）：本机改动请求完整范围（AC#3）', async () => {
    const { env } = environment();
    const sync = new AutoSync(request => round(request), {
      intervalMs: minute,
      debounceMs: 800,
      environment: env,
      lastSuccessAt: 1234
    });
    await sync.request('local');
    expect(scopes).toEqual(['full']);
    expect(sync.status.lastSuccessAt).toBe(Date.now());
    await sync.request('local');
    expect(scopes).toEqual(['full', 'cart']);
  });

  it('上一轮失败（暂时连不上）：本机改动请求完整范围，成功之后提示消失、内容时间更新（AC#3）', async () => {
    const sync = await opened();
    failNext = true;
    await vi.advanceTimersByTimeAsync(minute);
    expect(sync.status.unreachable).toBe(true);
    const failedAt = sync.status.lastSuccessAt;
    await localChange(sync);
    expect(rounds).toEqual(['open', 'interval', 'local']);
    expect(scopes).toEqual(['full', 'full', 'full']);
    expect(sync.status.unreachable).toBe(false);
    expect(sync.status.lastSuccessAt).toBeGreaterThan(failedAt ?? 0);
    sync.stop();
  });

  it('购物车这一轮失败：状态为暂时连不上、内容时间不变；下一次本机改动请求完整范围（AC#4）', async () => {
    const sync = await opened();
    const fullAt = sync.status.lastSuccessAt;
    failNext = true;
    await localChange(sync);
    expect(scopes).toEqual(['full', 'cart']);
    expect(sync.status).toMatchObject({ unreachable: true, offline: false, lastSuccessAt: fullAt });
    await localChange(sync);
    expect(scopes).toEqual(['full', 'cart', 'full']);
    expect(sync.status.unreachable).toBe(false);
    sync.stop();
  });

  it('补跑只合并了本机改动：请求购物车范围；还合并了别的时机：请求完整范围（AC#5）', async () => {
    const gates: (() => void)[] = [];
    round = async request => {
      rounds.push(triggersOf(request));
      scopes.push(request.scope);
      await new Promise<void>(resolve => gates.push(resolve));
      return request.scope;
    };
    const sync = await opened();
    gates.shift()?.();
    await settle();
    void sync.request('realtime');
    const onlyLocal = sync.request('local');
    void sync.request('local');
    gates.shift()?.();
    await settle();
    gates.shift()?.();
    await onlyLocal;
    expect(rounds).toEqual(['open', 'realtime', 'local']);
    expect(scopes).toEqual(['full', 'user', 'cart']);
    const mixed = sync.request('realtime');
    void sync.request('local');
    void sync.request('interval');
    gates.shift()?.();
    await settle();
    gates.shift()?.();
    await mixed;
    expect(rounds).toEqual(['open', 'realtime', 'local', 'realtime', 'local+interval']);
    expect(scopes).toEqual(['full', 'user', 'cart', 'user', 'full']);
    sync.stop();
  });

  it('调用方把购物车范围升级成完整一轮：按完整一轮更新内容时间与状态（AC#2）', async () => {
    const sync = await opened();
    await vi.advanceTimersByTimeAsync(5_000);
    upgrade = true;
    await localChange(sync);
    expect(scopes).toEqual(['full', 'cart']);
    expect(sync.status.lastSuccessAt).toBe(Date.now());
    sync.stop();
  });
});
