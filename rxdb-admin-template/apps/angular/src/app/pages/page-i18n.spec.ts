import type { EntityType } from '@aiao/rxdb';
import type { I18n } from '@aiao/rxdb-i18n';
import { provideI18n } from '@aiao/rxdb-i18n-angular';
import type { FilterQuery, RelationFieldActionContext } from '@aiao/rxdb-model';
import { Component, provideZonelessChangeDetection, type TemplateRef, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENTITIES } from '../entities/workbench-entities';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import EntityListPage from './entity-list-page';
import EntityShell from './entity-shell';

const mocks = vi.hoisted(() => ({
  database: { config: { entities: [] as EntityType[] } }
}));

vi.mock('@aiao/rxdb-angular', () => ({ useRxDB: () => mocks.database }));
vi.mock('@aiao/rxdb-model-angular', async () => {
  const { Component: component, Input: input } = await import('@angular/core');
  // 选择器与真实组件相同，页面模板才能匹配到替身；输入只用来观察页面透传的路由身份
  @component({ selector: 'rxdb-entity-list', template: '' })
  class EntityListComponent {
    @input() name = '';
    @input() namespace = '';
    @input() fixedQuery?: FilterQuery;
    @input() initialFilter?: string;
    @input() relationFieldAction?: TemplateRef<RelationFieldActionContext>;
  }
  return { EntityListComponent };
});

/** 路由占位页：重定向目标只需要能匹配到路由。 */
@Component({ selector: 'app-route-stub', template: '<div data-testid="route-stub"></div>' })
class RouteStub {}

const entityListRoutes: Routes = [{ path: 'entities/:namespace/:name', component: EntityListPage }];
const entityShellRoutes: Routes = [
  { path: 'entities', component: EntityShell, children: [{ path: ':namespace/:name', component: RouteStub }] }
];

interface RenderedPage {
  root: HTMLElement;
  harness: RouterTestingHarness;
}

let runtime: I18n;

/** 等待挂起的 Promise 回调与随后的视图刷新全部完成。 */
async function settle(harness: RouterTestingHarness): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  harness.detectChanges();
  await harness.fixture.whenStable();
}

/** 切换工作台语言，并等视图随之刷新。 */
async function switchLocale(harness: RouterTestingHarness, locale: string): Promise<void> {
  await runtime.setLocale(locale);
  await harness.fixture.whenStable();
}

/** 用真实路由与真实国际化运行时渲染页面，路由表决定页面拿到的路由参数。 */
async function renderPage(routes: Routes, path: string, component: Type<object>): Promise<RenderedPage> {
  TestBed.configureTestingModule({
    providers: [provideZonelessChangeDetection(), provideI18n(runtime), provideRouter(routes)]
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(path, component);
  await settle(harness);
  return { root: harness.fixture.nativeElement as HTMLElement, harness };
}

/** 页面里第一个匹配元素的文本；找不到时返回 `undefined`。 */
function textOf(container: ParentNode, selector: string): string | undefined {
  return container.querySelector(selector)?.textContent?.trim();
}

beforeEach(() => {
  runtime = createWorkbenchI18n();
  mocks.database.config.entities = [...ENTITIES];
});

afterEach(() => {
  TestBed.resetTestingModule();
  runtime.destroy();
});

describe('工作台页面国际化', () => {
  it('未知实体的失败态翻译提示，保留实际路由身份', async () => {
    const view = await renderPage(entityListRoutes, '/entities/assets/Unknown', EntityListPage);
    expect(textOf(view.root, '[role="alert"]')).toContain('未找到实体 assets/Unknown');

    await switchLocale(view.harness, 'en');
    expect(textOf(view.root, '[role="alert"]')).toContain('Entity assets/Unknown was not found.');
  });

  it('没有可见实体时翻译空状态', async () => {
    mocks.database.config.entities = [];
    const view = await renderPage(entityShellRoutes, '/entities', EntityShell);
    expect(textOf(view.root, '[role="alert"]')).toBe('没有可见实体');

    await switchLocale(view.harness, 'en');
    expect(textOf(view.root, '[role="alert"]')).toBe('No visible entities');
  });
});

describe('实体页面渲染分支', () => {
  it('已登记的实体渲染实体列表并透传路由里的命名空间与名称，不出现失败态', async () => {
    const view = await renderPage(entityListRoutes, '/entities/assets/Asset', EntityListPage);
    const list = view.harness.fixture.debugElement.query(By.css('rxdb-entity-list'));
    expect(list.componentInstance).toMatchObject({ namespace: 'assets', name: 'Asset' });
    expect(view.root.querySelector('[data-testid="entity-load-failed"]')).toBeNull();
  });

  it('路由参数变化后失败态跟随新的实体身份', async () => {
    const view = await renderPage(entityListRoutes, '/entities/assets/Unknown', EntityListPage);
    expect(textOf(view.root, '[role="alert"]')).toContain('assets/Unknown');

    await view.harness.navigateByUrl('/entities/assets/Other');
    await settle(view.harness);
    expect(textOf(view.root, '[role="alert"]')).toContain('assets/Other');
    expect(textOf(view.root, '[role="alert"]')).not.toContain('assets/Unknown');
  });

  it('存在可见实体时访问实体壳页会重定向到首个实体，不显示空状态', async () => {
    const view = await renderPage(entityShellRoutes, '/entities', EntityShell);
    expect(TestBed.inject(Router).url).toBe('/entities/assets/Asset');
    expect(view.root.querySelector('[data-testid="entity-shell"]')).not.toBeNull();
    expect(view.root.querySelector('[data-testid="route-stub"]')).not.toBeNull();
    expect(view.root.querySelector('[role="alert"]')).toBeNull();
  });

  it('实体壳页的重定向保留查询参数与片段：邀请链接的 #join=… 一路带到「还不是成员」页（ADMIN-US-237 AC#6）', async () => {
    await renderPage(entityShellRoutes, '/entities?view=x#join=abc', EntityShell);
    expect(TestBed.inject(Router).url).toBe('/entities/assets/Asset?view=x#join=abc');
  });
});
