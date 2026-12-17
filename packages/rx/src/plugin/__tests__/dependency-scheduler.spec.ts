/**
 * 依赖调度器的纪元语义（US-015 AC#6 / AC#7～#9 与强制并发测试 5、6）。
 *
 * 为什么在这一层测而不是经 `AiaoRx`：
 * - **AC#6**（适配器换成同名新实例、中途从未变为空）没有任何公开 API 能驱动 ——
 *   `AiaoRx.connect()` 走的是「断开 → 重连」，中途一定为空，恰好绕开了这条不变量。
 *   只有喂一个假宿主，才能把「名字没变、引用变了」这一种纪元变化单独摆出来。
 * - **扫描趟数**（强制测试 5）要数的是 `resolveDependency` 的调用次数；宿主侧还有
 *   引导链、迁移、建表在同一条路径上，数出来的东西不再是调度器的行为。
 */
import { LifecycleScope } from '@aiao/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiaoRxPluginDependency, IAiaoRxPlugin } from '../../rx-plugin.js';
import { PluginDependencyScheduler, type PluginSchedulerHost } from '../dependency-scheduler.js';

/** 一个可外部结算的 Promise，用来把「安装挂起」这一刻钉住。 */
interface Deferred {
  readonly promise: Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** 假宿主：依赖表可任意替换实例，全部动作记进 `log`。 */
interface FakeHost extends PluginSchedulerHost {
  /** 依赖键 → 当前实例引用。直接改这张表即可制造纪元变化 */
  readonly instances: Map<AiaoRxPluginDependency, object>;
  /** `install` / `release` 的时序流水 */
  readonly log: string[];
  /** 每次安装拿到的作用域，按发生序 */
  readonly scopes: LifecycleScope[];
  /** `resolveDependency` 的累计调用次数 —— 扫描趟数的观测口 */
  resolveCalls: number;
  /** 插件名 → 提供方实例，喂给 `plugin:*` 的解析 */
  readonly providers: Map<string, IAiaoRxPlugin>;
  /** 由 `beforeEach` 回填：`plugin:*` 的就绪判据要查提供方的激活状态 */
  scheduler?: PluginDependencyScheduler;
}

function createHost(): FakeHost {
  const instances = new Map<AiaoRxPluginDependency, object>();
  const providers = new Map<string, IAiaoRxPlugin>();
  const log: string[] = [];
  const scopes: LifecycleScope[] = [];
  const host: FakeHost = {
    instances,
    providers,
    log,
    scopes,
    resolveCalls: 0,
    resolveDependency(dependency) {
      host.resolveCalls += 1;
      if (dependency === 'adapter:local' || dependency === 'adapter:remote') return instances.get(dependency);
      // D3：`plugin:*` 的就绪是「提供方已进入 active」，不是「登记过」。判据放在宿主侧而不是
      // 调度器里，与真 `AiaoRx` 一致——调度器不认识名字，只按实例引用记账（INV-3）。
      const provider = providers.get(dependency.slice('plugin:'.length));
      if (provider === undefined) return undefined;
      return host.scheduler?.activationState(provider) === 'active' ? provider : undefined;
    },
    createScope(plugin) {
      const scope = new LifecycleScope(`plugin:${plugin.name}`);
      scopes.push(scope);
      return scope;
    },
    async releaseScope(plugin, scope) {
      log.push(`release:${plugin.name}`);
      await scope.dispose();
    },
    async runInstall(plugin, scope) {
      log.push(`install:${plugin.name}`);
      await plugin.install(scope);
    }
  };
  return host;
}

/** 测试插件：记录每次 `install()` 看到的作用域，安装体可注入。 */
class TestPlugin implements IAiaoRxPlugin {
  #body?: (scope: LifecycleScope) => void | Promise<void>;

  readonly lifecycle = 'scoped' as const;
  readonly name: Uncapitalize<string>;
  readonly inject?: readonly AiaoRxPluginDependency[];
  /** 历次安装拿到的作用域 */
  readonly seenScopes: LifecycleScope[] = [];

  constructor(
    name: Uncapitalize<string>,
    inject?: readonly AiaoRxPluginDependency[],
    body?: (scope: LifecycleScope) => void | Promise<void>
  ) {
    this.name = name;
    this.inject = inject;
    this.#body = body;
  }

