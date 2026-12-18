import type { FormFieldConfig, RelatedEntityItem } from '@aiao/rx-model';
import type { EntityListControllerOptions, EntityListLoadContext, EntityListLoadResult } from '@aiao/rx-model/headless';
import { Component, provideZonelessChangeDetection, signal, type Type, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  injectEntityDetail,
  injectEntityDialog,
  injectEntityForm,
  injectEntityList,
  injectQueryBuilder,
  injectQueryTable,
  type InjectEntityFormReturn
} from '../headless/bindings';

const fields: FormFieldConfig[] = [{ field: 'title', displayName: '标题', type: 'string' }];
const item = { id: 'one', title: 'one', save: async () => undefined, remove: async () => undefined };

@Component({ standalone: true, template: '' })
class ListHostComponent {
  readonly options = signal<EntityListControllerOptions>({ records: [item], page: 0, pageSize: 10 });
  readonly list = injectEntityList(this.options);
  readonly table = injectQueryTable(this.options);
}

@Component({ standalone: true, template: '' })
class HostComponent {
  readonly options: WritableSignal<{ fields: FormFieldConfig[]; data: { title: string }; mode: 'edit' | 'view' }> =
    signal({
      fields,
      data: { title: 'A' },
      mode: 'edit'
    });
  readonly binding: InjectEntityFormReturn = injectEntityForm(this.options);
}

@Component({ standalone: true, template: '' })
class OptionalModeHostComponent {
  readonly options = signal<{ fields: FormFieldConfig[]; data: { title: string }; mode?: 'view' | 'create' }>({
    fields,
    data: { title: 'A' }
  });
  readonly form = injectEntityForm(this.options);
  readonly detail = injectEntityDetail(this.options);
}

@Component({ standalone: true, template: '' })
class QueryTableHostComponent {
  readonly options = signal({
    records: [{ id: 'one', save: async () => undefined, remove: async () => undefined }],
    capabilities: { canCreate: false, canEdit: false, canDelete: false }
  });
  readonly binding = injectQueryTable(this.options);
}

const relationFields: FormFieldConfig[] = [
  { field: 'title', displayName: '标题', type: 'string' },
  { field: 'owner', displayName: '负责人', type: 'manyToOne', relatedEntityName: 'User' }
];

/** provider 读信号：关联列表加载完成时 provider 不换新，候选靠绑定的 effect 跟随信号刷新。 */
@Component({ standalone: true, template: '' })
class RelationHostComponent {
  readonly users = signal<RelatedEntityItem[]>([]);
  readonly options = {
    fields: relationFields,
    data: { title: 'A', owner: 'u-1' },
    mode: 'edit' as const,
    relatedEntityProvider: () => this.users()
  };
  readonly form = injectEntityForm(this.options);
  readonly detail = injectEntityDetail(this.options);
}

/** 六个绑定挂在同一个宿主上，销毁时一起检查生命周期。 */
@Component({ standalone: true, template: '' })
class AllBindingsHostComponent {
  readonly form = injectEntityForm({ fields, data: { title: 'A' }, mode: 'edit' });
  readonly query = injectQueryBuilder({ fields: [{ name: 'title', displayName: '标题', type: 'string' }] });
  readonly list = injectEntityList({ records: [item] });
  readonly detail = injectEntityDetail({ fields, data: { title: 'A' }, mode: 'edit' });
  readonly dialog = injectEntityDialog<string, { id: string }>();
  readonly table = injectQueryTable({ records: [item] });
}

/** 宿主用信号输入控制弹窗开关。 */
@Component({ standalone: true, template: '' })
class DialogInputHostComponent {
  readonly options = signal<{ open: boolean; data: { id: string } }>({ open: false, data: { id: 'a' } });
  readonly dialog = injectEntityDialog<string, { id: string }>(this.options);
}

/** 只传 entity 的表单与详情。 */
@Component({ standalone: true, template: '' })
class EntityInputHostComponent {
  readonly options = signal<{ fields: FormFieldConfig[]; entity: Record<string, unknown>; mode: 'edit' }>({
    fields,
    entity: { title: 'A' },
    mode: 'edit'
  });
  readonly form = injectEntityForm(this.options);
  readonly detail = injectEntityDetail(this.options);
}

