import type { SpaceChannel, SpaceLocks, SpaceMessage } from './space-lock.js';

/** 内存里的 Web Locks：共享与独占、`ifAvailable` 与排队，同一个实例代表同一个浏览器（多个标签页共用）。 */
export class MemoryLocks implements SpaceLocks {
  readonly #held = new Map<string, { mode: 'exclusive' | 'shared'; count: number }>();
  readonly #queue: { name: string; mode: 'exclusive' | 'shared'; start: () => void }[] = [];

  request<T>(
    name: string,
    options: { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean; signal?: AbortSignal },
    callback: (lock: unknown) => Promise<T> | T
  ): Promise<T> {
    const mode = options.mode ?? 'exclusive';
    if (!this.#grantable(name, mode)) {
      if (options.ifAvailable) return Promise.resolve(callback(null));
      return new Promise<T>((resolve, reject) => {
        const waiting = { name, mode, start: () => this.#run(name, mode, callback).then(resolve, reject) };
        this.#queue.push(waiting);
        // 排队期间信号中止：撤出队列，按 Web Locks 以中止原因拒绝
        options.signal?.addEventListener('abort', () => {
          const index = this.#queue.indexOf(waiting);
          if (index < 0) return;
          this.#queue.splice(index, 1);
          reject(options.signal!.reason);
        });
      });
    }
    return this.#run(name, mode, callback);
  }

  /** 这把锁现在是否被独占持有。 */
  heldExclusive(name: string): boolean {
    return this.#held.get(name)?.mode === 'exclusive';
  }

  #grantable(name: string, mode: 'exclusive' | 'shared'): boolean {
    const held = this.#held.get(name);
    return !held || (held.mode === 'shared' && mode === 'shared');
  }

  async #run<T>(name: string, mode: 'exclusive' | 'shared', callback: (lock: unknown) => Promise<T> | T): Promise<T> {
    const held = this.#held.get(name);
    this.#held.set(name, { mode, count: (held?.count ?? 0) + 1 });
    try {
      return await callback({ name, mode });
    } finally {
      const now = this.#held.get(name)!;
      if (now.count > 1) this.#held.set(name, { mode: now.mode, count: now.count - 1 });
      else this.#held.delete(name);
      this.#drain();
    }
  }

  #drain(): void {
    for (const waiting of [...this.#queue]) {
      if (!this.#grantable(waiting.name, waiting.mode)) continue;
      this.#queue.splice(this.#queue.indexOf(waiting), 1);
      waiting.start();
    }
  }
}

/** 内存里的 BroadcastChannel：同一个 hub 上的通道互相收到消息（不收自己发的），异步投递。 */
export class MemoryChannelHub {
  readonly #channels = new Set<MemoryChannel>();
  open(): MemoryChannel {
    const channel = new MemoryChannel(this.#channels);
    this.#channels.add(channel);
    return channel;
  }
}

class MemoryChannel implements SpaceChannel {
  readonly #listeners = new Set<(event: { data: SpaceMessage }) => void>();
  constructor(private readonly peers: Set<MemoryChannel>) {}
  postMessage(message: SpaceMessage): void {
    for (const peer of this.peers)
      if (peer !== this) queueMicrotask(() => peer.#listeners.forEach(listener => listener({ data: message })));
  }
  addEventListener(_type: 'message', listener: (event: { data: SpaceMessage }) => void): void {
    this.#listeners.add(listener);
  }
  removeEventListener(_type: 'message', listener: (event: { data: SpaceMessage }) => void): void {
    this.#listeners.delete(listener);
  }
  close(): void {
    this.peers.delete(this);
  }
}
