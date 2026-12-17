import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import {
  LucideHouse as House,
  LucideListTodo as ListTodo,
  LucideDynamicIcon,
  LucideReceipt as Receipt,
  LucideStore as Store,
  type LucideIcon
} from '@lucide/angular';
import { AppService } from './app.service';

interface LinkMenuItem {
  type: 'link';
  title: string;
  path: string;
  icon: LucideIcon;
}

interface DividerMenuItem {
  type: 'divider';
  title: string;
}

type MenuItem = LinkMenuItem | DividerMenuItem;

@Component({
  selector: 'app-menu',
  imports: [RouterLink, RouterLinkActive, LucideDynamicIcon],
  template: `
    <ul class="menu bg-base-200 rounded-box w-full p-1">
      @for (item of menus; track item.type === 'link' ? item.path : item.title) {
        @if (item.type === 'divider') {
          <li class="menu-title">
            <span class="rx-menu-item">{{ item.title }}</span>
          </li>
        } @else {
          <li>
            <a [routerLink]="item.path" (click)="app.closeOverlaySidebar()" routerLinkActive="menu-active">
              <svg [lucideIcon]="item.icon" size="16"></svg>
              <span class="rx-menu-item">{{ item.title }}</span>
            </a>
          </li>
        }
      }
    </ul>
  `,
  styles: [
    `
      .menu-title {
        display: grid;
        grid-template-rows: 0fr;
        transition: grid-template-rows 0.3s ease-in-out;
        overflow: hidden;
        > * {
          overflow: hidden;
        }
      }
      .rx-menu-item {
        opacity: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        transition: opacity 0.3s ease-in-out;
      }
      :has(.left-menu-pinned) :host {
        .menu-title {
          grid-template-rows: 1fr;
        }
        .rx-menu-item {
          opacity: 1;
        }
      }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AppMenu {
  readonly app = inject(AppService);
  readonly menus = [
    {
      type: 'link',
      title: 'Home',
      path: '/home',
      icon: House
    },
    {
      type: 'divider',
      title: 'Todo Examples'
    },
    {
      type: 'link',
      title: 'Todo',
      path: '/todo',
      icon: ListTodo
    },
    {
      type: 'divider',
      title: 'Identity-scoped Sync'
    },
    {
      type: 'link',
      title: '商品目录（按身份同步）',
      path: '/catalog',
      icon: Store
    },
    {
      type: 'divider',
      title: 'Relational Sync'
    },
    {
      type: 'link',
      title: '订单（关系数据同步）',
      path: '/orders',
      icon: Receipt
    }
  ] satisfies readonly MenuItem[];
}
