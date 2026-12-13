import { isBuiltinWidget, type WidgetKey } from '@aiao/rxdb-admin';
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, type TemplateRef } from '@angular/core';
import {
  LucideDynamicIcon,
  LucideLockKeyhole,
  LucideMaximize2,
  LucideMinimize2,
  LucideMonitor,
  LucideMoon,
  LucidePalette,
  LucideRotateCw,
  LucideSearch,
  LucideSettings2,
  LucideSun
} from '@lucide/angular';
import { Button } from '@ui-sdk/angular/button';
import { injectAdminShell, injectAdminStore, injectAdminText } from '../context';
import { AdminLanguageWidgetComponent, AdminTimezoneWidgetComponent } from './menu-widgets.component';

/** 自定义顶栏部件模板的上下文：`let-key` 即部件键。 */
export interface HeaderWidgetContext {
  /** 部件键（应用经 `AdminShellOptions.widgets` 登记的键）。 */
  readonly $implicit: WidgetKey;
}

/** 渲染应用登记的自定义顶栏部件的模板：按部件键提供内容，位置与显隐由偏好里的顺序决定。 */
export type HeaderWidgetTemplate = TemplateRef<HeaderWidgetContext>;

/**
 * 顶栏部件区：按偏好的顺序与显隐渲染内置部件（搜索、主题、语言、时区、全屏、刷新、锁屏与设置入口）
 * 与应用登记的自定义部件。
 *
 * @remarks
 * 每个部件都包在 `span.admin-widget[data-widget]` 里；自定义部件的内容来自 `widgetSlot` 模板，
 * 没有提供模板时只保留空的包裹元素。
 */
@Component({
  selector: 'rxdb-admin-header-widgets',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminLanguageWidgetComponent, AdminTimezoneWidgetComponent, Button, LucideDynamicIcon, NgTemplateOutlet],
  host: { style: 'display: contents' },
  templateUrl: './header-widgets.component.html'
})
export class AdminHeaderWidgetsComponent {
  protected readonly shell = injectAdminShell();
  protected readonly t = injectAdminText();
  protected readonly keys = injectAdminStore(this.shell.widgets);
  protected readonly shortcuts = injectAdminStore(this.shell.shortcuts.list);
  protected readonly prefs = injectAdminStore(this.shell.preferences);
  protected readonly isDark = injectAdminStore(this.shell.theme.isDark);
  protected readonly fullscreen = injectAdminStore(this.shell.fullscreen.isFullscreen);
  protected readonly fullscreenUnsupported = injectAdminStore(this.shell.fullscreen.unsupported);
  protected readonly ui = injectAdminStore(this.shell.ui);
  /** 搜索按钮上显示的键帽；快捷键被关闭时为空。 */
  protected readonly searchKeys = computed(() => {
    const shortcut = this.shortcuts().find(info => info.id === 'palette');
    return shortcut?.enabled ? shortcut.keys : [];
  });
  /** 可访问名称必须包含按钮上可见的全部文字（含键帽），否则语音控制用户喊不出按钮名（WCAG 2.5.3）。 */
  protected readonly searchLabel = computed(() => [this.t('widget.search'), ...this.searchKeys()].join(' '));
  protected readonly themeLabel = computed(
    () => `${this.t('widget.theme')}：${this.shell.theme.label(this.prefs().theme.name)}`
  );
  protected readonly themeIcon = computed(() => {
    const { name } = this.prefs().theme;
    if (name === 'system') return LucideMonitor;
    if (name === 'light') return LucideSun;
    if (name === 'dark') return LucideMoon;
    return this.isDark() ? LucideMoon : LucidePalette;
  });
  protected readonly Search = LucideSearch;
  protected readonly Maximize2 = LucideMaximize2;
  protected readonly Minimize2 = LucideMinimize2;
  protected readonly RotateCw = LucideRotateCw;
  protected readonly LockKeyhole = LucideLockKeyhole;
  protected readonly Settings2 = LucideSettings2;
  /**
   * 内置部件走各自的按钮，其余键交给 {@link widgetSlot}。模板借它把键收窄为内置键，再以 `@default never;`
   * 做穷尽检查：核心新增内置部件而这里漏写分支时，严格模板类型检查直接报错。
   */
  protected readonly isBuiltin = isBuiltinWidget;

  /** 按偏好顺序渲染的可见部件键。 */
  protected readonly visibleKeys = computed(() => this.keys().filter(key => !this.hidden()?.includes(key)));

  /** 已移到其他区域的部件（布局经顶栏传入）；在偏好的顺序与显隐之上再过滤掉。 */
  readonly hidden = input<readonly WidgetKey[]>();

  /** 渲染应用登记的自定义部件（`AdminShellOptions.widgets`）的模板，上下文是部件键；不提供时自定义部件不显示内容。 */
  readonly widgetSlot = input<HeaderWidgetTemplate>();
}
