import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EntityShell from './entity-shell';

vi.mock('@aiao/rxdb-i18n-angular', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('@aiao/rxdb-angular', () => ({ useRxDB: () => ({ config: { entities: [] } }) }));
vi.mock('../entities/entity-registry', () => ({
  visibleEntityEntries: () => [
    { namespace: 'assets', name: 'Asset' },
    { namespace: 'assets', name: 'Location' }
  ]
}));

/** 实体列表页的占位：重定向的目标只需要能匹配到路由。 */
@Component({ selector: 'app-entity-list-stub', template: '' })
class EntityListStub {}

/** 别的页面：离开实体页再回来。 */
@Component({ selector: 'app-other-stub', template: '' })
class OtherStub {}

describe('实体壳页的重定向（ADMIN-US-238；ADMIN-US-237 站点根）', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          {
            path: 'entities',
            component: EntityShell,
            children: [{ path: ':namespace/:name', component: EntityListStub }]
          },
          { path: 'other', component: OtherStub }
        ])
      ]
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  it('没有子路由时去工作台 /entities 下的第一个可见实体', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/entities');
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/entities/assets/Asset');
  });

  it('壳页沿用同一个实例时（从实体列表回到 /entities，如接受邀请后回到站点根）照样去第一个实体，保留查询与片段', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/entities/assets/Location');
    await harness.fixture.whenStable();
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/entities?tab=1#join=x');
    await harness.fixture.whenStable();
    expect(router.url).toBe('/entities/assets/Asset?tab=1#join=x');
  });

  it('离开实体页之后的导航不再触发重定向', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/entities');
    await harness.fixture.whenStable();
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/other');
    await harness.fixture.whenStable();
    expect(router.url).toBe('/other');
  });
});