  install(scope: LifecycleScope): void | Promise<void> {
    this.seenScopes.push(scope);
    return this.#body?.(scope);
  }

  /** 换掉安装体，用于「第二次安装换个行为」的用例。 */
  setBody(body?: (scope: LifecycleScope) => void | Promise<void>): void {
    this.#body = body;
  }
}

const LOCAL = 'adapter:local';
const REMOTE = 'adapter:remote';

let host: FakeHost;
let scheduler: PluginDependencyScheduler;

beforeEach(() => {
  host = createHost();
  scheduler = new PluginDependencyScheduler(host);
  host.scheduler = scheduler;
  vi.restoreAllMocks();
});

/** 登记插件并把它登进名字表，供 `plugin:*` 解析。 */
function provide(plugin: TestPlugin): TestPlugin {
  host.providers.set(plugin.name, plugin);
  return plugin;
}

/** 登记 + 对齐 + 等静止，测试里最常用的三连。 */
async function settleWith(...plugins: IAiaoRxPlugin[]): Promise<void> {
  for (const plugin of plugins) scheduler.register(plugin);
  scheduler.reconcile();
  await scheduler.settle();
}

/** 排空微任务队列：断言「此刻还没轮到谁」时要先让在飞的转移跑到挂起点。 */
async function flush(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe('纪元身份（INV-3 / AC#6）', () => {
  it('AC#6 同名适配器换成新实例、中途从未变为空，仍算一次纪元变化', async () => {
    const first = { id: 'adapter-1' };
    const second = { id: 'adapter-2' };
    host.instances.set(LOCAL, first);
    const plugin = new TestPlugin('epochPlugin', [LOCAL]);

    await settleWith(plugin);
    expect(scheduler.activationState(plugin)).toBe('active');
    const firstScope = plugin.seenScopes[0];

    // 关键：直接换引用，中间一刻都没有 undefined —— 只看名字或布尔位的实现在这里完全静止
    host.instances.set(LOCAL, second);
    scheduler.reconcile();
    await scheduler.settle();

    expect(scheduler.activationState(plugin)).toBe('active');
    expect(host.log).toEqual(['install:epochPlugin', 'release:epochPlugin', 'install:epochPlugin']);
    // 全新的子作用域，旧的已释放：重装不能复用上一纪元的作用域
    expect(plugin.seenScopes).toHaveLength(2);
    expect(plugin.seenScopes[1]).not.toBe(firstScope);
    expect(firstScope.state).toBe('disposed');
    expect(plugin.seenScopes[1].state).toBe('active');
  });

  it('实例引用不变时反复 reconcile 不重装', async () => {
    host.instances.set(LOCAL, { id: 'adapter-1' });
    const plugin = new TestPlugin('stablePlugin', [LOCAL]);

    await settleWith(plugin);
    scheduler.reconcile();
    scheduler.reconcile();
    await scheduler.settle();

    expect(host.log).toEqual(['install:stablePlugin']);
  });
});

describe('扫描趟数（强制并发测试 5、6）', () => {
  it('多依赖同时就绪时只扫一趟：resolveDependency 恰好每个依赖一次', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    host.instances.set(REMOTE, { id: 'remote' });
    const plugin = new TestPlugin('multiDep', [LOCAL, REMOTE]);
    scheduler.register(plugin);

    host.resolveCalls = 0;
    scheduler.reconcile();

    // 一趟扫描 = 每个依赖解析一次。退化成「每个依赖各触发一趟」时这里会是 4
    expect(host.resolveCalls).toBe(2);
    await scheduler.settle();
    expect(scheduler.activationState(plugin)).toBe('active');
  });

  it('非 active 的状态转移不触发额外扫描', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    const gate = deferred();
    const slow = new TestPlugin('slowPlugin', [LOCAL], () => gate.promise);
    // 依赖永不满足的旁观者：它每被扫一次就多一次 resolveDependency
    const bystander = new TestPlugin('bystander', [REMOTE]);
    scheduler.register(slow);
    scheduler.register(bystander);

    scheduler.reconcile();
    expect(scheduler.activationState(slow)).toBe('installing');
    const afterFirstScan = host.resolveCalls;

    // slow 停在 installing（非 active）。让微任务充分推进，期间不该有任何新扫描
    await Promise.resolve();
    await Promise.resolve();
    expect(host.resolveCalls).toBe(afterFirstScan);
    expect(scheduler.activationState(bystander)).toBe('waiting');

    gate.resolve();
    await scheduler.settle();
    expect(scheduler.activationState(slow)).toBe('active');
  });
});

