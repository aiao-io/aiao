/**
 * 同步工作台的 Vue 绑定（ADMIN-US-227）：`useSyncWorkbench()` / `useSpaceAccess()`，与 React、Angular 同名、零入参、同一份键清单。
 *
 * @remarks
 * 必须在组件 `setup` 或 `effectScope` 里调用：一个内部浅引用持有内核快照，每个状态键各是它上面的一个 `ComputedRef`，
 * 命令键是普通函数、转交内核当前快照的同名命令；作用域销毁时取消订阅。
 * 本文件静态导入内核，只能由懒加载的页面与示例引用，外壳根组件不导入它，以免协作代码进首屏。
 */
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
import { computed, getCurrentScope, onScopeDispose, shallowRef, type ComputedRef } from 'vue';

/** 状态键各是一个 ComputedRef，命令键 `C` 是普通函数。 */
type Bound<T, C extends keyof T> = { readonly [K in keyof T]: K extends C ? T[K] : ComputedRef<T[K]> };

/** `useSyncWorkbench()` 的返回值：状态键是 ComputedRef，`push` / `pull` / `check` / `dismissHint` 是普通函数。 */
export type SyncWorkbenchRefs = Bound<SyncWorkbenchState, (typeof syncWorkbenchCommandKeys)[number]>;

/** `useSpaceAccess()` 的返回值：状态键是 ComputedRef，`can` 是普通函数。 */
export type SpaceAccessRefs = Bound<SpaceAccessState, (typeof spaceAccessCommandKeys)[number]>;

/** 按键清单把内核的一份快照绑成计算属性与命令；没有活动作用域时直接报错，否则订阅无人取消。 */
function bind<T extends object, C extends keyof T>(
  name: string,
  keys: readonly (keyof T)[],
  commands: readonly C[],
  read: (workbench: SyncWorkbench) => T
): Bound<T, C> {
  if (!getCurrentScope()) throw new Error(`${name}() 必须在组件 setup 或 effectScope 里调用`);
  const workbench = defaultSyncWorkbench();
  const snapshot = shallowRef(read(workbench));
  onScopeDispose(
    workbench.subscribe(() => {
      snapshot.value = read(workbench);
    })
  );
  const commandKeys: readonly (keyof T)[] = commands;
  const entries = keys.map(key => {
    if (!commandKeys.includes(key)) return [key, computed(() => snapshot.value[key])];
    const command = (...args: unknown[]): unknown => (read(workbench)[key] as (...args: unknown[]) => unknown)(...args);
    return [key, command];
  });
  return Object.fromEntries(entries) as Bound<T, C>;
}

/**
 * 当前同步工作台的状态与命令（推送、拉取、检查、收起提示），须在组件 `setup` 或 `effectScope` 里调用。
 *
 * @returns 键依次为 `syncWorkbenchKeys`：状态键是 ComputedRef，命令键是普通函数
 * @throws Error 没有活动的作用域
 */
export function useSyncWorkbench(): SyncWorkbenchRefs {
  return bind('useSyncWorkbench', syncWorkbenchKeys, syncWorkbenchCommandKeys, workbench => workbench.state);
}

/**
 * 当前空间的授权，须在组件 `setup` 或 `effectScope` 里调用；没有进入空间或授权未知时所有权限为否。
 *
 * @returns 键依次为 `spaceAccessKeys`：状态键是 ComputedRef，`can` 是普通函数
 * @throws Error 没有活动的作用域
 */
export function useSpaceAccess(): SpaceAccessRefs {
  return bind('useSpaceAccess', spaceAccessKeys, spaceAccessCommandKeys, workbench => workbench.access);
}
