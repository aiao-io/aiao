/**
 * EntityList —— **真实组件源码**（Angular `entity-list.real.spec.ts` 的 React 移植）。
 *
 * 覆盖 namespace/name → useInfiniteScroll 无限滚动加载、行内编辑批量合并
 * （真实 VTable 事件 → onCellChanged → enqueue → entityManager.mutations）、
 * 撤销/重做（真实 @aiao/rx-plugin-history）、筛选弹层（QueryBuilder）、
 * 选择模式 onSelectionConfirmed 输出与行删除。数据源为 `@aiao/rx-test/entities`
 * 的 Todo 实体 + 内存本地适配器，查询语义全部来自 @aiao/rx 核心。
 *
 * React 测试经 DOM（按钮点击 / 键盘 / FakeListTable 事件）驱动，
 * 对应 Angular 侧直接调用组件方法的覆盖点。
 */
import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  EntityBase,
  PropertyType,
  RelationKind,
  SyncType,
  type EntityType,
  type HistoryScopeAPI
} from '@aiao/rx';
import { isRowDragEnabled, type EntityListDataSource } from '@aiao/rx-model';
import { AiaoRxProvider } from '@aiao/rx-react';
import { Account, AuditLog, Contract, Invoice, Task, TenantNote, Todo } from '@aiao/rx-test/entities';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { of } from 'rxjs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityList, type EntityListProps } from '../../entity-list/entity-list';
import { FakeListTable, getLastListTable, getListTablesIn } from '../testing/fake-vtable';
import { createInMemoryAiaoRx, IN_MEMORY_ADAPTER_NAME, InMemoryAiaoRxAdapter } from '../testing/in-memory-rx';

// VTable 引擎打桩（列表经 query-table → entity-table 渲染真实组件链，只替换渲染引擎）
vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

const FLUSH = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

/** 整表手动排序、但 `update: 'system'` 的实体（US-028 AC#7：EntityList 整表挂 `_readonly`） */
@Entity({
  name: 'LockedTask',
  namespace: 'test',
  manualOrder: true,
  permissions: { update: 'system' },
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'sortOrder', type: PropertyType.string }
  ]
})
class LockedTask extends EntityBase {
  declare title: string;
}

/** 字段级只读的实体：code / archived 只读，title / pinned 可写（列级只读回归用） */
@Entity({
  name: 'ReadonlyFieldNote',
  namespace: 'test',
  properties: [
    { name: 'code', type: PropertyType.string, readonly: true },
    { name: 'archived', type: PropertyType.boolean, readonly: true },
    { name: 'title', type: PropertyType.string },
    { name: 'pinned', type: PropertyType.boolean }
  ]
})
class ReadonlyFieldNote extends EntityBase {
  declare code: string;
  declare archived: boolean;
  declare title: string;
  declare pinned: boolean;
}

