import { AiaoRx } from '@aiao/rx';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, shallowRef } from 'vue';
import * as PublicApi from '../index';
import * as AiaoRxVue from '../rx-vue';
import { createAiaoRxProviderHarness } from './rx-provider-harness';
import { createSetupHarness } from './setup-harness';

const createAiaoRx = (name: string): AiaoRx => ({ name }) as unknown as AiaoRx;

/** 带可观测 `destroy` 的假库，用来断言所有权规则。 */
const createOwnableAiaoRx = (name: string) => {
  const destroy = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  return { database: { name, destroy } as unknown as AiaoRx, destroy };
};

const mountWithProvider = <T>(source: AiaoRxVue.AiaoRxInput<AiaoRx>, consume: () => T) => {
  let result: { value: T } | undefined;

  const Consumer = createSetupHarness(() => {
    result = { value: consume() };
  });
  const wrapper = mount(createAiaoRxProviderHarness(source, Consumer));

  if (!result) {
    wrapper.unmount();
    throw new Error('Consumer setup did not run');
  }

  return { result: result.value, wrapper };
};

describe('rx-vue dependency injection', () => {
  it('provides and consumes a synchronous AiaoRX instance through real Vue injection', () => {
    const database = createAiaoRx('sync');
    const mounted = mountWithProvider(database, () => ({
      injected: AiaoRxVue.injectAiaoRx(),
      required: AiaoRxVue.useAiaoRx()
    }));

    expect(mounted.result).toEqual({ injected: database, required: database });
    mounted.wrapper.unmount();
  });

  it('returns undefined when no provider exists', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let injected: AiaoRx | undefined;
    const Consumer = createSetupHarness(() => {
      injected = AiaoRxVue.injectAiaoRx();
    });
    const wrapper = mount(Consumer);

    expect(injected).toBeUndefined();
    expect(warning).toHaveBeenCalled();

    wrapper.unmount();
    warning.mockRestore();
  });

  it('keeps useAiaoRx strict when the provided ref has no current value', () => {
    const mounted = mountWithProvider(shallowRef<AiaoRx>(), () => {
      // 有 provider、只是还没就绪 —— 文案必须与「压根没有 provider」区分开，
      // 否则会反过来提示用户去 call provideAiaoRx()，而他们正调用着它。
      expect(() => AiaoRxVue.useAiaoRx()).toThrow('AiaoRX is not ready yet');
      return true;
    });

    expect(mounted.result).toBe(true);
    mounted.wrapper.unmount();
  });

  it('exposes an observable ref API for asynchronous database initialization', async () => {
    const databaseRef = shallowRef<AiaoRx>();
    const mounted = mountWithProvider(databaseRef, () => ({
      injected: AiaoRxVue.injectAiaoRxRef(),
      required: AiaoRxVue.useAiaoRxRef()
    }));

    expect(mounted.result.injected).toBe(databaseRef);
    expect(mounted.result.required).toBe(databaseRef);
    expect(mounted.result.required.value).toBeUndefined();

    const database = createAiaoRx('async');
    databaseRef.value = database;
    await nextTick();

    expect(mounted.result.required.value).toBe(database);
    expect(AiaoRxVue.injectAiaoRx).toBeTypeOf('function');
    mounted.wrapper.unmount();
  });

  it('允许静默注入响应式引用，保留迟到就绪与无 provider 的可选语义', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const databaseRef = shallowRef<AiaoRx>();
    const mounted = mountWithProvider(databaseRef, () => AiaoRxVue.injectAiaoRxRef(true));
    expect(mounted.result).toBe(databaseRef);
    databaseRef.value = createAiaoRx('迟到就绪');
    await nextTick();
    expect(mounted.result?.value).toBe(databaseRef.value);
    mounted.wrapper.unmount();

    const wrapper = mount(createSetupHarness(() => expect(AiaoRxVue.injectAiaoRxRef(true)).toBeUndefined()));
    expect(warning).not.toHaveBeenCalled();
    wrapper.unmount();
    warning.mockRestore();
  });

  it('throws from useAiaoRxRef when no provider exists', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const Consumer = createSetupHarness(() => {
      expect(() => AiaoRxVue.useAiaoRxRef()).toThrow('AiaoRX instance not found');
    });
    const wrapper = mount(Consumer);

    expect(warning).toHaveBeenCalled();
    wrapper.unmount();
    warning.mockRestore();
  });

  // 工厂存在的意义就是隔离（对照 React 的 makeAiaoRxProvider 每次都新建 context）。
  // AiaoRxKey 定义在模块顶层时，两套 provider/injector 读写同一个 Symbol：
  // 后 provide 的库覆盖前者，injectAiaoRx 拿到的实例类型 T 只是虚假的编译期断言。
  it('isolates each dependency injector created by the factory', () => {
    const userDb = createAiaoRx('user');
    const cacheDb = createAiaoRx('cache');
    const userInjection = AiaoRxVue.makeAiaoRxDependencyInjector<AiaoRx>();
    const cacheInjection = AiaoRxVue.makeAiaoRxDependencyInjector<AiaoRx>();

    let seen: { user: AiaoRx | undefined; cache: AiaoRx | undefined } | undefined;
    const Consumer = createSetupHarness(() => {
      seen = { user: userInjection.injectAiaoRx(), cache: cacheInjection.injectAiaoRx() };
    });
    const Provider = defineComponent({
      setup() {
        userInjection.provideAiaoRx(userDb);
        cacheInjection.provideAiaoRx(cacheDb);
        return () => h(Consumer);
      }
    });
    const wrapper = mount(Provider);

    expect(seen).toEqual({ user: userDb, cache: cacheDb });
    wrapper.unmount();
  });

  it('publishes the documented API from the package entry point', () => {
    expect(PublicApi).toMatchObject({
      injectAiaoRx: AiaoRxVue.injectAiaoRx,
      injectAiaoRxRef: AiaoRxVue.injectAiaoRxRef,
      provideAiaoRx: AiaoRxVue.provideAiaoRx,
      useFind: expect.any(Function),
      useInfiniteScroll: expect.any(Function),
      useRepositoryQuery: expect.any(Function),
      useAiaoRx: AiaoRxVue.useAiaoRx,
      useAiaoRxOptional: AiaoRxVue.useAiaoRxOptional,
      useAiaoRxRef: AiaoRxVue.useAiaoRxRef
    });
  });
});

