import type { Provider } from '@angular/core';

import { githubWindowProviders } from '../i18n/github-app-i18n';
import {
  AppLoader,
  DesktopAppDefinition,
  DesktopAppManifest,
  DesktopAppRegistry,
  assertManifests
} from '../services/desktop-apps';
import { DESKTOP_APP_MANIFESTS } from './app-manifests';
import { loadGithubApp } from './github/load-github-app';
import { windowStylesheet } from './window-stylesheet';

type Manifests = typeof DESKTOP_APP_MANIFESTS;
type BuiltinAppId = { [K in keyof Manifests]: Manifests[K]['kind'] extends 'builtin' ? K : never }[keyof Manifests];

export const loadFinderApp = () => import('./finder/finder').then(module => module.FinderApp);

const loadTerminalStyles = windowStylesheet('terminal.css');

/**
 * 内置应用的装载函数（D-18）：每个应用一次动态导入，窗口真正打开时才下载它的 chunk。
 * Finder 启动时并行加载，启动后仍自动打开原有窗口。
 * 新增内置应用时漏登记装载函数编译不过。
 */
const BUILTIN_LOADERS: Readonly<Record<BuiltinAppId, AppLoader>> = {
  finder: loadFinderApp,
  terminal: () =>
    Promise.all([import('./terminal/terminal'), loadTerminalStyles()]).then(([module]) => module.TerminalApp),
  github: loadGithubApp,
  coding: () => import('./coding/coding').then(m => m.RemoteCodingApp),
  'local-chat': () => import('./local-chat/local-chat').then(m => m.LocalChatApp),
  'remote-files': () => import('./remote-files/remote-files').then(m => m.RemoteFilesApp),
  calculator: () => import('./calculator/calculator').then(m => m.CalculatorApp),
  about: () => import('./about/about').then(m => m.AboutApp),
  textedit: () => import('./textedit/textedit').then(m => m.TextEditApp),
  preview: () => import('./preview/preview').then(m => m.PreviewApp),
  notes: () => import('./notes/notes').then(m => m.NotesApp),
  calendar: () => import('./calendar/calendar').then(m => m.CalendarApp),
  safari: () => import('./safari/safari').then(m => m.SafariApp),
  music: () => import('./music/music').then(m => m.MusicApp),
  settings: () => import('./settings/settings').then(m => m.SettingsApp),
  mail: () => import('./mail/mail').then(m => m.MailApp),
  messages: () => import('./messages/messages').then(m => m.MessagesApp),
  maps: () => import('./maps/maps').then(m => m.MapsApp),
  photos: () => import('./photos/photos').then(m => m.PhotosApp),
  reminders: () => import('./reminders/reminders').then(m => m.RemindersApp),
  weather: () => import('./weather/weather').then(m => m.WeatherApp),
  stocks: () => import('./stocks/stocks').then(m => m.StocksApp),
  clock: () => import('./clock/clock').then(m => m.ClockApp),
  contacts: () => import('./contacts/contacts').then(m => m.ContactsApp),
  freeform: () => import('./freeform/load-freeform-app').then(m => m.loadFreeformApp()),
  podcasts: () => import('./podcasts/podcasts-app').then(m => m.PodcastsApp),
  tv: () => import('./shelf/tv/tv-app').then(m => m.TvApp),
  books: () => import('./books/books').then(m => m.BooksApp),
  appstore: () => import('./app-store/app-store').then(m => m.AppStore),
  facetime: () => import('./facetime/facetime').then(m => m.FaceTimeApp),
  activity: () => import('./activity-monitor/activity-monitor').then(m => m.ActivityMonitorApp),
  diskutil: () => import('./disk-utility/disk-utility').then(m => m.DiskUtilityApp),
  fontbook: () => import('./font-book/font-book').then(m => m.FontBookApp),
  voice: () => import('./voice-memos/voice-memos').then(m => m.VoiceMemosApp),
  saltline: () => import('./saltline/saltline').then(m => m.SaltlineApp)
};

/** 集成应用共用承载 Orbit 的窗口内容，打开集成应用的窗口时才装载（桌面启动不请求远程入口，也不下载 Orbit 的窗口组件）。 */
const WEB_APP_LOADER: AppLoader = () => import('./web-app/web-app').then(m => m.WebAppWindow);

/** 内置应用的窗口级附加 provider（壳层侧工厂，不打破应用 chunk 的懒加载边界）。 */
const WINDOW_PROVIDERS: Partial<Record<BuiltinAppId, () => readonly Provider[]>> = {
  github: githubWindowProviders
};

/** 清单加装载函数：内置应用按 id 取，集成应用共用一个，系统入口没有。 */
function bind(app: DesktopAppManifest): DesktopAppDefinition {
  if (app.kind === 'system') return app;
  const windowProviders = app.kind === 'builtin' ? WINDOW_PROVIDERS[app.id as BuiltinAppId] : undefined;
  return {
    ...app,
    load: app.kind === 'web' ? WEB_APP_LOADER : BUILTIN_LOADERS[app.id as BuiltinAppId],
    ...(windowProviders ? { windowProviders } : {})
  };
}

/** 应用登记表（D-10）：顺序与清单一致。 */
export const DESKTOP_APP_REGISTRY = Object.fromEntries(
  Object.values(DESKTOP_APP_MANIFESTS).map(app => [app.id, bind(app)])
) as DesktopAppRegistry;

/** 桌面页提供登记表时先校验清单，不合规直接报错。 */
export function desktopAppRegistry(): DesktopAppRegistry {
  assertManifests(DESKTOP_APP_MANIFESTS);
  return DESKTOP_APP_REGISTRY;
}
