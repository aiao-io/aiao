import { Component, input, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { installSpaceAccessSwitch, resetSyncWorkbenches } from '@rxdb-admin-template/collaboration/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import { SpaceAccessGate } from './space-access-gate';

const mocks = vi.hoisted(() => ({ shell: { i18n: undefined as unknown } }));
vi.mock('./workbench-shell', () => ({ workbenchShell: mocks.shell }));

/** 门里放一个代表路由内容的探针。 */
@Component({
  selector: 'app-gate-host',
  imports: [SpaceAccessGate],
  template: `<app-space-access-gate [ready]="ready()"><p data-testid="route-content">内容</p></app-space-access-gate>`
})
class GateHost {
  readonly ready = input(true);
}

/** 打开一个地址，渲染门并等首帧完成。 */
async function gate(path: string, ready = true) {
  await TestBed.inject(Router).navigateByUrl(path);
  const fixture = TestBed.createComponent(GateHost);
  fixture.componentRef.setInput('ready', ready);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const page = () => root.querySelector<HTMLElement>('[data-testid="space-unavailable"]');
  const content = () => root.querySelector<HTMLElement>('[data-testid="route-content"]')!.parentElement!;
  const gateNode = () => root.querySelector<HTMLElement>('[data-testid="space-access-gate"]')!;
  return { fixture, root, page, content, gateNode };
}

describe('Angular 路由的门（ADMIN-US-242）', () => {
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

  it('编辑者直达成员与权限：地址不变，内容区是无权访问页，写明需要管理员与当前角色，路由内容不显示（AC#3）', async () => {
    installSpaceAccessSwitch(['read', 'edit', 'comment']);
    const { page, content, gateNode } = await gate('/members');
    expect(gateNode().dataset['feature']).toBe('members');
    expect(gateNode().dataset['open']).toBe('false');
    expect(page()?.dataset['reason']).toBe('missing-permission');
    expect(page()?.dataset['requiredRole']).toBe('admin');
    expect(page()?.dataset['currentRole']).toBe('editor');
    expect(page()?.textContent).toContain('这个页面需要管理员的角色。你当前是编辑者');
    expect(content().className).toContain('hidden');
    expect(TestBed.inject(Router).url).toBe('/members');
  });

  it('回到工作台的入口导航到工作台的第一个页面', async () => {
    installSpaceAccessSwitch(['read']);
    const { page, fixture } = await gate('/protection');
    page()!.querySelector<HTMLButtonElement>('[data-testid="space-unavailable-home"]')!.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/entities');
  });

  it('管理员放行：没有说明页，路由内容照常显示', async () => {
    installSpaceAccessSwitch(['read', 'edit', 'comment', 'review', 'merge', 'manage']);
    const { page, content, gateNode } = await gate('/members');
    expect(gateNode().dataset['open']).toBe('true');
    expect(page()).toBeNull();
    expect(content().className).not.toContain('hidden');
  });

  it('授权未知时直达成员与权限写明还没取到授权；取到授权后不刷新即按角色放开；其余页面常驻说明（AC#4）', async () => {
    const access = installSpaceAccessSwitch(null);
    const members = await gate('/members');
    expect(members.page()?.dataset['reason']).toBe('grants-unknown');
    expect(members.page()?.dataset['requiredRole']).toBeUndefined();
    access.set(['read', 'edit', 'comment', 'review', 'merge', 'manage']);
    await members.fixture.whenStable();
    expect(members.page()).toBeNull();
    expect(members.content().className).not.toContain('hidden');
    access.set(null);
    const changes = await gate('/pulls');
    expect(changes.page()).toBeNull();
    expect(changes.root.querySelector('[data-testid="grants-unknown-notice"]')?.textContent).toContain(
      '还没取到你在工作台的权限'
    );
  });

  it('工作台本机库还没打开时不下结论：放行，不显示说明页与常驻说明', async () => {
    installSpaceAccessSwitch(null);
    const { page, root, content } = await gate('/members', false);
    expect(page()).toBeNull();
    expect(root.querySelector('[data-testid="grants-unknown-notice"]')).toBeNull();
    expect(content().className).not.toContain('hidden');
  });

  it('角色中途变化走同一段代码：管理员被降为编辑者时，邀请成员页不刷新即换成无权访问页（ADMIN-US-233 AC#2）', async () => {
    const access = installSpaceAccessSwitch(['read', 'edit', 'comment', 'review', 'merge', 'manage']);
    const { page, fixture } = await gate('/invite');
    expect(page()).toBeNull();
    access.set(['read', 'edit', 'comment']);
    await fixture.whenStable();
    expect(page()?.dataset['reason']).toBe('missing-permission');
  });
});
