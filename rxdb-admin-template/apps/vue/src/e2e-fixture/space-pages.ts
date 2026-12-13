import type { WorkbenchPage } from '../app/space-pages';
import { E2E_FIXTURE_MODE } from './fixture-mode';

export type { WorkbenchPage } from '../app/space-pages';

/**
 * 用例构建里替换 `app/space-pages.ts` 的夹具（ADMIN-US-242 AC#6）：夹具开关打开时登记一个自定义页面——段名 `fixture-report`、
 * 菜单标识 `space-fixture-report`、放在「协作」组；开关没打开时与默认模板一样为空。
 */
export const SPACE_PAGES: readonly WorkbenchPage[] =
  E2E_FIXTURE_MODE === null ?
    []
  : [
      {
        segment: 'fixture-report',
        menu: { key: 'space-fixture-report', label: 'E2E fixture page', group: 'collaboration' },
        load: () => import('./fixture-page.vue')
      }
    ];