describe('依赖未满足（INV-4 / INV-5）', () => {
  it('AC#3 未满足的插件不进入 startedInstalls，不产生作用域', async () => {
    const ready = new TestPlugin('readyPlugin');
    const blocked = new TestPlugin('blockedPlugin', [REMOTE]);

    await settleWith(ready, blocked);

    expect(scheduler.activationState(ready)).toBe('active');
    expect(scheduler.activationState(blocked)).toBe('waiting');
    expect(scheduler.startedInstalls()).toHaveLength(1);
    expect(host.scopes).toHaveLength(1);
    expect(blocked.seenScopes).toHaveLength(0);
  });

  it('AC#11 未满足只告警一次，且列出缺失项', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const blocked = new TestPlugin('blockedPlugin', [LOCAL, REMOTE]);

    await settleWith(blocked);
    scheduler.reportUnsatisfied();
    scheduler.reconcile();
    await scheduler.settle();
    scheduler.reportUnsatisfied();
    // 只满足其中一个，仍然不满足整体：也不该再喊第二遍
    host.instances.set(LOCAL, { id: 'local' });
    scheduler.reconcile();
    await scheduler.settle();
    scheduler.reportUnsatisfied();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('blockedPlugin');
    expect(warn.mock.calls[0][0]).toContain('adapter:local');
    expect(warn.mock.calls[0][0]).toContain('adapter:remote');
  });

  it('reconcile() 自己不告警：等不等得到依赖，扫描的那一刻还不知道', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const blocked = new TestPlugin('blockedPlugin', [LOCAL]);

    await settleWith(blocked);

    // 宿主的引导链可能就在下一行把 LOCAL 填上——这一刻喊「装不上」是误报
    expect(warn).not.toHaveBeenCalled();
    host.instances.set(LOCAL, { id: 'local' });
    scheduler.reconcile();
    await scheduler.settle();
    scheduler.reportUnsatisfied();

    expect(scheduler.activationState(blocked)).toBe('active');
    expect(warn).not.toHaveBeenCalled();
  });

  it('装过又因依赖失效退回等待的插件不告警：那是正常纪元行为', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    host.instances.set(REMOTE, { id: 'remote' });
    const plugin = new TestPlugin('remoteDep', [REMOTE]);

    await settleWith(plugin);
    host.instances.delete(REMOTE);
    scheduler.reconcile();
    await scheduler.settle();
    scheduler.reportUnsatisfied();

    expect(scheduler.activationState(plugin)).toBe('waiting');
    expect(warn).not.toHaveBeenCalled();
  });

  it('reset() 之后重新计一个纪元：仍然装不上时再告警一次', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const blocked = new TestPlugin('blockedPlugin', [REMOTE]);

    await settleWith(blocked);
    scheduler.reportUnsatisfied();
    scheduler.reset();
    scheduler.reconcile();
    await scheduler.settle();
    scheduler.reportUnsatisfied();

    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('AC#4 依赖消失时释放作用域并回到等待，插件记录保留', async () => {
    host.instances.set(REMOTE, { id: 'remote' });
    const plugin = new TestPlugin('remoteDep', [REMOTE]);

    await settleWith(plugin);
    const scope = plugin.seenScopes[0];

    host.instances.delete(REMOTE);
    scheduler.reconcile();
    await scheduler.settle();

    expect(scheduler.activationState(plugin)).toBe('waiting');
    expect(scope.state).toBe('disposed');
    expect(host.log).toEqual(['install:remoteDep', 'release:remoteDep']);
    expect(scheduler.startedInstalls()).toHaveLength(0);
  });
});

