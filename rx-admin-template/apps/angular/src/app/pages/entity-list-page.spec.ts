import type { RelationFieldActionContext } from '@aiao/rx-model';
import { EntityListComponent } from '@aiao/rx-model-angular';
import {
  Component,
  computed,
  input,
  output,
  provideZonelessChangeDetection,
  signal,
  type TemplateRef
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  recordIdsFilter,
  recordListSearch,
  registerSpaceUnsavedSink,
  shellLocation
} from '@rx-admin-template/collaboration/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EntityListPage from './entity-list-page';

vi.mock('@aiao/rx-i18n-angular', () => ({
  useI18n: () => ({ t: (key: string, values?: object) => (values ? `${key}:${JSON.stringify(values)}` : key) })
}));
/** 该实体不带条件的记录数（`useCount` 的替身）：`null` 是还没数完。 */
const counting = vi.hoisted(() => ({ total: null as number | null, queries: [] as unknown[] }));
vi.mock('@aiao/rx-angular', () => ({
  useAiaoRx: () => ({ config: { entities: [] } }),
  useCount: (_entity: unknown, options: unknown) => {
    counting.queries.push(options);
    return {
      value: signal(counting.total ?? 0),
      hasValue: signal(counting.total !== null),
      isLoading: signal(counting.total === null)
    };
  }
}));
vi.mock('../entities/entity-registry', () => ({ findWorkbenchEntity: () => ({}) }));

/** 实体列表的替身：把收到的初始筛选与固定条件写出来。 */
@Component({
  // 替身替换页面模板里的平台组件，必须与它同一个选择器
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'rx-entity-list',
  template: `<pre data-testid="entity-list-probe">{{ state() }}</pre>
    @if (readOnly()) {
      <p data-testid="entity-write-blocked">{{ readOnlyReason() }}</p>
    }`
})
class EntityListProbe {
  readonly name = input('');
  readonly namespace = input('');
  readonly fixedQuery = input<unknown>(undefined);
  readonly initialFilter = input<string | undefined>(undefined);
  readonly relationFieldAction = input<TemplateRef<RelationFieldActionContext>>();
  /** 平台列表的外部只读（根 US-542）：只读时在列表顶部显示宿主传入的原因 */
  readonly readOnly = input(false);
  readonly readOnlyReason = input<string>();
  readonly dirtyChange = output<boolean>();
  readonly state = computed(() =>
    JSON.stringify({ initialFilter: this.initialFilter() ?? null, fixedQuery: this.fixedQuery() ?? null })
  );
}

/** 400 个记录标识：编码后超过放进地址的阈值。 */
const many = Array.from({ length: 400 }, (_, index) => `record-${index}`);

/** 导航到实体页，返回页面根元素与读实体列表入参的函数。 */
async function page(url: string) {
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  const root = harness.routeNativeElement as HTMLElement;
  const probe = () =>
    JSON.parse(root.querySelector('[data-testid="entity-list-probe"]')?.textContent ?? '{}') as {
      initialFilter: string | null;
      fixedQuery: unknown;
    };
  return { harness, root, probe };
}

/** 工作台的实体页在站点根下（ADMIN-US-237；本机工作台库已下线，没有 `/local` 子树，ADMIN-US-267），实体列表换成替身。 */
function configureEntityRoutes(): void {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([{ path: 'entities/:namespace/:name', component: EntityListPage }])
    ]
  });
  TestBed.overrideComponent(EntityListPage, {
    remove: { imports: [EntityListComponent] },
    add: { imports: [EntityListProbe] }
  });
}

describe('实体页的记录清单与筛选入参（ADMIN-US-238 AC#5、AC#10）', () => {
  beforeEach(configureEntityRoutes);
  afterEach(() => TestBed.resetTestingModule());

  it('地址的 filter 参数原样作为列表的初始筛选，没有固定条件与记录清单的说明', async () => {
    const { root, probe } = await page(`/entities/assets/Asset${recordListSearch(['a', 'missing'])}`);
    expect(probe()).toEqual({ initialFilter: JSON.stringify(recordIdsFilter(['a', 'missing'])), fixedQuery: null });
    expect(root.querySelector('[data-testid="space-entity-record-list"]')).toBeNull();
  });

  it('经内核暂存的记录清单：只列出清单里的记录并写明条数；点「显示全部」去掉清单，列出全部记录', async () => {
    const search = recordListSearch(many, () => 'spec-key');
    const { harness, root, probe } = await page(`/entities/assets/Asset${search}`);
    expect(probe().fixedQuery).toEqual(recordIdsFilter(many));
    const notice = root.querySelector('[data-testid="space-entity-record-list"]');
    expect(notice?.getAttribute('role')).toBe('status');
    expect(notice?.textContent).toContain('"count":400');
    root.querySelector<HTMLButtonElement>('[data-testid="space-entity-show-all"]')?.click();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/entities/assets/Asset');
    expect(root.querySelector('[data-testid="space-entity-record-list"]')).toBeNull();
    expect(probe().fixedQuery).toBeNull();
  });

  it('刷新后（暂存里已没有这份清单）列出全部记录，并提示这份记录清单已失效', async () => {
    const { root, probe } = await page('/entities/assets/Asset?records=gone');
    expect(probe().fixedQuery).toBeNull();
    expect(root.querySelector('[data-testid="space-entity-record-list-expired"]')?.textContent?.trim()).toBe(
      'space.recordListExpired'
    );
    expect(root.querySelector('[data-testid="space-entity-show-all"]')).toBeNull();
  });
});

