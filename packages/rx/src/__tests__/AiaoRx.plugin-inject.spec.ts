/**
 * `inject` 依赖声明在宿主侧的运行时行为（US-015 AC#1～#5、#7、#9～#11）。
 *
 * 这里守的是「装载时机」这一半，与 [AiaoRx.plugin-scope.spec.ts](./AiaoRx.plugin-scope.spec.ts)
 * 守的「拆卸」互补：
 * 1. 依赖未满足的插件**不装、不产生作用域、也不被 `connect()` 等待**——INV-4，
 *    在它之前搜索插件只能靠「`adapterConnected$` 必须早于插件安装置位」这条时序约定绕开死锁；
 * 2. 依赖失效时释放**只**波及靠它活着的那个插件，且释放早于 `adapter.disconnect()`（INV-7）；
 * 3. 纪元按**实例引用**判定：同名适配器换了新实例照样重装，而同一纪元内失败不自动重试（INV-3 / INV-6）。
 *
 * 纯内存的纪元代数（同名新实例、单趟扫描）在
 * [dependency-scheduler.spec.ts](../plugin/__tests__/dependency-scheduler.spec.ts) 里用假宿主测，
 * 那些没有公开 API 能驱动。
 */
import type { LifecycleScope } from '@aiao/utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRx } from '../AiaoRx.js';
import { AiaoRxPluginAmbiguousDependencyError, AiaoRxPluginDependencyCycleError } from '../AiaoRxError.js';
import { SyncType } from '../entity/metadata-options.interface.js';
import type { AiaoRxAdapterLocalBase, IAiaoRxAdapter } from '../rx-adapter.js';
import type { IAiaoRxPlugin } from '../rx-plugin.js';
import { createMockAdapter } from './fixtures/test-db-setup.js';

/** `createTables` 声明在本地适配器基类上，`IAiaoRxAdapter` 不含它；假适配器两边都实现了。 */
type LocalAdapterMock = IAiaoRxAdapter & Pick<AiaoRxAdapterLocalBase, 'createTables'>;

const databases = new Set<AiaoRx>();
let databaseSequence = 0;

/**
 * 每次工厂调用都建**新实例**：断连重连时 `#adapter_map` 已清空，于是拿到的是另一个引用（AC#6）。
 *
 * @param options - `slowRemote` 让远端适配器的 `connect()` 拖过几个宏任务，用来制造
 *   「local 已连上、remote 还在引导」这个并行连接才有的中间态
 */
function createDatabase(options: { slowRemote?: boolean } = {}): {
  database: AiaoRx;
  localAdapters: LocalAdapterMock[];
  remoteAdapters: IAiaoRxAdapter[];
} {
  databaseSequence += 1;
  const database = new AiaoRx({
    dbName: `rx-plugin-inject-${databaseSequence}`,
    entities: [],
    sync: { local: { adapter: 'sqlite' }, remote: { adapter: 'remote' }, type: SyncType.Full }
  });
  const localAdapters: LocalAdapterMock[] = [];
  const remoteAdapters: IAiaoRxAdapter[] = [];
  database.adapter('sqlite', db => {
    const adapter = createMockAdapter(db);
    localAdapters.push(adapter);
    return adapter;
  });
  database.adapter('remote', db => {
    const adapter = createMockAdapter(db);
    if (options.slowRemote) {
      adapter.connect = vi.fn(async () => {
        await tick();
        await tick();
        return adapter;
      });
    }
    remoteAdapters.push(adapter);
    return adapter;
  });
  databases.add(database);
  return { database, localAdapters, remoteAdapters };
}

/** 让出一个宏任务：作用域释放是串行 `await` 链，同步断言会跑在它前面。 */
const tick = (): Promise<void> => new Promise<void>(resolve => setTimeout(resolve, 0));

/** 记录安装次数与每次拿到的作用域的探针插件。 */
interface ProbePlugin extends IAiaoRxPlugin {
  readonly scopes: LifecycleScope[];
  readonly released: string[];
}

/**
 * 建一个声明了 `inject` 的探针插件。
 *
 * @param name - 插件名
 * @param inject - 依赖声明
 * @param body - 安装体，返回值会被宿主 `await`（用于制造挂起 / 失败的安装）
 */
