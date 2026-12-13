import { observeHeaderDensity, type MenuNode, type WidgetKey } from '@aiao/rxdb-admin';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  input,
  viewChild,
  type TemplateRef
} from '@angular/core';
import { LucideDynamicIcon, LucideMenu } from '@lucide/angular';
import { Button } from '@ui-sdk/angular/button';
import { injectAdminShell, injectAdminStore, injectAdminText, type AdminIcon } from '../context';
import { AdminHeaderWidgetsComponent, type HeaderWidgetTemplate } from '../widgets/header-widgets.component';
import { AdminBrandComponent } from './brand.component';
import { AdminBreadcrumbComponent } from './breadcrumb.component';
import { AdminHeaderMenuComponent } from './header-menu.component';

/**
 * 顶栏：菜单开关、品牌（顶栏布局时）、水平菜单、面包屑与部件。内容最大化时不渲染。
 */
@Component({
  selector: 'rxdb-admin-header',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminBrandComponent,
    AdminBreadcrumbComponent,
    AdminHeaderMenuComponent,
    AdminHeaderWidgetsComponent,
    Button,
    LucideDynamicIcon,
    NgTemplateOutlet
  ],
  host: { style: 'display: contents' },
  templateUrl: './header.component.html'
})
export class AdminHeaderComponent {
  private readonly header = viewChild<ElementRef<HTMLElement>>('header');

  protected readonly shell = injectAdminShell();
  protected readonly t = injectAdminText();
  protected readonly layout = injectAdminStore(this.shell.layout);
  protected readonly ui = injectAdminStore(this.shell.ui);
  protected readonly prefs = injectAdminStore(this.shell.preferences);
  protected readonly isDark = injectAdminStore(this.shell.theme.isDark);
  protected readonly mobile = injectAdminStore(this.shell.isMobile);
  protected readonly semiDark = computed(() =>
    this.layout().semiDarkHeader && !this.isDark() ? this.shell.theme.darkName : undefined
  );
  protected readonly expanded = computed(() =>
    this.mobile() ? this.ui().drawerOpen : !this.layout().sidebarCollapsed
  );
  protected readonly Menu = LucideMenu;

  /** 菜单树（顶部导航模式渲染为水平菜单）。 */
  readonly menu = input.required<readonly MenuNode<AdminIcon>[]>();

  /** 品牌图标模板。 */
  readonly brandIcon = input<TemplateRef<unknown>>();

  /** 顶栏部件区之前的扩展内容模板。 */
  readonly start = input<TemplateRef<unknown>>();

  /** 顶栏部件区之后的扩展内容模板。 */
  readonly end = input<TemplateRef<unknown>>();

  /** 只要显示侧栏，就在顶栏保留开关（侧栏底部被扩展位替换时由布局传入）。 */
  readonly alwaysToggleSidebar = input(false);

  /** 显式控制菜单开关的显示（覆盖 {@link alwaysToggleSidebar} 的推导）；移动端始终显示。 */
  readonly menuToggle = input<boolean>();

  /** 已移到其他区域的部件。 */
  readonly hiddenWidgets = input<readonly WidgetKey[]>();

  /** 渲染应用登记的自定义顶栏部件（`AdminShellOptions.widgets`）的模板，按偏好里的顺序夹在内置部件之间。 */
  readonly widgetSlot = input<HeaderWidgetTemplate>();

  constructor() {
    // 顶栏的宽度会被侧栏与停靠的偏好面板挤窄：按它自己的宽度（而不是视口）回报疏密档；顶栏卸载时随之断开
    effect(onCleanup => {
      const element = this.header()?.nativeElement;
      if (element) onCleanup(observeHeaderDensity(element, density => this.shell.ui.setHeaderDensity(density)));
    });
  }
}
