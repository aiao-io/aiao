import {
  AiaoRx,
  AiaoRxUniqueViolationError,
  Entity,
  EntityBase,
  type EntityType,
  getEntityMetadata,
  PropertyType,
  RelationKind
} from '@aiao/rx';
import { buildDetailTabs, type EntityFormData, type FormFieldConfig, type FormValidationResult } from '@aiao/rx-model';
import { Account, Contract, Invoice, Todo } from '@aiao/rx-test/entities';
import { mount } from '@vue/test-utils';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { markRaw } from 'vue';
import type { EntityDetailDialogData } from '../../entity-detail/entity-detail-types';
import EntityDetail from '../../entity-detail/EntityDetail.vue';
import EntityList from '../../entity-list/EntityList.vue';
import QueryTable from '../../entity-table/QueryTable.vue';
import { createInMemoryAiaoRx, IN_MEMORY_ADAPTER_NAME, InMemoryAiaoRxAdapter } from '../testing/in-memory-rx';
import { createAiaoRxDialogHost } from '../testing/mount-utils';

// entity-detail 模板按 tab 类型导入 EntityList（其模块图里有实体表格 → VTable），
// 引擎打桩与其余表格 spec 同口径（真实组件代码照常执行）。
vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

/** 带一对多关系 + 必填字段的测试实体（tabs / 校验场景用）。 */
@Entity({
  name: 'DetailGroup',
  namespace: 'test',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'count', type: PropertyType.integer }
  ],
  relations: [
    {
      name: 'children',
      displayName: '子项',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'DetailChild',
      mappedProperty: 'group'
    }
  ]
})
class DetailGroup extends EntityBase {
  declare title: string;
  declare count: number;
}

/** 一对多关系的另一端（注册进 AiaoRx 供关系元数据校验）。 */
@Entity({
  name: 'DetailChild',
  namespace: 'test',
  properties: [{ name: 'label', type: PropertyType.string }],
  relations: [
    {
      name: 'group',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'DetailGroup',
      mappedProperty: 'children'
    }
  ]
})
class DetailChild extends EntityBase {
  declare label: string;
}

const FLUSH = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

type DetailVM = InstanceType<typeof EntityDetail> & {
  dialogTitle: string;
  isCreateMode: boolean;
  draftEntity: { id: string } | null;
  formFieldsValue: FormFieldConfig[];
  formDataValue: EntityFormData;
  formModeValue: 'view' | 'edit' | 'create';
  tabs: Array<{ key: string; type: string; label: string }>;
  activeTabKey: string;
  activeRelationName: string | undefined;
  editChain: string[];
  creationChain: string[];
  buildFixedQuery(tab: Parameters<InstanceType<typeof EntityDetail>['buildFixedQuery']>[0]):
    | {
        combinator: 'and';
        rules: unknown[];
      }
    | undefined;
  buildFixedFormData(
    tab: Parameters<InstanceType<typeof EntityDetail>['buildFixedFormData']>[0]
  ): EntityFormData | undefined;
  selectTab(key: string): void;
  onFormDataChanged(data: EntityFormData): void;
  onFormSubmitted(data: EntityFormData): void;
  onFormCancelled(): void;
  onFieldChanged(event: { field: string; type: string; value: unknown; previousValue: unknown }): void;
  onSave(): void;
  onCancel(): void;
};

/**
 * EntityDetail —— **真实组件源码**（对齐 Angular 侧）。
 *
 * 覆盖 create 模式草稿实体生命周期（内存草稿 → 校验拦截 → 保存才落库）、
 * 对话框数据语境（fixedFormData 只读合并、delegateSave、creationChain 循环创建阻断）、
 * 关系 tabs（buildDetailTabs / selectTab 校验 / buildFixedQuery）、
 * formSubmitted / formCancelled 输出。数据库走 {@link createInMemoryAiaoRx} 的真实
 * entityManager → Repository → 内存适配器链路。
 */

