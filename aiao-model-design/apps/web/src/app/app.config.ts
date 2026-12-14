import { provideRxDB } from '@aiao/rxdb-angular';
import { ApplicationConfig, provideBrowserGlobalErrorListeners, signal } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { AiDrawerService } from './adapters/ai-drawer.service';
import { AGENT_PROVIDERS } from './agent-providers';
import { appRoutes } from './app.routes';
import { createDesignerDatabase } from './database';
import { MODEL_DESIGNER_TRANSLATIONS, ZH_TRANSLATIONS } from './model-designer/i18n';
import { AI_DRAWER_ADAPTER, MODEL_DESIGNER_CONFIG } from './model-designer/interfaces/designer.interface';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // withComponentInputBinding 不可移除：canvas/table 页的 entityId 靠路由参数绑定到 input()，
    // 缺失时 entityId 永远为 undefined——画布页会清空选中、表格页元数据表单永不渲染。
    provideRouter(appRoutes, withComponentInputBinding()),
    provideRxDB(createDesignerDatabase),
    { provide: MODEL_DESIGNER_CONFIG, useValue: { isDarkMode: signal(false), theme: signal('light') } },
    { provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) },
    { provide: AI_DRAWER_ADAPTER, useExisting: AiDrawerService },
    ...AGENT_PROVIDERS
  ]
};
