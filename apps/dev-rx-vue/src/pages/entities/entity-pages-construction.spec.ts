import { Entity, EntityBase } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, type Component } from 'vue';

// ── 测试夹具 ──────────────────────────────────────────────

/** 非 public namespace 的测试实体（壳页分组用）。 */
@Entity({ name: 'ShellOther', namespace: 'other' })
class ShellOther extends EntityBase {}

/** 每次用例可替换的 mock rx（壳页 / 列表页 / 详情页都注入它）。 */
const rxHolder = vi.hoisted(() => ({ current: { config: { entities: [] as unknown[] } } }));
const push = vi.hoisted(() => vi.fn());
const routeHolder = vi.hoisted(() => ({
  current: { fullPath: '/entities', params: {} as Record<string, string>, query: {} as Record<string, string> }
}));
/** 组件桩的记录器与桩本体：mock 工厂在导入期执行（早于模块体），共享状态只能走 hoisted。 */
const stubs = vi.hoisted(() => ({
  listProps: { props: null as Record<string, unknown> | null },
  detailProps: { props: null as Record<string, unknown> | null },
  EntityListStub: null as unknown as Component,
  EntityDetailStub: null as unknown as Component
}));

vi.mock('@aiao/rx-vue', () => ({
  injectAiaoRx: () => rxHolder.current,
  useAiaoRx: () => rxHolder.current,
  useCount: () => ({
    value: ref(0),
    error: undefined,
    isLoading: false,
    isEmpty: undefined,
    hasValue: false
  })
}));

