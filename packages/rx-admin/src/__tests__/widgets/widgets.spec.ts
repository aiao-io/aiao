import { describe, expect, it, vi } from 'vitest';
import { defaultPreferences } from '../../preferences/defaults.js';
import { createMemoryStorage } from '../../storage.js';
import { FullscreenController, type FullscreenDocument } from '../../widgets/fullscreen.js';
import {
  LOCK_PASSWORD_KEY,
  LOCK_STATE_KEY,
  LockController,
  webCryptoHasher,
  type PasswordHasher
} from '../../widgets/lock.js';
import {
  TIMEZONE_REGIONS,
  TIMEZONE_ZONES,
  buildTimezoneEntries,
  cityOf,
  formatInTimezone,
  offsetOf,
  resolveTimezone,
  systemTimezone,
  timeInZone,
  timezoneOptions
} from '../../widgets/timezone.js';
import {
  DEFAULT_WATERMARK_OPTIONS,
  buildWatermarkSvg,
  resolveWatermarkContent,
  watermarkBackground
} from '../../widgets/watermark.js';
import {
  moveHiddenWidget,
  moveVisibleWidget,
  moveWidgetToHidden,
  moveWidgetToVisible,
  toggleWidgetHidden,
  visibleWidgets
} from '../../widgets/widget-order.js';

describe('部件排序', () => {
  const widget = (hidden: string[] = []) => ({
    ...defaultPreferences.widget,
    hidden: hidden as typeof defaultPreferences.widget.hidden
  });

  it('visibleWidgets 过滤隐藏项并保持顺序', () => {
    expect(visibleWidgets(widget(['timezone', 'lock']))).toEqual([
      'search',
      'language',
      'theme',
      'fullscreen',
      'refresh',
      'preferences'
    ]);
  });

  it('moveVisibleWidget 只在可见项内移动，隐藏项留在尾部', () => {
    const next = moveVisibleWidget(widget(['timezone']), 0, 2);
    expect(next.slice(0, 3)).toEqual(['language', 'theme', 'search']);
    expect(next.at(-1)).toBe('timezone');
    expect(next).toHaveLength(defaultPreferences.widget.order.length);
  });

  it('下标越界或不变返回原顺序副本', () => {
    const base = widget();
    expect(moveVisibleWidget(base, 0, 0)).toEqual(base.order);
    expect(moveVisibleWidget(base, -1, 2)).toEqual(base.order);
    expect(moveVisibleWidget(base, 0, 99)).toEqual(base.order);
    expect(moveVisibleWidget(base, 0, 0)).not.toBe(base.order);
  });

  it('toggleWidgetHidden 切换显隐，设置入口不可隐藏', () => {
    expect(toggleWidgetHidden([], 'lock')).toEqual(['lock']);
    expect(toggleWidgetHidden(['lock'], 'lock')).toEqual([]);
    expect(toggleWidgetHidden([], 'preferences')).toEqual([]);
  });

  it('toggleWidgetHidden 按传入的不可隐藏集合保护自定义部件', () => {
    const pinned = ['preferences', 'sync'];
    expect(toggleWidgetHidden([], 'sync', pinned)).toEqual([]);
    expect(toggleWidgetHidden(['sync'], 'sync', pinned)).toEqual(['sync']);
    expect(toggleWidgetHidden([], 'presence', pinned)).toEqual(['presence']);
  });

  it('自定义部件参与可见列表与重排', () => {
    const base = { order: [...defaultPreferences.widget.order, 'sync', 'bell'], hidden: ['lock'] };
    expect(visibleWidgets(base).slice(-3)).toEqual(['preferences', 'sync', 'bell']);
    const moved = moveVisibleWidget(base, 7, 0);
    expect(moved.slice(0, 2)).toEqual(['sync', 'search']);
    expect(moved.at(-1)).toBe('lock');
  });

  it('moveHiddenWidget 只在隐藏项内移动，可见项留在头部', () => {
    const base = { order: [...defaultPreferences.widget.order, 'sync', 'bell'], hidden: ['lock', 'bell'] };
    expect(moveHiddenWidget(base, 0, 1)).toEqual([
      'search',
      'language',
      'timezone',
      'theme',
      'fullscreen',
      'refresh',
      'preferences',
      'sync',
      'bell',
      'lock'
    ]);
    expect(moveHiddenWidget(base, 0, 0)).toEqual(base.order);
    expect(moveHiddenWidget(base, -1, 0)).toEqual(base.order);
  });

  it('moveWidgetToHidden 把可见部件移进隐藏区的指定位置', () => {
    const base = { order: [...defaultPreferences.widget.order, 'sync', 'bell'], hidden: ['lock'] };
    expect(moveWidgetToHidden(base, 'sync', 1)).toEqual({
      order: [
        'search',
        'language',
        'timezone',
        'theme',
        'fullscreen',
        'refresh',
        'preferences',
        'bell',
        'lock',
        'sync'
      ],
      hidden: ['lock', 'sync']
    });
    expect(moveWidgetToHidden(base, 'search', 0)).toEqual({
      order: [
        'language',
        'timezone',
        'theme',
        'fullscreen',
        'refresh',
        'preferences',
        'sync',
        'bell',
        'search',
        'lock'
      ],
      hidden: ['search', 'lock']
    });
    // 已在隐藏区或不在列表里的部件原样返回
    expect(moveWidgetToHidden(base, 'lock', 0)).toEqual(base);
    expect(moveWidgetToHidden(base, 'nope', 0)).toEqual(base);
  });

  it('moveWidgetToVisible 把隐藏部件移回可见区的指定位置', () => {
    const base = { order: [...defaultPreferences.widget.order, 'sync', 'bell'], hidden: ['lock'] };
    expect(moveWidgetToVisible(base, 'lock', 2)).toEqual({
      order: [
        'search',
        'language',
        'lock',
        'timezone',
        'theme',
        'fullscreen',
        'refresh',
        'preferences',
        'sync',
        'bell'
      ],
      hidden: []
    });
    expect(moveWidgetToVisible(base, 'lock', 0)).toEqual({
      order: [
        'lock',
        'search',
        'language',
        'timezone',
        'theme',
        'fullscreen',
        'refresh',
        'preferences',
        'sync',
        'bell'
      ],
      hidden: []
    });
    // 已在可见区或不在列表里的部件原样返回
    expect(moveWidgetToVisible(base, 'search', 0)).toEqual(base);
    expect(moveWidgetToVisible(base, 'nope', 0)).toEqual(base);
  });
});

