import type { I18n } from '@aiao/rxdb-i18n';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { PushableBadgeOptions } from '@rxdb-admin-template/collaboration/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import { PushableBadge } from './pushable-badge';
import { buildSpaceMenu, pushableBadgeOf } from './workbench-menu';

const mocks = vi.hoisted(() => ({
  shell: { i18n: undefined as unknown as I18n },
  dispose: vi.fn<() => void>(),
  mount: vi.fn<(host: HTMLElement, options: PushableBadgeOptions) => () => void>()
}));

vi.mock('@rxdb-admin-template/collaboration/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@rxdb-admin-template/collaboration/auth')>()),
  mountPushableBadge: mocks.mount
}));
vi.mock('./workbench-shell', () => ({ workbenchShell: mocks.shell }));

describe('侧栏菜单上的未推送条数（ADMIN-US-231）', () => {
  beforeEach(() => {
    mocks.shell.i18n = createWorkbenchI18n();
    mocks.mount.mockReset().mockReturnValue(mocks.dispose);
    mocks.dispose.mockReset();
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    mocks.shell.i18n.destroy();
  });

  it('「我的修改」入口挂 ↑N、实体组里的实体挂该实体的未推送数，其余菜单项不挂', () => {
    const menu = buildSpaceMenu({ status: 'known', permissions: ['read', 'edit'] });
    const items = menu.flatMap(node => [node, ...(node.children ?? [])]);
    const myChanges = items.find(node => node.id === 'space-my-changes');
    expect(myChanges?.testId).toBe('space-my-changes');
    expect(pushableBadgeOf('space-my-changes')).toEqual({});
    const entities = menu.flatMap(node =>
      ['space-assets', 'space-planning', 'space-catalog'].includes(node.id) ? (node.children ?? []) : []
    );
    expect(entities.at(-1)?.id).toBe('space-orders');
    expect(entities.map(node => pushableBadgeOf(node.id))).toEqual([
      { entity: 'assets/Asset' },
      { entity: 'assets/AssetCategory' },
      { entity: 'assets/AssetEvent' },
      { entity: 'planning/Milestone' },
      { entity: 'planning/Project' },
      { entity: 'catalog/CatalogItem' },
      undefined
    ]);
    const unbadged = [
      'space-changes',
      'space-assets',
      'space-planning',
      'space-catalog',
      'entity:assets/Asset',
      'dashboard'
    ];
    for (const id of unbadged) expect(pushableBadgeOf(id)).toBeUndefined();
  });

  it('宿主把实体交给协作包的徽标，翻译委托工作台运行时；卸载时释放', async () => {
    const fixture = TestBed.createComponent(PushableBadge);
    fixture.componentRef.setInput('entity', 'assets/Asset');
    await fixture.whenStable();
    expect(mocks.mount).toHaveBeenCalledOnce();
    const [host, options] = mocks.mount.mock.calls[0]!;
    expect(host.tagName).toBe('SPAN');
    expect(options.entity).toBe('assets/Asset');
    expect(options.translate?.('collaboration.未推送 {v0} 条记录', { v0: '2' })).toBe('未推送 2 条记录');
    fixture.destroy();
    expect(mocks.dispose).toHaveBeenCalledOnce();
    const plain = TestBed.createComponent(PushableBadge);
    await plain.whenStable();
    expect(mocks.mount.mock.calls[1]![1].entity).toBeUndefined();
  });
});
