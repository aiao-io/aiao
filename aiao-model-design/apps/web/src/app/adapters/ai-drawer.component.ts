import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { MODEL_DESIGNER_TRANSLATIONS } from '../model-designer/i18n';
import { AiDrawerService } from './ai-drawer.service';

/**
 * 全局 AI 抽屉组件
 *
 * 右侧抽屉容器，宽度 400px 可拖拽调整（min 320px / max 600px），移动端 ≤768px 时全屏覆盖。
 * 抽屉只是容器：标题、关闭等操作都在注册进来的面板自己的头部里，不再叠一层标题栏。
 *
 * 第一次打开后内容一直挂着，关上只是隐藏：再打开时草稿、滚动位置和展开状态都还在。
 *
 * 由 layout 的 `@defer (when aiDrawer.isOpen(); prefetch on idle)` 延迟加载：
 * 空闲时预取 chunk，真正实例化推迟到用户点开抽屉。原先写的 `on idle` 把两件事
 * 绑死了——主线程繁忙导致 `requestIdleCallback` 迟迟不触发时，用户点了也没有抽屉，
 * 而这个组件恰恰是**点了才需要**的。拆开后加载时机不变，且不再依赖 idle 一定会来。
 */
@Component({
  selector: 'aiao-ai-drawer',
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (drawer.isOpen()) {
      <!-- 移动端遮罩 -->
      <button
        class="fixed inset-0 z-40 cursor-default bg-black/20 backdrop-blur-sm md:hidden"
        [attr.aria-label]="t().ai.closePanel"
        (click)="drawer.close()"
        tabindex="-1"
        type="button"
      ></button>
    }

    <aside
      class="bg-base-100 border-base-300 fixed top-0 right-0 z-9 flex h-full flex-col border-l shadow-xl max-md:z-50 max-md:w-full"
      [attr.aria-label]="t().toolbar.ai"
      [class.hidden]="!drawer.isOpen()"
      [style.width.px]="isDesktop() ? drawer.drawerWidth() : undefined"
      data-testid="ai-drawer"
    >
      <!-- 拖拽手柄 -->
      <div
        class="hover:bg-primary/30 absolute top-0 -left-0.5 z-10 h-full w-1.5 cursor-col-resize max-md:hidden"
        (mousedown)="onResizeStart($event)"
      ></div>

      <div class="flex min-h-0 flex-1 flex-col">
        @if (drawer.hasContent()) {
          <ng-container [ngTemplateOutlet]="drawer.contentTemplate()!"></ng-container>
        }
      </div>
    </aside>
  `,
  host: {
    class: 'ai-drawer-host'
  }
})
export class AiDrawerComponent {
  readonly #isDesktop = signal(typeof window !== 'undefined' ? window.innerWidth > 768 : true);
  readonly #destroyRef = inject(DestroyRef);
  #activeResizeCleanup: (() => void) | null = null;

  protected readonly drawer = inject(AiDrawerService);
  protected readonly t = inject(MODEL_DESIGNER_TRANSLATIONS);

  readonly isDesktop = this.#isDesktop.asReadonly();

  constructor() {
    if (typeof window === 'undefined') return;

    const onResize = () => this.#isDesktop.set(window.innerWidth > 768);
    window.addEventListener('resize', onResize);
    this.#destroyRef.onDestroy(() => {
      window.removeEventListener('resize', onResize);
      this.#activeResizeCleanup?.();
    });
  }

  onResizeStart(e: MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = this.drawer.drawerWidth();

    const onMove = (ev: MouseEvent) => {
      const delta = startX - ev.clientX;
      const newWidth = Math.min(600, Math.max(320, startWidth + delta));
      this.drawer.drawerWidth.set(newWidth);
    };

    const cleanup = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      this.#activeResizeCleanup = null;
    };

    const onUp = () => cleanup();

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    this.#activeResizeCleanup = cleanup;
  }
}
