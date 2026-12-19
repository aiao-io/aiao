import {
  bindSortableList,
  moveHiddenWidget,
  moveVisibleWidget,
  moveWidgetToHidden,
  moveWidgetToVisible,
  toggleWidgetHidden,
  visibleWidgets,
  type AdminPreferences,
  type WidgetKey
} from '@aiao/rx-admin';
import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, viewChild } from '@angular/core';
import { LucideDynamicIcon, LucideEye, LucideEyeOff, LucideGripVertical } from '@lucide/angular';
import { Button } from '@ui-sdk/angular/button';
import { injectAdminShell, injectAdminStore, injectAdminText } from '../context';

/**
 * 部件列表接收放下的区域：偏好抽屉的滚动容器 `.admin-drawer-body`。
 * 指针停在抽屉顶边或底边附近时浏览器会自动滚动抽屉，列表连同部件区从静止的指针下移走；
 * 滚动容器自己不随之移动，自动滚动能带到指针下的位置都在它里面，在那里放手照常提交（落点按指针相对列表的位置夹到最前或最后）。
 * @param list - 可见或已隐藏的部件列表。
 * @returns 抽屉的滚动容器。
 * @throws 列表不在 `.admin-drawer-body` 里：部件列表只渲染在偏好抽屉的页签面板里，找不到说明渲染位置错了，不退回更窄的区域。
 */
function drawerBody(list: HTMLElement): HTMLElement {
  const body = list.closest<HTMLElement>('.admin-drawer-body');
  if (body === null) throw new Error('部件列表必须渲染在偏好抽屉的 .admin-drawer-body 里');
  return body;
}

/**
 * 顶栏部件的顺序与显隐：拖动（与页签栏同样的占位与让位动画）或上下方向键调整顺序，眼睛按钮切换显隐；
 * 把一行拖到「已隐藏」列表上放下即隐藏，把隐藏的行拖回可见列表放下即显示（设置入口与登记为不可隐藏的自定义部件不可隐藏）。
 */
@Component({
  selector: 'rx-admin-widget-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, LucideDynamicIcon],
  host: { style: 'display: contents' },
  templateUrl: './widget-list.component.html'
})
export class AdminWidgetListComponent {
  readonly #shell = injectAdminShell();
  readonly #textRevision = injectAdminStore(this.#shell.text);

  private readonly list = viewChild<ElementRef<HTMLUListElement>>('list');
  private readonly hiddenList = viewChild<ElementRef<HTMLUListElement>>('hiddenList');

