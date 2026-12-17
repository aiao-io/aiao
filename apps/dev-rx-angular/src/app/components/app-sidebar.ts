import { useI18n } from '@aiao/rx-i18n-angular';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import {
  LucideDatabase as Database,
  LucideDynamicIcon,
  LucidePanelLeftClose as PanelLeftClose,
  LucidePanelLeftDashed as PanelLeftDashed,
  LucideSettings2 as Settings2
} from '@lucide/angular';
import { ThemeBtn } from '@modules/angular';
import { AppService } from '../app.service';
import { AppMenu } from './app-menu';
import { BranchManager } from './branch-manager';

@Component({
  imports: [LucideDynamicIcon, ThemeBtn, AppMenu, BranchManager],
  selector: 'app-sidebar',
  template: `
    <div class="bg-base-300 flex h-10 min-h-10 items-center justify-between p-1">
      <div id="logo">
        <button
          class="btn btn-ghost btn-sm hover:border-transparent hover:bg-transparent"
          [attr.aria-label]="i18n.t('shell.sidebarToggle')"
          (click)="app.toggleSidebar()"
        >
          <svg [lucideIcon]="Database" size="16"></svg>
          <span id="logo-name">AiaoRX</span>
        </button>
      </div>
      <button
        class="btn btn-ghost btn-sm"
        [attr.aria-label]="i18n.t('shell.sidebarToggle')"
        (click)="app.toggleSidebar()"
      >
        @if (app.$sidebarPinned()) {
          <svg [lucideIcon]="PanelLeftClose" size="16"></svg>
        } @else {
          <svg [lucideIcon]="PanelLeftDashed" size="16"></svg>
        }
      </button>
    </div>
    <div class="bg-base-200 flex-1 overflow-y-auto" [class.hide-scrollbar]="!app.$sidebarPinned()">
      <app-menu></app-menu>
    </div>
    <div class="bg-base-300 flex flex-col p-1">
      <div class="flex flex-row justify-between">
        @defer (on immediate) {
          <app-branch-manager></app-branch-manager>
        } @placeholder {
          <div class="branch-manager-placeholder h-8 w-40" aria-hidden="true"></div>
        }
        <div class="flex gap-1">
          <ao-theme-btn></ao-theme-btn>
        </div>
      </div>
    </div>
  `,
  styles: [
    `
      :host {
        border-right: 1px solid color-mix(in oklch, var(--color-base-content), transparent 90%);
        display: flex;
        flex-direction: column;
        transition: width 0.3s ease-in-out;
        width: 48px;
        flex-shrink: 0;
        overflow: hidden;
        #logo:hover {
          position: absolute;
          opacity: 0;
        }
        #logo-name,
        app-branch-manager,
        .branch-manager-placeholder {
          display: none;
        }
      }

      /* Desktop: pinned sidebar */
      :has(.left-menu-pinned) :host {
        border-color: transparent;
        width: 240px;
        #logo:hover {
          position: initial;
          opacity: 1;
        }
        #logo-name,
        app-branch-manager,
        .branch-manager-placeholder {
          display: block;
        }
      }

      /* Mobile: hidden by default, overlay when open
         absolute 锚定 #layout-main（移动端 position:relative 的应用区）而不是视口：
         Orbit嵌入（website）里 fixed top:0 会顶到宿主导航栏底下，抽屉头被遮。 */

      @media (max-width: 768px) {
        :host {
          position: absolute;
          top: 0;
          left: 0;
          bottom: 0;
          width: 0;
          z-index: 100;
          background: var(--color-base-100);
          box-shadow: none;
        }

        :has(.left-menu-pinned) :host {
          width: 80vw;
          max-width: 280px;
          border-right: 1px solid color-mix(in oklch, var(--color-base-content), transparent 90%);
          box-shadow: 2px 0 8px rgba(0, 0, 0, 0.15);
        }
      }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AppSidebar {
  protected readonly Settings2 = Settings2;
  protected readonly PanelLeftClose = PanelLeftClose;
  protected readonly PanelLeftDashed = PanelLeftDashed;
  protected readonly Database = Database;

  protected readonly app = inject(AppService);
  protected readonly i18n = useI18n();
}