describe('水印', () => {
  it('resolveWatermarkContent：显式内容优先，空白回退默认文案', () => {
    expect(resolveWatermarkContent('  机密  ', 'jimmy')).toBe('机密');
    expect(resolveWatermarkContent('   ', ' jimmy ')).toBe('jimmy');
    expect(resolveWatermarkContent('', '')).toBe('');
  });

  it('buildWatermarkSvg 带旋转与透明度，文案经 XML 转义', () => {
    const svg = buildWatermarkSvg(`<a href="x">&'</a>`);
    expect(svg).toContain('&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;');
    expect(svg).toContain(`rotate(${DEFAULT_WATERMARK_OPTIONS.rotate} 120 100)`);
    expect(svg).toContain(`rgba(120,120,120,${DEFAULT_WATERMARK_OPTIONS.alpha})`);
    expect(buildWatermarkSvg('x', { rotate: 0, alpha: 1, width: 10, height: 20 })).toContain('width="10" height="20"');
  });

  it('watermarkBackground 生成 CSS url，空文案返回空串', () => {
    expect(watermarkBackground('机密')).toMatch(/^url\("data:image\/svg\+xml;utf8,/);
    expect(watermarkBackground('')).toBe('');
  });
});

describe('时区', () => {
  const winter = new Date('2026-01-15T00:00:00Z');
  const summer = new Date('2026-07-15T00:00:00Z');

  it('offsetOf 含夏令时与半小时偏移', () => {
    expect(offsetOf('Asia/Shanghai', winter)).toBe('GMT+8');
    expect(offsetOf('UTC', winter)).toBe('GMT');
    expect(offsetOf('America/New_York', winter)).toBe('GMT-5');
    expect(offsetOf('America/New_York', summer)).toBe('GMT-4');
    expect(offsetOf('Asia/Kolkata', winter)).toBe('GMT+5:30');
  });

  it('timeInZone 为 24 小时制，午夜不是 24:00', () => {
    expect(timeInZone('Asia/Shanghai', new Date('2026-01-15T00:00:00Z'))).toBe('08:00');
    expect(timeInZone('UTC', new Date('2026-01-15T00:00:00Z'))).toBe('00:00');
  });

  it('cityOf 取最后一段并还原空格', () => {
    expect(cityOf('Asia/Shanghai')).toBe('Shanghai');
    expect(cityOf('America/Argentina/Buenos_Aires')).toBe('Buenos Aires');
    expect(cityOf('UTC')).toBe('UTC');
  });

  it('resolveTimezone：空串跟随浏览器时区', () => {
    expect(resolveTimezone('')).toBe(systemTimezone());
    expect(resolveTimezone('Asia/Tokyo')).toBe('Asia/Tokyo');
    expect(systemTimezone()).toMatch(/\S/);
  });

  it('formatInTimezone 按所选时区格式化', () => {
    expect(
      formatInTimezone(winter, 'Asia/Shanghai', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, 'en-GB')
    ).toBe('08:00');
    expect(formatInTimezone(winter, 'UTC')).toMatch(/2026/);
  });

  it('常用时区列表：分组齐全、无重复、条目带偏移', () => {
    const zones = TIMEZONE_ZONES.map(item => item.zone);
    expect(new Set(zones).size).toBe(zones.length);
    expect(new Set(TIMEZONE_ZONES.map(item => item.region))).toEqual(new Set(TIMEZONE_REGIONS));
    const entries = buildTimezoneEntries(winter);
    expect(entries.find(entry => entry.zone === 'Asia/Tokyo')).toEqual({
      zone: 'Asia/Tokyo',
      region: 'asia',
      city: 'Tokyo',
      offset: 'GMT+9'
    });
  });

  it('timezoneOptions：第一项跟随浏览器；当前值不在列表时补一项', () => {
    const options = timezoneOptions('', winter);
    expect(options[0]).toEqual({ value: '', labelKey: 'prefs.option.app.timezone.system' });
    expect(options).toHaveLength(TIMEZONE_ZONES.length + 1);
    expect(options.find(option => option.value === 'Asia/Shanghai')?.label).toBe('Shanghai · GMT+8');
    const custom = timezoneOptions('Asia/Kathmandu', winter);
    expect(custom[1]).toEqual({ value: 'Asia/Kathmandu', label: 'Kathmandu · GMT+5:45' });
    expect(timezoneOptions('Asia/Tokyo', winter)).toHaveLength(TIMEZONE_ZONES.length + 1);
  });
});

describe('FullscreenController', () => {
  const fakeDocument = () => {
    const listeners = new Set<() => void>();
    const doc = {
      fullscreenElement: null as unknown,
      fullscreenEnabled: true,
      documentElement: {
        requestFullscreen: vi.fn(async () => {
          doc.fullscreenElement = {};
          for (const listener of listeners) listener();
        })
      },
      exitFullscreen: vi.fn(async () => {
        doc.fullscreenElement = null;
        for (const listener of listeners) listener();
      }),
      addEventListener: (_: 'fullscreenchange', listener: () => void) => void listeners.add(listener),
      removeEventListener: (_: 'fullscreenchange', listener: () => void) => void listeners.delete(listener),
      listeners
    };
    return doc satisfies FullscreenDocument & { listeners: Set<() => void> };
  };

  it('toggle 进入与退出全屏，状态随 fullscreenchange 同步', async () => {
    const doc = fakeDocument();
    const controller = new FullscreenController(doc);
    expect(controller.isFullscreen.value).toBe(false);
    await controller.toggle();
    expect(controller.isFullscreen.value).toBe(true);
    await controller.toggle();
    expect(controller.isFullscreen.value).toBe(false);
    expect(doc.exitFullscreen).toHaveBeenCalledOnce();
  });

  it('用户按 Esc 退出（外部触发事件）也能同步', () => {
    const doc = fakeDocument();
    const controller = new FullscreenController(doc);
    doc.fullscreenElement = {};
    for (const listener of doc.listeners) listener();
    expect(controller.isFullscreen.value).toBe(true);
  });

  it('初始已是全屏则读取为 true；destroy 移除监听', () => {
    const doc = fakeDocument();
    doc.fullscreenElement = {};
    const controller = new FullscreenController(doc);
    expect(controller.isFullscreen.value).toBe(true);
    controller.destroy();
    expect(doc.listeners.size).toBe(0);
  });

  it('没有 document（SSR / 测试）时是空操作', async () => {
    const controller = new FullscreenController(undefined);
    await expect(controller.toggle()).resolves.toBeUndefined();
    expect(controller.isFullscreen.value).toBe(false);
    expect(controller.unsupported.value).toBe(true);
    expect(() => controller.destroy()).not.toThrow();
  });

  it('fullscreenEnabled 为 false（iframe 无权限等）时 unsupported 初值为 true', () => {
    const doc = fakeDocument();
    doc.fullscreenEnabled = false;
    const controller = new FullscreenController(doc);
    expect(controller.unsupported.value).toBe(true);
  });

  it('requestFullscreen 被拒绝时 toggle 不抛出，unsupported 置 true', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const doc = fakeDocument();
      doc.documentElement.requestFullscreen = vi.fn(async () => {
        throw new TypeError('Permissions check failed');
      });
      const controller = new FullscreenController(doc);
      await expect(controller.toggle()).resolves.toBeUndefined();
      expect(controller.isFullscreen.value).toBe(false);
      expect(controller.unsupported.value).toBe(true);
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });

  it('requestFullscreen 挂起时超时返回，unsupported 置 true', async () => {
    vi.useFakeTimers();
    try {
      const doc = fakeDocument();
      doc.documentElement.requestFullscreen = vi.fn(() => new Promise<void>(() => undefined));
      const controller = new FullscreenController(doc);
      const pending = controller.toggle();
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(pending).resolves.toBeUndefined();
      expect(controller.unsupported.value).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('后续真正进入全屏（含外部触发）时 unsupported 复位', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const doc = fakeDocument();
      doc.documentElement.requestFullscreen = vi.fn(async () => {
        throw new TypeError('NotAllowedError');
      });
      const controller = new FullscreenController(doc);
      await controller.toggle();
      expect(controller.unsupported.value).toBe(true);
      doc.fullscreenElement = {};
      for (const listener of doc.listeners) listener();
      expect(controller.unsupported.value).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('LockController', () => {
  const fakeHasher: PasswordHasher = { hash: async (password, salt) => `${salt}:${password}` };
  const create = (extra: Partial<ConstructorParameters<typeof LockController>[0]> = {}) => {
    const storage = createMemoryStorage();
    const listeners = new Set<(event: { key?: string | null }) => void>();
    const host = {
      addEventListener: (_: 'storage', listener: (event: { key?: string | null }) => void) =>
        void listeners.add(listener),
      removeEventListener: (_: 'storage', listener: (event: { key?: string | null }) => void) =>
        void listeners.delete(listener)
    };
    const lock = new LockController({ storage, hasher: fakeHasher, createSalt: () => 'salt', host, ...extra });
    return { lock, storage, listeners, host };
  };

  it('锁定后状态持久化；重建控制器仍是锁定', () => {
    const { lock, storage } = create();
    expect(lock.locked.value).toBe(false);
    lock.lock();
    expect(lock.locked.value).toBe(true);
    expect(storage.getItem(LOCK_STATE_KEY)).toBe('1');
    expect(new LockController({ storage }).locked.value).toBe(true);
  });

  it('setPassword 存加盐哈希并解锁；空密码立即报错', async () => {
    const { lock, storage } = create();
    expect(lock.hasPassword()).toBe(false);
    lock.lock();
    await lock.setPassword('hunter2');
    expect(lock.hasPassword()).toBe(true);
    expect(lock.locked.value).toBe(false);
    expect(JSON.parse(storage.getItem(LOCK_PASSWORD_KEY) ?? '{}')).toEqual({ salt: 'salt', hash: 'salt:hunter2' });
    await expect(lock.setPassword('')).rejects.toThrow(/must not be empty/);
  });

  it('unlockWith：正确解锁，错误保持锁定，未设置密码恒为 false', async () => {
    const { lock } = create();
    await expect(lock.unlockWith('x')).resolves.toBe(false);
    await lock.setPassword('hunter2');
    lock.lock();
    await expect(lock.unlockWith('wrong')).resolves.toBe(false);
    expect(lock.locked.value).toBe(true);
    await expect(lock.unlockWith('hunter2')).resolves.toBe(true);
    expect(lock.locked.value).toBe(false);
  });

  it('损坏的密码记录当作未设置', async () => {
    const { lock, storage } = create();
    storage.setItem(LOCK_PASSWORD_KEY, '{oops');
    await expect(lock.unlockWith('x')).resolves.toBe(false);
    storage.setItem(LOCK_PASSWORD_KEY, JSON.stringify({ salt: 1 }));
    await expect(lock.unlockWith('x')).resolves.toBe(false);
  });

  it('resetPassword 清除密码并解锁', async () => {
    const { lock } = create();
    await lock.setPassword('hunter2');
    lock.lock();
    lock.resetPassword();
    expect(lock.hasPassword()).toBe(false);
    expect(lock.locked.value).toBe(false);
  });

  it('忘记密码只删锁屏自己的两个键：同一存储里的偏好与应用数据原样保留', async () => {
    const storage = createMemoryStorage({ 'rx-admin-preferences': '{"theme":{"name":"dark"}}', 'app:draft': '草稿' });
    const removed: string[] = [];
    const recording = {
      ...storage,
      removeItem: (key: string) => {
        removed.push(key);
        storage.removeItem(key);
      }
    };
    const lock = new LockController({ storage: recording, hasher: fakeHasher, createSalt: () => 'salt' });
    await lock.setPassword('hunter2');
    lock.lock();
    removed.length = 0;
    lock.resetPassword();
    expect(removed.toSorted()).toEqual([LOCK_PASSWORD_KEY, LOCK_STATE_KEY].toSorted());
    expect(storage.getItem('rx-admin-preferences')).toBe('{"theme":{"name":"dark"}}');
    expect(storage.getItem('app:draft')).toBe('草稿');
  });

  it('其他标签改动锁定状态时同步；destroy 后不再监听', () => {
    const { lock, storage, listeners } = create();
    storage.setItem(LOCK_STATE_KEY, '1');
    for (const listener of listeners) listener({ key: LOCK_STATE_KEY });
    expect(lock.locked.value).toBe(true);
    storage.removeItem(LOCK_STATE_KEY);
    for (const listener of listeners) listener({ key: null });
    expect(lock.locked.value).toBe(false);
    for (const listener of listeners) listener({ key: 'other' });
    lock.destroy();
    expect(listeners.size).toBe(0);
  });

  it('默认使用随机盐（十六进制 32 位）', async () => {
    const storage = createMemoryStorage();
    const lock = new LockController({ storage, hasher: fakeHasher });
    await lock.setPassword('pw');
    const { salt } = JSON.parse(storage.getItem(LOCK_PASSWORD_KEY) ?? '{}') as { salt: string };
    expect(salt).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('webCryptoHasher', () => {
  it('同样的密码与盐得到同样的哈希，不同盐得到不同哈希', async () => {
    const a = await webCryptoHasher.hash('pw', 'aa');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await webCryptoHasher.hash('pw', 'aa')).toBe(a);
    expect(await webCryptoHasher.hash('pw', 'bb')).not.toBe(a);
    expect(await webCryptoHasher.hash('other', 'aa')).not.toBe(a);
  });

  it('环境缺少 Web Crypto 时抛出明确错误而不是退化为弱哈希', async () => {
    vi.stubGlobal('crypto', undefined);
    try {
      await expect(webCryptoHasher.hash('pw', 'aa')).rejects.toThrow(/Web Crypto is unavailable/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
