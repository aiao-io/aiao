import {
  AiaoRx,
  AiaoRxUniqueViolationError,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  type EntityType
} from '@aiao/rx';
import { buildDetailTabs, type EntityFormData, type FormFieldConfig, type FormValidationResult } from '@aiao/rx-model';
import { Account, Contract, Invoice, Todo } from '@aiao/rx-test/entities';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityDetailComponent, type EntityDetailDialogData } from '../../entity-detail/entity-detail';
import { EntityListComponent } from '../../entity-list/entity-list.component';
import { QueryTableComponent } from '../../entity-table/query-table/query-table.component';
import { createInMemoryAiaoRx, IN_MEMORY_ADAPTER_NAME, InMemoryAiaoRxAdapter } from '../testing/in-memory-rx';

// entity-detail 模板按 tab 类型导入 EntityListComponent（其模块图里有实体表格 → VTable），
// 引擎打桩与其余表格 spec 同口径（真实组件代码照常执行）。
vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

/** 带一对多关系 + 必填字段的测试实体（tabs / 校验场景用）。 */
@Entity({
  name: 'DetailGroup',
  namespace: 'test',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'count', type: PropertyType.integer },
    { name: 'dueAt', type: PropertyType.date }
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
  declare dueAt: Date | null;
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

/**
 * EntityDetailComponent —— **真实组件源码**。
 *
 * 覆盖 create 模式草稿实体生命周期（内存草稿 → 校验拦截 → 保存才落库）、
 * DIALOG_DATA 语境（fixedFormData 只读合并、delegateSave、creationChain 循环创建阻断）、
 * 关系 tabs（buildDetailTabs / selectTab 校验 / buildFixedQuery）、
 * formSubmitted / formCancelled 输出。数据库走 {@link createInMemoryAiaoRx} 的真实
 * entityManager → Repository → 内存适配器链路。
 */

describe('EntityDetailComponent（真实组件）', () => {
  let rx: AiaoRx;
  let adapter: InMemoryAiaoRxAdapter;
  let closeSpy: ReturnType<typeof vi.fn>;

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
    rx = createInMemoryAiaoRx([
      ...([Todo, Account, Invoice, Contract] as unknown as EntityType[]),
      DetailGroup,
      DetailChild
    ]);
    await rx.connect(IN_MEMORY_ADAPTER_NAME);
    const { firstValueFrom } = await import('rxjs');
    adapter = (await firstValueFrom(rx.localAdapter$)) as unknown as InMemoryAiaoRxAdapter;
  });

  afterAll(async () => {
    // beforeAll 建的数据库跨所有 it 共用，不随 TestBed 的 destroyAfterEach 一起回收；
    // 这里是它唯一的拆卸点，不销毁会让下一个合跑的 suite 对同一实体类触发
    // 「registered with multiple AiaoRX instances」。先让 TestBed 回收本文件末尾
    // 遗留的组件/订阅，再销毁数据库。
    TestBed.resetTestingModule();
    await rx.destroy();
  });

  beforeEach(() => {
    adapter.resetData();
    closeSpy = vi.fn();
  });

  const dialogData = (over: Partial<EntityDetailDialogData> = {}): EntityDetailDialogData => ({
    metadata: getEntityMetadata(DetailGroup),
    formFields: [
      { field: 'title', displayName: '标题', type: 'string', required: true },
      { field: 'count', displayName: '数量', type: 'integer' }
    ] as FormFieldConfig[],
    formData: { title: '', count: 0 },
    formMode: 'create',
    ...over
  });

  function createWithDialog(data: EntityDetailDialogData) {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: AiaoRx, useValue: rx },
        { provide: DialogRef, useValue: { close: closeSpy } },
        { provide: DIALOG_DATA, useValue: data }
      ]
    });
    const fixture = TestBed.createComponent(EntityDetailComponent);
    const component = fixture.componentInstance;
    const submitted: EntityFormData[] = [];
    const cancelled: unknown[] = [];
    const validationErrors: FormValidationResult[] = [];
    component.formSubmitted.subscribe(e => submitted.push(e));
    component.formCancelled.subscribe(() => cancelled.push(null));
    component.validationErrors.subscribe(e => validationErrors.push(e));
    fixture.detectChanges();
    return { fixture, component, submitted, cancelled, validationErrors };
  }

  function createWithRouteInputs(namespace: string, name: string, entityId: string) {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: AiaoRx, useValue: rx }]
    });
    const fixture = TestBed.createComponent(EntityDetailComponent);
    const component = fixture.componentInstance;
    // 路由输入必须先于首次渲染：模板 getter 链（metadataValue 等）在无 DIALOG_DATA 时依赖它们
    fixture.componentRef.setInput('namespace', namespace);
    fixture.componentRef.setInput('name', name);
    fixture.componentRef.setInput('entityId', entityId);
    fixture.detectChanges();
    return { fixture, component };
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

  it('create 模式（DIALOG_DATA）立即建内存草稿，不落库，标题为 新建+显示名', async () => {
    const { component } = createWithDialog(dialogData());

    expect(component.dialogTitle()).toBe('新建DetailGroup');
    expect(component.isCreateMode()).toBe(true);
    expect(component.draftEntitySignal()).not.toBeNull();
    expect(component.draftEntitySignal()!.id).toBeTruthy();
    // 草稿尚未保存：仓库里查不到
    expect(await findAll()).toHaveLength(0);
  });

  it('校验失败阻止保存：输出 validationErrors、草稿保留、不落库', async () => {
    const { component, validationErrors } = createWithDialog(dialogData());

    component.onSave();
    expect(validationErrors).toHaveLength(1);
    expect(validationErrors[0].valid).toBe(false);
    expect(validationErrors[0].errors[0]).toMatchObject({ field: 'title' });
    expect(component.draftEntitySignal()).not.toBeNull();

    await FLUSH();
    expect(await findAll()).toHaveLength(0);
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('字段校验反馈贴近输入框，修正一个字段时保留其他错误（US-104）', () => {
    const data = dialogData();
    const { component, fixture } = createWithDialog({
      ...data,
      formFields: data.formFields!.map(field => ({ ...field, required: true })),
      formData: { title: '', count: null }
    });
    const dialog: HTMLElement = fixture.nativeElement;
    const title = dialog.querySelector<HTMLInputElement>('fieldset input[type="text"]')!;
    const count = dialog.querySelector<HTMLInputElement>('fieldset [data-slot="number-input-control"]')!;
    expect(title.hasAttribute('aria-invalid')).toBe(false);

    component.onSave();
    fixture.detectChanges();
    for (const input of [title, count]) {
      const error = input.closest('fieldset')?.querySelector('[role="alert"]');
      expect(error?.textContent).toContain('是必填项');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.getAttribute('aria-describedby')).toBe(error?.id);
    }
    // 两项错误：字段旁各有提示，摘要列出同样两条（US-105 AC#5）
    expect(dialog.querySelectorAll('[data-testid="entity-detail-errors"] button')).toHaveLength(2);

    title.value = '第一组';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    title.dispatchEvent(new Event('change', { bubbles: true }));
    fixture.detectChanges();
    expect(title.closest('fieldset')?.querySelector('[role="alert"]')).toBeNull();
    expect(title.hasAttribute('aria-describedby')).toBe(false);
    expect(count.closest('fieldset')?.querySelector('[role="alert"]')?.textContent).toContain('是必填项');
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
    const { component, fixture } = createWithDialog(dialogData());

    component.onFieldChanged({ field: 'title', type: 'string', value: '落不进去', previousValue: '' });
    vi.spyOn(repoOf(), 'create').mockRejectedValueOnce(error);
    component.onSave();
    await FLUSH();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector(place)?.textContent.trim()).toBe(message);
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('保存失败后继续键入即清除错误摘要，不必等失焦（与 React 的 onChange 同时机）', async () => {
    const { component, fixture } = createWithDialog(dialogData());
    const title = fixture.nativeElement.querySelector('form input[type="text"]') as HTMLInputElement;

    title.value = '落不进去';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    vi.spyOn(repoOf(), 'create').mockRejectedValueOnce(new Error('写入被拒'));
    component.onSave();
    await FLUSH();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="entity-detail-errors"]')).not.toBeNull();

    title.value = '改个名';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="entity-detail-errors"]')).toBeNull();
  });

  it('补齐必填后保存才落库：dialogRef.close(saved)、草稿清空', async () => {
    const { component, submitted } = createWithDialog(dialogData());

    component.onFieldChanged({ field: 'title', type: 'string', value: '第一组', previousValue: '' });
    component.onSave();

    await FLUSH();
    const rows = await findAll();
    expect(rows).toHaveLength(1);
    expect((rows[0] as Record<string, unknown>)['title']).toBe('第一组');
    expect(component.draftEntitySignal()).toBeNull();
    expect(closeSpy).toHaveBeenCalledWith('saved');
    // 内部保存路径不触发 formSubmitted（那是 delegate 路径的输出）
    expect(submitted).toHaveLength(0);
  });

  it('delegateSave 不建草稿，保存时 emit formSubmitted 并关闭', () => {
    const { component, submitted } = createWithDialog(dialogData({ delegateSave: true }));

    expect(component.draftEntitySignal()).toBeNull();
    component.onFieldChanged({ field: 'title', type: 'string', value: '委托', previousValue: '' });
    component.onSave();

    // delegate 路径无草稿实体，draftFormData 只含用户输入过的字段
    expect(submitted).toEqual([{ title: '委托' }]);
    expect(closeSpy).toHaveBeenCalled();
  });

  it('fixedFormData 合并进草稿与提交数据，且对应字段只读', () => {
    const { component } = createWithDialog(dialogData({ fixedFormData: { count: 42 } }));

    // fixed 字段强制 readonly
    expect(component.formFieldsValue.find(f => f.field === 'count')?.readonly).toBe(true);
    // fixed 值进入草稿表单数据（固定值覆盖草稿）
    expect(component.formDataValue['count']).toBe(42);
  });

  it('无 DIALOG_DATA 时经 inputs 提供 create 草稿链路（fixedFormData / creationChain / editChain，对齐 React / Vue props）', () => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: AiaoRx, useValue: rx }]
    });
    const fixture = TestBed.createComponent(EntityDetailComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('formMode', 'create');
    fixture.componentRef.setInput('metadata', getEntityMetadata(DetailGroup));
    fixture.componentRef.setInput('formFields', dialogData().formFields);
    fixture.componentRef.setInput('formData', { title: '', count: 0 });
    fixture.componentRef.setInput('fixedFormData', { count: 42 });
    fixture.componentRef.setInput('creationChain', ['test:Parent']);
    fixture.componentRef.setInput('editChain', ['p1']);
    fixture.detectChanges();

    // 草稿实体由 inputs 驱动创建（与 DIALOG_DATA 语境等价）
    expect(component.isCreateMode()).toBe(true);
    expect(component.draftEntitySignal()).not.toBeNull();
    expect(component.draftEntitySignal()!.id).toBeTruthy();
    // fixedFormData 合并进表单数据
    expect(component.formDataValue['count']).toBe(42);
    // 绑定名 creationChain / editChain 与 React / Vue 的 prop 同名；同名类成员仍是有效链路：
    // 创建链路继承 input 并追加当前实体 key，记录 id 栈原样透传
    expect(component.creationChain()).toEqual(['test:Parent', 'test:DetailGroup']);
    expect(component.editChain()).toEqual(['p1']);
  });

  it('create 草稿（DIALOG_DATA）在构造期同步建好：Dialog.open() 返回即可读到，不等首次变更检测', () => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: AiaoRx, useValue: rx },
        { provide: DialogRef, useValue: { close: closeSpy } },
        { provide: DIALOG_DATA, useValue: dialogData({ formData: { title: '预填', count: 3 } }) }
      ]
    });
    const component = TestBed.createComponent(EntityDetailComponent).componentInstance;

    expect(component.draftEntitySignal()).not.toBeNull();
    expect(component.draftFormData()).toMatchObject({ title: '预填', count: 3 });
  });

  it('路由输入（namespace + name）create 不建草稿：保存 emit formSubmitted、不落库（与 React / Vue 同，草稿只认 metadata）', async () => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: AiaoRx, useValue: rx }]
    });
    const fixture = TestBed.createComponent(EntityDetailComponent);
    const component = fixture.componentInstance;
    const submitted: EntityFormData[] = [];
    component.formSubmitted.subscribe(e => submitted.push(e));
    fixture.componentRef.setInput('namespace', 'test');
    fixture.componentRef.setInput('name', 'DetailGroup');
    fixture.componentRef.setInput('formMode', 'create');
    fixture.detectChanges();

    expect(component.draftEntitySignal()).toBeNull();
    component.onFieldChanged({ field: 'title', type: 'string', value: '路由新建', previousValue: '' });
    component.onSave();

    expect(submitted).toEqual([{ title: '路由新建' }]);
    await FLUSH();
    expect(await findAll()).toHaveLength(0);
  });

  /** 无 DIALOG_DATA、经 inputs 进入 create 模式的独立用法（draft 由 effect 在首次变更检测补建）。 */
  function createStandaloneDraft() {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: AiaoRx, useValue: rx }]
    });
    const fixture = TestBed.createComponent(EntityDetailComponent);
    fixture.componentRef.setInput('formMode', 'create');
    fixture.componentRef.setInput('metadata', getEntityMetadata(DetailGroup));
    fixture.componentRef.setInput('formFields', dialogData().formFields);
    fixture.componentRef.setInput('formData', { title: '', count: 0 });
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance };
  }

  it('保存后改动非触发 input（formData）不会静默再建草稿', async () => {
    const { fixture, component } = createStandaloneDraft();
    component.onFieldChanged({ field: 'title', type: 'string', value: '已保存', previousValue: '' });
    component.onSave();
    await FLUSH();
    expect(component.draftEntitySignal()).toBeNull();

    fixture.componentRef.setInput('formData', { title: '', count: 9 });
    fixture.detectChanges();

    expect(component.draftEntitySignal()).toBeNull();
    expect(await findAll()).toHaveLength(1);
  });

  it('草稿触发源与 Vue 端 watch 一致：保存前改过 formData，保存后切 metadata 仍按新实体重建草稿', async () => {
    const { fixture, component } = createStandaloneDraft();
    // 草稿存续期间改一个非触发 input：effect 不得因此丢掉触发源依赖
    fixture.componentRef.setInput('formData', { title: '', count: 1 });
    fixture.detectChanges();
    component.onFieldChanged({ field: 'title', type: 'string', value: '第一条', previousValue: '' });
    component.onSave();
    await FLUSH();
    expect(component.draftEntitySignal()).toBeNull();

    fixture.componentRef.setInput('metadata', getEntityMetadata(DetailChild));
    fixture.componentRef.setInput('formFields', [{ field: 'label', displayName: '标签', type: 'string' }]);
    fixture.componentRef.setInput('formData', { label: '' });
    fixture.detectChanges();

    const next = component.draftEntitySignal();
    expect(next).not.toBeNull();
    expect(next).toBeInstanceOf(DetailChild);
  });

  it('delegateSave 经 input 提供时不建草稿，保存时 emit formSubmitted（无 DIALOG_DATA 语境）', () => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: AiaoRx, useValue: rx }]
    });
    const fixture = TestBed.createComponent(EntityDetailComponent);
    const component = fixture.componentInstance;
    const submitted: EntityFormData[] = [];
    component.formSubmitted.subscribe(e => submitted.push(e));
    fixture.componentRef.setInput('formMode', 'create');
    fixture.componentRef.setInput('delegateSave', true);
    fixture.componentRef.setInput('metadata', getEntityMetadata(DetailGroup));
    fixture.componentRef.setInput('formFields', dialogData().formFields);
    fixture.componentRef.setInput('formData', { title: '', count: 0 });
    fixture.detectChanges();

    expect(component.draftEntitySignal()).toBeNull();
    component.onFieldChanged({ field: 'title', type: 'string', value: '委托', previousValue: '' });
    component.onSave();

    expect(submitted).toEqual([{ title: '委托' }]);
  });

  it('onFormCancelled 清理草稿缓存并 emit formCancelled', () => {
    const { component, cancelled } = createWithDialog(dialogData());
    const draftId = component.draftEntitySignal()!.id;

    expect(rx.entityManager.getEntityRef(DetailGroup as unknown as EntityType, draftId)).toBeTruthy();
    component.onFormCancelled();

    expect(cancelled).toHaveLength(1);
    expect(component.draftEntitySignal()).toBeNull();
    expect(rx.entityManager.getEntityRef(DetailGroup as unknown as EntityType, draftId)).toBeUndefined();
  });

  it('关系 tabs：基本信息 + 一对多表 tab，切 tab 前校验草稿', () => {
    const { component, validationErrors } = createWithDialog(dialogData());

    expect(component.tabs().map((t: { key: string }) => t.key)).toEqual(['basic', 'children']);

    // 草稿无效 → 切 tab 被拦截
    component.selectTab('children');
    expect(validationErrors).toHaveLength(1);
    expect(component.activeTabKey()).toBe('basic');

    // 补齐后放行
    component.onFieldChanged({ field: 'title', type: 'string', value: 'X', previousValue: '' });
    component.selectTab('children');
    expect(component.activeTabKey()).toBe('children');
    expect(component.activeRelationName()).toBe('children');
  });

  it('页签提供可见文字、选中状态和关联面板', () => {
    const { fixture } = createWithDialog(dialogData());

    const tabs = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(tabs.map(tab => tab.textContent?.trim())).toEqual(['基本信息', '子项']);
    expect(tabs.map(tab => tab.getAttribute('aria-selected'))).toEqual(['true', 'false']);
  });

  it('buildFixedQuery 覆盖 MANY_TO_MANY 与不支持的关系类型', () => {
    const { component } = createWithDialog(dialogData());
    const draftId = component.draftEntitySignal()!.id as string;

    const m2mTab = {
      key: 'tags',
      type: 'table',
      relationName: 'tags',
      relatedEntityName: 'DetailChild',
      relatedNamespace: 'test',
      relationKind: RelationKind.MANY_TO_MANY,
      mappedProperty: 'groups'
    } as Parameters<EntityDetailComponent['buildFixedQuery']>[0];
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
    } as Parameters<EntityDetailComponent['buildFixedQuery']>[0];
    expect(component.buildFixedQuery(plainTab)).toBeUndefined();
    expect(component.buildFixedFormData(plainTab)).toBeUndefined();
  });

  it('buildFixedQuery / buildFixedFormData 按关系类型生成固定条件', () => {
    const { component } = createWithDialog(dialogData());
    const tab = buildDetailTabs(getEntityMetadata(DetailGroup)).find(
      (t: { key: string }) => t.key === 'children'
    )! as Parameters<EntityDetailComponent['buildFixedQuery']>[0];

    const draftId = component.draftEntitySignal()!.id as string;
    expect(component.buildFixedQuery(tab)).toEqual({
      combinator: 'and',
      rules: [{ field: 'groupId', operator: '=', value: draftId }]
    });
    expect(component.buildFixedFormData(tab)).toEqual({ groupId: draftId });
  });

  it('creationChain 阻断循环创建：链上实体不再出表 tab', () => {
    const { component } = createWithDialog(dialogData({ creationChain: ['test:DetailGroup', 'test:DetailChild'] }));

    // 子实体已在链上 → 对应表 tab 被过滤
    expect(component.tabs().map((t: { key: string }) => t.key)).toEqual(['basic']);
  });

  it('edit 模式（entityId 路由输入）从仓库加载实体作为表单数据', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '已存在', count: 7 });
    await inst.save();

    const { component } = createWithRouteInputs('test', 'DetailGroup', inst.id);
    await FLUSH();

    expect(component.formModeValue).toBe('edit');
    expect(component.formDataValue['title']).toBe('已存在');
    expect(component.dialogTitle()).toBe('DetailGroup');
  });

  it('独立使用且路由参数解析不到实体时降级为空标题 / 空 tabs / 空字段，变更检测不抛错（对齐 React / Vue）', () => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: AiaoRx, useValue: rx }]
    });
    const fixture = TestBed.createComponent(EntityDetailComponent);
    const component = fixture.componentInstance;
    // 路由参数笔误 / 实体未注册：没有 DIALOG_DATA 可回退
    fixture.componentRef.setInput('namespace', 'test');
    fixture.componentRef.setInput('name', 'NotRegistered');

    expect(() => fixture.detectChanges()).not.toThrow();
    expect(component.metadataValue).toBeUndefined();
    expect(component.dialogTitle()).toBe('');
    expect(component.tabs()).toEqual([]);
    expect(component.formFieldsValue).toEqual([]);
  });

  it('edit 模式内部保存：formSubmitted 变更落库并 emit（保存成功后）', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '旧标题' });
    await inst.save();

    const { component } = createWithRouteInputs('test', 'DetailGroup', inst.id);
    const submitted: EntityFormData[] = [];
    component.formSubmitted.subscribe(e => submitted.push(e));
    await FLUSH();

    component.onFormSubmitted({ title: '新标题', count: 0 });
    await vi.waitFor(async () => {
      expect(((await findAll())[0] as Record<string, unknown>)['title']).toBe('新标题');
    });
    expect(submitted).toEqual([{ title: '新标题', count: 0 }]);
  });

  it('edit 模式原样保存：没动过的日期字段不判为变更，不产生 UPDATE、实体上仍是 Date', async () => {
    const dueAt = new Date('2026-01-02T03:04:05.678Z');
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '带日期', dueAt });
    await inst.save();

    const { component } = createWithRouteInputs('test', 'DetailGroup', inst.id);
    const submitted: EntityFormData[] = [];
    component.formSubmitted.subscribe(e => submitted.push(e));
    await FLUSH();
    const updatesOf = () => adapter.changes.filter(c => c.type === 'UPDATE' && c.entityId === inst.id).length;
    const updatesBefore = updatesOf();

    // 用户没动任何字段：提交加载出来的表单数据
    component.onFormSubmitted(component.formDataValue);
    await vi.waitFor(() => expect(submitted).toHaveLength(1));

    expect(updatesOf() - updatesBefore).toBe(0);
    expect(component.formDataValue['dueAt']).toBeInstanceOf(Date);
  });

  it('edit 对话框模式（DIALOG_DATA entityId）从仓库加载实例作为表单数据', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '弹窗编辑', count: 3 });
    await inst.save();

    const { component } = createWithDialog(dialogData({ formMode: 'edit', entityId: inst.id }));
    await FLUSH();

    expect(component.formModeValue).toBe('edit');
    expect(component.formDataValue['title']).toBe('弹窗编辑');
    expect(component.formDataValue['count']).toBe(3);
  });

  it('edit 对话框模式内部保存：变更落库 + dialogRef.close(saved) + 成功后 emit formSubmitted', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '待编辑', count: 1 });
    await inst.save();

    const { component, submitted } = createWithDialog(dialogData({ formMode: 'edit', entityId: inst.id }));
    await FLUSH();

    component.onFormSubmitted({ title: '已编辑', count: 2 });
    await vi.waitFor(async () => {
      expect(((await findAll())[0] as Record<string, unknown>)['title']).toBe('已编辑');
    });
    expect(closeSpy).toHaveBeenCalledWith('saved');
    expect(submitted).toEqual([{ title: '已编辑', count: 2 }]);
  });

  it('edit 对话框模式内部保存：先 emit formSubmitted 再关闭——真实 CDK 对话框关闭即销毁组件，之后的 emit 会被丢弃（NG0953）', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '待编辑', count: 1 });
    await inst.save();

    const { component, submitted } = createWithDialog(dialogData({ formMode: 'edit', entityId: inst.id }));
    await FLUSH();
    const deliveredAtClose: number[] = [];
    closeSpy.mockImplementation(() => deliveredAtClose.push(submitted.length));

    component.onFormSubmitted({ title: '已编辑', count: 2 });
    await vi.waitFor(() => expect(closeSpy).toHaveBeenCalledWith('saved'));
    expect(deliveredAtClose).toEqual([1]);
  });

  /** 把表单里当前显示为 `from` 的文本框改成 `to`：EntityForm 的文本框按 change 收值。 */
  const changeTextInput = (fixture: ComponentFixture<EntityDetailComponent>, from: string, to: string): void => {
    const input = fixture.debugElement
      .queryAll(By.css('input'))
      .map(d => d.nativeElement as HTMLInputElement)
      .find(el => el.value === from);
    if (!input) throw new Error(`找不到显示为「${from}」的文本框`);
    input.value = to;
    input.dispatchEvent(new Event('input'));
  };

  it('edit 模式输入之后再跑变更检测，表单不被已加载实例重置：提交并落库的是用户输入', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '旧标题', count: 1 });
    await inst.save();

    const { fixture, component } = createWithRouteInputs('test', 'DetailGroup', inst.id);
    const submitted: EntityFormData[] = [];
    component.formSubmitted.subscribe(e => submitted.push(e));
    await FLUSH();
    fixture.detectChanges();

    changeTextInput(fixture, '旧标题', '用户输入');
    // 输入事件之后的任意一轮变更检测（失焦、别处信号变化）都会重算模板绑定
    fixture.detectChanges();

    fixture.debugElement.query(By.css('form')).nativeElement.dispatchEvent(new Event('submit'));
    await vi.waitFor(async () => {
      expect(((await findAll())[0] as Record<string, unknown>)['title']).toBe('用户输入');
    });
    expect(submitted.map(data => data['title'])).toEqual(['用户输入']);
  });

  it('edit 模式无实例且带 fixedFormData 时，输入之后再跑变更检测，透传的仍是用户输入', async () => {
    const { fixture, submitted } = createWithDialog(
      dialogData({ formMode: 'edit', formData: { title: '原值', count: 0 }, fixedFormData: { count: 9 } })
    );

    changeTextInput(fixture, '原值', '用户输入');
    fixture.detectChanges();

    fixture.debugElement.query(By.css('form')).nativeElement.dispatchEvent(new Event('submit'));
    await FLUSH();

    expect(submitted.map(data => [data['title'], data['count']])).toEqual([['用户输入', 9]]);
  });

  it('edit 模式无实例（无 entityId）时 formSubmitted 直接透传，不落库', async () => {
    const { component, submitted } = createWithDialog(dialogData({ formMode: 'edit' }));

    component.onFormSubmitted({ title: '纯数据', count: 0 });
    await FLUSH();

    expect(submitted).toEqual([{ title: '纯数据', count: 0 }]);
    expect(await findAll()).toHaveLength(0);
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('editChain 从 DIALOG_DATA 透传（关系 tab 列表防环用）', () => {
    const { component } = createWithDialog(dialogData({ editChain: ['group-1'] }));

    expect(component.editChain()).toEqual(['group-1']);
  });

  it('US-027 AC#15 关系 tab 内嵌列表与独立列表同一派生：发票行只读可删，合同行可编辑不可删', async () => {
    const account = new Account({ name: 'acme' });
    await account.save();
    const invoice = new Invoice({ title: 'inv-1', accountId: account.id });
    const contract = new Contract({ title: 'ct-1', accountId: account.id });
    await invoice.save();
    await contract.save();

    const { fixture } = createWithRouteInputs('public', 'Account', account.id);
    await FLUSH();
    fixture.detectChanges();
    await fixture.whenStable();
    await FLUSH();

    const lists = fixture.debugElement.queryAll(By.directive(EntityListComponent));
    const listOf = (name: string) => {
      const list = lists.find(l => (l.componentInstance as EntityListComponent).name() === name);
      if (!list) throw new Error(`关系 tab 里没有 ${name} 列表`);
      return list;
    };
    const actionIconNames = (name: string): string[] => {
      const list = listOf(name);
      const component = list.componentInstance as EntityListComponent;
      const columns = component.tableColumns() as unknown as Array<{
        field?: string;
        icon: (args: unknown) => Array<{ name: string }>;
      }>;
      const col = columns.findIndex(c => c.field === 'actions') + 1;
      const table = list.query(By.directive(QueryTableComponent)).componentInstance.tableInstance;
      return [...new Set(columns[col - 1].icon({ table, col, row: 1 }).map(i => i.name))];
    };
    const recordsOf = (name: string) => (listOf(name).componentInstance as EntityListComponent).tableRecords();

    expect(lists.map(l => (l.componentInstance as EntityListComponent).name()).sort()).toEqual(['Contract', 'Invoice']);
    expect(recordsOf('Invoice').map(r => [r['id'], r['_readonly']])).toEqual([[invoice.id, true]]);
    expect(actionIconNames('Invoice')).toEqual(['view-action', 'delete-action']);
    expect(recordsOf('Contract').map(r => [r['id'], r['_readonly']])).toEqual([[contract.id, undefined]]);
    expect(actionIconNames('Contract')).toEqual(['view-action']);
  });

  describe('dirtyChange：表单与关系页签的未保存输入', () => {
    /** 按顺序记下详情 dirtyChange 的每次输出。 */
    const track = (component: EntityDetailComponent): boolean[] => {
      const reports: boolean[] = [];
      component.dirtyChange.subscribe(dirty => reports.push(dirty));
      return reports;
    };
    const dialogs = (): HTMLElement[] => [...document.body.querySelectorAll<HTMLElement>('.cdk-dialog-container')];

    it('表单里的输入经模板交给详情：输出 true，改回原值输出 false；取消时回到 false', () => {
      const { fixture, component } = createWithDialog(dialogData());
      const reports = track(component);
      const title = fixture.nativeElement.querySelector('form input[type="text"]') as HTMLInputElement;
      const type = (value: string): void => {
        title.value = value;
        title.dispatchEvent(new Event('input'));
      };

      type('甲');
      type('');
      type('乙');
      expect(reports).toEqual([true, false, true]);

      component.onCancel();
      expect(reports).toEqual([true, false, true, false]);
      expect(closeSpy).toHaveBeenCalled();
    });

    it('create 草稿保存成功回到 false', async () => {
      const { component } = createWithDialog(dialogData());
      const reports = track(component);
      component.onFieldChanged({ field: 'title', type: 'string', value: '第一组', previousValue: '' });
      component.onSave();
      await vi.waitFor(() => expect(closeSpy).toHaveBeenCalledWith('saved'));
      expect(reports).toEqual([true, false]);
    });

    it('把输入交给宿主（delegateSave 的保存）即回到 false', () => {
      const { component } = createWithDialog(dialogData({ delegateSave: true }));
      const reports = track(component);
      component.onFieldChanged({ field: 'title', type: 'string', value: '委托', previousValue: '' });
      component.onSave();
      expect(reports).toEqual([true, false]);
    });

    it('关系页签里嵌套列表的新增对话框有输入：汇总进详情，取消嵌套对话框后回到 false', async () => {
      const { fixture, component } = createWithDialog(
        dialogData({ formMode: 'edit', formData: { title: 'x', count: 0 } })
      );
      const reports = track(component);
      await FLUSH();
      fixture.detectChanges();
      const nested = fixture.debugElement.query(By.directive(EntityListComponent))
        .componentInstance as EntityListComponent;

      nested.openCreateDialog();
      await vi.waitFor(() => expect(dialogs()[0]?.querySelector('form input[type="text"]')).toBeTruthy());
      const label = dialogs()[0]!.querySelector<HTMLInputElement>('form input[type="text"]')!;
      label.value = '子项输入';
      label.dispatchEvent(new Event('input'));
      expect(reports).toEqual([true]);

      [...dialogs()[0]!.querySelectorAll<HTMLButtonElement>('button')]
        .find(b => b.textContent?.trim() === '取消')!
        .click();
      await vi.waitFor(() => expect(dialogs()).toHaveLength(0));
      expect(reports).toEqual([true, false]);
    });

    it('编辑目标换了：旧记录上的输入随表单作废，回到 false', async () => {
      const first = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '记录一' });
      const second = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '记录二' });
      await first.save();
      await second.save();
      const { fixture, component } = createWithRouteInputs('test', 'DetailGroup', first.id);
      const reports = track(component);
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(fixture.debugElement.queryAll(By.css('input')).some(d => d.nativeElement.value === '记录一')).toBe(true);
      });
      changeTextInput(fixture, '记录一', '记录一改');
      expect(reports).toEqual([true]);

      fixture.componentRef.setInput('entityId', second.id);
      fixture.detectChanges();
      await vi.waitFor(() => expect(reports).toEqual([true, false]));
    });

    it('销毁时仍有未保存输入：补发一次 false', () => {
      const { fixture, component } = createWithDialog(dialogData());
      const reports = track(component);
      component.onFieldChanged({ field: 'title', type: 'string', value: '没保存', previousValue: '' });
      fixture.destroy();
      expect(reports).toEqual([true, false]);
    });
  });
});
