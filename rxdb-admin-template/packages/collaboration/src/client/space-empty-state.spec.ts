import { describe, expect, it } from 'vitest';
import type { ShellLocation } from './shell-location.js';
import { spaceEmptyState } from './space-empty-state.js';

const space = (permissions: readonly string[], role: 'editor' | 'viewer' | null = 'editor'): ShellLocation => ({
  kind: 'space',
  teamId: 't',
  appId: 'a',
  name: '工作台',
  role,
  permissions,
  loading: false,
  databaseConnected: true
});

describe('工作台实体页的空态（ADMIN-US-240 AC#2）', () => {
  it('该实体一条记录都没有时出现；还没数完、有记录或不在工作台里时不出现', () => {
    expect(spaceEmptyState(space(['read', 'edit']), 0)).toEqual({ canAdd: true });
    expect(spaceEmptyState(space(['read', 'edit']), null)).toBeNull();
    expect(spaceEmptyState(space(['read', 'edit']), 3)).toBeNull();
    expect(spaceEmptyState({ kind: 'local' }, 0)).toBeNull();
  });

  it('按编辑权说明如何新增：有编辑权时可以新增；只读成员与授权未知时按没有编辑权；不再有「从本机数据导入…」（D-28）', () => {
    expect(spaceEmptyState(space(['read', 'edit']), 0)).toEqual({ canAdd: true });
    expect(spaceEmptyState(space(['read'], 'viewer'), 0)).toEqual({ canAdd: false });
    expect(spaceEmptyState(space([], null), 0)).toEqual({ canAdd: false });
    expect(Object.keys(spaceEmptyState(space(['read', 'edit']), 0)!)).toEqual(['canAdd']);
  });
});
