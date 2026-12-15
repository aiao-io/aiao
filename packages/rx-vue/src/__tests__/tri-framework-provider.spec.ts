/**
 * 三端 provider 契约 —— Vue 侧。
 *
 * @remarks
 * 断言全部在**编译期**成立：`@ts-expect-error` 由 `nx typecheck rx-vue`
 * （`tsc -p tsconfig.spec.json --noEmit`）校验 —— 指令下的那行若不再报错，
 * tsc 会以 TS2578「Unused '@ts-expect-error' directive」失败。运行时的 `expect`
 * 只是让用例非空，不承担类型校验。
 *
 * 锁的是三框架对称铁律在 provider 上的落点：同一个 {@link AiaoRxSource} 联合类型、
 * 同一对读取语义（严格 / 可选）。任一端单方面收紧或放宽，对应端的同名用例就会失败。
 * 异步形态本身是 US-207 E11 的前提 —— 桌面分支要走动态 `import()` 才不会被打进 web bundle，
 * 而 `await import()` 只能给出 Promise。
 *
 * Vue 在共享契约之外还收 `Ref`，那是本端的超集（{@link AiaoRxInput}），
 * 由 `public-types.spec.ts` 单独覆盖，不属于三端对称的部分。
 *
 * 对应文件（同名同结构，三端逐条对齐）：
 * - `packages/rx-angular/src/__tests__/tri-framework-provider.spec.ts`
 * - `packages/rx-react/src/__tests__/tri-framework-provider.spec.ts`
 */
import { AiaoRx } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { provideAiaoRx, useAiaoRx, useAiaoRxOptional, type AiaoRxInput, type AiaoRxSource } from '../index';

/** 编译期占位：这些函数体永不执行。 */
const ready = (): AiaoRx => undefined as unknown as AiaoRx;

describe('三端 provider 契约', () => {
  describe('AiaoRxSource 接受四种数据库形态', () => {
    it('实例 / Promise / 同步工厂 / 异步工厂都被接受', () => {
      const asInstance: AiaoRxSource<AiaoRx> = ready();
      const asPromise: AiaoRxSource<AiaoRx> = Promise.resolve(ready());
      const asSyncFactory: AiaoRxSource<AiaoRx> = () => ready();
      const asAsyncFactory: AiaoRxSource<AiaoRx> = async () => ready();

      expect([asInstance, asPromise, asSyncFactory, asAsyncFactory]).toHaveLength(4);
    });

    it('null 被编译期拒绝', () => {
      // @ts-expect-error null 不是合法 source：三端都要求显式给出数据库
      const asNull: AiaoRxSource<AiaoRx> = null;

      expect(asNull).toBeNull();
    });
  });

  describe('读取分严格与可选两条', () => {
    it('useAiaoRx 返回非空实例', () => {
      const read = (): AiaoRx => useAiaoRx();

      expect(read).toBeTypeOf('function');
    });

    it('useAiaoRxOptional 可能为 undefined，不能直接当 AiaoRX 用', () => {
      const read = (): AiaoRx | undefined => useAiaoRxOptional();
      const misuse = (): AiaoRx =>
        // @ts-expect-error 未就绪时是 undefined —— 可选读取必须由调用方显式收窄
        useAiaoRxOptional();

      expect([read, misuse]).toHaveLength(2);
    });
  });

  describe('provider 入口接受同一个联合类型', () => {
    it('provideAiaoRx 收 AiaoRxSource', () => {
      const accept = (source: AiaoRxSource<AiaoRx>): void => provideAiaoRx(source);
      // Vue 端超集：AiaoRxSource 是 AiaoRxInput 的子集，Ref 与 undefined 是本端独有的形态
      const widen = (source: AiaoRxSource<AiaoRx>): AiaoRxInput<AiaoRx> => source;

      expect([accept, widen]).toHaveLength(2);
    });
  });
});
