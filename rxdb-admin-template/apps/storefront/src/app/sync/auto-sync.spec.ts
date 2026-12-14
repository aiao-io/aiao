import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoSync, type AutoSyncEnvironment, type SyncTrigger } from './auto-sync';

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

describe('自动同步的编排（ADMIN-US-283、ADMIN-US-285）', () => {
  let rounds: SyncTrigger[];
  let round: (trigger: SyncTrigger) => Promise<void>;

  beforeEach(() => {
    vi.useFakeTimers();
    rounds = [];
    round = async trigger => {
      rounds.push(trigger);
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

  it('同一时刻只跑一轮：进行中的请求合成一轮补跑', async () => {
    const { env } = environment();
    const gates: (() => void)[] = [];
    let concurrent = 0;
    let peak = 0;
    const slow = async (trigger: SyncTrigger) => {
      concurrent++;
      peak = Math.max(peak, concurrent);
      rounds.push(trigger);
      await new Promise<void>(resolve => gates.push(resolve));
      concurrent--;
    };
    const sync = new AutoSync(slow, { intervalMs: minute, debounceMs: 800, environment: env });
    sync.start();
    await settle();
    expect(sync.status.running).toBe(true);
    const a = sync.request('realtime');
    const b = sync.request('online');
    const c = sync.request('action');
    expect(a).toBe(b);
    expect(b).toBe(c);
    gates.shift()?.();
    await settle();
    expect(rounds).toEqual(['open', 'realtime']);
    gates.shift()?.();
    await a;
    expect(peak).toBe(1);
    expect(sync.status.running).toBe(false);
    sync.stop();
  });

  it('失败时保留状态为暂时连不上、下一个周期自动重试，成功之后提示消失', async () => {
    const { env } = environment();
    let failing = true;
    const onError = vi.fn();
    const sync = new AutoSync(
      async trigger => {
        rounds.push(trigger);
        if (failing) throw new TypeError('Failed to fetch');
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