function probe(
  name: Uncapitalize<string>,
  inject: IAiaoRxPlugin['inject'],
  body?: (scope: LifecycleScope) => void | Promise<void>
): ProbePlugin {
  const scopes: LifecycleScope[] = [];
  const released: string[] = [];
  return {
    name,
    inject,
    lifecycle: 'scoped',
    released,
    scopes,
    install: scope => {
      scopes.push(scope);
      scope.acquire(() => () => void released.push(name), `${name}:entry`);
      return body?.(scope);
    }
  };
}

afterEach(async () => {
  const pending = Array.from(databases);
  databases.clear();
  try {
    await Promise.all(pending.map(database => database.disconnectAll()));
  } finally {
    vi.restoreAllMocks();
  }
});

describe('AC#1 / AC#2 声明依赖后由宿主决定装载时机', () => {
  it('AC#1 连接之前不安装、不产生作用域、也不报错；不声明 inject 的照常立即安装', () => {
    const { database } = createDatabase();
    const injecting = probe('injecting', ['adapter:local']);
    const plain = probe('plain', undefined);
    database.use(() => injecting);
    database.use(() => plain);

    // init() 是全部插件的安装点；声明了依赖的那个此刻依赖还没就绪
    expect(() => database.init()).not.toThrow();

    expect(injecting.scopes).toHaveLength(0);
    expect(plain.scopes).toHaveLength(1);
  });

  it('AC#2 connect() 之后安装，且**在 connect() resolve 之前**装完', async () => {
    const { database, localAdapters } = createDatabase();
    let adapterAtInstall: IAiaoRxAdapter | undefined;
    let tablesCreatedAtInstall = 0;
    const injecting = probe('injecting', ['adapter:local'], () => {
      // 依赖就绪 = 引导链跑完，不只是「适配器对象存在」
      adapterAtInstall = database.localAdapterSync;
      tablesCreatedAtInstall = vi.mocked(localAdapters[0].createTables).mock.calls.length;
    });
    database.use(() => injecting);

    await database.connect('sqlite');

    expect(injecting.scopes).toHaveLength(1);
    expect(injecting.scopes[0].state).toBe('active');
    // 拿到的是宿主为本纪元记账的那一个实例，不是按名字重新解析出来的另一个
    expect(adapterAtInstall).toBe(localAdapters[0]);
    expect(tablesCreatedAtInstall).toBe(1);
  });

  it('AC#2 安装作用域挂在连接纪元作用域下，断连随之释放', async () => {
    const { database } = createDatabase();
    const injecting = probe('injecting', ['adapter:local']);
    database.use(() => injecting);

    await database.connect('sqlite');
    await database.disconnectAll();

    expect(injecting.released).toEqual(['injecting']);
    expect(injecting.scopes[0].state).toBe('disposed');
  });
});

