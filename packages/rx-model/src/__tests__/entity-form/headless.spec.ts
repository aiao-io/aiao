import { describe, expect, it, vi } from 'vitest';
import { createEntityFormController, type FormFieldConfig } from '../../entity-form/headless.js';

const fields: FormFieldConfig[] = [
  { field: 'title', displayName: '标题', type: 'string', required: true },
  { field: 'count', displayName: '数量', type: 'integer' },
  { field: 'locked', displayName: '锁定', type: 'string', readonly: true }
];

describe('EntityFormController', () => {
  it('解析失败的返回值与 validationErrors 只含本次输入的错误，全量错误在快照里', () => {
    const controller = createEntityFormController({
      fields,
      data: { title: '', count: 1, locked: '系统值' },
      mode: 'edit'
    });
    const events: unknown[] = [];
    controller.subscribe((_snapshot, event) => events.push(event));
    const fieldOnly = { valid: false, errors: [expect.objectContaining({ field: 'count' })] };
    expect(controller.setField('count', '不是数字')).toEqual({ ok: false, result: fieldOnly });
    expect(events).toEqual([{ type: 'validationErrors', result: fieldOnly }]);
    expect(controller.snapshot.errors.map(error => error.field)).toEqual(['title', 'count']);
  });

  it('在 Node 环境提供字段解析、错误定位和提交变更集', () => {
    const controller = createEntityFormController({
      fields,
      data: { title: '初始', count: 1, locked: '系统值' },
      mode: 'edit'
    });
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);

    const changed = controller.setField('count', '2');
    expect(changed.ok).toBe(true);
    expect(controller.snapshot.data.count).toBe(2);
    expect(controller.snapshot.dirty).toBe(true);
    expect(controller.getFieldState('count')).toMatchObject({ value: 2, readonly: false, displayValue: '2' });

    const invalid = controller.setField('count', '不是数字');
    expect(invalid.ok).toBe(false);
    expect(controller.snapshot.data.count).toBe(2);
    expect(controller.snapshot.errors[0]?.field).toBe('count');
    expect(controller.getFieldState('count')?.error?.field).toBe('count');
    expect(controller.submit()).toMatchObject({ valid: false, result: { errors: [{ field: 'count' }] } });

    controller.setField('count', '2');
    const submitted = controller.submit();
    expect(submitted).toEqual({
      valid: true,
      data: { title: '初始', count: 2, locked: '系统值' },
      changes: { count: 2 }
    });
    expect(listener).toHaveBeenCalled();

    unsubscribe();
    controller.dispose();
    expect(() => controller.setField('title', '已销毁')).toThrow(/disposed/);
  });

  it('view 模式阻止写入和提交，取消恢复最近一次输入', () => {
    const controller = createEntityFormController({ fields, data: { title: '标题', count: 1 }, mode: 'view' });
    const readonly = controller.setField('title', '新标题');
    expect(readonly.ok).toBe(true);
    expect(controller.snapshot.data.title).toBe('标题');
    expect(controller.submit()).toEqual({ valid: false, result: { valid: false, errors: [] } });

    controller.setMode('edit');
    controller.setField('title', '修改');
    expect(controller.snapshot.dirty).toBe(true);
    expect(controller.cancel()).toEqual({ title: '标题', count: 1 });
    expect(controller.snapshot.dirty).toBe(false);
  });

  it('宿主数据更新会清掉旧错误和输入残留', () => {
    const controller = createEntityFormController({ fields, data: { title: 'A', count: 1 }, mode: 'edit' });
    controller.setField('count', 'bad');
    controller.setData({ title: 'B', count: 3 });
    expect(controller.snapshot.data).toEqual({ title: 'B', count: 3 });
    expect(controller.snapshot.errors).toEqual([]);
    expect(controller.snapshot.dirty).toBe(false);
  });

  it('初始非法值、多个字段错误和嵌套值都保持可观察且隔离', () => {
    const nested = { enabled: true };
    const controller = createEntityFormController({
      fields: [
        { field: 'count', displayName: '数量', type: 'integer', required: true },
        { field: 'json', displayName: 'JSON', type: 'json' }
      ],
      data: { count: 'bad', json: nested },
      mode: 'edit'
    });
    expect(controller.snapshot.valid).toBe(false);
    const snapshotValue = controller.snapshot.data.json as { enabled: boolean };
    snapshotValue.enabled = false;
    expect((controller.snapshot.data.json as { enabled: boolean }).enabled).toBe(true);
    controller.setField('count', 'still bad');
    controller.setField('json', '{bad');
    expect(controller.snapshot.errors.map(error => error.field)).toEqual(['count', 'json']);
    expect(controller.validate().errors.map(error => error.field)).toEqual(['count', 'json']);
    expect(controller.snapshot.errors.map(error => error.field)).toEqual(['count', 'json']);
  });
});

