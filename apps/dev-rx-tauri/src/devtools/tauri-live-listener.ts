import { emitTo, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';

/**
 * 窗口发给自己的回声。
 *
 * @remarks
 * 是合法 JSON，但不带 `source`：同一事件上的其他监听者（握手探针、wire 驱动）解析得了它，
 * 也都会当成「不是本协议的帧」跳过。
 *
 * 不带编号：哪一次登记发的回声都行，收得到就说明这条监听已经装进页面。
 */
const LISTENER_ECHO = JSON.stringify({ listenerEcho: true });

/**
 * 登记一条本窗口的定向监听，等它**真的收得到事件**才返回。
 *
 * @param event - 事件名。
 * @param handler - 收到事件时的回调；回声不会交给它。
 * @returns 退订函数。
 * @throws 登记失败，或回声发不出去（证实不了收得到）时，以原始原因 reject；后一种会先撤掉登记。
 *
 * @remarks
 * # 为什么 `listen()` resolve 还不够
 *
 * 它只说明 Rust 侧登记好了。真正接事件的脚本由工作线程排进事件循环队列，macOS 上要等主线程
 * 空闲才装进页面；`listen()` 的应答不经过这条队列，可以先到。而中继 `devtools_message` 是
 * 同步命令，在主线程上当场投递。主线程正忙时它会越过那条队列：对端的帧被投给一个还不存在的
 * 监听，不报错，也不重放。面板的 `PROTOCOL_HELLO` 若一条都没收到，两端就停在 v1，放着不管不会恢复：
 * 要等主窗口刷新或调试窗口重开，才会重新协商。
 *
 * # 为什么发一条回声就能证实
 *
 * 回声由同一类异步命令发出，与装监听的脚本排在同一条先进先出的队列里，且排在它后面。
 * 所以回声到手，就是「此后的帧都收得到」的直接证据。这里等的是状态，不是时长，也不用重发。
 */
export async function listenWhenLive(event: string, handler: (payload: string) => void): Promise<UnlistenFn> {
  let confirm: () => void = () => undefined;
  const live = new Promise<void>(resolve => {
    confirm = resolve;
  });

  // **必须**绑到本窗口，不能用全局 `listen`：后者登记的 target 是 `EventTarget::Any`，
  // Tauri 的投递过滤（`match_any_or_filter`）对它不生效，本窗口自己发出的帧也会收到。
  const current = getCurrentWebviewWindow();
  const unlisten = await current.listen<string>(event, ({ payload }) => {
    if (payload === LISTENER_ECHO) confirm();
    else handler(payload);
  });

  try {
    await emitTo(current.label, event, LISTENER_ECHO);
  } catch (error) {
    unlisten();
    throw error;
  }
  await live;
  return unlisten;
}