describe('AC#3 / AC#11 依赖不满足不挂起 connect()', () => {
  it('AC#3 只连了 local，声明 remote 的插件不装，connect() 照常 resolve', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { database } = createDatabase();
    const blocked = probe('blocked', ['adapter:remote']);
    const free = probe('free', ['adapter:local']);
    database.use(() => blocked);
    database.use(() => free);

    // 不设超时也不该挂起：未满足的插件从不进入安装等待集合（INV-4）
    await database.connect('sqlite');

    expect(blocked.scopes).toHaveLength(0);
    expect(free.scopes).toHaveLength(1);
  });

  it('AC#11 依赖装得上时一句都不 warn —— init() 那一刻还没连接，不算「装不上」', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { database } = createDatabase();
    const injecting = probe('injecting', ['adapter:local']);
    database.use(() => injecting);

    // init() 在 connect() 里跑，那时本地适配器的引导链还没开始：调度器此刻看到的
    // 「依赖未满足」是正常的中间态，不是终局。在这里 warn 会让每个用搜索插件的应用
    // 每次启动都收到一条「插件没装上」，而它几毫秒后就装好了。
    await database.connect('sqlite');

    expect(injecting.scopes).toHaveLength(1);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("Plugin 'injecting'"))).toHaveLength(0);
  });

  it('AC#11 连接建立之后才 use() 的插件，依赖不满足照样当场 warn', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { database } = createDatabase();

    await database.connect('sqlite');
    // 引导链已经跑完，此刻的「未满足」就是终局判断，不必等下一次 connect()
    database.use(() => probe('lateComer', ['adapter:remote']));

    expect(warn.mock.calls.filter(([message]) => String(message).includes("Plugin 'lateComer'"))).toHaveLength(1);
  });

  it('AC#11 并行 connect 时先落地的那条不替还在引导的另一条下结论', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // remote 的建表故意慢一拍：local 那条链会先跑完 #await_plugin_installs，此时
    // adapter:remote 确实还没就绪。差别在于它「还在引导」而不是「不会来了」——
    // 只按 #connected_adapters 非空开闸的话，先落地的这条就会替另一条抢答。
    const { database } = createDatabase({ slowRemote: true });
    const injecting = probe('remoteDep', ['adapter:remote']);
    database.use(() => injecting);

    await Promise.all([database.connect('sqlite'), database.connect('remote')]);

    expect(injecting.scopes).toHaveLength(1);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("Plugin 'remoteDep'"))).toHaveLength(0);
  });

  it('AC#11 依赖永远不满足时只 warn 一次，并列出缺失项', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { database } = createDatabase();
    database.use(() => probe('lonely', ['adapter:remote', 'plugin:nobody']));

    await database.connect('sqlite');
    // 再来几轮扫描：`use()` 与重连都会触发 reconcile，警告不该跟着次数增长
    database.use(() => probe('other', undefined));
    await database.connect('sqlite');

    const warnings = warn.mock.calls.filter(([message]) => String(message).includes("Plugin 'lonely'"));
    expect(warnings).toHaveLength(1);
    expect(String(warnings[0][0])).toContain('adapter:remote');
    // 阶段 A 不解析 plugin:*，声明它的插件停在等待态并一起列进缺失项，而不是静默消失
    expect(String(warnings[0][0])).toContain('plugin:nobody');
  });
});

describe('AC#4 / AC#5 依赖失效与回归', () => {
  it('AC#4 disconnect(remote) 只释放靠它活着的那个插件，且释放早于 adapter.disconnect()', async () => {
    const { database, remoteAdapters } = createDatabase();
    const log: string[] = [];
    const onRemote: IAiaoRxPlugin = {
      name: 'onRemote',
      inject: ['adapter:remote'],
      lifecycle: 'scoped',
      install: scope => void scope.acquire(() => () => void log.push('release:onRemote'), 'onRemote:entry')
    };
    const onLocal: IAiaoRxPlugin = {
      name: 'onLocal',
      inject: ['adapter:local'],
      lifecycle: 'scoped',
      install: scope => void scope.acquire(() => () => void log.push('release:onLocal'), 'onLocal:entry')
    };
    database.use(() => onRemote);
    database.use(() => onLocal);

    await database.connect('sqlite');
    await database.connect('remote');
    vi.mocked(remoteAdapters[0].disconnect).mockImplementation(async () => void log.push('adapter:disconnect'));

    await database.disconnect('remote');

    // INV-7：插件的撤销条目多半还要用这条连接，适配器先断开会让它们跑在已关闭的连接上
    expect(log).toEqual(['release:onRemote', 'adapter:disconnect']);
    // 局部断连不波及别的插件
    expect(log).not.toContain('release:onLocal');
  });

  it('AC#5 重连 remote 用**全新作用域**重装，不产生双份注册', async () => {
    const { database } = createDatabase();
    const scopes: LifecycleScope[] = [];
    let installs = 0;
    database.use((): IAiaoRxPlugin => ({
      name: 'onRemote',
      inject: ['adapter:remote'],
      lifecycle: 'scoped',
      install: scope => {
        installs += 1;
        scopes.push(scope);
        scope.acquire(() => () => undefined, 'onRemote:entry');
      }
    }));

    await database.connect('sqlite');
    await database.connect('remote');
    expect(installs).toBe(1);

    await database.disconnect('remote');
    await tick();
    expect(scopes[0].state).toBe('disposed');

    // 插件实例仍留在 #plugin_map 里，无需重新 use()
    await database.connect('remote');

    expect(installs).toBe(2);
    expect(scopes).toHaveLength(2);
    expect(scopes[1]).not.toBe(scopes[0]);
    expect(scopes[1].state).toBe('active');
  });

  it('AC#10 反复 disconnect / connect 不叠加注册，条目数恒定', async () => {
    const { database } = createDatabase();
    const releases: string[] = [];
    const scopes: LifecycleScope[] = [];
    database.use((): IAiaoRxPlugin => ({
      name: 'cycling',
      inject: ['adapter:remote'],
      lifecycle: 'scoped',
      install: scope => {
        scopes.push(scope);
        scope.acquire(() => () => void releases.push('a'), 'cycling:a');
        scope.acquire(() => () => void releases.push('b'), 'cycling:b');
      }
    }));

    await database.connect('sqlite');
    for (let round = 0; round < 3; round += 1) {
      await database.connect('remote');
      await database.disconnect('remote');
      await tick();
    }

    expect(scopes).toHaveLength(3);
    expect(new Set(scopes).size).toBe(3);
    // 逆序释放，每一轮各一次——幂等且不累积
    expect(releases).toEqual(['b', 'a', 'b', 'a', 'b', 'a']);
  });
});

