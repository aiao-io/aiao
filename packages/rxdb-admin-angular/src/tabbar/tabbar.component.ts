import { bindTabbarDrag, bindTabbarOverflow, findMenuPath, type TabbarOverflow } from '@aiao/rxdb-admin';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild
} from '@angular/core';
import { LucideChevronDown, LucideDynamicIcon, LucidePin, LucideX } from '@lucide/angular';
import { Button } from '@ui-sdk/angular/button';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/angular/menu';
import { injectAdminShell, injectAdminStore, injectAdminText } from '../context';
import { interceptNavigation } from '../layout/intercept-navigation';
import { MENU_CONTENT_CLASS, MENU_ITEM_CLASS } from '../menu-styles';
import { AdminTabContextMenuComponent, type TabMenuAnchor } from './tab-context-menu.component';

/**
 * 页签栏：多页签、固定、拖拽 / 键盘排序、右键菜单、中键关闭、滚轮横向滚动；
 * 切换页面时自动滚到当前页签，放不下的页签收进最后的「更多页签」菜单。偏好关闭或还没有页签时不渲染。
 */
@Component({
  selector: 'rxdb-admin-tabbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminTabContextMenuComponent, Button, LucideDynamicIcon, Menu, MenuContent, MenuItem, MenuTrigger],
  host: { style: 'display: contents' },
  templateUrl: './tabbar.component.html'
})
export class AdminTabbarComponent {
  readonly #shell = injectAdminShell();
  readonly #injector = inject(Injector);
  /** 没有完整显示出来的页签键，由 {@link bindTabbarOverflow} 报告。 */
  readonly #hiddenKeys = signal<readonly string[]>([]);
  #overflow: TabbarOverflow | null = null;

  private readonly scroller = viewChild<ElementRef<HTMLUListElement>>('scroller');

  protected readonly t = injectAdminText();
  protected readonly contentClass = MENU_CONTENT_CLASS;
  protected readonly itemClass = MENU_ITEM_CLASS;
  protected readonly layout = injectAdminStore(this.#shell.layout);
  protected readonly prefs = injectAdminStore(this.#shell.preferences);
  protected readonly tabsState = injectAdminStore(this.#shell.tabs);
  protected readonly menu = injectAdminStore(this.#shell.menu);
  protected readonly tabbar = computed(() => this.prefs().tabbar);
  protected readonly visible = computed(() => this.layout().showTabbar && this.tabsState().tabs.length > 0);
  /** 没有完整显示出来的页签，按页签顺序。 */
  protected readonly hidden = computed(() => {
    const keys = this.#hiddenKeys();
    return this.tabsState().tabs.filter(tab => keys.includes(tab.key));
  });
  /** 页签图标取自它所在地址对应的菜单节点。 */
  protected readonly icons = computed(
    () => new Map(this.tabsState().tabs.map(tab => [tab.key, findMenuPath(this.menu(), tab.url).at(-1)?.icon] as const))
  );
  protected readonly anchor = signal<TabMenuAnchor | null>(null);
  protected readonly ChevronDown = LucideChevronDown;
  protected readonly Pin = LucidePin;
  protected readonly X = LucideX;

  constructor() {
    effect(onCleanup => {
      const list = this.scroller()?.nativeElement;
      if (!list) return;
      const unbindDrag = bindTabbarDrag(list, this.#shell.tabs, this.#shell.preferences);
      const binding = bindTabbarOverflow(list, this.#shell.tabs, keys => this.#hiddenKeys.set(keys));
      this.#overflow = binding;
      onCleanup(() => {
        this.#overflow = null;
        binding.dispose();
        unbindDrag();
      });
    });
  }

  protected closeMenu(): void {
    this.anchor.set(null);
  }

  protected close(key: string): void {
    this.#shell.closeTab(key);
  }

  protected activate(event: MouseEvent, key: string): void {
    interceptNavigation(event, () => this.#shell.activateTab(key));
  }

  /** 「更多页签」里的条目：被点的页签可能正是当前页签（被用户滚出了视口），此时切换页面没有任何变化，只能直接把它滚回来。 */
  protected selectHidden(event: MouseEvent, key: string): void {
    interceptNavigation(event, () => {
      this.#shell.activateTab(key);
      this.#overflow?.reveal(key);
    });
  }

  protected onContextMenu(event: MouseEvent, key: string): void {
    event.preventDefault();
    this.#openMenu(key, event.clientX, event.clientY);
  }

  protected onKeyDown(event: KeyboardEvent, key: string, index: number): void {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
      this.#openMenu(key, box.left, box.bottom);
    } else if (this.tabbar().draggable && event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      this.#shell.tabs.reorder(key, index + (event.key === 'ArrowLeft' ? -1 : 1));
      this.#refocus(key);
    }
  }

  protected onMouseDown(event: MouseEvent): void {
    if (event.button === 1 && this.tabbar().middleClickToClose) event.preventDefault();
  }

  protected onAuxClick(event: MouseEvent, key: string, pinned: boolean): void {
    if (event.button === 1 && this.tabbar().middleClickToClose && !pinned) {
      event.preventDefault();
      this.#shell.closeTab(key);
    }
  }

  protected onWheel(event: WheelEvent): void {
    if (this.tabbar().wheelable) this.scroller()?.nativeElement.scrollBy?.({ left: event.deltaY });
  }

  #openMenu(key: string, x: number, y: number): void {
    this.anchor.set({ key, x, y });
  }

  /**
   * `@for` 的 keyed 重排会把被聚焦页签的节点摘下再插回，浏览器因此让它失焦（实测：焦点掉回 body）。
   * 渲染完成后把焦点还给被移动的页签，键盘才能连续重排。
   * @param key - 被移动的页签键。
   */
  #refocus(key: string): void {
    afterNextRender(
      () => {
        const index = this.tabsState().tabs.findIndex(tab => tab.key === key);
        this.scroller()?.nativeElement.querySelectorAll<HTMLElement>('.admin-tab-title')[index]?.focus();
      },
      { injector: this.#injector }
    );
  }
}
