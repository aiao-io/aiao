import {
  DEVTOOLS_PROTOCOL_VERSION_V2,
  isDevToolsMessage,
  RX_DEVTOOLS_MESSAGE,
  type DevToolsConnectorTransport
} from '@aiao/rx-devtools';
import { invoke } from '@tauri-apps/api/core';
import type { UnlistenFn } from '@tauri-apps/api/event';
import { listenWhenLive } from './tauri-live-listener';

/**
 * {@link DevToolsConnectorTransport} 的 Tauri 实现：主 WebView connector 侧。
 *
 * @remarks
 * 与面板侧的 `TauriTransportService` 走同一条 Rust 中继（`devtools_message` 命令 +
 * `devtools:message` 事件），只是这里在**被检查页**（`main` 窗口）这一端：connector 发帧 →
 * Rust 按窗口 label 转发给 `rx-devtools` 窗口；面板发帧 → Rust 转发回这里。
 *
 * 无私有端口：Tauri 没有 `MessageChannel`，握手不随附端口（`createSessionPort` 恒返
 * `undefined`）。隔离由 Rust 中继按窗口 label 路由提供——只有白名单里的调试窗口发得进来，
 * 入站信道本身就是点对点的，等价于浏览器的 MessageChannel。
 *
 * 所以「私有端口」在这里落成一次**入站分流**：`createSessionPort` 交来的回调登记为本次会话的
 * v1 命令面，端口开着时入站的 v1 帧（`isDevToolsMessage` 判真）交给它，v2 帧照旧走
 * `subscribe` 的回调；`closeSessionPort` 摘掉回调，v1 帧回到总线、由 connector 的白名单裁决。
 * 不做这次分流的话，面板握手后发的 `GET_BRANCHES` / `QUERY_ENTITY` 等全部落在总线上，
 * 被 connector 当成旧扩展的命令丢弃并告警。
 */
