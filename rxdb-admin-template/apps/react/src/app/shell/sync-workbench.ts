/**
 * 同步工作台的 React 绑定（ADMIN-US-227）：`useSyncWorkbench()` / `useSpaceAccess()`，与 Angular、Vue 同名、零入参、同一份键清单。
 *
 * @remarks
 * 经 `useSyncExternalStore` 订阅内核：返回内核的不可变快照本身，状态键是普通只读值，命令键是普通函数。
 * 本文件静态导入内核，只能由懒加载的页面与示例引用，外壳根组件不导入它，以免协作代码进首屏。
 */
import {
  defaultSyncWorkbench,
  type SpaceAccessState,
  type SyncWorkbench,
  type SyncWorkbenchState
} from '@rxdb-admin-template/collaboration';
import { useCallback, useSyncExternalStore } from 'react';

/** 订阅内核的变化，并取当前值；`subscribe` 按工作台实例固定，避免每次渲染重新订阅。 */
function useWorkbenchValue<T>(read: (workbench: SyncWorkbench) => T): T {
  const workbench = defaultSyncWorkbench();
  const subscribe = useCallback((listener: () => void) => workbench.subscribe(listener), [workbench]);
  return useSyncExternalStore(subscribe, () => read(workbench));
}

/**
 * 当前同步工作台的状态快照与命令（推送、拉取、检查、收起提示）。
 *
 * @returns 内核快照：键依次为 `syncWorkbenchKeys`，快照变化时重新渲染
 */
export function useSyncWorkbench(): SyncWorkbenchState {
  return useWorkbenchValue(workbench => workbench.state);
}

/**
 * 当前空间的授权：没有进入空间或授权未知时所有权限为否。
 *
 * @returns 授权快照：键依次为 `spaceAccessKeys`，变化时重新渲染
 */
export function useSpaceAccess(): SpaceAccessState {
  return useWorkbenchValue(workbench => workbench.access);
}
