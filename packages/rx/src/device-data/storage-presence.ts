/**
 * @fileoverview 本机库的「开着」登记与释放请求（US-042）：移除一个库之前，先让同源的每个上下文放开它。
 *
 * @remarks
 * 两件东西，都按库名（`rx.config.dbName`）区分：
 *
 * - **开着的登记**：每个连着这个库的实例在连接期间持有一把共享 Web Lock。移除方拿得到独占锁，就说明没有上下文还开着它；
 *   拿不到（被浏览器挂起的后台标签页、拒绝释放的页面）就不删。只靠广播的应答判断不了：挂起的标签页收不到也回不了消息。
 * - **释放请求**：移除方经 `BroadcastChannel` 发出请求，收到的实例按应用的意见放开连接（`AiaoRxOptions.onStorageReleaseRequest`），
 *   不放开时回一条拒绝，移除方据此立刻整次拒绝，而不必等到超时。
 *
 * 同一页面里的另一个实例也收得到：`BroadcastChannel` 只不把消息投给发出它的那个通道对象。
 */

/** 释放请求的消息：移除方 → 连着这个库的实例 */
export interface StorageReleaseRequestMessage {
  readonly type: 'release';
  readonly requestId: string;
}

/** 拒绝释放的消息：不肯放开连接的实例 → 移除方 */
export interface StorageReleaseRefusalMessage {
  readonly type: 'refuse';
  readonly requestId: string;
}

/**
 * 「开着」登记的锁名
 *
 * @param dbName - `rx.config.dbName`
 * @returns 锁名
 */
export const storagePresenceLockName = (dbName: string): string => `rx-storage-presence:${dbName}`;

/**
 * 释放请求的通道名
 *
 * @param dbName - `rx.config.dbName`
 * @returns 通道名
 */
export const storageReleaseChannelName = (dbName: string): string => `rx-storage-release:${dbName}`;

const isMessage = (value: unknown, type: string): value is { type: string; requestId: string } =>
  typeof value === 'object' &&
  value !== null &&
  (value as { type?: unknown }).type === type &&
  typeof (value as { requestId?: unknown }).requestId === 'string';

/** 释放请求的形状校验：跨标签页的消息是不可信输入 */
export const isStorageReleaseRequest = (value: unknown): value is StorageReleaseRequestMessage =>
  isMessage(value, 'release');

/** 拒绝消息的形状校验 */
export const isStorageReleaseRefusal = (value: unknown): value is StorageReleaseRefusalMessage =>
  isMessage(value, 'refuse');

/**
 * 锁申请被撤销（`AbortController.abort()`）是预期的结局，别的错误照常抛出。
 *
 * @param error - 锁申请的拒绝原因
 * @throws 不是 `AbortError` 的原样抛出
 */
export const rethrowUnlessAborted = (error: unknown): void => {
  if (!(error instanceof DOMException && error.name === 'AbortError')) throw error;
};

/** 环境里有没有登记「开着」所需的两样 API */
export const hasStoragePresenceApis = (): boolean =>
  typeof navigator !== 'undefined' &&
  typeof navigator.locks?.request === 'function' &&
  typeof BroadcastChannel === 'function';

/**
 * 连接期间登记「开着」，并应答释放请求。
 *
 * @param dbName - `rx.config.dbName`
 * @param release - 收到释放请求时调用：放开了连接答 `true`，不肯放开答 `false`
 * @param closed - 撤销登记时调用：交回「连接真正关掉」的那一刻；锁等到那时才放开
 * @returns 撤销登记：立刻关掉通道，连接关掉之后放开锁；可重复调用
 *
 * @remarks
 * 共享锁的申请不等它批下来：移除方正拿着独占锁时，申请排在它后面，本实例照常连接。
 * 锁要等连接真正关掉才放：实例停机时先拆连接纪元、后关适配器，早放一步，移除方拿到独占锁时库还开着。
 * 环境里没有 Web Locks 或 `BroadcastChannel` 时什么都不登记（小程序这类单 realm 的环境本来也没有别的上下文）。
 */
export function holdStoragePresence(
  dbName: string,
  release: () => Promise<boolean>,
  closed: () => Promise<unknown>
): () => void {
  if (!hasStoragePresenceApis()) return () => undefined;
  const abort = new AbortController();
  let unlock: (() => void) | undefined;
  navigator.locks
    .request(
      storagePresenceLockName(dbName),
      { mode: 'shared', signal: abort.signal },
      () =>
        new Promise<void>(resolve => {
          unlock = resolve;
          if (abort.signal.aborted) resolve();
        })
    )
    .catch(rethrowUnlessAborted);

  let stopped = false;
  const channel = new BroadcastChannel(storageReleaseChannelName(dbName));
  // 应用的回调抛错也算不肯放开：连接还开着，移除方不能等到超时才知道
  const answer = async (requestId: string): Promise<void> => {
    const released = await release().catch(() => false);
    if (released || stopped) return;
    channel.postMessage({ type: 'refuse', requestId } satisfies StorageReleaseRefusalMessage);
  };
  channel.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (isStorageReleaseRequest(event.data)) void answer(event.data.requestId);
  });

  return () => {
    if (stopped) return;
    stopped = true;
    channel.close();
    void closed().finally(() => {
      abort.abort();
      unlock?.();
    });
  };
}