// 三框架统一异步契约：provider 收 `AiaoRx | Promise<AiaoRx> | (() => AiaoRx | Promise<AiaoRx>)`，
// 读取分 useAiaoRx（未就绪抛错）与 useAiaoRxOptional（未就绪返回 undefined）两条。
describe('异步 source', () => {
  it('resolves a factory returning a promise', async () => {
    const { database } = createOwnableAiaoRx('async-factory');
    const mounted = mountWithProvider(
      () => Promise.resolve(database),
      () => AiaoRxVue.injectAiaoRxRef()
    );

    expect(mounted.result?.value).toBeUndefined();
    await flushPromises();

    expect(mounted.result?.value).toBe(database);
    mounted.wrapper.unmount();
  });

  it('resolves a bare promise', async () => {
    const { database } = createOwnableAiaoRx('async-promise');
    const mounted = mountWithProvider(Promise.resolve(database), () => AiaoRxVue.injectAiaoRxRef());

    await flushPromises();

    expect(mounted.result?.value).toBe(database);
    mounted.wrapper.unmount();
  });

  it('returns undefined from useAiaoRxOptional without warning while pending', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { database } = createOwnableAiaoRx('pending');
    const mounted = mountWithProvider(
      () => Promise.resolve(database),
      () => AiaoRxVue.useAiaoRxOptional()
    );

    expect(mounted.result).toBeUndefined();
    expect(warning).not.toHaveBeenCalled();

    mounted.wrapper.unmount();
    warning.mockRestore();
  });

  it('does not warn from useAiaoRxOptional when no provider exists', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let seen: AiaoRx | undefined = createAiaoRx('sentinel');
    const Consumer = createSetupHarness(() => {
      seen = AiaoRxVue.useAiaoRxOptional();
    });
    const wrapper = mount(Consumer);

    expect(seen).toBeUndefined();
    expect(warning).not.toHaveBeenCalled();

    wrapper.unmount();
    warning.mockRestore();
  });

  it('rethrows the original creation error from useAiaoRx', async () => {
    const failure = new Error('storage unavailable');
    const seen: unknown[] = [];
    // 在 render 里读：创建异常落到 slot 上会触发重渲染，因此能观察到「就绪前」与「失败后」两次。
    const Consumer = defineComponent({
      setup: () => () => {
        try {
          AiaoRxVue.useAiaoRx();
        } catch (error) {
          seen.push(error);
        }
        return h('div');
      }
    });
    const wrapper = mount(createAiaoRxProviderHarness(() => Promise.reject(failure), Consumer));

    await flushPromises();

    // 创建异常原样抛出，不包一层 —— 与 Angular / React 同语义。
    expect(seen.at(-1)).toBe(failure);
    expect(seen.at(0)).toHaveProperty('message', expect.stringContaining('AiaoRX is not ready yet'));
    wrapper.unmount();
  });

  // 同步抛出的工厂走的必须是同一条路径。不接住的话异常从 setup 里逃出去，
  // 整棵子树挂掉 —— 而 `useAiaoRxOptional` 承诺的是 loading/error 态。三端逐字对齐。
  it('routes a synchronously thrown factory error to the same failure slot', async () => {
    const failure = new Error('storage unavailable');
    const seen: unknown[] = [];
    const Consumer = defineComponent({
      setup: () => () => {
        try {
          AiaoRxVue.useAiaoRx();
        } catch (error) {
          seen.push(error);
        }
        return h('div');
      }
    });
    const wrapper = mount(
      createAiaoRxProviderHarness(() => {
        throw failure;
      }, Consumer)
    );

    await flushPromises();

    expect(seen.at(-1)).toBe(failure);
    wrapper.unmount();
  });
});