describe('AC#7 安装在飞期间依赖失效', () => {
  it('成功的结果照样丢弃：插件不进入 active，作用域恰好释放一次', async () => {
    const { database } = createDatabase();
    let finishInstall: (() => void) | undefined;
    const scopes: LifecycleScope[] = [];
    const releases: string[] = [];
    database.use((): IAiaoRxPlugin => ({
      name: 'slow',
      inject: ['adapter:remote'],
      lifecycle: 'scoped',
      install: scope => {
        scopes.push(scope);
        scope.acquire(() => () => void releases.push('slow'), 'slow:entry');
        return new Promise<void>(resolve => {
          finishInstall = resolve;
        });
      }
    }));

    await database.connect('sqlite');
    const connecting = database.connect('remote');
    await vi.waitFor(() => expect(finishInstall).toBeTypeOf('function'));

    // 依赖在安装挂起期间断开
    const disconnecting = database.disconnect('remote');
    await tick();
    // 现在才成功：这份成果绑在一条已经作废的连接上
    finishInstall?.();
    // 这条 connect() 必须以中止错误收场：断连横穿了它的插件安装段，等待解锁时插件已被销毁、
    // 已连接集合已清空，此时「成功返回适配器」就是在交出一条不存在的连接（见
    // review-lifecycle.audit.spec.ts「插件安装期间断连后原 connect 应拒绝」）。
    await expect(connecting).rejects.toThrow('aborted');
    await disconnecting;
    await tick();

    expect(scopes).toHaveLength(1);
    expect(scopes[0].state).toBe('disposed');
    // 「恰好一次」：调度器统一回滚，宿主的 #track_plugin_install 不再自己释放一遍
    expect(releases).toEqual(['slow']);
  });
});

