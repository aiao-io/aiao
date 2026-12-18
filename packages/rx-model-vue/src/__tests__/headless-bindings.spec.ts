import type { EntityListLoadResult, QueryBuilderControllerOptions } from '@aiao/rx-model/headless';
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, reactive, ref } from 'vue';
import { useEntityForm } from '../entity-form/headless';
import { useEntityDetail, useEntityDialog, useEntityList, useQueryBuilder, useQueryTable } from '../headless';

const fields = [{ field: 'title', displayName: '标题', type: 'string' as const }];
const record = (id: string) => ({ id, title: id, save: async () => undefined, remove: async () => undefined });

/** 同一组 props 同时驱动列表与查询表格，便于两种绑定对拍。 */
function mountLists(props: Record<string, unknown>) {
  const host = defineComponent({
    props: {
      records: { type: Array, default: undefined },
      page: { type: Number, default: undefined },
      pageSize: { type: Number, default: undefined },
      sorts: { type: Array, default: undefined },
      capabilities: { type: Object, default: undefined },
      load: { type: Function, default: undefined }
    },
    setup(hostProps) {
      return { list: useEntityList(hostProps as never), table: useQueryTable(hostProps as never) };
    },
    render() {
      return h('div');
    }
  });
  const wrapper = mount(host, { props });
  const vm = wrapper.vm as unknown as {
    list: ReturnType<typeof useEntityList>;
    table: ReturnType<typeof useQueryTable>;
  };
  return { wrapper, bindings: [vm.list, vm.table] };
}