describe('EntityDetail（真实组件）', () => {
  let rx: AiaoRx;
  let adapter: InMemoryAiaoRxAdapter;
  let closeSpy: ReturnType<typeof vi.fn<(result?: unknown) => unknown>>;

  beforeAll(async () => {
    // 实体类的装饰器注册表是全局的：同一类只能绑定一个 AiaoRx 实例（resolveEntityManager 判据），
    // 因此整个文件共用一个实例，测试间经 adapter.resetData() 清业务数据。
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        #listeners = new Set<(event: MessageEvent) => void>();
        addEventListener(_type: string, listener: (event: MessageEvent) => void): void {
          this.#listeners.add(listener);
        }
        removeEventListener(_type: string, listener: (event: MessageEvent) => void): void {
          this.#listeners.delete(listener);
        }
        postMessage(): void {
          // 单 tab 测试：不回环投递
        }
        close(): void {
          this.#listeners.clear();
        }
      }
    );
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {
          // happy-dom 无 ResizeObserver
        }
        unobserve(): void {
          // no-op
        }
        disconnect(): void {
          // no-op
        }
      }
    );
    rx = createInMemoryAiaoRx([
      ...([Todo, Account, Invoice, Contract] as unknown as EntityType[]),
      DetailGroup,
      DetailChild
    ]);
    await rx.connect(IN_MEMORY_ADAPTER_NAME);
    const { firstValueFrom } = await import('rxjs');
    adapter = (await firstValueFrom(rx.localAdapter$)) as unknown as InMemoryAiaoRxAdapter;
  });

  beforeEach(() => {
    adapter.resetData();
    closeSpy = vi.fn<(result?: unknown) => unknown>();
  });

  const dialogData = (over: Partial<EntityDetailDialogData> = {}): EntityDetailDialogData => ({
    // test-utils 会把 mount props 深响应式化；EntityMetadata 含不可配置的 Map 属性，必须 markRaw
    metadata: markRaw(getEntityMetadata(DetailGroup)),
    formFields: [
      { field: 'title', displayName: '标题', type: 'string', required: true },
      { field: 'count', displayName: '数量', type: 'integer' }
    ] as FormFieldConfig[],
    formData: { title: '', count: 0 },
    formMode: 'create',
    ...over
  });

  function createWithDialog(data: EntityDetailDialogData) {
    const host = createAiaoRxDialogHost(rx, closeSpy, EntityDetail);
    const wrapper = mount(host, { props: { ...data } });
    const detail = wrapper.findComponent(EntityDetail);
    const component = detail.vm as unknown as DetailVM;
    return {
      wrapper,
      detail,
      component,
      submitted: () => detail.emitted('formSubmitted') as EntityFormData[][] | undefined,
      cancelled: () => detail.emitted('formCancelled') as unknown[][] | undefined,
      validationErrors: () => detail.emitted('validationErrors') as FormValidationResult[][] | undefined
    };
  }

  function createWithRouteInputs(namespace: string, name: string, entityId: string) {
    const host = createAiaoRxDialogHost(rx, vi.fn(), EntityDetail);
    const wrapper = mount(host, {
      props: { namespace, name, entityId }
    });
    const detail = wrapper.findComponent(EntityDetail);
    const component = detail.vm as unknown as DetailVM;
    return { wrapper, detail, component };
  }

  const repoOf = () => rx.entityManager.getRepository(DetailGroup as unknown as EntityType);
  /**
   * 查询当前落库行。
   *
   * @remarks 活查询任务可能跨用例驻留，首次发射可能是热启动的旧缓存 ——
   * 等增量合并落地后取最后一次发射。
   */
  const findAll = async (): Promise<unknown[]> => {
    const seen: unknown[][] = [];
    const subscription = repoOf()
      .find({ where: { combinator: 'and', rules: [] } } as never)
      .subscribe(rows => seen.push(rows));
    await FLUSH();
    await FLUSH();
    subscription.unsubscribe();
    return seen.at(-1) ?? [];
  };

  it('create 模式（对话框数据）立即建内存草稿，不落库，标题为 新建+显示名', async () => {
    const { component } = createWithDialog(dialogData());
    await FLUSH();

    expect(component.dialogTitle).toBe('新建DetailGroup');
    expect(component.isCreateMode).toBe(true);
    expect(component.draftEntity).not.toBeNull();
    expect(component.draftEntity!.id).toBeTruthy();
    // 草稿尚未保存：仓库里查不到
    expect(await findAll()).toHaveLength(0);
  });

  it('校验失败阻止保存：输出 validationErrors、草稿保留、不落库', async () => {
    const { component, validationErrors } = createWithDialog(dialogData());
    await FLUSH();

    component.onSave();
    expect(validationErrors()).toHaveLength(1);
    expect(validationErrors()?.[0][0].valid).toBe(false);
    expect(validationErrors()?.[0][0].errors[0]).toMatchObject({ field: 'title' });
    expect(component.draftEntity).not.toBeNull();

    await FLUSH();
    expect(await findAll()).toHaveLength(0);
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('字段校验反馈贴近输入框，修正一个字段时保留其他错误（US-104）', async () => {
    const data = dialogData();
    const { wrapper, component } = createWithDialog({
      ...data,
      formFields: data.formFields!.map(field => ({ ...field, required: true })),
      formData: { title: '', count: null }
    });
    await FLUSH();
    const title = wrapper.get('fieldset input[type="text"]');
    const count = wrapper.get('fieldset [data-slot="number-input-control"]');
    expect(title.attributes('aria-invalid')).toBeUndefined();

    component.onSave();
    await FLUSH();
    for (const input of [title, count]) {
      const error = input.element.closest('fieldset')?.querySelector('[role="alert"]');
      expect(error?.textContent).toContain('是必填项');
      expect(input.attributes('aria-invalid')).toBe('true');
      expect(input.attributes('aria-describedby')).toBe(error?.id);
    }
    // 两项错误：字段旁各有提示，摘要列出同样两条（US-105 AC#5）
    expect(wrapper.findAll('[data-testid="entity-detail-errors"] button')).toHaveLength(2);

    await title.setValue('第一组');
    expect(title.element.closest('fieldset')?.querySelector('[role="alert"]')).toBeNull();
    expect(title.attributes('aria-describedby')).toBeUndefined();
    expect(count.element.closest('fieldset')?.querySelector('[role="alert"]')?.textContent).toContain('是必填项');
  });

  it.each([
    [
      '其它写入失败',
      new Error('写入被拒'),
      '[data-testid="entity-detail-errors"]',
      '保存失败，请重试；若仍失败，请联系管理员。已填写内容已保留。'
    ],
    [
      '唯一字段冲突',
      new AiaoRxUniqueViolationError(
        'test',
        'DetailGroup',
        'title',
        new Error('UNIQUE constraint failed: test$DetailGroup.title')
      ),
      'form [data-field="title"] [role="alert"]',
      '标题已存在，请使用其他标题。'
    ]
  ])('%s在对话框内给出可读反馈（US-104）', async (_, error, place, message) => {
    const { wrapper, component } = createWithDialog(dialogData());
    await FLUSH();

    component.onFieldChanged({ field: 'title', type: 'string', value: '落不进去', previousValue: '' });
    vi.spyOn(repoOf(), 'create').mockRejectedValueOnce(error);
    component.onSave();
    await FLUSH();
    await FLUSH();
    expect(wrapper.find(place).text()).toBe(message);
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('补齐必填后保存才落库：close(saved)、草稿清空', async () => {
    const { component, submitted } = createWithDialog(dialogData());
    await FLUSH();

    component.onFieldChanged({ field: 'title', type: 'string', value: '第一组', previousValue: '' });
    component.onSave();

    await FLUSH();
    const rows = await findAll();
    expect(rows).toHaveLength(1);
    expect((rows[0] as Record<string, unknown>)['title']).toBe('第一组');
    expect(component.draftEntity).toBeNull();
    expect(closeSpy).toHaveBeenCalledWith('saved');
    // 内部保存路径不触发 formSubmitted（那是 delegate 路径的输出）
    expect(submitted()).toBeUndefined();
  });

  it('delegateSave 不建草稿，保存时 emit formSubmitted 并关闭', async () => {
    const { component, submitted } = createWithDialog(dialogData({ delegateSave: true }));
    await FLUSH();

    expect(component.draftEntity).toBeNull();
    component.onFieldChanged({ field: 'title', type: 'string', value: '委托', previousValue: '' });
    component.onSave();

    // delegate 路径无草稿实体，draftFormData 只含用户输入过的字段
    expect(submitted()).toEqual([[{ title: '委托' }]]);
    expect(closeSpy).toHaveBeenCalled();
  });

  it('fixedFormData 合并进草稿与提交数据，且对应字段只读', async () => {
    const { component } = createWithDialog(dialogData({ fixedFormData: { count: 42 } }));
    await FLUSH();

    // fixed 字段强制 readonly
    expect(component.formFieldsValue.find(f => f.field === 'count')?.readonly).toBe(true);
    // fixed 值进入草稿表单数据（固定值覆盖草稿）
    expect(component.formDataValue['count']).toBe(42);
  });

  it('onFormCancelled 清理草稿缓存并 emit formCancelled', async () => {
    const { component, cancelled } = createWithDialog(dialogData());
    await FLUSH();
    const draftId = component.draftEntity!.id;

    expect(rx.entityManager.getEntityRef(DetailGroup as unknown as EntityType, draftId)).toBeTruthy();
    component.onFormCancelled();

    expect(cancelled()).toHaveLength(1);
    expect(component.draftEntity).toBeNull();
    expect(rx.entityManager.getEntityRef(DetailGroup as unknown as EntityType, draftId)).toBeUndefined();
  });

  it('关系 tabs：基本信息 + 一对多表 tab，切 tab 前校验草稿', async () => {
    const { component, validationErrors } = createWithDialog(dialogData());
    await FLUSH();

    expect(component.tabs.map((t: { key: string }) => t.key)).toEqual(['basic', 'children']);

    // 草稿无效 → 切 tab 被拦截
    component.selectTab('children');
    expect(validationErrors()).toHaveLength(1);
    expect(component.activeTabKey).toBe('basic');

    // 补齐后放行
    component.onFieldChanged({ field: 'title', type: 'string', value: 'X', previousValue: '' });
    component.selectTab('children');
    expect(component.activeTabKey).toBe('children');
    expect(component.activeRelationName).toBe('children');
  });

  it('页签提供可见文字、选中状态和关联面板', async () => {
    const { wrapper } = createWithDialog(dialogData());
    await FLUSH();

    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map(tab => tab.text())).toEqual(['基本信息', '子项']);
    expect(tabs.map(tab => tab.attributes('aria-selected'))).toEqual(['true', 'false']);
    expect(wrapper.findAll('[role=tabpanel]')).toHaveLength(2);
  });

  it('buildFixedQuery 覆盖 MANY_TO_MANY 与不支持的关系类型', async () => {
    const { component } = createWithDialog(dialogData());
    await FLUSH();
    const draftId = component.draftEntity!.id as string;

    const m2mTab = {
      key: 'tags',
      type: 'table',
      relationName: 'tags',
      relatedEntityName: 'DetailChild',
      relatedNamespace: 'test',
      relationKind: RelationKind.MANY_TO_MANY,
      mappedProperty: 'groups'
    } as Parameters<DetailVM['buildFixedQuery']>[0];
    expect(component.buildFixedQuery(m2mTab)).toEqual({
      combinator: 'and',
      rules: [{ field: 'groups.id', operator: '=', value: draftId }]
    });
    // MANY_TO_MANY 没有外键预填
    expect(component.buildFixedFormData(m2mTab)).toBeUndefined();

    const plainTab = {
      key: 'x',
      type: 'table',
      relationName: 'x',
      relatedEntityName: 'DetailChild',
      relatedNamespace: 'test',
      relationKind: RelationKind.ONE_TO_ONE
    } as Parameters<DetailVM['buildFixedQuery']>[0];
    expect(component.buildFixedQuery(plainTab)).toBeUndefined();
    expect(component.buildFixedFormData(plainTab)).toBeUndefined();
  });

  it('buildFixedQuery / buildFixedFormData 按关系类型生成固定条件', async () => {
    const { component } = createWithDialog(dialogData());
    await FLUSH();
    const tab = buildDetailTabs(getEntityMetadata(DetailGroup)).find(
      (t: { key: string }) => t.key === 'children'
    )! as Parameters<DetailVM['buildFixedQuery']>[0];

    const draftId = component.draftEntity!.id as string;
    expect(component.buildFixedQuery(tab)).toEqual({
      combinator: 'and',
      rules: [{ field: 'groupId', operator: '=', value: draftId }]
    });
    expect(component.buildFixedFormData(tab)).toEqual({ groupId: draftId });
  });

  it('creationChain 阻断循环创建：链上实体不再出表 tab', async () => {
    const { component } = createWithDialog(dialogData({ creationChain: ['test:DetailGroup', 'test:DetailChild'] }));
    await FLUSH();

    // 子实体已在链上 → 对应表 tab 被过滤
    expect(component.tabs.map((t: { key: string }) => t.key)).toEqual(['basic']);
  });

  it('edit 模式（entityId 路由输入）从仓库加载实体作为表单数据', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '已存在', count: 7 });
    await inst.save();

    const { component } = createWithRouteInputs('test', 'DetailGroup', inst.id);
    await FLUSH();

    expect(component.formModeValue).toBe('edit');
    expect(component.formDataValue['title']).toBe('已存在');
    expect(component.dialogTitle).toBe('DetailGroup');
  });

  it('edit 模式内部保存：formSubmitted 变更落库并 emit（保存成功后）', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '旧标题' });
    await inst.save();

    const { detail, component } = createWithRouteInputs('test', 'DetailGroup', inst.id);
    await FLUSH();

    component.onFormSubmitted({ title: '新标题', count: 0 });
    await vi.waitFor(async () => {
      expect(((await findAll())[0] as Record<string, unknown>)['title']).toBe('新标题');
    });
    expect(detail.emitted('formSubmitted')).toEqual([[{ title: '新标题', count: 0 }]]);
  });

  it('edit 对话框模式（对话框数据 entityId）从仓库加载实例作为表单数据', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '弹窗编辑', count: 3 });
    await inst.save();

    const { component } = createWithDialog(dialogData({ formMode: 'edit', entityId: inst.id }));
    await FLUSH();

    expect(component.formModeValue).toBe('edit');
    expect(component.formDataValue['title']).toBe('弹窗编辑');
    expect(component.formDataValue['count']).toBe(3);
  });

  it('edit 对话框模式内部保存：变更落库 + close(saved) + 成功后 emit formSubmitted', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '待编辑', count: 1 });
    await inst.save();

    const { detail, component } = createWithDialog(dialogData({ formMode: 'edit', entityId: inst.id }));
    await FLUSH();

    component.onFormSubmitted({ title: '已编辑', count: 2 });
    await vi.waitFor(async () => {
      expect(((await findAll())[0] as Record<string, unknown>)['title']).toBe('已编辑');
    });
    expect(closeSpy).toHaveBeenCalledWith('saved');
    expect(detail.emitted('formSubmitted')).toEqual([[{ title: '已编辑', count: 2 }]]);
  });

  it('edit 对话框模式内部保存：先 emit formSubmitted 再关闭——对话框关闭会卸载组件，卸载后的 emit 被 Vue 丢弃', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '待编辑', count: 1 });
    await inst.save();

    const { detail, component } = createWithDialog(dialogData({ formMode: 'edit', entityId: inst.id }));
    await FLUSH();
    const deliveredAtClose: number[] = [];
    closeSpy.mockImplementation(() => {
      deliveredAtClose.push(detail.emitted('formSubmitted')?.length ?? 0);
    });

    component.onFormSubmitted({ title: '已编辑', count: 2 });
    await vi.waitFor(() => expect(closeSpy).toHaveBeenCalledWith('saved'));
    expect(deliveredAtClose).toEqual([1]);
  });

  it('edit 模式无实例（无 entityId）时 formSubmitted 直接透传，不落库', async () => {
    const { detail, component } = createWithDialog(dialogData({ formMode: 'edit' }));
    await FLUSH();

    component.onFormSubmitted({ title: '纯数据', count: 0 });
    await FLUSH();

    expect(detail.emitted('formSubmitted')).toEqual([[{ title: '纯数据', count: 0 }]]);
    expect(await findAll()).toHaveLength(0);
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('editChain 从对话框数据透传（关系 tab 列表防环用）', async () => {
    const { component } = createWithDialog(dialogData({ editChain: ['group-1'] }));
    await FLUSH();

    expect(component.editChain).toEqual(['group-1']);
  });

  it('US-027 AC#15 关系 tab 内嵌列表与独立列表同一派生：发票行只读可删，合同行可编辑不可删', async () => {
    const account = new Account({ name: 'acme' });
    await account.save();
    const invoice = new Invoice({ title: 'inv-1', accountId: account.id });
    const contract = new Contract({ title: 'ct-1', accountId: account.id });
    await invoice.save();
    await contract.save();

    const { detail } = createWithRouteInputs('public', 'Account', account.id);
    await FLUSH();
    await FLUSH();

    type ListVM = {
      name: string;
      tableRecords: Array<Record<string, unknown>>;
      tableColumns: Array<{ field?: string; icon: (args: unknown) => Array<{ name: string }> }>;
    };
    const lists = detail.findAllComponents(EntityList);
    const listOf = (name: string) => {
      const list = lists.find(l => (l.vm as unknown as ListVM).name === name);
      if (!list) throw new Error(`关系 tab 里没有 ${name} 列表`);
      return list;
    };
    const actionIconNames = (name: string): string[] => {
      const list = listOf(name);
      const columns = (list.vm as unknown as ListVM).tableColumns;
      const col = columns.findIndex(c => c.field === 'actions') + 1;
      const table = list.findComponent(QueryTable).vm.tableInstance;
      return [...new Set(columns[col - 1].icon({ table, col, row: 1 }).map(i => i.name))];
    };
    const recordsOf = (name: string) => (listOf(name).vm as unknown as ListVM).tableRecords;

    expect(lists.map(l => (l.vm as unknown as ListVM).name).sort()).toEqual(['Contract', 'Invoice']);
    expect(recordsOf('Invoice').map(r => [r['id'], r['_readonly']])).toEqual([[invoice.id, true]]);
    expect(actionIconNames('Invoice')).toEqual(['view-action', 'delete-action']);
    expect(recordsOf('Contract').map(r => [r['id'], r['_readonly']])).toEqual([[contract.id, undefined]]);
    expect(actionIconNames('Contract')).toEqual(['view-action']);
  });

  describe('dirty-change：表单与关系页签的未保存输入', () => {
    /** 详情按顺序发出的 dirty-change。 */
    const reportsOf = (detail: ReturnType<typeof createWithDialog>['detail']): boolean[] =>
      ((detail.emitted('dirtyChange') as unknown as boolean[][] | undefined) ?? []).map(event => event[0]!);
    const panes = (): HTMLElement[] => [...document.body.querySelectorAll<HTMLElement>('.rx-dialog-pane')];
    /** 把文本框改成 `value`：Vue 表单的文本框按 input 收值。 */
    const type = (input: HTMLInputElement, value: string): void => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };

    it('表单里的输入经模板交给详情：发出 true，改回原值发出 false；取消时回到 false', async () => {
      const { wrapper, detail, component } = createWithDialog(dialogData());
      const title = (): HTMLInputElement =>
        wrapper.element.querySelector('form input[type="text"]') as HTMLInputElement;

      // ui-sdk Input 受控取值在重渲染后才同步回内部状态：按真实击键节奏逐次刷新（连续同步派发会被去重吞掉）
      type(title(), '甲');
      await FLUSH();
      type(title(), '');
      await FLUSH();
      type(title(), '乙');
      await FLUSH();
      expect(reportsOf(detail)).toEqual([true, false, true]);

      component.onCancel();
      expect(reportsOf(detail)).toEqual([true, false, true, false]);
      expect(closeSpy).toHaveBeenCalled();
      wrapper.unmount();
    });

    it('create 草稿保存成功回到 false', async () => {
      const { wrapper, detail, component } = createWithDialog(dialogData());
      component.onFieldChanged({ field: 'title', type: 'string', value: '第一组', previousValue: '' });
      component.onSave();
      await vi.waitFor(() => expect(closeSpy).toHaveBeenCalledWith('saved'));
      expect(reportsOf(detail)).toEqual([true, false]);
      wrapper.unmount();
    });

    it('把输入交给宿主（delegateSave 的保存）即回到 false', () => {
      const { wrapper, detail, component } = createWithDialog(dialogData({ delegateSave: true }));
      component.onFieldChanged({ field: 'title', type: 'string', value: '委托', previousValue: '' });
      component.onSave();
      expect(reportsOf(detail)).toEqual([true, false]);
      wrapper.unmount();
    });

    it('关系页签里嵌套列表的新增对话框有输入：汇总进详情，取消嵌套对话框后回到 false', async () => {
      const { wrapper, detail } = createWithDialog(
        dialogData({ formMode: 'edit', formData: { title: 'x', count: 0 } })
      );
      await FLUSH();
      const nested = detail.findComponent(EntityList).vm as unknown as { openCreateDialog(): void };

      nested.openCreateDialog();
      await vi.waitFor(() => expect(panes()[0]?.querySelector('form input[type="text"]')).toBeTruthy());
      type(panes()[0]!.querySelector<HTMLInputElement>('form input[type="text"]')!, '子项输入');
      expect(reportsOf(detail)).toEqual([true]);

      [...panes()[0]!.querySelectorAll<HTMLButtonElement>('button')]
        .find(b => b.textContent?.trim() === '取消')!
        .click();
      await vi.waitFor(() => expect(panes()).toHaveLength(0));
      expect(reportsOf(detail)).toEqual([true, false]);
      wrapper.unmount();
    });

    it('编辑目标换了：旧记录上的输入随表单作废，回到 false', async () => {
      const first = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '记录一' });
      const second = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '记录二' });
      await first.save();
      await second.save();
      const { wrapper, detail } = createWithRouteInputs('test', 'DetailGroup', first.id);
      const title = (): HTMLInputElement =>
        wrapper.element.querySelector('form input[type="text"]') as HTMLInputElement;
      await vi.waitFor(() => expect(title()?.value).toBe('记录一'));
      type(title(), '记录一改');
      expect(reportsOf(detail)).toEqual([true]);

      await wrapper.setProps({ entityId: second.id });
      await vi.waitFor(() => expect(title()?.value).toBe('记录二'));
      expect(reportsOf(detail)).toEqual([true, false]);
      wrapper.unmount();
    });

    it('卸载时仍有未保存输入：补发一次 false', () => {
      // 卸载会清掉 test-utils 的 emitted() 记录：改用宿主的监听属性收事件
      const reports: boolean[] = [];
      const host = createAiaoRxDialogHost(rx, closeSpy, EntityDetail);
      const wrapper = mount(host, {
        props: { ...dialogData(), onDirtyChange: (dirty: boolean) => reports.push(dirty) }
      });
      const component = wrapper.findComponent(EntityDetail).vm as unknown as DetailVM;
      component.onFieldChanged({ field: 'title', type: 'string', value: '没保存', previousValue: '' });
      expect(reports).toEqual([true]);
      wrapper.unmount();
      expect(reports).toEqual([true, false]);
    });
  });
});
