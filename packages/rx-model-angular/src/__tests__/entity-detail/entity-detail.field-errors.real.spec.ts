/**
 * EntityDetail 字段错误提示与保存失败归因（US-105）—— 真实组件 + 内存库，引擎的拒绝由仓储替身抛出。
 *
 * 归因、问题清单与会话规则的判定在 `@aiao/rx-model`；这里验收呈现：提示的位置、焦点去向、摘要与播报、残留与重试。
 * 真实引擎的拒绝见 `entity-detail.pglite.real.spec`。用例名与断言与 React / Vue 两端逐条相同。
 */
import {
  AiaoRx,
  AiaoRxUniqueViolationError,
  Entity,
  EntityBase,
  getEntityMetadata,
  getEntityStatus,
  NetworkOfflineError,
  PermissionDeniedError,
  PropertyType,
  RelationKind,
  type EntityMetadata,
  type EntityType
} from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { I18N } from '@aiao/rx-i18n-angular';
import {
  modelEnMessages,
  modelMessages,
  type FormFieldConfig,
  type FormMode,
  type FormValidationResult
} from '@aiao/rx-model';
import { ApplicationRef, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityDetailComponent } from '../../entity-detail/entity-detail';
import { createInMemoryAiaoRx, IN_MEMORY_ADAPTER_NAME, type InMemoryAiaoRxAdapter } from '../testing/in-memory-rx';

vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

interface EntityDetailProps {
  entityId?: string;
  formData?: Record<string, unknown>;
  formFields?: FormFieldConfig[];
  formMode?: FormMode;
  metadata?: EntityMetadata;
}

@Entity({
  name: 'FieldErrorAsset',
  namespace: 'test',
  properties: [
    { name: 'name', type: PropertyType.string, required: true, unique: true },
    { name: 'category', type: PropertyType.string, nullable: true },
    { name: 'code', type: PropertyType.string, nullable: true },
    { name: 'tenant', type: PropertyType.string, nullable: true, unique: true }
  ],
  indexes: [{ name: 'category_code', properties: ['category', 'code'], unique: true }],
  relations: [
    {
      name: 'parts',
      displayName: '部件',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'FieldErrorPart',
      mappedProperty: 'asset'
    }
  ]
})
class FieldErrorAsset extends EntityBase {
  declare name: string;
  declare category: string | null;
  declare code: string | null;
  declare tenant: string | null;
}

@Entity({
  name: 'FieldErrorPart',
  namespace: 'test',
  properties: [{ name: 'label', type: PropertyType.string }],
  relations: [
    { name: 'asset', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'FieldErrorAsset', mappedProperty: 'parts' }
  ]
})
class FieldErrorPart extends EntityBase {
  declare label: string;
}

const ASSET = FieldErrorAsset as unknown as EntityType;

const FIELDS: FormFieldConfig[] = [
  { field: 'name', displayName: '名称', type: 'string', required: true },
  { field: 'category', displayName: '分类', type: 'string' },
  { field: 'code', displayName: '编码', type: 'string' },
  { field: 'tenant', displayName: '租户', type: 'string', hidden: true }
];

/** 编码换成长整数：可以打出没通过解析的文字 */
const PARSED_FIELDS: FormFieldConfig[] = [FIELDS[0]!, { field: 'code', displayName: '编码', type: 'bigint' }];

/** 引擎与适配器归一后的唯一冲突；原文里带着物理表名，不该出现在界面上 */
const duplicate = (...fields: string[]): AiaoRxUniqueViolationError =>
  new AiaoRxUniqueViolationError(
    'test',
    'FieldErrorAsset',
    fields[0]!,
    new Error(`UNIQUE constraint failed: test$field_error_asset.${fields.join(', ')}`),
    fields
  );

const NAME_TAKEN = '名称已存在，请使用其他名称。';
const PAIR_TAKEN = '分类和编码的组合已存在，请调整其中一项。';

