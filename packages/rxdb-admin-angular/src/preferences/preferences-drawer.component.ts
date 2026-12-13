import type { DrawerRow, PreferenceTab } from '@aiao/rxdb-admin';
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { LucideDynamicIcon, LucideX } from '@lucide/angular';
import { Button } from '@ui-sdk/angular/button';
import { Drawer, DrawerBackdrop, DrawerContent } from '@ui-sdk/angular/drawer';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/angular/tabs';
import { injectAdminShell, injectAdminStore, injectAdminText } from '../context';
import { AdminDockedPanelDirective } from '../docked-panel';
import { AdminRowControlComponent, STACKED_KINDS } from './controls.component';
import { AdminImportPanelComponent } from './import-panel.component';

const COPIED_MS = 1500;

/**
 * 偏好面板：由 schema 驱动的五个页签，页脚提供重置 / 复制 / 导入配置。
 *
 * @remarks
 * 桌面端宽度下停靠在右侧，占据一列、界面随之变窄，这样调整顶栏部件等设置时能实时看到页面上的变化
 * （非模态 `<aside>`，焦点与 Esc 由 `AdminDockedPanelDirective` 管理）；
 * 移动端宽度下仍是覆盖在页面上的模态抽屉（ui-sdk 抽屉：页面其余部分惰化、焦点陷在抽屉里，Esc、点击背景与关闭按钮都回写关闭状态）。
 * 页签是 ui-sdk 页签：方向键在页签间移动并选中。
 * 所在页签、导入状态在关闭再打开、以及跨过断点切换呈现方式时保留。
 */
@Component({
  selector: 'rxdb-admin-preferences-drawer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminDockedPanelDirective,
    AdminImportPanelComponent,
    AdminRowControlComponent,
    Button,
    Drawer,
    DrawerBackdrop,
    DrawerContent,
    LucideDynamicIcon,
    NgTemplateOutlet,
    Tabs,
    TabsList,
    TabsPanel,
    TabsTab
  ],
  host: { style: 'display: contents' },
  templateUrl: './preferences-drawer.component.html'
})
export class AdminPreferencesDrawerComponent {
  #copiedTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly shell = injectAdminShell();
  protected readonly t = injectAdminText();
  protected readonly ui = injectAdminStore(this.shell.ui);
  protected readonly mobile = injectAdminStore(this.shell.isMobile);
  protected readonly tabs = injectAdminStore(this.shell.drawer);
  protected readonly hasDiff = injectAdminStore(this.shell.preferences.hasDiff);
  protected readonly active = signal<PreferenceTab>('appearance');
  protected readonly importing = signal(false);
  protected readonly copyState = signal<'copy' | 'copied' | 'copyFailed'>('copy');
  protected readonly current = computed(() => this.tabs().find(tab => tab.id === this.active()) ?? this.tabs()[0]);
  protected readonly X = LucideX;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.#copiedTimer));
  }

  protected close(): void {
    this.shell.ui.setPreferencesOpen(false);
  }

  protected onOpenChange(event: { value: boolean }): void {
    if (!event.value) this.close();
  }

  protected onTab(id: string | null): void {
    if (id !== null) this.active.set(id as PreferenceTab);
  }

  /** 标题与控件独占一行（控件在标题下方）的设置行。 */
  protected isStacked(row: DrawerRow): boolean {
    return STACKED_KINDS.has(row.control.kind);
  }

  /** 部件与快捷键列表自带每一项的标签，设置行本身不渲染标题。 */
  protected isLabelled(row: DrawerRow): boolean {
    return row.control.kind !== 'widgets' && row.control.kind !== 'shortcuts';
  }

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.shell.preferences.exportJson());
      this.copyState.set('copied');
    } catch {
      this.copyState.set('copyFailed');
    }
    this.#copiedTimer = setTimeout(() => this.copyState.set('copy'), COPIED_MS);
  }
}
