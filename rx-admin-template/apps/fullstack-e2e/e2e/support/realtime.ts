import type { Page } from '@playwright/test';

/** 实时通道里改变空间状态的事件：静音期间不转给页面（心跳与回执照转，连接不断、不触发重连后的重算）。 */
const signalEvents = new Set(['broadcast', 'postgres_changes']);

/** 一帧实时消息的事件名：协议 2.0 是 `[join_ref, ref, topic, event, payload]`，1.0 是带 `event` 的对象；二进制帧读不出。 */
function eventOf(message: string | Buffer): string | null {
  if (typeof message !== 'string') return null;
  const frame = JSON.parse(message) as unknown;
  if (Array.isArray(frame)) return typeof frame[3] === 'string' ? frame[3] : null;
  const event = (frame as { event?: unknown } | null)?.event;
  return typeof event === 'string' ? event : null;
}

/** 工作区行的读取（`admin_workspaces` 的 GET）：控制器每 10 秒按修订号核对一次、回到前台也核对（ADMIN-US-263 AC#4），读的就是这一行。 */
const workspaceRowRequest = /\/rest\/v1\/admin_workspaces\?/;

/** 钉住期间回放的一次工作区行响应。 */
type RecordedRow = { readonly status: number; readonly headers: Record<string, string>; readonly body: Buffer };

/** `mute` 的选项。 */
export interface MuteOptions {
  /**
   * 同时把页面对工作区行的读取钉在静音之前最后一次读到的响应上。页面每 10 秒按修订号核对一次、回到前台也核对（ADMIN-US-263
   * AC#4），整轮负载下另一台设备的推送耗时超过这个周期时，本机会在静音期间自己查到云端的新版本，同步按钮先成了「拉取」，推送发不出去。
   * 钉住之后本机只在 `unmute` 之后才能读到新的修订号；命令之后的重读也读到旧行，所以只用在随后的推送就是要被服务端拒绝的现场。
   */
  readonly pinWorkspaceRow?: boolean;
}

/**
 * 让页面「还没检查到」云端的变化（ADMIN-US-232 AC#1 的现场）：在页面连上 Supabase Realtime 之前接管它的 WebSocket，照常转发，
 * `mute()` 之后丢掉服务端发来的状态事件（广播与表变更）与读不出事件名的二进制帧，心跳与回执照转，连接不断。页面自己发起的读取
 * （命令之后的重读、检查更新）默认不受影响；周期核对要一并挡住时给 `mute` 传 `pinWorkspaceRow`。要在登录之前调用。
 * @returns `mute` 开始丢、`unmute` 恢复转发
 */
export async function holdRealtime(page: Page) {
  let muted = false;
  let pinned = false;
  const rows = new Map<string, RecordedRow>();
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, socket => {
    const server = socket.connectToServer();
    server.onMessage(message => {
      const event = eventOf(message);
      if (muted && (event === null || signalEvents.has(event))) return;
      socket.send(message);
    });
  });
  await page.route(workspaceRowRequest, async route => {
    const url = route.request().url();
    const recorded = rows.get(url);
    if (route.request().method() !== 'GET') return route.fallback();
    if (pinned && recorded) return route.fulfill(recorded);
    const response = await route.fetch();
    const body = await response.body().catch((error: unknown) => {
      // 页面在取回之后、读响应体之前丢下了这次读取（重新载入、或核对被下一次核对取代）：取回的响应随之释放，没有请求可回。
      // 只认这一种，照 Playwright 处理未完成路由的做法中止它；其他错误照常抛出
      if (error instanceof Error && error.message.includes('Response has been disposed')) return null;
      throw error;
    });
    // 请求已经不在：中止可能同样落空，Playwright 自己收尾未完成的路由时也是这样不理会这次中止的结果
    if (body === null) return route.abort().catch(() => undefined);
    rows.set(url, { status: response.status(), headers: response.headers(), body });
    return route.fulfill({ response, body });
  });
  return {
    mute: (options: MuteOptions = {}) => {
      muted = true;
      pinned = options.pinWorkspaceRow === true;
    },
    unmute: () => {
      muted = false;
      pinned = false;
    }
  };
}