/** 取库级作用域的实体（US-039）：库里每一行都属于实例的 `access.scope`，实体上没有作用域列 */
@Entity({
  name: 'TeamNote',
  namespace: 'test',
  access: { scope: 'database' },
  permissions: { create: { requires: 'edit' }, update: { requires: 'edit' }, delete: { requires: 'edit' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class TeamNote extends EntityBase {
  declare title: string;
}

describe('EntityList（真实组件）', () => {
  let rx: AiaoRx;
  let adapter: InMemoryAiaoRxAdapter;

  beforeAll(async () => {
    rx = createInMemoryAiaoRx([
      Todo,
      Account,
      AuditLog,
      Invoice,
      Contract,
      Task,
      LockedTask,
      ReadonlyFieldNote
    ] as unknown as EntityType[]);
    await rx.connect(IN_MEMORY_ADAPTER_NAME);
    const { firstValueFrom } = await import('rxjs');
    adapter = (await firstValueFrom(rx.localAdapter$)) as unknown as InMemoryAiaoRxAdapter;
  });

  beforeEach(() => {
    adapter.resetData();
  });

  /** 落库一条 Todo 并返回实例。 */
  async function seedTodo(title: string, completed = false): Promise<Todo> {
    const todo = new Todo({ title, completed });
    await todo.save();
    return todo;
  }

  /** 挂载列表组件并等待首页加载完成。 */
  async function renderList(props: Partial<EntityListProps> = {}) {
    const confirmed: Array<Array<{ id: string }>> = [];
    const cancelled: unknown[] = [];
    const viewed: unknown[] = [];
    const utils = render(
      <AiaoRxProvider db={rx}>
        <EntityList
          namespace={props.namespace ?? 'public'}
          name={props.name ?? 'Todo'}
          actionsMaxWidth={props.actionsMaxWidth}
          mode={props.mode}
          fixedQuery={props.fixedQuery}
          initialFilter={props.initialFilter}
          fixedFormData={props.fixedFormData}
          draftParentEntity={props.draftParentEntity}
          parentRelationName={props.parentRelationName}
          creationChain={props.creationChain}
          editChain={props.editChain}
          relationKind={props.relationKind}
          parentEntity={props.parentEntity}
          alreadyLinkedIds={props.alreadyLinkedIds}
          onViewEntity={record => viewed.push(record)}
          onSelectionConfirmed={entities => confirmed.push(entities)}
          onSelectionCancelled={() => cancelled.push(null)}
        />
      </AiaoRxProvider>
    );
    await waitFor(() => {
      expect(getLastListTable()).toBeInstanceOf(FakeListTable);
    });
    await FLUSH();
    return { ...utils, confirmed, cancelled, viewed };
  }

  /** 列表渲染树里的真实表格引擎实例。 */
  function tableOf(): FakeListTable {
    return getLastListTable();
  }

  it('独立数据源首屏显示列表工具栏，加载完成才显示空态', async () => {
    const source = { displayName: '工单', fields: [], records: [], view: vi.fn() };
    const list = (loading: boolean) => (
      <AiaoRxProvider db={rx}>
        <EntityList namespace='public' name='Ticket' dataSource={{ ...source, loading }} />
      </AiaoRxProvider>
    );
    const { container, rerender } = render(list(true));
    expect(container.querySelector('[data-entity-list-toolbar]')?.textContent).toContain('工单');
    expect(container.querySelector('.loading-spinner')).not.toBeNull();
    expect(container.querySelector('[data-testid="entity-empty-state"]')).toBeNull();
    rerender(list(false));
    expect(container.querySelector('.loading-spinner')).toBeNull();
    expect(container.querySelector('[data-testid="entity-empty-state"]')).not.toBeNull();
  });

  it('操作列按内容自动计算宽度，并响应最大宽度设置变化', async () => {
    const { rerender } = await renderList({ actionsMaxWidth: 180 });
    const column = () => getLastListTable().columns.find(column => column['field'] === 'actions');
    expect(column()).toMatchObject({ width: 'auto', maxWidth: 180 });
    expect(column()?.['minWidth']).toBeUndefined();

    rerender(
      <AiaoRxProvider db={rx}>
        <EntityList namespace='public' name='Todo' actionsMaxWidth={120} />
      </AiaoRxProvider>
    );
    await waitFor(() => expect(column()?.['maxWidth']).toBe(120));
  });

  const repoOf = () => rx.entityManager.getRepository(Todo as unknown as EntityType);

  it('字段配置、查询排序与分组通过工具栏生效', async () => {
    await seedTodo('beta', false);
    await seedTodo('alpha', true);
    const ui = await renderList();
    const open = (name: RegExp) => {
      const trigger = ui.getByRole('button', { name });
      if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
    };
    const pick = (label: string, name: string) => {
      fireEvent.click(ui.getByRole('combobox', { name: label }));
      fireEvent.click(ui.getByRole('option', { name }));
    };
    const originalFields = tableOf().columns.map(column => column['field']);
    const defaultIds = tableOf().records.map(record => record['id']);
    open(/^字段配置(?: \d+)?$/);
    const titleColumn = tableOf().columns.find(column => column['field'] === 'title');
    const title = String(titleColumn?.['title']);
    const queries = vi.spyOn(repoOf(), 'findByCursor');
    fireEvent.click(ui.getByLabelText(`显示${title}`));
    await FLUSH();
    expect(tableOf().columns.some(column => column['field'] === 'title')).toBe(false);
    expect(queries).not.toHaveBeenCalled();
    queries.mockRestore();
    fireEvent.click(ui.getByLabelText(`显示${title}`));
    fireEvent.keyDown(ui.getByLabelText(`拖动${title}排序`), { key: 'ArrowUp' });
    expect(tableOf().columns.findIndex(column => column['field'] === 'title')).toBe(
      originalFields.indexOf('title') - 1
    );
    open(/^排序(?: \d+)?$/);
    pick('添加排序字段', title);
    await waitFor(() => expect(tableOf().records.map(record => record['title'])).toEqual(['alpha', 'beta']));
    pick(`${title}排序方向`, '降序');
    await waitFor(() => expect(tableOf().records.map(record => record['title'])).toEqual(['beta', 'alpha']));
    const completedTitle = String(tableOf().columns.find(column => column['field'] === 'completed')?.['title']);
    pick('添加排序字段', completedTitle);
    pick(`${completedTitle}排序方向`, '降序');
    fireEvent.click(ui.getByLabelText(`提高${completedTitle}排序优先级`));
    await waitFor(() => expect(tableOf().records.map(record => record['title'])).toEqual(['alpha', 'beta']));
    fireEvent.click(ui.getByLabelText(`移除${completedTitle}排序`));
    await waitFor(() => expect(tableOf().records.map(record => record['title'])).toEqual(['beta', 'alpha']));
    open(/^分组(?: \d+)?$/);
    pick('分组字段', completedTitle);
    await waitFor(() => expect(tableOf().options['groupBy']).toEqual(['completed']));
    await waitFor(() => expect(tableOf().records).toHaveLength(2));
    expect(isRowDragEnabled(tableOf() as never)).toBe(false);
    pick('分组字段', '不分组');
    await waitFor(() => expect(tableOf().options['groupBy']).toBeUndefined());
    open(/^排序(?: \d+)?$/);
    fireEvent.click(ui.getByText('清除排序', { exact: true }));
    await waitFor(() => expect(tableOf().records.map(record => record['id'])).toEqual(defaultIds));
    open(/^字段配置(?: \d+)?$/);
    for (const field of ui.getAllByRole('switch', { hidden: true }).slice(1)) fireEvent.click(field);
    const remaining = ui.getAllByRole('switch', { hidden: true })[0] as HTMLInputElement;
    expect(remaining.disabled).toBe(true);
    expect(tableOf().columns).toHaveLength(2);
    fireEvent.click(ui.getByText('重置字段', { exact: true }));
    expect(tableOf().columns.map(column => column['field'])).toEqual(originalFields);
    open(/^分组(?: \d+)?$/);
    pick('分组字段', completedTitle);
    ui.rerender(
      <AiaoRxProvider db={rx}>
        <EntityList namespace='public' name='Task' />
      </AiaoRxProvider>
    );
    await waitFor(() => expect(tableOf().options['groupBy']).toBeUndefined());
    ui.rerender(
      <AiaoRxProvider db={rx}>
        <EntityList namespace='public' name='Todo' />
      </AiaoRxProvider>
    );
    await waitFor(() => expect(tableOf().columns.map(column => column['field'])).toEqual(originalFields));
  });

  it('切换实体时清理选择状态，避免旧实体的 id 带入新列表', async () => {
    await seedTodo('selection-reset');
    const ui = await renderList({ mode: 'select' });
    await waitFor(() => expect(tableOf().records).toHaveLength(1));

    act(() => tableOf().emit('checkbox_state_change', { col: 1, row: 1, checked: true }));
    await waitFor(() => expect(ui.container.textContent).toContain('已选 1 项'));

    ui.rerender(
      <AiaoRxProvider db={rx}>
        <EntityList namespace='public' name='Task' mode='select' />
      </AiaoRxProvider>
    );
    await waitFor(() => expect(tableOf().records).toEqual([]));
    expect(ui.container.textContent).not.toContain('已选 1 项');
  });

  /** 查询实体当前落库的 title 列表（升序）。 */
  const titlesOf = async (entityType: EntityType): Promise<string[]> => {
    const seen: string[][] = [];
    const subscription = rx.entityManager
      .getRepository(entityType)
      .find({ where: { combinator: 'and', rules: [] }, orderBy: [{ field: 'title', sort: 'asc' }] } as never)
      .subscribe(rows => seen.push(rows.map(r => (r as unknown as { title: string }).title)));
    await FLUSH();
    await FLUSH();
    subscription.unsubscribe();
    return seen.at(-1) ?? [];
  };
  const findTitles = (): Promise<string[]> => titlesOf(Todo as unknown as EntityType);

  it('namespace/name 输入驱动无限滚动列表加载真实数据', async () => {
    await seedTodo('alpha');
    await seedTodo('beta');

    const { container } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(2);
    });

    expect(container.textContent).toContain('Todo');
    const titles = tableOf()
      .records.map(r => r['title'])
      .sort();
    expect(titles).toEqual(['alpha', 'beta']);
  });

  it('行内编辑经真实事件链（VTable → onCellChanged → mutations）批量合并落库', async () => {
    const a = await seedTodo('before-edit');
    const { container } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    // 真实事件链：表格引擎事件 → EntityTable → QueryTable → EntityList
    const table = tableOf();
    const row = table.records.findIndex(r => r['id'] === a.id) + 1;

    // 同一行两个字段的连续编辑：进入同一个合并批次
    act(() => {
      table.emit('change_cell_value', { col: 2, row, changedValue: 'merged-title' });
      table.emit('checkbox_state_change', { col: 3, row, checked: true });
    });
    await waitFor(async () => {
      expect(await findTitles()).toEqual(['merged-title']);
    });

    const rows = await new Promise<unknown[]>(resolve => {
      repoOf()
        .find({ where: { combinator: 'and', rules: [] } } as never)
        .subscribe(resolve);
    });
    expect((rows[0] as Record<string, unknown>)['completed']).toBe(true);
    // 批量合并：同一行的两个字段合成一条 UPDATE 变更
    const updates = adapter.changes.filter(c => c.type === 'UPDATE');
    expect(updates).toHaveLength(1);
    expect(updates[0].patch).toMatchObject({ title: 'merged-title', completed: true });
    // 活查询已把新值推到表格记录
    await waitFor(() => {
      expect(tableOf().records[0]['title']).toBe('merged-title');
    });
    void container;
  });

  it('undo / redo 恢复与重放行内编辑（真实历史插件）', async () => {
    await seedTodo('undo-me');
    const { container } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    const table = tableOf();
    act(() => {
      table.emit('change_cell_value', { col: 2, row: 1, changedValue: 'changed' });
    });

    const undoBtn = () => container.querySelector('[aria-label^="撤销 (Ctrl+Z)"]') as HTMLButtonElement;
    await waitFor(() => {
      expect(undoBtn().textContent?.trim()).not.toBe('');
      expect(undoBtn().disabled).toBe(false);
    });

    fireEvent.click(undoBtn());
    await waitFor(() => {
      expect(tableOf().records.map(r => r['title'])).toContain('undo-me');
    });

    const redoBtn = () => container.querySelector('[aria-label^="重做 (Ctrl+Shift+Z)"]') as HTMLButtonElement;
    // 表格数据（活查询）与重做计数（historyScope.redoCount$ → React state）是两条异步流：数据先回来，计数后到。
    await waitFor(() => {
      expect(redoBtn().disabled).toBe(false);
    });
    fireEvent.click(redoBtn());
    await waitFor(() => {
      expect(tableOf().records.map(r => r['title'])).toContain('changed');
    });
  });

  it('重做的结果先被另一个查询读到时，列表仍更新到新值', async () => {
    await seedTodo('undo-me');
    const { container } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });
    const button = (label: string) => container.querySelector(`[aria-label^="${label}"]`) as HTMLButtonElement;
    act(() => {
      tableOf().emit('change_cell_value', { col: 2, row: 1, changedValue: 'changed' });
    });
    await waitFor(() => {
      expect(button('撤销 (Ctrl+Z)').disabled).toBe(false);
    });
    fireEvent.click(button('撤销 (Ctrl+Z)'));
    await waitFor(() => {
      expect(tableOf().records.map(r => r['title'])).toContain('undo-me');
      expect(button('重做 (Ctrl+Shift+Z)').disabled).toBe(false);
    });

    // 重做的行一写完就让另一个查询读到它：回填原地改了共享实例，描述这次重做的事件还排在分片队列里
    const switchBranch = adapter.switchBranch.bind(adapter);
    let backfilled: unknown[] = [];
    vi.spyOn(adapter, 'switchBranch').mockImplementationOnce(async options => {
      await switchBranch(options);
      const rows = await adapter
        .getRepository(Todo as unknown as EntityType)
        .find({ where: { combinator: 'and', rules: [] } } as never);
      backfilled = rows.map(row => (row as unknown as Todo).title);
    });
    fireEvent.click(button('重做 (Ctrl+Shift+Z)'));

    await waitFor(() => {
      expect(backfilled).toEqual(['changed']);
      expect(tableOf().records.map(r => r['title'])).toContain('changed');
    });
  });

  it('撤销 / 重做栈被子分支分叉点拦住：按钮停用并说明原因（US-315）', async () => {
    const versionManager = (rx as unknown as { versionManager: { history(): HistoryScopeAPI } }).versionManager;
    const inherited = { reason: 'inherited_by_branch' as const, branchIds: ['feature'] };
    const history = vi.spyOn(versionManager, 'history').mockReturnValue({
      ...versionManager.history(),
      undoCount$: of(0),
      redoCount$: of(0),
      undoBarrier$: of(inherited),
      redoBarrier$: of(inherited)
    });
    try {
      const { container } = await renderList();
      const button = (label: string) => container.querySelector(`[aria-label^="${label}"]`) as HTMLButtonElement;
      await waitFor(() => {
        expect(button('撤销 (Ctrl+Z)').title).toBe('更早的改动已被分支 feature 继承，撤销不了');
      });
      expect(button('撤销 (Ctrl+Z)').disabled).toBe(true);
      expect(button('重做 (Ctrl+Shift+Z)').title).toBe('要重做的改动已被分支 feature 继承，重做不了');
    } finally {
      history.mockRestore();
    }
  });

  it('要重做的改动已被推送越过：重做按钮停用并说明原因（US-302）', async () => {
    const versionManager = (rx as unknown as { versionManager: { history(): HistoryScopeAPI } }).versionManager;
    const history = vi.spyOn(versionManager, 'history').mockReturnValue({
      ...versionManager.history(),
      redoCount$: of(0),
      redoBarrier$: of({ reason: 'passed_by_push' as const })
    });
    try {
      const { container } = await renderList();
      const redo = () => container.querySelector('[aria-label^="重做 (Ctrl+Shift+Z)"]') as HTMLButtonElement;
      await waitFor(() => {
        expect(redo().title).toBe('撤销之后推送过，这一步不能再重做；要改回来，请重新改一次');
      });
      expect(redo().disabled).toBe(true);
    } finally {
      history.mockRestore();
    }
  });

  /**
   * 弹层内被 aria-hidden 祖先遮蔽的可聚焦控件（正常必须为空）。
   *
   * @remarks aria-hidden 会把整棵子树从无障碍树里摘掉：屏幕阅读器读不到、
   * axe 的 aria-hidden-focus 判违规、基于 role 的定位（含 e2e getByRole）也全部落空。
   */
  const hiddenFocusablesIn = (root: ParentNode): string[] =>
    [...root.querySelectorAll('button, input, select, textarea, [tabindex]')]
      .filter(el => el.closest('[aria-hidden="true"]') !== null)
      .map(el => el.outerHTML.slice(0, 80));

  /** 在筛选弹层里把首条规则的字段切成 title 并把操作符设为「包含」（Todo 首字段是布尔 completed）。 */
  function configureContainsRule(container: HTMLElement): void {
    fireEvent.click(container.querySelector('[aria-label="添加第一个条件"]') as HTMLElement);
    const rule = container.querySelector('.rx-query-rule')!;
    fireEvent.click(rule.querySelector('[data-rx-query-picker]')!);
    fireEvent.click(document.querySelector('[data-rx-field="title"]')!);
    fireEvent.click(rule.querySelectorAll('[data-rx-query-picker]')[1]);
    fireEvent.click(document.querySelector('[data-rx-option="contains"]')!);
  }

  it.each(['initialFilter', 'fixedQuery'] as const)('%s 只过滤主表，关联下拉保留全部候选', async input => {
    const account = new Account({ name: '候选账户' });
    await account.save();
    await new Contract({ title: '匹配合同', accountId: account.id }).save();
    await new Contract({ title: '其他合同', accountId: account.id }).save();
    const filter = {
      combinator: 'and' as const,
      rules: [{ field: 'title', operator: '=' as const, value: '匹配合同' }]
    };
    const filterProps = input === 'initialFilter' ? { initialFilter: JSON.stringify(filter) } : { fixedQuery: filter };
    const { container } = await renderList({ name: 'Contract', ...filterProps });
    await waitFor(() => {
      expect(tableOf().records.map(record => record['title'])).toEqual(['匹配合同']);
    });
    fireEvent.click([...container.querySelectorAll('button')].find(button => button.textContent?.includes('+ 新增'))!);
    await waitFor(() => expect(document.querySelector('button[data-rx-value]')).not.toBeNull());
    fireEvent.click(document.querySelector('button[data-rx-value]')!);
    await waitFor(() => {
      const options = [...document.querySelectorAll('[role=option]')].map(option => option.textContent);
      expect(options).toContain('候选账户');
    });
  });

  it('对话框开着时关联候选跟随活查询：后落库的记录出现，改名同步刷新', async () => {
    const { container } = await renderList({ name: 'Contract' });
    fireEvent.click([...container.querySelectorAll('button')].find(button => button.textContent?.includes('+ 新增'))!);
    await waitFor(() => {
      expect(document.querySelector('.rx-dialog-pane [data-testid="relation-empty-hint"]')).not.toBeNull();
    });
    fireEvent.click(document.querySelector('.rx-dialog-pane button[data-rx-value]')!);
    const optionTexts = (): Array<string | null> =>
      [...document.querySelectorAll('[role=option]')].map(option => option.textContent);

    const account = new Account({ name: '后到账户' });
    await account.save();
    await waitFor(() => {
      expect(optionTexts()).toContain('后到账户');
    });

    account.name = '改名账户';
    await account.save();
    await waitFor(() => {
      expect(optionTexts()).toContain('改名账户');
    });
    expect(optionTexts()).not.toContain('后到账户');
  });

  it('筛选弹层：query-builder 条件应用后列表按 where 重查', async () => {
    await seedTodo('match-alpha');
    await seedTodo('match-beta');
    await seedTodo('other');

    const { container, getByRole } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(3);
    });

    // 打开弹层 → 渲染真实 QueryBuilder
    const trigger = getByRole('button', { name: /^筛选/ });
    fireEvent.click(trigger);
    const panel = getByRole('dialog', { name: '筛选' });
    const dialog = within(panel);
    expect(dialog.getByRole('button', { name: '确定' })).toBeTruthy();

    // 用户输入条件 → 应用 → 列表按真实 where 过滤
    configureContainsRule(panel);
    fireEvent.change(dialog.getByPlaceholderText('输入值'), {
      target: { value: 'match' }
    });
    fireEvent.click(dialog.getByRole('button', { name: '确定' }));

    await waitFor(() => {
      expect(tableOf().records).toHaveLength(2);
    });
    expect(container.textContent).toContain('2 条记录');
    expect(
      tableOf()
        .records.map(r => r['title'])
        .sort()
    ).toEqual(['match-alpha', 'match-beta']);

    // 清空只动草稿：不确定就关掉，筛选保持
    fireEvent.click(trigger);
    const reopened = within(getByRole('dialog', { name: '筛选' }));
    fireEvent.click(reopened.getByRole('button', { name: '清空所有查询条件' }));
    expect(reopened.getByText('添加第一个条件')).toBeTruthy();
    fireEvent.keyDown(getByRole('dialog', { name: '筛选' }), { key: 'Escape' });
    await waitFor(() => {
      expect(container.textContent).toContain('2 条记录');
    });

    // 清空后确定：取消筛选，恢复全量
    fireEvent.click(trigger);
    const again = within(getByRole('dialog', { name: '筛选' }));
    fireEvent.click(again.getByRole('button', { name: '清空所有查询条件' }));
    fireEvent.click(again.getByRole('button', { name: '确定' }));
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(3);
    });
  });

  it('筛选弹层：条件未填完整时按钮栏说明原因；Ctrl+Enter 应用筛选', async () => {
    await seedTodo('match-alpha');
    await seedTodo('other');
    const { getByRole } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(2);
    });
    fireEvent.click(getByRole('button', { name: /^筛选/ }));
    const panel = getByRole('dialog', { name: '筛选' });
    const dialog = within(panel);

    configureContainsRule(panel);
    await waitFor(() => {
      expect(panel.querySelector('[data-rx-filter-hint]')?.textContent).toBe('还有 1 处条件未填完整');
    });
    expect((dialog.getByRole('button', { name: '确定' }) as HTMLButtonElement).disabled).toBe(true);
    // 未填完整时 Ctrl+Enter 不应用
    fireEvent.keyDown(panel, { key: 'Enter', ctrlKey: true });
    expect(tableOf().records).toHaveLength(2);

    fireEvent.change(dialog.getByPlaceholderText('输入值'), { target: { value: 'match' } });
    await waitFor(() => {
      expect(panel.querySelector('[data-rx-filter-hint]')).toBeNull();
    });
    fireEvent.keyDown(panel.querySelector('[data-rx-query-picker]')!, { key: 'Enter', ctrlKey: true });
    await waitFor(() => {
      expect(tableOf().records.map(record => record['title'])).toEqual(['match-alpha']);
    });
  });

  it('筛选弹层的可聚焦控件留在无障碍树内，只滚条件区、按钮栏固定在底部，Escape 关闭后焦点回到触发器', async () => {
    const { getByRole } = await renderList();
    const trigger = getByRole('button', { name: '筛选' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.focus();
    fireEvent.click(trigger);

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const panel = getByRole('dialog', { name: '筛选' });
    expect(panel.querySelectorAll('button, input, select, textarea, [tabindex]').length).toBeGreaterThan(0);
    // 条件多时只滚条件区：弹层本身不滚动，标题栏在顶部、「确定」所在的按钮栏在底部，都在滚动区之外
    const scroll = panel.querySelector('[data-rx-query-scroll]');
    const header = panel.querySelector('[data-rx-query-header]');
    const footer = panel.querySelector('[data-rx-filter-footer]');
    const confirm = [...panel.querySelectorAll('button')].find(button => button.textContent?.trim() === '确定')!;
    expect(scroll?.classList.contains('overflow-y-auto')).toBe(true);
    expect(scroll?.contains(header)).toBe(false);
    expect(footer?.contains(confirm)).toBe(true);
    expect(scroll?.contains(confirm)).toBe(false);
    expect(footer?.classList.contains('shrink-0')).toBe(true);
    expect(panel.classList.contains('overflow-auto')).toBe(false);
    expect(panel.classList.contains('flex-col')).toBe(true);
    expect(confirm.getAttribute('aria-keyshortcuts')).toBe('Control+Enter Meta+Enter');
    // 只有一个清空入口：顶部「清空」管草稿，按钮栏只剩「确定」
    expect([...footer!.querySelectorAll('button')].map(button => button.textContent?.trim())).toEqual(['确定']);
    expect(hiddenFocusablesIn(panel)).toEqual([]);

    panel.focus();
    fireEvent.keyDown(panel, { key: 'Escape' });
    await waitFor(() => {
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(trigger);
    });
  });

  it('选择模式：勾选后 onSelectionConfirmed 输出真实实体实例', async () => {
    const a = await seedTodo('select-a');
    await seedTodo('select-b');

    const { confirmed } = await renderList({ mode: 'select' });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(2);
    });

    const table = tableOf();
    // 选择模式首列是 __selected checkbox（表格 records 带 __selected 字段）
    expect(table.records.every(r => '__selected' in r)).toBe(true);

    const rowA = table.records.findIndex(r => r['id'] === a.id) + 1;
    act(() => {
      table.emit('checkbox_state_change', { col: 1, row: rowA, checked: true });
      table.emit('checkbox_state_change', { col: 1, row: rowA, checked: false });
      table.emit('checkbox_state_change', { col: 1, row: rowA, checked: true });
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain('已选 1 项');
    });

    fireEvent.click([...document.querySelectorAll('button')].find(b => b.textContent?.trim() === '确认添加')!);
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0].map(e => e.id)).toEqual([a.id]);
  });

  it('选择模式：换筛选条件不清空已勾选的项，回到全量时仍勾着，确认输出当前列表里勾选的实体', async () => {
    const alpha = await seedTodo('pick-alpha');
    await seedTodo('pick-beta');
    const { confirmed, container, getByRole } = await renderList({ mode: 'select' });
    await waitFor(() => expect(tableOf().records).toHaveLength(2));
    const rowOf = (id: string): number => tableOf().records.findIndex(r => r['id'] === id) + 1;
    act(() => tableOf().emit('checkbox_state_change', { col: 1, row: rowOf(alpha.id), checked: true }));
    await waitFor(() => expect(container.textContent).toContain('已选 1 项'));

    const filterBy = (value: string, first: boolean): void => {
      fireEvent.click(getByRole('button', { name: /^筛选/ }));
      const panel = getByRole('dialog', { name: '筛选' });
      if (first) configureContainsRule(panel);
      fireEvent.change(within(panel).getByPlaceholderText('输入值'), { target: { value } });
      fireEvent.click(within(panel).getByRole('button', { name: '确定' }));
    };
    filterBy('beta', true);
    await waitFor(() => expect(tableOf().records.map(r => r['title'])).toEqual(['pick-beta']));
    expect(container.textContent).toContain('已选 1 项');

    filterBy('pick', false);
    await waitFor(() => expect(tableOf().records).toHaveLength(2));
    expect(tableOf().records.find(r => r['id'] === alpha.id)?.['__selected']).toBe(true);

    fireEvent.click([...document.querySelectorAll('button')].find(b => b.textContent?.trim() === '确认添加')!);
    expect(confirmed.map(entities => entities.map(e => e.id))).toEqual([[alpha.id]]);
  });

  it('选择模式：只读实体仍可勾选关联', async () => {
    const invoice = new Invoice({ title: 'readonly selectable' });
    await invoice.save();
    const { container } = await renderList({ name: 'Invoice', mode: 'select' });
    await waitFor(() => expect(tableOf().records).toHaveLength(1));

    expect(tableOf().records[0]['_readonly']).toBe(true);
    act(() => tableOf().emit('checkbox_state_change', { col: 1, row: 1, checked: true }));
    await waitFor(() => expect(container.textContent).toContain('已选 1 项'));
  });

  it('选择模式：未选中时确认按钮禁用，取消走 onSelectionCancelled', async () => {
    await seedTodo('nothing-selected');
    const { cancelled } = await renderList({ mode: 'select' });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    // 未选中时确认按钮禁用（confirm 的 UI 层守卫；Angular 侧 confirmSelection 的空选分支同语义）
    const confirmBtn = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === '确认添加');
    expect(confirmBtn?.hasAttribute('disabled')).toBe(true);

    fireEvent.click([...document.querySelectorAll('button')].find(b => b.textContent?.trim() === '取消')!);
    expect(cancelled).toHaveLength(1);
  });

  it('未安装历史插件时删除确认不承诺撤销恢复', async () => {
    const plain = new AiaoRx({
      dbName: 'delete-without-history',
      entities: [...rx.config.entities],
      sync: { type: SyncType.None, local: { adapter: IN_MEMORY_ADAPTER_NAME } }
    });
    plain.adapter(IN_MEMORY_ADAPTER_NAME, db => new InMemoryAiaoRxAdapter(db));
    await plain.connect(IN_MEMORY_ADAPTER_NAME);
    await plain.entityManager.instantiate(Todo, { title: 'without-history' }).save();
    const view = render(
      <AiaoRxProvider db={plain}>
        <EntityList namespace='public' name='Todo' />
      </AiaoRxProvider>
    );
    try {
      await waitFor(() => expect(tableOf().records).toHaveLength(1));
      act(() => tableOf().emit('icon_click', { name: 'delete-action', col: 2, row: 1 }));
      await waitFor(() => expect(document.querySelector('[data-testid="delete-confirm-submit"]')).not.toBeNull());
      const dialog = document.querySelector('.entity-delete-confirm-dialog');
      expect(dialog?.textContent).not.toContain('撤销');
      fireEvent.click(document.querySelector('[data-testid="delete-confirm-submit"]') as HTMLElement);
      await waitFor(() => expect(tableOf().records).toHaveLength(0));
      expect((view.getByRole('button', { name: '撤销 (Ctrl+Z) 0' }) as HTMLButtonElement).disabled).toBe(true);
    } finally {
      view.unmount();
      await plain.destroy();
    }
  });

  it('行删除走真实 remove 路径并从列表消失', async () => {
    const victim = await seedTodo('delete-me');
    await seedTodo('keep-me');
    const { container } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(2);
    });

    const table = tableOf();
    const row = table.records.findIndex(r => r['id'] === victim.id) + 1;
    act(() => {
      table.emit('icon_click', { name: 'delete-action', col: 2, row });
    });

    // 删除需经确认弹层（US-104 之后的三端交互约束）
    await waitFor(() => {
      expect(document.querySelector('[data-testid="delete-confirm-submit"]')).toBeTruthy();
    });
    act(() => {
      (document.querySelector('[data-testid="delete-confirm-submit"]') as HTMLElement).click();
    });

    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });
    expect(await findTitles()).toEqual(['keep-me']);
    void container;
  });

  it('删除被存储层拒绝时列表给出可读原因并保留该行，再次删除成功后提示消失', async () => {
    await seedTodo('referenced');
    const { container } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });
    const remove = vi
      .spyOn(rx.entityManager, 'remove')
      .mockRejectedValueOnce(new Error('FOREIGN KEY constraint failed'));
    const confirmFirstRowDelete = async (): Promise<void> => {
      act(() => tableOf().emit('icon_click', { name: 'delete-action', col: 2, row: 1 }));
      await waitFor(() => {
        expect(document.querySelector('[data-testid="delete-confirm-submit"]')).not.toBeNull();
      });
      fireEvent.click(document.querySelector('[data-testid="delete-confirm-submit"]') as HTMLElement);
    };

    try {
      await confirmFirstRowDelete();
      await waitFor(() => {
        expect(container.querySelector('[data-testid="delete-error"]')?.textContent).toBe(
          '删除失败：FOREIGN KEY constraint failed'
        );
      });
      expect(await findTitles()).toEqual(['referenced']);

      await confirmFirstRowDelete();
      await waitFor(() => {
        expect(tableOf().records).toHaveLength(0);
      });
      expect(container.querySelector('[data-testid="delete-error"]')).toBeNull();
      expect(remove).toHaveBeenCalledTimes(2);
    } finally {
      remove.mockRestore();
    }
  });

  it('view-action 图标点击输出 onViewEntity 并打开编辑对话框', async () => {
    await seedTodo('view-me');
    const { container, viewed } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    const table = tableOf();
    act(() => {
      table.emit('icon_click', { name: 'view-action', col: 2, row: 1 });
    });

    await waitFor(() => {
      expect(viewed).toHaveLength(1);
      const dialog = document.querySelector('.rx-dialog-pane');
      expect(dialog).toBeTruthy();
      // edit 模式：表单自带动作为「取消 / 保存」
      expect(dialog?.textContent).toContain('取消');
      expect(dialog?.textContent).toContain('保存');
    });
    // 编辑模式：表单已按记录 id 从仓库加载数据
    await waitFor(() => {
      const inputs = [...document.querySelectorAll('.rx-dialog-pane input')];
      expect(inputs.some(i => (i as HTMLInputElement).value === 'view-me')).toBe(true);
    });

    // 清理：点「取消」关闭对话框
    const cancel = [...document.querySelectorAll('.rx-dialog-pane button')].find(b => b.textContent?.includes('取消'));
    fireEvent.click(cancel!);
    await FLUSH();
    expect(document.querySelector('.rx-dialog-pane')).toBeNull();
    void container;
  });

  describe('US-546 行级键盘入口：只用键盘定位记录、打开详情、删除，焦点回到原来那一行', () => {
    const rowEl = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="entity-row"]')!;
    const press = (target: Element, key: string): void => {
      act(() => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
    };
    const focusRow = (): HTMLElement => {
      const row = rowEl();
      act(() => row.focus());
      return row;
    };

    it('AC#2 / AC#4：Enter 打开与指针同一个详情对话框（同一条记录、edit 模式），Esc 关闭后焦点回到该行', async () => {
      await seedTodo('kb-first');
      await seedTodo('kb-second');
      const { viewed } = await renderList();
      await waitFor(() => expect(tableOf().records).toHaveLength(2));
      const target = tableOf().records[1]!;

      const row = focusRow();
      press(row, 'ArrowDown');
      expect(row.dataset['recordId']).toBe(target['id']);
      press(row, 'Enter');

      await waitFor(() => {
        const dialog = document.querySelector('.rx-dialog-pane');
        expect(dialog?.textContent).toContain('保存');
        const inputs = [...document.querySelectorAll('.rx-dialog-pane input')];
        expect(inputs.some(i => (i as HTMLInputElement).value === target['title'])).toBe(true);
      });
      expect(viewed).toEqual([expect.objectContaining({ id: target['id'] })]);

      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(document.querySelector('.rx-dialog-pane')).toBeNull());
      await waitFor(() => {
        expect(document.activeElement).toBe(rowEl());
        expect(rowEl().dataset['recordId']).toBe(target['id']);
      });
    });

    it('AC#4：对话框打开期间列表重排（新记录插到前面），关闭后仍回到同一条记录所在的行', async () => {
      await seedTodo('stay-a');
      await seedTodo('stay-b');
      await renderList();
      await waitFor(() => expect(tableOf().records).toHaveLength(2));
      const target = tableOf().records[1]!;

      const row = focusRow();
      press(row, 'ArrowDown');
      press(row, 'Enter');
      await waitFor(() => expect(document.querySelector('.rx-dialog-pane')).not.toBeNull());
      await seedTodo('stay-new');
      await waitFor(() => expect(tableOf().records).toHaveLength(3));
      const expectedIndex = tableOf().records.findIndex(r => r['id'] === target['id']) + 1;

      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(document.querySelector('.rx-dialog-pane')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(rowEl()));
      expect(rowEl().dataset['recordId']).toBe(target['id']);
      expect(rowEl().getAttribute('aria-rowindex')).toBe(String(expectedIndex));
    });

    it('AC#3 / AC#6：只读行以查看方式打开（无保存入口、字段只读），没有删除入口；点关闭后焦点回到该行', async () => {
      await renderList({ namespace: 'rx', name: 'AiaoRxBranch' });
      await waitFor(() => expect(tableOf().records.length).toBeGreaterThan(0));
      const record = tableOf().records[0]!;
      expect(record['_readonly']).toBe(true);

      const row = focusRow();
      expect(document.querySelector('[data-testid="entity-row-delete"]')).toBeNull();
      expect(document.querySelector('[data-testid="entity-row-view"]')).not.toBeNull();
      press(row, 'Enter');

      await waitFor(() => {
        const form = document.querySelector('.rx-dialog-pane form');
        expect(form?.textContent).toContain(record['id'] as string);
        expect(form?.querySelectorAll('input, select, textarea')).toHaveLength(0);
        expect(form?.textContent).not.toContain('保存');
      });
      fireEvent.click(document.querySelector('.rx-dialog-pane button[aria-label="关闭"]')!);
      await waitFor(() => expect(document.querySelector('.rx-dialog-pane')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(rowEl()));
      expect(rowEl().dataset['recordId']).toBe(record['id']);
    });

    it('AC#5：键盘删除走同一个确认弹层；取消回到原行，确认后焦点落到相邻行并播报删除成功', async () => {
      await seedTodo('del-a');
      await seedTodo('del-b');
      await seedTodo('del-c');
      await renderList();
      await waitFor(() => expect(tableOf().records).toHaveLength(3));
      const [, victim, next] = tableOf().records;

      const openDeleteConfirm = async (): Promise<void> => {
        const row = rowEl();
        press(row, 'ArrowRight');
        press(document.activeElement!, 'ArrowRight');
        expect(document.activeElement?.getAttribute('data-testid')).toBe('entity-row-delete');
        act(() => (document.activeElement as HTMLButtonElement).click());
        await waitFor(() => expect(document.querySelector('[data-testid="delete-confirm-submit"]')).not.toBeNull());
      };

      const row = focusRow();
      press(row, 'ArrowDown');
      await openDeleteConfirm();
      const dialog = document.querySelector('.entity-delete-confirm-dialog')!;
      await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
      fireEvent.click(document.querySelector('[data-delete-cancel]')!);
      await waitFor(() => expect(document.querySelector('[data-testid="delete-confirm-submit"]')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(rowEl()));
      expect(rowEl().dataset['recordId']).toBe(victim!['id']);

      await openDeleteConfirm();
      fireEvent.click(document.querySelector('[data-testid="delete-confirm-submit"]')!);
      await waitFor(() => expect(tableOf().records).toHaveLength(2));
      await waitFor(() => {
        expect(document.activeElement).toBe(rowEl());
        expect(rowEl().dataset['recordId']).toBe(next!['id']);
      });
      expect(document.querySelector('[data-testid="entity-row-announcement"]')?.textContent?.trim()).toBe(
        '已删除一条记录'
      );
    });
  });

  it('列头排序驱动 cursor orderBy 重查（默认 id desc，点列头切换字段序）', async () => {
    await seedTodo('sort-b');
    await seedTodo('sort-c');
    await seedTodo('sort-a');
    await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(3);
    });

    const table = tableOf();
    act(() => {
      table.emit('sort_click', { field: 'title', order: 'asc' });
    });

    await waitFor(() => {
      expect(tableOf().records.map(r => r['title'])).toEqual(['sort-a', 'sort-b', 'sort-c']);
    });
  });

  it('sort_click 忽略 actions / 非字符串字段（排序保持不变）', async () => {
    await seedTodo('keep-order');
    await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    const table = tableOf();
    act(() => {
      table.emit('sort_click', { field: 'actions', order: 'asc' });
      table.emit('sort_click', { field: 42, order: 'desc' });
    });
    await FLUSH();
    await FLUSH();

    // 默认 id desc 未被切换
    expect(tableOf().records.map(r => r['title'])).toEqual(['keep-order']);
  });

  it('批量变更按 recordId 合并批量变更落库（过滤 actions 字段）', async () => {
    const target = await seedTodo('batch-me');
    await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });
    const updatesBefore = adapter.changes.filter(c => c.type === 'UPDATE').length;

    const table = tableOf();
    const row = table.records.findIndex(r => r['id'] === target.id) + 1;
    act(() => {
      table.selectedCellInfos = [[{ col: 2, row, field: 'title' }]];
      table.emit('selected_cell', { col: 2, row });
      table.getElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }));
    });

    // Delete 清空 title → batchUpdated → enqueue → UPDATE
    await waitFor(() => {
      expect(adapter.changes.filter(c => c.type === 'UPDATE').length - updatesBefore).toBeGreaterThan(0);
    });
    // 活查询把新值推到表格记录
    await waitFor(() => {
      expect(tableOf().records[0]['title']).toBe('');
    });
  });

  it('列级只读：Enter / Space、Delete、系统与内部剪贴板都不改只读字段，可写列照常落库', async () => {
    const a = new ReadonlyFieldNote({ code: 'A-1', archived: true, title: 'a', pinned: true });
    await a.save();
    const b = new ReadonlyFieldNote({ code: 'B-1', archived: false, title: 'b', pinned: false });
    await b.save();
    let clipboardText = '';
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn(async (text: string) => {
          clipboardText = text;
        }),
        readText: vi.fn(async () => clipboardText)
      },
      configurable: true
    });
    await renderList({ namespace: 'test', name: 'ReadonlyFieldNote' });
    await waitFor(() => expect(tableOf().records).toHaveLength(2));
    const updatesBefore = adapter.changes.filter(c => c.type === 'UPDATE').length;
    const table = tableOf();
    const switches = vi.spyOn(table, 'setCellSwitchState');
    const col = (field: string): number => table.columns.findIndex(column => column['field'] === field) + 1;
    const rowOf = (id: string): number => tableOf().records.findIndex(record => record['id'] === id) + 1;
    const rowCells = (id: string) =>
      (['code', 'archived', 'title', 'pinned'] as const).map(field => ({
        col: col(field),
        row: rowOf(id),
        field,
        cellType: field === 'archived' || field === 'pinned' ? 'switch' : 'text'
      }));
    const press = async (init: KeyboardEventInit): Promise<void> => {
      await act(async () => {
        table.getElement().dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, ...init }));
        await FLUSH();
      });
    };

    // Enter / Space 切换只读布尔列
    act(() => table.emit('selected_cell', { col: col('archived'), row: rowOf(a.id) }));
    await press({ key: 'Enter' });
    await press({ key: ' ' });
    // Delete 清空：只读的 code / archived 与可写的 pinned（对照）
    table.selectedCellInfos = [rowCells(a.id).filter(cell => cell.field !== 'title')];
    await press({ key: 'Delete' });
    await waitFor(() => expect(a.pinned).toBe(false));
    // 系统剪贴板整行粘贴到 b
    clipboardText = 'X-9\ttrue\tpasted\ttrue';
    table.selectedCellInfos = [rowCells(b.id)];
    await press({ key: 'v', ctrlKey: true });
    await waitFor(() => expect([b.title, b.pinned]).toEqual(['pasted', true]));
    // 内部剪贴板：复制 a 整行再粘贴到 b（系统剪贴板仍是刚写入的文本 → 走内部备份）
    table.selectedCellInfos = [rowCells(a.id)];
    await press({ key: 'c', ctrlKey: true });
    table.selectedCellInfos = [rowCells(b.id)];
    await press({ key: 'v', ctrlKey: true });
    await waitFor(() => expect([b.title, b.pinned]).toEqual(['a', false]));

    // 只读字段：实体内存与落库数据都不变，只读开关的视觉也从未被改写
    expect([a.code, a.archived, b.code, b.archived]).toEqual(['A-1', true, 'B-1', false]);
    expect(switches.mock.calls.filter(([column]) => column === col('archived'))).toEqual([]);
    const patches = adapter.changes.filter(c => c.type === 'UPDATE').slice(updatesBefore);
    expect(patches.length).toBeGreaterThan(0);
    expect(patches.some(c => 'code' in (c.patch ?? {}) || 'archived' in (c.patch ?? {}))).toBe(false);
  });

  it('Ctrl+Z / Ctrl+Shift+Z 键盘快捷键驱动 undo / redo', async () => {
    await seedTodo('shortcut-me');
    const { container } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    const table = tableOf();
    act(() => {
      table.emit('change_cell_value', { col: 2, row: 1, changedValue: 'after-edit' });
    });
    const undoBtn = () => container.querySelector('[aria-label^="撤销 (Ctrl+Z)"]') as HTMLButtonElement;
    await waitFor(() => {
      expect(undoBtn().disabled).toBe(false);
    });

    const root = container.querySelector('.rx-entity-list') as HTMLElement;
    expect(fireEvent.keyDown(root, { key: 'z', ctrlKey: true })).toBe(false);
    await waitFor(() => {
      expect(tableOf().records.map(r => r['title'])).toContain('shortcut-me');
    });

    const redoBtn = () => container.querySelector('[aria-label^="重做 (Ctrl+Shift+Z)"]') as HTMLButtonElement;
    await waitFor(() => {
      expect(redoBtn().disabled).toBe(false);
    });
    expect(fireEvent.keyDown(root, { key: 'z', ctrlKey: true, shiftKey: true })).toBe(false);
    await waitFor(() => {
      expect(tableOf().records.map(r => r['title'])).toContain('after-edit');
    });

    // 输入框内的按键不拦截
    const input = document.createElement('input');
    root.appendChild(input);
    expect(fireEvent.keyDown(input, { key: 'z', ctrlKey: true })).toBe(true);
  });

  it('creationChain 含当前实体时阻断新增（按钮隐藏、点击不打开对话框）', async () => {
    await seedTodo('blocked');
    const { container } = await renderList({ creationChain: ['public:Todo'] });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    expect(container.textContent).not.toContain('+ 新增');
    expect(document.querySelector('.rx-dialog-pane')).toBeNull();
  });

  it('普通实体不显示行拖动手柄（建表开 dragOrder，手柄按可排序判定开关），业务表的行不标只读', async () => {
    await seedTodo('no-drag');
    await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    expect(tableOf().options['rowSeriesNumber']).toEqual({ title: '', width: 40, dragOrder: true });
    expect(isRowDragEnabled(tableOf() as never)).toBe(false);
    expect(tableOf().records.some(r => r['_readonly'] === true)).toBe(false);
  });

  it('系统表整表只读：不提供新增，每一行都标 _readonly', async () => {
    const { container } = await renderList({ namespace: 'rx', name: 'AiaoRxBranch' });
    await waitFor(() => {
      expect(tableOf().records.length).toBeGreaterThan(0);
    });

    expect(container.textContent).not.toContain('+ 新增');
    expect(tableOf().records.every(r => r['_readonly'] === true)).toBe(true);
  });

  describe('US-542 外部只读、撤销开关与行装饰位', () => {
    type IconColumn = { icon: (args: unknown) => Array<{ name: string }> };
    type EditorColumn = { editor?: (args: unknown) => unknown };
    type HostProps = Pick<
      EntityListProps,
      'readOnly' | 'readOnlyReason' | 'undoEnabled' | 'rowDecoration' | 'fixedQuery' | 'dataSource'
    > & { name?: string; namespace?: string };
    const ACTIVE_ONLY = {
      combinator: 'and' as const,
      rules: [{ field: 'completed', operator: '=', value: false }]
    };
    const REASON = '正在拉取远端更新，暂时只读';

    const colOf = (field: string): number => tableOf().columns.findIndex(c => c['field'] === field) + 1;
    const actionIconNames = (row: number): string[] => {
      const col = colOf('actions');
      const column = tableOf().columns[col - 1] as unknown as IconColumn;
      return [...new Set(column.icon({ table: tableOf(), col, row }).map(i => i.name))];
    };
    /** 某一行 title 单元格的编辑器：列上没挂编辑器（整列只读）或这一行只读时为 `undefined`。 */
    const titleEditorOf = (row: number): unknown => {
      const col = colOf('title');
      return (tableOf().columns[col - 1] as unknown as EditorColumn).editor?.({ table: tableOf(), col, row });
    };
    const noticeOf = (): string | undefined =>
      document.querySelector('[data-testid="entity-write-blocked"]')?.textContent?.trim();
    const hasCreate = (): boolean => document.body.textContent?.includes('+ 新增') ?? false;
    const undoButton = () => document.querySelector<HTMLButtonElement>('[aria-label^="撤销 (Ctrl+Z)"]');
    const redoButton = () => document.querySelector<HTMLButtonElement>('[aria-label^="重做 (Ctrl+Shift+Z)"]');
    const updates = (): number => adapter.changes.filter(c => c.type === 'UPDATE').length;

    /** 挂载宿主页面里的列表，返回改入参的函数（不重新挂载）。 */
    async function mountHost(initial: HostProps) {
      const view = (props: HostProps) => (
        <AiaoRxProvider db={rx}>
          <EntityList {...props} namespace={props.namespace ?? 'public'} name={props.name ?? 'Todo'} />
        </AiaoRxProvider>
      );
      const utils = render(view(initial));
      await waitFor(() => expect(getLastListTable()).toBeInstanceOf(FakeListTable));
      await FLUSH();
      return {
        ...utils,
        update: async (props: HostProps) => {
          utils.rerender(view(props));
          await FLUSH();
        }
      };
    }

    it('AC#1 外部只读：新建、编辑、删除与批量写入口全关，详情走查看模式，列表顶部显示传入的原因', async () => {
      const target = await seedTodo('frozen');
      await mountHost({ readOnly: true, readOnlyReason: REASON });
      await waitFor(() => expect(tableOf().records).toHaveLength(1));

      expect(hasCreate()).toBe(false);
      const notice = document.querySelector('[data-testid="entity-write-blocked"]');
      expect(notice?.getAttribute('role')).toBe('status');
      expect(noticeOf()).toBe(REASON);
      expect(tableOf().records.every(r => r['_readonly'] === true)).toBe(true);
      expect(titleEditorOf(1)).toBeUndefined();
      expect(actionIconNames(1)).toEqual(['view-action']);

      // 批量写：选中单元格按 Delete 清空，不落库
      const before = updates();
      act(() => {
        tableOf().selectedCellInfos = [[{ col: colOf('title'), row: 1, field: 'title' }]];
        tableOf().emit('selected_cell', { col: colOf('title'), row: 1 });
        tableOf()
          .getElement()
          .dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }));
        tableOf().emit('change_cell_value', { col: colOf('title'), row: 1, changedValue: 'sneaky' });
      });
      await FLUSH();
      expect(updates()).toBe(before);
      expect(tableOf().records[0]?.['title']).toBe('frozen');

      // 详情走查看模式：无保存入口
      act(() => tableOf().emit('icon_click', { name: 'view-action', col: colOf('actions'), row: 1 }));
      await waitFor(() => {
        const form = document.querySelector('.rx-dialog-pane form');
        expect(form?.textContent).toContain(target.id);
        expect(form?.textContent).not.toContain('保存');
      });
    });

    it('AC#1 外部只读：可手动排序的列表不开拖动手柄，强制拖放零写入', async () => {
      for (const title of ['甲', '乙']) await new Task({ title, completed: false }).save();
      const reorder = vi.spyOn(rx.entityManager.getRepository(Task as unknown as EntityType), 'reorder');
      await mountHost({ name: 'Task', fixedQuery: ACTIVE_ONLY, readOnly: true });
      await waitFor(() => expect(tableOf().records.map(r => r['title'])).toEqual(['甲', '乙']));
      expect(isRowDragEnabled(tableOf() as never)).toBe(false);
      act(() => tableOf().dragRow(2, 1));
      await FLUSH();
      expect(reorder).not.toHaveBeenCalled();
      reorder.mockRestore();
    });

    it('AC#1 外部只读不带原因：顶部显示内置说明', async () => {
      await mountHost({ readOnly: true });
      expect(noticeOf()).toBe('列表当前只读：不能新增、编辑或删除');
    });

    it('AC#1 独立数据源：外部只读同样关掉新增、编辑与删除', async () => {
      const source: EntityListDataSource = {
        displayName: '工单',
        fields: [{ name: 'label', displayName: '名称', type: PropertyType.string }],
        records: [{ id: 'a', label: 'A' }],
        editable: ['label'],
        canEdit: () => true,
        canDelete: () => true,
        create: vi.fn(),
        update: vi.fn(async () => undefined),
        remove: vi.fn(async () => undefined),
        view: vi.fn()
      };
      await mountHost({ name: 'Ticket', dataSource: source, readOnly: true, readOnlyReason: REASON });
      expect(hasCreate()).toBe(false);
      expect(noticeOf()).toBe(REASON);
      expect(tableOf().records.every(r => r['_readonly'] === true)).toBe(true);
      expect(actionIconNames(1)).toEqual(['view-action']);
    });

    it('AC#2 外部只读改回假：入口按实例与授权恢复，按行派生不变', async () => {
      await seedTodo('thaw');
      const ui = await mountHost({ readOnly: true, readOnlyReason: REASON });
      await waitFor(() => expect(tableOf().records).toHaveLength(1));
      await ui.update({ readOnly: false, readOnlyReason: REASON });

      await waitFor(() => expect(noticeOf()).toBeUndefined());
      expect(hasCreate()).toBe(true);
      expect(tableOf().records[0]?.['_readonly']).toBeUndefined();
      expect(titleEditorOf(1)).toBeDefined();
      expect(actionIconNames(1)).toEqual(['view-action', 'delete-action']);

      // 按行派生不变：update 只许系统写的实体，改回假之后行仍只读、仍可删
      await new LockedTask({ title: 'locked' }).save();
      await ui.update({ namespace: 'test', name: 'LockedTask', readOnly: false });
      await waitFor(() => expect(tableOf().records.map(r => r['title'])).toEqual(['locked']));
      expect(tableOf().records[0]?.['_readonly']).toBe(true);
      expect(actionIconNames(1)).toEqual(['view-action', 'delete-action']);
    });

    it('AC#3 撤销开关关闭：撤销与重做按钮不显示、快捷键不响应；打开开关后恢复', async () => {
      await seedTodo('undo-off');
      const ui = await mountHost({ undoEnabled: false });
      await waitFor(() => expect(tableOf().records).toHaveLength(1));
      act(() => tableOf().emit('change_cell_value', { col: colOf('title'), row: 1, changedValue: 'edited' }));
      await waitFor(() => expect(tableOf().records[0]?.['title']).toBe('edited'));

      expect(undoButton()).toBeNull();
      expect(redoButton()).toBeNull();
      const root = document.querySelector('.rx-entity-list') as HTMLElement;
      expect(fireEvent.keyDown(root, { key: 'z', ctrlKey: true })).toBe(true);
      await FLUSH();
      expect(tableOf().records[0]?.['title']).toBe('edited');

      await ui.update({ undoEnabled: true });
      await waitFor(() => expect(undoButton()?.disabled).toBe(false));
      expect(redoButton()).not.toBeNull();
      expect(fireEvent.keyDown(root, { key: 'z', ctrlKey: true })).toBe(false);
      await waitFor(() => expect(tableOf().records[0]?.['title']).toBe('undo-off'));
    });

    it('AC#4 行装饰：被装饰的行在行首显示徽标，读屏念出可读名；不影响可编辑性与 _readonly', async () => {
      const pending = await seedTodo('pending');
      await seedTodo('pushed');
      await new LockedTask({ title: 'locked' }).save();
      const decorate: NonNullable<EntityListProps['rowDecoration']> = record =>
        record['title'] === 'pending' || record['title'] === 'locked' ?
          { label: '未推送', badge: '●', tone: 'warning' }
        : undefined;
      const ui = await mountHost({ rowDecoration: decorate });
      await waitFor(() => expect(tableOf().records).toHaveLength(2));

      expect(tableOf().columns[0]?.['field']).toBe('_decoration');
      const format = tableOf().columns[0]?.['fieldFormat'] as (record: Record<string, unknown>) => string;
      const rowOf = (id: string): number => tableOf().records.findIndex(r => r['id'] === id) + 1;
      const pendingRow = rowOf(pending.id);
      const record = tableOf().records[pendingRow - 1]!;
      expect(record['_decoration']).toEqual({ label: '未推送', badge: '●', tone: 'warning' });
      expect(format(record)).toBe('●');
      expect(tableOf().records.find(r => r['title'] === 'pushed')?.['_decoration']).toBeUndefined();
      // 不影响可编辑性
      expect(record['_readonly']).toBeUndefined();
      expect(titleEditorOf(pendingRow)).toBeDefined();
      expect(actionIconNames(pendingRow)).toEqual(['view-action', 'delete-action']);

      // 读屏：当前行的可读名带上装饰
      const row = document.querySelector<HTMLElement>('[data-testid="entity-row"]')!;
      act(() => row.focus());
      for (let step = 1; step < pendingRow; step++) {
        act(() => {
          row.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        });
      }
      expect(row.getAttribute('aria-label')).toContain('未推送');

      // 只读行被装饰后仍是只读
      await ui.update({ namespace: 'test', name: 'LockedTask', rowDecoration: decorate });
      await waitFor(() => expect(tableOf().records.map(r => r['title'])).toEqual(['locked']));
      expect(tableOf().records[0]).toMatchObject({ _readonly: true, _decoration: { label: '未推送' } });
    });

    it('AC#4 不给装饰时没有标记列', async () => {
      await mountHost({});
      expect(tableOf().columns.some(c => c['field'] === '_decoration')).toBe(false);
    });

    it('AC#5 外部只读、撤销关闭与行装饰同时开启：只读原因与当前行可被读屏读到，axe 零违规', async () => {
      await seedTodo('pending');
      const { container } = await mountHost({
        readOnly: true,
        readOnlyReason: REASON,
        undoEnabled: false,
        rowDecoration: record => (record['title'] === 'pending' ? { label: '未推送', badge: '●' } : undefined)
      });
      await waitFor(() => expect(tableOf().records).toHaveLength(1));
      expect(document.querySelector('[role="status"][data-testid="entity-write-blocked"]')?.textContent).toBe(REASON);
      expect(document.querySelector('[data-testid="entity-row"]')?.getAttribute('aria-label')).toContain('未推送');
      // happy-dom 不排版，颜色对比度交给浏览器内的 e2e
      const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
      expect(results.violations).toEqual([]);
    });
  });

  describe('US-027 新增 / 编辑 / 删除入口按实体 permissions 派生', () => {
    type IconColumn = { icon: (args: unknown) => Array<{ name: string }> };
    type EditorColumn = { editor: (args: unknown) => unknown };

    /** 列在表格里的序号（col 0 是行序号列） */
    const colOf = (field: string): number => tableOf().columns.findIndex(c => c['field'] === field) + 1;

    /** 某一行操作列给出的图标名（去重） */
    function actionIconNames(row: number): string[] {
      const col = colOf('actions');
      const column = tableOf().columns[col - 1] as unknown as IconColumn;
      return [...new Set(column.icon({ table: tableOf(), col, row }).map(i => i.name))];
    }

    /** 某一行 title 单元格的编辑器（`undefined` 即不可编辑） */
    function titleEditorOf(row: number): unknown {
      const col = colOf('title');
      return (tableOf().columns[col - 1] as unknown as EditorColumn).editor({ table: tableOf(), col, row });
    }

    const rowOf = (id: string): number => tableOf().records.findIndex(r => r['id'] === id) + 1;

    it('只读实例（只读检出位，US-313）：不出新增，单元格无编辑器，操作列只剩查看', async () => {
      const [ReadOnlyTodo] = cloneEntityClasses([Todo as unknown as EntityType]) as unknown as [typeof Todo];
      const readOnly = createInMemoryAiaoRx([ReadOnlyTodo as unknown as EntityType], undefined, { readOnly: true });
      await readOnly.connect(IN_MEMORY_ADAPTER_NAME);
      const { firstValueFrom } = await import('rxjs');
      const readOnlyAdapter = await firstValueFrom(readOnly.localAdapter$);
      await readOnlyAdapter.mutations({
        create: new Map<EntityType, Set<EntityBase>>([
          [ReadOnlyTodo as unknown as EntityType, new Set([new ReadOnlyTodo({ title: 'frozen' })])]
        ]),
        update: new Map(),
        remove: new Map()
      });

      const { container } = render(
        <AiaoRxProvider db={readOnly}>
          <EntityList namespace='public' name='Todo' />
        </AiaoRxProvider>
      );
      await waitFor(() => {
        expect(tableOf().records).toHaveLength(1);
      });

      expect(container.textContent).not.toContain('+ 新增');
      // 写入口全关时给出可读的原因（US-029 AC#20）
      expect(container.querySelector('[data-testid="entity-write-blocked"]')?.textContent).toContain('只读实例');
      expect((tableOf().columns[colOf('title') - 1] as Record<string, unknown>)['editor']).toBeUndefined();
      expect(actionIconNames(1)).toEqual(['view-action']);
      await readOnly.disconnectAll();
    });

    it('AC#10 create: system 的实体不提供新增，已有行照常可编辑可删除', async () => {
      const log = new AuditLog({ message: 'seeded-by-system' });
      await adapter.mutations({
        create: new Map<EntityType, Set<EntityBase>>([[AuditLog as unknown as EntityType, new Set([log])]]),
        update: new Map(),
        remove: new Map()
      });
      const { container } = await renderList({ name: 'AuditLog' });
      await waitFor(() => {
        expect(tableOf().records).toHaveLength(1);
      });

      expect(container.textContent).not.toContain('+ 新增');
      expect(tableOf().records[0]['_readonly']).toBeUndefined();
      expect(actionIconNames(1)).toEqual(['view-action', 'delete-action']);
    });

    it('未声明 permissions 的实体照常提供新增', async () => {
      const { container } = await renderList();

      expect(container.textContent).toContain('+ 新增');
    });

    it('AC#11 update: system 的实体：行只读、单元格无编辑器，删除仍可用并真实删除', async () => {
      const keep = new Invoice({ title: 'keep' });
      const victim = new Invoice({ title: 'victim' });
      await keep.save();
      await victim.save();
      const { container } = await renderList({ name: 'Invoice' });
      await waitFor(() => {
        expect(tableOf().records).toHaveLength(2);
      });

      expect(container.textContent).toContain('+ 新增');
      expect(tableOf().records.every(r => r['_readonly'] === true)).toBe(true);
      const row = rowOf(victim.id);
      expect(titleEditorOf(row)).toBeUndefined();
      expect(actionIconNames(row)).toEqual(['view-action', 'delete-action']);

      act(() => {
        tableOf().emit('icon_click', { name: 'delete-action', col: colOf('actions'), row });
      });
      await waitFor(() => {
        expect(document.querySelector('[data-testid="delete-confirm-submit"]')).toBeTruthy();
      });
      act(() => {
        (document.querySelector('[data-testid="delete-confirm-submit"]') as HTMLElement).click();
      });
      await waitFor(async () => {
        expect(await titlesOf(Invoice as unknown as EntityType)).toEqual(['keep']);
      });
    });

    it('AC#12 delete: system 的实体：行可编辑并落库，操作列只剩查看', async () => {
      const contract = new Contract({ title: 'draft-terms' });
      await contract.save();
      await renderList({ name: 'Contract' });
      await waitFor(() => {
        expect(tableOf().records).toHaveLength(1);
      });

      const row = rowOf(contract.id);
      expect(tableOf().records[row - 1]['_readonly']).toBeUndefined();
      expect(titleEditorOf(row)).toBeDefined();
      expect(actionIconNames(row)).toEqual(['view-action']);

      act(() => {
        tableOf().emit('change_cell_value', { col: colOf('title'), row, changedValue: 'final-terms' });
      });
      await waitFor(async () => {
        expect(await titlesOf(Contract as unknown as EntityType)).toEqual(['final-terms']);
      });
    });

    describe('US-029 规则形式的入口按行与授权快照派生', () => {
      type Scoped = EntityBase & { title: string; tenantId: string };
      let scoped: AiaoRx;
      let rows: { a: Scoped; b: Scoped };

      const GRANTS = [
        { scope: 'tenant:a', permissions: ['read', 'edit'] },
        { scope: 'tenant:b', permissions: ['read'] }
      ];

      const noticeOf = (container: HTMLElement): string | undefined =>
        container.querySelector('[data-testid="entity-write-blocked"]')?.textContent?.trim();

      beforeEach(async () => {
        const [ScopedNote] = cloneEntityClasses([TenantNote as unknown as EntityType]) as unknown as [
          new (data: Partial<Scoped>) => Scoped
        ];
        scoped = createInMemoryAiaoRx([ScopedNote as unknown as EntityType]);
        await scoped.connect(IN_MEMORY_ADAPTER_NAME);
        const { firstValueFrom } = await import('rxjs');
        const scopedAdapter = await firstValueFrom(scoped.localAdapter$);
        rows = {
          a: new ScopedNote({ title: 'in-a', tenantId: 'a' }),
          b: new ScopedNote({ title: 'in-b', tenantId: 'b' })
        };
        // 系统写：经适配器落库不判定，快照未取到也写得进去
        await scopedAdapter.mutations({
          create: new Map<EntityType, Set<EntityBase>>([
            [ScopedNote as unknown as EntityType, new Set([rows.a, rows.b])]
          ]),
          update: new Map(),
          remove: new Map()
        });
      });

      afterEach(async () => {
        // 先卸载再断开：全局 cleanup 排在本层 afterEach 之后
        cleanup();
        await scoped.disconnectAll();
      });

      /** 挂载 TenantNote 列表，等这次挂载的表格拿到两行 */
      async function renderScoped() {
        const utils = render(
          <AiaoRxProvider db={scoped}>
            <EntityList namespace='public' name='TenantNote' />
          </AiaoRxProvider>
        );
        await waitFor(() => {
          expect(getListTablesIn(utils.container)).toHaveLength(1);
          expect(tableOf().records).toHaveLength(2);
        });
        return utils;
      }

      it('快照未取到：写入口全关并说明原因，行只读、只能查看', async () => {
        const { container } = await renderScoped();

        expect(noticeOf(container)).toContain('还没取到授权');
        expect(container.textContent).not.toContain('+ 新增');
        expect(tableOf().records.every(r => r['_readonly'] === true)).toBe(true);
        expect(actionIconNames(rowOf(rows.a.id))).toEqual(['view-action']);
      });

      it('a 可编辑、b 只读：a 的行可编辑可删，b 的行只读只能查看，新增放行', async () => {
        await scoped.grants.set(GRANTS);
        const { container } = await renderScoped();

        const rowA = rowOf(rows.a.id);
        const rowB = rowOf(rows.b.id);
        expect(noticeOf(container)).toBeUndefined();
        expect(container.textContent).toContain('+ 新增');
        expect(tableOf().records[rowA - 1]['_readonly']).toBeUndefined();
        expect(titleEditorOf(rowA)).toBeDefined();
        expect(actionIconNames(rowA)).toEqual(['view-action', 'delete-action']);
        expect(tableOf().records[rowB - 1]['_readonly']).toBe(true);
        expect(titleEditorOf(rowB)).toBeUndefined();
        expect(actionIconNames(rowB)).toEqual(['view-action']);
      });

      it('收回 a 的 edit：不重新挂载，a 的行变只读、删除入口消失，新增关闭', async () => {
        await scoped.grants.set(GRANTS);
        const { container } = await renderScoped();
        expect(actionIconNames(rowOf(rows.a.id))).toEqual(['view-action', 'delete-action']);

        await act(async () => {
          await scoped.grants.set([{ scope: 'tenant:a', permissions: ['read'] }]);
        });

        await waitFor(() => {
          expect(tableOf().records[rowOf(rows.a.id) - 1]['_readonly']).toBe(true);
        });
        expect(actionIconNames(rowOf(rows.a.id))).toEqual(['view-action']);
        expect(container.textContent).not.toContain('+ 新增');
      });
    });

    describe('US-039 库级作用域：每一行都按本库的作用域判', () => {
      type TeamRow = EntityBase & { title: string };
      let team: AiaoRx;
      let rows: TeamRow[];

      const EDITOR = [{ scope: 'team:t1', permissions: ['read', 'edit'] }];
      /** 本库只有 read；别的团队有 edit：不算数 */
      const READER = [
        { scope: 'team:t1', permissions: ['read'] },
        { scope: 'team:t2', permissions: ['read', 'edit'] }
      ];

      beforeEach(async () => {
        const [Note] = cloneEntityClasses([TeamNote as unknown as EntityType]) as unknown as [
          new (data: Partial<TeamRow>) => TeamRow
        ];
        team = createInMemoryAiaoRx([Note as unknown as EntityType], undefined, { access: { scope: 'team:t1' } });
        await team.connect(IN_MEMORY_ADAPTER_NAME);
        const { firstValueFrom } = await import('rxjs');
        const teamAdapter = await firstValueFrom(team.localAdapter$);
        rows = [new Note({ title: 'first' }), new Note({ title: 'second' })];
        // 系统写：经适配器落库不判定
        await teamAdapter.mutations({
          create: new Map<EntityType, Set<EntityBase>>([[Note as unknown as EntityType, new Set(rows)]]),
          update: new Map(),
          remove: new Map()
        });
      });

      afterEach(async () => {
        cleanup();
        await team.disconnectAll();
      });

      /** 挂载 TeamNote 列表，等这次挂载的表格拿到两行 */
      async function renderTeam() {
        const utils = render(
          <AiaoRxProvider db={team}>
            <EntityList namespace='test' name='TeamNote' />
          </AiaoRxProvider>
        );
        await waitFor(() => {
          expect(getListTablesIn(utils.container)).toHaveLength(1);
          expect(tableOf().records).toHaveLength(2);
        });
        return utils;
      }

      const expectEditable = (container: HTMLElement): void => {
        expect(container.textContent).toContain('+ 新增');
        for (const row of rows) {
          const index = rowOf(row.id);
          expect(tableOf().records[index - 1]['_readonly']).toBeUndefined();
          expect(titleEditorOf(index)).toBeDefined();
          expect(actionIconNames(index)).toEqual(['view-action', 'delete-action']);
        }
      };

      const expectReadOnly = (container: HTMLElement): void => {
        expect(container.textContent).not.toContain('+ 新增');
        for (const row of rows) {
          const index = rowOf(row.id);
          expect(tableOf().records[index - 1]['_readonly']).toBe(true);
          expect(titleEditorOf(index)).toBeUndefined();
          expect(actionIconNames(index)).toEqual(['view-action']);
        }
      };

      it('本库的作用域有 edit：新增放行，每一行都可编辑、可删', async () => {
        await team.grants.set(EDITOR);
        const { container } = await renderTeam();

        expectEditable(container);
      });

      it('降为 read 再升回：不重新挂载，新增隐藏、所有行只读、删除入口消失，升回后恢复', async () => {
        await team.grants.set(EDITOR);
        const { container } = await renderTeam();
        expectEditable(container);

        await act(async () => {
          await team.grants.set(READER);
        });
        await waitFor(() => {
          expect(tableOf().records.every(r => r['_readonly'] === true)).toBe(true);
        });
        expectReadOnly(container);

        await act(async () => {
          await team.grants.set(EDITOR);
        });
        await waitFor(() => {
          expect(tableOf().records.every(r => r['_readonly'] === undefined)).toBe(true);
        });
        expectEditable(container);
      });
    });
  });

  it('initialFilter 合法 JSON 载入初始筛选，非法 JSON 静默忽略', async () => {
    await seedTodo('initial-filter-a');
    await seedTodo('initial-filter-b');

    const good = await renderList({
      initialFilter: JSON.stringify({
        combinator: 'and',
        rules: [{ field: 'title', operator: 'contains', value: 'initial-filter' }]
      })
    });
    await waitFor(() => {
      expect(good.container.querySelector('.badge-primary')?.textContent?.trim()).toBe('1');
    });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(2);
    });
    good.unmount();

    const bad = await renderList({ initialFilter: '{not-json' });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(2);
    });
    expect(bad.container.querySelector('.badge-primary')).toBeNull();
    bad.unmount();
  });

  it('换实体而初始条件没变时仍按初始条件查询，每次换只查一次', async () => {
    await seedTodo('keep-a');
    await seedTodo('other');
    const where = { combinator: 'and', rules: [{ field: 'title', operator: 'contains', value: 'keep' }] };
    const ui = await renderList({ initialFilter: JSON.stringify(where) });
    await waitFor(() => expect(tableOf().records).toHaveLength(1));
    fireEvent.click(ui.getByTestId('clear-filter'));
    await waitFor(() => expect(tableOf().records).toHaveLength(2));

    for (const [name, entity] of Object.entries({ Task, Todo })) {
      const queries = vi.spyOn(rx.entityManager.getRepository(entity as unknown as EntityType), 'findByCursor');
      ui.rerender(
        <AiaoRxProvider db={rx}>
          <EntityList namespace='public' name={name} initialFilter={JSON.stringify(where)} />
        </AiaoRxProvider>
      );
      await FLUSH();
      expect(queries.mock.calls.map(([options]) => options.where)).toEqual([where]);
      expect(ui.container.querySelector('.badge-primary')?.textContent?.trim()).toBe('1');
      queries.mockRestore();
    }
    await waitFor(() => expect(tableOf().records.map(record => record['title'])).toEqual(['keep-a']));
  });

  it('fixedQuery 单独生效，与用户筛选 AND 合并', async () => {
    await seedTodo('fixed-a');
    await seedTodo('fixed-b');
    await seedTodo('other');

    const { getByRole } = await renderList({
      fixedQuery: {
        combinator: 'and',
        rules: [{ field: 'title', operator: 'contains', value: 'fixed' }]
      }
    });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(2);
    });
    expect(
      tableOf()
        .records.map(r => r['title'])
        .sort()
    ).toEqual(['fixed-a', 'fixed-b']);

    // 固定 + 用户条件 AND 合并
    fireEvent.click(getByRole('button', { name: /^筛选/ }));
    const panel = getByRole('dialog', { name: '筛选' });
    const dialog = within(panel);
    configureContainsRule(panel);
    fireEvent.change(dialog.getByPlaceholderText('输入值'), {
      target: { value: 'fixed-a' }
    });
    fireEvent.click(dialog.getByRole('button', { name: '确定' }));
    await waitFor(() => {
      expect(tableOf().records.map(r => r['title'])).toEqual(['fixed-a']);
    });
  });

  it('未知实体：displayName 回退 name、列回退 actionsColumn、编辑与新增全部安全 no-op', async () => {
    const updatesBefore = adapter.changes.filter(c => c.type === 'UPDATE').length;

    const { container } = await renderList({ name: 'Ghost' });
    await FLUSH();

    expect(container.textContent).toContain('Ghost');
    expect(container.textContent).toContain('暂无数据');
    // 无实体类时按钮照常渲染，但点击为 no-op（createFormFieldConfigs 为空 → openCreateDialog 守卫）
    fireEvent.click([...container.querySelectorAll('button')].find(b => b.textContent?.includes('+ 新增'))!);
    await FLUSH();
    expect(document.querySelector('.rx-dialog-pane')).toBeNull();

    // 无实体类时 flushPending 直接返回，不产生任何变更
    const table = tableOf();
    act(() => {
      table.emit('change_cell_value', { col: 1, row: 1, changedValue: 'x' });
    });
    await FLUSH();
    expect(adapter.changes.filter(c => c.type === 'UPDATE').length - updatesBefore).toBe(0);
  });

  it('MANY_TO_MANY 模式渲染「+ 添加」按钮', async () => {
    await seedTodo('m2m-item');
    const { container } = await renderList({ relationKind: RelationKind.MANY_TO_MANY });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    expect(container.textContent).toContain('+ 添加');
    expect(container.textContent).not.toContain('+ 新增');
  });

  it('键盘：无历史时 Ctrl+Z / Ctrl+Shift+Z 不拦截（独立 AiaoRX 实例）', async () => {
    // 共享 rx 的历史变更日志跨用例只增不减，canUndo 不可控；
    // 用全新实例保证 undoCount 从 0 开始；用完 destroy 解除实体类全局绑定。
    const fresh = createInMemoryAiaoRx([Todo as unknown as EntityType]);
    await fresh.connect(IN_MEMORY_ADAPTER_NAME);
    try {
      const utils = render(
        <AiaoRxProvider db={fresh}>
          <EntityList namespace='public' name='Todo' />
        </AiaoRxProvider>
      );
      await waitFor(() => {
        expect(getLastListTable()).toBeInstanceOf(FakeListTable);
      });
      await FLUSH();

      const root = utils.container.querySelector('.rx-entity-list') as HTMLElement;
      expect(fireEvent.keyDown(root, { key: 'z', ctrlKey: true })).toBe(true);
      expect(fireEvent.keyDown(root, { key: 'z', ctrlKey: true, shiftKey: true })).toBe(true);
      utils.unmount();
    } finally {
      await fresh.destroy();
    }
  });

  it('键盘：Meta+Z 触发 undo；TEXTAREA/SELECT/其他键不拦截', async () => {
    await seedTodo('kb-guard');
    const { container } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    const table = tableOf();
    act(() => {
      table.emit('change_cell_value', { col: 2, row: 1, changedValue: 'after-meta' });
    });
    const undoBtn = () => container.querySelector('[aria-label^="撤销 (Ctrl+Z)"]') as HTMLButtonElement;
    await waitFor(() => {
      expect(undoBtn().disabled).toBe(false);
    });

    const root = container.querySelector('.rx-entity-list') as HTMLElement;
    expect(fireEvent.keyDown(root, { key: 'z', metaKey: true })).toBe(false);
    await waitFor(() => {
      expect(tableOf().records.map(r => r['title'])).toContain('kb-guard');
    });

    // TEXTAREA / SELECT 目标不拦截
    for (const tag of ['textarea', 'select'] as const) {
      const el = document.createElement(tag);
      root.appendChild(el);
      expect(fireEvent.keyDown(el, { key: 'z', ctrlKey: true })).toBe(true);
    }

    // 非 z 键不拦截
    expect(fireEvent.keyDown(root, { key: 'a', ctrlKey: true })).toBe(true);

    // 无修饰键的 z 键不拦截
    expect(fireEvent.keyDown(root, { key: 'z' })).toBe(true);
  });

  it('onCellChanged：actions 列忽略，同值与未知记录不落库', async () => {
    const target = await seedTodo('cell-guard');
    await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });
    const updatesBefore = adapter.changes.filter(c => c.type === 'UPDATE').length;
    const table = tableOf();
    const row = table.records.findIndex(r => r['id'] === target.id) + 1;

    // actions 列（col 6）忽略
    act(() => {
      table.emit('change_cell_value', { col: 6, row, changedValue: 'x' });
    });
    await FLUSH();
    expect(adapter.changes.filter(c => c.type === 'UPDATE').length - updatesBefore).toBe(0);

    // 同值编辑不产生 UPDATE
    const beforeSame = adapter.changes.filter(c => c.type === 'UPDATE').length;
    act(() => {
      table.emit('change_cell_value', { col: 2, row, changedValue: 'cell-guard' });
    });
    await FLUSH();
    expect(adapter.changes.filter(c => c.type === 'UPDATE').length - beforeSame).toBe(0);

    // 记录 id 不在列表 → flushPending 跳过
    const beforeGhost = adapter.changes.filter(c => c.type === 'UPDATE').length;
    act(() => {
      table.emit('change_cell_value', { col: 2, row: 99, changedValue: 'x' });
    });
    await FLUSH();
    expect(adapter.changes.filter(c => c.type === 'UPDATE').length - beforeGhost).toBe(0);
  });

  it('onIconClicked：未知动作与未知记录 id 安全忽略', async () => {
    const target = await seedTodo('icon-guard');
    await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });
    const table = tableOf();
    const row = table.records.findIndex(r => r['id'] === target.id) + 1;

    act(() => {
      table.emit('icon_click', { name: 'other-action', col: 2, row });
      table.emit('icon_click', { name: 'delete-action', col: 2, row: 99 });
    });
    await FLUSH();

    expect(tableOf().records).toHaveLength(1);
  });

  it('选择模式：alreadyLinkedIds 过滤已关联记录', async () => {
    const a = await seedTodo('linked-a');
    const b = await seedTodo('linked-b');
    const { container } = await renderList({ mode: 'select', alreadyLinkedIds: new Set([a.id]) });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    expect(tableOf().records.map(r => r['id'])).toEqual([b.id]);
    void container;
  });

  it('M2M 确认：父实体关系 add + save；无父实体安全 no-op', async () => {
    await seedTodo('m2m-a');
    await seedTodo('m2m-b');
    const add = vi.fn();
    const save = vi.fn().mockResolvedValue(undefined);
    const parent = { id: 'p1', save, children$: { add } };
    // 外层列表经 fixedQuery 只覆盖 m2m-a → 内层选择列表只剩 m2m-b 可选（已关联过滤语义）
    await renderList({
      parentEntity: parent as never,
      parentRelationName: 'children',
      relationKind: RelationKind.MANY_TO_MANY,
      fixedQuery: { combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'm2m-a' }] }
    });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    // 打开 M2M 选择对话框 → 勾选可选项 → 确认
    fireEvent.click([...document.querySelectorAll('button')].find(b => b.textContent?.includes('+ 添加'))!);
    await waitFor(() => {
      expect(document.querySelector('.rx-dialog-pane')).toBeTruthy();
    });

    // 内嵌列表的表格是最后创建的实例
    const inner = getLastListTable();
    await waitFor(() => {
      expect(inner.records).toHaveLength(1);
    });
    expect(inner.records[0]['title']).toBe('m2m-b');
    act(() => {
      inner.emit('checkbox_state_change', { col: 1, row: 1, checked: true });
    });
    fireEvent.click(
      [...document.querySelectorAll('.rx-dialog-pane button')].find(b => b.textContent?.trim() === '确认添加')!
    );

    await waitFor(() => {
      expect(add).toHaveBeenCalledTimes(1);
    });
    expect(add.mock.calls[0].length).toBe(1);
    await waitFor(() => {
      expect(save).toHaveBeenCalled();
    });

    // 无父实体：打开对话框后确认安全 no-op（parent undefined 分支）
    const lone = await renderList({ relationKind: RelationKind.MANY_TO_MANY });
    await waitFor(() => {
      expect(getLastListTable().records).toHaveLength(2);
    });
    fireEvent.click([...document.querySelectorAll('button')].find(b => b.textContent?.includes('+ 添加'))!);
    await waitFor(() => {
      expect(document.querySelectorAll('.rx-dialog-pane').length).toBe(1);
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(document.querySelectorAll('.rx-dialog-pane').length).toBe(0);
    });
    lone.unmount();
  });

  it('M2M 确认：草稿父实体只合并本地草稿，不 save', async () => {
    await seedTodo('m2m-draft-a');
    await seedTodo('m2m-draft-b');
    const draftAdd = vi.fn();
    const draftSave = vi.fn();
    const draftParent = { id: 'p3', save: draftSave, children$: { add: draftAdd } };
    await renderList({
      parentEntity: draftParent as never,
      parentRelationName: 'children',
      draftParentEntity: draftParent as never,
      relationKind: RelationKind.MANY_TO_MANY,
      fixedQuery: { combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'm2m-draft-a' }] }
    });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    fireEvent.click([...document.querySelectorAll('button')].find(b => b.textContent?.includes('+ 添加'))!);
    const inner = getLastListTable();
    await waitFor(() => {
      expect(inner.records).toHaveLength(1);
    });
    expect(inner.records[0]['title']).toBe('m2m-draft-b');
    act(() => {
      inner.emit('checkbox_state_change', { col: 1, row: 1, checked: true });
    });
    fireEvent.click(
      [...document.querySelectorAll('.rx-dialog-pane button')].find(b => b.textContent?.trim() === '确认添加')!
    );

    await waitFor(() => {
      expect(draftAdd).toHaveBeenCalled();
    });
    expect(draftSave).not.toHaveBeenCalled();
  });

  it('openM2mSelectDialog：打开真实对话框、重入被挡、取消后可重开', async () => {
    await seedTodo('m2m-dialog');
    const { container } = await renderList({ relationKind: RelationKind.MANY_TO_MANY });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    const addBtn = () => [...container.querySelectorAll('button')].find(b => b.textContent?.includes('+ 添加'))!;

    // 打开真实对话框
    fireEvent.click(addBtn());
    await waitFor(() => {
      expect(document.querySelectorAll('.rx-dialog-pane').length).toBe(1);
    });
    expect(document.querySelector('.rx-dialog-pane')?.textContent).toContain('添加Todo');

    // 已打开 → 重入被挡
    fireEvent.click(addBtn());
    expect(document.querySelectorAll('.rx-dialog-pane').length).toBe(1);

    // 取消关闭对话框后允许再次打开
    fireEvent.click(
      [...document.querySelectorAll('.rx-dialog-pane button')].find(b => b.textContent?.trim() === '取消')!
    );
    await waitFor(() => {
      expect(document.querySelectorAll('.rx-dialog-pane').length).toBe(0);
    });

    fireEvent.click(addBtn());
    await waitFor(() => {
      expect(document.querySelectorAll('.rx-dialog-pane').length).toBe(1);
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(document.querySelectorAll('.rx-dialog-pane').length).toBe(0);
    });
  });

  it('view-action 打开 edit 详情对话框并加载记录数据', async () => {
    await seedTodo('dialog-me');
    const { viewed } = await renderList();
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    const table = tableOf();
    act(() => {
      table.emit('icon_click', { name: 'view-action', col: 2, row: 1 });
    });

    await waitFor(() => {
      const dialog = document.querySelector('.rx-dialog-pane');
      expect(dialog).toBeTruthy();
      expect(dialog?.textContent).toContain('保存');
    });
    await waitFor(() => {
      const inputs = [...document.querySelectorAll('.rx-dialog-pane input')];
      expect(inputs.some(i => (i as HTMLInputElement).value === 'dialog-me')).toBe(true);
    });

    // 清理：Escape 关闭
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(document.querySelector('.rx-dialog-pane')).toBeNull();
    });
    void viewed;
  });

  it('只读行（系统表）view-action 以 view 模式打开详情：字段只读、无保存入口', async () => {
    await renderList({ namespace: 'rx', name: 'AiaoRxBranch' });
    await waitFor(() => {
      expect(tableOf().records.length).toBeGreaterThan(0);
    });
    const record = tableOf().records[0]!;
    expect(record['_readonly']).toBe(true);

    const table = tableOf();
    act(() => {
      table.emit('icon_click', { name: 'view-action', col: 2, row: 1 });
    });

    await waitFor(() => {
      const form = document.querySelector('.rx-dialog-pane form');
      expect(form?.textContent).toContain(record['id'] as string);
      expect(form?.querySelectorAll('input, select, textarea')).toHaveLength(0);
      expect(form?.textContent).not.toContain('保存');
    });

    fireEvent.click(document.querySelector('.rx-dialog-pane button[aria-label="关闭"]')!);
    await waitFor(() => {
      expect(document.querySelector('.rx-dialog-pane')).toBeNull();
    });
  });

  it('editChain 含记录 id 时 view-action 只 emit 不打开编辑对话框（防环）', async () => {
    const chained = await seedTodo('chained');
    const { viewed } = await renderList({ editChain: [chained.id] });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });

    const table = tableOf();
    act(() => {
      table.emit('icon_click', { name: 'view-action', col: 2, row: 1 });
    });
    await FLUSH();

    expect(viewed).toHaveLength(1);
    expect(document.querySelector('.rx-dialog-pane')).toBeNull();
  });

  it('草稿行 view-action 只 emit 不打开编辑对话框', async () => {
    await seedTodo('draft-victim');
    await seedTodo('draft-target');
    const draftParent = { id: 'p-draft', save: vi.fn(), children$: { add: vi.fn() } };
    const { container, viewed } = await renderList({
      parentEntity: draftParent as never,
      parentRelationName: 'children',
      draftParentEntity: draftParent as never,
      relationKind: RelationKind.MANY_TO_MANY,
      fixedQuery: { combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'draft-victim' }] }
    });
    await waitFor(() => {
      expect(tableOf().records).toHaveLength(1);
    });
    const outer = tableOf();

    // 行经 M2M 通道进入本地草稿集合（未落库，无法按 id 打开编辑）
    fireEvent.click([...container.querySelectorAll('button')].find(b => b.textContent?.includes('+ 添加'))!);
    const inner = getLastListTable();
    await waitFor(() => {
      expect(inner.records).toHaveLength(1);
    });
    expect(inner.records[0]['title']).toBe('draft-target');
    act(() => {
      inner.emit('checkbox_state_change', { col: 1, row: 1, checked: true });
    });
    fireEvent.click(
      [...document.querySelectorAll('.rx-dialog-pane button')].find(b => b.textContent?.trim() === '确认添加')!
    );
    await waitFor(() => {
      expect(outer.records.length).toBe(2);
    });

    // 外层表格首行是草稿副本 → view-action 只 emit 不打开
    act(() => {
      outer.emit('icon_click', { name: 'view-action', col: 2, row: 1 });
    });
    await FLUSH();

    expect(viewed).toHaveLength(1);
    expect(document.querySelector('.rx-dialog-pane')).toBeNull();
  });

  it('新增对话框：+ 新增 打开 create 详情对话框，保存后列表刷新', async () => {
    const { container } = await renderList();
    await waitFor(() => {
      expect(tableOf()).toBeInstanceOf(FakeListTable);
    });

    fireEvent.click([...container.querySelectorAll('button')].find(b => b.textContent?.includes('+ 新增'))!);
    await waitFor(() => {
      const dialog = document.querySelector('.rx-dialog-pane');
      expect(dialog?.textContent).toContain('新建Todo');
      expect(dialog?.querySelector('[role="tab"]')).toBeTruthy();
    });

    // create 模式：填必填字段（Todo.title 非必填）→ 保存 → 关闭并落库
    const titleInput = [...document.querySelectorAll('.rx-dialog-pane [data-field="title"] input')][0] as
      HTMLInputElement | undefined;
    fireEvent.change(titleInput!, { target: { value: 'created-via-dialog' } });
    fireEvent.click(
      [...document.querySelectorAll('.rx-dialog-pane button')].find(b => b.textContent?.trim() === '保存')!
    );

    await waitFor(async () => {
      expect(await findTitles()).toContain('created-via-dialog');
    });
    await waitFor(() => {
      expect(document.querySelector('.rx-dialog-pane')).toBeNull();
    });
  });

  it('级联新增：draftParentEntity 存在时表单保存进本地草稿（不落库）', async () => {
    const draftParent = { id: 'p-cascade', save: vi.fn(), children$: { add: vi.fn() } };
    const { container } = await renderList({
      parentEntity: draftParent as never,
      parentRelationName: 'children',
      draftParentEntity: draftParent as never
    });
    await waitFor(() => {
      expect(tableOf()).toBeInstanceOf(FakeListTable);
    });

    fireEvent.click([...container.querySelectorAll('button')].find(b => b.textContent?.includes('+ 新增'))!);
    await waitFor(() => {
      expect(document.querySelector('.rx-dialog-pane')).toBeTruthy();
    });

    fireEvent.change(
      [...document.querySelectorAll('.rx-dialog-pane [data-field="title"] input')][0] as HTMLInputElement,
      { target: { value: 'draft-child' } }
    );
    fireEvent.click(
      [...document.querySelectorAll('.rx-dialog-pane button')].find(b => b.textContent?.trim() === '保存')!
    );

    // 级联新增：父关系 add + 本地草稿并入列表（不写 DB）
    await waitFor(() => {
      expect(tableOf().records.some(r => r['title'] === 'draft-child')).toBe(true);
    });
    expect(await findTitles()).not.toContain('draft-child');
    void container;
  });

  describe('手动排序（US-028 阶段 B）', () => {
    /** 钉住「进行中」一组：Task 按 completed 分组排序 */
    const ACTIVE_ONLY = {
      combinator: 'and' as const,
      rules: [{ field: 'completed', operator: '=', value: false }]
    };
    const taskRepo = () => rx.entityManager.getRepository(Task as unknown as EntityType);

    afterEach(() => {
      vi.restoreAllMocks();
    });

    async function seedTasks(...titles: string[]): Promise<void> {
      for (const title of titles) await new Task({ title, completed: false }).save();
    }

    const tableTitles = (): unknown[] => tableOf().records.map(r => r['title']);
    const dragEnabled = (): boolean => isRowDragEnabled(tableOf() as never);

    /** 数据库里进行中任务的手动顺序（不带 orderBy，核心补默认排序） */
    const dbTaskTitles = async (): Promise<string[]> => {
      const seen: string[][] = [];
      const subscription = taskRepo()
        .find({ where: ACTIVE_ONLY } as never)
        .subscribe(rows => seen.push(rows.map(r => (r as unknown as { title: string }).title)));
      await FLUSH();
      await FLUSH();
      subscription.unsubscribe();
      return seen.at(-1) ?? [];
    };

    /** 挂载钉住单组的 Task 列表，等三行按手动顺序显示且拖拽可用 */
    async function renderActiveTasks() {
      await seedTasks('甲', '乙', '丙');
      const utils = await renderList({ name: 'Task', fixedQuery: ACTIVE_ONLY });
      await waitFor(() => {
        expect(tableTitles()).toEqual(['甲', '乙', '丙']);
        expect(dragEnabled()).toBe(true);
      });
      return utils;
    }

    it('分组排序实体没有钉住单组时不显示手柄，被拒的拖放零写入并恢复原顺序', async () => {
      await seedTasks('甲', '乙');
      const reorder = vi.spyOn(taskRepo(), 'reorder');
      await renderList({ name: 'Task' });
      await waitFor(() => {
        expect(tableTitles()).toEqual(['甲', '乙']);
      });
      expect(dragEnabled()).toBe(false);

      act(() => tableOf().dragRow(2, 1));
      await FLUSH();

      expect(tableTitles()).toEqual(['甲', '乙']);
      expect(reorder).not.toHaveBeenCalled();
    });

    it('钉住单组后按手动顺序显示，拖放按界面上的邻居落库', async () => {
      await renderActiveTasks();

      act(() => tableOf().dragRow(3, 1));

      await waitFor(async () => {
        expect(await dbTaskTitles()).toEqual(['丙', '甲', '乙']);
      });
      await waitFor(() => {
        expect(tableTitles()).toEqual(['丙', '甲', '乙']);
        expect(dragEnabled()).toBe(true);
      });
    });

    it('按列排序时收起手柄，回到默认排序后恢复', async () => {
      await renderActiveTasks();

      act(() => tableOf().emit('sort_click', { field: 'title', order: 'desc' }));
      await waitFor(() => {
        expect(dragEnabled()).toBe(false);
      });

      act(() => tableOf().emit('sort_click', { field: 'title', order: 'normal' }));
      await waitFor(() => {
        expect(tableTitles()).toEqual(['甲', '乙', '丙']);
        expect(dragEnabled()).toBe(true);
      });
    });

    it('有未完成的行内编辑时收起手柄，落库后恢复', async () => {
      await renderActiveTasks();
      const reorder = vi.spyOn(taskRepo(), 'reorder');
      const row = tableOf().records.findIndex(r => r['title'] === '乙') + 1;
      const col = tableOf().columns.findIndex(column => column['field'] === 'title') + 1;

      act(() => {
        tableOf().emit('change_cell_value', { col, row, changedValue: '乙改' });
        // 同一同步段里的拖放：编辑还在排队，判定为不允许
        tableOf().dragRow(3, 1);
      });

      await waitFor(() => {
        expect(tableTitles()).toEqual(['甲', '乙改', '丙']);
        expect(dragEnabled()).toBe(true);
      });
      expect(reorder).not.toHaveBeenCalled();
    });

    it('落库失败时显示错误并恢复原顺序，下一次拖放照常可用', async () => {
      const { container } = await renderActiveTasks();
      const reorder = vi.spyOn(taskRepo(), 'reorder').mockRejectedValueOnce(new Error('写入被拒'));

      act(() => tableOf().dragRow(3, 1));

      await waitFor(() => {
        expect(container.querySelector('[role="alert"]')?.textContent).toContain('写入被拒');
        expect(tableTitles()).toEqual(['甲', '乙', '丙']);
        expect(dragEnabled()).toBe(true);
      });

      act(() => tableOf().dragRow(1, 3));
      await waitFor(async () => {
        expect(await dbTaskTitles()).toEqual(['乙', '丙', '甲']);
      });
      await waitFor(() => {
        expect(container.querySelector('[role="alert"]')).toBeNull();
      });
      expect(reorder).toHaveBeenCalledTimes(2);
    });

    it('重排落库中拒绝新的拖放（不排队），落定后手柄恢复', async () => {
      await renderActiveTasks();
      const repo = taskRepo();
      const original = repo.reorder.bind(repo);
      let release: () => void = () => undefined;
      const gate = new Promise<void>(resolve => (release = resolve));
      const reorder = vi
        .spyOn(repo, 'reorder')
        .mockImplementationOnce((...args: Parameters<typeof original>) => gate.then(() => original(...args)));

      act(() => {
        tableOf().dragRow(3, 1);
        tableOf().dragRow(1, 3);
      });
      await waitFor(() => {
        expect(dragEnabled()).toBe(false);
      });
      expect(reorder).toHaveBeenCalledOnce();

      act(() => release());
      await waitFor(async () => {
        expect(await dbTaskTitles()).toEqual(['丙', '甲', '乙']);
      });
      await waitFor(() => {
        expect(tableTitles()).toEqual(['丙', '甲', '乙']);
        expect(dragEnabled()).toBe(true);
      });
    });

    it('重排落库期间表格保持拖放后的顺序：不重设记录，由活查询刷新', async () => {
      await renderActiveTasks();
      const repo = taskRepo();
      const original = repo.reorder.bind(repo);
      let release: () => void = () => undefined;
      const gate = new Promise<void>(resolve => (release = resolve));
      vi.spyOn(repo, 'reorder').mockImplementationOnce((...args: Parameters<typeof original>) =>
        gate.then(() => original(...args))
      );
      const setRecordsCalls = tableOf().setRecordsCalls;

      act(() => tableOf().dragRow(3, 1));
      await waitFor(() => {
        expect(dragEnabled()).toBe(false);
      });
      expect(tableTitles()).toEqual(['丙', '甲', '乙']);
      expect(tableOf().setRecordsCalls).toBe(setRecordsCalls);

      act(() => release());
      await waitFor(() => {
        expect(dragEnabled()).toBe(true);
      });
      expect(tableTitles()).toEqual(['丙', '甲', '乙']);
      expect(await dbTaskTitles()).toEqual(['丙', '甲', '乙']);
    });

    it('AC#7 update: system 的可排序实体整表不开手柄，强制拖放零写入、sortOrder 不变', async () => {
      for (const title of ['甲', '乙']) await new LockedTask({ title }).save();
      const reorder = vi.spyOn(rx.entityManager.getRepository(LockedTask as unknown as EntityType), 'reorder');
      await renderList({ namespace: 'test', name: 'LockedTask' });
      await waitFor(() => {
        expect(tableTitles()).toEqual(['甲', '乙']);
        expect(tableOf().records.every(r => r['_readonly'] === true)).toBe(true);
      });
      const keys = tableOf().records.map(r => r['sortOrder']);
      expect(dragEnabled()).toBe(false);

      act(() => tableOf().dragRow(2, 1));
      await FLUSH();

      await waitFor(() => {
        expect(tableTitles()).toEqual(['甲', '乙']);
      });
      expect(tableOf().records.map(r => r['sortOrder'])).toEqual(keys);
      expect(reorder).not.toHaveBeenCalled();
    });
  });

  describe('onDirtyChange：新增 / 编辑表单的未保存输入交给宿主', () => {
    /** 挂载带 onDirtyChange 的列表，按顺序记下每次通知。 */
    async function renderDirtyList() {
      const reports: boolean[] = [];
      const utils = render(
        <AiaoRxProvider db={rx}>
          <EntityList namespace='public' name='Todo' onDirtyChange={dirty => reports.push(dirty)} />
        </AiaoRxProvider>
      );
      await waitFor(() => expect(getLastListTable()).toBeInstanceOf(FakeListTable));
      await FLUSH();
      return { ...utils, reports };
    }
    const pane = (): HTMLElement | null => document.querySelector('.rx-dialog-pane');
    const titleInput = (): HTMLInputElement => pane()!.querySelector('[data-field="title"] input') as HTMLInputElement;
    const dialogButton = (text: string): HTMLElement =>
      [...pane()!.querySelectorAll('button')].find(button => button.textContent?.trim() === text)!;
    async function openCreate(container: HTMLElement): Promise<void> {
      fireEvent.click([...container.querySelectorAll('button')].find(b => b.textContent?.includes('+ 新增'))!);
      await waitFor(() => expect(pane()?.querySelector('[data-field="title"] input')).toBeTruthy());
    }
    async function openEdit(title: string): Promise<void> {
      await waitFor(() => expect(tableOf().records).toHaveLength(1));
      act(() => tableOf().emit('icon_click', { name: 'view-action', col: 2, row: 1 }));
      await waitFor(() =>
        expect(pane()?.querySelector<HTMLInputElement>('[data-field="title"] input')?.value).toBe(title)
      );
    }

    it('新增对话框随内容定高，最高不超过视口', async () => {
      const { container } = await renderDirtyList();
      await openCreate(container);
      const overlay = pane()!;
      expect(overlay.style.height).toBe('');
      expect(overlay.style.minHeight).toBe('');
      expect(overlay.style.maxHeight).toBe('calc(100dvh - 1rem)');
    });

    it('新增对话框：输入后报 true，继续输入不重复通知，取消后回到 false', async () => {
      const { container, reports } = await renderDirtyList();
      await openCreate(container);
      expect(reports).toEqual([]);

      fireEvent.change(titleInput(), { target: { value: '甲' } });
      fireEvent.change(titleInput(), { target: { value: '甲乙' } });
      expect(reports).toEqual([true]);

      fireEvent.click(dialogButton('取消'));
      await waitFor(() => expect(pane()).toBeNull());
      expect(reports).toEqual([true, false]);
    });

    it('新增对话框：改回原值不算未保存；保存成功后回到 false，记录落库', async () => {
      const { container, reports } = await renderDirtyList();
      await openCreate(container);

      fireEvent.change(titleInput(), { target: { value: '甲' } });
      fireEvent.change(titleInput(), { target: { value: '' } });
      expect(reports).toEqual([true, false]);

      fireEvent.change(titleInput(), { target: { value: 'dirty-then-saved' } });
      fireEvent.click(dialogButton('保存'));
      await waitFor(() => expect(pane()).toBeNull());
      expect(reports).toEqual([true, false, true, false]);
      await waitFor(async () => expect(await findTitles()).toContain('dirty-then-saved'));
    });

    it('编辑对话框：修改后报 true，Escape 关闭回到 false，记录不变', async () => {
      await seedTodo('edit-me');
      const { reports } = await renderDirtyList();
      await openEdit('edit-me');

      fireEvent.change(titleInput(), { target: { value: 'edited-but-closed' } });
      expect(reports).toEqual([true]);

      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(pane()).toBeNull());
      expect(reports).toEqual([true, false]);
      expect(await findTitles()).toEqual(['edit-me']);
    });

    it('编辑对话框：保存成功回到 false', async () => {
      await seedTodo('before-save');
      const { reports } = await renderDirtyList();
      await openEdit('before-save');

      fireEvent.change(titleInput(), { target: { value: 'after-save' } });
      fireEvent.click(dialogButton('保存'));
      await waitFor(() => expect(pane()).toBeNull());
      expect(reports).toEqual([true, false]);
      await waitFor(async () => expect(await findTitles()).toEqual(['after-save']));
    });

    it('保存成功的提示定时器随卸载清掉，不留到测试环境拆掉之后才触发', async () => {
      // 提示 2 秒后自动消失。定时器要是卸载后才触发，就往已卸载的组件里 setState；整份 spec 跑完、环境拆掉之后触发，
      // React 读 window 会抛 ReferenceError，vitest 记成 Unhandled Error，任务退出码非零（CI 与本地都出现过，间歇）。
      const realSetTimeout = globalThis.setTimeout;
      const toastTimers: unknown[] = [];
      const setSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
        handler: TimerHandler,
        timeout?: number,
        ...args: unknown[]
      ) => {
        const id = realSetTimeout(handler as never, timeout, ...args);
        if (timeout === 2000) toastTimers.push(id);
        return id;
      }) as never);
      const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
      try {
        await seedTodo('toast-me');
        const { unmount } = await renderDirtyList();
        await openEdit('toast-me');
        fireEvent.change(titleInput(), { target: { value: 'toast-saved' } });
        fireEvent.click(dialogButton('保存'));
        await waitFor(() => expect(document.querySelector('[data-testid="save-toast"]')).not.toBeNull());
        expect(toastTimers).toHaveLength(1);

        unmount();
        expect(clearSpy).toHaveBeenCalledWith(toastTimers[0]);
      } finally {
        setSpy.mockRestore();
        clearSpy.mockRestore();
      }
    });

    it('卸载时仍有未保存输入：补发一次 false，宿主不会停在 true', async () => {
      const { container, reports, unmount } = await renderDirtyList();
      await openCreate(container);
      fireEvent.change(titleInput(), { target: { value: '没保存就离开' } });
      expect(reports).toEqual([true]);

      unmount();
      expect(reports).toEqual([true, false]);
    });

    it('不传 onDirtyChange 照常编辑与保存', async () => {
      const { container } = await renderList();
      await openCreate(container);
      fireEvent.change(titleInput(), { target: { value: 'no-listener' } });
      fireEvent.click(dialogButton('保存'));
      await waitFor(() => expect(pane()).toBeNull());
      await waitFor(async () => expect(await findTitles()).toContain('no-listener'));
    });
  });

  it('注册表条目不是构造器时新增提交安全 no-op（不抛 TypeError）', async () => {
    // 元数据经原型链仍可读（Object.create(Todo)），但 `new cls(data)` 会抛 TypeError ——
    // handleCreateSubmit 的 typeof 守卫应把这类损坏注册表降级为静默 no-op。
    const corrupt = createInMemoryAiaoRx([Object.create(Todo) as unknown as EntityType]);
    await corrupt.connect(IN_MEMORY_ADAPTER_NAME);
    try {
      const { container } = render(
        <AiaoRxProvider db={corrupt}>
          <EntityList namespace='public' name='Todo' />
        </AiaoRxProvider>
      );
      await waitFor(() => {
        expect(getLastListTable()).toBeInstanceOf(FakeListTable);
      });
      await FLUSH();

      fireEvent.click([...container.querySelectorAll('button')].find(b => b.textContent?.includes('+ 新增'))!);
      await waitFor(() => {
        expect(document.querySelector('.rx-dialog-pane')).toBeTruthy();
      });

      fireEvent.change(
        [...document.querySelectorAll('.rx-dialog-pane [data-field="title"] input')][0] as HTMLInputElement,
        { target: { value: 'should-not-save' } }
      );
      fireEvent.click(
        [...document.querySelectorAll('.rx-dialog-pane button')].find(b => b.textContent?.trim() === '保存')!
      );

      await FLUSH();
      expect(tableOf().records.some(r => r['title'] === 'should-not-save')).toBe(false);
    } finally {
      await corrupt.destroy();
    }
  });
});
