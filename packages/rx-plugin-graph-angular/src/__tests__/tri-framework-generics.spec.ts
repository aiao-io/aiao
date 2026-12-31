/**
 * 图 hooks 的泛型契约（RAN-014）—— Angular 侧。
 *
 * @remarks
 * 断言全部在**编译期**成立：`@ts-expect-error` 由 `nx typecheck rx-plugin-graph-angular` 校验 ——
 * 指令下的那行若不再报错，tsc 会以 TS2578「Unused '@ts-expect-error' directive」失败。
 * 运行时的 `expect` 只是让用例非空，不承担类型校验。
 *
 * 原先是三个框架包 `tri-framework-generics.spec.ts` 里的「图 hooks 只接受图实体」段落；
 * 图 hooks 搬出框架包之后，这段契约跟着 hook 搬到本包。
 *
 * 对应文件（同名同结构，三端逐条对齐）：
 * - `packages/rx-plugin-graph-react/src/__tests__/tri-framework-generics.spec.ts`
 * - `packages/rx-plugin-graph-vue/src/__tests__/tri-framework-generics.spec.ts`
 */
import { ENTITY_STATIC_TYPES } from '@aiao/rx';
import type { AiaoRxResource } from '@aiao/rx-angular';
import type { GraphPath, GraphQueryResult, NeighborResult } from '@aiao/rx-plugin-graph';
import { describe, expect, it } from 'vitest';

import { useCountNeighbors, useGraphNeighbors, useGraphPaths } from '../index.js';

interface GraphStaticTypes {
  findNeighborsOptions: { entityId: string };
  findPathsOptions: { fromId: string; toId: string };
}

const graphStaticTypes: GraphStaticTypes = {
  findNeighborsOptions: { entityId: '' },
  findPathsOptions: { fromId: '', toId: '' }
};

/**
 * 满足 `EntityType`，但实例缺 `createdAt` / `updatedAt` —— 因此不是 `IGraphEntity`。
 */
class PlainEntity {
  static [ENTITY_STATIC_TYPES]: GraphStaticTypes = graphStaticTypes;
  id = 'plain';
}

/** 完整实现 `IEntity`，可用于图 hooks。 */
class GraphEntity {
  static [ENTITY_STATIC_TYPES]: GraphStaticTypes = graphStaticTypes;
  createdAt = new Date(0);
  id = 'node';
  updatedAt = new Date(0);
}

describe('图 hooks 只接受图实体', () => {
  it('非图实体被编译期拒绝', () => {
    // 函数体永不执行：类型断言已由 @ts-expect-error 在编译期完成
    const useMisuse = (): void => {
      // @ts-expect-error PlainEntity 实例缺 createdAt/updatedAt，不满足 IGraphEntity
      useGraphNeighbors(PlainEntity, { entityId: 'a' });
      // @ts-expect-error PlainEntity 不满足 IGraphEntity，countNeighbors 同样拒绝
      useCountNeighbors(PlainEntity, { entityId: 'a' });
      // @ts-expect-error PlainEntity 不满足 IGraphEntity，graphPaths 同样拒绝
      useGraphPaths(PlainEntity, { fromId: 'a', toId: 'b' });
    };

    expect(useMisuse).toBeTypeOf('function');
  });

  it('图实体被接受，结果类型带 truncated 与节点类型', () => {
    const useUsage = (): void => {
      const neighbors: AiaoRxResource<GraphQueryResult<NeighborResult<typeof GraphEntity>>> = useGraphNeighbors(
        GraphEntity,
        { entityId: 'a' }
      );
      const count: AiaoRxResource<number> = useCountNeighbors(GraphEntity, { entityId: 'a' });
      const paths: AiaoRxResource<GraphQueryResult<GraphPath<typeof GraphEntity>>> = useGraphPaths(GraphEntity, {
        fromId: 'a',
        toId: 'b'
      });

      void neighbors;
      void count;
      void paths;
    };

    expect(useUsage).toBeTypeOf('function');
  });
});
