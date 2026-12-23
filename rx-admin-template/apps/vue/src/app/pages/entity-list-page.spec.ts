import {
  recordIdsFilter,
  recordListSearch,
  registerSpaceUnsavedSink,
  shellLocation
} from '@rx-admin-template/collaboration/auth';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter, RouterView, type Router } from 'vue-router';
import EntityListPage from './entity-list-page.vue';

vi.mock('@aiao/rx-i18n-vue', () => ({
  useI18n: () => ({ t: (key: string, values?: object) => (values ? `${key}:${JSON.stringify(values)}` : key) })
}));
/** 该实体不带条件的记录数（`useCount` 的替身）：`null` 是还没数完。 */
const counting = vi.hoisted(() => ({ total: null as number | null, queries: [] as unknown[] }));
vi.mock('@aiao/rx-vue', () => ({
  useAiaoRx: () => ({ config: { entities: [] } }),
  useCount: (_entity: unknown, options: unknown) => {
    counting.queries.push(options);
    return { value: counting.total ?? 0, hasValue: counting.total !== null, isLoading: counting.total === null };
  }
}));
vi.mock('../entities/entity-registry', () => ({ findWorkbenchEntity: () => ({}) }));
/** 实体列表的替身：把收到的初始筛选与固定条件写出来；按钮发出一次「有未保存的输入」。 */
vi.mock('@aiao/rx-model-vue', async () => {
  const { defineComponent: define, h: render } = await import('vue');
  return {
    EntityList: define({
      props: ['namespace', 'name', 'initialFilter', 'fixedQuery', 'readOnly', 'readOnlyReason'],
      emits: ['dirty-change'],
      setup:
        (props, { emit }) =>
        () => [
          render(
            'pre',
            { 'data-testid': 'entity-list-probe' },
            JSON.stringify({ initialFilter: props['initialFilter'] ?? null, fixedQuery: props['fixedQuery'] ?? null })
          ),
          render('button', { 'data-testid': 'entity-list-dirty', onClick: () => emit('dirty-change', true) }),
          // 平台列表的外部只读（根 US-542）：只读时在列表顶部显示宿主传入的原因
          props['readOnly'] ?
            render('p', { 'data-testid': 'entity-write-blocked' }, String(props['readOnlyReason']))
          : null
        ]
    })
  };
});

/** 离开实体页要去的页面：工作台里的 `/pulls`。 */
const Elsewhere = defineComponent(() => () => h('p', { 'data-testid': 'elsewhere' }));

/** 400 个记录标识：编码后超过放进地址的阈值。 */
const many = Array.from({ length: 400 }, (_, index) => `record-${index}`);

