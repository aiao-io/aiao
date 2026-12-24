import { describe, expect, it } from 'vitest';
import { assetEntities } from './team-entities.testing.js';
import {
  entityPagePath,
  pendingReviewCount,
  visibleWorkbenchEntities,
  type WorkbenchEntityVisibility
} from './workbench-overview.js';

const known = (...permissions: string[]) => ({ status: 'known' as const, permissions });
const everything: WorkbenchEntityVisibility = { namespaces: ['assets'], access: {} };

describe('工作台概览、搜索与命令面板里的实体（ADMIN-US-247）：与侧栏同一口径', () => {
  it('只列侧栏里出现的命名空间，按命名空间与名称排序；带上实体类、显示名与实体页的地址', () => {
    const entries = visibleWorkbenchEntities(assetEntities, everything, known('read'));
    expect(entries.map(entry => `${entry.namespace}/${entry.name}`)).toEqual([
      'assets/Asset',
      'assets/AssetCategory',
      'assets/AssetEvent'
    ]);
    expect(entries.every(entry => assetEntities.includes(entry.type as never))).toBe(true);
    expect(visibleWorkbenchEntities(assetEntities, { namespaces: ['planning'], access: {} }, known('read'))).toEqual(
      []
    );
    expect(entityPagePath(entries[0])).toBe('/entities/assets/Asset');
  });

  it('AC#8 实体菜单声明了当前角色没有的权限：同一实体不出现（界面层过滤，不是数据隔离）；持有该权限时出现', () => {
    const visibility: WorkbenchEntityVisibility = {
      namespaces: ['assets'],
      access: { 'assets/AssetEvent': { requires: ['edit'] } }
    };
    const reader = visibleWorkbenchEntities(assetEntities, visibility, known('read'));
    expect(reader.map(entry => entry.name)).toEqual(['Asset', 'AssetCategory']);
    const editor = visibleWorkbenchEntities(assetEntities, visibility, known('read', 'edit'));
    expect(editor.map(entry => entry.name)).toEqual(['Asset', 'AssetCategory', 'AssetEvent']);
  });
});

describe('待我审核（ADMIN-US-247 AC#3）：取变更请求收件箱（ADMIN-US-265）', () => {
  it('取变更请求收件箱的条数（ADMIN-US-265）：与变更请求页的「待我审核」分组、铃铛的筛选同一份', () => {
    expect(pendingReviewCount({ ids: ['a', 'b'] })).toBe(2);
    expect(pendingReviewCount({ ids: [] })).toBe(0);
  });

  it('还没读到收件箱时为 null（概览写「尚未读到」）', () => {
    expect(pendingReviewCount(null)).toBeNull();
  });
});
