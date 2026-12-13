import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  output
} from '@angular/core';
import { Menu, MenuContent, MenuItem } from '@ui-sdk/angular/menu';
import { injectAdminShell, injectAdminStore, injectAdminText } from '../context';
import { MENU_CONTENT_CLASS, MENU_ITEM_CLASS } from '../menu-styles';

/** 右键菜单的锚点：屏幕坐标与目标页签。 */
export interface TabMenuAnchor {
  /** 屏幕 X。 */
  readonly x: number;
  /** 屏幕 Y。 */
  readonly y: number;
  /** 目标页签键。 */
  readonly key: string;
}

interface Item {
  readonly id: string;
  readonly label: string;
  readonly disabled: boolean;
  readonly run: () => void;
}

/**
 * 页签右键菜单：关闭 / 刷新 / 固定 / 新窗口 / 关闭一侧 / 关闭其他 / 关闭全部 / 内容最大化。
 * 以 ui-sdk 的受控 Menu 呈现，锚定在右键点上：键盘导航、Esc、点击菜单外与窗口失焦由 ui-sdk 处理，滚动时由本组件关闭。
 * 停用的项仍可聚焦（`aria-disabled`），只是不能执行。
 */
@Component({
  selector: 'rxdb-admin-tab-context-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Menu, MenuContent, MenuItem],
  host: { style: 'display: contents' },
  templateUrl: './tab-context-menu.component.html'
})
export class AdminTabContextMenuComponent {
  readonly #shell = injectAdminShell();

  protected readonly t = injectAdminText();
  protected readonly tabsState = injectAdminStore(this.#shell.tabs);
  protected readonly ui = injectAdminStore(this.#shell.ui);
  protected readonly prefs = injectAdminStore(this.#shell.preferences);
  protected readonly index = computed(() => this.tabsState().tabs.findIndex(tab => tab.key === this.anchor().key));
  /** 目标页签；它已被关闭时为 `undefined`，菜单随之消失。 */
  protected readonly tab = computed(() => this.tabsState().tabs[this.index()]);
  /** 弹层锚定的屏幕坐标点。 */
  protected readonly point = computed(() => ({ x: this.anchor().x, y: this.anchor().y }));
  protected readonly contentClass = MENU_CONTENT_CLASS;
  protected readonly itemClass = MENU_ITEM_CLASS;
  protected readonly items = computed<Item[]>(() => {
    const tab = this.tab();
    if (!tab) return [];
    const shell = this.#shell;
    const { key } = this.anchor();
    const { tabs } = this.tabsState();
    const index = this.index();
    const t = this.t;
    return [
      { id: 'close', label: t('tabbar.close'), disabled: tab.pinned, run: () => shell.closeTab(key) },
      {
        id: 'reload',
        label: t('tabbar.reload'),
        disabled: false,
        run: () => {
          shell.activateTab(key);
          shell.ui.refresh();
        }
      },
      {
        id: 'pin',
        label: tab.pinned ? t('tabbar.unpin') : t('tabbar.pin'),
        disabled: false,
        run: () => shell.tabs.togglePin(key)
      },
      { id: 'openNew', label: t('tabbar.openNew'), disabled: false, run: () => shell.openTabInNewWindow(key) },
      {
        id: 'closeLeft',
        label: t('tabbar.closeLeft'),
        disabled: !tabs.slice(0, index).some(candidate => !candidate.pinned),
        run: () => shell.closeLeftTabs(key)
      },
      {
        id: 'closeRight',
        label: t('tabbar.closeRight'),
        disabled: !tabs.slice(index + 1).some(candidate => !candidate.pinned),
        run: () => shell.closeRightTabs(key)
      },
      {
        id: 'closeOthers',
        label: t('tabbar.closeOthers'),
        disabled: tabs.filter(candidate => candidate.key !== key && !candidate.pinned).length === 0,
        run: () => shell.closeOtherTabs(key)
      },
      {
        id: 'closeAll',
        label: t('tabbar.closeAll'),
        disabled: !tabs.some(candidate => !candidate.pinned),
        run: () => shell.closeAllTabs()
      },
      ...(this.prefs().tabbar.showMaximize ?
        [
          {
            id: 'maximize',
            label: this.ui().maximized ? t('tabbar.restore') : t('tabbar.maximize'),
            disabled: false,
            run: () => shell.ui.toggleMaximize()
          }
        ]
      : [])
    ];
  });

  /** 目标页签的锚点（屏幕坐标与页签键）。 */
  readonly anchor = input.required<TabMenuAnchor>();

  /** 菜单应当关闭（选择了某项、按了 Esc、点击了菜单外、滚动或窗口失焦）。 */
  readonly closed = output<void>();

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const close = (): void => this.closed.emit();
      window.addEventListener('scroll', close, true);
      destroyRef.onDestroy(() => window.removeEventListener('scroll', close, true));
    });
  }

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }
}
