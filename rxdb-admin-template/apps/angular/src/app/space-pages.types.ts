import type { Type } from '@angular/core';
import type { WorkbenchPageEntry } from '@rxdb-admin-template/collaboration/auth';

/** 登记进工作台的一个自定义页面：段名与侧栏菜单项（协作包的描述），加懒加载的页面模块。 */
export interface WorkbenchPage extends WorkbenchPageEntry {
  readonly load: () => Promise<{ default: Type<unknown> }>;
}