  protected readonly t = injectAdminText();
  protected readonly prefs = injectAdminStore(this.#shell.preferences);
  protected readonly widget = computed(() => this.prefs().widget);
  protected readonly visible = computed(() => visibleWidgets(this.widget()));
  protected readonly hidden = computed(() => {
    const { order, hidden } = this.widget();
    return order.filter(key => hidden.includes(key));
  });
  /** 不可隐藏的部件：设置入口与登记时标记为不可隐藏的自定义部件。 */
  protected readonly pinned = this.#shell.widgetCatalog.pinned;
  protected readonly Eye = LucideEye;
  protected readonly EyeOff = LucideEyeOff;
  protected readonly GripVertical = LucideGripVertical;

  constructor() {
    effect(onCleanup => {
      const disposers: Array<() => void> = [];
      const list = this.list()?.nativeElement;
      if (list) disposers.push(this.#bindVisible(list));
      const hiddenList = this.hiddenList()?.nativeElement;
      if (hiddenList) disposers.push(this.#bindHidden(hiddenList));
      if (disposers.length > 0) onCleanup(() => disposers.forEach(dispose => dispose()));
    });
  }

  /**
   * 部件在偏好里的名称：内置部件按当前语言翻译，自定义部件取登记的名称；读文案修订号使语言切换后重新渲染。
   * @param key - 部件键。
   * @returns 已翻译的名称。
   */
  protected label(key: WidgetKey): string {
    this.#textRevision();
    return this.#shell.widgetInfo(key).label;
  }

  /**
   * 不可隐藏部件的显隐按钮提示：设置入口有专门的说明，其余不可隐藏的部件用通用说明。
   * @param key - 部件键。
   * @returns 提示文案；可以隐藏的部件不带提示。
   */
  protected pinnedTitle(key: WidgetKey): string | null {
    if (!this.pinned.includes(key)) return null;
    return this.t(key === 'preferences' ? 'prefs.widgets.pinned' : 'prefs.widgets.pinnedItem');
  }

  protected toggle(key: WidgetKey): void {
    this.#shell.preferences.setPath('widget.hidden', toggleWidgetHidden(this.widget().hidden, key, this.pinned));
  }

  protected onKeyDown(event: KeyboardEvent, key: WidgetKey, inHidden: boolean): void {
    const delta =
      event.key === 'ArrowUp' ? -1
      : event.key === 'ArrowDown' ? 1
      : 0;
    if (delta === 0 || event.target !== event.currentTarget) return;
    event.preventDefault();
    // 下标按按键那一刻的偏好取，不用渲染时捕获的：连按时上一次重排可能还没渲染完
    const keys = inHidden ? this.hidden() : this.visible();
    const index = keys.indexOf(key);
    if (inHidden) this.#reorderHidden(index, index + delta);
    else this.#reorderVisible(index, index + delta);
    const rowId = (event.currentTarget as HTMLElement).id;
    requestAnimationFrame(() => document.getElementById(rowId)?.focus());
  }

  /**
   * 给可见部件列表绑定拖放排序：与页签栏共用 `bindSortableList`，被拖行原位留虚线占位、相邻行滑动让位，放下才写入偏好；
   * 拖到「已隐藏」列表上放下即隐藏（不可隐藏的部件不接收）；拖动期间偏好有任何变化（比如在别的标签里改了）就撤销预览。
   * @param list - 可见部件列表。
   * @returns 解绑函数。
   */
  #bindVisible(list: HTMLUListElement): () => void {
    return bindSortableList(list, {
      itemSelector: '.admin-widget-row',
      axis: 'y',
      zone: drawerBody(list),
      enabled: () => true,
      keys: () => this.visible(),
      onReorder: ({ from, to }) => this.#reorderVisible(from, to),
      sink: {
        list: () => this.hiddenList()?.nativeElement ?? null,
        itemSelector: '.admin-widget-row:not(.admin-widget-empty)',
        accept: key => !this.pinned.includes(key),
        onTransfer: (key, index) => this.#setWidget(moveWidgetToHidden(this.widget(), key, index))
      },
      watch: cancel => this.#shell.preferences.subscribe(() => cancel())
    });
  }

  /**
   * 给「已隐藏」列表绑定拖放排序：行内拖动排序，拖回可见列表上放下即显示。
   * @param list - 已隐藏部件列表。
   * @returns 解绑函数。
   */
  #bindHidden(list: HTMLUListElement): () => void {
    return bindSortableList(list, {
      itemSelector: '.admin-widget-row',
      axis: 'y',
      zone: drawerBody(list),
      enabled: () => true,
      keys: () => this.hidden(),
      onReorder: ({ from, to }) => this.#reorderHidden(from, to),
      sink: {
        list: () => this.list()?.nativeElement ?? null,
        onTransfer: (key, index) => this.#setWidget(moveWidgetToVisible(this.widget(), key, index))
      },
      watch: cancel => this.#shell.preferences.subscribe(() => cancel())
    });
  }

  #setWidget(next: AdminPreferences['widget']): void {
    this.#shell.preferences.setPath('widget', next);
  }

  #reorderVisible(from: number, to: number): void {
    this.#shell.preferences.setPath('widget.order', moveVisibleWidget(this.widget(), from, to));
  }

  #reorderHidden(from: number, to: number): void {
    this.#shell.preferences.setPath('widget.order', moveHiddenWidget(this.widget(), from, to));
  }
}