describe('实体页的记录清单与筛选入参（ADMIN-US-238 AC#5、AC#10）', () => {
  let app: App | undefined;
  let container: HTMLElement;
  let router: Router;
  afterEach(() => {
    unmountPage();
    shellLocation.set({ kind: 'local' });
  });

  /** 卸载当前页面（用例里提前卸载过也不会重复卸载）。 */
  function unmountPage() {
    app?.unmount();
    app = undefined;
    container?.remove();
  }

  /** 导航到工作台的实体页 `/entities/…` 并挂载。 */
  async function page(url: string) {
    container = document.body.appendChild(document.createElement('div'));
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/entities/:namespace/:name', component: EntityListPage },
        { path: '/pulls', component: Elsewhere }
      ]
    });
    await router.push(url);
    app = createApp(defineComponent(() => () => h(RouterView)));
    app.use(router);
    app.mount(container);
    await nextTick();
  }

  /** 实体列表收到的入参。 */
  function probe(): { initialFilter: string | null; fixedQuery: unknown } {
    return JSON.parse(container.querySelector('[data-testid="entity-list-probe"]')?.textContent ?? '{}');
  }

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

  it('地址的 filter 参数原样作为列表的初始筛选，没有固定条件与记录清单的说明', async () => {
    await page(`/entities/assets/Asset${recordListSearch(['a', 'missing'])}`);
    expect(probe()).toEqual({ initialFilter: JSON.stringify(recordIdsFilter(['a', 'missing'])), fixedQuery: null });
    expect(container.querySelector('[data-testid="space-entity-record-list"]')).toBeNull();
  });

  it('经内核暂存的记录清单：只列出清单里的记录并写明条数；点「显示全部」去掉清单，列出全部记录', async () => {
    await page(`/entities/assets/Asset${recordListSearch(many, () => 'spec-key')}`);
    expect(probe().fixedQuery).toEqual(recordIdsFilter(many));
    const notice = container.querySelector('[data-testid="space-entity-record-list"]');
    expect(notice?.getAttribute('role')).toBe('status');
    expect(notice?.textContent).toContain('"count":400');
    container.querySelector<HTMLButtonElement>('[data-testid="space-entity-show-all"]')?.click();
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/entities/assets/Asset'));
    await nextTick();
    expect(container.querySelector('[data-testid="space-entity-record-list"]')).toBeNull();
    expect(probe().fixedQuery).toBeNull();
  });

  it('刷新后（暂存里已没有这份清单）列出全部记录，并提示这份记录清单已失效', async () => {
    await page('/entities/assets/Asset?records=gone');
    expect(probe().fixedQuery).toBeNull();
    expect(container.querySelector('[data-testid="space-entity-record-list-expired"]')?.textContent?.trim()).toBe(
      'space.recordListExpired'
    );
    expect(container.querySelector('[data-testid="space-entity-show-all"]')).toBeNull();
  });

  describe('工作台路由（ADMIN-US-237；本机工作台库已下线，ADMIN-US-267）', () => {
    it('工作台路由里：授权已知且没有编辑权时常驻只读说明，有编辑权时没有', async () => {
      enterWorkbench('viewer', ['read']);
      await page('/entities/assets/Asset');
      expect(container.querySelector('[data-testid="entity-write-blocked"]')?.textContent).toBe(
        'space.entityReadonly:{"role":"collaboration.只读成员"}'
      );

      unmountPage();
      enterWorkbench('editor', ['read', 'edit', 'comment']);
      await page('/entities/assets/Asset');
      expect(container.querySelector('[data-testid="entity-write-blocked"]')).toBeNull();
    });

    it('工作台路由里：未保存状态报给协作界面，根元素带 data-unsaved-input；离开页面时报一次 false', async () => {
      const sink = vi.fn<(dirty: boolean) => void>();
      const unregister = registerSpaceUnsavedSink(sink);
      try {
        await page('/entities/assets/Asset');
        expect(container.querySelector('[data-unsaved-input]')).toBeNull();
        container.querySelector<HTMLButtonElement>('[data-testid="entity-list-dirty"]')?.click();
        await nextTick();
        expect(sink).toHaveBeenLastCalledWith(true);
        expect(container.querySelector('[data-unsaved-input]')?.getAttribute('data-unsaved-input')).toBe('true');

        await router.push('/pulls');
        await nextTick();
        expect(container.querySelector('[data-testid="elsewhere"]')).not.toBeNull();
        expect(sink).toHaveBeenLastCalledWith(false);
      } finally {
        unregister();
      }
    });
  });

  describe('工作台实体页的空态（ADMIN-US-240 AC#2）', () => {
    afterEach(() => {
      counting.total = null;
      counting.queries.length = 0;
    });
    const empty = () => container.querySelector<HTMLElement>('[data-testid="space-empty-state"]');

    it('编辑者：空列表只显示列表自带的引导，不在列表上方重复提醒', async () => {
      enterWorkbench('editor', ['read', 'edit']);
      counting.total = 0;
      await page('/entities/assets/Asset');
      expect(container.querySelector('[data-testid="entity-list-probe"]')).not.toBeNull();
      expect(empty()).toBeNull();
    });

    it('只读成员：写明有编辑权的成员可以添加，没有动作；数的是不带条件的记录数', async () => {
      enterWorkbench('viewer', ['read']);
      counting.total = 0;
      await page('/entities/assets/Asset');
      expect(empty()?.getAttribute('role')).toBe('status');
      expect(empty()?.textContent).toContain('space.emptyTitle');
      expect(empty()?.textContent).toContain('space.emptyReadonly');
      expect(empty()?.querySelector('button')).toBeNull();
      expect(counting.queries.at(-1)).toEqual({ where: { combinator: 'and', rules: [] } });
    });

    it.each([
      { case: '有记录', total: 2, inWorkbench: true, url: '/entities/assets/Asset' },
      { case: '还没数完', total: null, inWorkbench: true, url: '/entities/assets/Asset' },
      { case: '位置信号不在工作台里', total: 0, inWorkbench: false, url: '/entities/assets/Asset' }
    ])('$case时没有空态', async ({ total, inWorkbench, url }) => {
      if (inWorkbench) enterWorkbench('viewer', ['read']);
      counting.total = total;
      await page(url);
      expect(container.querySelector('[data-testid="entity-list-probe"]')).not.toBeNull();
      expect(empty()).toBeNull();
    });
  });
});
