import { createBootstrapScript, createMemoryStorage, visibleWidgets } from '@aiao/rxdb-admin';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  bindWorkbenchNavigator,
  createWorkbenchShell,
  HEADER_WIDGET_KEYS,
  HIDDEN_WIDGETS,
  isHeaderWidgetKey,
  normalizeSearchPageSize,
  readLegacyPreferences,
  SEARCH_PAGE_SIZE_KEY,
  SHOW_ACCOUNT_KEY,
  SHOW_MENU_TOGGLE_KEY,
  SHOW_SETTINGS_KEY,
  WORKBENCH_STORAGE_PREFIX,
  workbenchShell
} from './workbench-shell';

describe('workbench-shell', () => {
  it.each(['material', 'material-dark'])('%s 可通过主题卡片选择、持久化并在刷新后恢复', name => {
    const local = createMemoryStorage();
    const shell = createWorkbenchShell(undefined, { storage: { local }, host: {} });
    try {
      expect(shell.theme.options).toContainEqual({ name, dark: name === 'material-dark' });
      shell.preferences.setPath('theme.name', name);
      expect(shell.theme.resolved.value).toBe(name);
      shell.preferences.flush();
    } finally {
      shell.destroy();
    }
    const restored = createWorkbenchShell(undefined, { storage: { local }, host: {} });
    try {
      expect(restored.preferences.value.theme.name).toBe(name);
      expect(restored.theme.resolved.value).toBe(name);
    } finally {
      restored.destroy();
    }
  });

  it('页签键用协作包的 spaceTabKey：「我的修改」页的历史页签 /my-changes/history 与修改页签共用一个页签，点页签回到最近访问的地址（2026-12-11）', () => {
    const shell = createWorkbenchShell(undefined, {
      host: {},
      storage: { local: createMemoryStorage(), session: createMemoryStorage() }
    });
    try {
      shell.setMenu([
        { id: 'space-my-changes', label: '我的修改', route: '/my-changes' },
        { id: 'space-changes', label: '变更请求', route: '/pulls', aliases: ['/pull'] }
      ]);
      shell.syncRoute('/my-changes');
      shell.syncRoute('/pulls');
      shell.syncRoute('/my-changes/history?version=v1');
      expect(shell.tabs.value.tabs.map(tab => [tab.key, tab.url, tab.title])).toEqual([
        ['/my-changes', '/my-changes/history?version=v1', '我的修改'],
        ['/pulls', '/pulls', '变更请求']
      ]);
      expect(shell.tabs.value.activeKey).toBe('/my-changes');
      // 变更请求的每条详情仍各一个页签
      shell.syncRoute('/pull/p1');
      expect(shell.tabs.value.tabs.map(tab => tab.key)).toEqual(['/my-changes', '/pulls', '/pull/p1']);
    } finally {
      shell.destroy();
    }
  });

  it('导入非法语言标签时清洗偏好后同步运行时，不产生拒绝', () => {
    const shell = createWorkbenchShell(undefined, { host: {} });
    try {
      shell.preferences.setPath('app.locale', 'en');
      expect(shell.preferences.importJson('{"app":{"locale":"en_US"}}')).toEqual({ ok: true });
      expect(shell.preferences.value.app.locale).toBe('');
      expect(shell.i18n.locale).toBe('zh-Hans');
      expect(shell.i18n.t('entity.none')).toBe('没有可见实体');
    } finally {
      shell.destroy();
    }
  });

  it('普通偏好更新规范化合法语言，并清洗非法语言', () => {
    const shell = createWorkbenchShell(undefined, { host: {} });
    try {
      shell.preferences.update({ app: { locale: 'EN-us' } });
      expect(shell.preferences.value.app.locale).toBe('en');
      expect(shell.i18n.locale).toBe('en');
      expect(shell.i18n.t('entity.none')).toBe('No visible entities');
      shell.preferences.setPath('app.locale', 'en-US-US');
      expect(shell.preferences.value.app.locale).toBe('');
      expect(shell.i18n.locale).toBe('zh-Hans');
    } finally {
      shell.destroy();
    }
  });

  it.each([
    ['EN-us', 'en', 'en'],
    ['en_US', '', 'zh-Hans'],
    ['en-US-US', '', 'zh-Hans']
  ])('已持久化语言 %s 在恢复运行时前统一清洗', (locale, preference, runtimeLocale) => {
    const local = createMemoryStorage({
      [`${WORKBENCH_STORAGE_PREFIX}.preferences`]: JSON.stringify({ version: 1, values: { app: { locale } } })
    });
    const shell = createWorkbenchShell(undefined, { storage: { local }, host: {} });
    try {
      expect(shell.preferences.value.app.locale).toBe(preference);
      expect(shell.i18n.locale).toBe(runtimeLocale);
    } finally {
      shell.destroy();
    }
  });

  it('清除语言选择或重置偏好后恢复应用默认语言', () => {
    const shell = createWorkbenchShell(undefined, { host: {} });
    try {
      shell.preferences.setPath('app.locale', 'en');
      expect(shell.i18n.locale).toBe('en');
      shell.preferences.setPath('app.locale', '');
      expect(shell.i18n.locale).toBe('zh-Hans');
      shell.preferences.setPath('app.locale', 'en');
      shell.preferences.reset();
      expect(shell.i18n.locale).toBe('zh-Hans');
    } finally {
      shell.destroy();
    }
  });

  it('应用、模型和外壳共用语言，品牌与扩展偏好即时翻译', async () => {
    const shell = createWorkbenchShell(undefined, { host: {} });
    try {
      expect(shell.i18n.t('entity.none')).toBe('没有可见实体');
      await shell.i18n.setLocale('en');
      expect(shell.i18n.t('entity.none')).toBe('No visible entities');
      expect(shell.brandTitle).toBe('Workbench');
      expect(shell.i18n.t('common.save', undefined, 'rxdb-model')).toBe('Save');
      expect(shell.t('widget.language')).toBe('Switch language');
      const section = shell.drawer.value.find(tab => tab.id === 'extension')?.sections[0];
      expect(section?.title).toBe('Full-text search');
      expect(section?.rows[0]).toMatchObject({
        label: 'Results per page',
        hint: 'Number of results loaded at a time. Changes apply immediately.'
      });
    } finally {
      shell.destroy();
    }
  });

  it('语言选择由外壳偏好恢复，不需要连接业务数据库', () => {
    const local = createMemoryStorage({
      [`${WORKBENCH_STORAGE_PREFIX}.preferences`]: JSON.stringify({ version: 1, values: { app: { locale: 'en' } } })
    });
    const shell = createWorkbenchShell(undefined, { storage: { local }, host: {} });
    try {
      expect(shell.i18n.locale).toBe('en');
      expect(shell.i18n.t('entity.none')).toBe('No visible entities');
    } finally {
      shell.destroy();
    }
  });

  it('Vite 转换后的首屏脚本与外壳使用同一个存储键', async () => {
    const appRoot = resolve(import.meta.dirname, '../../..');
    const server = await createServer({
      configFile: resolve(appRoot, 'vite.config.mts'),
      server: { middlewareMode: true, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true, include: [] }
    });
    try {
      const template = readFileSync(resolve(appRoot, 'index.html'), 'utf8');
      const html = await server.transformIndexHtml('/index.html', template);
      expect(html).toContain(createBootstrapScript({ storageKey: `${WORKBENCH_STORAGE_PREFIX}.preferences` }));
      expect(html).not.toContain('%APP_');
    } finally {
      await server.close();
    }
  });

  it('旧键迁移：theme 与侧栏固定状态', () => {
    expect(readLegacyPreferences(createMemoryStorage())).toBeNull();
    expect(readLegacyPreferences(createMemoryStorage({ theme: 'dark', 'workbench-sidebar-pinned': '0' }))).toEqual({
      theme: { name: 'dark' },
      sidebar: { collapsed: true }
    });
    expect(readLegacyPreferences(createMemoryStorage({ theme: 'auto', 'workbench-sidebar-pinned': '1' }))).toBeNull();
    expect(readLegacyPreferences(createMemoryStorage({ theme: 'light' }))).toEqual({ theme: { name: 'light' } });
  });

  it('顶栏只留全局入口：语言、时区、主题、全屏、刷新、锁屏默认收起，偏好里打开语言后它回到顶栏（D-26，ADMIN-US-227 AC#1）', () => {
    expect([...HIDDEN_WIDGETS].sort()).toEqual(['fullscreen', 'language', 'lock', 'refresh', 'theme', 'timezone']);
    const shell = createWorkbenchShell(undefined, { storage: { local: createMemoryStorage() }, host: {} });
    try {
      // 平台部件只剩搜索与偏好入口；模板自己的检查更新、在线成员、通知三个部件排在搜索之后，偏好入口默认最后
      expect(visibleWidgets(shell.preferences.value.widget)).toEqual([
        'search',
        'sync',
        'presence',
        'bell',
        'preferences'
      ]);
      shell.preferences.setPath(
        'widget.hidden',
        shell.preferences.value.widget.hidden.filter(key => key !== 'language')
      );
      expect(visibleWidgets(shell.preferences.value.widget)).toEqual([
        'search',
        'language',
        'sync',
        'presence',
        'bell',
        'preferences'
      ]);
    } finally {
      shell.destroy();
    }
  });

  it('外壳带搜索条数扩展，默认 20；账号菜单、设置按钮与切换导航默认显示', () => {
    expect(workbenchShell.preferences.value.extension[SEARCH_PAGE_SIZE_KEY]).toBe(20);
    expect(workbenchShell.preferences.value.extension[SHOW_ACCOUNT_KEY]).toBe(true);
    expect(workbenchShell.preferences.value.extension[SHOW_SETTINGS_KEY]).toBe(true);
    expect(workbenchShell.preferences.value.extension[SHOW_MENU_TOGGLE_KEY]).toBe(true);
  });

  it('拓展页签的顶栏分组只列三个开关：账号菜单、设置按钮与切换导航；检查更新、在线成员、通知不可隐藏，没有开关', async () => {
    const shell = createWorkbenchShell(undefined, { storage: { local: createMemoryStorage() }, host: {} });
    try {
      const header = shell.drawer.value
        .find(tab => tab.id === 'extension')!
        .sections.find(section => section.title === '顶栏');
      expect(header?.rows.map(row => row.id)).toEqual([
        'extension.showAccount',
        'extension.showSettings',
        'extension.showMenuToggle'
      ]);
      expect(header?.rows.map(row => row.label)).toEqual(['显示账号菜单', '显示设置按钮', '显示切换导航按钮']);
      await shell.i18n.setLocale('en');
      expect(
        shell.drawer.value
          .find(tab => tab.id === 'extension')!
          .sections.find(section => section.title === 'Header')
          ?.rows.map(row => row.label)
      ).toEqual(['Show account menu', 'Show settings button', 'Show navigation toggle']);
    } finally {
      shell.destroy();
    }
  });

  it('检查更新、在线成员、通知登记为外壳的顶栏部件（2026-12-10 拍板）：排在平台部件之后、设置入口之前，可排序、不可隐藏，名称随语言', async () => {
    expect(HEADER_WIDGET_KEYS).toEqual(['sync', 'presence', 'bell']);
    expect(['sync', 'bell', 'search'].map(isHeaderWidgetKey)).toEqual([true, true, false]);
    const shell = createWorkbenchShell(undefined, { storage: { local: createMemoryStorage() }, host: {} });
    try {
      expect(shell.preferences.value.widget.order.slice(-4)).toEqual(['sync', 'presence', 'bell', 'preferences']);
      expect(shell.widgetCatalog.pinned).toEqual(['preferences', 'sync', 'presence', 'bell']);
      expect(visibleWidgets(shell.preferences.value.widget)).toEqual([
        'search',
        'sync',
        'presence',
        'bell',
        'preferences'
      ]);
      expect(HEADER_WIDGET_KEYS.map(key => shell.widgetInfo(key))).toEqual([
        { label: '同步（检查更新）', pinned: true },
        { label: '在线成员', pinned: true },
        { label: '通知', pinned: true }
      ]);
      // 隐藏记录（比如旧版本留下的）不生效，顺序可以调整并保留
      shell.preferences.update({ widget: { hidden: ['sync', 'lock'] } });
      expect(shell.preferences.value.widget.hidden).not.toContain('sync');
      shell.preferences.setPath('widget.order', [
        'bell',
        ...shell.preferences.value.widget.order.filter(k => k !== 'bell')
      ]);
      expect(visibleWidgets(shell.preferences.value.widget)[0]).toBe('bell');
      await shell.i18n.setLocale('en');
      expect(HEADER_WIDGET_KEYS.map(key => shell.widgetInfo(key).label)).toEqual([
        'Sync (check for updates)',
        'Online members',
        'Notifications'
      ]);
    } finally {
      shell.destroy();
    }
  });

  it('旧版本留下的显隐开关（showSync、showPresence、showBell）被忽略：三个部件照常显示', () => {
    const local = createMemoryStorage({
      [`${WORKBENCH_STORAGE_PREFIX}.preferences`]: JSON.stringify({
        version: 1,
        values: { extension: { showSync: false, showPresence: false, showBell: false } }
      })
    });
    const shell = createWorkbenchShell(undefined, { storage: { local }, host: {} });
    try {
      expect(visibleWidgets(shell.preferences.value.widget)).toEqual([
        'search',
        'sync',
        'presence',
        'bell',
        'preferences'
      ]);
    } finally {
      shell.destroy();
    }
  });

  it.each([
    [Number.NaN, 20],
    [3, 5],
    [55, 50],
    [7.4, 7],
    [' 30 ', 30],
    ['', 20]
  ])('运行时归一化被篡改的搜索条数 %s 为 %s', (value, expected) => {
    expect(normalizeSearchPageSize(value)).toBe(expected);
  });

  it('跳转延迟绑定到路由器', () => {
    const urls: string[] = [];
    bindWorkbenchNavigator(url => void urls.push(url));
    workbenchShell.navigate('/search');
    expect(urls).toEqual(['/search']);
  });
});
