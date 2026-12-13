/**
 * 外壳的位置信号（ADMIN-US-227）：此刻在本机数据，还是在工作台（工作区标识、工作台名、我的角色）。
 *
 * @remarks
 * 在轻量入口 `@rxdb-admin-template/collaboration/auth` 里，同步组宿主、侧栏与账号菜单只订阅它，不导入同步工作台内核：
 * 信号是工作台且不带「载入中」时宿主才动态导入协作包主入口挂同步组，变回本机数据或变为载入中时卸载。
 * 内核进入或离开工作台、授权快照变化时写它；首次载入的「载入中」状态由 ADMIN-US-237 写入。顶栏的位置标识随 D-26 取消，
 * 信号保留（ADMIN-US-237），取值为工作台（`kind: 'space'`，沿用内部名）或本机数据。
 */
import type { Role } from '../roles.js';
import { unknownGrants, type SpaceGrants } from '../space-features.js';

/** 位置：本机数据，或工作台。 */
export type ShellLocation =
  | { readonly kind: 'local' }
  | {
      readonly kind: 'space';
      readonly teamId: string;
      readonly appId: string;
      readonly name: string;
      /** 我的角色；授权未知时为空 */
      readonly role: Role | null;
      /** 我在这个空间持有的权限（授权快照）；授权未知时为空。侧栏按它决定成员页等菜单项（ADMIN-US-237） */
      readonly permissions: readonly string[];
      /** 此设备对这个空间的首次载入还没完成（ADMIN-US-237） */
      readonly loading: boolean;
      /** 工作台本机副本是否已经打开 */
      readonly databaseConnected: boolean;
    };

const local: ShellLocation = Object.freeze({ kind: 'local' });

/** 可订阅的位置信号。 */
export class ShellLocationSignal {
  #value: ShellLocation = local;
  readonly #listeners = new Set<() => void>();

  /** 当前位置。 */
  get value(): ShellLocation {
    return this.#value;
  }

  /**
   * 写入位置；与当前相同时不通知。
   *
   * @param next - 新位置
   */
  set(next: ShellLocation): void {
    if (sameLocation(this.#value, next)) return;
    this.#value = Object.freeze({ ...next });
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * 订阅变化。
   *
   * @param listener - 变化时调用
   * @returns 取消订阅
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

/** 全应用共用的位置信号（轻量入口与主入口引用同一个模块实例）。 */
export const shellLocation = new ShellLocationSignal();

/**
 * 宿主该不该挂同步组：在工作台且首次载入已完成。
 *
 * @param location - 位置
 * @returns 是否挂同步组
 */
export function showsSyncGroup(location: ShellLocation): boolean {
  return location.kind === 'space' && !location.loading;
}

/**
 * 信号里的授权（ADMIN-US-242）：侧栏与实体页的只读说明经它查功能权限表，与 `useSpaceAccess()` 读的是同一份授权快照（内核写入信号）。
 * 授权未知时内核写入的角色为空、权限为空；本机数据里没有工作台的授权。
 *
 * @param location - 位置
 * @returns 授权状态与权限集合
 */
export function locationGrants(location: ShellLocation): SpaceGrants {
  if (location.kind !== 'space' || location.role === null) return unknownGrants;
  return { status: 'known', permissions: location.permissions };
}

function sameLocation(a: ShellLocation, b: ShellLocation): boolean {
  if (a.kind === 'local' || b.kind === 'local') return a.kind === b.kind;
  return (
    a.teamId === b.teamId &&
    a.appId === b.appId &&
    a.name === b.name &&
    a.role === b.role &&
    a.loading === b.loading &&
    a.databaseConnected === b.databaseConnected &&
    a.permissions.join() === b.permissions.join()
  );
}