describe('AC#9 安装失败与纪元绑定', () => {
  it('同一纪元内不自动重试，纪元变了恰好重试一次', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { database, localAdapters } = createDatabase();
    const scopes: LifecycleScope[] = [];
    const releases: string[] = [];
    let installs = 0;
    const failing = (): IAiaoRxPlugin => ({
      name: 'failing',
      inject: ['adapter:local'],
      lifecycle: 'scoped',
      install: async scope => {
        installs += 1;
        scopes.push(scope);
        scope.acquire(() => () => void releases.push('failing'), 'failing:entry');
        await tick();
        throw new Error(`install boom #${installs}`);
      }
    });

    // remote 先连上，这样后面 disconnect('sqlite') 不会触发全局停机
    await database.connect('remote');
    // 装在 connect 之后：`use()` 自己发起安装，失败不经由任何 connect() 传播
    await database.connect('sqlite');
    database.use(failing);
    await vi.waitFor(() => expect(installs).toBe(1));
    await tick();

    // 失败已落地：作用域被回滚，且恰好释放一次
    expect(scopes[0].state).toBe('disposed');
    expect(releases).toEqual(['failing']);

    // 同一纪元内再扫多少趟都不重试——install() 没有幂等契约，重跑是在半成品上再来一遍
    database.use(() => probe('bystander', undefined));
    await tick();
    expect(installs).toBe(1);

    // 换纪元：同名 sqlite 换了新实例（工厂重新调用），这才是一次合法的重装。
    // 重装仍在 connect() 的等待集合里，所以这次失败照 AC#2 从 connect() 抛出来。
    await database.disconnect('sqlite');
    await expect(database.connect('sqlite')).rejects.toThrow('install boom #2');
    await tick();

    expect(localAdapters).toHaveLength(2);
    expect(localAdapters[1]).not.toBe(localAdapters[0]);
    // **恰好**一次，不是重试风暴
    expect(installs).toBe(2);
    expect(scopes[1]).not.toBe(scopes[0]);
    expect(releases).toEqual(['failing', 'failing']);
  });

  it('安装失败经 connect() 传播，且失败的插件不拖住别的插件', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { database } = createDatabase();
    const healthy = probe('healthy', ['adapter:local']);
    database.use((): IAiaoRxPlugin => ({
      name: 'broken',
      inject: ['adapter:local'],
      lifecycle: 'scoped',
      install: () => Promise.reject(new Error('install boom'))
    }));
    database.use(() => healthy);

    await expect(database.connect('sqlite')).rejects.toThrow('install boom');

    expect(healthy.scopes).toHaveLength(1);
  });
});

describe('localAdapterSync', () => {
  it('未连接时抛错而不是返回空值', () => {
    const { database } = createDatabase();

    expect(() => database.localAdapterSync).toThrow("local adapter 'sqlite' is not connected");
  });

  it('未配置 sync.local 时抛的是「未配置」', () => {
    const database = new AiaoRx({
      dbName: 'rx-plugin-inject-remote-only',
      entities: [],
      // 只配远程（`SyncType.None` 下 `local` 可省）：`adapter:local` 解析不出任何名字
      sync: { remote: { adapter: 'remote' }, type: SyncType.None }
    });
    databases.add(database);

    expect(() => database.localAdapterSync).toThrow('local adapter is not configured');
  });

  it('断连之后重新抛错：不留着上一纪元的实例', async () => {
    const { database, localAdapters } = createDatabase();

    await database.connect('sqlite');
    expect(database.localAdapterSync).toBe(localAdapters[0]);

    await database.disconnectAll();

    expect(() => database.localAdapterSync).toThrow('is not connected');
  });
});

/**
 * 同名不同类的两个插件：歧义错误按 `constructor.name` 列候选，对象字面量全都叫 `Object`，
 * 区分不出来，所以这两条用例必须用具名类构造。
 */
class SearchAlpha implements IAiaoRxPlugin {
  public readonly name = 'search';
  public readonly lifecycle = 'scoped' as const;
  public install(): void {
    // 这两个类只当歧义候选用，不需要安装体
  }
}

class SearchBeta implements IAiaoRxPlugin {
  public readonly name = 'search';
  public readonly lifecycle = 'scoped' as const;
  public install(): void {
    // 这两个类只当歧义候选用，不需要安装体
  }
}

/** 往共享 `log` 里记安装与释放序的插件，用来断言拓扑序。 */
function ordered(name: Uncapitalize<string>, inject: IAiaoRxPlugin['inject'], log: string[]): IAiaoRxPlugin {
  return {
    name,
    inject,
    lifecycle: 'scoped',
    install: scope => {
      log.push(`install:${name}`);
      scope.acquire(() => () => void log.push(`release:${name}`), `${name}:entry`);
    }
  };
}

