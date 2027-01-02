/**
 * 三端泛型契约（RAN-014）—— React 侧。
 *
 * @remarks
 * 断言全部在**编译期**成立：`@ts-expect-error` 由 `nx typecheck rx-react` 校验 ——
 * 指令下的那行若不再报错，tsc 会以 TS2578「Unused '@ts-expect-error' directive」失败。
 * 运行时的 `expect` 只是让用例非空，不承担类型校验。
 *
 * 图 hooks 的同类契约随 hooks 搬到了 `packages/rx-plugin-graph-{angular,react,vue}`。
 *
 * 对应文件（同名同结构，三端逐条对齐）：
 * - `packages/rx-angular/src/__tests__/tri-framework-generics.spec.ts`
 * - `packages/rx-vue/src/__tests__/tri-framework-generics.spec.ts`
 */
import { ENTITY_STATIC_TYPES, type EntityStaticType } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import type { UseOptions } from '../query-options';

/** 声明了自定义 `findByCursorOptions` 的实体：通用形状不该再被接受。 */
interface DeclaredCursorOptions {
  bucket: string;
  limit?: number;
}

class DeclaredCursorEntity {
  static [ENTITY_STATIC_TYPES]: { findByCursorOptions: DeclaredCursorOptions } = {
    findByCursorOptions: { bucket: '' }
  };
  createdAt = new Date(0);
  id = 'declared';
  updatedAt = new Date(0);
}

describe('三端泛型契约（RAN-014）', () => {
  describe('无限滚动选项遵循实体声明的 findByCursorOptions', () => {
    it('通用 FindByCursorOptions 形状被编译期拒绝', () => {
      const options: UseOptions<EntityStaticType<typeof DeclaredCursorEntity, 'findByCursorOptions'>> =
        // @ts-expect-error 实体声明的 findByCursorOptions 要求 bucket，通用 where/orderBy 形状不再适用
        { where: { combinator: 'and', rules: [] }, orderBy: [{ field: 'id', sort: 'asc' }] };

      expect(options).toBeTypeOf('object');
    });

    it('实体声明的形状被接受', () => {
      const options: UseOptions<EntityStaticType<typeof DeclaredCursorEntity, 'findByCursorOptions'>> = {
        bucket: 'inbox',
        limit: 10
      };
      const factory: UseOptions<EntityStaticType<typeof DeclaredCursorEntity, 'findByCursorOptions'>> = () => ({
        bucket: 'inbox'
      });

      // 值位置用一次：类只在类型位置出现会被 no-unused-vars 判为未使用
      expect(new DeclaredCursorEntity().id).toBe('declared');
      expect(options).toEqual({ bucket: 'inbox', limit: 10 });
      expect(factory).toBeTypeOf('function');
    });
  });
});