describe('并发（强制测试 1～4）', () => {
  it('并发测试 1：install 挂起期间依赖断开，成功结果被丢弃且不进入 active', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    const gate = deferred();
    const plugin = new TestPlugin('slowInstall', [LOCAL], scope => {
      scope.acquire(() => () => undefined, 'slow:entry');
      return gate.promise;
    });

    scheduler.register(plugin);
    scheduler.reconcile();
    expect(scheduler.activationState(plugin)).toBe('installing');

    // install 还挂着的时候依赖没了
    host.instances.delete(LOCAL);
    scheduler.reconcile();
    // 单飞：在飞的转移不被打断，此刻仍是 installing
    expect(scheduler.activationState(plugin)).toBe('installing');

    gate.resolve();
    await scheduler.settle();

    expect(scheduler.activationState(plugin)).toBe('waiting');
    expect(plugin.seenScopes[0].state).toBe('disposed');
    // 恰好释放一次
    expect(host.log.filter(entry => entry === 'release:slowInstall')).toHaveLength(1);
    expect(scheduler.startedInstalls()).toHaveLength(0);
  });

  it('并发测试 2：disposing 期间依赖以新实例回来，只装最新纪元', async () => {
    const first = { id: 'local-1' };
    const second = { id: 'local-2' };
    host.instances.set(LOCAL, first);
    const releaseGate = deferred();
    const plugin = new TestPlugin('reentrant', [LOCAL]);

    await settleWith(plugin);

    // 把释放钉住，制造一个可观察的 disposing 窗口
    const originalRelease = host.releaseScope.bind(host);
    host.releaseScope = async (target, scope) => {
      await releaseGate.promise;
      await originalRelease(target, scope);
    };

    host.instances.delete(LOCAL);
    scheduler.reconcile();
    expect(scheduler.activationState(plugin)).toBe('disposing');

    // disposing 期间依赖以**新实例**回来，中间还闪过一次别的实例
    host.instances.set(LOCAL, { id: 'local-interim' });
    scheduler.reconcile();
    host.instances.set(LOCAL, second);
    scheduler.reconcile();

    releaseGate.resolve();
    await scheduler.settle();

    expect(scheduler.activationState(plugin)).toBe('active');
    // 旧 dispose 只跑一次；中间纪元不启动，只有第一次和最新那次安装
    expect(host.log).toEqual(['install:reentrant', 'release:reentrant', 'install:reentrant']);
    expect(plugin.seenScopes).toHaveLength(2);
  });

  it('并发测试 3：同纪元内失败不自动重试，纪元变化后恰好重试一次', async () => {
    const first = { id: 'local-1' };
    host.instances.set(LOCAL, first);
    const failure = new Error('install boom');
    const plugin = new TestPlugin('flaky', [LOCAL], () => Promise.reject(failure));

    await settleWith(plugin);
    expect(scheduler.activationState(plugin)).toBe('failed');
    await expect(scheduler.startedInstalls()[0]).rejects.toBe(failure);

    // 依赖不变：反复 reconcile 都不该重装（INV-6 / D5）
    scheduler.reconcile();
    scheduler.reconcile();
    await scheduler.settle();
    expect(host.log.filter(entry => entry === 'install:flaky')).toHaveLength(1);

    // 纪元变化：恰好重试一次
    plugin.setBody(undefined);
    host.instances.set(LOCAL, { id: 'local-2' });
    scheduler.reconcile();
    await scheduler.settle();

    expect(scheduler.activationState(plugin)).toBe('active');
    expect(host.log.filter(entry => entry === 'install:flaky')).toHaveLength(2);
    expect(scheduler.startedInstalls()).toHaveLength(1);
  });

  it('并发测试 4：反复 disconnect / connect 幂等，作用域一一对应', async () => {
    const plugin = new TestPlugin('cyclic', [LOCAL]);
    scheduler.register(plugin);

    for (let round = 0; round < 3; round += 1) {
      host.instances.set(LOCAL, { id: `local-${round}` });
      scheduler.reconcile();
      await scheduler.settle();
      expect(scheduler.activationState(plugin)).toBe('active');

      host.instances.delete(LOCAL);
      scheduler.reconcile();
      await scheduler.settle();
      expect(scheduler.activationState(plugin)).toBe('waiting');
    }

    expect(host.log).toEqual(Array.from({ length: 3 }, () => ['install:cyclic', 'release:cyclic']).flat());
    // 每一轮一个全新作用域，且全部已释放
    expect(plugin.seenScopes).toHaveLength(3);
    expect(new Set(plugin.seenScopes).size).toBe(3);
    expect(plugin.seenScopes.every(scope => scope.state === 'disposed')).toBe(true);
  });
});

