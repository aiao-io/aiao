/**
 * EntityDetail —— **真实组件源码**（Angular `entity-detail.real.spec.ts` 的 React 移植）。
 *
 * 覆盖 create 模式草稿实体生命周期（内存草稿 → 校验拦截 → 保存才落库）、
 * DIALOG_DATA 语境（fixedFormData 只读合并、delegateSave、creationChain 循环创建阻断）、
 * 关系 tabs（buildDetailTabs / selectTab 校验 / buildFixedQuery）、
 * formSubmitted / formCancelled 输出。数据库走 {@link createInMemoryAiaoRx} 的真实
 * entityManager → Repository → 内存适配器链路。
 */
import { AiaoRx, Entity, EntityBase, getEntityMetadata, PropertyType, RelationKind, type EntityType } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { I18nProvider } from '@aiao/rx-i18n-react';
import type { EntityFormData, FormFieldConfig, FormValidationResult } from '@aiao/rx-model';
import { modelEnMessages, modelMessages } from '@aiao/rx-model';
import { AiaoRxProvider, useAiaoRxOptional } from '@aiao/rx-react';
import { Account, Contract, Invoice, Todo } from '@aiao/rx-test/entities';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { JSX } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from '../../dialog/dialog';
import { EntityDetail, type EntityDetailDialogData } from '../../entity-detail/entity-detail';
import { getListTablesIn } from '../testing/fake-vtable';
import { createInMemoryAiaoRx, IN_MEMORY_ADAPTER_NAME, InMemoryAiaoRxAdapter } from '../testing/in-memory-rx';

// entity-detail 模板按 tab 类型渲染 EntityList（其模块图里有实体表格 → VTable），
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

/**
 * 异步 rx source 用例专用实体：只注册进用例自建的库。
 * 同一实体类同时绑定两个可写库时 `new cls()` 无从选库，不能复用共享库里的实体。
 */
@Entity({
  name: 'AsyncDraftGroup',
  namespace: 'test',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'count', type: PropertyType.integer, default: 7 }
  ]
})
class AsyncDraftGroup extends EntityBase {
  declare title: string;
  declare count: number;
}

/** 与被测组件同读 useAiaoRxOptional：异步 source 的实例到货后才渲染标记。 */
function DbReadyMarker(): JSX.Element | null {
  return useAiaoRxOptional() ? <span data-db-ready='true' /> : null;
}

const FLUSH = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

