import { createMemoryStorage } from '@aiao/rxdb-admin';
import { describe, expect, it, vi } from 'vitest';
import { workbenchPageSettings } from './workbench-page-settings';
import { createWorkbenchShell, SEARCH_PAGE_SIZE_KEY } from './workbench-shell';

describe('工作台概览与搜索页的宿主设置（ADMIN-US-247、ADMIN-US-267）', () => {
  it('搜索每页条数取「搜索每页条数」偏好并归一；偏好变了通知协作界面', () => {
    const shell = createWorkbenchShell(undefined, { storage: { local: createMemoryStorage() }, host: {} });
    try {
      const settings = workbenchPageSettings(shell);
      expect(settings.searchPageSize()).toBe(20);
      const listener = vi.fn();
      const stop = settings.subscribe(listener);
      shell.preferences.setPath(`extension.${SEARCH_PAGE_SIZE_KEY}`, 5);
      expect(settings.searchPageSize()).toBe(5);
      expect(listener).toHaveBeenCalled();
      stop();
      listener.mockClear();
      shell.preferences.setPath(`extension.${SEARCH_PAGE_SIZE_KEY}`, 10);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      shell.destroy();
    }
  });

  it('2026-12-11 拍板：概览已没有快捷操作，设置不再提供宿主入口', () => {
    const shell = createWorkbenchShell(undefined, { storage: { local: createMemoryStorage() }, host: {} });
    try {
      const settings = workbenchPageSettings(shell);
      expect(settings).not.toHaveProperty('dashboardLinks');
    } finally {
      shell.destroy();
    }
  });
});
