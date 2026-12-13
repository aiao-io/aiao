/**
 * 同步工作台的 Angular 绑定（ADMIN-US-227）：`useSyncWorkbench()` / `useSpaceAccess()`，与 React、Vue 同名、零入参、同一份键清单。
 *
 * @remarks
 * 必须在注入上下文里调用（组件构造、字段初始化或 `runInInjectionContext`）：一个内部 Signal 持有内核快照，
 * 每个状态键各是它上面的一个只读 `computed`，命令键是普通函数、转交内核当前快照的同名命令；注入上下文销毁时取消订阅。
 * 本文件静态导入内核，只能由懒加载的页面与示例引用，外壳根组件不导入它，以免协作代码进首屏。
 */
import { computed, DestroyRef, inject, signal, type Signal } from '@angular/core';
import {
  defaultSyncWorkbench,
  spaceAccessCommandKeys,
  spaceAccessKeys,
  syncWorkbenchCommandKeys,
  syncWorkbenchKeys,
  type SpaceAccessState,
  type SyncWorkbench,
  type SyncWorkbenchState
} from '@rxdb-admin-template/collaboration';

/** 状态键各是一个只读 Signal，命令键 `C` 是普通函数。 */
type Bound<T, C extends keyof T> = { readonly [K in keyof T]: K extends C ? T[K] : Signal<T[K]> };

/** `useSyncWorkbench()` 的返回值：状态键是 Signal，`push` / `pull` / `check` / `dismissHint` 是普通函数。 */
export type SyncWorkbenchSignals = Bound<SyncWorkbenchState, (typeof syncWorkbenchCommandKeys)[number]>;

/** `useSpaceAccess()` 的返回值：状态键是 Signal，`can` 是普通函数。 */
export type SpaceAccessSignals = Bound<SpaceAccessState, (typeof spaceAccessCommandKeys)[number]>;

/** 按键清单把内核的一份快照绑成 Signal 与命令；先取注入上下文，不在上下文里时直接报错、不留下订阅。 */
function bind<T extends object, C extends keyof T>(
  keys: readonly (keyof T)[],
  commands: readonly C[],
  read: (workbench: SyncWorkbench) => T
): Bound<T, C> {
  const destroy = inject(DestroyRef);
  const workbench = defaultSyncWorkbench();
  const snapshot = signal(read(workbench));
  destroy.onDestroy(workbench.subscribe(() => snapshot.set(read(workbench))));
  const commandKeys: readonly (keyof T)[] = commands;
  const entries = keys.map(key => {
    if (!commandKeys.includes(key)) return [key, computed(() => snapshot()[key])];
    const command = (...args: unknown[]): unknown => (read(workbench)[key] as (...args: unknown[]) => unknown)(...args);
    return [key, command];
  });
  return Object.fromEntries(entries) as Bound<T, C>;
}

/**
 * 当前同步工作台的状态与命令（推送、拉取、检查、收起提示），须在注入上下文里调用。
 *
 * @returns 键依次为 `syncWorkbenchKeys`：状态键是只读 Signal，命令键是普通函数
 * @throws Error 不在注入上下文里调用
 */
export function useSyncWorkbench(): SyncWorkbenchSignals {
  return bind(syncWorkbenchKeys, syncWorkbenchCommandKeys, workbench => workbench.state);
}

/**
 * 当前空间的授权，须在注入上下文里调用；没有进入空间或授权未知时所有权限为否。
 *
 * @returns 键依次为 `spaceAccessKeys`：状态键是只读 Signal，`can` 是普通函数
 * @throws Error 不在注入上下文里调用
 */
export function useSpaceAccess(): SpaceAccessSignals {
  return bind(spaceAccessKeys, spaceAccessCommandKeys, workbench => workbench.access);
}