describe('插件间依赖（阶段 B：AC#13）', () => {
  it('提供方进入 active 之前依赖方不开工，之后被唤醒（D3 / INV-2）', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    const gate = deferred();
    const search = provide(new TestPlugin('search', [LOCAL], () => gate.promise));
    const consumer = new TestPlugin('consumer', ['plugin:search']);

    for (const plugin of [search, consumer]) scheduler.register(plugin);
    scheduler.reconcile();

    // search 还挂在 install() 里 —— 「已登记」不算就绪，consumer 必须等
    expect(scheduler.activationState(search)).toBe('installing');
    expect(scheduler.activationState(consumer)).toBe('waiting');
    expect(host.log).toEqual(['install:search']);

    gate.resolve();
    await scheduler.settle();

    expect(scheduler.activationState(consumer)).toBe('active');
    expect(host.log).toEqual(['install:search', 'install:consumer']);
  });

  it('依赖方的纪元身份就是提供方实例本身（INV-3）', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    const search = provide(new TestPlugin('search', [LOCAL]));
    const consumer = new TestPlugin('consumer', ['plugin:search']);

    await settleWith(search, consumer);

    // search 因适配器换实例而重装 → consumer 的依赖引用没变，不该跟着重装第二遍以上
    host.instances.set(LOCAL, { id: 'local-2' });
    scheduler.reconcile();
    await scheduler.settle();

    expect(scheduler.activationState(consumer)).toBe('active');
    expect(host.log).toEqual([
      'install:search',
      'install:consumer',
      'release:consumer',
      'release:search',
      'install:search',
      'install:consumer'
    ]);
  });

  it('释放按逆拓扑序：依赖方先于提供方（INV-7）', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    const search = provide(new TestPlugin('search', [LOCAL]));
    const consumer = new TestPlugin('consumer', ['plugin:search']);

    await settleWith(search, consumer);
    expect(host.log).toEqual(['install:search', 'install:consumer']);

    host.instances.delete(LOCAL);
    scheduler.reconcile();
    await scheduler.settle();

    // 反过来（先 release:search）意味着 consumer 还活着的时候它依赖的东西已经没了
    expect(host.log).toEqual(['install:search', 'install:consumer', 'release:consumer', 'release:search']);
    expect(scheduler.activationState(consumer)).toBe('waiting');
    expect(scheduler.activationState(search)).toBe('waiting');
  });

  it('三级链 a → b → c 的释放序为 a、b、c（递归到孙子）', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    const c = provide(new TestPlugin('c', [LOCAL]));
    const b = provide(new TestPlugin('b', ['plugin:c']));
    const a = new TestPlugin('a', ['plugin:b']);

    await settleWith(c, b, a);
    expect(host.log).toEqual(['install:c', 'install:b', 'install:a']);

    host.instances.delete(LOCAL);
    scheduler.reconcile();
    await scheduler.settle();

    expect(host.log.slice(3)).toEqual(['release:a', 'release:b', 'release:c']);
  });

  it('依赖方还在 install() 里时，提供方必须等它释放完才撤（INV-7 的竞态形态）', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    const gate = deferred();
    const search = provide(new TestPlugin('search', [LOCAL]));
    const consumer = new TestPlugin('consumer', ['plugin:search'], () => gate.promise);

    await settleWith(search);
    scheduler.register(consumer);
    // `#startInstall` 同步落状态：这一行之后 consumer 一定挂在 gate 上
    scheduler.reconcile();
    expect(scheduler.activationState(consumer)).toBe('installing');

    host.instances.delete(LOCAL);
    scheduler.reconcile();

    // 竞态的要害在这一刻：跳过 installing 的依赖方，provider 的作用域此时就撤了，
    // consumer 的安装尾段与 disposer 于是跑在一份已销毁的依赖上
    expect(scheduler.activationState(search)).toBe('disposing');
    expect(host.log).toEqual(['install:search', 'install:consumer']);

    gate.resolve();
    await scheduler.settle();

    // 各释放一次，且依赖方在前
    expect(host.log).toEqual(['install:search', 'install:consumer', 'release:consumer', 'release:search']);
    expect(host.scopes.map(scope => scope.state)).toEqual(['disposed', 'disposed']);
    expect(scheduler.activationState(search)).toBe('waiting');
    expect(scheduler.activationState(consumer)).toBe('waiting');
  });

  it('依赖方先注册、拆卸又是异步的时候，提供方要等它释放完才撤（INV-7 的注册序形态）', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    const gate = deferred();
    const provider = provide(new TestPlugin('provider', [LOCAL]));
    // 两个插件都直连适配器：适配器一走，同一轮扫描里两个都要释放。
    // consumer 先登记 —— 扫描按插入序走，它先进入 disposing，provider 随后才反查依赖方
    const consumer = new TestPlugin('consumer', [LOCAL, 'plugin:provider'], scope => {
      scope.acquire(() => () => gate.promise, 'gate');
    });

    scheduler.register(consumer);
    scheduler.register(provider);
    scheduler.reconcile();
    await scheduler.settle();
    expect(scheduler.activationState(consumer)).toBe('active');
    expect(scheduler.activationState(provider)).toBe('active');

    host.instances.delete(LOCAL);
    scheduler.reconcile();
    await flush();

    // consumer 的作用域卡在 gate 上。反查依据要是随 disposing 一起清空，
    // provider 这一刻就看不见它，自己的作用域会先撤掉
    expect(host.log).toEqual(['install:provider', 'install:consumer', 'release:consumer']);

    gate.resolve();
    await scheduler.settle();

    expect(host.log).toEqual(['install:provider', 'install:consumer', 'release:consumer', 'release:provider']);
    expect(host.scopes.map(scope => scope.state)).toEqual(['disposed', 'disposed']);
  });

  it('依赖方的作用域因纪元作废而释放时，提供方同样要等（INV-7 的作废纪元形态）', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    host.instances.set(REMOTE, { id: 'remote' });
    const installGate = deferred();
    const disposeGate = deferred();
    // provider 挂在另一条适配器上：它的失效要比 consumer 的安装落地更晚，
    // 这样 consumer 的作用域才会由 `#applyInstallResult` 而不是 `#release` 来释放
    const provider = provide(new TestPlugin('provider', [REMOTE]));
    const consumer = new TestPlugin('consumer', [LOCAL, 'plugin:provider'], scope => {
      scope.acquire(() => () => disposeGate.promise, 'gate');
      return installGate.promise;
    });

    scheduler.register(consumer);
    scheduler.register(provider);
    scheduler.reconcile();
    await flush();
    expect(scheduler.activationState(consumer)).toBe('installing');

    // 安装期间依赖没了：这次安装整个作废，作用域由纪元校验释放（AC#7）
    host.instances.delete(LOCAL);
    scheduler.reconcile();
    installGate.resolve();
    await flush();
    expect(scheduler.activationState(consumer)).toBe('disposing');

    // consumer 还卡在 disposeGate 上时，provider 才轮到失效
    host.instances.delete(REMOTE);
    scheduler.reconcile();
    await flush();

    expect(host.log).toEqual(['install:provider', 'install:consumer', 'release:consumer']);

    disposeGate.resolve();
    await scheduler.settle();

    expect(host.log).toEqual(['install:provider', 'install:consumer', 'release:consumer', 'release:provider']);
    expect(host.scopes.map(scope => scope.state)).toEqual(['disposed', 'disposed']);
  });

  it('依赖缺失的插件停在等待态，不产生作用域（AC#15 在调度器这一侧的形态）', async () => {
    const lonely = new TestPlugin('lonely', ['plugin:nonexistent']);

    await settleWith(lonely);

    expect(scheduler.activationState(lonely)).toBe('waiting');
    expect(scheduler.startedInstalls()).toHaveLength(0);
    expect(host.scopes).toHaveLength(0);
  });

  it('active 落地时没有等待者就不复查 —— 不为「没人依赖我」白扫一趟', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    // 失败态的旁观者：它不是 waiting，因此不该把 active 边界的复查勾起来，
    // 但每被扫一趟就多一次 resolveDependency —— 正好当扫描趟数的观测口
    const broken = new TestPlugin('brokenPlugin', [LOCAL], () => Promise.reject(new Error('boom')));
    await settleWith(broken);
    expect(scheduler.activationState(broken)).toBe('failed');

    const solo = new TestPlugin('soloPlugin', [LOCAL]);
    scheduler.register(solo);
    host.resolveCalls = 0;
    scheduler.reconcile();
    const afterFirstScan = host.resolveCalls;
    await scheduler.settle();

    expect(scheduler.activationState(solo)).toBe('active');
    // +1 是 #applyInstallResult 的纪元校验；无条件复查会在这里多出整整一趟扫描
    expect(host.resolveCalls).toBe(afterFirstScan + 1);
  });
});

