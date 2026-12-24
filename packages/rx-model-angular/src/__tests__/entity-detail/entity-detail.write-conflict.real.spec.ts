/**
 * EntityDetailComponent 写入冲突（US-547）—— 真实组件 + 真实 AiaoRx 写入口。
 *
 * 库是内存适配器，写入前置条件能力由 {@link enableFakeWritePreconditions} 装上：预期分支是一枚可切换的令牌，
 * 记录基线交给能力插件真实的判据在内存表上判。「另一个标签页」直接改内存表里的那一行。
 * 用例名与断言与 React / Vue 两端逐条相同。
 */
import { AiaoRx, Entity, EntityBase, getEntityMetadata, PropertyType, type EntityType } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { provideI18n } from '@aiao/rx-i18n-angular';
import type { FormFieldConfig } from '@aiao/rx-model';
import { modelEnMessages, modelMessages } from '@aiao/rx-model';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityDetailComponent, type EntityDetailDialogData } from '../../entity-detail/entity-detail';
import { createInMemoryAiaoRx, IN_MEMORY_ADAPTER_NAME, type InMemoryAiaoRxAdapter } from '../testing/in-memory-rx';
import { enableFakeWritePreconditions, type FakeWritePreconditions } from '../testing/write-precondition-capability';

vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

@Entity({
  name: 'ConflictNote',
  namespace: 'test',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'body', type: PropertyType.string, nullable: true },
    { name: 'count', type: PropertyType.integer, nullable: true }
  ]
})
class ConflictNote extends EntityBase {
  declare title: string;
  declare body: string | null;
  declare count: number | null;
}

const FIELDS: FormFieldConfig[] = [
  { field: 'title', displayName: '标题', type: 'string', required: true },
  { field: 'body', displayName: '正文', type: 'string' },
  { field: 'count', displayName: '数量', type: 'integer' }
];

const NOTE = ConflictNote as unknown as EntityType;
const FLUSH = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