describe('AC#13 插件依赖插件：拓扑装、逆拓扑卸', () => {
  it('提供方先装依赖方后装，拆卸时反过来 —— 与 use() 的登记序无关', async () => {
    const { database } = createDatabase();
    const log: string[] = [];
    // 消费方**先**登记：装载序由依赖图决定，不是 US-014 的插入序
    database.use(() => ordered('consumer', ['plugin:search'], log));
    database.use(() => ordered('search', ['adapter:local'], log));

    await database.connect('sqlite');

    expect(log).toEqual(['install:search', 'install:consumer']);

    await database.disconnectAll();

    // INV-7：consumer 的撤销条目多半还在用 search 建起来的东西，search 先撤会让它们跑在废墟上
    expect(log).toEqual(['install:search', 'install:consumer', 'release:consumer', 'release:search']);
  });

  it('提供方安装挂起期间，依赖方一步都不走 —— 就绪判据是 active，不是「已登记」', async () => {
    const { database } = createDatabase();
    const log: string[] = [];
    let finishSearch: (() => void) | undefined;
    database.use((): IAiaoRxPlugin => ({
      name: 'search',
      inject: ['adapter:local'],
      lifecycle: 'scoped',
      install: () => {
        log.push('install:search');
        return new Promise<void>(resolve => {
          finishSearch = resolve;
        });
      }
    }));
    const consumer = probe('consumer', ['plugin:search']);
    database.use(() => consumer);

    const connecting = database.connect('sqlite');
    await vi.waitFor(() => expect(finishSearch).toBeTypeOf('function'));

    // search 的 install() 还没 resolve：D3 说这一刻它还不算就绪
    expect(consumer.scopes).toHaveLength(0);

    finishSearch?.();
    await connecting;

    expect(consumer.scopes).toHaveLength(1);
    expect(log).toEqual(['install:search']);
  });

  it('无关插件不因依赖方排在前面而被换位 —— 没有依赖边时仍是 US-014 的逆插入序', async () => {
    const { database } = createDatabase();
    const log: string[] = [];
    // 登记序 consumer、standalone、search：consumer 与 search 有依赖边，standalone 谁也不沾。
    // 排序只该把 consumer 推到 search 之后，不该把 search 拽到 standalone 前面。
    database.use(() => ordered('consumer', ['plugin:search'], log));
    database.use(() => ordered('standalone', ['adapter:local'], log));
    database.use(() => ordered('search', ['adapter:local'], log));

    await database.connect('sqlite');

    expect(log).toEqual(['install:standalone', 'install:search', 'install:consumer']);

    await database.disconnectAll();

    expect(log.slice(3)).toEqual(['release:consumer', 'release:search', 'release:standalone']);
  });

  it('三级链 a → b → c 的释放序是 a、b、c', async () => {
    const { database } = createDatabase();
    const log: string[] = [];
    database.use(() => ordered('c', ['adapter:local'], log));
    database.use(() => ordered('b', ['plugin:c'], log));
    database.use(() => ordered('a', ['plugin:b'], log));

    await database.connect('sqlite');
    expect(log).toEqual(['install:c', 'install:b', 'install:a']);

    await database.disconnectAll();

    expect(log.slice(3)).toEqual(['release:a', 'release:b', 'release:c']);
  });
});