describe('工作台路由里的实体页（ADMIN-US-237、ADMIN-US-238 AC#4）', () => {
  beforeEach(configureEntityRoutes);
  afterEach(() => {
    shellLocation.set({ kind: 'local' });
    TestBed.resetTestingModule();
  });

  /** 实体列表替身里报出一次未保存状态。 */
  function reportDirty(harness: RouterTestingHarness, dirty: boolean): void {
    const probe = harness.fixture.debugElement.query(By.directive(EntityListProbe))
      .componentInstance as EntityListProbe;
    probe.dirtyChange.emit(dirty);
  }

  it('工作台路由里：未保存状态标在根元素上并报给协作界面，授权已知且没有编辑权时常驻只读说明', async () => {
    const sink = vi.fn<(dirty: boolean) => void>();
    const unregister = registerSpaceUnsavedSink(sink);
    shellLocation.set({
      kind: 'space',
      teamId: 'team',
      appId: 'app',
      name: '工作台',
      role: 'viewer',
      permissions: ['read'],
      loading: false,
      databaseConnected: true
    });
    try {
      const { harness, root } = await page('/entities/assets/Asset');
      expect(root.querySelector('[data-testid="entity-write-blocked"]')).not.toBeNull();
      expect(root.querySelector('.page-host')?.hasAttribute('data-unsaved-input')).toBe(false);
      reportDirty(harness, true);
      await harness.fixture.whenStable();
      expect(root.querySelector('.page-host')?.getAttribute('data-unsaved-input')).toBe('true');
      expect(sink).toHaveBeenLastCalledWith(true);
    } finally {
      unregister();
    }
  });
});

describe('工作台实体页的空态（ADMIN-US-240 AC#2）', () => {
  beforeEach(configureEntityRoutes);
  afterEach(() => {
    TestBed.resetTestingModule();
    shellLocation.set({ kind: 'local' });
    counting.total = null;
    counting.queries.length = 0;
  });

  /** 把位置信号设为工作台，授权用给定的角色与权限。 */
  function enterWorkbench(role: 'viewer' | 'editor', permissions: readonly string[]) {
    shellLocation.set({
      kind: 'space',
      teamId: 'team',
      appId: 'assets',
      name: '工作台',
      role,
      permissions,
      loading: false,
      databaseConnected: true
    });
  }

  it('编辑者：空列表只显示列表自带的引导，不在列表上方重复提醒', async () => {
    enterWorkbench('editor', ['read', 'edit']);
    counting.total = 0;
    const { root } = await page('/entities/assets/Asset');
    expect(root.querySelector('[data-testid="entity-list-probe"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="space-empty-state"]')).toBeNull();
  });

  it('只读成员：写明有编辑权的成员可以添加，没有动作；数的是不带条件的记录数', async () => {
    enterWorkbench('viewer', ['read']);
    counting.total = 0;
    const { root } = await page('/entities/assets/Asset');
    const empty = root.querySelector<HTMLElement>('[data-testid="space-empty-state"]')!;
    expect(empty.getAttribute('role')).toBe('status');
    expect(empty.textContent).toContain('space.emptyTitle');
    expect(empty.textContent).toContain('space.emptyReadonly');
    expect(empty.querySelector('button')).toBeNull();
    expect(counting.queries.at(-1)).toEqual({ where: { combinator: 'and', rules: [] } });
  });

  it.each([
    { case: '有记录', total: 2, inWorkbench: true, url: '/entities/assets/Asset' },
    { case: '还没数完', total: null, inWorkbench: true, url: '/entities/assets/Asset' },
    { case: '位置信号还不是工作台', total: 0, inWorkbench: false, url: '/entities/assets/Asset' }
  ])('$case时没有空态', async ({ total, inWorkbench, url }) => {
    if (inWorkbench) enterWorkbench('viewer', ['read']);
    counting.total = total;
    const { root } = await page(url);
    expect(root.querySelector('[data-testid="entity-list-probe"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="space-empty-state"]')).toBeNull();
  });
});
