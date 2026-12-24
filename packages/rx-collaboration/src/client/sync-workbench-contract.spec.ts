import { describe, expect, it } from 'vitest';
import { spaceFeatures, spaceFeatureState } from '../space-features.js';
import {
  assertSpaceAccessBinding,
  assertSyncWorkbenchBinding,
  installSpaceAccessFixture,
  spaceAccessFixtures
} from './sync-workbench-contract.testing.js';
import {
  resetSyncWorkbenches,
  spaceAccessCommandKeys,
  spaceAccessKeys,
  syncWorkbenchCommandKeys,
  syncWorkbenchKeys
} from './sync-workbench.js';

/** 一个形状正确的返回值：命令键是函数，状态键是「容器」（这里用 `{ value }` 当容器）。 */
const valid = () =>
  Object.fromEntries(
    syncWorkbenchKeys.map(key => [
      key,
      (syncWorkbenchCommandKeys as readonly string[]).includes(key) ? () => undefined : { value: key }
    ])
  );
const isBox = (value: unknown) => typeof value === 'object' && value !== null && 'value' in value;
const useSyncWorkbench = () => undefined;

describe('三端绑定的契约断言（ADMIN-US-227 AC#5）', () => {
  it('形状正确时通过', () => {
    expect(() =>
      assertSyncWorkbenchBinding(
        { where: 'demo › useSyncWorkbench', binding: useSyncWorkbench, result: valid() },
        isBox
      )
    ).not.toThrow();
  });

  it('缺一个键、多一个键、多一个入参都判为失败并指出位置', () => {
    const missing = valid();
    delete missing['round'];
    expect(() =>
      assertSyncWorkbenchBinding({ where: 'vue › useSyncWorkbench', binding: useSyncWorkbench, result: missing }, isBox)
    ).toThrow('vue › useSyncWorkbench: 缺少键 round');
    expect(() =>
      assertSyncWorkbenchBinding(
        { where: 'react › useSyncWorkbench', binding: useSyncWorkbench, result: { ...valid(), extra: {} } },
        isBox
      )
    ).toThrow('react › useSyncWorkbench: 多出键 extra');
    // 带一个入参的绑定：函数的 length 为 1
    const withParam = function useSyncWorkbench(space: never) {
      return space;
    };
    expect(() =>
      assertSyncWorkbenchBinding({ where: 'angular › useSyncWorkbench', binding: withParam, result: valid() }, isBox)
    ).toThrow('angular › useSyncWorkbench: 绑定必须零入参');
  });

  it('命令键不是函数、状态键不是容器都判为失败', () => {
    expect(() =>
      assertSyncWorkbenchBinding(
        { where: 'x', binding: useSyncWorkbench, result: { ...valid(), push: { value: 1 } } },
        isBox
      )
    ).toThrow('命令键 push 不是函数');
    expect(() =>
      assertSyncWorkbenchBinding({ where: 'x', binding: useSyncWorkbench, result: { ...valid(), round: 3 } }, isBox)
    ).toThrow('状态键 round 不是该端的响应式容器');
  });

  it('useSpaceAccess 的键是 space、status、permissions、role、can、feature（ADMIN-US-242：按功能判定的键是命令键）', () => {
    expect(spaceAccessKeys).toEqual(['space', 'status', 'permissions', 'role', 'can', 'feature']);
    expect(spaceAccessCommandKeys).toEqual(['can', 'feature']);
    const access = {
      space: { value: null },
      status: { value: 'unknown' },
      permissions: { value: [] },
      role: { value: null },
      can: () => false,
      feature: () => ({ state: 'hidden', reason: 'grants-unknown' })
    };
    expect(() =>
      assertSpaceAccessBinding({ where: 'x', binding: useSyncWorkbench, result: access }, isBox)
    ).not.toThrow();
    const missing: Partial<typeof access> = { ...access };
    delete missing.feature;
    expect(() =>
      assertSpaceAccessBinding({ where: 'vue › useSpaceAccess', binding: useSyncWorkbench, result: missing }, isBox)
    ).toThrow('vue › useSpaceAccess: 缺少键 feature');
  });

  it('六个授权快照夹具下按功能判定的键与功能权限表逐项相同（ADMIN-US-242）', () => {
    for (const fixture of spaceAccessFixtures) {
      const workbench = installSpaceAccessFixture(fixture.permissions);
      for (const feature of spaceFeatures)
        expect(workbench.access.feature(feature.key), `${fixture.role} › ${feature.key}`).toEqual(
          spaceFeatureState(feature.key, { status: 'known', permissions: fixture.permissions })
        );
      resetSyncWorkbenches();
    }
  });

  it('装好之后等一次渲染再还原：替身够 ↑N 的重算用，不留下未处理的拒绝', async () => {
    const workbench = installSpaceAccessFixture(['read']);
    await new Promise(resolve => setTimeout(resolve));
    expect(workbench.state.pushable).toBe(0);
    resetSyncWorkbenches();
  });

  it('六个授权快照夹具读到的角色依次为管理员、合并者、编辑者、审核者、只读成员、自定义', () => {
    expect(spaceAccessFixtures.map(fixture => fixture.role)).toEqual([
      'admin',
      'merger',
      'editor',
      'reviewer',
      'viewer',
      'custom'
    ]);
    for (const fixture of spaceAccessFixtures) {
      const workbench = installSpaceAccessFixture(fixture.permissions);
      expect(workbench.access.status).toBe('known');
      expect(workbench.access.role).toBe(fixture.role);
      resetSyncWorkbenches();
    }
  });
});
