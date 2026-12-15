import { Location } from '@angular/common';
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { legacySpaceMatcher } from '../app.routes';
import LegacyRedirect from './legacy-redirect';

/** 路由占位页：重定向的目标只需要能匹配到路由。 */
@Component({ selector: 'app-route-stub', template: '' })
class RouteStub {}

describe('旧地址的重定向（ADMIN-US-237 AC#6）', () => {
  let harness: RouterTestingHarness;
  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          { path: 'collaboration', component: LegacyRedirect },
          { matcher: legacySpaceMatcher, component: LegacyRedirect },
          { path: 'pulls', component: RouteStub },
          { path: 'pull/:id', component: RouteStub },
          { path: 'entities', component: RouteStub },
          { path: '', pathMatch: 'full', component: RouteStub }
        ])
      ]
    });
    harness = await RouterTestingHarness.create();
  });
  afterEach(() => TestBed.resetTestingModule());

  /** 打开旧地址，等重定向结束，返回最终的地址。 */
  async function open(url: string): Promise<string> {
    await harness.navigateByUrl(url);
    await harness.fixture.whenStable();
    return TestBed.inject(Router).url;
  }

  it('/s/:空间/pulls 与 /s/:空间/pull/:id 到工作台的同名页面，空间标识不再解析', async () => {
    expect(await open('/s/a~app/pulls')).toBe('/pulls');
    expect(await open('/s/a~app/pull/p1')).toBe('/pull/p1');
  });

  it('/s、/s/:空间 与 /collaboration 到站点根，保留查询参数与邀请片段', async () => {
    expect(await open('/s')).toBe('/');
    expect(await open('/s/a~app')).toBe('/');
    expect(await open('/collaboration')).toBe('/');
    expect(await open('/s?x=1#join=abc')).toBe('/?x=1#join=abc');
    expect(await open('/collaboration#join=abc')).toBe('/#join=abc');
    expect(await open('/s/a~app/pull/p1?view=x#frag')).toBe('/pull/p1?view=x#frag');
  });

  it('替换当前地址：浏览器历史里只有新地址，后退不回到旧地址', async () => {
    const location = TestBed.inject(Location);
    const go = vi.spyOn(location, 'go');
    const replaceState = vi.spyOn(location, 'replaceState');
    await open('/s/a~app/pulls');
    // 旧地址进历史一次，随即被新地址替换
    expect(go).toHaveBeenCalledTimes(1);
    expect(go.mock.calls[0]?.[0]).toBe('/s/a~app/pulls');
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState.mock.calls[0]?.[0]).toBe('/pulls');
  });
});
