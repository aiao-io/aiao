/**
 * EntityDetail 写入冲突（US-547）—— 真实组件 + 真实 AiaoRx 写入口。
 *
 * 库是内存适配器，写入前置条件能力由 {@link enableFakeWritePreconditions} 装上：预期分支是一枚可切换的令牌，
 * 记录基线交给能力插件真实的判据在内存表上判。「另一个标签页」直接改内存表里的那一行。
 * 用例名与断言与 Angular / Vue 两端逐条相同。
 */
import { AiaoRx, Entity, EntityBase, getEntityMetadata, PropertyType, type EntityType } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { I18nProvider } from '@aiao/rx-i18n-react';
import type { FormFieldConfig } from '@aiao/rx-model';
import { modelEnMessages, modelMessages } from '@aiao/rx-model';
import { AiaoRxProvider } from '@aiao/rx-react';
import { fireEvent, render, waitFor, within } from '@testing-library/react';
import type { JSX } from 'react';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityDetail } from '../../entity-detail/entity-detail';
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

describe('EntityDetail 写入冲突（US-547）', () => {
  let rx: AiaoRx;
  let fake: FakeWritePreconditions;

  // 实体类只能绑定一个 AiaoRx 实例：整个文件共用一个库，用例之间清业务数据
  beforeAll(async () => {
    rx = createInMemoryAiaoRx([ConflictNote as unknown as EntityType]);
    await rx.connect(IN_MEMORY_ADAPTER_NAME);
  });

  afterAll(async () => {
    await rx.destroy();
  });

  beforeEach(async () => {
    ((await firstValueFrom(rx.localAdapter$)) as unknown as InMemoryAiaoRxAdapter).resetData();
    fake = enableFakeWritePreconditions(rx);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const stored = async (values: Partial<ConflictNote>): Promise<ConflictNote> => {
    const note = rx.entityManager.instantiate(ConflictNote as unknown as EntityType, {
      title: 'X',
      body: null,
      count: null,
      ...values
    }) as unknown as ConflictNote;
    await rx.entityManager.save(note as never);
    return note;
  };

  const renderEdit = async (note: ConflictNote, wrap: (node: JSX.Element) => JSX.Element = node => node) => {
    const closed = vi.fn();
    const view = render(
      wrap(
        <AiaoRxProvider db={rx}>
          <EntityDetail
            entityId={note.id}
            formFields={FIELDS}
            formMode='edit'
            metadata={getEntityMetadata(ConflictNote)}
            onFormSubmitted={closed}
          />
        </AiaoRxProvider>
      )
    );
    await waitFor(() => expect(input(view.container, 'title').value).toBe(note.title));
    return { ...view, submitted: closed };
  };

  const input = (container: HTMLElement, field: string): HTMLInputElement =>
    container.querySelector(`[data-field="${field}"] input`) as HTMLInputElement;

  const type = (container: HTMLElement, field: string, value: string): void => {
    fireEvent.change(input(container, field), { target: { value } });
  };

  const formSave = (container: HTMLElement): HTMLButtonElement =>
    [...container.querySelectorAll('button')].find(
      button => button.textContent?.trim() === '保存'
    ) as HTMLButtonElement;

  const conflictField = (container: HTMLElement, field: string): HTMLElement =>
    container.querySelector(`[data-testid="entity-detail-conflict"] [data-field="${field}"]`) as HTMLElement;

  const valuesOf = (fieldset: HTMLElement) => ({
    original: within(fieldset).getByTestId('entity-detail-conflict-original').textContent,
    current: within(fieldset).getByTestId('entity-detail-conflict-current').textContent,
    mine: within(fieldset).getByTestId('entity-detail-conflict-mine').textContent
  });

  it('AC#1 同字段被另一个标签页先保存：保存被拒，输入还在，冲突区并排原值、当前值与我的修改', async () => {
    const note = await stored({ title: 'X' });
    const { container, submitted } = await renderEdit(note);
    await fake.otherTabWrites(ConflictNote as unknown as EntityType, note.id, { title: 'Y1' });

    type(container, 'title', 'Y2');
    fireEvent.click(formSave(container));

    await waitFor(() => expect(conflictField(container, 'title')).toBeTruthy());
    expect(valuesOf(conflictField(container, 'title'))).toEqual({ original: 'X', current: 'Y1', mine: 'Y2' });
    expect(input(container, 'title').value, '被拒之后输入没了').toBe('Y2');
    expect(container.querySelector('[data-testid="entity-detail-errors"]'), '冲突被当成了原始错误').toBeNull();
    expect(submitted).not.toHaveBeenCalled();
    expect((await fake.rowOf(ConflictNote as unknown as EntityType, note.id))?.['title']).toBe('Y1');
  });

  it('AC#2 选「使用我的修改」后保存成功；选「保留当前值」后该字段保持当前值，其余修改照常保存', async () => {
    for (const [choice, expected] of [
      ['entity-detail-conflict-use-mine', 'Y2'],
      ['entity-detail-conflict-keep-current', 'Y1']
    ] as const) {
      const note = await stored({ title: 'X', body: null });
      const view = await renderEdit(note);
      await fake.otherTabWrites(ConflictNote as unknown as EntityType, note.id, { title: 'Y1' });
      type(view.container, 'title', 'Y2');
      type(view.container, 'body', '甲写的正文');
      fireEvent.click(formSave(view.container));
      await waitFor(() => expect(conflictField(view.container, 'title')).toBeTruthy());

      fireEvent.click(within(conflictField(view.container, 'title')).getByTestId(choice));
      fireEvent.click(formSave(view.container));

      await waitFor(() => expect(view.submitted).toHaveBeenCalledTimes(1));
      const row = await fake.rowOf(ConflictNote as unknown as EntityType, note.id);
      expect(row?.['title']).toBe(expected);
      expect(row?.['body']).toBe('甲写的正文');
      // 表单还开着：显示落库的值，没有把放弃的输入填回去
      await waitFor(() => expect(input(view.container, 'title').value).toBe(expected));
      view.unmount();
    }
  });

  it('AC#3 两个字段冲突只选了一个：保存不可用并指出还有字段待选；都选定后可用', async () => {
    const note = await stored({ title: 'X', count: 1 });
    const { container } = await renderEdit(note);
    await fake.otherTabWrites(ConflictNote as unknown as EntityType, note.id, { title: 'Y1', count: 2 });
    type(container, 'title', 'Y2');
    type(container, 'count', '3');
    fireEvent.click(formSave(container));
    await waitFor(() => expect(conflictField(container, 'count')).toBeTruthy());

    fireEvent.click(within(conflictField(container, 'title')).getByTestId('entity-detail-conflict-use-mine'));

    expect(formSave(container).disabled).toBe(true);
    expect(container.querySelector('[data-testid="entity-detail-conflict-pending"]')?.textContent).toBe(
      '还有 1 个字段待选'
    );
    expect(
      (
        within(conflictField(container, 'count')).getByTestId('entity-detail-conflict-use-mine') as HTMLElement
      ).getAttribute('aria-checked')
    ).toBe('false');
    fireEvent.click(within(conflictField(container, 'count')).getByTestId('entity-detail-conflict-keep-current'));
    expect(formSave(container).disabled).toBe(false);
    expect(container.querySelector('[data-testid="entity-detail-conflict-pending"]')).toBeNull();
  });

  it('AC#4 选定之后记录又被改：再次被拒，显示新的当前值，输入与已有选择不丢', async () => {
    const note = await stored({ title: 'X' });
    const { container } = await renderEdit(note);
    await fake.otherTabWrites(ConflictNote as unknown as EntityType, note.id, { title: 'Y1' });
    type(container, 'title', 'Y2');
    fireEvent.click(formSave(container));
    await waitFor(() => expect(conflictField(container, 'title')).toBeTruthy());
    fireEvent.click(within(conflictField(container, 'title')).getByTestId('entity-detail-conflict-use-mine'));

    await fake.otherTabWrites(ConflictNote as unknown as EntityType, note.id, { title: 'Y3' });
    fireEvent.click(formSave(container));

    await waitFor(() => expect(valuesOf(conflictField(container, 'title')).current).toBe('Y3'));
    expect(valuesOf(conflictField(container, 'title')).mine).toBe('Y2');
    expect(
      (
        within(conflictField(container, 'title')).getByTestId('entity-detail-conflict-use-mine') as HTMLElement
      ).getAttribute('aria-checked')
    ).toBe('true');
    expect(input(container, 'title').value).toBe('Y2');
    expect((await fake.rowOf(ConflictNote as unknown as EntityType, note.id))?.['title']).toBe('Y3');
  });

  it('AC#5 另一个标签页改的是别的字段：保存成功，不出现冲突区，两处修改都在', async () => {
    const note = await stored({ title: 'X', body: null });
    const { container, submitted } = await renderEdit(note);
    await fake.otherTabWrites(ConflictNote as unknown as EntityType, note.id, { body: '乙写的' });

    type(container, 'title', '甲写的');
    fireEvent.click(formSave(container));

    await waitFor(() => expect(submitted).toHaveBeenCalledTimes(1));
    expect(container.querySelector('[data-testid="entity-detail-conflict"]')).toBeNull();
    const row = await fake.rowOf(ConflictNote as unknown as EntityType, note.id);
    expect(row).toMatchObject({ title: '甲写的', body: '乙写的' });
  });

  it('AC#6 表单打开期间库换了分支（编辑）：被拒，写明预期与此刻的分支，不出现冲突区，什么都没写', async () => {
    const note = await stored({ title: 'X' });
    const { container, submitted } = await renderEdit(note);
    fake.switchBranch('feature-b');

    type(container, 'title', '换分支之后保存的');
    fireEvent.click(formSave(container));

    await waitFor(() =>
      expect(container.querySelector('[data-testid="entity-detail-errors"]')?.textContent).toBe(
        '保存失败：提交时预期的分支是 main，此刻所在的分支是 feature-b，输入已保留'
      )
    );
    expect(container.querySelector('[data-testid="entity-detail-conflict"]')).toBeNull();
    expect(input(container, 'title').value).toBe('换分支之后保存的');
    expect(submitted).not.toHaveBeenCalled();
    expect((await fake.rowOf(ConflictNote as unknown as EntityType, note.id))?.['title']).toBe('X');
  });

  it('AC#6 表单打开期间库换了分支（新建）：被拒，写明原因，草稿没有落库', async () => {
    const created = vi.fn();
    const view = render(
      <AiaoRxProvider db={rx}>
        <EntityDetail
          formData={{}}
          formFields={FIELDS}
          formMode='create'
          metadata={getEntityMetadata(ConflictNote)}
          onFormCreated={created}
        />
      </AiaoRxProvider>
    );
    await waitFor(() => expect(input(view.container, 'title')).toBeTruthy());
    type(view.container, 'title', '新建的');
    fake.switchBranch('feature-b');

    fireEvent.click(view.container.querySelector('[data-detail-save="true"]') as HTMLButtonElement);

    await waitFor(() =>
      expect(view.container.querySelector('[data-testid="entity-detail-errors"]')?.textContent).toContain(
        '此刻所在的分支是 feature-b'
      )
    );
    expect(created).not.toHaveBeenCalled();
    expect(input(view.container, 'title').value).toBe('新建的');
  });

  it('AC#7 甲 → 乙 → 甲：被拒，写明分支在此期间被切换过，不进入冲突选择', async () => {
    const note = await stored({ title: 'X' });
    const { container } = await renderEdit(note);
    fake.switchAwayAndBack();

    type(container, 'title', '切回来之后保存的');
    fireEvent.click(formSave(container));

    await waitFor(() =>
      expect(container.querySelector('[data-testid="entity-detail-errors"]')?.textContent).toBe(
        '保存失败：分支 main 在编辑期间被切换过，不能安全保存，输入已保留'
      )
    );
    expect(container.querySelector('[data-testid="entity-detail-conflict"]')).toBeNull();
  });

  it('AC#8 其它写入错误进错误摘要，不进入冲突区；原文不上界面（US-105 接替）', async () => {
    const note = await stored({ title: 'X' });
    const { container } = await renderEdit(note);
    vi.spyOn(rx.entityManager, 'save').mockRejectedValueOnce(new Error('没有写权限'));

    type(container, 'title', 'Y');
    fireEvent.click(formSave(container));

    await waitFor(() =>
      expect(container.querySelector('[data-testid="entity-detail-errors"]')?.textContent).toBe(
        '保存失败，请重试；若仍失败，请联系管理员。已填写内容已保留。'
      )
    );
    expect(container.querySelector('[data-testid="entity-detail-conflict"]')).toBeNull();
  });

  it('AC#9 冲突区可键盘操作：焦点移到第一个待选字段，每组读出字段名与三个值的标签；英文词条齐全', async () => {
    const runtime = new I18n({
      locale: 'en',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });
    const note = await stored({ title: 'X' });
    const { container } = await renderEdit(note, node => <I18nProvider value={runtime}>{node}</I18nProvider>);
    await fake.otherTabWrites(ConflictNote as unknown as EntityType, note.id, { title: 'Y1' });
    type(container, 'title', 'Y2');
    fireEvent.click([...container.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Save')!);

    await waitFor(() => expect(conflictField(container, 'title')).toBeTruthy());
    const group = conflictField(container, 'title');
    await waitFor(() =>
      expect(document.activeElement).toBe(within(group).getByTestId('entity-detail-conflict-keep-current'))
    );
    expect(group.querySelector('legend')?.textContent).toBe('标题');
    expect([...group.querySelectorAll('dt')].map(term => term.textContent)).toEqual(['Original', 'Current', 'Mine']);
    // ui-sdk Radio 渲染为 button 且 label 内另有隐藏 input，用 role 查询唯一命中所选按钮
    expect(within(group).getByRole('radio', { name: 'Keep current value' })).toBeTruthy();
    expect(within(group).getByRole('radio', { name: 'Use my change' })).toBeTruthy();
    expect(container.querySelector('[data-testid="entity-detail-conflict"] p')?.textContent).toBe(
      'This record changed while you were editing. Choose a value for each field, then save.'
    );
    runtime.destroy();
  });
});