// 本 spec 只关心壳页的目录分组与重定向契约，不关心文案；恒等 t 避免挂载需要 I18n provider。
vi.mock('@aiao/rx-i18n-vue', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

vi.mock('vue-router', async () => {
  const { defineComponent } = await import('vue');
  return {
    // eslint-disable-next-line vue/one-component-per-file -- 测试桩：RouterLink 就地桩化
    RouterLink: defineComponent({ template: '<a><slot /></a>' }),
    // eslint-disable-next-line vue/one-component-per-file -- 测试桩：RouterView 就地桩化
    RouterView: defineComponent({ template: '<div><slot /></div>' }),
    useRoute: () => routeHolder.current,
    useRouter: () => ({ push })
  };
});

vi.mock('@aiao/rx-model-vue', async () => {
  const { defineComponent } = await import('vue');
  // eslint-disable-next-line vue/one-component-per-file -- 测试桩：EntityList 就地桩化
  stubs.EntityListStub = defineComponent({
    name: 'EntityList',
    // eslint-disable-next-line vue/require-default-prop -- 测试桩：仅记录 props，无默认值语义
    props: { namespace: String, name: String, fixedQuery: Object, mode: String },
    emits: ['selectionConfirmed'],
    setup: props => {
      stubs.listProps.props = props;
      return () => null;
    }
  });
  // eslint-disable-next-line vue/one-component-per-file -- 测试桩：EntityDetail 就地桩化
  stubs.EntityDetailStub = defineComponent({
    name: 'EntityDetail',
    // eslint-disable-next-line vue/require-default-prop -- 测试桩：仅记录 props，无默认值语义
    props: { namespace: String, name: String, entityId: String },
    emits: ['formSubmitted', 'formCancelled'],
    setup(props) {
      stubs.detailProps.props = props;
      return () => null;
    }
  });
  return { EntityList: stubs.EntityListStub, EntityDetail: stubs.EntityDetailStub };
});

import { parseEntityListMode } from './entity-list-mode';
import EntityDetailPage from './EntityDetailPage.vue';
import EntityListPage from './EntityListPage.vue';
import EntityShellPage from './EntityShellPage.vue';

const makeAiaoRx = (entities: unknown[] = [Todo]) => ({ config: { entities } });

const setRoute = (fullPath: string, params: Record<string, string>, query: Record<string, string> = {}) => {
  routeHolder.current = { fullPath, params, query };
};

describe('entity demo page construction contracts', () => {
  beforeEach(() => {
    push.mockClear();
    stubs.listProps.props = null;
    stubs.detailProps.props = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('entity 壳页：public 实体平铺、其余按 namespace 分组，无路由参数时重定向到首个实体', async () => {
    rxHolder.current = makeAiaoRx([ShellOther, Todo]);
    setRoute('/entities', {});

    const wrapper: VueWrapper = mount(EntityShellPage);
    await wrapper.vm.$nextTick();

    expect(wrapper.text()).toContain('Todo');
    expect(wrapper.text()).toContain('ShellOther');
    expect(wrapper.text()).toContain('other');
    expect(wrapper.text()).toContain('page.entity.total');
    // 空路由参数 → 命名路由导航到首个实体
    expect(push).toHaveBeenCalledWith({ name: 'entity-list', params: { namespace: 'other', name: 'ShellOther' } });
  });

  it('entity 壳页：已有 namespace/name 路由参数时不重定向', async () => {
    rxHolder.current = makeAiaoRx([ShellOther, Todo]);
    setRoute('/entities/public/Todo', { namespace: 'public', name: 'Todo' });

    mount(EntityShellPage);
    await Promise.resolve();

    expect(push).not.toHaveBeenCalled();
  });

  it('entity-list 页以 namespace/name 路由参数定位实体（查看由组件内置编辑对话框承载）', async () => {
    rxHolder.current = makeAiaoRx();
    setRoute('/entities/public/Todo', { namespace: 'public', name: 'Todo' });

    const wrapper: VueWrapper = mount(EntityListPage);
    await wrapper.vm.$nextTick();

    expect(stubs.listProps.props).toMatchObject({ namespace: 'public', name: 'Todo' });
  });

  it('entity-list 页把 fixedQuery 查询参数（JSON）作为固定查询传给列表，缺省时不传', async () => {
    rxHolder.current = makeAiaoRx();
    const pinned = { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] };
    setRoute('/entities/public/Task', { namespace: 'public', name: 'Task' }, { fixedQuery: JSON.stringify(pinned) });

    const wrapper: VueWrapper = mount(EntityListPage);
    await wrapper.vm.$nextTick();

    expect(stubs.listProps.props).toMatchObject({ namespace: 'public', name: 'Task', fixedQuery: pinned });
    wrapper.unmount();

    setRoute('/entities/public/Task', { namespace: 'public', name: 'Task' });
    mount(EntityListPage);
    expect(stubs.listProps.props?.['fixedQuery']).toBeUndefined();
  });

  it('entity-list 页 mode=select 查询参数把列表切到选择模式，确认后列出所选实体的 id；缺省为 default', async () => {
    rxHolder.current = makeAiaoRx();
    setRoute('/entities/public/Todo', { namespace: 'public', name: 'Todo' }, { mode: 'select' });

    const wrapper: VueWrapper = mount(EntityListPage);
    await wrapper.vm.$nextTick();

    expect(stubs.listProps.props).toMatchObject({ namespace: 'public', name: 'Todo', mode: 'select' });
    expect(wrapper.find('[data-testid="entity-selection-result"]').exists()).toBe(false);
    wrapper.findComponent(stubs.EntityListStub).vm.$emit('selectionConfirmed', [{ id: 'todo-a' }, { id: 'todo-b' }]);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="entity-selection-result"]').text()).toBe('todo-a, todo-b');
    wrapper.unmount();

    setRoute('/entities/public/Todo', { namespace: 'public', name: 'Todo' });
    mount(EntityListPage);
    expect(stubs.listProps.props?.['mode']).toBe('default');
  });

  it('entity-list 页的 mode 查询参数只认 default / select，缺省为 default，其它值直接抛错', () => {
    expect(parseEntityListMode(undefined)).toBe('default');
    expect(parseEntityListMode('default')).toBe('default');
    expect(parseEntityListMode('select')).toBe('select');
    expect(() => parseEntityListMode('pick')).toThrow('pick');
  });

  // 最终落到哪个地址由 entity-detail-navigation.spec.ts 用真实路由核对
  it('entity-detail 页按 namespace/name/entityId 路由参数定位实体，提交/取消后按命名路由回实体列表', async () => {
    rxHolder.current = makeAiaoRx();
    setRoute('/entities/public/Todo/abc', { namespace: 'public', name: 'Todo', entityId: 'abc' });
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    const wrapper: VueWrapper = mount(EntityDetailPage);
    await wrapper.vm.$nextTick();

    expect(stubs.detailProps.props).toMatchObject({ namespace: 'public', name: 'Todo', entityId: 'abc' });

    wrapper.findComponent(stubs.EntityDetailStub).vm.$emit('formSubmitted', { title: 'todo-1' });
    wrapper.findComponent(stubs.EntityDetailStub).vm.$emit('formCancelled');
    await wrapper.vm.$nextTick();

    expect(infoSpy).toHaveBeenCalledTimes(2);
    expect(push).toHaveBeenCalledTimes(2);
    const toList = { name: 'entity-list', params: { namespace: 'public', name: 'Todo' } };
    expect(push).toHaveBeenNthCalledWith(1, toList);
    expect(push).toHaveBeenNthCalledWith(2, toList);
  });
});
