/**
 * 三端同名绑定的契约断言（ADMIN-US-227 AC#5）：三端各自的绑定单测调用它，缺一个键、多一个键、命令不是函数、
 * 状态键不是该端的响应式容器、绑定带入参，都按位置报出。只给测试用，经 `@rx-admin-template/collaboration/testing` 导出。
 */
import type { Permission } from '../model.js';
import { roleIds, rolePresets, type Role } from '../roles.js';
import { unknownGrants } from '../space-features.js';
import type { CollaborationController } from './controller.js';
import type { AuthSession } from './session.js';
import {
  installSyncWorkbench,
  spaceAccessCommandKeys,
  spaceAccessKeys,
  spaceAccessOf,
  syncWorkbench,
  syncWorkbenchCommandKeys,
  syncWorkbenchKeys,
  type SpaceAccessState,
  type SyncWorkbench
} from './sync-workbench.js';

/** 一个绑定的描述：名字、函数本身与调用它得到的返回值。 */
export interface BindingUnderTest {
  /** 报错时指出的位置，例如 `react/shell/sync-workbench.ts › useSyncWorkbench` */
  readonly where: string;
  readonly binding: (...args: never[]) => unknown;
  readonly result: unknown;
}

/**
 * 断言一个绑定的形状：零入参、返回键与键清单逐一相同（顺序不论）、命令键是函数、状态键是该端的容器。
 *
 * @param subject - 被测的绑定
 * @param keys - 键清单
 * @param commandKeys - 其中的命令键
 * @param isContainer - 判定状态键的值是不是该端的响应式容器（React 传恒真：状态键是普通只读值）
 * @throws Error 不符合契约时，消息里带位置与第一处不符
 */
export function assertBindingShape(
  subject: BindingUnderTest,
  keys: readonly string[],
  commandKeys: readonly string[],
  isContainer: (value: unknown) => boolean
): void {
  const { where, binding, result } = subject;
  if (binding.length !== 0) throw new Error(`${where}: 绑定必须零入参，实际 ${binding.length} 个`);
  if (typeof result !== 'object' || result === null) throw new Error(`${where}: 返回值不是对象`);
  const actual = Object.keys(result);
  const missing = keys.filter(key => !actual.includes(key));
  if (missing.length) throw new Error(`${where}: 缺少键 ${missing.join(', ')}`);
  const extra = actual.filter(key => !keys.includes(key));
  if (extra.length) throw new Error(`${where}: 多出键 ${extra.join(', ')}`);
  for (const key of keys) {
    const value = (result as Record<string, unknown>)[key];
    if (commandKeys.includes(key)) {
      if (typeof value !== 'function') throw new Error(`${where}: 命令键 ${key} 不是函数`);
    } else if (!isContainer(value)) {
      throw new Error(`${where}: 状态键 ${key} 不是该端的响应式容器`);
    }
  }
}

/**
 * `useSyncWorkbench()` 的契约。
 *
 * @param subject - 被测的绑定
 * @param isContainer - 该端的容器判定
 */
export function assertSyncWorkbenchBinding(subject: BindingUnderTest, isContainer: (value: unknown) => boolean): void {
  assertBindingShape(subject, syncWorkbenchKeys, syncWorkbenchCommandKeys, isContainer);
}

/**
 * `useSpaceAccess()` 的契约。
 *
 * @param subject - 被测的绑定
 * @param isContainer - 该端的容器判定
 */
export function assertSpaceAccessBinding(subject: BindingUnderTest, isContainer: (value: unknown) => boolean): void {
  assertBindingShape(subject, spaceAccessKeys, spaceAccessCommandKeys, isContainer);
}

/** AC#5 的六个授权快照夹具：五个预设与一个非预设组合，以及各自应读到的角色。 */
export const spaceAccessFixtures: readonly { readonly permissions: readonly Permission[]; readonly role: Role }[] = [
  ...roleIds.map(role => ({ permissions: rolePresets[role], role })),
  { permissions: ['read', 'edit'], role: 'custom' }
];

/**
 * 在缺省接口前缀上装一个只带授权快照的工作台夹具：已进入一个空间，空间库的授权快照已知、权限为 `granted`。
 * 三端绑定随后调 `defaultSyncWorkbench()` 拿到的就是它；用例结束调 `resetSyncWorkbenches()`。
 *
 * @param granted - 快照里的权限
 * @returns 夹具工作台
 */
