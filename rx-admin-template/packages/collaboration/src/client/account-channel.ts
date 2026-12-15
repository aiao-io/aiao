/**
 * 账号级的标签页询问（ADMIN-US-234 AC#2、AC#6）：退出账号与移除工作台副本都是账号级的动作，ADMIN-US-250 的通道按工作台库派生，
 * 本机数据页不在其上，所以另按账号派生一个 BroadcastChannel。发起方询问各标签页有没有开着工作台、有没有未保存的输入与页面地址，
 * 回执不带内容；移除副本之前让开着工作台的标签页关库、离开工作台的页面，停在说明页之后回执。
 *
 * @remarks
 * 应答方是同步工作台内核（每个加载了内核的标签页一个）；没有加载内核的标签页（本机数据页）不应答。等待上限沿用 ADMIN-US-250 的
 * 回执等待：浏览器会冻结或丢弃后台标签页，它们收不到也回不了，超时不当作「没有未保存输入」，界面如实写明可能还有标签页没有应答。
 * 本页的内核与发起方各开一个同名通道实例，同一页里的询问同样送达本页的内核；回执带页面标识，发起方据此区分本页与其他标签页。
 */
import { ackTimeoutMs } from './space-lock.js';

/** 本页的标识（模块在一页里只有一份）：发起方据此区分回执来自本页还是其他标签页。 */
export const pageId: string = globalThis.crypto.randomUUID();

/** 一个标签页此刻的状态（回执内容）。 */
export interface TabState {
  /** 开着工作台（团队库已打开） */
  readonly workbench: boolean;
  /** 编辑界面里有未保存的输入 */
  readonly unsaved: boolean;
  /** 页面地址（路径），用于指出是哪个页面 */
  readonly path: string;
}

/** 一个标签页的回执。 */
export interface TabAnswer extends TabState {
  /** 应答方的页面标识 */
  readonly from: string;
}

/** 通道消息：只传状态与信号，不传业务内容。 */
export type AccountMessage =
  | { readonly type: 'ask'; readonly id: string }
  | ({ readonly type: 'answer'; readonly id: string } & TabAnswer)
  /** 关库：`hold` 为 true 时不离开工作台、遮住并等修复完成（ADMIN-US-236 重新载入本机副本），否则离开到说明页（ADMIN-US-234 移除） */
  | { readonly type: 'leave'; readonly id: string; readonly to: readonly string[]; readonly hold?: boolean }
  | { readonly type: 'left'; readonly id: string; readonly from: string }
  | { readonly type: 'kept' };

/** BroadcastChannel 里用到的部分。 */
export interface AccountChannel {
  postMessage(message: AccountMessage): void;
  addEventListener(type: 'message', listener: (event: { data: AccountMessage }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: AccountMessage }) => void): void;
  close(): void;
}

/** 按账号派生的通道名。 */
export const accountChannelName = (userId: string) => `admin-collaboration-account:${userId}`;

/**
 * 浏览器里的账号通道；运行时没有 BroadcastChannel 时为 undefined（询问得不到回执，界面写明可能还有标签页没有应答）。
 *
 * @param userId - 当前账号
 * @returns 通道
 */
export function browserAccountChannel(userId: string): AccountChannel | undefined {
  if (typeof BroadcastChannel === 'undefined') return undefined;
  return new BroadcastChannel(accountChannelName(userId)) as unknown as AccountChannel;
}

/**
 * 询问各标签页（含本页的内核）：在等待上限内收集回执。
 *
 * @param channel - 发起方的通道实例（用完由调用方关）
 * @param wait - 等待上限（毫秒）
 * @returns 收到的回执
 */
export function askTabs(channel: AccountChannel, wait = ackTimeoutMs): Promise<TabAnswer[]> {
  const id = globalThis.crypto.randomUUID();
  const answers = new Map<string, TabAnswer>();
  return new Promise(resolve => {
    const listen = (event: { data: AccountMessage }) => {
      const message = event.data;
      if (message.type !== 'answer' || message.id !== id) return;
      const { from, workbench, unsaved, path } = message;
      answers.set(from, { from, workbench, unsaved, path });
    };
    channel.addEventListener('message', listen);
    channel.postMessage({ type: 'ask', id });
    setTimeout(() => {
      channel.removeEventListener('message', listen);
      resolve([...answers.values()]);
    }, wait);
  });
}

