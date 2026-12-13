import { mountPushableBadge } from '@rxdb-admin-template/collaboration/auth';
import { useEffect, useRef } from 'react';
import { workbenchShell } from './workbench-shell';

/** 菜单项上未推送条数的属性。 */
export interface PushableBadgeProps {
  /** 实体（`命名空间/实体名`）；不给时是「我的修改」入口上的 ↑N */
  readonly entity?: string;
  /** 挂在「用量与配额」入口上：只画接近上限的标记（ADMIN-US-248） */
  readonly usage?: boolean;
}

/**
 * 侧栏菜单项上的未推送条数（ADMIN-US-231）：「我的修改」入口上是 ↑N，实体组的各实体上是该实体的未推送记录数，为 0 时不渲染；
 * 「用量与配额」入口上是接近上限的文字标记（ADMIN-US-248）。
 * 在工作台且首次载入完成时才动态挂上（写法同同步部件的宿主），外壳根组件因此不导入内核。与 Angular、Vue 的同名组件对称。
 */
export function PushableBadge({ entity, usage }: PushableBadgeProps) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!host.current) return;
    return mountPushableBadge(host.current, {
      entity,
      usage,
      translate: (key, values) => workbenchShell.i18n.t(key, values),
      subscribeLanguage: listener => {
        const sub = workbenchShell.i18n.changes$.subscribe(listener);
        return () => sub.unsubscribe();
      }
    });
  }, [entity, usage]);
  return <span ref={host} className='contents' />;
}
