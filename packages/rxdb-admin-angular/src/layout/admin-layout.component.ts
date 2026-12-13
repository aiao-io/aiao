import { menuTitleOf, type MenuNode, type WidgetKey } from '@aiao/rxdb-admin';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChild,
  effect,
  ElementRef,
  input,
  viewChild,
  type TemplateRef
} from '@angular/core';
import { injectAdminShell, injectAdminStore, injectAdminText, type AdminIcon } from '../context';
import { AdminLockScreenComponent } from '../lock/lock-screen.component';
import { AdminCommandPaletteComponent } from '../palette/command-palette.component';
import { AdminPreferencesDrawerComponent } from '../preferences/preferences-drawer.component';
import { AdminTabbarComponent } from '../tabbar/tabbar.component';
import { AdminWatermarkComponent } from '../watermark.component';
import { type HeaderWidgetTemplate } from '../widgets/header-widgets.component';
import { AdminPageDirective } from './admin-page.directive';
import { AdminFooterComponent } from './footer.component';
import { AdminHeaderComponent } from './header.component';
import { type MenuExtraTemplate } from './menu-tree.component';
import { AdminRemountDirective } from './remount.directive';
import { AdminSidebarComponent } from './sidebar.component';
import { AdminStatusBarComponent } from './status-bar.component';

