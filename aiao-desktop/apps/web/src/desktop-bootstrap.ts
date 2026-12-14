import { ApplicationConfig, CSP_NONCE } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { desktopAppConfig } from './app/app.config';
import { loadFinderApp } from './app/apps/registry';
import { windowStylesheet } from './app/apps/window-stylesheet';
import { prepareBrowserSqlite } from './app/data/desktop-database';
import { prepareBrowserInitialWorkspace } from './app/data/desktop-starter-browser';
import { INITIAL_WORKSPACE_SHA256 } from './app/data/desktop-starter-version';
import { destroyDesktopI18n, shouldAwaitZhCatalog, warmDesktopZhCatalog } from './app/i18n/desktop-i18n';
import { destroyGithubAppI18n } from './app/i18n/github-app-i18n';
import { DESKTOP_LAYOUT_SESSION_ID } from './app/services/browser-session-restore';
import { NATIVE_DOWNLOAD_HOST } from './app/services/native-downloads';
import { NATIVE_EXIT_HOST } from './app/services/native-exit';
import { NATIVE_UPDATE_HOST } from './app/services/native-update';

const loadDesktopStyles = windowStylesheet('desktop-shell.css');

export async function prepareDesktop(native: boolean, nonce: string | undefined): Promise<ApplicationConfig> {
  // Finder 与连库并行预热，加载失败交由窗口自己的装载流程报告。
  void loadFinderApp().catch(() => undefined);
  if (!native) {
    document.documentElement.style.touchAction = 'pan-x pan-y';
    window.addEventListener(
      'wheel',
      event => {
        if (event.ctrlKey) event.preventDefault();
      },
      { capture: true, passive: false }
    );
  }
  const zhCatalog = shouldAwaitZhCatalog(navigator.language) ? warmDesktopZhCatalog() : undefined;
  const tauriModule = native ? import('./app/data/desktop-tauri-workspace') : undefined;
  const prepareBrowser = !native && !import.meta.env.DEV;
  const initialWorkspace =
    !prepareBrowser ? undefined : (
      prepareBrowserInitialWorkspace(INITIAL_WORKSPACE_SHA256, document.baseURI).catch((error: unknown) => {
        console.warn('The built-in desktop volume could not be prepared.', error);
      })
    );
  const browserSqlite = prepareBrowser ? prepareBrowserSqlite(document.baseURI) : undefined;
  void browserSqlite?.catch(() => undefined);
  const [tauri] = await Promise.all([tauriModule, zhCatalog, initialWorkspace, loadDesktopStyles()]);
  const config = desktopAppConfig(tauri ? await tauri.prepareTauriDesktopBackend() : undefined, browserSqlite);
  if (tauri) {
    config.providers.push(
      { provide: NATIVE_EXIT_HOST, useValue: tauri.tauriExitHost },
      { provide: NATIVE_DOWNLOAD_HOST, useValue: tauri.tauriDownloadHost },
      { provide: NATIVE_UPDATE_HOST, useValue: tauri.tauriUpdateHost },
      // 安装版工作区在宿主中独占持有，进程重开后仍是同一个桌面会话。
      { provide: DESKTOP_LAYOUT_SESSION_ID, useValue: 'native-desktop' }
    );
  }
  if (nonce) config.providers.push({ provide: CSP_NONCE, useValue: nonce });
  return config;
}

export async function mountDesktop(config: ApplicationConfig): Promise<void> {
  const appRef = await bootstrapApplication(App, config);
  appRef.onDestroy(() => {
    destroyGithubAppI18n();
    destroyDesktopI18n();
  });
}

/** 桌面揭开后再暖离线缓存，避免安装版的全量预取与首屏资源争带宽。 */
export function startDesktopPrefetch(native: boolean): void {
  if (native || import.meta.env.DEV) return;
  let installed = false;
  const rememberInstall = () => (installed = true);
  window.addEventListener('appinstalled', rememberInstall, { once: true });
  void import('./app/services/ngsw-prefetch')
    .then(({ startNgswPrefetch }) => startNgswPrefetch(installed))
    .catch(console.warn)
    .finally(() => window.removeEventListener('appinstalled', rememberInstall));
}