export function installSpaceAccessFixture(granted: readonly Permission[]): SyncWorkbench {
  const controller = Object.assign(new EventTarget(), {
    online: true,
    user: { id: 'fixture-user' },
    workspace: { teamId: 'fixture-team', appId: 'fixture-app', name: '夹具空间' },
    task: null,
    snapshot: null,
    initialize: async () => undefined,
    failure: async () => undefined,
    dispose: () => undefined,
    ensureSaved: () => undefined,
    pendingRequests: () => [],
    holdNotices: () => undefined,
    mergedBranches: () => [],
    // 已被接替的本机分支（ADMIN-US-256 步骤三）：夹具没有
    succeededBranches: () => [],
    // 本机副本修复的登记（ADMIN-US-236）：夹具没有，内核每次变化取走的是空的
    takeLocalCopyReports: () => [],
    localMainHead: () => null,
    // 数据模式比对（ADMIN-US-246）：夹具的应用与工作台一致
    schemaDirection: () => 'ok' as const,
    // 本机副本没有被更新的应用打开过（ADMIN-US-292 AC#8）
    copySuperseded: () => false,
    copyReadOnly: () => false,
    // 配额设置（ADMIN-US-248）：夹具不涉及，还没读到
    quotaSettings: () => null,
    pendingPull: async () => null,
    cloudBehind: async () => null,
    // 重算 ↑N 读完时核对读数作不作数：夹具的位置不变
    stillAt: () => true,
    recordUnpushed: () => undefined,
    changed: () => controller.dispatchEvent(new Event('change')),
    teamDatabase: () => ({
      // 可写打开的副本（ADMIN-US-246：与一致的数据模式比对相符，内核不重开）
      rx: { readOnly: false },
      grantsStatus: () => 'known' as const,
      permits: (permission: Permission) => granted.includes(permission),
      onWrite: () => () => undefined
    })
  });
  const session = Object.assign(new EventTarget(), {
    user: { id: 'fixture-user' },
    online: true,
    expiresAt: 0,
    guardLogout: () => () => undefined
  });
  const workbench = syncWorkbench('/collaboration-api', () => ({
    session: session as unknown as AuthSession,
    createController: () => controller as unknown as CollaborationController,
    storage: {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined
    },
    events: new EventTarget(),
    schedule: callback => callback()
  }));
  workbench.registerTeamDatabaseFactory((() => undefined) as never);
  workbench.controller();
  controller.changed();
  return workbench;
}

/** 门组件单测用的授权替身（ADMIN-US-242）：换授权并通知订阅者。 */
export interface SpaceAccessSwitch {
  /**
   * 换成新的授权：权限数组为已知授权，null 为授权未知。
   *
   * @param granted - 新的授权
   */
  set(granted: readonly Permission[] | null): void;
}

/**
 * 在缺省接口前缀上装一个只带授权的内核替身（三端门组件的单测用）：`useSpaceAccess()` 读到的快照经 `spaceAccessOf()` 构造，与内核同形；
 * 替身没有同步状态，读 `state` 直接报错。用例结束调 `resetSyncWorkbenches()`。
 *
 * @param granted - 起始授权：权限数组为已知授权，null 为授权未知
 * @returns 换授权的入口
 */
export function installSpaceAccessSwitch(granted: readonly Permission[] | null): SpaceAccessSwitch {
  const listeners = new Set<() => void>();
  const space = { teamId: 'fixture-team', appId: 'fixture-app', name: '夹具工作台' };
  const accessOf = (next: readonly Permission[] | null): SpaceAccessState =>
    spaceAccessOf(space, next ? { status: 'known', permissions: next } : unknownGrants);
  let access = accessOf(granted);
  installSyncWorkbench('/collaboration-api', {
    get state(): never {
      throw new Error('installSpaceAccessSwitch: the access fixture has no sync state');
    },
    get access() {
      return access;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      listeners.clear();
    }
  });
  return {
    set(next) {
      access = accessOf(next);
      for (const listener of [...listeners]) listener();
    }
  };
}