describe('EntityDetail 字段错误提示（US-105）', () => {
  let rx: AiaoRx;

  beforeAll(async () => {
    // 测试环境没有 BroadcastChannel：单标签页，不回环投递（与 entity-detail.real.spec.ts 同口径）
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        addEventListener(): void {
          // 单 tab 测试：不收跨 tab 消息
        }
        removeEventListener(): void {
          // 同上
        }
        postMessage(): void {
          // 单 tab 测试：不回环投递
        }
        close(): void {
          // 没有要释放的东西
        }
      }
    );
    rx = createInMemoryAiaoRx([ASSET, FieldErrorPart as unknown as EntityType]);
    await rx.connect(IN_MEMORY_ADAPTER_NAME);
  });

  afterAll(async () => {
    await rx.destroy();
  });

  beforeEach(async () => {
    ((await firstValueFrom(rx.localAdapter$)) as unknown as InMemoryAiaoRxAdapter).resetData();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ── 端内装配：以下几个函数之后的用例三端逐字相同 ─────────────────────────────

  let runtime: I18n | undefined;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: AiaoRx, useValue: rx },
        { provide: I18N, useFactory: () => runtime }
      ]
    });
  });

  const mountDetail = (props: EntityDetailProps, i18n?: I18n) => {
    runtime = i18n;
    const fixture = TestBed.createComponent(EntityDetailComponent);
    const validationErrors: FormValidationResult[] = [];
    const submitted = vi.fn();
    const created = vi.fn();
    const dirty: boolean[] = [];
    fixture.componentInstance.validationErrors.subscribe(result => validationErrors.push(result));
    fixture.componentInstance.formSubmitted.subscribe(submitted);
    fixture.componentInstance.formCreated.subscribe(created);
    fixture.componentInstance.dirtyChange.subscribe(value => dirty.push(value));
    const update = async (over: EntityDetailProps): Promise<void> => {
      for (const [name, value] of Object.entries(over)) fixture.componentRef.setInput(name, value);
      fixture.detectChanges();
    };
    void update({ metadata: getEntityMetadata(FieldErrorAsset), formFields: FIELDS, ...props });
    return {
      host: fixture.nativeElement as HTMLElement,
      validationErrors,
      submitted,
      created,
      dirty,
      update,
      unmount: () => fixture.destroy()
    };
  };

  /** 让界面处理完一次操作 */
  const settle = async (): Promise<void> => {
    await new Promise(resolve => setTimeout(resolve, 0));
    await TestBed.inject(ApplicationRef).whenStable();
  };
  const switchToEnglish = (i18n: I18n): Promise<void> => i18n.setLocale('en');

  const type = async (host: HTMLElement, field: string, value: string): Promise<void> => {
    const control = input(host, field);
    control.value = value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  };

  // ── 界面读取 ──────────────────────────────────────────────────────────────

  const fieldset = (host: HTMLElement, field: string): HTMLElement =>
    host.querySelector<HTMLElement>(`form [data-field="${field}"]`)!;
  const input = (host: HTMLElement, field: string): HTMLInputElement =>
    fieldset(host, field).querySelector<HTMLInputElement>('input')!;
  const hint = (host: HTMLElement, field: string): string | undefined =>
    fieldset(host, field).querySelector('[role="alert"]')?.textContent?.trim();
  const summary = (host: HTMLElement): HTMLElement | null =>
    host.querySelector<HTMLElement>('[data-testid="entity-detail-errors"]');
  const summaryItems = (host: HTMLElement): HTMLButtonElement[] => [
    ...(summary(host)?.querySelectorAll<HTMLButtonElement>('button') ?? [])
  ];
  const announced = (host: HTMLElement): string =>
    host.querySelector('[data-testid="entity-detail-status"]')!.textContent!.trim();
  const button = (host: HTMLElement, text: string): HTMLButtonElement =>
    [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;
  const tab = (host: HTMLElement, label: string): HTMLElement =>
    [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(item => item.textContent?.trim() === label)!;
  const selectedTab = (host: HTMLElement): string | undefined =>
    host.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim();

  /** 真实点击先让按钮获得焦点 */
  const press = async (target: HTMLElement): Promise<void> => {
    target.focus();
    target.click();
    await settle();
  };

  const createProps = (formData: Record<string, unknown>): EntityDetailProps => ({ formMode: 'create', formData });
  const rejectCreate = (error: Error) =>
    vi.spyOn(rx.entityManager.getRepository(ASSET), 'create').mockRejectedValueOnce(error);

  const stored = async (values: Partial<FieldErrorAsset>): Promise<FieldErrorAsset> => {
    const asset = rx.entityManager.instantiate(ASSET, {
      name: '旧名称',
      category: null,
      code: null,
      tenant: null,
      ...values
    }) as unknown as FieldErrorAsset;
    await rx.entityManager.save(asset as never);
    return asset;
  };
  const rejectUpdate = (error: Error) =>
    vi.spyOn(rx.entityManager.getRepository(ASSET), 'update').mockRejectedValueOnce(error);
  /** 下一次更新停在途中，返回的函数让它落库或被拒 */
  const holdUpdate = (): ((failure?: Error) => void) => {
    let finish!: (failure?: Error) => void;
    const held = new Promise<Error | undefined>(resolve => (finish = resolve));
    const repository = rx.entityManager.getRepository(ASSET);
    const write = repository.update.bind(repository);
    vi.spyOn(repository, 'update').mockImplementationOnce((async (...args: Parameters<typeof write>) => {
      const failure = await held;
      if (failure) throw failure;
      return write(...args);
    }) as typeof write);
    return finish;
  };
  const mountEdit = async (asset: FieldErrorAsset, i18n?: I18n) => {
    const detail = mountDetail({ formMode: 'edit', entityId: asset.id }, i18n);
    await vi.waitFor(() => expect(input(detail.host, 'name').value).toBe(asset.name));
    return detail;
  };

  const createI18n = (): I18n =>
    new I18n({
      locale: 'zh-Hans',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });

  // ── 用例 ─────────────────────────────────────────────────────────────────

  it('AC#1 新增与编辑表单打开时没有错误，焦点不在出错控件上', async () => {
    const create = mountDetail(createProps({ name: '' }));
    await settle();
    expect(hint(create.host, 'name')).toBeUndefined();
    expect(input(create.host, 'name').hasAttribute('aria-invalid')).toBe(false);
    expect(summary(create.host)).toBeNull();
    expect(document.activeElement).not.toBe(input(create.host, 'name'));
    create.unmount();

    const edit = await mountEdit(await stored({ name: '甲' }));
    expect(edit.host.querySelector('form [role="alert"]')).toBeNull();
    expect(summary(edit.host)).toBeNull();
    expect(document.activeElement).not.toBe(input(edit.host, 'name'));
  });

  it('AC#3 唯一冲突显示在字段旁：标记控件并聚焦它，不出摘要', async () => {
    const { host, created } = mountDetail(createProps({ name: '甲' }));
    rejectCreate(duplicate('name'));
    await press(button(host, '保存'));

    await vi.waitFor(() => expect(hint(host, 'name')).toBe(NAME_TAKEN));
    const control = input(host, 'name');
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(control.getAttribute('aria-describedby')!)?.textContent?.trim()).toBe(NAME_TAKEN);
    await vi.waitFor(() => expect(document.activeElement).toBe(control));
    expect(summary(host)).toBeNull();
    expect(control.value).toBe('甲');
    expect(created).not.toHaveBeenCalled();
  });

  it('AC#5 两项校验错误：摘要出现并获得焦点，标题写明几项，点一条聚焦对应控件', async () => {
    const fields = FIELDS.map(field => ({ ...field, required: true, hidden: false }));
    const { host, validationErrors } = mountDetail({ ...createProps({ category: '办公' }), formFields: fields });
    await press(button(host, '保存'));

    expect(hint(host, 'name')).toBe('名称 是必填项');
    expect(hint(host, 'code')).toBe('编码 是必填项');
    await vi.waitFor(() => expect(document.activeElement).toBe(summary(host)));
    expect(summary(host)!.getAttribute('role')).toBe('group');
    expect(document.getElementById(summary(host)!.getAttribute('aria-labelledby')!)?.textContent?.trim()).toBe(
      '有 3 项需要修改'
    );
    expect(summaryItems(host).map(item => item.textContent?.trim())).toEqual([
      '名称 是必填项',
      '编码 是必填项',
      '租户 是必填项'
    ]);
    expect(announced(host), '移焦时已经读出，不该再播报一次').toBe('');
    expect(validationErrors).toHaveLength(1);

    await press(summaryItems(host)[1]!);
    expect(document.activeElement).toBe(input(host, 'code'));

    await type(host, 'name', '甲');
    await type(host, 'tenant', '乙');
    expect(summary(host), '只剩一条单字段问题时收起').toBeNull();
  });

  it('AC#5 落库失败后停在关系页签：点摘要切回表单并聚焦控件', async () => {
    const { host } = mountDetail(createProps({ name: '甲', category: '办公', code: '01' }));
    await press(tab(host, '部件'));
    expect(selectedTab(host)).toBe('部件');
    rejectCreate(duplicate('category', 'code'));
    await press(button(host, '保存'));

    await vi.waitFor(() => expect(document.activeElement).toBe(summary(host)));
    expect(selectedTab(host), '摘要接管时不切页签').toBe('部件');
    await press(summaryItems(host)[0]!);
    expect(selectedTab(host)).toBe('基本信息');
    await vi.waitFor(() => expect(document.activeElement).toBe(input(host, 'category')));
  });

  it('AC#6 联合唯一：两个字段旁都有提示，摘要只有一条', async () => {
    const { host } = mountDetail(createProps({ name: '甲', category: '办公', code: '01' }));
    rejectCreate(duplicate('category', 'code'));
    await press(button(host, '保存'));

    await vi.waitFor(() => expect(hint(host, 'category')).toBe(PAIR_TAKEN));
    expect(hint(host, 'code')).toBe(PAIR_TAKEN);
    expect(hint(host, 'name')).toBeUndefined();
    expect(summaryItems(host).map(item => item.textContent?.trim())).toEqual([PAIR_TAKEN]);
  });

  it.each([
    ['隐藏字段上的约束', duplicate('tenant'), '有一项不能在此修改的内容与已有数据冲突，请检查关联记录或联系管理员。'],
    [
      '未知错误',
      new Error('SQLITE_IOERR: disk I/O error'),
      '保存失败，请重试；若仍失败，请联系管理员。已填写内容已保留。'
    ],
    [
      '没有权限',
      new PermissionDeniedError([{ namespace: 'test', entity: 'FieldErrorAsset', operation: 'create' }]),
      '没有保存权限，请联系管理员。'
    ],
    ['连接中断', new NetworkOfflineError(new Error('fetch failed')), '连接中断，请恢复连接后重试。已填写内容已保留。']
  ])('AC#7 / #8 %s只在摘要里，不露原文，也没有可点的条目', async (_name, error, message) => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { host } = mountDetail(createProps({ name: '甲' }));
    rejectCreate(error);
    await press(button(host, '保存'));

    await vi.waitFor(() => expect(summary(host)?.textContent?.trim()).toBe(message));
    expect(summaryItems(host)).toEqual([]);
    expect(host.querySelector('form [role="alert"]')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(summary(host)));
    expect(input(host, 'name').value).toBe('甲');
    expect(reported.mock.calls.flat(), '原始异常没有上报').toContain(error);
  });

  it('AC#2 失焦揭示出错的字段，不出摘要，也不报 validationErrors', async () => {
    const { host, validationErrors } = mountDetail(createProps({ name: '' }));
    input(host, 'name').focus();
    await settle();
    expect(hint(host, 'name')).toBeUndefined();
    input(host, 'category').focus();
    await settle();
    expect(hint(host, 'name')).toBe('名称 是必填项');
    expect(summary(host)).toBeNull();
    expect(validationErrors).toEqual([]);

    await type(host, 'name', '甲');
    expect(hint(host, 'name'), '改合法了还在提示').toBeUndefined();
  });

  it('AC#2 打开下拉不选：移进弹层不揭示，点别处收起后揭示', async () => {
    const fields: FormFieldConfig[] = [
      { field: 'category', displayName: '分类', type: 'enum', enumValues: ['办公', '机房'], required: true },
      { field: 'name', displayName: '名称', type: 'string' }
    ];
    const { host } = mountDetail({ ...createProps({ name: '甲' }), formFields: fields });
    const trigger = fieldset(host, 'category').querySelector<HTMLElement>('[role="combobox"]')!;
    await press(trigger);
    const option = document.querySelector<HTMLElement>('[role="option"]')!;
    option.closest<HTMLElement>('[role="listbox"]')!.setAttribute('tabindex', '-1');
    option.closest<HTMLElement>('[role="listbox"]')!.focus();
    await settle();
    expect(hint(host, 'category')).toBeUndefined();

    input(host, 'name').focus();
    await settle();
    expect(hint(host, 'category')).toBe('分类 是必填项');
  });

  it('AC#2 切关系页签被校验挡住：留在表单并聚焦第一个出错字段，不出摘要', async () => {
    const fields = FIELDS.map(field => ({ ...field, required: true }));
    const { host } = mountDetail({ ...createProps({ category: '办公' }), formFields: fields });
    await press(tab(host, '部件'));
    expect(selectedTab(host)).toBe('基本信息');
    expect(hint(host, 'name')).toBe('名称 是必填项');
    expect(hint(host, 'code')).toBe('编码 是必填项');
    await vi.waitFor(() => expect(document.activeElement).toBe(input(host, 'name')));
    expect(summary(host)).toBeNull();
  });

  it('AC#13 保存期间移走了焦点：不抢焦点，由状态区播报', async () => {
    const { host } = mountDetail(createProps({ name: '甲', category: '办公', code: '01' }));
    let reject!: (error: Error) => void;
    vi.spyOn(rx.entityManager.getRepository(ASSET), 'create').mockReturnValueOnce(
      new Promise((_resolve, fail) => (reject = fail)) as never
    );
    await press(button(host, '保存'));
    input(host, 'name').focus();
    reject(duplicate('category', 'code'));

    await vi.waitFor(() => expect(announced(host)).toContain(PAIR_TAKEN));
    expect(announced(host)).toContain('有 1 项需要修改');
    expect(document.activeElement).toBe(input(host, 'name'));
    expect(summary(host)).not.toBeNull();
  });

  it.each(['取消', '换记录', '卸载'])(
    'AC#11 保存期间%s、之后才收到失败：界面不受影响，原始失败仍上报',
    async leaving => {
      const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const [first, second] = [await stored({ name: '甲' }), await stored({ name: '乙' })];
      const { host, update, unmount } = await mountEdit(first);
      const finish = holdUpdate();
      await type(host, 'name', '撞名');
      await press(button(host, '保存'));

      if (leaving === '取消') await press(button(host, '取消'));
      if (leaving === '换记录') await update({ entityId: second.id });
      if (leaving === '卸载') unmount();
      await settle();
      const focused = document.activeElement;
      const failure = duplicate('name');
      finish(failure);
      await vi.waitFor(() => expect(reported.mock.calls.flat()).toContain(failure));
      await settle();
      expect(first.name, '没落库的值留在了共享实例上').toBe('甲');
      expect(document.activeElement).toBe(focused);
      if (leaving === '卸载') return;
      expect(hint(host, 'name')).toBeUndefined();
      expect(summary(host)).toBeNull();
      expect(input(host, 'name').value).toBe(leaving === '取消' ? '甲' : '乙');
    }
  );

  it('AC#11 保存期间改了相关字段：旧失败不标记新值', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { host } = await mountEdit(await stored({ name: '甲' }));
    const finish = holdUpdate();
    await type(host, 'name', '撞名');
    await press(button(host, '保存'));
    await type(host, 'name', '新名');
    const failure = duplicate('name');
    finish(failure);
    await vi.waitFor(() => expect(button(host, '保存').disabled).toBe(false));
    await settle();
    expect(hint(host, 'name')).toBeUndefined();
    expect(summary(host)).toBeNull();
    expect(input(host, 'name').value).toBe('新名');
    expect(reported.mock.calls.flat(), '原始异常没有上报').toContain(failure);
  });

  it('AC#5 保存期间切到关系页签、之后只有一个字段出错：摘要出现并播报，点它切回表单', async () => {
    const { host } = mountDetail(createProps({ name: '甲' }));
    let reject!: (error: Error) => void;
    vi.spyOn(rx.entityManager.getRepository(ASSET), 'create').mockReturnValueOnce(
      new Promise((_resolve, fail) => (reject = fail)) as never
    );
    await press(button(host, '保存'));
    await press(tab(host, '部件'));
    expect(selectedTab(host)).toBe('部件');
    reject(duplicate('name'));

    await vi.waitFor(() => expect(announced(host)).toContain(NAME_TAKEN));
    expect(summaryItems(host).map(item => item.textContent?.trim())).toEqual([NAME_TAKEN]);
    expect(document.activeElement, '用户已移走焦点，不该抢').toBe(tab(host, '部件'));
    await press(summaryItems(host)[0]!);
    expect(selectedTab(host)).toBe('基本信息');
    await vi.waitFor(() => expect(document.activeElement).toBe(input(host, 'name')));
    expect(summary(host), '提示已经在控件旁').toBeNull();
    expect(hint(host, 'name')).toBe(NAME_TAKEN);
  });

  it('AC#2 没通过解析的输入算未保存；清空或取消后不算', async () => {
    const { host, dirty } = mountDetail({ ...createProps({ name: '甲' }), formFields: PARSED_FIELDS });
    await type(host, 'code', '12a');
    expect(dirty).toEqual([true]);
    await type(host, 'code', '');
    expect(dirty).toEqual([true, false]);
    await type(host, 'code', '12a');
    await press(button(host, '取消'));
    expect(dirty).toEqual([true, false, true, false]);
  });

  it('AC#12 没通过解析的输入不带到下一条记录', async () => {
    const [first, second] = [await stored({ name: '甲' }), await stored({ name: '乙' })];
    const { host, dirty, update } = mountDetail({ formMode: 'edit', entityId: first.id, formFields: PARSED_FIELDS });
    await vi.waitFor(() => expect(input(host, 'name').value).toBe('甲'));
    await type(host, 'code', '12a');
    expect(input(host, 'code').value).toBe('12a');
    await update({ entityId: second.id });
    await vi.waitFor(() => expect(input(host, 'name').value).toBe('乙'));
    expect(input(host, 'code').value).toBe('');
    expect(dirty).toEqual([true, false]);
  });

  it('AC#12 保存期间关掉又打开同一条记录：看到的是已落库的值，旧写入被拒后也不变', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const asset = await stored({ name: '甲' });
    const closed = await mountEdit(asset);
    const finish = holdUpdate();
    await type(closed.host, 'name', '撞名');
    await press(button(closed.host, '保存'));
    closed.unmount();

    const { host } = mountDetail({ formMode: 'edit', entityId: asset.id });
    await vi.waitFor(() => expect(input(host, 'name').value).toBe('甲'));
    finish(duplicate('name'));
    await vi.waitFor(() => expect(asset.name).toBe('甲'));
    await settle();
    expect(input(host, 'name').value).toBe('甲');
  });

  it('AC#14 保存期间继续编辑、落库之后取消：表单是落库的值，再保存不写回旧值', async () => {
    const asset = await stored({ name: '甲' });
    const { host, submitted } = await mountEdit(asset);
    const finish = holdUpdate();
    await type(host, 'name', '乙');
    await press(button(host, '保存'));
    await type(host, 'category', '保存期间改的');
    finish();
    await vi.waitFor(() => expect(getEntityStatus(asset as never).modified).toBe(false));
    await settle();
    expect(input(host, 'category').value, '后续编辑丢了').toBe('保存期间改的');
    await press(button(host, '取消'));
    expect(input(host, 'name').value).toBe('乙');
    expect(input(host, 'category').value).toBe('');

    await type(host, 'category', '办公');
    await press(button(host, '保存'));
    await vi.waitFor(() => expect(submitted).toHaveBeenCalledTimes(1));
    expect(asset).toMatchObject({ name: '乙', category: '办公' });
  });

  it('AC#12 换记录（内容相同）与取消之后没有残留', async () => {
    const [first, second] = [await stored({ name: '同名' }), await stored({ name: '同名' })];
    const { host, update } = await mountEdit(first);
    await type(host, 'name', '');
    await press(button(host, '保存'));
    expect(hint(host, 'name')).toBe('名称 是必填项');
    await update({ entityId: second.id });
    await vi.waitFor(() => expect(input(host, 'name').value).toBe('同名'));
    expect(hint(host, 'name')).toBeUndefined();

    rejectUpdate(duplicate('category', 'code'));
    await type(host, 'category', '办公');
    await press(button(host, '保存'));
    await vi.waitFor(() => expect(hint(host, 'category')).toBe(PAIR_TAKEN));
    await press(button(host, '取消'));
    expect(hint(host, 'category')).toBeUndefined();
    expect(summary(host)).toBeNull();
    expect(input(host, 'category').value).toBe('');
  });

  it('AC#9 宿主换成内容相同的新对象：提示与输入保留', async () => {
    const { host, update } = mountDetail(createProps({ name: '甲' }));
    rejectCreate(duplicate('name'));
    await press(button(host, '保存'));
    await vi.waitFor(() => expect(hint(host, 'name')).toBe(NAME_TAKEN));
    await update({ formData: { name: '甲' }, formFields: FIELDS.map(field => ({ ...field })) });
    await settle();
    expect(hint(host, 'name')).toBe(NAME_TAKEN);
    expect(input(host, 'name').value).toBe('甲');

    await type(host, 'category', '办公');
    expect(hint(host, 'name'), '改无关字段不清除').toBe(NAME_TAKEN);
    await type(host, 'name', '乙');
    expect(hint(host, 'name'), '改了相关字段还在').toBeUndefined();
  });

  it('AC#14 编辑保存失败后切换语言：提示换成新语言，输入与取消基线都不变', async () => {
    const i18n = createI18n();
    const asset = await stored({ name: '甲' });
    const { host } = await mountEdit(asset, i18n);
    rejectUpdate(duplicate('name'));
    await type(host, 'name', '乙');
    await press(button(host, '保存'));
    await vi.waitFor(() => expect(hint(host, 'name')).toBe(NAME_TAKEN));

    await switchToEnglish(i18n);
    await settle();
    expect(hint(host, 'name')).toBe('名称 is already in use. Use a different 名称.');
    expect(input(host, 'name').value).toBe('乙');
    await press(button(host, 'Cancel'));
    expect(input(host, 'name').value, '取消退到了没有落库的值').toBe('甲');
    i18n.destroy();
  });

  it('AC#14 编辑保存成功而宿主不关闭：切换语言后仍是新值', async () => {
    const i18n = createI18n();
    const { host, submitted } = await mountEdit(await stored({ name: '甲' }), i18n);
    await type(host, 'name', '乙');
    await press(button(host, '保存'));
    await vi.waitFor(() => expect(submitted).toHaveBeenCalledTimes(1));
    await switchToEnglish(i18n);
    await settle();
    expect(input(host, 'name').value).toBe('乙');
    await press(button(host, 'Cancel'));
    expect(input(host, 'name').value).toBe('乙');
    i18n.destroy();
  });

  it('AC#10 编辑修正后重试成功，只写入一次', async () => {
    const asset = await stored({ name: '甲' });
    const { host, submitted } = await mountEdit(asset);
    const update = rejectUpdate(duplicate('name'));
    await type(host, 'name', '乙');
    await press(button(host, '保存'));
    await vi.waitFor(() => expect(hint(host, 'name')).toBe(NAME_TAKEN));
    expect(submitted).not.toHaveBeenCalled();

    await type(host, 'name', '丙');
    await press(button(host, '保存'));
    await vi.waitFor(() => expect(submitted).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1]![1]).toMatchObject({ name: '丙' });
    expect(asset.name).toBe('丙');
    expect(hint(host, 'name')).toBeUndefined();
  });
});
