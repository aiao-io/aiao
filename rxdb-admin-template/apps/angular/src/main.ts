import { provideAdminShell } from '@aiao/rxdb-admin-angular';
import { provideI18n } from '@aiao/rxdb-i18n-angular';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, withEnabledBlockingInitialNavigation, withRouterConfig } from '@angular/router';
import { App } from './app/app';
import { routes } from './app/app.routes';
import { bindWorkbenchDescription } from './app/i18n/workbench-i18n';
import { workbenchShell } from './app/shell/workbench-shell';

const stopDescription = bindWorkbenchDescription(workbenchShell.i18n, document);
void bootstrapApplication(App, {
  providers: [
    // 离开拦截（ADMIN-US-237 AC#8、ADMIN-US-238 AC#4）拦下浏览器后退时，按历史记录的位置把地址退回原页面
    provideRouter(
      routes,
      withEnabledBlockingInitialNavigation(),
      withRouterConfig({ canceledNavigationResolution: 'computed' })
    ),
    provideI18n(workbenchShell.i18n),
    provideAdminShell(workbenchShell)
  ]
})
  .then(app => {
    app.onDestroy(() => {
      stopDescription();
      workbenchShell.destroy();
    });
  })
  .catch(error => console.error(error));