/** 查询构建器不传字段。 */
@Component({ standalone: true, template: '' })
class BareQueryBuilderHostComponent {
  readonly query = injectQueryBuilder();
}

/** 以 zoneless 变更检测创建宿主组件并完成首次检测。 */
function mount<T>(type: Type<T>) {
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  const fixture = TestBed.createComponent(type);
  fixture.detectChanges();
  return { fixture, host: fixture.componentInstance };
}

describe('Angular headless bindings', () => {
  it('signal options 同步字段、mode 和 data，且 mode 变化不丢草稿', () => {
    const { fixture, host } = mount(HostComponent);
    host.binding.controller.setField('title', 'draft');
    host.options.set({ fields, data: { title: 'A' }, mode: 'view' });
    fixture.detectChanges();
    expect(host.binding.snapshot().data['title']).toBe('draft');
    host.options.set({ fields, data: { title: 'B' }, mode: 'view' });
    fixture.detectChanges();
    expect(host.binding.snapshot().data['title']).toBe('B');
  });

  // 撤下可选的 mode 时三端都恢复共享控制器的默认 edit（RV-01a1bb54b35b79d491932d4436e84437）
  it.each(['view', 'create'] as const)('表单与详情的 mode 从 %s 撤下后恢复默认 edit，草稿保留', initialMode => {
    const { fixture, host } = mount(OptionalModeHostComponent);
    host.options.set({ fields, data: { title: 'A' }, mode: initialMode });
    fixture.detectChanges();
    expect(host.form.snapshot().mode).toBe(initialMode);
    host.form.controller.setField('title', 'draft');
    host.detail.controller.form.setField('title', 'draft');

    host.options.set({ fields, data: { title: 'A' } });
    fixture.detectChanges();

    expect(host.form.snapshot().mode).toBe('edit');
    expect(host.detail.snapshot().mode).toBe('edit');
    const kept = initialMode === 'view' ? 'A' : 'draft';
    expect(host.form.snapshot().data['title']).toBe(kept);
    expect(host.detail.snapshot().form.data['title']).toBe(kept);
    host.form.controller.setField('title', 'B');
    host.detail.controller.form.setField('title', 'B');
    expect(host.form.snapshot().data['title']).toBe('B');
    expect(host.detail.snapshot().form.data['title']).toBe('B');
  });

  it('provider 读取的信号变化后，表单与详情的关系候选和展示值随之刷新，草稿保留', () => {
    const { fixture, host } = mount(RelationHostComponent);
    host.form.controller.setField('title', 'draft');
    host.detail.controller.form.setField('title', 'draft');
    expect(host.form.controller.getFieldState('owner')).toMatchObject({ displayValue: 'u-1', relatedItems: [] });

    host.users.set([{ id: 'u-1', displayName: '张三' }]);
    fixture.detectChanges();

    for (const form of [host.form.snapshot(), host.detail.snapshot().form]) {
      expect(form.fieldStates.find(state => state.config.field === 'owner')).toMatchObject({
        displayValue: '张三',
        relatedItems: [{ id: 'u-1', displayName: '张三' }]
      });
      expect(form.data['title']).toBe('draft');
    }
  });

  it('查询表格会同步宿主能力变化', () => {
    const { fixture, host } = mount(QueryTableHostComponent);
    expect(host.binding.snapshot().capabilities?.canCreate).toBe(false);
    host.options.set({
      records: [{ id: 'one', save: async () => undefined, remove: async () => undefined }],
      capabilities: { canCreate: true, canEdit: true, canDelete: false }
    });
    fixture.detectChanges();
    expect(host.binding.snapshot().capabilities?.canEdit).toBe(true);
  });

  it('列表与查询表格初始化保留宿主记录；重传等值输入或只改能力不清记录、不中止进行中的查询', () => {
    const { fixture, host } = mount(ListHostComponent);
    const bindings = [host.list, host.table];
    for (const binding of bindings) expect(binding.snapshot().records).toEqual([item]);
    const signals: AbortSignal[] = [];
    const pending = (context: EntityListLoadContext) =>
      new Promise<EntityListLoadResult>(() => {
        signals.push(context.signal);
      });
    for (const binding of bindings) void binding.controller.refresh(pending);
    host.options.set({ records: [item], page: 0, pageSize: 10 });
    fixture.detectChanges();
    host.options.set({
      records: [item],
      page: 0,
      pageSize: 10,
      capabilities: { canCreate: false, canEdit: true, canDelete: true }
    });
    fixture.detectChanges();
    expect(signals.map(signal => signal.aborted)).toEqual([false, false]);
    for (const binding of bindings)
      expect(binding.snapshot()).toMatchObject({ records: [item], loading: true, capabilities: { canCreate: false } });
  });

  it('列表与查询表格跟随分页、页大小与排序输入，刷新使用新请求上下文', () => {
    const { fixture, host } = mount(ListHostComponent);
    const request = { page: 2, pageSize: 20, sorts: [{ field: 'title', sort: 'desc' as const }] };
    host.options.set({ records: [item], ...request });
    fixture.detectChanges();
    for (const binding of [host.list, host.table]) {
      expect(binding.snapshot()).toMatchObject(request);
      const load = vi.fn(() => ({ records: [] }));
      void binding.controller.refresh(load);
      expect(load).toHaveBeenCalledWith(expect.objectContaining(request));
    }
  });

  it('宿主销毁时六个绑定都退订并释放控制器，进行中的查询晚到也不写快照；另一个宿主不受影响', async () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const first = TestBed.createComponent(AllBindingsHostComponent);
    const second = TestBed.createComponent(AllBindingsHostComponent);
    first.detectChanges();
    second.detectChanges();
    const host = first.componentInstance;
    const bindings = [host.form, host.query, host.list, host.detail, host.dialog, host.table];
    const disposals = bindings.map(binding => vi.spyOn(binding.controller, 'dispose'));
    let finish: (result: EntityListLoadResult<typeof item>) => void = () => undefined;
    const pending = host.list.controller.refresh(() => new Promise(resolve => (finish = resolve)));
    expect(host.list.snapshot()).toMatchObject({ loading: true, records: [item] });

    first.destroy();
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledTimes(1);
    expect(() => host.form.controller.setField('title', 'B')).toThrow();
    finish({ records: [] });
    await pending;
    expect(host.list.snapshot()).toMatchObject({ loading: true, records: [item] });

    const other = second.componentInstance;
    other.form.controller.setField('title', 'B');
    other.dialog.controller.open({ id: 'x' });
    expect(other.form.snapshot().data['title']).toBe('B');
    expect(other.dialog.snapshot()).toMatchObject({ open: true, data: { id: 'x' } });
    second.destroy();
  });

  it('宿主用 open 输入开关弹窗，打开时带上当时的数据', () => {
    const { fixture, host } = mount(DialogInputHostComponent);
    expect(host.dialog.snapshot()).toMatchObject({ open: false, data: { id: 'a' } });
    host.options.set({ open: true, data: { id: 'b' } });
    fixture.detectChanges();
    expect(host.dialog.snapshot()).toMatchObject({ open: true, data: { id: 'b' } });
    host.options.set({ open: false, data: { id: 'b' } });
    fixture.detectChanges();
    expect(host.dialog.snapshot().open).toBe(false);
  });

  it('只传 entity 时，实体内容变了才重置表单与详情；同内容的新对象不冲掉草稿', () => {
    const { fixture, host } = mount(EntityInputHostComponent);
    host.form.controller.setField('title', 'draft');
    host.detail.controller.setField('title', 'draft');
    host.options.set({ fields, entity: { title: 'A' }, mode: 'edit' });
    fixture.detectChanges();
    expect([host.form.snapshot().data, host.detail.snapshot().form.data]).toEqual([
      { title: 'draft' },
      { title: 'draft' }
    ]);
    host.options.set({ fields, entity: { title: 'B' }, mode: 'edit' });
    fixture.detectChanges();
    expect([host.form.snapshot().data, host.detail.snapshot().form.data]).toEqual([{ title: 'B' }, { title: 'B' }]);
  });

  it('查询构建器不传字段时沿用控制器里的字段', () => {
    const { fixture, host } = mount(BareQueryBuilderHostComponent);
    expect(host.query.snapshot().fields).toEqual([]);
    host.query.controller.setFields([{ name: 'title', displayName: '标题', type: 'string' }]);
    fixture.detectChanges();
    expect(host.query.snapshot().fields.map(field => field.name)).toEqual(['title']);
  });
});
