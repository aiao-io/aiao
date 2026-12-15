import { AiaoRx, SyncType } from '@aiao/rx';
import { DEFAULT_DIALOG_CONFIG, Dialog } from '@angular/cdk/dialog';
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpaceDatabase } from './space-database';

vi.mock('@aiao/rx-i18n-angular', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

/** 对话框内容的替身（实体页的详情与新建对话框）。 */
@Component({ selector: 'app-dialog-content', template: '' })
class DialogContent {}

describe('工作台里实体页的出口（ADMIN-US-238）', () => {
  let database: AiaoRx;
  beforeEach(() => {
    database = new AiaoRx({
      dbName: 'space-database-spec',
      entities: [],
      sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
    });
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([])] });
  });
  afterEach(async () => {
    TestBed.resetTestingModule();
    await database.destroy();
  });

  it('在自己的注入器里重新提供工作台库与对话框服务：出口里的页面与详情对话框读写的都是工作台库', async () => {
    const fixture = TestBed.createComponent(SpaceDatabase);
    fixture.componentRef.setInput('database', database);
    await fixture.whenStable();
    expect(fixture.debugElement.injector.get(AiaoRx)).toBe(database);
    expect(fixture.debugElement.injector.get(Dialog)).not.toBe(TestBed.inject(Dialog));
    // 浏览器后退时对话框不自动关闭，由离开拦截决定（ADMIN-US-238 AC#4）
    expect(fixture.debugElement.injector.get(DEFAULT_DIALOG_CONFIG)).toMatchObject({
      closeOnNavigation: false,
      role: 'dialog',
      hasBackdrop: true
    });
  });

  it('出口销毁时（换库、锁定、被移出）关掉经它打开的对话框，表单里未保存的输入随实体页作废；出口之外打开的对话框不受影响', async () => {
    const fixture = TestBed.createComponent(SpaceDatabase);
    fixture.componentRef.setInput('database', database);
    await fixture.whenStable();
    const root = TestBed.inject(Dialog);
    const inside = fixture.debugElement.injector.get(Dialog).open(DialogContent);
    const outside = root.open(DialogContent);
    const closed = vi.fn<() => void>();
    inside.closed.subscribe(closed);
    expect(root.openDialogs).toEqual([inside, outside]);
    fixture.destroy();
    expect(closed).toHaveBeenCalledOnce();
    expect(root.openDialogs).toEqual([outside]);
    outside.close();
  });

  it('出口里关掉的对话框不再记着：出口销毁时不重复关闭', async () => {
    const fixture = TestBed.createComponent(SpaceDatabase);
    fixture.componentRef.setInput('database', database);
    await fixture.whenStable();
    const dialog = fixture.debugElement.injector.get(Dialog).open(DialogContent);
    const closed = vi.fn<() => void>();
    dialog.closed.subscribe(closed);
    dialog.close();
    fixture.destroy();
    expect(closed).toHaveBeenCalledOnce();
    expect(TestBed.inject(Dialog).openDialogs).toEqual([]);
  });

  it('有编辑权但还没打开分支：出口停用并提示先新建或打开分支；打开分支后放开', async () => {
    const fixture = TestBed.createComponent(SpaceDatabase);
    fixture.componentRef.setInput('database', database);
    fixture.componentRef.setInput('blocked', true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="space-entity-blocked"]')?.textContent?.trim()).toBe('space.entityBlocked');
    expect(root.querySelector('router-outlet')?.parentElement?.hasAttribute('inert')).toBe(true);
    fixture.componentRef.setInput('blocked', false);
    await fixture.whenStable();
    expect(root.querySelector('[data-testid="space-entity-blocked"]')).toBeNull();
    expect(root.querySelector('router-outlet')?.parentElement?.hasAttribute('inert')).toBe(false);
  });
});
