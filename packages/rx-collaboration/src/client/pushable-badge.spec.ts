import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { press } from './press.testing.js';
import { mountPushableBadge, type PushableBadgeModule } from './pushable-badge.js';
import { ShellLocationSignal } from './shell-location.js';
import type { SyncWorkbench } from './sync-workbench.js';
import { useTranslation } from './translate.js';

const space = {
  kind: 'space' as const,
  teamId: 't',
  appId: 'a',
  name: '工作台',
  role: null,
  permissions: [],
  loading: false,
  databaseConnected: true
};
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
beforeEach(() => vi.stubGlobal('document', new Window().document));
afterEach(() => {
  useTranslation(undefined);
  vi.unstubAllGlobals();
});

/** 内核替身：只有 ↑N 与按实体的未推送数。 */
function setup(entity?: string, usage = false) {
  const signal = new ShellLocationSignal();
  const listeners = new Set<() => void>();
  let counts = {
    pushable: 3,
    pushableByEntity: { 'assets/Asset': 2, 'assets/AssetCategory': 1 } as Record<string, number>,
    attention: [] as readonly unknown[],
    quotaNearLimit: [] as readonly { item: string }[]
  };
  const workbench = {
    get state() {
      return counts as unknown as SyncWorkbench['state'];
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
  const module = { defaultSyncWorkbench: vi.fn(() => workbench as unknown as SyncWorkbench) };
  const load = vi.fn(async () => module as PushableBadgeModule);
  const host = document.createElement('span') as unknown as HTMLElement;
  const dispose = mountPushableBadge(host, { entity, usage, signal, load });
  const set = (next: Partial<typeof counts>) => {
    counts = { ...counts, ...next };
    for (const listener of [...listeners]) listener();
  };
  return { signal, load, host, dispose, set, listeners };
}

describe('侧栏菜单上的未推送条数（ADMIN-US-231 AC#1、AC#3）', () => {
  it('本机数据时不导入主入口、不渲染', async () => {
    const { load, host } = setup();
    await flush();
    expect(load).not.toHaveBeenCalled();
    expect(host.children).toHaveLength(0);
  });

  it('「我的修改」入口：进入工作台后显示 ↑N（my-changes-nav-count），读屏读带单位的说法；为 0 时不渲染', async () => {
    const { signal, host, set } = setup();
    signal.set(space);
    await flush();
    const count = host.querySelector<HTMLElement>('[data-testid="my-changes-nav-count"]');
    expect(count?.textContent).toBe('3');
    expect(count?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('.sr-only')?.textContent).toBe('未推送 3 条记录');
    set({ pushable: 0, pushableByEntity: {} });
    expect(host.children).toHaveLength(0);
  });

  it('按在菜单项的徽标上时来了刷新：菜单项照常收到点击，松开之后换上新的数', async () => {
    const { signal, host, set } = setup();
    const entry = document.createElement('a');
    const open = vi.fn();
    entry.addEventListener('click', open);
    entry.append(host as never);
    document.body.append(entry);
    signal.set(space);
    await flush();
    const count = () => host.querySelector<HTMLElement>('[data-testid="my-changes-nav-count"]');
    press(count, '未推送数', () => set({ pushable: 4 }));
    expect(open).toHaveBeenCalledOnce();
    await flush();
    expect(count()?.textContent).toBe('4');
  });

  it('实体菜单：显示该实体的未推送数（menu-pushable-count，带 data-entity），各实体之和等于 ↑N；没有修改的实体不渲染', async () => {
    const asset = setup('assets/Asset');
    const category = setup('assets/AssetCategory');
    const event = setup('assets/AssetEvent');
    for (const item of [asset, category, event]) item.signal.set(space);
    await flush();
    const read = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-testid="menu-pushable-count"]');
    expect(read(asset.host)?.textContent).toBe('2');
    expect(read(asset.host)?.dataset['entity']).toBe('assets/Asset');
    expect(read(category.host)?.textContent).toBe('1');
    expect(read(event.host)).toBeNull();
    expect(Number(read(asset.host)?.textContent) + Number(read(category.host)?.textContent)).toBe(3);
  });

  it('回到本机数据或载入中时卸载；导入回来时位置已变就不挂；卸载后不再订阅内核', async () => {
    const { signal, host, listeners, dispose } = setup();
    signal.set(space);
    await flush();
    expect(listeners.size).toBe(1);
    signal.set({ ...space, loading: true });
    expect(host.children).toHaveLength(0);
    expect(listeners.size).toBe(0);
    signal.set(space);
    signal.set({ kind: 'local' });
    await flush();
    expect(listeners.size).toBe(0);
    signal.set(space);
    await flush();
    dispose();
    expect(listeners.size).toBe(0);
    expect(host.children).toHaveLength(0);
  });

  it('「我的修改」入口上的需要处理数（ADMIN-US-232）：等于内核 attention 的条目数，带 data-count，读屏读「需要处理 n 项」；为 0 时不渲染；实体菜单上没有', async () => {
    const entry = setup();
    const entity = setup('assets/Asset');
    for (const item of [entry, entity]) item.signal.set(space);
    await flush();
    const count = () => entry.host.querySelector<HTMLElement>('[data-testid="sync-attention-count"]');
    expect(count()).toBeNull();
    entry.set({ attention: [{ id: 'a' }, { id: 'b' }] });
    entity.set({ attention: [{ id: 'a' }, { id: 'b' }] });
    expect(count()?.textContent).toBe('2');
    expect(count()?.dataset['count']).toBe('2');
    expect(count()?.getAttribute('aria-hidden')).toBe('true');
    expect([...entry.host.querySelectorAll('.sr-only')].map(node => node.textContent)).toEqual([
      '未推送 3 条记录',
      '需要处理 2 项'
    ]);
    expect(entity.host.querySelector('[data-testid="sync-attention-count"]')).toBeNull();
    // 没有未推送的修改时需要处理数照样显示
    entry.set({ pushable: 0, pushableByEntity: {} });
    expect(entry.host.querySelector('[data-testid="my-changes-nav-count"]')).toBeNull();
    expect(count()?.textContent).toBe('2');
    entry.set({ attention: [] });
    expect(count()).toBeNull();
  });

  it('「用量与配额」入口上的接近上限标记（ADMIN-US-248 AC#4）：任一项达到 80% 时写「接近上限」，data-items 列出哪几项；没有时不渲染，也不画未推送数', async () => {
    const { signal, host, set } = setup(undefined, true);
    signal.set(space);
    await flush();
    expect(host.children).toHaveLength(0);
    set({ quotaNearLimit: [{ item: 'versions' }, { item: 'storage' }] });
    const marker = host.querySelector<HTMLElement>('[data-testid="menu-settings-near-limit"]')!;
    expect(marker.textContent).toBe('接近上限');
    expect(marker.dataset['items']).toBe('versions storage');
    expect(host.querySelector('[data-testid="my-changes-nav-count"]')).toBeNull();
    set({ quotaNearLimit: [] });
    expect(host.children).toHaveLength(0);
  });
});
