import type { I18n } from '@aiao/rxdb-i18n';
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import { orUnreachable, WorkbenchUnreachable } from './workbench-unreachable';

const mocks = vi.hoisted(() => ({ shell: { i18n: undefined as unknown as I18n } }));

vi.mock('./workbench-shell', () => ({ workbenchShell: mocks.shell }));

/** 页面模块的占位。 */
@Component({ selector: 'app-page-stub', template: '' })
class PageStub {}

describe('工作台页面代码取不到时的说明页（ADMIN-US-237 AC#5）', () => {
  beforeEach(() => {
    mocks.shell.i18n = createWorkbenchI18n();
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    mocks.shell.i18n.destroy();
  });

  async function render() {
    const fixture = TestBed.createComponent(WorkbenchUnreachable);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const page = () => root.querySelector<HTMLElement>('[data-testid="space-unavailable"]');
    return { fixture, root, page };
  }

  it('导入成功时原样返回页面模块；取不到分包时换成说明页，不抛错', async () => {
    await expect(orUnreachable(async () => ({ default: PageStub }))()).resolves.toEqual({ default: PageStub });
    const failed = orUnreachable(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
    await expect(failed()).resolves.toEqual({ default: WorkbenchUnreachable });
  });

  it.each([
    [
      'Chromium',
      new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/space-page-AbC123.js')
    ],
    [
      'Firefox',
      new TypeError('error loading dynamically imported module: https://example.test/assets/space-page-AbC123.js')
    ],
    ['Safari', new TypeError('Importing a module script failed.')],
    [
      'Vite 预加载助手（分包的 CSS 取不到）',
      new Error('Unable to preload CSS for https://example.test/assets/entity-list-page-AbC123.css')
    ]
  ])('%s 的取包失败换成说明页，不抛错', async (_source, failure) => {
    const failed = orUnreachable(() => Promise.reject(failure));
    await expect(failed()).resolves.toEqual({ default: WorkbenchUnreachable });
  });

  it('分包自己的模块求值错误不是取包失败：原样拒绝，不伪装成离线说明页，也不再包一层', async () => {
    const evaluation = new TypeError("Cannot read properties of undefined (reading 'default')");
    await expect(orUnreachable(() => Promise.reject(evaluation))()).rejects.toBe(evaluation);
    const ordinary = new Error('boom');
    await expect(orUnreachable(() => Promise.reject(ordinary))()).rejects.toBe(ordinary);
    const thrown = 'not an error object';
    await expect(orUnreachable(() => Promise.reject(thrown))()).rejects.toBe(thrown);
  });

  it('离线时写明首次进入需要联网；文案委托工作台运行时翻译，语言切换后重绘', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    const { page } = await render();
    expect(page()?.dataset['reason']).toBe('offline-first-entry');
    expect(page()?.textContent).toContain('首次进入需要联网');
    await mocks.shell.i18n.setLocale('en');
    expect(page()?.textContent).not.toContain('首次进入需要联网');
  });

  it('联网时是载入失败并给出「重试」；销毁时清空宿主并退订语言切换', async () => {
    const { fixture, root, page } = await render();
    expect(page()?.dataset['reason']).toBe('load-failed');
    expect(root.querySelector('[data-testid="space-unavailable-retry"]')).not.toBeNull();
    expect(mocks.shell.i18n.changes$.observed).toBe(true);
    fixture.destroy();
    expect(mocks.shell.i18n.changes$.observed).toBe(false);
  });
});
