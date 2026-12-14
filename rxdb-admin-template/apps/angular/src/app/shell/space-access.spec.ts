import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Permission } from '@rxdb-admin-template/collaboration';
import { installSpaceAccessSwitch, resetSyncWorkbenches } from '@rxdb-admin-template/collaboration/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import { SpaceAccessGate } from './space-access-gate';
import { buildSpaceMenu } from './workbench-menu';

/**
 * 二次开发者的所需权限声明（ADMIN-US-242 AC#6）：注入一份声明（一个实体菜单与一个登记进工作台的自定义页面都要合并权），验证侧栏与
 * 路由的门。三端同名单测、同一组断言；浏览器层不为此另构建一套产物。
 */
const mocks = vi.hoisted(() => ({ shell: { i18n: undefined as unknown } }));
vi.mock('./workbench-shell', () => ({ workbenchShell: mocks.shell }));
vi.mock('../space-pages', async importOriginal => ({
  SPACE_PAGES: [
    // 模板自带的订单页（ADMIN-US-284）：`app.config.json` 的 `spaceAccess` 声明了它，登记表里少了它启动期校验即报错
    ...(await importOriginal<typeof import('../space-pages')>()).SPACE_PAGES,
    {
      segment: 'report',
      menu: { key: 'space-report', label: '报表', group: 'collaboration' },
      load: () => Promise.resolve({ default: class {} })
    }
  ]
}));
vi.mock('../entities/workbench-entities', async importOriginal => ({
  ...(await importOriginal<typeof import('../entities/workbench-entities')>()),
  SPACE_ACCESS: {
    'assets/AssetCategory': { requires: ['merge'] },
    'space-report': { requires: ['merge'] }
  }
}));

const known = (...held: Permission[]) => ({ status: 'known' as const, permissions: ['read', ...held] });
/** 菜单里的全部标识。 */
const ids = (nodes: readonly { id: string; children?: readonly { id: string }[] }[]): string[] =>
  nodes.flatMap(node => [node.id, ...ids(node.children ?? [])]);

@Component({
  selector: 'app-gate-host',
  imports: [SpaceAccessGate],
  template: `<app-space-access-gate [ready]="true"><p data-testid="route-content">内容</p></app-space-access-gate>`
})
class GateHost {}

/** 打开一个地址，渲染门，返回无权访问页（放行时为 null）。 */
async function gate(path: string) {
  await TestBed.inject(Router).navigateByUrl(path);
  const fixture = TestBed.createComponent(GateHost);
  await fixture.whenStable();
  const page = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[data-testid="space-unavailable"]');
  fixture.destroy();
  return page;
}

describe('所需权限的声明作用于工作台的菜单与路由（ADMIN-US-242 AC#6）', () => {
  beforeEach(() => {
    mocks.shell.i18n = createWorkbenchI18n();
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter([{ path: '**', children: [] }])]
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    resetSyncWorkbenches();
  });

  it('有合并权的角色看到声明了的实体菜单与登记的页面，其余角色看不到；页面接在「协作」组末尾', () => {
    const merger = ids(buildSpaceMenu(known('edit', 'comment', 'review', 'merge')));
    expect(merger).toContain('space-entity:assets/AssetCategory');
    expect(merger).toContain('space-report');
    const collaboration = buildSpaceMenu(known('merge')).find(group => group.id === 'space-collaboration');
    expect(collaboration?.children?.at(-1)).toMatchObject({
      id: 'space-report',
      route: '/report',
      testId: 'space-report'
    });
    for (const held of [known(), known('edit', 'comment'), known('comment', 'review')]) {
      const menu = ids(buildSpaceMenu(held));
      expect(menu).not.toContain('space-entity:assets/AssetCategory');
      expect(menu).not.toContain('space-report');
      // 没声明的实体照常出现
      expect(menu).toContain('space-entity:assets/Asset');
    }
  });

  it('直达声明了的地址：有合并权的角色放行，其余角色显示无权访问页并写明需要合并者', async () => {
    installSpaceAccessSwitch(['read', 'edit', 'comment']);
    for (const path of ['/entities/assets/AssetCategory', '/report']) {
      const page = await gate(path);
      expect(page?.dataset['reason'], path).toBe('missing-permission');
      expect(page?.dataset['requiredRole'], path).toBe('merger');
      expect(page?.dataset['currentRole'], path).toBe('editor');
    }
    expect(await gate('/entities/assets/Asset')).toBeNull();
    resetSyncWorkbenches();
    installSpaceAccessSwitch(['read', 'comment', 'merge']);
    expect(await gate('/report')).toBeNull();
  });
});
