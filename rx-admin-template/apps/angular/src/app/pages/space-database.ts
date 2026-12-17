import { AiaoRx } from '@aiao/rx';
import { useI18n } from '@aiao/rx-i18n-angular';
import { DEFAULT_DIALOG_CONFIG, Dialog, DialogConfig, DialogRef } from '@angular/cdk/dialog';
import type { ComponentType } from '@angular/cdk/portal';
import { Component, forwardRef, inject, Injectable, input, type TemplateRef } from '@angular/core';
import { RouterOutlet } from '@angular/router';

/**
 * 出口自己的对话框服务：记下经它打开的对话框，出口销毁时（换库、锁定、被移出工作台）关掉它们。
 *
 * @remarks
 * CDK 的下级 `Dialog` 把打开的对话框记在最上级的服务上（`openDialogs` 交给上级），自己的 `ngOnDestroy` 一个也关不到：
 * 实体页随出口卸载了，详情与新建对话框还留在页面上、挡住无权访问页与遮罩之后的界面，表单里未保存的输入也还在。
 * React 与 Vue 的对话框是实体页的子树，随页面一起卸载；这里补上同样的行为（ADMIN-US-250 AC#2、ADMIN-US-233 AC#4）。
 * 出口之外（根注入器）打开的对话框不受影响。
 */
@Injectable()
export class SpaceDialog extends Dialog {
  /** 经本出口打开、还没关掉的对话框，各存一个关闭函数（按打开顺序）。 */
  readonly #opened = new Set<() => void>();

  override open<R = unknown, D = unknown, C = unknown>(
    component: ComponentType<C> | TemplateRef<C>,
    config?: DialogConfig<D, DialogRef<R, C>>
  ): DialogRef<R, C> {
    const ref = super.open<R, D, C>(component, config);
    const close = () => ref.close();
    this.#opened.add(close);
    ref.closed.subscribe(() => this.#opened.delete(close));
    return ref;
  }

  override ngOnDestroy(): void {
    // 后打开的先关（与 CDK 关闭同层对话框的顺序一致）
    for (const close of [...this.#opened].reverse()) close();
    super.ngOnDestroy();
  }
}

/**
 * 工作台里实体页的出口（ADMIN-US-238）：在自己的元素注入器里提供 `AiaoRx`（工作台库）与 `Dialog`，
 * 出口里的实体壳与列表页、以及列表打开的详情对话框读写的都是工作台库（V1 验证过的做法：对话框内容的注入器以 `Dialog` 服务
 * 所在的注入器为父，不在这里提供时对话框取不到工作台库）。工作台布局按库实例重建它，重新打开工作台库后不留旧库的引用；
 * 本机工作台库已下线（ADMIN-US-267），根注入器里没有 `AiaoRx`。有编辑权但还没打开分支时，出口整体停用并提示先新建或打开分支。
 */
@Component({
  selector: 'app-space-database',
  host: { style: 'display: contents' },
  imports: [RouterOutlet],
  providers: [
    { provide: AiaoRx, useFactory: () => inject(forwardRef(() => SpaceDatabase)).database() },
    // 出口销毁时关掉经它打开的对话框（见 SpaceDialog）
    { provide: Dialog, useClass: SpaceDialog },
    // 浏览器后退时不自动关掉实体页的表单对话框：由工作台的离开拦截（ADMIN-US-237 AC#8、ADMIN-US-238 AC#4）决定放不放行，
    // 否则对话框先关、未保存的输入随之作废，拦截看到的已经是「没有未保存的输入」
    // 提供的默认配置整个替换 CDK 的默认值（不合并）：从 DialogConfig 的默认值出发只改这一项，role、焦点与背景都保持原样
    { provide: DEFAULT_DIALOG_CONFIG, useValue: Object.assign(new DialogConfig(), { closeOnNavigation: false }) }
  ],
  template: `<div class="flex min-h-0 flex-1 flex-col" data-testid="space-entities">
    @if (blocked()) {
      <p class="alert alert-warning alert-soft mx-4 mt-2 text-sm" data-testid="space-entity-blocked" role="status">
        {{ t('space.entityBlocked') }}
      </p>
    }
    <div class="flex min-h-0 flex-1 flex-col" [attr.inert]="blocked() ? '' : null">
      <router-outlet />
    </div>
  </div>`
})
export class SpaceDatabase {
  /** 工作台库（此设备上的工作台副本）。 */
  readonly database = input.required<AiaoRx>();
  /** 有编辑权但还没打开分支（停在主干镜像上）。 */
  readonly blocked = input(false);
  readonly t = useI18n().t;
}