/**
 * 让给定的标签页离开工作台：各自关库、停在说明页之后回执。
 *
 * @param channel - 发起方的通道实例
 * @param tabs - 要离开的标签页标识（询问时开着工作台的那些）
 * @param wait - 等待上限（毫秒）
 * @returns 在等待上限内没有确认离开的标签页
 */
export function leaveTabs(channel: AccountChannel, tabs: readonly string[], wait: number): Promise<string[]> {
  return closeTabs(channel, tabs, wait, false);
}

/**
 * 让给定的标签页关库但不离开工作台（ADMIN-US-236 重新载入本机副本）：各自关库、显示修复中的遮罩之后回执；修复完成后经 {@link keepTabs}
 * 不刷新即恢复。只会离开的标签页（没有 `hold` 回调）不回执，算作没有确认。
 *
 * @param channel - 发起方的通道实例
 * @param tabs - 要关库的标签页标识（询问时开着工作台的那些）
 * @param wait - 等待上限（毫秒）
 * @returns 在等待上限内没有确认关库的标签页
 */
export function holdTabs(channel: AccountChannel, tabs: readonly string[], wait: number): Promise<string[]> {
  return closeTabs(channel, tabs, wait, true);
}

/** 发出关库请求并等回执（{@link leaveTabs} 与 {@link holdTabs} 共用）。 */
function closeTabs(channel: AccountChannel, tabs: readonly string[], wait: number, hold: boolean): Promise<string[]> {
  const id = globalThis.crypto.randomUUID();
  const pending = new Set(tabs);
  if (!pending.size) return Promise.resolve([]);
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      channel.removeEventListener('message', listen);
      resolve([...pending]);
    };
    const listen = (event: { data: AccountMessage }) => {
      const message = event.data;
      if (message.type !== 'left' || message.id !== id) return;
      pending.delete(message.from);
      if (!pending.size) finish();
    };
    const timer = setTimeout(finish, wait);
    channel.addEventListener('message', listen);
    channel.postMessage({ type: 'leave', id, to: tabs, ...(hold && { hold }) });
  });
}

/**
 * 告诉各标签页移除没有完成、副本原样保留（ADMIN-US-234 AC#6）：离开过的标签页回到工作台，不出现「记录已清而数据还在」的状态。
 *
 * @param channel - 发起方的通道实例
 */
export function keepTabs(channel: AccountChannel): void {
  channel.postMessage({ type: 'kept' });
}

/** 应答方的回调。 */
export interface TabResponder {
  /** 此刻的状态 */
  state(): TabState;
  /** 离开工作台：关库、停在说明页；完成后才回执。不给时收到也不回执 */
  leave?(): Promise<void>;
  /** 关库但不离开工作台、遮住等修复完成（ADMIN-US-236）；完成后才回执。不给时收到也不回执 */
  hold?(): Promise<void>;
  /** 移除没有完成、副本原样保留：离开过的标签页回到工作台；重新载入完成时同样据它不刷新即恢复 */
  kept?(): void;
}

/**
 * 登记应答方（同步工作台内核）。
 *
 * @param channel - 应答方自己的通道实例（停止应答时关掉）
 * @param from - 应答方的页面标识
 * @param responder - 状态与离开
 * @returns 停止应答并关掉通道
 */
export function answerTabs(channel: AccountChannel, from: string, responder: TabResponder): () => void {
  const listen = (event: { data: AccountMessage }) => {
    const message = event.data;
    if (message.type === 'ask') channel.postMessage({ type: 'answer', id: message.id, from, ...responder.state() });
    if (message.type === 'kept') responder.kept?.();
    if (message.type !== 'leave' || !message.to.includes(from)) return;
    const close = message.hold ? responder.hold : responder.leave;
    if (close) void close().then(() => channel.postMessage({ type: 'left', id: message.id, from }));
  };
  channel.addEventListener('message', listen);
  return () => {
    channel.removeEventListener('message', listen);
    channel.close();
  };
}
