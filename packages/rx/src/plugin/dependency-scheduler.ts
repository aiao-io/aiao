import type { LifecycleScope } from '@aiao/utils';

import type { AiaoRxPluginDependency, IAiaoRxPlugin } from '../rx-plugin.js';

/**
 * 插件的激活状态。
 *
 * @remarks
 * 只有 {@link PluginDependencyScheduler} 的 reconcile 循环能改写它。插件包**不得**再维护
 * 第二套标志位——搜索插件此前的 `SearchPluginPhase` 就是这么长出来的，两套状态一旦并存，
 * 「谁是真相」这个问题在每个并发路径上都要重新回答一遍。
 *
 * 迁移路径：`registered → waiting → installing → active | failed`，任一环节都可能因依赖
 * 失效而转入 `disposing`，释放完回到 `waiting`。
 */
export type PluginActivationState = 'registered' | 'waiting' | 'installing' | 'active' | 'failed' | 'disposing';

/**
 * 调度器对宿主的全部要求。
 *
 * @remarks
 * 调度器**不认识** `AiaoRx`：依赖解析、作用域创建与 `install()` 的实际执行都由宿主提供。
 * 这不是为了抽象而抽象——按实例引用识别「同名新实例」（US-015 INV-3 / AC#6）没有任何
 * 公开 API 能驱动，只有喂一个假宿主才测得了。
 */
export interface PluginSchedulerHost {
  /**
   * 把一个依赖键解析成**当前的实例引用**。
   *
   * @param dependency - 依赖键
   * @returns 就绪时返回实例引用；未就绪返回 `undefined`
   *
   * @remarks
   * 返回的引用即纪元身份。宿主**必须**在同一纪元内返回同一个引用，换了实例就要换引用——
   * 返回名字字符串或布尔位会让「同名新实例」这一类纪元变化整个消失（INV-3）。
   */
  resolveDependency(dependency: AiaoRxPluginDependency): object | undefined;

  /** 为一次安装派生插件激活作用域并登记。 */
  createScope(plugin: IAiaoRxPlugin): LifecycleScope;

  /**
   * 释放某次安装的作用域。
   *
   * @remarks
   * 实现方需按 `(plugin, scope)` 身份守卫并**吞掉**清理错误（只记日志）：调用方紧接着
   * 可能要传播安装错误，让清理错误逃出去会把失败原因换成失败后果。
   */
  releaseScope(plugin: IAiaoRxPlugin, scope: LifecycleScope): Promise<void>;

  /**
   * 执行 `plugin.install(scope)`。
   *
   * @remarks
   * 失败时**不要**自行释放作用域——回滚由调度器统一负责，两边都释放会让「恰好释放一次」
   * 这条断言失去意义。日志与错误传播仍归宿主。
   */
  runInstall(plugin: IAiaoRxPlugin, scope: LifecycleScope): Promise<void>;
}

/** 无依赖插件的纪元元组，全局共用一个常量，省掉每轮扫描的空数组分配。 */
const EMPTY_EPOCH: readonly object[] = Object.freeze([]);

/** 依赖齐备时的缺失列表常量。 */
const EMPTY_MISSING: readonly AiaoRxPluginDependency[] = Object.freeze([]);

/** 一个插件的调度记录。字段全部私有于本模块，对外只经 {@link PluginDependencyScheduler} 暴露状态。 */
interface PluginActivation {
  state: PluginActivationState;
  /** 本次安装绑定的依赖实例元组；未安装时为空 */
  deps: readonly object[];
  /**
   * 正在释放的那次安装所绑定的依赖元组，释放**真正落地**后才清空。
   *
   * 「谁依赖我」只能按依赖实例反查，而 `deps` 在进入 `disposing` 的那一刻就得清掉
   * （它代表的是「当前这次安装绑着谁」，作用域都要撤了自然不再绑任何东西）。
   * 两件事挤在一个字段上，仍在释放的依赖方就会从反向依赖图里消失，提供方于是
   * 先于它失效（INV-7）。拆成两个字段，反查覆盖 `deps ∪ releasing`。
   */
  releasing: readonly object[];
  scope: LifecycleScope | undefined;
  /** `install()` 的返回值；`connect()` 靠它传播安装失败 */
  installPromise: Promise<void> | undefined;
  /** 在飞的异步转移（释放或安装）。有值时本插件跳过扫描——单飞，最新纪元胜出 */
  inFlight: Promise<void> | undefined;
  /** 转移期间来过 reconcile，或转移本身需要后续复查 */
  recheck: boolean;
  /** 已因依赖未满足告警过（INV-5：只警告一次） */
  warned: boolean;
  /** 本纪元内曾经开始过安装。区分「一直没轮到」与「装过又退回等待」 */
  everInstalled: boolean;
  /** 最近一次扫描判定的缺失依赖；供 {@link PluginDependencyScheduler.reportUnsatisfied} 列举 */
  missing: readonly AiaoRxPluginDependency[];
}