describe('复位', () => {
  it('reset 把状态与安装记录清空，失败插件因此重新可装', async () => {
    host.instances.set(LOCAL, { id: 'local' });
    const failure = new Error('install boom');
    const plugin = new TestPlugin('resettable', [LOCAL], () => Promise.reject(failure));

    await settleWith(plugin);
    expect(scheduler.activationState(plugin)).toBe('failed');

    scheduler.reset();
    expect(scheduler.activationState(plugin)).toBe('registered');
    expect(scheduler.startedInstalls()).toHaveLength(0);

    plugin.setBody(undefined);
    scheduler.reconcile();
    await scheduler.settle();
    expect(scheduler.activationState(plugin)).toBe('active');
  });

  it('跨 reset 的旧释放任务作废：旧纪元的依赖方安装迟到结算，不拆装新纪元的插件', async () => {
    host.instances.set(LOCAL, { id: 'local-1' });
    const gate = deferred();
    const provider = provide(new TestPlugin('provider', [LOCAL]));
    let consumerInstalls = 0;
    const consumer = new TestPlugin('consumer', ['plugin:provider'], () => {
      consumerInstalls += 1;
      if (consumerInstalls === 1) return gate.promise;
      // 有界：拆装循环全在微任务里，计时器打断不了它；超过上限就让安装挂起，循环停住、断言报红
      if (consumerInstalls > 4) return new Promise<void>(() => undefined);
      return undefined;
    });
    scheduler.register(provider);
    scheduler.register(consumer);
    scheduler.reconcile();
    await flush();
    expect(scheduler.activationState(consumer)).toBe('installing');

    // 依赖断开：provider 进入释放，等着仍在安装的 consumer
    host.instances.delete(LOCAL);
    scheduler.reconcile();
    await flush();
    expect(scheduler.activationState(provider)).toBe('disposing');

    // 宿主停机：纪元总闸释放全部作用域，再复位调度记录；随后同一批插件实例以新适配器装上
    await Promise.all(host.scopes.map(scope => scope.dispose()));
    scheduler.reset();
    host.instances.set(LOCAL, { id: 'local-2' });
    scheduler.reconcile();
    await scheduler.settle();
    expect(scheduler.activationState(provider)).toBe('active');
    expect(scheduler.activationState(consumer)).toBe('active');
    const logAfterReconnect = [...host.log];

    gate.resolve();
    for (let round = 0; round < 5; round += 1) await flush();

    expect(consumerInstalls).toBe(2);
    expect(host.log).toEqual(logAfterReconnect);
    expect(scheduler.activationState(provider)).toBe('active');
    expect(scheduler.activationState(consumer)).toBe('active');
  });

  it('跨 reset 的旧安装作废纪元后释放作用域期间，不把新纪元的状态改回等待', async () => {
    host.instances.set(LOCAL, { id: 'local-1' });
    const installGate = deferred();
    const disposeGate = deferred();
    let installs = 0;
    const plugin = new TestPlugin('lateRelease', [LOCAL], scope => {
      installs += 1;
      if (installs > 1) return undefined;
      scope.acquire(() => () => disposeGate.promise, 'gate');
      return installGate.promise;
    });
    scheduler.register(plugin);
    scheduler.reconcile();
    await flush();
    expect(scheduler.activationState(plugin)).toBe('installing');

    // 安装挂起期间依赖换了实例：这次安装作废，作用域由纪元校验释放，卡在 disposeGate 上
    host.instances.set(LOCAL, { id: 'local-2' });
    installGate.resolve();
    await flush();
    expect(scheduler.activationState(plugin)).toBe('disposing');

    // 释放还没落地，宿主就停机复位、以新适配器装上了新纪元
    scheduler.reset();
    host.instances.set(LOCAL, { id: 'local-3' });
    scheduler.reconcile();
    await scheduler.settle();
    expect(scheduler.activationState(plugin)).toBe('active');

    disposeGate.resolve();
    for (let round = 0; round < 5; round += 1) await flush();

    expect(installs).toBe(2);
    expect(scheduler.activationState(plugin)).toBe('active');
  });
});
