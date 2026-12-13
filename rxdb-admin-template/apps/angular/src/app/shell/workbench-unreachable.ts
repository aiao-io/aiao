import { afterNextRender, Component, DestroyRef, ElementRef, inject, viewChild, type Type } from '@angular/core';
import type { DefaultExport } from '@angular/router';
import { mountWorkbenchUnreachable } from '@rxdb-admin-template/collaboration/auth';
import { workbenchShell } from './workbench-shell';

/**
 * 工作台页面代码取不到时的说明页（ADMIN-US-237 AC#5）：离线时写明首次进入需要联网，联网时是载入失败并给出重试。
 * 只经 {@link orUnreachable} 出现，与 React、Vue 的同名组件对称。
 */
@Component({
  selector: 'app-workbench-unreachable',
  template: '<div #host class="page-host"></div>',
  host: { style: 'display: contents' }
})
export class WorkbenchUnreachable {
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const dispose = mountWorkbenchUnreachable(this.host().nativeElement, {
        translate: (key, values) => workbenchShell.i18n.t(key, values),
        subscribeLanguage: listener => {
          const sub = workbenchShell.i18n.changes$.subscribe(listener);
          return () => sub.unsubscribe();
        }
      });
      destroy.onDestroy(dispose);
    });
  }
}

/**
 * 取不到分包时的报错消息。浏览器取不到动态导入的模块：Chromium、Firefox 与 Safari 措辞各异（都是 TypeError，附带分包地址）；
 * 分包带 CSS 时，Vite 的预加载助手（React、Vue 的构建）在 CSS 取不到时先抛 `Unable to preload CSS for <地址>`，不会走到浏览器的导入。
 */
const CHUNK_LOAD_FAILURE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS for/i;

/** 是不是「取不到分包」：只有它才换成说明页；分包自己的模块求值错误是代码故障，不能伪装成离线说明页。 */
function isChunkLoadFailure(error: unknown): boolean {
  return error instanceof Error && CHUNK_LOAD_FAILURE.test(error.message);
}

/**
 * 工作台路由的懒加载（ADMIN-US-237 AC#5）：分包取不到时换成 {@link WorkbenchUnreachable}，不报错、不空白。离线外壳只缓存
 * 此设备打开过的页面代码，从没打开过工作台的设备离线时取不到工作台布局与实体页的分包。只有取包失败才换：分包自己的模块求值
 * 错误（打包回归、模块顶层抛错）原样拒绝，交给路由的错误处理，不伪装成离线说明页。
 * @param load - 页面模块的动态导入
 * @returns 取不到时落到说明页的导入；其他失败原样拒绝
 */
export function orUnreachable(
  load: () => Promise<DefaultExport<Type<unknown>>>
): () => Promise<DefaultExport<Type<unknown>>> {
  return () =>
    load().catch((error: unknown): DefaultExport<Type<unknown>> => {
      if (!isChunkLoadFailure(error)) throw error;
      return { default: WorkbenchUnreachable };
    });
}