describe('Vue headless bindings', () => {
  it('data/entity 变化会同步到表单，字段深层变化也会同步', async () => {
    const host = defineComponent({
      props: { data: { type: Object, required: true }, fields: { type: Array, default: () => fields } },
      setup(props) {
        return { binding: useEntityForm(props as unknown as Parameters<typeof useEntityForm>[0]) };
      },
      render() {
        return h('div');
      }
    });
    const wrapper = mount(host, { props: { data: { title: 'A' }, fields } });
    const vm = wrapper.vm as unknown as { binding: ReturnType<typeof useEntityForm> };
    vm.binding.controller.setField('title', 'draft');
    await wrapper.setProps({ data: { title: 'B' } });
    expect(vm.binding.snapshot.value.data.title).toBe('B');
  });

  // 撤下可选的 mode 时恢复共享控制器的默认 edit，与 Angular / React 绑定一致（RV-01a1bb54b35b79d491932d4436e84437）
  it.each(['view', 'create'] as const)('表单与详情的 mode 从 %s 撤下后恢复默认 edit，草稿保留', async initialMode => {
    const host = defineComponent({
      props: {
        data: { type: Object, required: true },
        fields: { type: Array, default: () => fields },
        mode: { type: String, default: undefined }
      },
      setup(props) {
        const options = props as unknown as Parameters<typeof useEntityForm>[0];
        return { form: useEntityForm(options), detail: useEntityDetail(options) };
      },
      render() {
        return h('div');
      }
    });
    const wrapper = mount(host, { props: { data: { title: 'A' }, fields, mode: initialMode } });
    const vm = wrapper.vm as unknown as {
      form: ReturnType<typeof useEntityForm>;
      detail: ReturnType<typeof useEntityDetail>;
    };
    expect(vm.form.snapshot.value.mode).toBe(initialMode);
    vm.form.controller.setField('title', 'draft');
    vm.detail.controller.form.setField('title', 'draft');

    await wrapper.setProps({ mode: undefined });

    expect(vm.form.snapshot.value.mode).toBe('edit');
    expect(vm.detail.snapshot.value.mode).toBe('edit');
    const kept = initialMode === 'view' ? 'A' : 'draft';
    expect(vm.form.snapshot.value.data.title).toBe(kept);
    expect(vm.detail.snapshot.value.form.data.title).toBe(kept);
    vm.form.controller.setField('title', 'B');
    vm.detail.controller.form.setField('title', 'B');
    expect(vm.form.snapshot.value.data.title).toBe('B');
    expect(vm.detail.snapshot.value.form.data.title).toBe('B');
    expect(vm.form.controller.submit().valid).toBe(true);
  });

  it('provider 读取的 ref 变化后，表单与详情的关系候选和展示值随之刷新，草稿保留', async () => {
    const users = ref<{ id: string; displayName: string }[]>([]);
    const host = defineComponent({
      setup() {
        const options = {
          fields: [
            { field: 'title', displayName: '标题', type: 'string' as const },
            { field: 'owner', displayName: '负责人', type: 'manyToOne' as const, relatedEntityName: 'User' }
          ],
          data: { title: 'A', owner: 'u-1' },
          mode: 'edit' as const,
          // provider 读 ref：关联列表加载完成时 provider 不换新，候选靠绑定跟随 ref 刷新
          relatedEntityProvider: () => users.value
        };
        return { form: useEntityForm(options), detail: useEntityDetail(options) };
      },
      render() {
        return h('div');
      }
    });
    const wrapper = mount(host);
    const vm = wrapper.vm as unknown as {
      form: ReturnType<typeof useEntityForm>;
      detail: ReturnType<typeof useEntityDetail>;
    };
    vm.form.controller.setField('title', 'draft');
    vm.detail.controller.form.setField('title', 'draft');

    users.value = [{ id: 'u-1', displayName: '张三' }];
    await nextTick();

    for (const form of [vm.form.snapshot.value, vm.detail.snapshot.value.form]) {
      expect(form.fieldStates.find(state => state.config.field === 'owner')).toMatchObject({
        displayValue: '张三',
        relatedItems: [{ id: 'u-1', displayName: '张三' }]
      });
      expect(form.data.title).toBe('draft');
    }
  });

  it('查询构建器深度监听原地修改的字段元数据', async () => {
    const state = reactive({ fields: [{ name: 'title', displayName: '标题', type: 'string' as const }] });
    const host = defineComponent({
      setup() {
        return { binding: useQueryBuilder(state as unknown as QueryBuilderControllerOptions) };
      },
      render() {
        return h('div');
      }
    });
    const wrapper = mount(host);
    const vm = wrapper.vm as unknown as { binding: ReturnType<typeof useQueryBuilder> };
    state.fields[0].displayName = '名称';
    await nextTick();
    expect(vm.binding.controller.snapshot.fields[0]?.displayName).toBe('名称');
    wrapper.unmount();
  });

  it('查询表格会同步宿主能力变化', async () => {
    const host = defineComponent({
      props: {
        records: { type: Array, required: true },
        capabilities: { type: Object, default: undefined }
      },
      setup(props) {
        return { binding: useQueryTable(props as never) };
      },
      render() {
        return h('div');
      }
    });
    const wrapper = mount(host, {
      props: {
        records: [{ id: 'one', save: async () => undefined, remove: async () => undefined }],
        capabilities: { canCreate: false, canEdit: false, canDelete: false }
      }
    });
    const vm = wrapper.vm as unknown as { binding: ReturnType<typeof useQueryTable> };
    expect(vm.binding.snapshot.value.capabilities?.canCreate).toBe(false);
    await wrapper.setProps({ capabilities: { canCreate: true, canEdit: true, canDelete: false } });
    expect(vm.binding.snapshot.value.capabilities?.canEdit).toBe(true);
    wrapper.unmount();
  });

  it('列表与查询表格挂载后保留宿主记录；重传等值记录不中止进行中的查询，同批换页与记录保留新记录', async () => {
    const item = record('one');
    const { wrapper, bindings } = mountLists({ records: [item], page: 0, pageSize: 10 });
    for (const binding of bindings) expect(binding.snapshot.value.records).toEqual([item]);
    const signals: AbortSignal[] = [];
    for (const binding of bindings)
      void binding.controller.refresh(
        context =>
          new Promise<EntityListLoadResult>(() => {
            signals.push(context.signal);
          })
      );
    await wrapper.setProps({ records: [item] });
    expect(signals.map(signal => signal.aborted)).toEqual([false, false]);
    const next = record('next');
    await wrapper.setProps({ page: 1, records: [next] });
    for (const binding of bindings) expect(binding.snapshot.value).toMatchObject({ page: 1, records: [next] });
    wrapper.unmount();
  });

  it('列表与查询表格跟随分页、页大小与排序输入，刷新使用新请求上下文', async () => {
    const load = vi.fn(() => ({ records: [] }));
    const { wrapper, bindings } = mountLists({ page: 0, pageSize: 10, load });
    const request = { page: 2, pageSize: 20, sorts: [{ field: 'title', sort: 'desc' }] };
    await wrapper.setProps(request);
    for (const binding of bindings) {
      expect(binding.snapshot.value).toMatchObject(request);
      await binding.controller.refresh();
      expect(load).toHaveBeenLastCalledWith(expect.objectContaining(request));
    }
    wrapper.unmount();
  });

  it('卸载时六个绑定都退订并释放控制器，进行中的查询晚到也不写快照；另一个宿主不受影响', async () => {
    const one = record('one');
    const host = defineComponent({
      setup() {
        return {
          form: useEntityForm({ fields, data: { title: 'A' }, mode: 'edit' }),
          query: useQueryBuilder({ fields: [{ name: 'title', displayName: '标题', type: 'string' }] }),
          list: useEntityList({ records: [one] }),
          detail: useEntityDetail({ fields, data: { title: 'A' }, mode: 'edit' }),
          dialog: useEntityDialog<string, { id: string }>(),
          table: useQueryTable({ records: [one] })
        };
      },
      render() {
        return h('div');
      }
    });
    type Host = {
      form: ReturnType<typeof useEntityForm>;
      query: ReturnType<typeof useQueryBuilder>;
      list: ReturnType<typeof useEntityList>;
      detail: ReturnType<typeof useEntityDetail>;
      dialog: ReturnType<typeof useEntityDialog<string, { id: string }>>;
      table: ReturnType<typeof useQueryTable>;
    };
    const first = mount(host);
    const second = mount(host);
    const vm = first.vm as unknown as Host;
    const bindings = [vm.form, vm.query, vm.list, vm.detail, vm.dialog, vm.table];
    const disposals = bindings.map(binding => vi.spyOn(binding.controller, 'dispose'));
    let finish: (result: EntityListLoadResult) => void = () => undefined;
    const pending = vm.list.controller.refresh(() => new Promise(resolve => (finish = resolve)));
    expect(vm.list.snapshot.value).toMatchObject({ loading: true, records: [one] });

    first.unmount();
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledTimes(1);
    expect(() => vm.form.controller.setField('title', 'B')).toThrow();
    finish({ records: [] });
    await pending;
    expect(vm.list.snapshot.value).toMatchObject({ loading: true, records: [one] });

    const other = second.vm as unknown as Host;
    other.form.controller.setField('title', 'B');
    other.dialog.controller.open({ id: 'x' });
    expect(other.form.snapshot.value.data['title']).toBe('B');
    expect(other.dialog.snapshot.value).toMatchObject({ open: true, data: { id: 'x' } });
    second.unmount();
  });

  it('宿主用 open 输入开关弹窗，打开时带上当时的数据', async () => {
    const options = reactive<{ open: boolean; data: { id: string } }>({ open: false, data: { id: 'a' } });
    const { wrapper, binding } = mountWith(() => useEntityDialog<string, { id: string }>(options));
    expect(binding.snapshot.value).toMatchObject({ open: false, data: { id: 'a' } });
    options.data = { id: 'b' };
    options.open = true;
    await nextTick();
    expect(binding.snapshot.value).toMatchObject({ open: true, data: { id: 'b' } });
    options.open = false;
    await nextTick();
    expect(binding.snapshot.value.open).toBe(false);
    wrapper.unmount();
  });

  it('只传 entity 时，实体内容变了才重置表单与详情；同内容的新对象不冲掉草稿', async () => {
    const options = reactive<{ fields: typeof fields; entity: Record<string, unknown>; mode: 'edit' }>({
      fields,
      entity: { title: 'A' },
      mode: 'edit'
    });
    const form = mountWith(() => useEntityForm(options));
    const detail = mountWith(() => useEntityDetail(options));
    form.binding.controller.setField('title', 'draft');
    detail.binding.controller.setField('title', 'draft');
    options.entity = { title: 'A' };
    await nextTick();
    expect([form.binding.snapshot.value.data, detail.binding.snapshot.value.form.data]).toEqual([
      { title: 'draft' },
      { title: 'draft' }
    ]);
    options.entity = { title: 'B' };
    await nextTick();
    expect([form.binding.snapshot.value.data, detail.binding.snapshot.value.form.data]).toEqual([
      { title: 'B' },
      { title: 'B' }
    ]);
    form.wrapper.unmount();
    detail.wrapper.unmount();
  });

  it('查询构建器与详情不传字段 / 数据时沿用控制器里的状态', async () => {
    const builder = mountWith(() => useQueryBuilder());
    expect(builder.binding.snapshot.value.fields).toEqual([]);
    builder.binding.controller.setFields([{ name: 'title', displayName: '标题', type: 'string' }]);
    await nextTick();
    expect(builder.binding.snapshot.value.fields.map(field => field.name)).toEqual(['title']);
    const detail = mountWith(() => useEntityDetail({ fields, mode: 'edit' }));
    detail.binding.controller.setField('title', 'draft');
    expect(detail.binding.snapshot.value.form.data).toMatchObject({ title: 'draft' });
    builder.wrapper.unmount();
    detail.wrapper.unmount();
  });
});

/** 在组件 setup 里调用 composable，返回绑定结果。 */
function mountWith<T>(setup: () => T) {
  const host = defineComponent({
    setup() {
      return { binding: setup() };
    },
    render() {
      return h('div');
    }
  });
  const wrapper = mount(host);
  return { wrapper, binding: (wrapper.vm as unknown as { binding: T }).binding };
}
