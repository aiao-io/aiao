import { bindDockedPanel } from '@aiao/rxdb-admin';
import { afterNextRender, DestroyRef, Directive, ElementRef, inject, input, output } from '@angular/core';

/**
 * 停靠面板（非模态 `<aside>`）的焦点与键盘：浏览器不替它管理，由这里补上——
 * 面板创建后把焦点移到标题，销毁时还给打开前聚焦的元素（用户已把焦点移到别处时不抢）；焦点在面板里（或已丢失）按 Esc 触发 `closed`。
 *
 * @remarks
 * 焦点在渲染之后才能移动：面板内容（含标题）要等这一轮渲染完成才存在，所以挂在 `afterNextRender` 上。
 *
 * 用法：`<aside rxdbAdminDockedPanel="#title" (closed)="close()">`，输入是面板里接收焦点元素的选择器（通常是带 `tabindex="-1"` 的标题）。
 */
@Directive({ selector: 'aside[rxdbAdminDockedPanel]' })
export class AdminDockedPanelDirective {
  readonly #panel = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** 面板里接收焦点的元素的选择器。 */
  readonly focusTarget = input.required<string>({ alias: 'rxdbAdminDockedPanel' });

  /** 焦点在面板里（或已丢失）按下 Esc 时触发。 */
  readonly closed = output<void>();

  constructor() {
    let release: (() => void) | undefined;
    afterNextRender(() => {
      const target = this.#panel.querySelector<HTMLElement>(this.focusTarget());
      if (target) release = bindDockedPanel(this.#panel, { focusTarget: target, onEscape: () => this.closed.emit() });
    });
    inject(DestroyRef).onDestroy(() => release?.());
  }
}
