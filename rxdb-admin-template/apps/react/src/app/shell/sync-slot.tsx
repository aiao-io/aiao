import {
  mountBranchSlot,
  mountNotificationsSlot,
  mountPresenceSlot,
  mountStatusSlot,
  mountSyncSlot
} from '@rxdb-admin-template/collaboration/auth';
import { useEffect, useRef } from 'react';
import { workbenchShell } from './workbench-shell';

/**
 * 各槽位挂什么：顶栏的三个部件（同步组、在线成员、通知铃铛，键与偏好「顶栏部件」列表里的部件键一致，位置由偏好里的顺序决定），
 * 以及底部状态栏左侧的分支芯片、右侧的数据库连接点与状态标识（上次检查时间在状态标识的悬停提示里）。
 */
const mounts = {
  sync: mountSyncSlot,
  presence: mountPresenceSlot,
  bell: mountNotificationsSlot,
  branch: mountBranchSlot,
  status: mountStatusSlot
} as const;

/** 同步部件槽位的属性。 */
export interface SyncSlotProps {
  /** 挂哪一处 */
  readonly part: keyof typeof mounts;
}

/**
 * 同步部件的宿主（ADMIN-US-227；ADMIN-US-249 候选阶段 D）：在工作台且首次载入完成时才动态挂上部件。顶栏的同步组、在线成员与通知铃铛
 * 由外壳按偏好里的顺序摆放；分支芯片挂底部状态栏左侧，数据库连接点与状态标识挂右侧。与 Angular、Vue 的同名组件对称。
 */
export function SyncSlot({ part }: SyncSlotProps) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!host.current) return;
    return mounts[part](host.current, {
      translate: (key, values) => workbenchShell.i18n.t(key, values),
      subscribeLanguage: listener => {
        const sub = workbenchShell.i18n.changes$.subscribe(listener);
        return () => sub.unsubscribe();
      },
      // 顶栏的同步组与在线成员按顶栏自己的疏密收紧：移动端，或顶栏被侧栏、停靠的偏好面板挤窄时只留图标 / 人数
      mobile: workbenchShell.compactHeader,
      navigate: path => workbenchShell.navigate(path)
    });
  }, [part]);
  return <span ref={host} className='contents' />;
}
