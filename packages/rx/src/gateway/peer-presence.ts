/**
 * @fileoverview 别的标签页还在不在：每个连着的实例独占一把以自己的 `clientId` 命名的 Web Lock，别的实例排在后面等它。
 *
 * @remarks
 * 变更提交之后先攒批、再派事件，派出时才广播给别的标签页；写入的 promise 不等这一步。标签页在这段空当里被关掉、刷新或崩溃，
 * 那几行已经在库里，却再也没有谁来通知。关掉的那一头什么都来不及做，只能由留着的一头发现「它走了」再自己重查。
 *
 * 用锁而不用告别消息：页面被杀掉时发不出消息，锁由浏览器收走。环境里没有 Web Locks 时什么都不做，
 * 上面那段空当照旧存在。
 */

import { rethrowUnlessAborted } from '../device-data/storage-presence.js';

/**
 * 第一个实例离开之后，再等多久一起报。
 *
 * @remarks
 * 收到的一头要重跑全部活查询：关掉整个窗口、一次关很多标签页时，一个报一次就是重跑很多遍。
 * 间隔从第一个离开算起、不因后来的顺延，陆续不停地关也按这个间隔报。
 */
export const PEER_LEFT_WINDOW_MS = 100;

/** 在场与离开时各做什么 */
export interface PeerPresenceHandlers {
  /** 自己的锁拿到了：告诉别的实例可以开始等它 */
  readonly present: () => void;
  /** 这几个实例放开了锁：断开了，或者整个页面没了；{@link PEER_LEFT_WINDOW_MS} 之内的并成一次 */
  readonly left: (clientIds: readonly string[]) => void;
}

/**
 * 一个库上全部在场锁的共同前缀。库名用 JSON 引起来，`a` 与 `a:b` 两个库的前缀才不会互相包含。
 *
 * @param dbName - `rx.config.dbName`
 * @returns 锁名前缀，后面接 `clientId`
 */
const peerLockPrefix = (dbName: string): string => `rx-peer:${JSON.stringify(dbName)}:`;

/** 登记自己在场，并等着别的实例离开 */
export class PeerPresence {
  readonly #locks = (globalThis.navigator as Partial<Navigator> | undefined)?.locks;
  readonly #prefix: string;
  readonly #clientId: string;
  readonly #handlers: PeerPresenceHandlers;
  readonly #abort = new AbortController();
  /** 正排着队等它离开的实例 */
  readonly #watched = new Set<string>();
  /** 已经离开、还没报的实例 */
  readonly #left = new Set<string>();
  #reporting?: ReturnType<typeof setTimeout>;
  #release?: () => void;

  constructor(dbName: string, clientId: string, handlers: PeerPresenceHandlers) {
    this.#prefix = peerLockPrefix(dbName);
    this.#clientId = clientId;
    this.#handlers = handlers;
  }

  /**
   * 拿自己的锁，拿到之后宣布在场，并开始等已经在场的每一个。
   *
   * @remarks
   * 先拿锁再宣布：别的实例收到消息就来排队，那时锁要已经在手里，否则它会当场排到、误判成离开。
   * 先宣布再查名单：查过之后才拿到锁的实例会自己宣布，两头不漏。
   */
  start(): void {
    const locks = this.#locks;
    if (!locks) return;
    locks
      .request(this.#prefix + this.#clientId, { signal: this.#abort.signal }, async () => {
        // 批下来与停下来撞在一起：没宣布过，没有谁在等，直接放开
        if (this.#abort.signal.aborted) return;
        const released = new Promise<void>(resolve => (this.#release = resolve));
        this.#handlers.present();
        const { held = [] } = await locks.query();
        for (const { name = '' } of held) {
          if (name.startsWith(this.#prefix)) this.watch(name.slice(this.#prefix.length));
        }
        await released;
      })
      .catch(rethrowUnlessAborted);
  }

  /**
   * 等一个实例离开；自己、已经在等的不重复排。
   *
   * @param clientId - 对方的 `clientId`
   */
  watch(clientId: string): void {
    if (!this.#locks || this.#abort.signal.aborted) return;
    if (clientId === this.#clientId || this.#watched.has(clientId)) return;
    this.#watched.add(clientId);
    this.#locks
      .request(this.#prefix + clientId, { mode: 'shared', signal: this.#abort.signal }, () => {
        // 先摘名单再放锁：对方用同一个编号重新连上时会再宣布一次，那时要能重新排队
        this.#watched.delete(clientId);
        if (!this.#abort.signal.aborted) this.#noteLeft(clientId);
      })
      .catch(rethrowUnlessAborted);
  }

  /**
   * 不再等别人，并在连接关掉之后放开自己的锁；可重复调用。
   *
   * @param closed - 连接真正关掉的那一刻。早放一步，之后才提交的写入别人就查不到
   */
  stop(closed: Promise<unknown>): void {
    if (this.#abort.signal.aborted) return;
    this.#abort.abort();
    clearTimeout(this.#reporting);
    void closed.finally(() => this.#release?.());
  }

  /** 记下一个离开的，间隔到了和同一批的一起报 */
  #noteLeft(clientId: string): void {
    this.#left.add(clientId);
    this.#reporting ??= setTimeout(() => {
      this.#reporting = undefined;
      const clientIds = [...this.#left];
      this.#left.clear();
      this.#handlers.left(clientIds);
    }, PEER_LEFT_WINDOW_MS);
  }
}