export function createTauriConnectorTransport(): DevToolsConnectorTransport {
  let unlisten: UnlistenFn | null = null;
  let unlistenPeerGone: UnlistenFn | null = null;
  let disposed = false;
  // 本次会话的身份，从**自己发出去的** v2 HANDSHAKE 上记下来。
  // 调试窗口没了的时候要用它造一条 DISCONNECT，见下面 `devtools:peer-gone` 的订阅。
  let sessionId: string | null = null;
  // 出站闸门：入站监听证实收得到之前，一帧都不出门。未 `subscribe` 时是一个已 settle 的
  // promise，行为与直接发出去只差一个微任务。理由见 `send`。
  let inboundReady: Promise<unknown> = Promise.resolve();
  // 本次会话的 v1 命令面；`null` 即「端口没开」。分流理由见文件头注。
  let sessionPort: ((message: unknown) => void) | null = null;

  return {
    /**
     * @remarks
     * # 为什么要等入站监听收得到才发
     *
     * 入站监听装进页面**之前**，Rust 侧 `emit_to("main", …)` 投来的帧就地丢掉——Tauri 的
     * 事件不重放。`listen()` resolve 还不算装好，见 {@link listenWhenLive}：闸门只等到那一步时，
     * 主线程正忙仍会丢掉面板补发的那条 HELLO，次序见 `tauri-handshake-replay.spec.ts`。
     * 面板刚就绪时发的第一条 HELLO 不归闸门管：它可能比本端订阅还早，补发就是为它准备的。
     *
     * connector 的第一条出站帧是 eager legacy `HANDSHAKE`，而它触发的正是对端的应答：
     * 面板收到握手就补发 `PROTOCOL_HELLO` 并开启 1,000 ms 决策窗口。所以不设闸门时，
     * 「握手已出门、监听还没装好」这段空窗里到达的那条 HELLO 会被丢掉，connector 于是
     * 不会发 v2 要约，面板窗口到期落进**终态** `v1-facade`——两端就此各说各话：
     * connector 停在 `announced` 等一条不会再来的 HELLO，面板走 v1 车道，v2 数据面（`files` /
     * `database` / 传输）全线不可用，要等主窗口刷新或调试窗口重开才重新协商。
     *
     * 空窗有多宽由**对端**的往返决定，不由本端：面板那条应答走的是「Rust → 面板窗口 →
     * 面板 JS → Rust → 本窗口」，与本端装监听是两条互不相干的赛道。开发机上
     * 本端总是先到，CI 机器一忙就未必——2026-09-09 `devtools-smoke` 的那条红即是（表征是
     * `sessionIds: []` + `panelFrameTypes` 里那条**不带 session** 的 legacy `HANDSHAKE_ACK`）。
     * 把 `listen()` 的登记人为推后 1,500 ms 可以稳定复现同一份报告。
     *
     * 闸门只推迟出站，不改变顺序：所有 `send` 挂在**同一个** promise 上，`.then` 回调按注册
     * 先后执行，因此 eager legacy 握手仍是第一条出门的帧（negotiation-connector 的前提）。
     *
     * 登记失败时闸门照样放行（`subscribe` 里那个 `catch`）：发不出去只会把「监听挂了」
     * 变成第二种沉默，而那条错误已经单独打过日志了。
     */
    send(message) {
      const frame = message as { type?: unknown; payload?: { sessionId?: unknown } | null };
      if (frame.type === 'HANDSHAKE' && typeof frame.payload?.sessionId === 'string') {
        sessionId = frame.payload.sessionId;
      }
      // 序列化在闸门**之前**：闸门后才 stringify 的话，送出去的是调用方在这段等待里
      // 可能已经改过的那个对象，而不是 `send` 那一刻的那一帧。
      const payload = JSON.stringify(message);
      void inboundReady
        .then(() => invoke('devtools_message', { payload }))
        .catch(error => console.error('[AiaoRX DevTools] Failed to relay message', error));
    },

    subscribe(callback) {
      disposed = false;
      // listen 是异步注册：退订可能在注册完成前就来了（init 后立刻 disconnect），
      // 用一个 flag 兜住「注册落定后发现已退订」的竞态。
      const frames = listenWhenLive('devtools:message', payload => {
        const message: unknown = JSON.parse(payload);
        if (sessionPort !== null && isDevToolsMessage(message)) sessionPort(message);
        else callback(message);
      }).then(fn => {
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
      });
      // US-905 AC#4/#5：调试窗口销毁时 Rust 发一条**不带 payload** 的讣告，这里把它翻译成
      // 一帧 v2 `DISCONNECT` 交给 connector——只有这样它才会关掉当前 session 并换一个新端点，
      // 下一个（同 label 重开的）面板才协商得上。
      //
      // 为什么由**这一侧**造这帧：中继按设计不解释 payload，Rust 手上没有 session 身份；
      // 而调试窗口此刻已经不存在、不可能自己发讣告。页内 transport 是唯一同时知道
      // 「对端没了」与「这次 session 是谁」的地方。它与「`HANDSHAKE_ACK` 归面板独有」
      // 那条禁令不冲突：ACK 是协议决定，`DISCONNECT` 是传输事实，且方向本就是 `both`。
      const peerGone = listenWhenLive('devtools:peer-gone', () => {
        if (sessionId === null) return;
        callback({
          source: RX_DEVTOOLS_MESSAGE,
          protocol: DEVTOOLS_PROTOCOL_VERSION_V2,
          direction: 'panel-to-connector',
          type: 'DISCONNECT',
          sessionId,
          payload: null,
          timestamp: Date.now(),
          sequence: 0
        });
        sessionId = null;
      }).then(fn => {
        if (disposed) {
          fn();
          return;
        }
        unlistenPeerGone = fn;
      });

      // 闸门：两条监听都收得到才放出站帧。讣告那条一起等，是因为它与帧信道同属
      // 「这个 transport 的入站面」——分开放行只会多出一个「哪一条已经就绪」的状态。
      inboundReady = Promise.all([frames, peerGone]).catch(error => {
        console.error('[AiaoRX DevTools] Failed to register inbound listeners', error);
      });

      return () => {
        disposed = true;
        unlisten?.();
        unlisten = null;
        unlistenPeerGone?.();
        unlistenPeerGone = null;
      };
    },

    createSessionPort(onMessage) {
      sessionPort = onMessage;
      return undefined;
    },

    closeSessionPort() {
      sessionPort = null;
    }
  };
}