describe('EntityDetail（真实组件）', () => {
  it('详情打开后切语言更新实体和字段标签，保留未保存输入及当前输入控件', async () => {
    const runtime = new I18n({
      locale: 'zh-Hans',
      catalogs: [
        ...modelMessages,
        { locale: 'en', namespace: 'rx-model', messages: modelEnMessages },
        {
          locale: 'zh-Hans',
          namespace: 'rx-model',
          messages: {
            'entity.test.DetailGroup.displayName': '分组',
            'entity.test.DetailGroup.property.title': '标题'
          }
        },
        {
          locale: 'en',
          namespace: 'rx-model',
          messages: {
            'entity.test.DetailGroup.displayName': 'Groups',
            'entity.test.DetailGroup.property.title': 'Title'
          }
        }
      ]
    });
    const view = render(
      <I18nProvider value={runtime}>
        <EntityDetail
          metadata={getEntityMetadata(DetailGroup)}
          formFields={[{ field: 'title', displayName: '标题', type: 'string', required: true }]}
          formData={{ title: '' }}
          formMode='create'
          delegateSave
        />
      </I18nProvider>
    );
    const input = within(view.getByRole('group', { name: /^标题/ })).getByRole('textbox');
    fireEvent.click(view.getByRole('button', { name: '保存' }));
    expect(view.getAllByText('标题 是必填项').length).toBeGreaterThan(0);
    await act(() => runtime.setLocale('en'));
    expect(view.queryAllByText('标题 是必填项')).toHaveLength(0);
    expect(view.getAllByText('Title is required').length).toBeGreaterThan(0);
    fireEvent.change(input, { target: { value: '尚未保存的业务内容' } });
    const translatedInput = within(view.getByRole('group', { name: /^Title/ })).getByRole('textbox');
    expect(translatedInput).toBe(input);
    expect((translatedInput as HTMLInputElement).value).toBe('尚未保存的业务内容');
    await act(() => runtime.setLocale('zh-Hans'));
    expect(within(view.getByRole('group', { name: /^标题/ })).getByRole('textbox')).toBe(input);
    expect((input as HTMLInputElement).value).toBe('尚未保存的业务内容');
    view.unmount();
    runtime.destroy();
  });
  let rx: AiaoRx;
  let adapter: InMemoryAiaoRxAdapter;

  beforeAll(async () => {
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

  function renderWithDialog(data: EntityDetailDialogData) {
    const submitted: EntityFormData[] = [];
    const cancelled: unknown[] = [];
    const validationErrors: FormValidationResult[] = [];
    const utils = render(
      <Dialog open onClose={() => undefined} width='720px' height='80vh'>
        <AiaoRxProvider db={rx}>
          <EntityDetail
            {...data}
            onFormSubmitted={e => submitted.push(e)}
            onFormCancelled={() => cancelled.push(null)}
            onValidationErrors={e => validationErrors.push(e)}
          />
        </AiaoRxProvider>
      </Dialog>
    );
    // Dialog 经 portal 渲染进 document.body；面板即测试容器
    const pane = document.querySelector('.rx-dialog-pane') as HTMLDivElement;
    return { ...utils, container: pane, submitted, cancelled, validationErrors };
  }

  function renderWithRouteInputs(namespace: string, name: string, entityId: string) {
    return render(
      <AiaoRxProvider db={rx}>
        <EntityDetail namespace={namespace} name={name} entityId={entityId} />
      </AiaoRxProvider>
    );
  }

  const repoOf = () => rx.entityManager.getRepository(DetailGroup as unknown as EntityType);

  /** 查询当前落库行。 */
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
    const { container } = renderWithDialog(dialogData());

    expect(container.textContent).toContain('新建DetailGroup');
    // 草稿尚未保存：仓库里查不到
    expect(await findAll()).toHaveLength(0);
  });

  it('校验失败阻止保存：输出 validationErrors、草稿保留、不落库', async () => {
    const { container, validationErrors } = renderWithDialog(dialogData());

    fireEvent.click(container.querySelector('[data-detail-save="true"]') as HTMLElement);

    expect(validationErrors).toHaveLength(1);
    expect(validationErrors[0].valid).toBe(false);
    expect(validationErrors[0].errors[0]).toMatchObject({ field: 'title' });

    await FLUSH();
    expect(await findAll()).toHaveLength(0);
    // 对话框未关闭（保存按钮仍在）
    expect(container.querySelector('[data-detail-save="true"]')).toBeTruthy();
  });

  it('字段校验反馈贴近输入框，修正一个字段时保留其他错误（US-104）', () => {
    const data = dialogData();
    const { container } = renderWithDialog({
      ...data,
      formFields: data.formFields!.map(field => ({ ...field, required: true })),
      formData: { title: '', count: null }
    });
    const title = container.querySelector<HTMLInputElement>('[data-field="title"] input')!;
    const count = container.querySelector<HTMLInputElement>('[data-field="count"] input')!;
    expect(title.hasAttribute('aria-invalid')).toBe(false);

    fireEvent.click(container.querySelector('[data-detail-save="true"]') as HTMLElement);

    for (const input of [title, count]) {
      const error = input.closest('fieldset')?.querySelector('[role="alert"]');
      expect(error?.textContent).toContain('是必填项');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.getAttribute('aria-describedby')).toBe(error?.id);
    }
    // 两项错误：字段旁各有提示，摘要列出同样两条（US-105 AC#5）
    const summary = container.querySelector('[data-testid="entity-detail-errors"]')!;
    expect(summary.querySelectorAll('button')).toHaveLength(2);

    fireEvent.change(title, { target: { value: '第一组' } });
    expect(title.closest('fieldset')?.querySelector('[role="alert"]')).toBeNull();
    expect(title.hasAttribute('aria-describedby')).toBe(false);
    expect(count.closest('fieldset')?.querySelector('[role="alert"]')?.textContent).toContain('是必填项');
  });

  it('保存失败在对话框内给出可读反馈（US-104）', async () => {
    const { container } = renderWithDialog(dialogData());

    fireEvent.change(container.querySelector('[data-field="title"] input') as HTMLInputElement, {
      target: { value: '落不进去' }
    });
    vi.spyOn(repoOf(), 'create').mockRejectedValueOnce(new Error('写入被拒'));
    fireEvent.click(container.querySelector('[data-detail-save="true"]') as HTMLElement);

    await waitFor(() => {
      const panel = container.querySelector('[data-testid="entity-detail-errors"]');
      expect(panel?.textContent).toBe('保存失败，请重试；若仍失败，请联系管理员。已填写内容已保留。');
    });
    // 对话框未关闭
    expect(container.querySelector('[data-detail-save="true"]')).toBeTruthy();
  });

  it('保存失败后切语言更新整句提示，引擎错误原文不上界面', async () => {
    const runtime = new I18n({
      locale: 'zh-Hans',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });
    const view = render(
      <I18nProvider value={runtime}>
        <AiaoRxProvider db={rx}>
          <EntityDetail {...dialogData({ formData: { title: '落不进去', count: 0 } })} />
        </AiaoRxProvider>
      </I18nProvider>
    );
    vi.spyOn(repoOf(), 'create').mockRejectedValueOnce(new Error('写入被拒'));
    fireEvent.click(view.getByRole('button', { name: '保存' }));
    // ui-sdk 会在 body 注入 role="alert" 的读屏播报容器，错误区须按 testid 定位
    await waitFor(() =>
      expect(view.getByTestId('entity-detail-errors').textContent).toBe(
        '保存失败，请重试；若仍失败，请联系管理员。已填写内容已保留。'
      )
    );
    await act(() => runtime.setLocale('en'));
    expect(view.getByTestId('entity-detail-errors').textContent).toContain('Save failed. Try again.');
    expect(view.getByTestId('entity-detail-errors').textContent).not.toContain('写入被拒');
    view.unmount();
    runtime.destroy();
  });

  it('补齐必填后保存才落库：草稿清空', async () => {
    const { container } = renderWithDialog(dialogData());

    fireEvent.change(container.querySelector('[data-field="title"] input') as HTMLInputElement, {
      target: { value: '第一组' }
    });
    fireEvent.click(container.querySelector('[data-detail-save="true"]') as HTMLElement);

    await waitFor(async () => {
      const rows = await findAll();
      expect(rows).toHaveLength(1);
      expect((rows[0] as Record<string, unknown>)['title']).toBe('第一组');
    });
  });

  it.each([
    ['Promise', (db: AiaoRx) => Promise.resolve(db)],
    ['工厂', (db: AiaoRx) => () => db]
  ] as const)(
    '异步 rx source（%s）首帧未就绪：到货后补建草稿，保存落库而非退化为 emit-only',
    async (_kind, toSource) => {
      const asyncDb = createInMemoryAiaoRx([AsyncDraftGroup as unknown as EntityType]);
      await asyncDb.connect(IN_MEMORY_ADAPTER_NAME);
      const submitted: EntityFormData[] = [];
      const closed: unknown[] = [];
      const utils = render(
        <AiaoRxProvider db={toSource(asyncDb)}>
          <DbReadyMarker />
          <Dialog open onClose={result => closed.push(result)} width='720px' height='80vh'>
            <EntityDetail
              metadata={getEntityMetadata(AsyncDraftGroup)}
              formFields={
                [
                  { field: 'title', displayName: '标题', type: 'string', required: true },
                  { field: 'count', displayName: '数量', type: 'integer' }
                ] as FormFieldConfig[]
              }
              formData={{ title: '' }}
              formMode='create'
              onFormSubmitted={e => submitted.push(e)}
            />
          </Dialog>
        </AiaoRxProvider>
      );
      try {
        await waitFor(() => {
          expect(document.querySelector('[data-db-ready="true"]')).toBeTruthy();
        });
        await act(FLUSH);

        const pane = document.querySelector('.rx-dialog-pane') as HTMLDivElement;
        fireEvent.change(pane.querySelector('[data-field="title"] input') as HTMLInputElement, {
          target: { value: '异步就绪' }
        });
        fireEvent.click(pane.querySelector('[data-detail-save="true"]') as HTMLElement);

        expect(submitted).toEqual([]);
        await waitFor(() => {
          expect(closed).toEqual(['saved']);
        });
        const seen: Array<Array<Record<string, unknown>>> = [];
        const subscription = asyncDb.entityManager
          .getRepository(AsyncDraftGroup as unknown as EntityType)
          .find({ where: { combinator: 'and', rules: [] } } as never)
          .subscribe(rows => seen.push(rows as Array<Record<string, unknown>>));
        await waitFor(() => {
          expect(seen.at(-1)?.map(row => [row['title'], row['count']])).toEqual([['异步就绪', 7]]);
        });
        subscription.unsubscribe();
      } finally {
        utils.unmount();
        await asyncDb.destroy();
      }
    }
  );

  /** 宿主改 props 的 create 草稿：rerenderWith 模拟宿主重新传入 props（对应 Angular 侧 setInput）。 */
  function renderDraftHost() {
    const submitted: EntityFormData[] = [];
    const closed: unknown[] = [];
    const element = (over: Partial<EntityDetailDialogData>) => (
      <Dialog open onClose={result => closed.push(result)} width='720px' height='80vh'>
        <AiaoRxProvider db={rx}>
          <EntityDetail {...dialogData(over)} onFormSubmitted={e => submitted.push(e)} />
        </AiaoRxProvider>
      </Dialog>
    );
    const utils = render(element({}));
    const pane = (): HTMLDivElement => document.querySelector('.rx-dialog-pane') as HTMLDivElement;
    const fill = (field: string, value: string): void => {
      fireEvent.change(pane().querySelector(`[data-field="${field}"] input`) as HTMLInputElement, {
        target: { value }
      });
    };
    const save = (): void => {
      fireEvent.click(pane().querySelector('[data-detail-save="true"]') as HTMLElement);
    };
    return {
      submitted,
      closed,
      fill,
      save,
      rerenderWith: (over: Partial<EntityDetailDialogData>) => utils.rerender(element(over))
    };
  }

  it('保存后宿主改动非触发 props（formData）不会静默再建草稿', async () => {
    const host = renderDraftHost();
    host.fill('title', '已保存');
    host.save();
    await waitFor(() => {
      expect(host.closed).toEqual(['saved']);
    });

    host.rerenderWith({ formData: { title: '', count: 9 } });
    host.save();

    // 没有草稿：走 emit-only，不再落库
    expect(host.submitted).toHaveLength(1);
    expect(await findAll()).toHaveLength(1);
  });

  it('草稿触发源与 Angular effect / Vue watch 一致：保存前改过 formData，保存后切 metadata 仍按新实体重建草稿', async () => {
    const host = renderDraftHost();
    // 草稿存续期间改一个非触发 props：不得重建，也不得丢掉触发源
    host.rerenderWith({ formData: { title: '', count: 1 } });
    host.fill('title', '第一条');
    host.save();
    await waitFor(() => {
      expect(host.closed).toEqual(['saved']);
    });

    host.rerenderWith({
      metadata: getEntityMetadata(DetailChild),
      formFields: [{ field: 'label', displayName: '标签', type: 'string' }] as FormFieldConfig[],
      formData: { label: '' }
    });
    host.fill('label', '子项一');
    host.save();

    await waitFor(() => {
      expect(host.closed).toEqual(['saved', 'saved']);
    });
    expect(host.submitted).toEqual([]);
  });

  it('delegateSave 不建草稿，保存时 emit formSubmitted', () => {
    const { container, submitted } = renderWithDialog(dialogData({ delegateSave: true }));

    fireEvent.change(container.querySelector('[data-field="title"] input') as HTMLInputElement, {
      target: { value: '委托' }
    });
    fireEvent.click(container.querySelector('[data-detail-save="true"]') as HTMLElement);

    // delegate 路径无草稿实体，draftFormData 只含用户输入过的字段
    expect(submitted).toEqual([{ title: '委托' }]);
  });

  it('fixedFormData 合并进草稿与提交数据，且对应字段只读', () => {
    const { container } = renderWithDialog(dialogData({ fixedFormData: { count: 42 } }));

    // fixed 字段强制 readonly：只读展示框显示固定值
    const countInput = container.querySelector('[data-field="count"] input');
    expect(countInput).toBeNull(); // 只读字段渲染 .input-ghost 而非输入控件
    const ghosts = [...container.querySelectorAll('.input-ghost')];
    expect(ghosts.map(g => g.textContent).some(t => t?.includes('42'))).toBe(true);
  });

  it('取消清理草稿缓存并 emit formCancelled', () => {
    const { container, cancelled } = renderWithDialog(dialogData());

    fireEvent.click(container.querySelector('[data-detail-cancel="true"]') as HTMLElement);

    expect(cancelled).toHaveLength(1);
  });

  it('关系 tabs：基本信息 + 一对多表 tab，切 tab 前校验草稿', () => {
    const { container, validationErrors } = renderWithDialog(dialogData());

    const tabs = [...container.querySelectorAll('[role="tab"]')];
    expect(tabs.map(t => t.getAttribute('aria-label'))).toEqual(['基本信息', '子项']);

    // 草稿无效 → 切 tab 被拦截
    fireEvent.click(tabs[1]);
    expect(validationErrors).toHaveLength(1);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');

    // 补齐后放行
    fireEvent.change(container.querySelector('[data-field="title"] input') as HTMLInputElement, {
      target: { value: 'X' }
    });
    fireEvent.click(container.querySelectorAll('[role="tab"]')[1]);
    expect(container.querySelectorAll('[role="tab"]')[1].getAttribute('aria-selected')).toBe('true');
  });

  it('页签提供可见文字、选中状态和关联面板', () => {
    const { container } = renderWithDialog(dialogData());

    const tabs = [...container.querySelectorAll('[role="tab"]')];
    expect(tabs.map(tab => tab.textContent?.trim())).toEqual(['基本信息', '子项']);
    expect(tabs.map(tab => tab.getAttribute('aria-selected'))).toEqual(['true', 'false']);
  });

  it('creationChain 阻断循环创建：链上实体不再出表 tab', () => {
    const { container } = renderWithDialog(dialogData({ creationChain: ['test:DetailGroup', 'test:DetailChild'] }));

    // 子实体已在链上 → 对应表 tab 被过滤
    const tabs = [...container.querySelectorAll('[role="tab"]')];
    expect(tabs.map(t => t.getAttribute('aria-label'))).toEqual(['基本信息']);
  });

  it('edit 模式（entityId 路由输入）从仓库加载实体作为表单数据', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '已存在', count: 7 });
    await inst.save();

    const { container } = renderWithRouteInputs('test', 'DetailGroup', inst.id);
    await waitFor(() => {
      expect((container.querySelector('[data-field="title"] input') as HTMLInputElement).value).toBe('已存在');
    });
    // 路由输入模式同样渲染编辑表单（基本信息 tab）
    expect(container.querySelector('[role="tab"]')).toBeTruthy();
  });

  it('edit 模式校验失败在输入框旁给出反馈（US-104 AC#2）', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '旧标题' });
    await inst.save();

    const utils = render(
      <AiaoRxProvider db={rx}>
        <EntityDetail namespace='test' name='DetailGroup' entityId={inst.id} />
      </AiaoRxProvider>
    );
    await waitFor(() => {
      expect((utils.container.querySelector('[data-field="title"] input') as HTMLInputElement).value).toBe('旧标题');
    });

    // 清空必填标题后保存：edit 模式同样显示字段错误，不落库、对话框保持打开
    fireEvent.change(utils.container.querySelector('[data-field="title"] input') as HTMLInputElement, {
      target: { value: '' }
    });
    fireEvent.click([...utils.container.querySelectorAll('button')].find(b => b.textContent?.trim() === '保存')!);

    await waitFor(() => {
      const error = utils.container.querySelector('[data-field="title"] [role="alert"]');
      expect(error?.textContent).toContain('是必填项');
    });
  });

  it('edit 模式内部保存：formSubmitted 变更落库并 emit（保存成功后）', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '旧标题' });
    await inst.save();

    const submitted: EntityFormData[] = [];
    const utils = render(
      <AiaoRxProvider db={rx}>
        <EntityDetail
          namespace='test'
          name='DetailGroup'
          entityId={inst.id}
          onFormSubmitted={data => submitted.push(data)}
        />
      </AiaoRxProvider>
    );
    await waitFor(() => {
      expect((utils.container.querySelector('[data-field="title"] input') as HTMLInputElement).value).toBe('旧标题');
    });

    fireEvent.change(utils.container.querySelector('[data-field="title"] input') as HTMLInputElement, {
      target: { value: '新标题' }
    });
    fireEvent.click([...utils.container.querySelectorAll('button')].find(b => b.textContent?.trim() === '保存')!);

    await waitFor(async () => {
      expect(((await findAll())[0] as Record<string, unknown>)['title']).toBe('新标题');
    });
    // 编辑模式表单含系统字段（buildFormFields 'edit'）；count 未初始化 → 表单为 null
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({ title: '新标题' });
  });

  it('edit 对话框模式（entityId）从仓库加载实例作为表单数据', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '弹窗编辑', count: 3 });
    await inst.save();

    const { container } = renderWithDialog(dialogData({ formMode: 'edit', entityId: inst.id }));
    await waitFor(() => {
      expect((container.querySelector('[data-field="title"] input') as HTMLInputElement).value).toBe('弹窗编辑');
      expect((container.querySelector('[data-field="count"] input') as HTMLInputElement).value).toBe('3');
    });
  });

  it('edit 对话框模式内部保存：先通知 onFormSubmitted 再关闭，与 Angular / Vue 同序', async () => {
    const inst = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '待编辑', count: 1 });
    await inst.save();
    const submitted: EntityFormData[] = [];
    const deliveredAtClose: number[] = [];
    render(
      <Dialog open onClose={() => deliveredAtClose.push(submitted.length)} width='720px' height='80vh'>
        <AiaoRxProvider db={rx}>
          <EntityDetail
            {...dialogData({ formMode: 'edit', entityId: inst.id })}
            onFormSubmitted={e => submitted.push(e)}
          />
        </AiaoRxProvider>
      </Dialog>
    );
    const pane = document.querySelector('.rx-dialog-pane') as HTMLDivElement;
    await waitFor(() => {
      expect((pane.querySelector('[data-field="title"] input') as HTMLInputElement).value).toBe('待编辑');
    });
    fireEvent.change(pane.querySelector('[data-field="title"] input') as HTMLInputElement, {
      target: { value: '已编辑' }
    });
    fireEvent.click([...pane.querySelectorAll('button')].find(b => b.textContent?.trim() === '保存')!);
    await waitFor(() => expect(deliveredAtClose).toHaveLength(1));
    expect(deliveredAtClose).toEqual([1]);
  });

  it('edit 模式无实例（无 entityId）时 formSubmitted 直接透传，不落库', async () => {
    const { container, submitted } = renderWithDialog(dialogData({ formMode: 'edit' }));

    fireEvent.change(container.querySelector('[data-field="title"] input') as HTMLInputElement, {
      target: { value: '纯数据' }
    });
    fireEvent.click([...container.querySelectorAll('button')].find(b => b.textContent?.trim() === '保存')!);

    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({ title: '纯数据', count: 0 });
    await FLUSH();
    expect(await findAll()).toHaveLength(0);
  });

  it('关系 tab 渲染内嵌 EntityList（fixedQuery 外键过滤 + 级联新增通道）', () => {
    const { container } = renderWithDialog(dialogData({ formMode: 'edit', formData: { title: 'x', count: 0 } }));

    const tabs = [...container.querySelectorAll('[role="tab"]')];
    expect(tabs.map(t => t.getAttribute('aria-label'))).toContain('子项');

    // 关系 tab 内容存在（hidden 但渲染在 DOM 中）
    expect(container.querySelector('.rx-entity-list')).toBeTruthy();
  });

  it('US-027 AC#15 关系 tab 内嵌列表与独立列表同一派生：发票行只读可删，合同行可编辑不可删', async () => {
    const account = new Account({ name: 'acme' });
    await account.save();
    const invoice = new Invoice({ title: 'inv-1', accountId: account.id });
    const contract = new Contract({ title: 'ct-1', accountId: account.id });
    await invoice.save();
    await contract.save();

    const { container } = renderWithRouteInputs('public', 'Account', account.id);
    const panelOf = (label: string): Element => {
      const tab = [...container.querySelectorAll('[role="tab"]')].find(t => t.getAttribute('aria-label') === label);
      // 使用 ARIA 关联查找面板，布局可以独立调整。
      const panel = document.getElementById(tab?.getAttribute('aria-controls') ?? '');
      if (!panel) throw new Error(`没有「${label}」关系 tab`);
      return panel;
    };
    const tableOf = (label: string) => {
      const [table] = getListTablesIn(panelOf(label));
      if (!table) throw new Error(`「${label}」关系 tab 里没有列表`);
      return table;
    };
    const actionIconNames = (label: string): string[] => {
      const table = tableOf(label);
      const col = table.columns.findIndex(c => c['field'] === 'actions') + 1;
      const column = table.columns[col - 1] as unknown as { icon: (args: unknown) => Array<{ name: string }> };
      return [...new Set(column.icon({ table, col, row: 1 }).map(i => i.name))];
    };
    await waitFor(() => {
      expect(tableOf('发票').records).toHaveLength(1);
      expect(tableOf('合同').records).toHaveLength(1);
    });

    expect(tableOf('发票').records.map(r => [r['id'], r['_readonly']])).toEqual([[invoice.id, true]]);
    expect(actionIconNames('发票')).toEqual(['view-action', 'delete-action']);
    expect(tableOf('合同').records.map(r => [r['id'], r['_readonly']])).toEqual([[contract.id, undefined]]);
    expect(actionIconNames('合同')).toEqual(['view-action']);
  });

  describe('onDirtyChange：表单与关系页签的未保存输入', () => {
    /** 在对话框里挂载带 onDirtyChange 的详情，按顺序记下每次通知。 */
    function renderDirtyDetail(data: EntityDetailDialogData) {
      const reports: boolean[] = [];
      const utils = render(
        <Dialog open onClose={() => undefined} width='720px' height='80vh'>
          <AiaoRxProvider db={rx}>
            <EntityDetail {...data} onDirtyChange={dirty => reports.push(dirty)} />
          </AiaoRxProvider>
        </Dialog>
      );
      const pane = document.querySelector('.rx-dialog-pane') as HTMLDivElement;
      return { ...utils, container: pane, reports };
    }
    const panes = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.rx-dialog-pane')];
    const buttonIn = (root: Element, text: string): HTMLElement =>
      [...root.querySelectorAll<HTMLElement>('button')].find(button => button.textContent?.trim() === text)!;
    /** 点关系页签里嵌套列表的「+ 新增」，等嵌套的新增对话框打开，返回它的面板。 */
    async function openNestedCreate(container: HTMLElement): Promise<HTMLElement> {
      fireEvent.click(buttonIn(container.querySelector('.rx-entity-list')!, '+ 新增'));
      await waitFor(() => expect(panes()[1]?.querySelector('[data-field="label"] input')).toBeTruthy());
      return panes()[1]!;
    }

    it('表单输入报 true、改回原值报 false；取消时回到 false', () => {
      const { container, reports } = renderDirtyDetail(dialogData());
      const title = container.querySelector('[data-field="title"] input') as HTMLInputElement;

      fireEvent.change(title, { target: { value: '甲' } });
      fireEvent.change(title, { target: { value: '' } });
      fireEvent.change(title, { target: { value: '乙' } });
      expect(reports).toEqual([true, false, true]);

      fireEvent.click(container.querySelector('[data-detail-cancel="true"]') as HTMLElement);
      expect(reports).toEqual([true, false, true, false]);
    });

    it('把输入交给宿主（delegateSave 的保存）即回到 false', () => {
      const { container, reports } = renderDirtyDetail(dialogData({ delegateSave: true }));
      fireEvent.change(container.querySelector('[data-field="title"] input') as HTMLInputElement, {
        target: { value: '委托' }
      });
      fireEvent.click(container.querySelector('[data-detail-save="true"]') as HTMLElement);
      expect(reports).toEqual([true, false]);
    });

    it('关系页签里嵌套列表的新增对话框有输入：汇总进详情，取消嵌套对话框后回到 false', async () => {
      const { container, reports } = renderDirtyDetail(
        dialogData({ formMode: 'edit', formData: { title: 'x', count: 0 } })
      );
      const nested = await openNestedCreate(container);

      fireEvent.change(nested.querySelector('[data-field="label"] input') as HTMLInputElement, {
        target: { value: '子项输入' }
      });
      expect(reports).toEqual([true]);

      fireEvent.click(nested.querySelector('[data-detail-cancel="true"]') as HTMLElement);
      await waitFor(() => expect(panes()).toHaveLength(1));
      expect(reports).toEqual([true, false]);
    });

    it('create 模式：级联新增进本地草稿的子记录随父实体保存，父实体保存之前仍算未保存', async () => {
      const { container, reports } = renderDirtyDetail(dialogData());
      const title = container.querySelector('[data-field="title"] input') as HTMLInputElement;
      fireEvent.change(title, { target: { value: '父' } });
      fireEvent.click(container.querySelectorAll('[role="tab"]')[1]!);
      const nested = await openNestedCreate(container);
      fireEvent.change(nested.querySelector('[data-field="label"] input') as HTMLInputElement, {
        target: { value: '草稿子项' }
      });
      fireEvent.click(nested.querySelector('[data-detail-save="true"]') as HTMLElement);
      await waitFor(() => expect(panes()).toHaveLength(1));

      // 父表单改回原值：字段不再偏离，子记录还在本地草稿里，仍是未保存内容
      fireEvent.change(title, { target: { value: '' } });
      expect(reports).toEqual([true]);

      fireEvent.click(container.querySelector('[data-detail-cancel="true"]') as HTMLElement);
      expect(reports).toEqual([true, false]);
    });

    it('编辑目标换了：旧记录上的输入随表单作废，回到 false', async () => {
      const first = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '记录一' });
      const second = rx.entityManager.instantiate(DetailGroup as unknown as EntityType, { title: '记录二' });
      await first.save();
      await second.save();
      const reports: boolean[] = [];
      const view = (id: string) => (
        <AiaoRxProvider db={rx}>
          <EntityDetail
            namespace='test'
            name='DetailGroup'
            entityId={id}
            onDirtyChange={dirty => reports.push(dirty)}
          />
        </AiaoRxProvider>
      );
      const utils = render(view(first.id));
      const title = (): HTMLInputElement =>
        utils.container.querySelector('[data-field="title"] input') as HTMLInputElement;
      await waitFor(() => expect(title().value).toBe('记录一'));
      fireEvent.change(title(), { target: { value: '记录一改' } });
      expect(reports).toEqual([true]);

      utils.rerender(view(second.id));
      await waitFor(() => expect(title().value).toBe('记录二'));
      expect(reports).toEqual([true, false]);
    });

    it('卸载时仍有未保存输入：补发一次 false', () => {
      const { container, reports, unmount } = renderDirtyDetail(dialogData());
      fireEvent.change(container.querySelector('[data-field="title"] input') as HTMLInputElement, {
        target: { value: '没保存' }
      });
      unmount();
      expect(reports).toEqual([true, false]);
    });
  });
});