/** 一次目标解析的结果。 */
interface DependencyTarget {
  satisfied: boolean;
  deps: readonly object[];
  missing: readonly AiaoRxPluginDependency[];
}

/** 逐元素引用比较两个纪元元组。 */
const epochEquals = (a: readonly object[], b: readonly object[]): boolean =>
  a.length === b.length && a.every((instance, index) => Object.is(instance, b[index]));

/**
 * 依赖调度器：插件激活状态的唯一持有者。
 *
 * @remarks
 * 解决的是一个具体的死锁：`AiaoRx.connect()` 要等插件安装完，而插件要等适配器建好表——
 * 插件自己去等就变成等自己。调度器把「等依赖」从插件侧搬到宿主侧，插件只声明
 * {@link IAiaoRxPlugin.inject}，什么时候装由这里决定。
 *
 * 三条不变量决定了实现形状：
 * - **纪元是身份不是布尔位**：依赖按实例引用记账，同名新实例算一次纪元变化（INV-3）
 * - **只等已经开始的安装**：依赖未满足的插件从不进入 `installing`，因此
 *   {@link PluginDependencyScheduler.startedInstalls} 不会返回它，`connect()` 不会挂起（INV-4）
 * - **不自动重试**：同一纪元内失败就是失败，重试只发生在纪元真的变了的时候（INV-6）
 *
 * 并发模型是「单飞 + 最新目标胜出」：每个插件最多有一件在飞的异步转移，期间到来的
 * reconcile 只置复查位；转移落地后直接对齐**当前**目标，中间纪元一律不启动。
 *
 * 插件间依赖（`plugin:*`）由宿主解析成**提供方实例**后喂进来，调度器因此不认识任何名字：
 * 「谁依赖我」靠 `deps` 里的引用反查即可，拆卸时据此按逆拓扑序先释放依赖方（INV-7）。
 * 依赖缺失的插件停在 `waiting`，由宿主经 {@link PluginDependencyScheduler.reportUnsatisfied}
 * 点名一次，而不是静默消失。
 */
export class PluginDependencyScheduler {
  readonly #host: PluginSchedulerHost;
  /** 插入序即安装序，与 US-014 的逆插入序拆卸严格对称。 */
  readonly #activations = new Map<IAiaoRxPlugin, PluginActivation>();
  /** 扫描中标记：转移里同步回调进来的 reconcile 只置脏位，不递归。 */
  #scanning = false;
  #dirty = false;
  /**
   * 宿主停机纪元，{@link PluginDependencyScheduler.reset} 推进它。
   *
   * @remarks
   * `reset()` 就地复用激活记录与插件实例，新纪元里 provider 还是同一个对象。转移在 `await`
   * 之后只按引用找人，就会把新纪元的依赖方当成自己要拆的对象，或把新纪元的状态写回旧值。
   * 每件转移发起时记下纪元，每个 `await` 落地后先比对，不符就整件作废、一个字段都不碰。
   */
  #generation = 0;

  constructor(host: PluginSchedulerHost) {
    this.#host = host;
  }

