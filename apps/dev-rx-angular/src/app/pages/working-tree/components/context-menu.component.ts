import { CommonModule } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  HostListener,
  input,
  output,
  viewChild
} from '@angular/core';
import { restoreFocus } from '../working-tree.focus-trap';
import { moveMenuFocus } from '../working-tree.menu-keys';

/** 右键菜单里的一项。 */
export interface WorkingTreeContextMenuItem {
  /** 页面上按它分发动作的键；分隔线占位项也用（互不重复即可）。 */
  readonly id: string;
  readonly label: string;
  /** 危险操作（丢弃）用红色字。 */
  readonly danger?: boolean;
  /** e2e 锚点；只有带测试语义的项才给。 */
  readonly testId?: string;
  /** 分隔线占位项：不渲染按钮（GitHub Desktop 菜单里动作与复制之间的横线）。 */
  readonly separator?: boolean;
}

/** 右键菜单的开合状态：位置 + 菜单项。 */
export interface WorkingTreeContextMenuState {
  readonly x: number;
  readonly y: number;
  readonly items: readonly WorkingTreeContextMenuItem[];
}

/** 菜单的预估尺寸；位置按它夹回视口内。 */
const MENU_WIDTH = 208;
const ITEM_HEIGHT = 30;
const SEPARATOR_HEIGHT = 9;

/**
 * GitHub Desktop 形态的右键菜单。
 *
 * @remarks
 * 内联渲染（fixed 定位在本页面 DOM 里），形态与分支下拉同源：透明背板点哪都关，
 * Escape 走 document 级监听。菜单项是 `<button role="menuitem">`，键盘可达。
 * 位置按视口夹回：贴边右键时菜单不会伸出窗口（GitHub Desktop 的同款行为）。
 *
 * 打开时焦点进第一项，方向键在各项之间移动（见 `moveMenuFocus`）；Tab 关闭菜单；关闭时焦点还给打开它的那一行。
 * 菜单开着时又在别处打开一次，焦点进新菜单，关闭后还给新的那一行。
 * 菜单自己不再弹浏览器的右键菜单：Windows 上菜单键在松开时才派发 `contextmenu`，那时焦点已经在菜单里。
 */
@Component({
  selector: 'app-working-tree-context-menu',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule],
  template: `
    @if (menu(); as menu) {
      <!-- 点外面关闭的透明背板（与分支菜单同一种形态） -->
      <div
        class="fixed inset-0 z-40"
        (click)="closeRequested.emit()"
        (keydown.escape)="closeRequested.emit()"
        aria-label="Close context menu"
        role="button"
        tabindex="0"
      ></div>
      <div
        class="gd-menu fixed z-50 py-1"
        #menuPanel
        [style.left.px]="clampedX()"
        [style.top.px]="clampedY()"
        [style.width.px]="MENU_WIDTH"
        (contextmenu)="$event.preventDefault()"
        (keydown)="onMenuKeydown(menuPanel, $event)"
        aria-label="Context menu"
        role="menu"
        tabindex="-1"
      >
        @for (item of menu.items; track item.id) {
          @if (item.separator === true) {
            <div class="gd-menu-divider" role="separator"></div>
          } @else {
            <button
              class="gd-menu-row"
              [attr.data-testid]="item.testId ?? null"
              [class.gd-btn-danger]="item.danger === true"
              (click)="itemSelected.emit(item)"
              role="menuitem"
              type="button"
            >
              {{ item.label }}
            </button>
          }
        }
      </div>
    }
  `
})
export class WorkingTreeContextMenuComponent {
  /** 打开菜单的那一行：焦点移进菜单之前记下，关闭时还给它 */
  #opener: Element | null = null;
  private readonly menuPanel = viewChild<ElementRef<HTMLElement>>('menuPanel');

  /** 夹回视口内的横坐标：贴右边缘右键时菜单完整可见。 */
  protected readonly clampedX = computed(() => {
    const menu = this.menu();
    if (menu === null) return 0;
    return Math.max(8, Math.min(menu.x, window.innerWidth - MENU_WIDTH - 8));
  });

  protected readonly clampedY = computed(() => {
    const menu = this.menu();
    if (menu === null) return 0;
    const height =
      menu.items.reduce((total, item) => total + (item.separator === true ? SEPARATOR_HEIGHT : ITEM_HEIGHT), 0) + 12;
    return Math.max(8, Math.min(menu.y, window.innerHeight - height - 8));
  });

  protected readonly MENU_WIDTH = MENU_WIDTH;

  readonly menu = input<WorkingTreeContextMenuState | null>(null);

  readonly itemSelected = output<WorkingTreeContextMenuItem>();
  readonly closeRequested = output<void>();

  constructor() {
    // 渲染之后再挪焦点：菜单开着时换了内容，新的菜单项要等模板更新完才在
    afterRenderEffect(() => {
      const menu = this.menu();
      const panel = this.menuPanel()?.nativeElement;
      if (menu === null || panel === undefined) {
        restoreFocus(this.#opener);
        this.#opener = null;
        return;
      }
      // 焦点已在菜单里则保留原来那个打开者
      if (!panel.contains(document.activeElement)) this.#opener = document.activeElement;
      panel.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    });
  }

  @HostListener('document:keydown.escape')
  onDocumentEscape(): void {
    if (this.menu() !== null) this.closeRequested.emit();
  }

  /** Tab 离开菜单即关闭，焦点回原行；方向键与 Home / End 在菜单项之间移动。 */
  protected onMenuKeydown(panel: HTMLElement, event: KeyboardEvent): void {
    if (event.key !== 'Tab') return moveMenuFocus(panel, event);
    event.preventDefault();
    this.closeRequested.emit();
  }
}