describe('EntityDetail 写入冲突（US-547）', () => {
  let rx: AiaoRx;
  let fake: FakeWritePreconditions;

  // 实体类只能绑定一个 AiaoRx 实例：整个文件共用一个库，用例之间清业务数据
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
    rx = createInMemoryAiaoRx([NOTE]);
    await rx.connect(IN_MEMORY_ADAPTER_NAME);
  });

  afterAll(async () => {
    TestBed.resetTestingModule();
    await rx.destroy();
  });

  beforeEach(async () => {
    ((await firstValueFrom(rx.localAdapter$)) as unknown as InMemoryAiaoRxAdapter).resetData();
    fake = enableFakeWritePreconditions(rx);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  const stored = async (values: Partial<ConflictNote>): Promise<ConflictNote> => {
    const note = rx.entityManager.instantiate(NOTE, { title: 'X', body: null, count: null, ...values });
    await rx.entityManager.save(note);
    return note as unknown as ConflictNote;
  };

  interface Rendered {
    readonly fixture: ComponentFixture<EntityDetailComponent>;
    readonly container: HTMLElement;
    readonly submitted: ReturnType<typeof vi.fn>;
    readonly created: ReturnType<typeof vi.fn>;
  }

  const renderDetail = async (data: Partial<EntityDetailDialogData>, runtime?: I18n): Promise<Rendered> => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: AiaoRx, useValue: rx },
        { provide: DialogRef, useValue: { close: vi.fn() } },
        {
          provide: DIALOG_DATA,
          useValue: {
            metadata: getEntityMetadata(ConflictNote),
            formFields: FIELDS,
            formData: {},
            formMode: 'edit',
            ...data
          }
        },
        ...(runtime ? [provideI18n(runtime)] : [])
      ]
    });
    const fixture = TestBed.createComponent(EntityDetailComponent);
    const submitted = vi.fn();
    const created = vi.fn();
    fixture.componentInstance.formSubmitted.subscribe(submitted);
    fixture.componentInstance.formCreated.subscribe(created);
    fixture.detectChanges();
    await settle(fixture);
    return { fixture, container: fixture.nativeElement as HTMLElement, submitted, created };
  };

  const renderEdit = async (note: ConflictNote, runtime?: I18n): Promise<Rendered> => {
    const rendered = await renderDetail({ entityId: note.id }, runtime);
    await vi.waitFor(() => {
      rendered.fixture.detectChanges();
      expect(input(rendered.container, 'title').value).toBe(note.title);
    });
    return rendered;
  };

  async function settle(fixture: ComponentFixture<EntityDetailComponent>): Promise<void> {
    await FLUSH();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** 等到断言成立：每轮先刷一次变更检测 */
  const eventually = (fixture: ComponentFixture<EntityDetailComponent>, assertion: () => void) =>
    vi.waitFor(async () => {
      await settle(fixture);
      assertion();
    });

  const input = (container: HTMLElement, field: string): HTMLInputElement =>
    container.querySelector(`[data-field="${field}"] input`) as HTMLInputElement;

  const type = (rendered: Rendered, field: string, value: string): void => {
    const element = input(rendered.container, field);
    element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    rendered.fixture.detectChanges();
  };

  const buttonNamed = (container: HTMLElement, label: string): HTMLButtonElement =>
    [...container.querySelectorAll('button')].find(button => button.textContent?.trim() === label) as HTMLButtonElement;

  const formSave = (container: HTMLElement): HTMLButtonElement => buttonNamed(container, '保存');

  const conflictField = (container: HTMLElement, field: string): HTMLElement =>
    container.querySelector(`[data-testid="entity-detail-conflict"] [data-field="${field}"]`) as HTMLElement;

  const byTestId = (root: HTMLElement, id: string): HTMLElement =>
    root.querySelector(`[data-testid="${id}"]`) as HTMLElement;

  const valuesOf = (fieldset: HTMLElement) => ({
    original: byTestId(fieldset, 'entity-detail-conflict-original').textContent?.trim(),
    current: byTestId(fieldset, 'entity-detail-conflict-current').textContent?.trim(),
    mine: byTestId(fieldset, 'entity-detail-conflict-mine').textContent?.trim()
  });

  const choose = (rendered: Rendered, field: string, testId: string): void => {
    byTestId(conflictField(rendered.container, field), testId).click();
    rendered.fixture.detectChanges();
  };

  const errorsText = (container: HTMLElement) =>
    container.querySelector('[data-testid="entity-detail-errors"]')?.textContent?.trim();

  it('AC#1 同字段被另一个标签页先保存：保存被拒，输入还在，冲突区并排原值、当前值与我的修改', async () => {
    const note = await stored({ title: 'X' });
    const rendered = await renderEdit(note);
    await fake.otherTabWrites(NOTE, note.id, { title: 'Y1' });

    type(rendered, 'title', 'Y2');
    formSave(rendered.container).click();

    await eventually(rendered.fixture, () => expect(conflictField(rendered.container, 'title')).toBeTruthy());
    expect(valuesOf(conflictField(rendered.container, 'title'))).toEqual({ original: 'X', current: 'Y1', mine: 'Y2' });
    expect(input(rendered.container, 'title').value, '被拒之后输入没了').toBe('Y2');
    expect(rendered.container.querySelector('[data-testid="entity-detail-errors"]'), '冲突被当成了原始错误').toBeNull();
    expect(rendered.submitted).not.toHaveBeenCalled();
    expect((await fake.rowOf(NOTE, note.id))?.['title']).toBe('Y1');
  });

  it('AC#2 选「使用我的修改」后保存成功；选「保留当前值」后该字段保持当前值，其余修改照常保存', async () => {
    for (const [choice, expected] of [
      ['entity-detail-conflict-use-mine', 'Y2'],
      ['entity-detail-conflict-keep-current', 'Y1']
    ] as const) {
      const note = await stored({ title: 'X', body: null });
      const rendered = await renderEdit(note);
      await fake.otherTabWrites(NOTE, note.id, { title: 'Y1' });
      type(rendered, 'title', 'Y2');
      type(rendered, 'body', '甲写的正文');
      formSave(rendered.container).click();
      await eventually(rendered.fixture, () => expect(conflictField(rendered.container, 'title')).toBeTruthy());

      choose(rendered, 'title', choice);
      formSave(rendered.container).click();

      await eventually(rendered.fixture, () => expect(rendered.submitted).toHaveBeenCalledTimes(1));
      const row = await fake.rowOf(NOTE, note.id);
      expect(row?.['title']).toBe(expected);
      expect(row?.['body']).toBe('甲写的正文');
      // 表单还开着：显示落库的值，没有把放弃的输入填回去
      await eventually(rendered.fixture, () => expect(input(rendered.container, 'title').value).toBe(expected));
      TestBed.resetTestingModule();
    }
  });

  it('AC#3 两个字段冲突只选了一个：保存不可用并指出还有字段待选；都选定后可用', async () => {
    const note = await stored({ title: 'X', count: 1 });
    const rendered = await renderEdit(note);
    await fake.otherTabWrites(NOTE, note.id, { title: 'Y1', count: 2 });
    type(rendered, 'title', 'Y2');
    type(rendered, 'count', '3');
    formSave(rendered.container).click();
    await eventually(rendered.fixture, () => expect(conflictField(rendered.container, 'count')).toBeTruthy());

    choose(rendered, 'title', 'entity-detail-conflict-use-mine');

    expect(formSave(rendered.container).disabled).toBe(true);
    expect(byTestId(rendered.container, 'entity-detail-conflict-pending').textContent?.trim()).toBe(
      '还有 1 个字段待选'
    );
    expect(
      byTestId(conflictField(rendered.container, 'count'), 'entity-detail-conflict-use-mine').getAttribute(
        'aria-checked'
      )
    ).toBe('false');
    choose(rendered, 'count', 'entity-detail-conflict-keep-current');
    expect(formSave(rendered.container).disabled).toBe(false);
    expect(byTestId(rendered.container, 'entity-detail-conflict-pending')).toBeNull();
  });

  it('AC#4 选定之后记录又被改：再次被拒，显示新的当前值，输入与已有选择不丢', async () => {
    const note = await stored({ title: 'X' });
    const rendered = await renderEdit(note);
    await fake.otherTabWrites(NOTE, note.id, { title: 'Y1' });
    type(rendered, 'title', 'Y2');
    formSave(rendered.container).click();
    await eventually(rendered.fixture, () => expect(conflictField(rendered.container, 'title')).toBeTruthy());
    choose(rendered, 'title', 'entity-detail-conflict-use-mine');

    await fake.otherTabWrites(NOTE, note.id, { title: 'Y3' });
    formSave(rendered.container).click();

    await eventually(rendered.fixture, () =>
      expect(valuesOf(conflictField(rendered.container, 'title')).current).toBe('Y3')
    );
    expect(valuesOf(conflictField(rendered.container, 'title')).mine).toBe('Y2');
    expect(
      byTestId(conflictField(rendered.container, 'title'), 'entity-detail-conflict-use-mine').getAttribute(
        'aria-checked'
      )
    ).toBe('true');
    expect(input(rendered.container, 'title').value).toBe('Y2');
    expect((await fake.rowOf(NOTE, note.id))?.['title']).toBe('Y3');
  });

  it('AC#5 另一个标签页改的是别的字段：保存成功，不出现冲突区，两处修改都在', async () => {
    const note = await stored({ title: 'X', body: null });
    const rendered = await renderEdit(note);
    await fake.otherTabWrites(NOTE, note.id, { body: '乙写的' });

    type(rendered, 'title', '甲写的');
    formSave(rendered.container).click();

    await eventually(rendered.fixture, () => expect(rendered.submitted).toHaveBeenCalledTimes(1));
    expect(rendered.container.querySelector('[data-testid="entity-detail-conflict"]')).toBeNull();
    expect(await fake.rowOf(NOTE, note.id)).toMatchObject({ title: '甲写的', body: '乙写的' });
  });

  it('AC#6 表单打开期间库换了分支（编辑）：被拒，写明预期与此刻的分支，不出现冲突区，什么都没写', async () => {
    const note = await stored({ title: 'X' });
    const rendered = await renderEdit(note);
    fake.switchBranch('feature-b');

    type(rendered, 'title', '换分支之后保存的');
    formSave(rendered.container).click();

    await eventually(rendered.fixture, () =>
      expect(errorsText(rendered.container)).toBe(
        '保存失败：提交时预期的分支是 main，此刻所在的分支是 feature-b，输入已保留'
      )
    );
    expect(rendered.container.querySelector('[data-testid="entity-detail-conflict"]')).toBeNull();
    expect(input(rendered.container, 'title').value).toBe('换分支之后保存的');
    expect(rendered.submitted).not.toHaveBeenCalled();
    expect((await fake.rowOf(NOTE, note.id))?.['title']).toBe('X');
  });

  it('AC#6 表单打开期间库换了分支（新建）：被拒，写明原因，草稿没有落库', async () => {
    const rendered = await renderDetail({ formMode: 'create' });
    type(rendered, 'title', '新建的');
    fake.switchBranch('feature-b');

    (rendered.container.querySelector('.btn-primary:not([type="submit"])') as HTMLButtonElement).click();

    await eventually(rendered.fixture, () =>
      expect(errorsText(rendered.container)).toContain('此刻所在的分支是 feature-b')
    );
    expect(rendered.created).not.toHaveBeenCalled();
    expect(input(rendered.container, 'title').value).toBe('新建的');
  });

  it('AC#7 甲 → 乙 → 甲：被拒，写明分支在此期间被切换过，不进入冲突选择', async () => {
    const note = await stored({ title: 'X' });
    const rendered = await renderEdit(note);
    fake.switchAwayAndBack();

    type(rendered, 'title', '切回来之后保存的');
    formSave(rendered.container).click();

    await eventually(rendered.fixture, () =>
      expect(errorsText(rendered.container)).toBe('保存失败：分支 main 在编辑期间被切换过，不能安全保存，输入已保留')
    );
    expect(rendered.container.querySelector('[data-testid="entity-detail-conflict"]')).toBeNull();
  });

  it('AC#8 其它写入错误进错误摘要，不进入冲突区；原文不上界面（US-105 接替）', async () => {
    const note = await stored({ title: 'X' });
    const rendered = await renderEdit(note);
    vi.spyOn(rx.entityManager, 'save').mockRejectedValueOnce(new Error('没有写权限'));

    type(rendered, 'title', 'Y');
    formSave(rendered.container).click();

    await eventually(rendered.fixture, () =>
      expect(errorsText(rendered.container)).toBe('保存失败，请重试；若仍失败，请联系管理员。已填写内容已保留。')
    );
    expect(rendered.container.querySelector('[data-testid="entity-detail-conflict"]')).toBeNull();
  });

  it('AC#9 冲突区可键盘操作：焦点移到第一个待选字段，每组读出字段名与三个值的标签；英文词条齐全', async () => {
    const runtime = new I18n({
      locale: 'en',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });
    const note = await stored({ title: 'X' });
    const rendered = await renderEdit(note, runtime);
    await fake.otherTabWrites(NOTE, note.id, { title: 'Y1' });
    type(rendered, 'title', 'Y2');
    buttonNamed(rendered.container, 'Save').click();

    await eventually(rendered.fixture, () => expect(conflictField(rendered.container, 'title')).toBeTruthy());
    const group = conflictField(rendered.container, 'title');
    await eventually(rendered.fixture, () =>
      expect(document.activeElement).toBe(byTestId(group, 'entity-detail-conflict-keep-current'))
    );
    expect(group.querySelector('legend')?.textContent?.trim()).toBe('标题');
    expect([...group.querySelectorAll('dt')].map(term => term.textContent?.trim())).toEqual([
      'Original',
      'Current',
      'Mine'
    ]);
    expect([...group.querySelectorAll('label')].map(label => label.textContent?.trim())).toEqual([
      'Keep current value',
      'Use my change'
    ]);
    expect(rendered.container.querySelector('[data-testid="entity-detail-conflict"] p')?.textContent?.trim()).toBe(
      'This record changed while you were editing. Choose a value for each field, then save.'
    );
    runtime.destroy();
  });
});
