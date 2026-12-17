import { AiaoRx, EntityType } from '@aiao/rx';
import {
  ApplicationInitStatus,
  Component,
  createEnvironmentInjector,
  EnvironmentInjector,
  EnvironmentProviders,
  inject,
  provideZonelessChangeDetection
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { provideAiaoRx, useAiaoRx, useAiaoRxOptional, type AiaoRxSource } from '../rx.provider';

// 模拟 AiaoRx 实例。
const createMockAiaoRx = () =>
  ({
    entityManager: {
      getRepository: vi.fn()
    },
    destroy: vi.fn().mockResolvedValue(undefined),
    init: vi.fn(),
    close: vi.fn()
  }) as unknown as AiaoRx;

/**
 * 等 app initializer 跑完。
 *
 * @remarks
 * 不必自己触发：`TestBed.inject` 会 finalize 测试模块，而 finalize 的最后一步就是
 * `runInitializers()`（`@internal`，不在公开类型里）。这里只等它的结果。
 */
const settleInitializers = async (): Promise<void> => {
  await TestBed.inject(ApplicationInitStatus).donePromise;
};

describe('rx.provider', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection()]
    });
  });

  describe('provideAiaoRx', () => {
    it('accepts the tri-framework AiaoRxSource union in its public signature', () => {
      expectTypeOf(provideAiaoRx).toEqualTypeOf<(source: AiaoRxSource) => EnvironmentProviders>();
    });

    it('should provide AiaoRX instance using factory function', () => {
      const mockAiaoRx = createMockAiaoRx();
      const factory = vi.fn(() => mockAiaoRx);

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(factory)]
      });

      const rx = TestBed.inject(AiaoRx);

      expect(factory).toHaveBeenCalled();
      expect(rx).toBe(mockAiaoRx);
    });

    it('should return environment providers', () => {
      const factory = () => createMockAiaoRx();
      const providers = provideAiaoRx(factory);

      expect(providers).toBeDefined();
      // makeEnvironmentProviders 返回包含 ɵproviders 的对象。
      expect((providers as unknown as { ɵproviders: unknown[] }).ɵproviders).toBeDefined();
    });

    it('should allow injecting AiaoRX in components', () => {
      const mockAiaoRx = createMockAiaoRx();

      @Component({
        selector: 'rx-component',
        template: '<div>Test</div>'
      })
      class TestComponent {
        rx = inject(AiaoRx);
      }

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(() => mockAiaoRx)]
      });

      const fixture = TestBed.createComponent(TestComponent);
      expect(fixture.componentInstance.rx).toBe(mockAiaoRx);
    });

    it('should throw error when AiaoRX is not provided', () => {
      @Component({
        selector: 'rx-test-no-provider',
        template: '<div>Test</div>'
      })
      class TestComponentWithoutProvider {
        rx = inject(AiaoRx);
      }

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection()]
      });

      expect(() => TestBed.createComponent(TestComponentWithoutProvider)).toThrow();
    });

    it('should provide same instance across multiple injections', () => {
      const mockAiaoRx = createMockAiaoRx();
      const factory = vi.fn(() => mockAiaoRx);

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(factory)]
      });

      const rx1 = TestBed.inject(AiaoRx);
      const rx2 = TestBed.inject(AiaoRx);

      expect(rx1).toBe(rx2);
      expect(factory).toHaveBeenCalledTimes(1);
    });

    it('disconnects the provided database when its environment injector is destroyed', async () => {
      const mockAiaoRx = createMockAiaoRx();
      const injector = createEnvironmentInjector(
        [provideAiaoRx(() => mockAiaoRx)],
        TestBed.inject(EnvironmentInjector)
      );
      injector.get(AiaoRx);

      injector.destroy();
      await vi.waitFor(() => expect(mockAiaoRx.destroy).toHaveBeenCalledOnce());
    });

    it('should support async initialization in factory', async () => {
      let resolveInit: () => void;
      const initPromise = new Promise<void>(resolve => {
        resolveInit = resolve;
      });

      const mockAiaoRx = createMockAiaoRx();
      (mockAiaoRx.init as ReturnType<typeof vi.fn>).mockReturnValue(initPromise);

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(() => mockAiaoRx)]
      });

      const rx = TestBed.inject(AiaoRx);
      expect(rx).toBe(mockAiaoRx);

      resolveInit!();
      await initPromise;
    });
  });

  // 三框架统一异步契约：provider 收 `AiaoRx | Promise<AiaoRx> | (() => AiaoRx | Promise<AiaoRx>)`，
  // 读取分 useAiaoRx（未就绪抛错）与 useAiaoRxOptional（未就绪返回 undefined）两条。
  describe('异步 source', () => {
    it('accepts a ready instance without wrapping it in a factory', () => {
      const mockAiaoRx = createMockAiaoRx();

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(mockAiaoRx)]
      });

      expect(TestBed.inject(AiaoRx)).toBe(mockAiaoRx);
    });

    it('awaits an async source in the app initializer so inject(AiaoRx) stays synchronous', async () => {
      const mockAiaoRx = createMockAiaoRx();

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(() => Promise.resolve(mockAiaoRx))]
      });

      await settleInitializers();

      expect(TestBed.inject(AiaoRx)).toBe(mockAiaoRx);
    });

    it('accepts a bare promise', async () => {
      const mockAiaoRx = createMockAiaoRx();

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(Promise.resolve(mockAiaoRx))]
      });

      await settleInitializers();

      expect(TestBed.inject(AiaoRx)).toBe(mockAiaoRx);
    });

    it('separates "not ready" from "no provider" before an async source settles', () => {
      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(() => Promise.resolve(createMockAiaoRx()))]
      });

      TestBed.runInInjectionContext(() => {
        expect(() => useAiaoRx()).toThrow(/AiaoRX is not ready yet/);
        expect(useAiaoRxOptional()).toBeUndefined();
      });
    });

    it('returns undefined from useAiaoRxOptional when no provider exists', () => {
      TestBed.runInInjectionContext(() => {
        expect(useAiaoRxOptional()).toBeUndefined();
      });
    });

    // initializer 一旦 reject，Angular 会中止 bootstrap —— 窗口全白，为这种失败准备的
    // 应用内诊断面板反而被失败本身挡在门外。所以错误留到读取时再抛。
    it('never rejects the app initializer, and rethrows the original error on read', async () => {
      const failure = new Error('storage unavailable');

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(() => Promise.reject(failure))]
      });

      await expect(settleInitializers()).resolves.toBeUndefined();

      TestBed.runInInjectionContext(() => {
        expect(() => useAiaoRx()).toThrow(failure);
        expect(useAiaoRxOptional()).toBeUndefined();
      });
    });

    // 同步抛出的工厂走的必须是同一条路径。不接住的话异常从 provider 工厂里逃出去，
    // bootstrap 直接中止 —— 窗口全白，比上面那条 reject 更糟。三端逐字对齐。
    it('routes a synchronously thrown factory error to the same failure slot', async () => {
      const failure = new Error('storage unavailable');

      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          provideAiaoRx(() => {
            throw failure;
          })
        ]
      });

      await expect(settleInitializers()).resolves.toBeUndefined();

      TestBed.runInInjectionContext(() => {
        expect(() => useAiaoRx()).toThrow(failure);
        expect(useAiaoRxOptional()).toBeUndefined();
      });
    });
  });

  // 所有权规则：provider 只销毁自己造的东西。调用方传进来的实例不该被顺手断掉 ——
  // 否则一个模块级单例会随某个子注入器的销毁而失效，且没有人会去重连。
  describe('生命周期所有权', () => {
    it('leaves a caller-supplied instance alone when its injector is destroyed', async () => {
      const mockAiaoRx = createMockAiaoRx();
      const injector = createEnvironmentInjector([provideAiaoRx(mockAiaoRx)], TestBed.inject(EnvironmentInjector));
      injector.get(AiaoRx);

      injector.destroy();
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(mockAiaoRx.destroy).not.toHaveBeenCalled();
    });

    it('disconnects an async source that settles after the injector is destroyed', async () => {
      const mockAiaoRx = createMockAiaoRx();
      let settle: (value: AiaoRx) => void = () => undefined;
      const pending = new Promise<AiaoRx>(resolve => (settle = resolve));
      const injector = createEnvironmentInjector([provideAiaoRx(() => pending)], TestBed.inject(EnvironmentInjector));
      // 这次读取只为把 holder 建出来（子注入器没有 app initializer 替它等），必然抛「未就绪」。
      expect(() => injector.get(AiaoRx)).toThrow(/AiaoRX is not ready yet/);

      injector.destroy();
      settle(mockAiaoRx);

      await vi.waitFor(() => expect(mockAiaoRx.destroy).toHaveBeenCalledOnce());
    });
  });

  describe('injectAiaoRx (via inject)', () => {
    it('should inject AiaoRX instance in injection context', () => {
      const mockAiaoRx = createMockAiaoRx();

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(() => mockAiaoRx)]
      });

      TestBed.runInInjectionContext(() => {
        const rx = inject(AiaoRx);
        expect(rx).toBe(mockAiaoRx);
      });
    });

    it('should access entityManager from injected AiaoRx', () => {
      const mockAiaoRx = createMockAiaoRx();

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(() => mockAiaoRx)]
      });

      TestBed.runInInjectionContext(() => {
        const rx = inject(AiaoRx);
        expect(rx.entityManager).toBeDefined();
        expect(rx.entityManager.getRepository).toBeDefined();
      });
    });
  });

  describe('component usage', () => {
    it('should allow using AiaoRX in component constructor', () => {
      const mockAiaoRx = createMockAiaoRx();

      @Component({
        selector: 'rx-test-constructor-injection',
        template: '<div>{{ hasAiaoRx }}</div>'
      })
      class TestConstructorComponent {
        hasAiaoRx: boolean;
        constructor() {
          const rx = inject(AiaoRx);
          this.hasAiaoRx = !!rx;
        }
      }

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(() => mockAiaoRx)]
      });

      const fixture = TestBed.createComponent(TestConstructorComponent);
      expect(fixture.componentInstance.hasAiaoRx).toBe(true);
    });

    it('should allow using AiaoRX in services', () => {
      const mockAiaoRx = createMockAiaoRx();

      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideAiaoRx(() => mockAiaoRx)]
      });

      TestBed.runInInjectionContext(() => {
        const rx = inject(AiaoRx);
        rx.entityManager.getRepository({} as unknown as EntityType);

        expect(mockAiaoRx.entityManager.getRepository).toHaveBeenCalled();
      });
    });
  });
});
