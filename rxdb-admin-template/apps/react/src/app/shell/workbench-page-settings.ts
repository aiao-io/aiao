import type { WorkbenchPageSettings } from '@rxdb-admin-template/collaboration';
import { normalizeSearchPageSize, SEARCH_PAGE_SIZE_KEY, workbenchShell } from './workbench-shell';

/**
 * 交给协作界面的概览与搜索页设置（三端这个文件逐字相同）：搜索每页条数取外壳的「搜索每页条数」偏好；偏好变了通知协作界面重查。
 * 概览按 2026-12-11 拍板已不含快捷操作，不再提供宿主入口。
 *
 * @param shell - 后台外壳，默认应用的 `workbenchShell`
 * @returns 协作界面的 `pageSettings`
 */
export function workbenchPageSettings(
  shell: Pick<typeof workbenchShell, 'preferences'> = workbenchShell
): WorkbenchPageSettings {
  return {
    searchPageSize: () => normalizeSearchPageSize(shell.preferences.value.extension[SEARCH_PAGE_SIZE_KEY]),
    subscribe: listener => shell.preferences.subscribe(() => listener())
  };
}
