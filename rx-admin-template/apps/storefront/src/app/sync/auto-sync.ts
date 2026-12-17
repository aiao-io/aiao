/**
 * 触发一轮自动同步的时机（ADMIN-US-283、ADMIN-US-285）：打开页面、回到前台、联网恢复、本机改动之后（去抖）、
 * 收到实时通知（登录的用户）、用户的动作（结算、取消、退出前），以及页面可见时的定时。登录、退出与换号整页重新载入，
 * 由打开页面那一轮覆盖。
 */
export type SyncTrigger = 'open' | 'visible' | 'online' | 'local' | 'realtime' | 'interval' | 'action';

/**
 * 一轮的范围（ADMIN-US-288）：`full` 是完整一轮（公开商品与用户库的全部）；`cart` 只同步本机改了的购物车，`user` 只刷新个人分区。
 */
export type SyncScope = 'full' | 'cart' | 'user';

/** 交给调用方的一轮：这一轮覆盖的全部时机（一轮进行中到来的合成一轮补跑），与请求的范围。 */
export interface SyncRound {
  /** 这一轮覆盖的时机，按到来的先后。 */
  readonly triggers: ReadonlySet<SyncTrigger>;
  /**
   * 完整一轮成功后，单独的本机改动请求 `cart`，单独的用户库通知请求 `user`，其他时机请求 `full`。
   * 调用方可以把局部同步升级成 `full`。
   */
  readonly scope: SyncScope;
  /** 开始拉整个用户库，返回的确认函数只在本轮完整成功时生效。 */
  readonly beginUserPull: () => () => void;
}

/** 自动同步看得到的运行环境：页面的可见性、浏览器的在线状态与它们的事件。单测换成假的。 */
export interface AutoSyncEnvironment {
  /** 页面文档：读 `visibilityState`，监听 `visibilitychange`。 */
  readonly document: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  /** 窗口：监听 `online` 与 `offline`。 */
  readonly window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  /** 浏览器是否在线（`navigator.onLine`）。 */
  readonly online: () => boolean;
  /** 当前时刻（毫秒）。 */
  readonly now: () => number;
}

/** 自动同步的状态：页面据此写明离线、暂时连不上与内容的时间；在线且正常时不显示任何同步状态。 */
export interface AutoSyncStatus {
  /** 有一轮同步正在进行（结算入口在这期间停用）。 */
  readonly running: boolean;
  /** 浏览器离线：不发起同步，页面写明离线与内容的时间。 */
  readonly offline: boolean;
  /** 在线却连不上服务端（最近一轮失败）：保留已有内容，页面写明暂时连不上、会自动重试。 */
  readonly unreachable: boolean;
  /** 最近一次成功完成完整一轮的时刻（毫秒）；从未成功过为 null。只同步购物车的一轮不改它。 */
  readonly lastSuccessAt: number | null;
}

/** 自动同步的选项。 */
export interface AutoSyncOptions {
  /** 页面可见时的定时周期（毫秒）。 */
  readonly intervalMs: number;
  /** 本机改动之后等多久再同步（毫秒）：连续改动合成一轮。 */
  readonly debounceMs: number;
  /** 运行环境。 */
  readonly environment: AutoSyncEnvironment;
  /** 上次成功的时刻（例如本机记下的内容时间）；没有时为 null。 */
  readonly lastSuccessAt?: number | null;
  /** 全栈测试记录调度边界，参数只含触发原因、范围与通知序号。 */
  readonly trace?: (event: string, sequence: number) => void;
  /** 一轮失败时调用（记日志）；状态里的「暂时连不上」不依赖它。 */
  readonly onError?: (error: unknown) => void;
}