const pathOf = (url: string): string => url.split(/[?#]/, 1)[0];

function restartEnterAnimation(element: HTMLElement): void {
  element.removeAttribute('data-entering');
  void element.offsetWidth;
  element.setAttribute('data-entering', 'true');
}

/**
 * 后台外壳布局：侧栏 / 顶栏 / 页签栏 / 内容区 / 页脚 / 状态栏，外加偏好抽屉、命令面板、锁屏与水印。
 * 布局模式、尺寸、显隐全部由外壳偏好驱动；路由库无关，应用只需传入当前地址并在 `navigate` 回调里跳转。
 *
 * @remarks
 * 内容投影：默认 `<ng-content>` 是页面内容（路由出口）；具名插槽 `[brandIcon]`（没有 Logo 图片时的品牌图标）、
 * `[headerStart]` / `[headerEnd]`（顶栏部件区前 / 后的扩展内容）、`[statusBarStart]` / `[statusBarEnd]`
 * （底部状态栏左 / 右的扩展内容，两侧都没有内容时不渲染状态栏）。菜单项右侧附加内容用 `menuExtra` 模板输入，
 * 模板上下文是菜单节点（`let-node`）。侧栏的扩展内容用 `sidebarStart` / `sidebarEnd` 模板输入：`sidebarStart`
 * 替代品牌区，`sidebarEnd` 放在折叠开关的位置（传入后折叠开关移到顶栏，顶栏保留菜单开关）。
 * 应用登记的自定义顶栏部件（`AdminShellOptions.widgets`）用 `headerWidget` 模板输入渲染，模板上下文是部件键
 * （`let-key`），部件的位置与显隐由偏好里的顶栏部件顺序决定。
 *
 * **刷新 = 重挂载**：React 以 `key={refreshKey}` 重建内容区；Angular 无法重建 `<ng-content>` 投影的内容，
 * 所以把页面内容放进 `*rxdbAdminPage`（{@link AdminPageDirective}）后，`shell.ui.refresh()` 会销毁并重建该模板实例。
 * 直接投影内容（不用该指令）时，刷新只重建 `.admin-page` 容器，**投影内容本身不会被重建**。
 *
 * @example
 * ```html
 * <rxdb-admin-layout [menu]="menu" [url]="url()" [navigating]="navigating()">
 *   <svg brandIcon [lucideIcon]="Database"></svg>
 *   <router-outlet *rxdbAdminPage />
 * </rxdb-admin-layout>
 * ```
 */
@Component({
  selector: 'rxdb-admin-layout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminCommandPaletteComponent,
    AdminFooterComponent,
    AdminHeaderComponent,
    AdminLockScreenComponent,
    AdminPreferencesDrawerComponent,
    AdminRemountDirective,
    AdminSidebarComponent,
    AdminStatusBarComponent,
    AdminTabbarComponent,
    AdminWatermarkComponent,
    NgTemplateOutlet
  ],
  host: { style: 'display: contents' },
  templateUrl: './admin-layout.component.html'
})
export class AdminLayoutComponent {
  readonly #shell = injectAdminShell();
  #lastPath: string | undefined;

  private readonly page = viewChild<ElementRef<HTMLElement>>('page');
  private readonly content = viewChild<ElementRef<HTMLElement>>('content');

  protected readonly t = injectAdminText();
  protected readonly layout = injectAdminStore(this.#shell.layout);
  protected readonly ui = injectAdminStore(this.#shell.ui);
  protected readonly prefs = injectAdminStore(this.#shell.preferences);
  protected readonly mobile = injectAdminStore(this.#shell.isMobile);
  protected readonly textRevision = injectAdminStore(this.#shell.text);
  /** 品牌名可能按宿主目录翻译（`brand.titleKey`），读文案修订号使语言切换后重新计算。 */
  protected readonly pageTitle = computed(() => {
    this.textRevision();
    return menuTitleOf(this.menu(), this.url()) ?? this.#shell.brandTitle;
  });
  /** 刷新计数：变化时重建页面容器与 `*rxdbAdminPage` 模板实例。 */
  protected readonly refreshKey = computed(() => this.ui().refreshKey);
  /** 侧栏底部被扩展位替换后，折叠开关移到顶栏。 */
  protected readonly alwaysToggleSidebar = computed(() => this.sidebarEnd() !== undefined);
  protected readonly pageTemplate = contentChild(AdminPageDirective);

  /** 导航菜单。须是稳定引用（`computed` / 字段），每次变更检测都新建数组会反复触发外壳更新。 */
  readonly menu = input.required<readonly MenuNode<AdminIcon>[]>();

  /** 可见导航树，缺省使用完整菜单。完整菜单仍用于页签标题与命令面板。 */
  readonly navigationMenu = input<readonly MenuNode<AdminIcon>[]>();

  /** 已移到其他区域的顶栏部件。 */
  readonly hiddenHeaderWidgets = input<readonly WidgetKey[]>();

  /** 渲染应用登记的自定义顶栏部件（`AdminShellOptions.widgets`）的模板，上下文是部件键；位置与显隐由偏好里的顺序决定。 */
  readonly headerWidget = input<HeaderWidgetTemplate>();

  /** 侧栏菜单上方的内容模板，替代品牌区。 */
  readonly sidebarStart = input<TemplateRef<unknown>>();

  /** 侧栏底部的内容模板；传入后，折叠开关移到顶栏。 */
  readonly sidebarEnd = input<TemplateRef<unknown>>();

  /** 显式控制顶栏菜单开关的显示，缺省按「提供了 sidebarEnd」推导；移动端始终显示。 */
  readonly menuToggle = input<boolean>();

  /** 当前路由地址（路径 + 查询串），路由变化时外壳据此同步页签、标题与面包屑。 */
  readonly url = input.required<string>();

  /** 导航进行中（懒加载路由、loader），驱动顶部进度条与加载遮罩。 */
  readonly navigating = input(false);

  /** 菜单项右侧附加内容的模板，上下文是菜单节点。 */
  readonly menuExtra = input<MenuExtraTemplate>();

  constructor() {
    effect(() => this.#shell.setMenu(this.menu()));
    effect(() => this.#shell.syncRoute(this.url()));
    effect(() => this.#shell.ui.setNavigating(this.navigating()));
    effect(() => {
      const path = pathOf(this.url());
      const page = this.page()?.nativeElement;
      const changed = this.#lastPath !== undefined && path !== this.#lastPath;
      this.#lastPath = path;
      if (changed && page) restartEnterAnimation(page);
    });
  }

  /**
   * 跳到主要内容：聚焦内容区而不是跟随 `href="#layout-content"` 导航——
   * Angular 应用的 `<base href>` 会把纯锚点链接解析成「根路径 + 锚点」，造成整页跳转。
   * @param event - 点击事件。
   */
  protected skipToContent(event: Event): void {
    event.preventDefault();
    this.content()?.nativeElement.focus();
  }
}
