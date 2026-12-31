// JIT 编译器必须先于任何 Angular 包执行，不随导入排序移到后面
import '@angular/compiler';

import {
  ChangeDetectionStrategy,
  Component,
  inject,
  InjectionToken,
  provideZonelessChangeDetection
} from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import { describeAdminShell, type AdminShellHost } from '@modules/admin-shell-cases';
import {
  AdminLayoutComponent,
  AdminPageDirective,
  injectAdminStore,
  provideAdminShell,
  type AdminIcon
} from '../../index';
import './shell.css';

const HOST = new InjectionToken<AdminShellHost<AdminIcon>>('AdminShellHost');

@Component({
  selector: 'rx-admin-browser-host',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminLayoutComponent, AdminPageDirective],
  template: ` <rx-admin-layout [menu]="menu" [url]="url()"><p *rxAdminPage>页面内容</p></rx-admin-layout> `
})
class BrowserHostComponent {
  readonly #host = inject(HOST);
  readonly menu = this.#host.menu;
  readonly url = injectAdminStore(this.#host.url);
}

describeAdminShell<AdminIcon>('Angular', async host => {
  const app = await createApplication({
    providers: [provideZonelessChangeDetection(), provideAdminShell(host.shell), { provide: HOST, useValue: host }]
  });
  app.bootstrap(BrowserHostComponent, host.container);
  return () => app.destroy();
});