/**
 * 用户端的自动同步编排（契约 C14「用户端」）：页面没有推送、拉取、刷新入口，数据在这些时机自动进出本机——打开页面、
 * 回到前台、联网恢复、本机改动之后（去抖）、收到实时通知，以及页面可见时每个周期一次。
 *
 * @remarks
 * - 同一时刻只跑一轮；一轮进行中又有新的请求时，等它结束再补一轮，期间的请求连同各自的时机合成这一轮，不并发、不丢请求，
 *   完整用户库拉取已覆盖的实时提示由本轮结清（ADMIN-US-288）。补跑之前浏览器离线了就只记下离线。
 * - 浏览器离线时不发起同步，只记下离线；联网恢复（`online` 事件）立即补一轮。
 * - 一轮失败不打断页面：保留已有内容，状态标为暂时连不上，由下一个时机（定时、回到前台、联网恢复）自动重试；成功一轮完整同步
 *   之后提示消失。用户库通知的一轮失败同样保留暂时连不上状态，下一次时机升级为完整同步。
 * - 页面不可见时停掉定时，回到前台先补一轮再重新计时。
 * - 范围（ADMIN-US-288）：只有本机改动的一轮请求只同步购物车，前提是本页已经成功完成过完整一轮、当前不是暂时连不上；
 *   调用方交回实际跑的范围。只有完整一轮成功才更新内容时间、清掉暂时连不上，所以购物车这一轮成功盖不掉公开商品或订单的失败；
 *   购物车这一轮失败照常标为暂时连不上，下一轮随之是完整一轮。
 *
 * 一轮做什么由调用方给出（访客库拉取公开商品；登录之后另先拉取、再推送购物车，提交待提交的下单与取消，拉取个人分区）。
 */
export class AutoSync {
  readonly #round: (round: SyncRound) => Promise<SyncScope>;
  readonly #options: AutoSyncOptions;
  readonly #listeners = new Set<(status: AutoSyncStatus) => void>();
  #status: AutoSyncStatus;
  #current: Promise<void> | undefined;
  #followUp: Promise<void> | undefined;
  #notification = 0;
  /** 一轮进行中到来、留给补跑那一轮的时机。 */
  #queued = new Set<SyncTrigger>();
  /** 本页成功完成过完整一轮；在这之前本机改动也走完整一轮。 */
  #fullSynced = false;
  #interval: ReturnType<typeof setInterval> | undefined;
  #debounce: ReturnType<typeof setTimeout> | undefined;
  #started = false;

  /** 当前状态。 */
  get status(): AutoSyncStatus {
    return this.#status;
  }

