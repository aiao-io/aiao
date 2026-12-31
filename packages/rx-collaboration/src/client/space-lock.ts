import { CollaborationError } from '../model.js';

/**
 * 空间级的锁与通道（ADMIN-US-250）：共用主工作树的标签页之间，改变位置的动作（拉取落地、切换与新建分支、进入时建工作分支）
 * 在独占段里执行，推送在推送段里执行。锁用 Web Locks，通道用 BroadcastChannel，名字都由空间库名派生。
 */

/**
 * 独占段里的动作（遮罩写明是哪个动作在进行）；`repair` 是本机副本修复（ADMIN-US-236 的轻修复「搬到新分支」），`update` 是更新分支
 * （ADMIN-US-256 的两段与接替登记的确认、放弃）。
 */
export type SpaceOperation = 'pull' | 'switch' | 'enter' | 'repair' | 'update' | 'remove';

/** 通道消息：只传位置与信号，不传业务内容。 */
export type SpaceMessage =
  | {
      readonly type: 'begin';
      readonly operation: SpaceOperation | 'push';
      readonly from: string;
      readonly startedAt: number;
    }
  | { readonly type: 'ack'; readonly to: string; readonly from: string }
  | {
      readonly type: 'end';
      readonly from: string;
      readonly push: false;
      /** 独占段结束后发起页所在的平台分支（跟随方据此判断位置变没变，不读自己那条连接上可能过期的缓存） */
      readonly branchId: string | null;
      /**
       * 撤销边界推进了没有（跟随方据此决定位置没变时清不清撤销栈，同推送段）：只读的独占段（更新分支的第一段，ADMIN-US-256）为 false，
       * 其余为 true
       */
      readonly advanced: boolean;
    }
  | {
      readonly type: 'end';
      readonly from: string;
      readonly push: true;
      readonly branchId: null;
      /**
       * 撤销边界推进了没有（跟随方据此决定清不清撤销栈）：捕获位过期、什么都没存没传时为 false；存了版本或上传了为 true，推送段失败时
       * 也为 true（失败之前可能已存成版本）
       */
      readonly advanced: boolean;
    }
  | { readonly type: 'changed'; readonly from: string };

/** Web Locks 里用到的部分（`navigator.locks`）。 */
export interface SpaceLocks {
  request<T>(
    name: string,
    options: { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean; signal?: AbortSignal },
    callback: (lock: unknown) => Promise<T> | T
  ): Promise<T>;
}

/** BroadcastChannel 里用到的部分。 */
export interface SpaceChannel {
  postMessage(message: SpaceMessage): void;
  addEventListener(type: 'message', listener: (event: { data: SpaceMessage }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: SpaceMessage }) => void): void;
  close(): void;
}

/**
 * 跟随方拿到锁时取到的、发起页独占段结束时的情况（{@link SpaceLock.waitTurn}）：所在的平台分支与撤销边界推进了没有。
 */
export interface SpaceTurn {
  /** 发起页结束时所在的平台分支（读不出来为 null） */
  readonly branchId: string | null;
  /** 撤销边界推进了没有：只读的独占段为 false，跟随方位置没变时不清撤销栈 */
  readonly advanced: boolean;
}

/** 等在场标签页回执的上限（ADMIN-US-226 的 V3：实测最长约 0.1 秒）。 */
export const ackTimeoutMs = 300;

/** 独占段与推送段各自的文案（拿不到锁时写明是另一个标签页在做什么）。 */
const busyMessages: Readonly<Record<SpaceOperation | 'push', string>> = {
  pull: '另一个标签页正在拉取',
  switch: '另一个标签页正在切换分支',
  enter: '另一个标签页正在进入工作台',
  repair: '另一个标签页正在修复本机副本',
  update: '另一个标签页正在更新分支',
  // 删除分支（ADMIN-US-253）：删平台分支不能与另一个标签页的切换交错
  remove: '另一个标签页正在删除分支',
  push: '另一个标签页正在推送'
};

/**
 * 本页自己的推送段还没结束时本页又要进推送段或独占段（例如「需要处理」里重试上传期间又点了推送）：锁是本页自己占着的，写明本页
 * 正在推送，不写成另一个标签页。
 */
const ownPushMessage = '本页正在推送';

