/**
 * @fileoverview system/branch.ts 的测试套件
 *
 * 测试分支实体定义，包括：
 * - 实体元数据验证
 * - 属性定义
 * - 关系定义
 */

import { describe, expect, it } from 'vitest';
import { PropertyType, RelationKind } from '../../entity/metadata-options.interface.js';
import { getEntityMetadata } from '../../rx-utils.js';
import { AiaoRxBranch } from '../../system/branch.js';

describe('AiaoRxBranch', () => {
  describe('实体元数据', () => {
    it('应当定义正确的实体名称', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      expect(meta.name).toBe('AiaoRxBranch');
    });

    it('应当禁用日志', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      expect(meta.log).toBe(false);
    });

    it('应当不是树形实体', () => {
      // 分支不是树实体。它的四个树查询方法（findDescendants / findAncestors /
      // countDescendants / countAncestors）在全仓零消费者，而且用了会错：递归 CTE 遇到
      // 断链、成环只会静默截断，给不出分支遍历需要的「坏数据报错」「有序路径」
      // 「按段读 fromChangeId」。正确走法是四处手写的 parentId 遍历
      // （getPathToRoot / collectBranchChain / sync_branches / remove_branch）。
      // 这条用例锁死它不会被重新挂上 @TreeEntity。
      const meta = getEntityMetadata(AiaoRxBranch);
      expect(meta.repository).toBe('Repository');
      expect(meta.features?.tree).toBeUndefined();
    });
  });

  describe('属性定义', () => {
    it('应当有 id 主键属性', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      const idProp = meta.properties.find(p => p.name === 'id');
      expect(idProp).toBeDefined();
      expect((idProp as { primary?: boolean } | undefined)?.primary).toBe(true);
      expect(idProp?.type).toBe(PropertyType.string);
    });

    it('应当有 activated 属性', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      const activatedProp = meta.properties.find(p => p.name === 'activated');
      expect(activatedProp).toBeDefined();
      expect(activatedProp?.type).toBe(PropertyType.boolean);
      expect(activatedProp?.default).toBe(false);
    });

    it('应当有 fromChangeId 属性', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      const fromChangeIdProp = meta.properties.find(p => p.name === 'fromChangeId');
      expect(fromChangeIdProp).toBeDefined();
      expect(fromChangeIdProp?.type).toBe(PropertyType.number);
      expect(fromChangeIdProp?.nullable).toBe(true);
    });

    it('应当有 local 属性', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      const localProp = meta.properties.find(p => p.name === 'local');
      expect(localProp).toBeDefined();
      expect(localProp?.type).toBe(PropertyType.boolean);
      expect(localProp?.default).toBe(true);
    });

    it('应当有 remote 属性', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      const remoteProp = meta.properties.find(p => p.name === 'remote');
      expect(remoteProp).toBeDefined();
      expect(remoteProp?.type).toBe(PropertyType.boolean);
      expect(remoteProp?.default).toBe(false);
    });

    it('应当有 createdAt 和 updatedAt 时间戳', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      const createdAtProp = meta.properties.find(p => p.name === 'createdAt');
      const updatedAtProp = meta.properties.find(p => p.name === 'updatedAt');

      expect(createdAtProp).toBeDefined();
      expect(createdAtProp?.type).toBe(PropertyType.date);
      expect(createdAtProp?.readonly).toBe(true);

      expect(updatedAtProp).toBeDefined();
      expect(updatedAtProp?.type).toBe(PropertyType.date);
      expect(updatedAtProp?.readonly).toBe(true);
    });
  });

  describe('关系定义', () => {
    it('应当有 changes 一对多关系', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      const changesRelation = meta.relations.find(r => r.name === 'changes');
      expect(changesRelation).toBeDefined();
      expect(changesRelation?.kind).toBe(RelationKind.ONE_TO_MANY);
      expect(changesRelation?.mappedEntity).toBe('AiaoRxChange');
    });

    it('应当有 syncs 一对多关系', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      const syncsRelation = meta.relations.find(r => r.name === 'syncs');
      expect(syncsRelation).toBeDefined();
      expect(syncsRelation?.kind).toBe(RelationKind.ONE_TO_MANY);
      expect(syncsRelation?.mappedEntity).toBe('AiaoRxSync');
    });

    it('应当有 children 一对多自引用关系', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      const childrenRelation = meta.relations.find(r => r.name === 'children');
      expect(childrenRelation).toBeDefined();
      expect(childrenRelation?.kind).toBe(RelationKind.ONE_TO_MANY);
      expect(childrenRelation?.mappedEntity).toBe('AiaoRxBranch');
    });

    it('应当有 parent 多对一自引用关系', () => {
      const meta = getEntityMetadata(AiaoRxBranch);
      const parentRelation = meta.relations.find(r => r.name === 'parent');
      expect(parentRelation).toBeDefined();
      expect(parentRelation?.kind).toBe(RelationKind.MANY_TO_ONE);
      expect(parentRelation?.mappedEntity).toBe('AiaoRxBranch');
      expect((parentRelation as { nullable?: boolean } | undefined)?.nullable).toBe(true);
    });
  });

  // 注意：实例创建测试需要 AiaoRx 初始化，在 integration 测试中覆盖
});