  /**
   * @param round - 一轮同步：交回实际跑的范围，失败时抛错
   * @param options - 周期、去抖与运行环境
   */
  constructor(round: (round: SyncRound) => Promise<SyncScope>, options: AutoSyncOptions) {
    this.#round = round;
    this.#options = options;
    this.#status = {
      running: false,
      offline: !options.environment.online(),
      unreachable: false,
      lastSuccessAt: options.lastSuccessAt ?? null
    };
  }

  /**
   * 订阅状态变化。
   *
   * @param listener - 状态每变一次调用一次
   * @returns 取消订阅
   */
  subscribe(listener: (status: AutoSyncStatus) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** 开始：挂上可见性与在线事件，补打开页面的那一轮，页面可见时开始定时。重复调用无效果。 */
  start(): void {
    if (this.#started) return;
    this.#started = true;
    const { document, window } = this.#options.environment;
    document.addEventListener('visibilitychange', this.#onVisibility);
    window.addEventListener('online', this.#onOnline);
    window.addEventListener('offline', this.#onOffline);
    void this.request('open');
    if (this.#visible()) this.#startInterval();
  }

  /** 停止：撤掉事件、定时与去抖；进行中的那一轮照常结束。 */
  stop(): void {
    if (!this.#started) return;
    this.#started = false;
    const { document, window } = this.#options.environment;
    document.removeEventListener('visibilitychange', this.#onVisibility);
    window.removeEventListener('online', this.#onOnline);
    window.removeEventListener('offline', this.#onOffline);
    this.#stopInterval();
    clearTimeout(this.#debounce);
    this.#debounce = undefined;
  }

  /**
   * 请求一轮同步。
   *
   * @param trigger - 时机
   * @returns 覆盖这次请求的那一轮结束时完成（失败也算结束，不抛错）；离线时立即完成
   */
  request(trigger: SyncTrigger): Promise<void> {
    if (trigger === 'realtime') this.#notification++;
    return this.#request(new Set([trigger]));
  }

  /** 本机改了数据（购物车）：去抖之后同步一轮，连续的改动合成一轮。 */
  localChanged(): void {
    clearTimeout(this.#debounce);
    this.#debounce = setTimeout(() => {
      this.#debounce = undefined;
      void this.request('local');
    }, this.#options.debounceMs);
  }

  /** 收到实时通知（别的设备或管理端改了这个账号的数据）：立即同步一轮。 */
  notify(): void {
    void this.request('realtime');
  }

  #request(triggers: ReadonlySet<SyncTrigger>): Promise<void> {
    if (!this.#options.environment.online()) {
      this.#set({ offline: true });
      return Promise.resolve();
    }
    if (!this.#current) {
      this.#current = this.#execute(triggers);
      return this.#current;
    }
    // 一轮进行中：期间的请求连同各自的时机合成一轮补跑
    for (const trigger of triggers) this.#queued.add(trigger);
    this.#followUp ??= this.#current.then(() => {
      this.#followUp = undefined;
      const queued = this.#queued;
      this.#queued = new Set();
      return queued.size > 0 ? this.#request(queued) : undefined;
    });
    return this.#followUp;
  }

  /** 请求的范围，见 {@link SyncRound.scope}。 */
  #scopeOf(triggers: ReadonlySet<SyncTrigger>): SyncScope {
    if (!this.#fullSynced || this.#status.unreachable || triggers.size !== 1) return 'full';
    if (triggers.has('local')) return 'cart';
    return triggers.has('realtime') ? 'user' : 'full';
  }

  async #execute(triggers: ReadonlySet<SyncTrigger>): Promise<void> {
    const scope = this.#scopeOf(triggers);
    this.#options.trace?.(`start:${[...triggers].join('+')}:${scope}`, this.#notification);
    this.#set({ running: true, offline: false });
    try {
      let covered: number | undefined;
      const beginUserPull = () => {
        const boundary = this.#notification;
        this.#options.trace?.('pull', boundary);
        return () => {
          covered = boundary;
        };
      };
      const done = await this.#round({ triggers, scope, beginUserPull });
      if (done !== 'cart' && covered === this.#notification) this.#queued.delete('realtime');
      if (done !== 'full') {
        this.#set({ running: false });
        return;
      }
      this.#fullSynced = true;
      this.#set({ running: false, unreachable: false, lastSuccessAt: this.#options.environment.now() });
    } catch (error) {
      this.#options.onError?.(error);
      const offline = !this.#options.environment.online();
      this.#set({ running: false, offline, unreachable: !offline });
    } finally {
      this.#current = undefined;
      this.#options.trace?.('end', this.#notification);
    }
  }

  readonly #onVisibility = (): void => {
    if (!this.#visible()) {
      this.#stopInterval();
      return;
    }
    void this.request('visible');
    this.#startInterval();
  };

  readonly #onOnline = (): void => {
    this.#set({ offline: false });
    void this.request('online');
  };

  readonly #onOffline = (): void => {
    this.#set({ offline: true, unreachable: false });
  };

  #visible(): boolean {
    return this.#options.environment.document.visibilityState === 'visible';
  }

  #startInterval(): void {
    this.#stopInterval();
    this.#interval = setInterval(() => {
      if (this.#visible()) void this.request('interval');
    }, this.#options.intervalMs);
  }

  #stopInterval(): void {
    clearInterval(this.#interval);
    this.#interval = undefined;
  }

  #set(patch: Partial<AutoSyncStatus>): void {
    const next = { ...this.#status, ...patch };
    const same = (Object.keys(next) as (keyof AutoSyncStatus)[]).every(key => next[key] === this.#status[key]);
    if (same) return;
    this.#status = next;
    for (const listener of [...this.#listeners]) listener(next);
  }
}