/** 一个空间的锁与通道。 */
export class SpaceLock {
  readonly #channel: SpaceChannel;
  readonly #listeners = new Set<(message: SpaceMessage) => void>();
  /** 另一个标签页正在做的事（收到它的 `begin` 时记下、`end` 时清掉）：拿不到锁时据此写明原因。 */
  #remote: SpaceOperation | 'push' | null = null;
  /** 最近一次收到的独占段 `end` 带来的位置与撤销边界；跟随方拿到锁后取走。没收到（发起页被关掉或崩溃）时为 undefined。 */
  #turn: SpaceTurn | undefined;
  /** 连续排队的独占段可能都先于本页拿到锁；同一轮跟随共享最终位置，不能互相取走回执。 */
  #waitingTurn: Promise<SpaceTurn | undefined> | undefined;
  /** 本页正在自己的推送段里（推送锁与共享主锁都已拿到，到推送段结束为止）：这期间本页拿不到锁是本页自己占着，据此写明原因。 */
  #pushing = false;
  /** 通道已关（换空间、退出）：之后不再发消息，进行中的推送或独占段照常走完并放锁。 */
  #closed = false;
  readonly #onMessage: (event: { data: SpaceMessage }) => void;

  /**
   * @param name - 空间库名（锁与通道的名字由它派生）
   * @param id - 本页的标识（区分消息是谁发的）
   * @param locks - `navigator.locks`
   * @param channel - 以 {@link channelName} 打开的通道
   */
  constructor(
    readonly name: string,
    readonly id: string,
    private readonly locks: SpaceLocks,
    channel: SpaceChannel
  ) {
    this.#channel = channel;
    this.#onMessage = event => this.#receive(event.data);
    channel.addEventListener('message', this.#onMessage);
  }

  /** 订阅其他标签页发来的消息。 */
  subscribe(listener: (message: SpaceMessage) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /**
   * 独占段：拿不到锁就按另一个标签页正在做什么拒绝（`running`，不排队）；拿到后先调用 `entered`，再发 `begin`、等在场的标签页回执
   * （有上限），执行 `work`，无论成败都发带新位置的 `end`、等回执再放锁。
   * @param position - 结束时读本页所在的平台分支（读不出来按 null）
   * @param entered - 拿到锁时立即调用一次（本页起遮罩，ADMIN-US-250 AC#3）：不等回执——没有在场的标签页时回执要等满
   * {@link ackTimeoutMs}，其间本页的控件不能还点得到。拿不到锁时不调用；调用过就一定会执行 `work`（中间只有等回执，它只按回执或超时
   * 结束、不会失败）。撤遮罩放在这次调用结束之后（锁已放开）、且只在调用过 `entered` 时撤：`end` 的回执同样可能等满上限，在 `work`
   * 的 finally 里撤的话，其间本页的下一个动作会撞上自己还占着的锁
   * @param advanced - 撤销边界推进了没有，随 `end` 发出（ADMIN-US-256）：只读的独占段（不写分支、不写本机记录）传 false，跟随方位置没变时
   * 不清撤销栈；`work` 失败也照此发出（只读段失败之前同样什么都没写）。缺省为 true
   */
  async exclusive<T>(
    operation: SpaceOperation,
    work: () => Promise<T>,
    position: () => Promise<string | null> = async () => null,
    entered?: () => void,
    advanced = true
  ): Promise<T> {
    return this.#hold(lockName(this.name), 'exclusive', operation, () =>
      this.#section(operation, work, position, entered, advanced)
    );
  }

  /**
   * 排队的独占段（进入空间，ADMIN-US-250 AC#14）：另一页在独占段或推送段里时不按 `running` 拒绝，排队等它结束再执行——
   * 两个标签页同时进入时首次载入只做一次、只建一条工作分支。另存已被接受之后在本机落地的后两段同样排队（ADMIN-US-232 AC#11）：别的
   * 标签页跟随上一段时也要拿这把锁。其余同 {@link SpaceLock.exclusive}。
   * @param onWait - 锁此刻被另一页占着、要排队时调用一次（ADMIN-US-239：等过的标签页不自己续传另一页中断的首次载入）
   * @param entered - 轮到本页、拿到锁时立即调用一次（同 {@link SpaceLock.exclusive}）：排队期间不调用
   */
  async queued<T>(
    operation: SpaceOperation,
    work: () => Promise<T>,
    position: () => Promise<string | null> = async () => null,
    onWait?: () => void,
    entered?: () => void
  ): Promise<T> {
    const taken = { taken: true } as const;
    const now = await this.locks.request<T | typeof taken>(
      lockName(this.name),
      { mode: 'exclusive', ifAvailable: true },
      lock => (lock ? this.#section(operation, work, position, entered) : taken)
    );
    if (now !== taken) return now as T;
    onWait?.();
    return this.locks.request(lockName(this.name), { mode: 'exclusive' }, () =>
      this.#section(operation, work, position, entered)
    );
  }

  /**
   * 推送段：共享主锁（其他标签页照常保存），另加一把只管「谁在推送」的独占锁；结束时发 `end`，写明撤销边界推进了没有。本页自己的
   * 推送段还没结束时，本页的下一次推送与独占段按 `running` 拒绝，写明本页正在推送。
   * @param work - 推送段里的动作
   * @param advanced - 按 `work` 的结果判断边界推进了没有（例如捕获位过期、什么都没存没传时为 false）；不给时按推进了。`work` 失败时
   * 不判断，按推进了：失败之前可能已存成版本
   */
  async push<T>(work: () => Promise<T>, advanced: (result: T) => boolean = () => true): Promise<T> {
    return this.#hold(pushLockName(this.name), 'exclusive', 'push', () =>
      this.#hold(lockName(this.name), 'shared', 'push', async () => {
        this.#pushing = true;
        this.#post({ type: 'begin', operation: 'push', from: this.id, startedAt: Date.now() });
        let moved = true;
        try {
          const result = await work();
          moved = advanced(result);
          return result;
        } finally {
          this.#pushing = false;
          this.#post({ type: 'end', from: this.id, push: true, branchId: null, advanced: moved });
        }
      })
    );
  }

  /**
   * 跟随方：排队拿共享锁，拿到时说明独占段已结束或发起页已消失。
   * @returns 发起页结束时所在的平台分支与撤销边界推进了没有；没收到 `end`（发起页被关掉或崩溃）时为 undefined，调用方自己读位置、按推进了
   * 处理
   */
  waitTurn(): Promise<SpaceTurn | undefined> {
    this.#waitingTurn ??= this.locks
      .request(lockName(this.name), { mode: 'shared' }, () => {
        const turn = this.#turn;
        this.#turn = undefined;
        return turn;
      })
      .finally(() => {
        this.#waitingTurn = undefined;
      });
    return this.#waitingTurn;
  }

  /**
   * 本页开着这个工作台的库（ADMIN-US-234 AC#6）：持有共享的「库开着」锁，直到调用交回的函数（关库之后）。移除副本前要拿到它的
   * 独占锁（{@link whenSpaceClosed}），仍有页面开着库时不发出删除——IndexedDB 被挡住的删除取消不了，库一放开就会被删掉。
   *
   * @returns 放开锁
   */
  holdOpen(): () => void {
    let release: () => void = () => undefined;
    const released = new Promise<void>(resolve => (release = resolve));
    void this.locks.request(openLockName(this.name), { mode: 'shared' }, () => released);
    return () => release();
  }

  /** 本页改了共用的库或本机记录、位置没动：其他页重读打开着的分支、重算 ↑N。 */
  changed(): void {
    this.#post({ type: 'changed', from: this.id });
  }

  close(): void {
    this.#closed = true;
    this.#channel.removeEventListener('message', this.#onMessage);
    this.#channel.close();
    this.#listeners.clear();
  }

  /** 持有主锁之后的独占段：先通知本页（`entered`），再发 `begin`、执行，无论成败都发带新位置与撤销边界的 `end`。 */
  async #section<T>(
    operation: SpaceOperation,
    work: () => Promise<T>,
    position: () => Promise<string | null>,
    entered?: () => void,
    advanced = true
  ): Promise<T> {
    entered?.();
    await this.#broadcast({ type: 'begin', operation, from: this.id, startedAt: Date.now() });
    try {
      return await work();
    } finally {
      // `end` 带上新位置并等回执再放锁：跟随方拿到锁时已经记下它，不必读自己那条连接
      const branchId = await position().catch(() => null);
      await this.#broadcast({ type: 'end', from: this.id, push: false, branchId, advanced });
    }
  }

  /** 发一条消息；通道关了就不发（在途的推送或独占段结束时，空间可能已经换掉）。 */
  #post(message: SpaceMessage): void {
    if (!this.#closed) this.#channel.postMessage(message);
  }

  async #hold<T>(
    name: string,
    mode: 'exclusive' | 'shared',
    operation: SpaceOperation | 'push',
    work: () => Promise<T>
  ): Promise<T> {
    let held = false;
    const result = await this.locks.request(name, { mode, ifAvailable: true }, async lock => {
      if (!lock) return undefined;
      held = true;
      return work();
    });
    if (!held) {
      // 是本页自己的推送段占着锁：不按「另一个标签页正在推送」报出
      if (this.#pushing) throw new CollaborationError('running', ownPushMessage, { operation: 'push' });
      const busy = this.#remote ?? operation;
      throw new CollaborationError('running', busyMessages[busy], { operation: busy });
    }
    return result as T;
  }

  /**
   * 发 `begin` 或独占段的 `end`，等在场的标签页回执，最多等 {@link ackTimeoutMs}；超时的按不在场处理。只按回执或超时结束（通道关了
   * 直接结束），不会失败：独占段的 `entered` 与 `work` 之间只有这一步。
   */
  #broadcast(message: SpaceMessage): Promise<void> {
    if (this.#closed) return Promise.resolve();
    return new Promise(resolve => {
      const timer = setTimeout(done, ackTimeoutMs);
      const unsubscribe = this.subscribe(reply => {
        if (reply.type === 'ack') done();
      });
      function done() {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      }
      this.#post(message);
    });
  }
  /** 收到另一页的消息后先更新本页状态，再通知发起页继续。 */
  #receive(message: SpaceMessage): void {
    if (message.from === this.id || (message.type === 'ack' && message.to !== this.id)) return;
    if (message.type === 'begin') this.#remote = message.operation;
    if (message.type === 'end') {
      this.#remote = null;
      if (!message.push) this.#turn = { branchId: message.branchId, advanced: message.advanced };
    }
    for (const listener of [...this.#listeners]) listener(message);
    if ((message.type === 'begin' && message.operation !== 'push') || (message.type === 'end' && !message.push)) {
      this.#post({ type: 'ack', to: message.from, from: this.id });
    }
  }
}

/** 空间的主锁名。 */
export const lockName = (database: string) => `admin-collaboration-space:${database}`;
/** 只管「谁在推送」的锁名。 */
export const pushLockName = (database: string) => `admin-collaboration-space-push:${database}`;
/** 空间的通道名。 */
export const channelName = (database: string) => `admin-collaboration-space:${database}`;
/** 「工作台的库开着」的锁名（{@link SpaceLock.holdOpen}）。 */
export const openLockName = (database: string) => `admin-collaboration-space-open:${database}`;
/** 空间的键（锁与通道的名字由它派生）：身份 × 空间 × 应用。 */
export const spaceKey = (scope: { userId: string; teamId: string; appId: string }) =>
  JSON.stringify([scope.userId, scope.teamId, scope.appId]);

/**
 * 等这个工作台的库在所有页面上都关掉、拿到「库开着」的独占锁之后执行 `work`（移除工作台副本，ADMIN-US-234 AC#6），执行期间别的页面
 * 打不开它。刚离开的标签页可能还在关库：最多等 `wait` 毫秒。
 *
 * @param locks - `navigator.locks`
 * @param scope - 身份 × 空间 × 应用
 * @param wait - 等待上限（毫秒）
 * @param work - 删库
 * @returns `work` 的结果
 * @throws `state`：等待上限内仍有页面开着这个工作台的库，`work` 没有执行；`work` 自己的失败原样抛出
 */
export async function whenSpaceClosed<T>(
  locks: SpaceLocks,
  scope: { userId: string; teamId: string; appId: string },
  wait: number,
  work: () => Promise<T>
): Promise<T> {
  let granted = false;
  try {
    return await locks.request(
      openLockName(spaceKey(scope)),
      { mode: 'exclusive', signal: AbortSignal.timeout(wait) },
      () => {
        granted = true;
        return work();
      }
    );
  } catch (error) {
    if (granted) throw error;
    throw new CollaborationError('state', '工作台仍在其他标签页里开着：关闭那些标签页后重试');
  }
}

/**
 * 运行时有没有空间级协调要用的 Web Locks 与 BroadcastChannel（ADMIN-US-250）：没有时空间不可进入，不做替代实现。
 *
 * @returns 两者都有
 */
export function spaceLocksSupported(): boolean {
  return (
    !!(globalThis.navigator as { locks?: SpaceLocks } | undefined)?.locks && typeof BroadcastChannel !== 'undefined'
  );
}

/** 本页的标识：同一浏览器里区分各标签页发的消息。 */
const tabId = typeof crypto === 'undefined' ? 'tab' : crypto.randomUUID();

/**
 * 浏览器里按空间给出锁与通道：键是 身份 × 空间 × 应用。运行时没有 Web Locks 或 BroadcastChannel（单测、Node）时返回 undefined，
 * 不做替代实现。
 */
export function browserSpaceLock(scope: { userId: string; teamId: string; appId: string }): SpaceLock | undefined {
  const locks = (globalThis.navigator as { locks?: SpaceLocks } | undefined)?.locks;
  if (!locks || typeof BroadcastChannel === 'undefined') return undefined;
  const name = spaceKey(scope);
  return new SpaceLock(name, tabId, locks, new BroadcastChannel(channelName(name)) as unknown as SpaceChannel);
}
