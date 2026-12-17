import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import {
  LucideDatabase as Database,
  LucideDynamicIcon,
  LucidePanelLeftClose as PanelLeftClose,
  LucidePanelLeftDashed as PanelLeftDashed
} from '@lucide/angular';
import { ThemeBtn } from '@modules/angular';
import { AppMenu } from './app-menu';
import { AppService } from './app.service';
import { BranchManager } from './branch-manager';

@Component({
  imports: [LucideDynamicIcon, ThemeBtn, AppMenu, BranchManager],
  selector: 'app-sidebar',
  template: `
    <div class="bg-base-300 flex items-center justify-between p-1">
      <div id="logo">
        <button
          class="btn btn-ghost btn-sm hover:border-transparent hover:bg-transparent"
          (click)="app.toggleSidebar()"
          aria-label="sidebar toggle"
        >
          <svg [lucideIcon]="Database" size="16"></svg>
          <span id="logo-name">AiaoRX</span>
        </button>
      </div>
      <button class="btn btn-ghost btn-sm" (click)="app.toggleSidebar()" aria-label="sidebar toggle">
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
        <app-branch-manager></app-branch-manager>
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
        overflow: hidden;
        #logo:hover {
          position: absolute;
          opacity: 0;
        }
        #logo-name {
          display: none;
        }
      }
      :has(.left-menu-pinned) :host {
        border-color: transparent;
        width: 240px;
        #logo:hover {
          position: initial;
          opacity: 1;
        }
        #logo-name {
          display: block;
        }
      }

      /* 窄屏：收起时不占宽度，展开时是盖在页面上的抽屉（相对 #layout-main 定位，与 dev-rx-angular 同口径） */
      @media (max-width: 767.98px) {
        :host {
          position: absolute;
          top: 0;
          bottom: 0;
          left: 0;
          z-index: 100;
          width: 0;
          border-right: none;
          background: var(--color-base-100);
        }

        :has(.left-menu-pinned) :host {
          width: min(80vw, 280px);
          border-right: 1px solid color-mix(in oklch, var(--color-base-content), transparent 90%);
          box-shadow: 2px 0 8px rgb(0 0 0 / 0.15);
        }
      }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AppSidebar {
  protected readonly PanelLeftClose = PanelLeftClose;
  protected readonly PanelLeftDashed = PanelLeftDashed;
  protected readonly Database = Database;

  protected readonly app = inject(AppService);
}
