/**
 * headless 控制器公开动作的补充契约（US-403 AC#20）。
 *
 * 这些动作此前只经框架绑定或默认组件间接走到：查询构建器换字段、详情切 Tab、弹窗带结果关闭、
 * 表单的模式与字段同步、列表的状态与选择动作及写入拒绝。这里直接对着 `/headless` 入口验证，
 * 并覆盖释放后的订阅与动作。
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createEntityDetailController,
  createEntityDialogController,
  createEntityFormController,
  createEntityListController,
  createQueryBuilderController,
  type EntityInstance,
  type FieldMetadata,
  type FormFieldConfig
} from '../headless.js';

const record = (id: string): EntityInstance => ({
  id,
  title: id,
  save: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined)
});

const ids = (records: readonly EntityInstance[]): string[] => records.map(item => item.id);

describe('查询构建器控制器', () => {
  const title: FieldMetadata = { name: 'title', displayName: '标题', type: 'string' };
  const views: FieldMetadata = { name: 'views', displayName: '浏览量', type: 'number' };

  it('换字段后按新字段重新校验并发出 fieldsChanged；结构相同的字段不发事件；退订后不再通知', () => {
    const controller = createQueryBuilderController({ fields: [title, views] });
    controller.addRule(null, { field: 'views', operator: '>', value: 5 });
    const events: string[] = [];
    const stop = controller.subscribe((_snapshot, event) => events.push(event.type));

    controller.setFields([{ ...title }, { ...views }]);
    expect(events).toEqual([]);

    controller.setFields([title]);
    expect(events).toContain('fieldsChanged');
    expect(controller.snapshot.fields.map(field => field.name)).toEqual(['title']);
    expect(controller.snapshot.valid).toBe(false);
    expect(controller.snapshot.validation.errors).toEqual([
      expect.objectContaining({ field: 'views', rule: 'fieldExists' })
    ]);

    stop();
    const seen = events.length;
    controller.setFields([title, views]);
    expect(events).toHaveLength(seen);
    expect(controller.snapshot.valid).toBe(true);
    controller.dispose();
  });

  it('改嵌套上限后按新上限判定能否加分组，已有分组不受影响', () => {
    const controller = createQueryBuilderController({ fields: [title], config: { maxNestingLevel: 3 } });
    const root = controller.snapshot.state.rootGroup.id;
    const outer = controller.addGroup(root);
    controller.setMaxNestingLevel(2);
    expect(() => controller.addGroup(outer)).toThrow();
    controller.setMaxNestingLevel(3);
    const inner = controller.addGroup(outer);
    expect(controller.snapshot.state.rootGroup.rules).toMatchObject([{ id: outer, rules: [{ id: inner }] }]);
    controller.setMaxNestingLevel(2);
    expect(controller.snapshot.state.rootGroup.rules).toMatchObject([{ id: outer, rules: [{ id: inner }] }]);
    controller.dispose();
    expect(() => controller.setMaxNestingLevel(4)).toThrow(/disposed/);
  });

  it('释放后订阅只返回空操作，动作报错，重复释放没有副作用', () => {
    const controller = createQueryBuilderController({ fields: [title] });
    controller.dispose();
    controller.dispose();
    const listener = vi.fn();
    const stop = controller.subscribe(listener);
    stop();
    expect(() => controller.setFields([title, views])).toThrow(/disposed/);
    expect(() => controller.addRule(null)).toThrow(/disposed/);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('详情控制器', () => {
  const fields: FormFieldConfig[] = [{ field: 'title', displayName: '标题', type: 'string', required: true }];
  const tabs = [
    { key: 'basic', label: '基本信息', type: 'form' as const },
    { key: 'system', label: '系统字段', type: 'form' as const }
  ];

  it('切到已声明的 Tab 并发出 tabChanged；未知 Tab 报错且当前 Tab 不变；退订后不再通知', () => {
    const detail = createEntityDetailController({ fields, data: { title: 'A' }, mode: 'edit', tabs });
    expect(detail.snapshot.activeTab).toBe('basic');
    const events: string[] = [];
    const stop = detail.subscribe((_snapshot, event) => events.push(event.type));

    detail.selectTab('system');
    expect(detail.snapshot.activeTab).toBe('system');
    expect(events).toEqual(['tabChanged']);
    expect(() => detail.selectTab('missing')).toThrow(/Unknown detail tab/);
    expect(detail.snapshot.activeTab).toBe('system');

    stop();
    detail.selectTab('basic');
    expect(detail.snapshot.activeTab).toBe('basic');
    expect(events).toEqual(['tabChanged']);
    detail.dispose();
  });

  it('草稿不合法时保存直接返回校验结果：不调用持久化回调，不进入保存状态', async () => {
    const detail = createEntityDetailController({ fields, data: { title: '' }, mode: 'edit', tabs });
    const events: string[] = [];
    detail.subscribe((_snapshot, event) => events.push(event.type));
    const onSave = vi.fn();

    const result = await detail.save(onSave);
    expect(result.valid).toBe(false);
    expect(onSave).not.toHaveBeenCalled();
    expect(detail.snapshot).toMatchObject({ saving: false, open: true, error: null });
    expect(events).not.toContain('saving');
    expect(detail.snapshot.form.errors.map(error => error.field)).toEqual(['title']);
    detail.dispose();
  });

  it('释放后订阅只返回空操作，动作报错，重复释放没有副作用', () => {
    const detail = createEntityDetailController({ fields, data: { title: 'A' }, mode: 'edit', tabs });
    detail.dispose();
    detail.dispose();
    const listener = vi.fn();
    detail.subscribe(listener)();
    expect(() => detail.selectTab('system')).toThrow(/disposed/);
    expect(() => detail.open()).toThrow(/disposed/);
    expect(() => detail.close()).toThrow(/disposed/);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('弹窗控制器', () => {
  it('关闭时带上结果，再次打开清掉上一次结果并沿用数据；结构相同的数据不重复发布', () => {
    const dialog = createEntityDialogController<string, { id: string }>();
    const events: string[] = [];
    dialog.subscribe((_snapshot, event) => events.push(event.type));

    dialog.open({ id: 'a' });
    dialog.setData({ id: 'a' });
    dialog.close('cancelled');
    expect(dialog.snapshot).toMatchObject({ open: false, result: 'cancelled', data: { id: 'a' } });
    dialog.open();
    expect(dialog.snapshot).toMatchObject({ open: true, result: undefined, data: { id: 'a' } });
    expect(events).toEqual(['opened', 'closed', 'opened']);

    dialog.dispose();
    const listener = vi.fn();
    dialog.subscribe(listener)();
    expect(() => dialog.close()).toThrow(/disposed/);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('表单控制器', () => {
  it('结构相同的字段与相同模式不重置；切到 view 清掉解析失败；未知字段报错', () => {
    const fields: FormFieldConfig[] = [{ field: 'count', displayName: '数量', type: 'integer' }];
    const form = createEntityFormController({ fields, data: { count: 1 }, mode: 'edit' });
    const events: string[] = [];
    form.subscribe((_snapshot, event) => events.push(event.type));

    form.setFields([{ ...fields[0]! }]);
    form.setMode('edit');
    expect(events).toEqual([]);

    expect(form.setField('count', 'abc')).toMatchObject({ ok: false });
    expect(form.snapshot.errors.map(error => error.field)).toEqual(['count']);
    form.setMode('view');
    expect(form.snapshot.errors).toEqual([]);
    expect(form.snapshot.data).toEqual({ count: 1 });
    expect(() => form.setField('missing', 1)).toThrow(/Unknown form field/);

    form.dispose();
    const listener = vi.fn();
    form.subscribe(listener)();
    expect(() => form.setMode('edit')).toThrow(/disposed/);
    expect(listener).not.toHaveBeenCalled();
  });

  it('写入宿主数据里没有的字段也算改动', () => {
    const form = createEntityFormController({
      fields: [
        { field: 'title', displayName: '标题', type: 'string' },
        { field: 'note', displayName: '备注', type: 'string' }
      ],
      data: { title: 'A' },
      mode: 'edit'
    });
    expect(form.snapshot.dirty).toBe(false);
    form.setField('note', '补充');
    expect(form.snapshot.dirty).toBe(true);
    form.dispose();
  });

  it('多选值按选项标签展示，逗号分隔的字符串同样可读；没有标签的选项值原样展示', () => {
    const form = createEntityFormController({
      fields: [
        {
          field: 'tags',
          displayName: '标签',
          type: 'stringArray',
          options: { a: { label: '甲' }, b: { label: '乙' } }
        },
        { field: 'kind', displayName: '类型', type: 'enum', options: { x: { label: '某类' } } }
      ],
      data: { tags: 'a, b,c', kind: 'y' },
      mode: 'view'
    });
    const display = (field: string): string | undefined =>
      form.snapshot.fieldStates.find(state => state.config.field === field)?.displayValue;
    expect(display('tags')).toBe('甲, 乙, c');
    expect(display('kind')).toBe('y');
    form.dispose();
  });
});

describe('列表控制器', () => {
  it('宿主管理的加载状态与错误、切换与清空选择都发布出去；退订后不再通知', () => {
    const list = createEntityListController({ records: [record('1'), record('2')] });
    const events: string[] = [];
    const stop = list.subscribe((_snapshot, event) => events.push(event.type));

    list.setLoading(true);
    list.setError(new Error('boom'));
    expect(list.snapshot).toMatchObject({ loading: true, error: new Error('boom') });
    list.toggleSelection('1');
    list.toggleSelection('2');
    list.toggleSelection('1');
    expect(list.snapshot.selectedIds).toEqual(['2']);
    list.clearSelection();
    expect(list.snapshot.selectedIds).toEqual([]);
    expect(events).toEqual([
      'statusChanged',
      'statusChanged',
      'selectionChanged',
      'selectionChanged',
      'selectionChanged',
      'selectionChanged'
    ]);

    stop();
    list.setLoading(false);
    expect(events).toHaveLength(6);
    list.dispose();
    const listener = vi.fn();
    list.subscribe(listener)();
    expect(() => list.setLoading(true)).toThrow(/disposed/);
    expect(listener).not.toHaveBeenCalled();
  });

  it('排序与当前相同时不失效旧页；没有数据源时刷新返回当前记录', async () => {
    const list = createEntityListController({ records: [record('1')], sorts: [{ field: 'title', sort: 'asc' }] });
    const listener = vi.fn();
    list.subscribe(listener);
    list.setSorts([{ field: 'title', sort: 'asc' }]);
    expect(listener).not.toHaveBeenCalled();
    expect(ids(await list.refresh())).toEqual(['1']);
    expect(ids(list.snapshot.records)).toEqual(['1']);
    list.dispose();
  });

  it('没有写入回调、能力不允许或实体不在当前页时拒绝写入，记录不变', async () => {
    const bare = createEntityListController({ records: [record('1')] });
    await expect(bare.create({})).rejects.toThrow(/no create action/);
    await expect(bare.update('1', { title: 'x' })).rejects.toThrow(/no update action/);
    await expect(bare.remove(['1'])).rejects.toThrow(/no delete action/);
    await expect(bare.update('missing', {})).rejects.toThrow(/Unknown entity/);

    const onCreate = vi.fn();
    const onUpdate = vi.fn();
    const onDelete = vi.fn();
    const denied = createEntityListController({
      records: [record('1')],
      capabilities: { canCreate: false, canEdit: false, canDelete: false },
      onCreate,
      onUpdate,
      onDelete
    });
    await expect(denied.create({})).rejects.toThrow(/not allowed/);
    await expect(denied.update('1', {})).rejects.toThrow(/not allowed/);
    await expect(denied.remove(['1'])).rejects.toThrow(/not allowed/);
    expect([onCreate, onUpdate, onDelete].map(fn => fn.mock.calls.length)).toEqual([0, 0, 0]);
    expect(ids(denied.snapshot.records)).toEqual(['1']);
  });

  it('同一实体的上一笔更新失败后，排在后面的更新照常执行', async () => {
    const onUpdate = vi
      .fn()
      .mockRejectedValueOnce(new Error('first failed'))
      .mockImplementation(async (item: EntityInstance, changes: Record<string, unknown>) => ({ ...item, ...changes }));
    const list = createEntityListController({ records: [record('1')], onUpdate });
    const first = list.update('1', { title: 'a' });
    const second = list.update('1', { title: 'b' });
    await expect(first).rejects.toThrow('first failed');
    await expect(second).resolves.toMatchObject({ id: '1', title: 'b' });
    expect(list.snapshot.records[0]).toMatchObject({ title: 'b' });
  });

  it('没有数据源的受约束视图在更新与删除后清空当前页，等宿主补数据', async () => {
    const query = { combinator: 'and', rules: [{ field: 'title', operator: '=', value: '1' }] };
    const updated = createEntityListController({
      records: [record('1'), record('2')],
      query,
      onUpdate: async (item, changes) => ({ ...item, ...changes })
    });
    updated.select(['1']);
    await updated.update('1', { title: 'x' });
    expect(updated.snapshot).toMatchObject({ records: [], total: undefined, selectedIds: [] });

    const removed = createEntityListController({ records: [record('1'), record('2')], query, onDelete: vi.fn() });
    removed.select(['2']);
    await removed.remove(['1']);
    expect(removed.snapshot).toMatchObject({ records: [], total: undefined, selectedIds: [] });
  });
});
