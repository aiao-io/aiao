import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byteText, usageItems, usagePage } from './usage-view.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  vi.stubGlobal('document', window.document);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const items = (root: Element) =>
  [...root.querySelectorAll<HTMLElement>('[data-testid="settings-usage-item"]')].map(node => [
    node.dataset['item'],
    node.dataset['nearLimit'],
    node.textContent
  ]);

describe('「用量与配额」页（ADMIN-US-248 AC#4）', () => {
  it('两项各写用量、配额与百分比，数字带单位；达到 80% 的一项标明接近上限；合并让用量超过 100% 时如实显示', () => {
    expect(usageItems({ versions: 80, storage: 10 }, { versions: 100, storage: 100 })).toEqual([
      { item: 'versions', used: 80, quota: 100, percent: 80, nearLimit: true },
      { item: 'storage', used: 10, quota: 100, percent: 10, nearLimit: false }
    ]);
    expect(usageItems({ versions: 101, storage: 0 }, { versions: 100, storage: 1 })[0].percent).toBe(101);
    expect(byteText(512)).toBe('512 B');
    expect(byteText(1024 ** 3)).toBe('1.0 GiB');
    const root = usagePage({
      usage: { versions: 79, storage: 900 * 1024 ** 2 },
      limits: { versions: 100, storage: 1024 ** 3 },
      settings: { historyHint: 10_000 },
      readAt: Date.UTC(2026, 0, 1),
      online: true
    });
    expect(root.dataset['testid']).toBe('usage-page');
    expect(items(root)).toEqual([
      ['versions', 'false', '主干版本数：79 / 100 个版本（79%）'],
      ['storage', 'true', '存储：900.0 MiB / 1.0 GiB（87%）接近上限']
    ]);
    expect(root.querySelector('[data-testid="settings-usage"]')?.textContent).toContain(
      '配额由部署方设置；需要提高时联系部署方'
    );
    expect(root.querySelector('[data-testid="settings-usage-history-hint"]')).toBeNull();
    expect(root.querySelector('[data-testid="settings-usage-read-at"]')?.textContent).toMatch(/^上次读取：/);
  });

  it('主干版本数超过首次载入提示阈值时写明新设备首次进入需要下载全部历史；离线时写明显示的是上次读到的值；还没读到时写明正在读取', () => {
    const root = usagePage({
      usage: { versions: 12_000, storage: 0 },
      limits: { versions: 50_000, storage: 1024 ** 3 },
      settings: { historyHint: 10_000 },
      readAt: Date.UTC(2026, 0, 1),
      online: false
    });
    expect(root.querySelector('[data-testid="settings-usage-history-hint"]')?.textContent).toBe(
      '主干已有 12000 个版本：新设备首次进入需要下载全部历史'
    );
    expect(root.querySelector('[data-testid="settings-usage-read-at"]')?.textContent).toMatch(
      /^当前离线，显示的是上次读到的值/
    );
    expect(usagePage(null).textContent).toContain('正在读取用量…');
  });
});
