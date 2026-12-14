import { ORDER_PAGE } from '@rxdb-admin-template/collaboration/auth';
import type { WorkbenchPage } from '../app/space-pages.types';
import { E2E_FIXTURE_MODE } from './fixture-mode';

// 类型从 `../app/space-pages.types` 再导出：`fileReplacements` 会把 `../app/space-pages` 解析到本文件，自引用环（TS2303）。
export type { WorkbenchPage } from '../app/space-pages.types';

/**
 * 用例构建里替换 `app/space-pages.ts` 的夹具（ADMIN-US-242 AC#6）：夹具开关打开时登记一个自定义页面——段名 `fixture-report`、
 * 菜单标识 `space-fixture-report`、放在「协作」组；开关没打开时与正式产物一样只有订单页。
 */
export const SPACE_PAGES: readonly WorkbenchPage[] = [
  // 订单页与正式产物相同（ADMIN-US-284），夹具开关打开时另登记夹具页面
  { ...ORDER_PAGE, load: () => import('../app/pages/orders-page') },
  ...(E2E_FIXTURE_MODE === null ?
    []
  : [
      {
        segment: 'fixture-report',
        menu: { key: 'space-fixture-report', label: 'E2E fixture page', group: 'collaboration' as const },
        load: () => import('./fixture-page')
      }
    ])
];