// 所有权规则：provider 只销毁自己造的东西。调用方自己的实例或 Ref 不该被顺手断掉 ——
// 否则一个模块级单例会随某个子组件卸载而失效，且没有人会去重连。
describe('生命周期所有权', () => {
  it('disconnects a database it created itself', async () => {
    const { database, destroy } = createOwnableAiaoRx('owned');
    const mounted = mountWithProvider(
      () => database,
      () => AiaoRxVue.injectAiaoRxRef()
    );

    await flushPromises();
    expect(mounted.result?.value).toBe(database);

    mounted.wrapper.unmount();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('leaves a caller-supplied instance alone', () => {
    const { database, destroy } = createOwnableAiaoRx('caller-owned');
    const mounted = mountWithProvider(database, () => AiaoRxVue.injectAiaoRx());

    mounted.wrapper.unmount();

    expect(destroy).not.toHaveBeenCalled();
  });

  it('leaves a caller-supplied ref alone', () => {
    const { database, destroy } = createOwnableAiaoRx('caller-ref');
    const mounted = mountWithProvider(shallowRef<AiaoRx | undefined>(database), () => AiaoRxVue.injectAiaoRx());

    mounted.wrapper.unmount();

    expect(destroy).not.toHaveBeenCalled();
  });

  it('disconnects a database that settles after unmount', async () => {
    const { database, destroy } = createOwnableAiaoRx('late');
    let settle: (value: AiaoRx) => void = () => undefined;
    const pending = new Promise<AiaoRx>(resolve => (settle = resolve));
    const mounted = mountWithProvider(
      () => pending,
      () => AiaoRxVue.injectAiaoRxRef()
    );

    mounted.wrapper.unmount();
    settle(database);
    await flushPromises();

    expect(destroy).toHaveBeenCalledTimes(1);
  });
});