describe('EntityFormController 渲染数据与宿主输入（US-403 AC#2～#5）', () => {
  const renderFields: FormFieldConfig[] = [
    { field: 'title', displayName: '标题', type: 'string', required: true },
    { field: 'owner', displayName: '负责人', type: 'manyToOne', relatedEntityName: 'User', relatedNamespace: 'team' },
    { field: 'avatar', displayName: '头像', type: 'oneToOne' },
    { field: 'status', displayName: '状态', type: 'enum', options: { open: { label: '开启' } } },
    { field: 'secret', displayName: '内部备注', type: 'string', hidden: true }
  ];

  it('字段快照给出可见性、关系候选与按候选回显的展示值', () => {
    const provider = vi.fn((entityName: string) =>
      entityName === 'User' ? [{ id: 'u-1', displayName: '张三', avatarUrl: '/a.png' }] : []
    );
    const controller = createEntityFormController({
      fields: renderFields,
      data: { title: 'T', owner: 'u-1', avatar: null, status: 'open', secret: 's' },
      mode: 'view',
      relatedEntityProvider: provider
    });
    const states = new Map(controller.snapshot.fieldStates.map(state => [state.config.field, state]));
    expect(provider).toHaveBeenCalledWith('User', 'team');
    expect(states.get('owner')).toMatchObject({
      hidden: false,
      readonly: true,
      displayValue: '张三',
      relatedItems: [{ id: 'u-1', displayName: '张三' }]
    });
    // 只取候选契约里的 id 与显示名，不把宿主条目上的其他属性带进快照
    expect(states.get('owner')?.relatedItems).toEqual([{ id: 'u-1', displayName: '张三' }]);
    // 关系字段没有关联实体名时候选为空数组（默认表单此时显示「无可选项」提示）；非关系字段没有候选
    expect(states.get('avatar')?.relatedItems).toEqual([]);
    expect(states.get('title')).not.toHaveProperty('relatedItems');
    expect(states.get('status')).toMatchObject({ hidden: false, displayValue: '开启' });
    expect(states.get('secret')).toMatchObject({ hidden: true, value: 's' });
  });

  it('同一 provider 再次传入会重读候选：变化才发布 relatedItemsChanged，草稿与未修正的解析失败都保留', () => {
    let items: { id: string; displayName: string }[] = [];
    const provider = () => items;
    const controller = createEntityFormController({
      fields: [...renderFields, { field: 'count', displayName: '数量', type: 'integer' }],
      data: { title: 'T', owner: 'u-1', count: 1 },
      mode: 'edit',
      relatedEntityProvider: provider
    });
    controller.setField('title', '草稿');
    controller.setField('count', '不是数字');
    const events: unknown[] = [];
    controller.subscribe((_snapshot, event) => events.push(event));

    controller.setRelatedEntityProvider(provider);
    expect(events).toEqual([]);

    items = [{ id: 'u-1', displayName: '张三' }];
    controller.setRelatedEntityProvider(provider);
    expect(events).toEqual([{ type: 'relatedItemsChanged' }]);
    expect(controller.getFieldState('owner')).toMatchObject({ displayValue: '张三', relatedItems: items });
    expect(controller.snapshot).toMatchObject({ data: { title: '草稿', count: 1 }, dirty: true });
    expect(controller.snapshot.errors.map(error => error.field)).toEqual(['count']);

    // 换成候选相同的新 provider：快照不变，不发布事件
    controller.setRelatedEntityProvider(() => [{ id: 'u-1', displayName: '张三' }]);
    expect(events).toHaveLength(1);
    controller.setRelatedEntityProvider(undefined);
    expect(events).toEqual([{ type: 'relatedItemsChanged' }, { type: 'relatedItemsChanged' }]);
    expect(controller.getFieldState('owner')).toMatchObject({ displayValue: 'u-1', relatedItems: [] });
  });

  it('setFields 新增的关系字段按当前 provider 读取候选', () => {
    const controller = createEntityFormController({
      fields: [{ field: 'title', displayName: '标题', type: 'string' }],
      data: { title: 'T', owner: 'u-1' },
      mode: 'view',
      relatedEntityProvider: () => [{ id: 'u-1', displayName: '张三' }]
    });
    controller.setFields([
      { field: 'title', displayName: '标题', type: 'string' },
      { field: 'owner', displayName: '负责人', type: 'manyToOne', relatedEntityName: 'User' }
    ]);
    expect(controller.getFieldState('owner')).toMatchObject({
      displayValue: '张三',
      relatedItems: [{ id: 'u-1', displayName: '张三' }]
    });
  });

  it('edit 模式下的只读字段：setField 不改数据、不发布事件，提交变更集不含该字段', () => {
    const controller = createEntityFormController({ fields, data: { title: '标题', count: 1, locked: '系统值' } });
    const listener = vi.fn();
    controller.subscribe(listener);
    expect(controller.setField('locked', '篡改')).toEqual({
      ok: true,
      event: { field: 'locked', type: 'string', value: '系统值', previousValue: '系统值' }
    });
    expect(listener).not.toHaveBeenCalled();
    expect(controller.snapshot).toMatchObject({ data: { locked: '系统值' }, dirty: false });
    expect(controller.getFieldState('locked')).toMatchObject({ readonly: true, displayValue: '系统值' });
    controller.setField('count', '5');
    expect(controller.submit()).toMatchObject({ valid: true, changes: { count: 5 } });
  });

  it('空值按严格解析写成 null；必填约束只在校验与提交时按字段报出，最近合法值不被解析失败覆盖', () => {
    const controller = createEntityFormController({ fields, data: { title: '标题', count: 3 } });
    expect(controller.setField('count', '')).toMatchObject({ ok: true, event: { value: null, previousValue: 3 } });
    expect(controller.setField('title', '')).toMatchObject({ ok: true, event: { value: null } });
    expect(controller.snapshot.data).toMatchObject({ title: null, count: null });
    controller.setField('count', '7');
    expect(controller.setField('count', '7.5').ok).toBe(false);
    expect(controller.snapshot.data.count).toBe(7);
    const submitted = controller.submit();
    expect(submitted.valid).toBe(false);
    expect(submitted.valid ? [] : submitted.result.errors.map(error => error.field)).toEqual(['title', 'count']);
    expect(controller.getFieldState('title')?.error?.field).toBe('title');
  });

  it('setEntity 只取字段对应的值（缺失补 null），并清掉旧输入与解析失败', () => {
    const controller = createEntityFormController({ fields, entity: { title: '旧', count: 1, extra: '不在字段里' } });
    expect(controller.snapshot.data).toEqual({ title: '旧', count: 1, locked: null });
    controller.setField('title', '草稿');
    controller.setField('count', '坏值');
    const events: unknown[] = [];
    controller.subscribe((_snapshot, event) => events.push(event));
    controller.setEntity({ title: '新实体', count: 9 });
    expect(events).toEqual([{ type: 'reset', reason: 'data', data: { title: '新实体', count: 9, locked: null } }]);
    expect(controller.snapshot).toMatchObject({
      data: { title: '新实体', count: 9, locked: null },
      errors: [],
      dirty: false
    });
  });

  it('宿主更新输入后：提交使用新数据并相对新输入计算变更集，取消回到新输入', () => {
    const controller = createEntityFormController({ fields, data: { title: 'A', count: 1, locked: 'L' } });
    controller.setField('title', '本地草稿');
    controller.setData({ title: 'B', count: 2, locked: 'L' });
    expect(controller.submit()).toEqual({ valid: true, data: { title: 'B', count: 2, locked: 'L' }, changes: {} });
    controller.setField('count', '3');
    expect(controller.submit()).toMatchObject({ valid: true, changes: { count: 3 } });
    expect(controller.cancel()).toEqual({ title: 'B', count: 2, locked: 'L' });
    expect(controller.snapshot.dirty).toBe(false);
  });
});
