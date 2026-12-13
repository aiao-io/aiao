import { mountSpaceGate } from '@rxdb-admin-template/collaboration';
import { spaceRouteGate, workbenchPath } from '@rxdb-admin-template/collaboration/auth';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { SPACE_ACCESS } from '../entities/workbench-entities';
import { SPACE_PAGES } from '../space-pages';
import { useSpaceAccess } from './sync-workbench';
import { workbenchShell } from './workbench-shell';

/** 门的入参：工作台本机库是否已打开，与被门包住的路由内容。 */
export interface SpaceAccessGateProps {
  /** 工作台本机库已打开（`workbench.spaceDatabase`）；没打开时不下结论，由协作界面显示进入中、载入失败或「还不是成员」 */
  readonly ready: boolean;
  readonly children: ReactNode;
}

/**
 * 路由的门（ADMIN-US-242）：包住工作台路由的内容，按路由清单里该项的功能键与所需权限的声明、经 `useSpaceAccess()` 订阅判定
 * （`spaceRouteGate()`）。不满足时内容区显示无权访问页、地址不变；授权未知时在内容上方常驻一句说明。直达、刷新、从页签进入与角色中途
 * 变化走同一段代码。与 Angular、Vue 的同名组件同一个判定与同一份说明（都在协作包里）；门只决定呈现，不拦读取。
 *
 * @param props - 本机库是否已打开与路由内容
 * @returns 门与路由内容
 */
export function SpaceAccessGate({ ready, children }: SpaceAccessGateProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const access = useSpaceAccess();
  // 内核的授权快照只在变化时换成新对象：判定随地址、授权与本机库是否打开重算
  const gate = useMemo(
    () => spaceRouteGate(pathname, { ...access, ready }, SPACE_ACCESS, SPACE_PAGES),
    [pathname, access, ready]
  );
  const slot = useRef<HTMLDivElement>(null);
  // 判定变了就换一份说明（挂上很轻：只是在门的位置上重画说明页或常驻说明）
  useEffect(() => {
    if (!slot.current) return;
    const view = mountSpaceGate(slot.current, {
      gate,
      home: () => void navigate(workbenchPath()),
      translate: (key, values) => workbenchShell.i18n.t(key, values),
      subscribeLanguage: listener => {
        const subscription = workbenchShell.i18n.changes$.subscribe(listener);
        return () => subscription.unsubscribe();
      }
    });
    return () => view.dispose();
  }, [gate, navigate]);
  return (
    <div
      className='flex min-h-0 flex-1 flex-col'
      data-testid='space-access-gate'
      data-feature={gate.feature}
      data-open={String(gate.open)}
    >
      <div ref={slot} className='contents' />
      <div className={gate.open ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>{children}</div>
    </div>
  );
}