describe('AC#14 重名与歧义', () => {
  it('重名本身只 warn 一次：没人 inject 这个名字就不是错', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { database } = createDatabase();

    database.use(() => new SearchAlpha());
    database.use(() => new SearchBeta());

    const duplicates = warn.mock.calls.filter(([message]) => String(message).includes("plugin name 'search'"));
    expect(duplicates).toHaveLength(1);
  });

  it('重名被 inject 时 use() 当场抛，并列出全部候选', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { database } = createDatabase();
    database.use(() => new SearchAlpha());
    database.use(() => new SearchBeta());

    const consumer = probe('consumer', ['plugin:search']);

    expect(() => database.use(() => consumer)).toThrow(AiaoRxPluginAmbiguousDependencyError);
    // 两个候选都要点名，否则使用者只能靠猜去找是哪两个包重了名
    expect(() => database.use(() => consumer)).toThrow(/SearchAlpha.*SearchBeta/);
  });

  it('第二个同名插件在**已有人 inject** 时也被拒，且不进索引', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { database } = createDatabase();
    database.use(() => new SearchAlpha());
    database.use(() => probe('consumer', ['plugin:search']));

    const beta = new SearchBeta();
    expect(() => database.use(() => beta)).toThrow(AiaoRxPluginAmbiguousDependencyError);

    // 被拒的注册不留痕：否则一次失败的 use() 会让后面每一趟解析都撞上同一个歧义，
    // 而调用方手里并没有摘除插件的入口
    expect(database.getPlugins('search')).toEqual([expect.any(SearchAlpha)]);
  });

  it('同一个实例经两个工厂登记只算一个候选 —— 图校验与索引用同一把尺子', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { database } = createDatabase();
    const alpha = new SearchAlpha();
    database.use(() => alpha);
    database.use(() => probe('consumer', ['plugin:search']));

    // 工厂自检命中后原样返回既有实例，两次 use() 拿到同一个 alpha：提供方还是一个，
    // 重复登记不该把它变成自己的歧义对手
    expect(() => database.use(() => alpha)).not.toThrow();
    expect(database.getPlugins('search')).toEqual([alpha]);
  });

  it('重复登记同一个实例不冒充成环 —— 没人 inject 也一样', () => {
    const { database } = createDatabase();
    const alpha = new SearchAlpha();
    database.use(() => alpha);

    // Kahn 按「出队数 == 节点数」判环，节点表里多出来的那个副本永远补不上这个差额
    expect(() => database.use(() => alpha)).not.toThrow();
  });
});

describe('AC#15 依赖的插件名不存在', () => {
  it('停在等待态、connect() 照常 resolve、点名一次', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { database } = createDatabase();
    const orphan = probe('orphan', ['plugin:nonexistent']);
    const free = probe('free', ['adapter:local']);
    database.use(() => orphan);
    database.use(() => free);

    // 不设超时也不该挂起：未满足的插件从不进入安装等待集合（INV-4）
    await database.connect('sqlite');

    expect(orphan.scopes).toHaveLength(0);
    expect(free.scopes).toHaveLength(1);
    const warnings = warn.mock.calls.filter(([message]) => String(message).includes("Plugin 'orphan'"));
    expect(warnings).toHaveLength(1);
    expect(String(warnings[0][0])).toContain('plugin:nonexistent');
  });
});

describe('AC#16 环检测', () => {
  it('互相 inject 的两个插件在 use() 就被拒，并原样打出环路径', () => {
    const { database } = createDatabase();
    const a = probe('a', ['plugin:b']);
    const b = probe('b', ['plugin:a']);

    // 先登记的那个此刻还不成环（plugin:b 只是「不存在」），合法
    database.use(() => a);

    expect(() => database.use(() => b)).toThrow(AiaoRxPluginDependencyCycleError);
    expect(() => database.use(() => b)).toThrow(/a → b → a/);
  });

  it('被拒之后没有任何插件进入半装状态', async () => {
    const { database } = createDatabase();
    const a = probe('a', ['plugin:b']);
    const b = probe('b', ['plugin:a']);
    database.use(() => a);
    expect(() => database.use(() => b)).toThrow(AiaoRxPluginDependencyCycleError);

    // 成环的那个没进 #plugin_map，剩下的 a 只是依赖缺失，照常停在等待态
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await database.connect('sqlite');

    expect(a.scopes).toHaveLength(0);
    expect(b.scopes).toHaveLength(0);
  });
});

describe('AC#17 getPlugins', () => {
  it('按 use() 顺序返回同名候选全集，没有就返回空数组', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { database } = createDatabase();
    const alpha = new SearchAlpha();
    const beta = new SearchBeta();
    database.use(() => alpha);
    database.use(() => beta);

    expect(database.getPlugins('search')).toEqual([alpha, beta]);
    expect(database.getPlugins('absent')).toEqual([]);
  });

  it('返回的是快照：往里推东西不会污染宿主索引', () => {
    const { database } = createDatabase();
    const alpha = new SearchAlpha();
    database.use(() => alpha);

    (database.getPlugins('search') as IAiaoRxPlugin[]).push(new SearchBeta());

    expect(database.getPlugins('search')).toEqual([alpha]);
  });
});