  /**
   * 登记一个插件。重复登记是空操作——同一个实例不会被装两次。
   *
   * @param plugin - 插件实例
   */
  register(plugin: IAiaoRxPlugin): void {
    if (this.#activations.has(plugin)) return;
    this.#activations.set(plugin, {
      state: 'registered',
      deps: EMPTY_EPOCH,
      releasing: EMPTY_EPOCH,
      scope: undefined,
      installPromise: undefined,
      inFlight: undefined,
      recheck: false,
      warned: false,
      everInstalled: false,
      missing: EMPTY_MISSING
    });
  }

  /**
   * 按当前依赖状态对齐一遍全部插件。**同步**执行一趟扫描。
   *
   * @remarks
   * 同步是硬要求：`connect()` 紧接着要靠 {@link PluginDependencyScheduler.startedInstalls}
   * 拿到本轮真正开工的安装，扫描要是推到微任务里，那张表在读的时候还是空的。
   * 需要 `await` 的转移（释放作用域、跑 `install()`）只在这里**发起**，不阻塞扫描。
   *
   * 一次调用只扫一趟：多个依赖同时就绪时宿主调一次即可，不会退化成每个依赖一趟。
   */
  reconcile(): void {
    if (this.#scanning) {
      this.#dirty = true;
      return;
    }
    this.#scanning = true;
    try {
      do {
        this.#dirty = false;
        for (const [plugin, activation] of this.#activations) this.#reconcileOne(plugin, activation);
      } while (this.#dirty);
    } finally {
      this.#scanning = false;
    }
  }

  /**
   * 等到没有在飞的转移为止。
   *
   * @returns 调度静止时 resolve；**不**因安装失败而 reject
   *
   * @remarks
   * 安装失败经 {@link PluginDependencyScheduler.startedInstalls} 传播，不从这里出去：
   * 断连路径（INV-7，释放必须早于 `adapter.disconnect()`）同样要 `await` 它，
   * 那条路上没有人该被一个安装错误打断。
   */
  async settle(): Promise<void> {
    // 循环而非一次 allSettled：转移落地后可能立刻发起下一次（释放 → 重装），
    // 「最新纪元胜出」意味着静止点要靠反复确认，不能只看第一批。
    for (;;) {
      const pending = Array.from(this.#activations.values(), activation => activation.inFlight).filter(
        (task): task is Promise<void> => task !== undefined
      );
      if (pending.length === 0) return;
      await Promise.allSettled(pending);
    }
  }

  /**
   * 已经**开始过**安装的插件的安装 Promise。
   *
   * @returns 安装 Promise 列表，含已失败的那些
   *
   * @remarks
   * 依赖未满足的插件从不进入这张表（INV-4 / AC#3）——这正是 `connect('local')` 遇上
   * `inject: ['adapter:remote']` 的插件时不会挂起的原因。
   *
   * 失败的插件**保留**在表里：`install()` 没有幂等契约，重跑会在半成品上再来一遍，
   * 第二次的报错还会盖掉第一次的真实原因。宁可让每次 `connect()` 都用同一个错误明确失败。
   * 解锁点有二：依赖纪元变化（此时是一次合法的重装），或
   * {@link PluginDependencyScheduler.reset}（宿主停机）。
   */
  startedInstalls(): readonly Promise<void>[] {
    return Array.from(this.#activations.values(), activation => activation.installPromise).filter(
      (task): task is Promise<void> => task !== undefined
    );
  }

  /**
   * 查询插件的激活状态。
   *
   * @param plugin - 插件实例
   * @returns 已登记时返回状态，未登记返回 `undefined`
   */
  activationState(plugin: IAiaoRxPlugin): PluginActivationState | undefined {
    return this.#activations.get(plugin)?.state;
  }

  /**
   * 本纪元内是否**发起过**该插件的安装。
   *
   * @param plugin - 插件实例
   * @returns 发起过返回 `true`；从未开工、或未登记，返回 `false`
   *
   * @remarks
   * 判据是「发起过」而不是「装成了」：`install()` 抛在半路的插件同样可能已经建起一半状态，
   * 它的拆卸照样要跑。宿主用它给 legacy 插件的 `destroy()` 配对 —— 依赖始终没就绪、
   * 从未 `install()` 过的插件不该在停机时挨一次无配对的 `destroy()`。
   *
   * 装过之后又因依赖失效退回等待的插件仍然算数：作用域虽已释放，legacy 插件的
   * `destroy()` 只在停机时调用一次，这里返回 `false` 会让它整个丢掉。
   */
  everInstalled(plugin: IAiaoRxPlugin): boolean {
    return this.#activations.get(plugin)?.everInstalled === true;
  }

  /**
   * 对本纪元内始终没能开工的插件各告警一次（INV-5 / AC#11）。
   *
   * @remarks
   * 告警**不能**放在 reconcile 里：扫描到「依赖还没就绪」是引导过程中的常态——`init()`
   * 登记插件的那一刻适配器一条都还没连上，此时喊「装不上」对每个正常启动的应用都是误报。
   * 判定「装不上」需要的信息扫描本身没有：只有宿主知道依赖来源是否已经全部尘埃落定。
   * 因此由宿主在合适的时机（至少有一个适配器完成引导之后）显式调用。
   *
   * 只有「本纪元内从未开始过安装」的等待者会被点名。装过又因适配器断开退回等待是正常
   * 纪元行为，重复告警只是噪音；重复调用本方法也不会让同一个插件喊第二遍，直到
   * {@link PluginDependencyScheduler.reset} 开启新的纪元。
   */
  reportUnsatisfied(): void {
    for (const [plugin, activation] of this.#activations) {
      if (activation.state !== 'waiting' || activation.everInstalled || activation.warned) continue;
      activation.warned = true;
      console.warn(
        `[AiaoRX] Plugin '${plugin.name}' is not installed: unsatisfied dependencies [${activation.missing.join(', ')}]`
      );
    }
  }

  /**
   * 把全部插件复位到 `registered`，丢弃安装记录与告警记录。
   *
   * @remarks
   * 供宿主停机时调用。作用域不在这里释放——那由宿主的逆序拆卸与连接纪元总闸负责，
   * 此处再释放一遍只会把拆卸顺序搅乱。仍在飞的旧转移随纪元推进一起作废：它们落地时
   * 不再释放作用域、不再改写记录。
   */
  reset(): void {
    this.#generation += 1;
    for (const activation of this.#activations.values()) {
      activation.state = 'registered';
      activation.deps = EMPTY_EPOCH;
      activation.releasing = EMPTY_EPOCH;
      activation.scope = undefined;
      activation.installPromise = undefined;
      activation.inFlight = undefined;
      activation.recheck = false;
      activation.warned = false;
      activation.everInstalled = false;
      activation.missing = EMPTY_MISSING;
    }
  }

  /** 单个插件的状态转移。分支全部早返回，避免嵌套。 */
  #reconcileOne(plugin: IAiaoRxPlugin, activation: PluginActivation): void {
    // 在飞的转移不打断：它落地后会自己对齐当时的最新目标（AC#8，中间纪元不启动）
    if (activation.inFlight !== undefined) {
      activation.recheck = true;
      return;
    }
    const target = this.#resolveTarget(plugin);
    if (!target.satisfied) {
      this.#toWaiting(plugin, activation, target.missing);
      return;
    }
    // active 且纪元未变 = 无事可做；纪元变了要先释放旧作用域再以新实例重装（AC#5 / AC#6）
    if (activation.state === 'active') {
      if (epochEquals(activation.deps, target.deps)) return;
      this.#release(plugin, activation);
      return;
    }
    // 同一纪元内失败不自动重试（INV-6 / D5）；纪元变了才恰好重试一次（AC#9）
    if (activation.state === 'failed' && epochEquals(activation.deps, target.deps)) return;
    this.#startInstall(plugin, activation, target.deps);
  }

  /** 解析插件的全部依赖。任一未就绪即整体未就绪。 */
  #resolveTarget(plugin: IAiaoRxPlugin): DependencyTarget {
    const declared = plugin.inject;
    if (declared === undefined || declared.length === 0) {
      return { satisfied: true, deps: EMPTY_EPOCH, missing: [] };
    }
    const deps: object[] = [];
    const missing: AiaoRxPluginDependency[] = [];
    for (const dependency of declared) {
      const instance = this.#host.resolveDependency(dependency);
      if (instance === undefined) missing.push(dependency);
      else deps.push(instance);
    }
    return { satisfied: missing.length === 0, deps, missing };
  }

  /** 依赖不满足：已激活的先释放，其余就地转入等待。 */
  #toWaiting(plugin: IAiaoRxPlugin, activation: PluginActivation, missing: readonly AiaoRxPluginDependency[]): void {
    if (activation.state === 'active') {
      this.#release(plugin, activation);
      return;
    }
    activation.missing = missing;
    activation.state = 'waiting';
    activation.deps = EMPTY_EPOCH;
    // 清掉安装记录：依赖纪元已经变了，上一轮的失败不该继续卡住后续 connect()
    activation.installPromise = undefined;
  }

  /** 释放当前作用域并回到等待态，随后复查一次最新目标。 */
  #release(plugin: IAiaoRxPlugin, activation: PluginActivation): void {
    const scope = activation.scope;
    const generation = this.#generation;
    activation.state = 'disposing';
    activation.scope = undefined;
    activation.releasing = activation.deps;
    activation.deps = EMPTY_EPOCH;
    activation.installPromise = undefined;
    this.#startTransition(activation, async () => {
      // 逆拓扑：依赖本插件的那些先释放完，本插件的作用域才撤（INV-7 / AC#13）
      await this.#releaseDependents(plugin, generation);
      // 等待期间宿主停机过：旧作用域已由纪元总闸释放，记录属于新纪元
      if (generation !== this.#generation) return;
      if (scope !== undefined) await this.#host.releaseScope(plugin, scope);
      if (generation !== this.#generation) return;
      activation.releasing = EMPTY_EPOCH;
      activation.state = 'waiting';
      // 释放期间依赖可能已经以新实例回来了，落地后必须重新对齐（AC#8）
      activation.recheck = true;
    });
  }

  /**
   * 递归释放依赖本插件的那些插件，依赖方先于提供方。
   *
   * @param target - 正在释放的插件实例
   *
   * @remarks
   * 反查靠 `deps` 与 `releasing` 里的**实例引用**——`plugin:*` 解析出来的就是提供方实例
   * 本身（INV-3），于是调度器不需要认识任何名字就能回答「谁依赖我」。两个字段都要看：
   * 依赖方一旦进入 `disposing`，绑定关系就搬到了 `releasing`，只看 `deps` 会让它在作用域
   * 真正撤掉之前从图上消失。递归必然终止：依赖成环在安装规划阶段就被拒了（AC#16），
   * 图上不存在回边。
   *
   * 处于 `installing` 的依赖方**不自己释放，但一定要等**：那个作用域的唯一释放点是
   * {@link PluginDependencyScheduler.#applyInstallResult} 的纪元校验（本插件的 `disposing`
   * 已经同步落地，宿主随即把它报成未就绪），在这里插手会让同一个作用域被释放两次。
   * 可是「不由我释放」不等于「不必等它释放完」——不等就意味着 provider 先于仍在安装的
   * consumer 失效，consumer 的安装尾段与 disposer 跑在一份已销毁的依赖上（INV-7）。
   * 所以这里只 `await` 它那件在飞的转移，释放动作仍归它自己。
   *
   * 循环到「没有依赖方还在飞、也没有依赖方还活着」为止：等的那一件落地后，依赖方可能
   * 刚转成 `active`（它的安装先于本插件的 `disposing` 完成），那就轮到下一圈释放它。
   * 必然终止——本插件停在 `disposing`，宿主对 `plugin:*` 的就绪判据是提供方 `active`
   * （US-015 D3），等待期间没有任何依赖方能重新装上来。这条论证只在同一纪元内成立：
   * `reset()` 之后本插件已以新纪元重新 `active`，依赖方拆完会立刻重装，每圈扫描都要先核对纪元。
   *
   * @param generation - 发起这次释放时的停机纪元
   */
  async #releaseDependents(target: IAiaoRxPlugin, generation: number): Promise<void> {
    for (;;) {
      if (generation !== this.#generation) return;
      const pending: Promise<void>[] = [];
      for (const [plugin, activation] of this.#activations) {
        if (!activation.deps.includes(target) && !activation.releasing.includes(target)) continue;
        // 递归发生在 `#release` 内部：依赖方自己的依赖方更早被释放，孙子先于儿子
        if (activation.inFlight === undefined && activation.state === 'active') this.#release(plugin, activation);
        if (activation.inFlight !== undefined) pending.push(activation.inFlight);
      }
      if (pending.length === 0) return;
      await Promise.allSettled(pending);
    }
  }

  /** 建作用域、发起安装，并把结果对齐到落地时的最新目标。 */
  #startInstall(plugin: IAiaoRxPlugin, activation: PluginActivation, deps: readonly object[]): void {
    const scope = this.#host.createScope(plugin);
    // 状态先落地再发起安装：`install()` 的同步段可能回调 `use()` → `reconcile()`，
    // 那一趟扫描必须已经看得见本插件正在安装
    activation.state = 'installing';
    activation.scope = scope;
    activation.deps = deps;
    activation.everInstalled = true;
    activation.missing = EMPTY_MISSING;
    const install = this.#host.runInstall(plugin, scope);
    // 预挂一次空 catch：安装 Promise 可能无人 await（依赖未满足的适配器先断开时），
    // 不挂会变成 unhandled rejection
    void install.then(
      () => undefined,
      () => undefined
    );
    activation.installPromise = install;
    const generation = this.#generation;
    this.#startTransition(activation, async () => {
      const failure = await install.then(
        () => undefined,
        (error: unknown) => ({ error })
      );
      await this.#applyInstallResult(plugin, activation, { scope, generation }, failure);
    });
  }

  /**
   * 安装落地。
   *
   * @remarks
   * 先验纪元再看成败：`install()` 挂起期间依赖可能已经断开，那一轮的**成功**结果同样必须
   * 丢弃（AC#7）——它登记的东西绑在一条已经没用的连接上。此时插件不进入 `active`，
   * 已登记的作用域恰好释放一次。
   *
   * `active` 边界的通知挂在这里：只有跨越 `active` 的那一步需要唤醒依赖方，
   * `waiting → installing` 之类的中间转移不触发任何扫描。
   *
   * @param install - 这次安装的作用域与发起时的停机纪元
   */
  async #applyInstallResult(
    plugin: IAiaoRxPlugin,
    activation: PluginActivation,
    install: { readonly scope: LifecycleScope; readonly generation: number },
    failure: { readonly error: unknown } | undefined
  ): Promise<void> {
    const { scope, generation } = install;
    // 记录里已经不是手里这一个作用域 = 本次安装所属的纪元整个作废了（宿主 reset 过，
    // 而且可能已经开始了更晚的一次安装）。此时连结果都不该落地：写回去会把新纪元的
    // `active` 改成旧纪元的 `failed`。旧作用域由宿主的纪元总闸释放，不归这里。
    if (activation.scope !== scope) return;
    const target = this.#resolveTarget(plugin);
    if (!target.satisfied || !epochEquals(activation.deps, target.deps)) {
      activation.state = 'disposing';
      activation.scope = undefined;
      // 与 `#release` 同一条理由：作用域还没撤完，反查就还得找得到本插件（INV-7）
      activation.releasing = activation.deps;
      activation.deps = EMPTY_EPOCH;
      activation.installPromise = undefined;
      await this.#host.releaseScope(plugin, scope);
      // 释放期间宿主停机复位过：记录已属于新纪元，不能再改回等待
      if (generation !== this.#generation) return;
      activation.releasing = EMPTY_EPOCH;
      activation.state = 'waiting';
      activation.recheck = true;
      return;
    }
    if (failure === undefined) {
      activation.state = 'active';
      // 跨越 active 边界：`plugin:*` 的就绪判据就是这一刻（D3），等着本插件的那些要被唤醒。
      // 只在确有等待者时复查，免得给「没人依赖我」这个常见情形白扫一趟。
      activation.recheck = this.#hasWaiters(activation);
      return;
    }
    // 失败绑定当时的依赖纪元（activation.deps 就是它），同纪元内不再重试
    activation.state = 'failed';
    activation.scope = undefined;
    await this.#host.releaseScope(plugin, scope);
  }

  /**
   * 除 `self` 之外是否还有插件停在等待态。
   *
   * @param self - 刚刚落地的那个激活记录
   * @returns 有等待者返回 `true`
   */
  #hasWaiters(self: PluginActivation): boolean {
    for (const activation of this.#activations.values()) {
      if (activation !== self && activation.state === 'waiting') return true;
    }
    return false;
  }

  /**
   * 发起一件在飞的转移。
   *
   * @remarks
   * 转移期间本插件不参与扫描；落地后只在**确有必要**时复查——释放之后要看依赖有没有回来；
   * 安装成功则只在还有插件停在等待态时复查（它们可能正等着本插件进入 `active`），
   * 没有等待者时那一趟扫描不会改变任何状态，纯属浪费。
   *
   * 只有**仍然登记在册**的那一件转移有权改写记录：{@link PluginDependencyScheduler.reset}
   * 之后可能已经开始了更晚的一件，让作废的那件把 `inFlight` 清掉，
   * {@link PluginDependencyScheduler.settle} 会在新安装还跑着的时候提前放行。
   */
  #startTransition(activation: PluginActivation, work: () => Promise<void>): void {
    const task: Promise<void> = work()
      .catch((error: unknown) => {
        console.error('[AiaoRX] Plugin scheduler transition failed:', error);
      })
      .then(() => {
        if (activation.inFlight !== task) return;
        activation.inFlight = undefined;
        if (!activation.recheck) return;
        activation.recheck = false;
        this.reconcile();
      });
    activation.inFlight = task;
  }
}
