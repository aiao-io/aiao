/**
 * 触发一轮自动同步的时机（ADMIN-US-283、ADMIN-US-285）：打开页面、回到前台、联网恢复、本机改动之后（去抖）、
 * 收到实时通知（登录的用户），以及页面可见时的定时。登录之后另补一轮。
 */
export type SyncTrigger = 'open' | 'visible' | 'online' | 'local' | 'realtime' | 'interval' | 'signed-in' | 'action';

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
  /** 最近一次成功完成一轮的时刻（毫秒）；从未成功过为 null。 */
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
  /** 一轮失败时调用（记日志）；状态里的「暂时连不上」不依赖它。 */
  readonly onError?: (error: unknown) => void;
}

/**
 * 用户端的自动同步编排（契约 C14「用户端」）：页面没有推送、拉取、刷新入口，数据在这些时机自动进出本机——打开页面、
 * 回到前台、联网恢复、本机改动之后（去抖）、收到实时通知，以及页面可见时每个周期一次。
 *
 * @remarks
 * - 同一时刻只跑一轮；一轮进行中又有新的请求时，等它结束再补一轮（期间的请求合成这一轮），不并发、不丢请求。
 * - 浏览器离线时不发起同步，只记下离线；联网恢复（`online` 事件）立即补一轮。
 * - 一轮失败不打断页面：保留已有内容，状态标为暂时连不上，由下一个时机（定时、回到前台、联网恢复）自动重试；成功一轮之后提示消失。
 * - 页面不可见时停掉定时，回到前台先补一轮再重新计时。
 *
 * 一轮做什么由调用方给出（访客库拉取公开商品；登录之后另先拉取、再推送购物车，提交待提交的下单与取消，拉取个人分区）。
 */
export class AutoSync {
  readonly #round: (trigger: SyncTrigger) => Promise<void>;
  readonly #options: AutoSyncOptions;
  readonly #listeners = new Set<(status: AutoSyncStatus) => void>();
  #status: AutoSyncStatus;
  #current: Promise<void> | undefined;
  #followUp: Promise<void> | undefined;
  #interval: ReturnType<typeof setInterval> | undefined;
  #debounce: ReturnType<typeof setTimeout> | undefined;
  #started = false;

  /** 当前状态。 */
  get status(): AutoSyncStatus {
    return this.#status;
  }

  /**
   * @param round - 一轮同步：失败时抛错
   * @param options - 周期、去抖与运行环境
   */
  constructor(round: (trigger: SyncTrigger) => Promise<void>, options: AutoSyncOptions) {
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
    if (!this.#options.environment.online()) {
      this.#set({ offline: true });
      return Promise.resolve();
    }
    if (!this.#current) {
      this.#current = this.#execute(trigger);
      return this.#current;
    }
    // 一轮进行中：期间的请求合成一轮补跑
    this.#followUp ??= this.#current.then(() => {
      this.#followUp = undefined;
      return this.request(trigger);
    });
    return this.#followUp;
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

  async #execute(trigger: SyncTrigger): Promise<void> {
    this.#set({ running: true, offline: false });
    try {
      await this.#round(trigger);
      this.#set({ running: false, unreachable: false, lastSuccessAt: this.#options.environment.now() });
    } catch (error) {
      this.#options.onError?.(error);
      const offline = !this.#options.environment.online();
      this.#set({ running: false, offline, unreachable: !offline });
    } finally {
      this.#current = undefined;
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
