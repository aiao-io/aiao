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
import {
  isRowDragEnabled,
  type EntityListDataSource,
  type EntityRowDecorator,
  type EntityTableRecord
} from '@aiao/rx-model';
import { Account, AuditLog, Contract, Invoice, Task, TenantNote, Todo } from '@aiao/rx-test/entities';
import { mount } from '@vue/test-utils';
import axe from 'axe-core';
import { of } from 'rxjs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import EntityList from '../../entity-list/EntityList.vue';
import QueryTable from '../../entity-table/QueryTable.vue';
import { FakeListTable } from '../testing/fake-vtable';
import { createInMemoryAiaoRx, IN_MEMORY_ADAPTER_NAME, InMemoryAiaoRxAdapter } from '../testing/in-memory-rx';
import { mountWithAiaoRx } from '../testing/mount-utils';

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

type ListVM = InstanceType<typeof EntityList> & {
  rx: AiaoRx;
  confirmDelete: () => Promise<void>;
  displayName: string;
  isCreateBlocked: boolean;
  isQueryActive: boolean;
  isSelectMode: boolean;
  isM2m: boolean;
  filteredCount: number;
  undoCount: number;
  redoCount: number;
  canUndo: boolean;
  canRedo: boolean;
  pendingQuery: { combinator: 'and' | 'or'; rules: unknown[] };
  pendingQueryValid: boolean;
  filterQuery: { combinator: 'and' | 'or'; rules: unknown[] };
  selectedCount: number;
  m2mAlreadyLinkedIds: Set<string>;
  tableRecords: EntityTableRecord[];
  tableColumns: Array<{ field?: string; title?: string }>;
  createFormFieldConfigs: unknown[];
  queryBuilderFields: unknown[];
  loadMore: (() => void) | undefined;
  sortState: { field: string; order: string };
  toggleFilterPopover(): void;
  applyFilter(): void;
  resetFilter(): void;
  onQueryChange(query: { combinator: 'and' | 'or'; rules: unknown[] } | undefined): void;
  onValidationChange(result: {
    valid: boolean;
    errors?: Array<{ field: string; rule: string; message: string }>;
  }): void;
  onCellChanged(event: { col: number; row: number; field: string; value: unknown; record: EntityTableRecord }): void;
  onBatchUpdated(mutations: Array<{ recordId: string; changes: Record<string, unknown> }>): void;
  onIconClicked(event: { name: string; record: EntityTableRecord }): Promise<void>;
  onRowDeleted(event: EntityTableRecord): Promise<void>;
  onSortClicked(event: { field: unknown; order: unknown }): void;
  undo(): void;
  redo(): void;
  openCreateDialog(): void;
  openM2mSelectDialog(): void;
  onM2mSelectionConfirmed(entities: unknown[]): void;
  m2mCancelSelection(): void;
  confirmSelection(): void;
  cancelSelection(): void;
};

/**
 * EntityList —— **真实组件源码**（对齐 Angular 侧）。
 *
 * 覆盖 namespace/name → useInfiniteScroll 无限滚动加载、行内编辑批量合并
 * （真实 VTable 事件 → cellChanged → enqueue → entityManager.mutations）、
 * 撤销/重做（真实 @aiao/rx-plugin-history）、筛选弹层（内置 QueryBuilder）、
 * 选择模式 selectionConfirmed 输出与行删除。数据源为 `@aiao/rx-test/entities` 的
 * Todo 实体 + 内存本地适配器，查询语义全部来自 @aiao/rx 核心。
 */

describe('EntityList（真实组件）', () => {
  let rx: AiaoRx;
  let adapter: InMemoryAiaoRxAdapter;
  const mounted: Array<ReturnType<typeof mount>> = [];

  beforeAll(async () => {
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
      Todo,
      Task,
      Account,
      AuditLog,
      Invoice,
      Contract,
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

  afterEach(() => {
    for (const wrapper of mounted.splice(0)) {
      wrapper.unmount();
    }
  });

  /** 落库一条 Todo 并返回实例。 */
  async function seedTodo(title: string, completed = false): Promise<Todo> {
    const todo = new Todo({ title, completed });
    await todo.save();
    return todo;
  }

  /** 挂载列表组件并等待首页加载完成。 */
  async function renderList(
    inputs: Partial<{
      namespace: string;
      name: string;
      mode: 'default' | 'select';
      actionsMaxWidth: number | string;
      attachTo: HTMLElement;
    }> = {}
  ) {
    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      attachTo: inputs.attachTo,
      props: {
        namespace: inputs.namespace ?? 'public',
        name: inputs.name ?? 'Todo',
        actionsMaxWidth: inputs.actionsMaxWidth,
        ...(inputs.mode ? { mode: inputs.mode } : {})
      }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    await FLUSH();
    return {
      wrapper,
      child,
      component,
      confirmed: () => ((child.emitted('selectionConfirmed') as unknown as unknown[][]) ?? []).map(e => e[0]),
      cancelled: () => (child.emitted('selectionCancelled') as unknown as unknown[]) ?? [],
      viewed: () => ((child.emitted('viewEntity') as unknown as unknown[][]) ?? []).map(e => e[0])
    };
  }

  /** 列表渲染树里的真实表格引擎实例（entity-list → query-table → entity-table）。 */
  function tableOf(child: ReturnType<typeof mountWithAiaoRx>['child']): FakeListTable {
    return child.findComponent(QueryTable).vm.tableInstance as unknown as FakeListTable;
  }

  it('独立数据源首屏显示列表工具栏，加载完成才显示空态', async () => {
    const source = { displayName: '工单', fields: [], records: [], view: vi.fn() };
    const { wrapper } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Ticket', dataSource: { ...source, loading: true } }
    });
    mounted.push(wrapper);
    expect(wrapper.get('[data-entity-list-toolbar]').text()).toContain('工单');
    expect(wrapper.find('.loading-spinner').exists()).toBe(true);
    expect(wrapper.find('[data-testid="entity-empty-state"]').exists()).toBe(false);
    await wrapper.setProps({ dataSource: source });
    expect(wrapper.find('.loading-spinner').exists()).toBe(false);
    expect(wrapper.find('[data-testid="entity-empty-state"]').exists()).toBe(true);
  });

  it('操作列按内容自动计算宽度，并响应最大宽度设置变化', async () => {
    const { wrapper, child } = await renderList({ actionsMaxWidth: 180 });
    const column = () => tableOf(child).columns.find(column => column['field'] === 'actions');
    expect(column()).toMatchObject({ width: 'auto', maxWidth: 180 });
    expect(column()?.['minWidth']).toBeUndefined();

    await wrapper.setProps({ actionsMaxWidth: 120 });
    await FLUSH();
    expect(column()?.['maxWidth']).toBe(120);
  });

  const repoOf = () => rx.entityManager.getRepository(Todo as unknown as EntityType);

  it('字段配置、查询排序与分组通过工具栏生效', async () => {
    await seedTodo('beta', false);
    await seedTodo('alpha', true);
    const { wrapper, child } = await renderList({ attachTo: document.body });
    const originalFields = tableOf(child).columns.map(column => column['field']);
    const defaultIds = tableOf(child).records.map(record => record['id']);
    const title = String(tableOf(child).columns.find(column => column['field'] === 'title')?.['title']);
    const button = (text: string) =>
      [...document.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;
    const control = (label: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
    const click = async (element: HTMLElement) => {
      element.click();
      await FLUSH();
    };
    const open = async (label: string) => {
      const root = child.element as HTMLElement;
      const trigger = [...root.querySelectorAll<HTMLButtonElement>('button[data-slot="popover-trigger"]')].find(item =>
        item.textContent?.trim().startsWith(label)
      )!;
      if (trigger.getAttribute('aria-expanded') === 'true') return;
      trigger.focus();
      await click(trigger);
    };
    const pick = async (label: string, name: string) => {
      await click(control(label));
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        item => item.textContent?.trim() === name
      )!;
      await click(option);
    };
    await open('字段配置');
    const queries = vi.spyOn(repoOf(), 'findByCursor');
    await click(control(`显示${title}`));
    await FLUSH();
    expect(tableOf(child).columns.some(column => column['field'] === 'title')).toBe(false);
    expect(queries).not.toHaveBeenCalled();
    queries.mockRestore();
    await click(control(`显示${title}`));
    control(`拖动${title}排序`).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    await FLUSH();
    expect(tableOf(child).columns.findIndex(column => column['field'] === 'title')).toBe(
      originalFields.indexOf('title') - 1
    );
    await open('排序');
    await pick('添加排序字段', title);
    await FLUSH();
    expect(tableOf(child).records.map(record => record['title'])).toEqual(['alpha', 'beta']);
    await pick(`${title}排序方向`, '降序');
    await FLUSH();
    expect(tableOf(child).records.map(record => record['title'])).toEqual(['beta', 'alpha']);
    const completedTitle = String(tableOf(child).columns.find(column => column['field'] === 'completed')?.['title']);
    await pick('添加排序字段', completedTitle);
    await pick(`${completedTitle}排序方向`, '降序');
    await click(control(`提高${completedTitle}排序优先级`));
    await FLUSH();
    expect(tableOf(child).records.map(record => record['title'])).toEqual(['alpha', 'beta']);
    await click(control(`移除${completedTitle}排序`));
    await FLUSH();
    expect(tableOf(child).records.map(record => record['title'])).toEqual(['beta', 'alpha']);
    await open('分组');
    await pick('分组字段', completedTitle);
    await FLUSH();
    expect(tableOf(child).options['groupBy']).toEqual(['completed']);
    expect(tableOf(child).records).toHaveLength(2);
    expect(isRowDragEnabled(tableOf(child) as never)).toBe(false);
    await pick('分组字段', '不分组');
    await FLUSH();
    expect(tableOf(child).options['groupBy']).toBeUndefined();
    await open('排序');
    await click(button('清除排序'));
    await FLUSH();
    expect(tableOf(child).records.map(record => record['id'])).toEqual(defaultIds);
    await open('字段配置');
    const fields = [...document.querySelectorAll<HTMLButtonElement>('[role=switch]')];
    for (const field of fields.slice(1)) {
      if (field.getAttribute('aria-checked') === 'true') await click(field);
    }
    expect(fields[0].disabled).toBe(true);
    expect(tableOf(child).columns).toHaveLength(2);
    await click(button('重置字段'));
    expect(tableOf(child).columns.map(column => column['field'])).toEqual(originalFields);
    await open('分组');
    await pick('分组字段', completedTitle);
    await wrapper.setProps({ name: 'Task' });
    await FLUSH();
    expect(tableOf(child).options['groupBy']).toBeUndefined();
    await wrapper.setProps({ name: 'Todo' });
    await FLUSH();
    expect(tableOf(child).columns.map(column => column['field'])).toEqual(originalFields);
  });

  /**
   * 查询实体当前落库的 title 列表（升序）。
   *
   * @remarks 活查询任务可能跨用例驻留（历史管理器/未退订订阅持有），
   * 首次发射可能是热启动的旧缓存 —— 等增量合并落地后取最后一次发射。
   */
  it('切换实体时清理选择状态，避免旧实体的 id 带入新列表', async () => {
    await seedTodo('selection-reset');
    const { wrapper, child, component } = await renderList({ mode: 'select' });
    await vi.waitFor(() => expect(component.tableRecords).toHaveLength(1));

    const record = component.tableRecords[0];
    component.onCellChanged({ col: 1, row: 1, field: '__selected', value: true, record });
    expect(component.selectedCount).toBe(1);

    await wrapper.setProps({ name: 'Task' });
    await FLUSH();
    await FLUSH();

    expect(component.selectedCount).toBe(0);
    expect(component.tableRecords).toEqual([]);
    expect(child.text()).not.toContain('已选 1 项');
  });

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

  it('namespace/name 输入驱动 useInfiniteScroll 加载真实数据', async () => {
    await seedTodo('alpha');
    await seedTodo('beta');

    const { wrapper, component } = await renderList();
    await FLUSH();

    expect(wrapper.element.textContent).toContain('Todo');
    expect(component.tableRecords).toHaveLength(2);
    const titles = component.tableRecords.map(r => r['title']).sort();
    expect(titles).toEqual(['alpha', 'beta']);
  });

  it('行内编辑经真实事件链（VTable → cellChanged → mutations）批量合并落库', async () => {
    const a = await seedTodo('before-edit');
    const { child, component } = await renderList();
    await FLUSH();

    // 真实事件链：表格引擎事件 → EntityTable → QueryTable → 本组件
    const table = tableOf(child);
    const columns = component.tableColumns as Array<{ field?: string }>;
    const titleCol = columns.findIndex(c => c.field === 'title') + 1;
    const completedCol = columns.findIndex(c => c.field === 'completed') + 1;
    const row = component.tableRecords.findIndex(r => r['id'] === a.id) + 1;

    // 同一行两个字段的连续编辑：进入同一个合并批次
    table.emit('change_cell_value', { col: titleCol, row, changedValue: 'merged-title' });
    table.emit('checkbox_state_change', { col: completedCol, row, checked: true });
    await FLUSH();

    expect(await findTitles()).toEqual(['merged-title']);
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
    await vi.waitFor(() => {
      expect(component.tableRecords[0]['title']).toBe('merged-title');
    });
  });

  it('undo / redo 恢复与重放行内编辑（真实历史插件）', async () => {
    await seedTodo('undo-me');
    const { component } = await renderList();
    await FLUSH();
    const before = component.undoCount;

    component.onCellChanged({
      col: 1,
      row: 1,
      field: 'title',
      value: 'changed',
      record: component.tableRecords[0]
    });
    // 变更行 → 历史活查询 → undoCount$ 是异步增量链，轮询等待收敛
    await vi.waitFor(() => {
      expect(component.undoCount).toBe(before + 1);
    });
    expect(component.canUndo).toBe(true);

    component.undo();
    await vi.waitFor(() => {
      expect(component.tableRecords.map(r => r['title'])).toContain('undo-me');
    });
    // 表格数据（活查询）与重做计数（historyScope.redoCount$）是两条异步流：数据先回来，计数后到
    await vi.waitFor(() => {
      expect(component.canRedo).toBe(true);
    });

    component.redo();
    await vi.waitFor(() => {
      expect(component.tableRecords.map(r => r['title'])).toContain('changed');
    });
  });

  it('重做的结果先被另一个查询读到时，列表仍更新到新值', async () => {
    await seedTodo('undo-me');
    const { component } = await renderList();
    await FLUSH();
    const before = component.undoCount;
    component.onCellChanged({
      col: 1,
      row: 1,
      field: 'title',
      value: 'changed',
      record: component.tableRecords[0]
    });
    await vi.waitFor(() => {
      expect(component.undoCount).toBe(before + 1);
    });
    component.undo();
    await vi.waitFor(() => {
      expect(component.tableRecords.map(r => r['title'])).toContain('undo-me');
      expect(component.canRedo).toBe(true);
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
    component.redo();

    await vi.waitFor(() => {
      expect(backfilled).toEqual(['changed']);
      expect(component.tableRecords.map(r => r['title'])).toContain('changed');
    });
  });

  it('撤销与重做按钮的无障碍名称包含可见次数', async () => {
    const versionManager = (rx as unknown as { versionManager: { history(): HistoryScopeAPI } }).versionManager;
    const history = vi.spyOn(versionManager, 'history').mockReturnValue({
      ...versionManager.history(),
      undoCount$: of(2),
      redoCount$: of(3)
    });
    try {
      const { wrapper } = await renderList();
      const button = (name: string) => wrapper.element.querySelector(`[aria-label="${name}"]`);
      expect(button('撤销 (Ctrl+Z) 2')?.textContent).toContain('2');
      expect(button('重做 (Ctrl+Shift+Z) 3')?.textContent).toContain('3');
    } finally {
      history.mockRestore();
    }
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
      const { wrapper } = await renderList();
      const button = (label: string) => wrapper.find(`[aria-label="${label}"]`).element as HTMLButtonElement;
      expect(button('撤销 (Ctrl+Z) 0').disabled).toBe(true);
      expect(button('撤销 (Ctrl+Z) 0').title).toBe('更早的改动已被分支 feature 继承，撤销不了');
      expect(button('重做 (Ctrl+Shift+Z) 0').title).toBe('要重做的改动已被分支 feature 继承，重做不了');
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
      const { wrapper } = await renderList();
      const redo = wrapper.find('[aria-label="重做 (Ctrl+Shift+Z) 0"]').element as HTMLButtonElement;
      expect(redo.disabled).toBe(true);
      expect(redo.title).toBe('撤销之后推送过，这一步不能再重做；要改回来，请重新改一次');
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

  it.each(['initialFilter', 'fixedQuery'] as const)('%s 只过滤主表，关联下拉保留全部候选', async input => {
    const account = new Account({ name: '候选账户' });
    await account.save();
    await new Contract({ title: '匹配合同', accountId: account.id }).save();
    await new Contract({ title: '其他合同', accountId: account.id }).save();
    const filter = {
      combinator: 'and' as const,
      rules: [{ field: 'title', operator: '=' as const, value: '匹配合同' }]
    };
    const { wrapper, component } = await renderList({ name: 'Contract' });
    await wrapper.setProps(
      input === 'initialFilter' ? { initialFilter: JSON.stringify(filter) } : { fixedQuery: filter }
    );
    await vi.waitFor(() => {
      expect(component.tableRecords.map(record => record['title'])).toEqual(['匹配合同']);
    });
    component.openCreateDialog();
    await vi.waitFor(() => expect(document.querySelector('button[data-rx-value]')).not.toBeNull());
    document.querySelector<HTMLButtonElement>('button[data-rx-value]')!.click();
    await wrapper.vm.$nextTick();
    await vi.waitFor(() => {
      const options = [...document.querySelectorAll('[role=option]')].map(option => option.textContent?.trim());
      expect(options).toContain('候选账户');
    });
  });

  it('筛选弹层：query-builder 条件应用后列表按 where 重查', async () => {
    await seedTodo('match-alpha');
    await seedTodo('match-beta');
    await seedTodo('other');

    const { wrapper, component } = await renderList();
    await FLUSH();
    expect(component.tableRecords).toHaveLength(3);

    // 打开弹层 → Teleport 渲染真实 QueryBuilder
    component.toggleFilterPopover();
    await wrapper.vm.$nextTick();
    expect(document.body.textContent).toContain('确定');

    // 用户输入条件 → 应用 → 列表按真实 where 过滤
    component.onQueryChange({
      combinator: 'and',
      rules: [{ field: 'title', operator: 'contains', value: 'match' }]
    });
    component.applyFilter();
    await FLUSH();
    await FLUSH();

    expect(component.isQueryActive).toBe(true);
    await vi.waitFor(() => {
      expect(component.filteredCount).toBe(2);
    });
    expect(component.tableRecords.map(r => r['title']).sort()).toEqual(['match-alpha', 'match-beta']);

    // 重置筛选恢复全量
    component.resetFilter();
    await FLUSH();
    await FLUSH();
    expect(component.isQueryActive).toBe(false);
    await vi.waitFor(() => {
      expect(component.tableRecords).toHaveLength(3);
    });
  });

  it('筛选弹层：条件未填完整时按钮栏说明原因；Ctrl+Enter 应用筛选', async () => {
    await seedTodo('match-alpha');
    await seedTodo('other');
    const { wrapper, component } = await renderList({ attachTo: document.body });
    await FLUSH();
    expect(component.tableRecords).toHaveLength(2);
    component.toggleFilterPopover();
    await wrapper.vm.$nextTick();
    const panel = document.querySelector<HTMLElement>('[role="dialog"][aria-label="筛选"]')!;
    const ctrlEnter = (): void => {
      panel.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })
      );
    };

    component.onQueryChange({ combinator: 'and', rules: [{ field: 'title', operator: 'contains', value: '' }] });
    component.onValidationChange({
      valid: false,
      errors: [{ field: 'title', rule: 'required', message: '值不能为空' }]
    });
    await wrapper.vm.$nextTick();
    expect(panel.querySelector('[data-rx-filter-hint]')?.textContent?.trim()).toBe('还有 1 处条件未填完整');
    ctrlEnter();
    await FLUSH();
    expect(component.isQueryActive).toBe(false);

    component.onQueryChange({ combinator: 'and', rules: [{ field: 'title', operator: 'contains', value: 'match' }] });
    component.onValidationChange({ valid: true });
    await wrapper.vm.$nextTick();
    expect(panel.querySelector('[data-rx-filter-hint]')).toBeNull();
    ctrlEnter();
    await FLUSH();
    await FLUSH();
    await vi.waitFor(() => {
      expect(component.filteredCount).toBe(1);
    });
  });

  it('筛选弹层的可聚焦控件留在无障碍树内，只滚条件区、按钮栏固定在底部，Escape 关闭后焦点回到触发器', async () => {
    const { wrapper } = await renderList({ attachTo: document.body });
    const trigger = wrapper.findAll('button').find(button => button.text() === '筛选')!;
    expect(trigger.attributes('aria-expanded')).toBe('false');
    trigger.element.focus();
    await trigger.trigger('click');

    expect(trigger.attributes('aria-expanded')).toBe('true');
    const panel = document.querySelector<HTMLElement>('[role="dialog"][aria-label="筛选"]')!;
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
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await wrapper.vm.$nextTick();
    await vi.waitFor(() => {
      expect(trigger.attributes('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(trigger.element);
    });
  });

  it('选择模式：勾选后 selectionConfirmed 输出真实实体实例', async () => {
    const a = await seedTodo('select-a');
    await seedTodo('select-b');

    const { component, confirmed } = await renderList({ mode: 'select' });
    await FLUSH();

    // 选择模式首列是 __selected checkbox
    const columns = component.tableColumns as Array<{ field?: string }>;
    expect(columns[0].field).toBe('__selected');

    component.onCellChanged({
      col: 1,
      row: 1,
      field: '__selected',
      value: true,
      record: { id: a.id } as EntityTableRecord
    });
    component.onCellChanged({
      col: 1,
      row: 1,
      field: '__selected',
      value: false,
      record: { id: 'nobody' } as EntityTableRecord
    });

    expect(component.selectedCount).toBe(1);
    component.confirmSelection();
    expect(confirmed()).toHaveLength(1);
    expect((confirmed()[0] as Array<{ id: string }>).map(e => e.id)).toEqual([a.id]);
  });

  it('选择模式：换筛选条件不清空已勾选的项，回到全量时仍勾着，确认输出当前列表里勾选的实体', async () => {
    const alpha = await seedTodo('pick-alpha');
    await seedTodo('pick-beta');
    const { component, confirmed } = await renderList({ mode: 'select' });
    await FLUSH();
    await vi.waitFor(() => expect(component.tableRecords).toHaveLength(2));
    component.onCellChanged({
      col: 1,
      row: 1,
      field: '__selected',
      value: true,
      record: { id: alpha.id } as EntityTableRecord
    });
    expect(component.selectedCount).toBe(1);

    const filterBy = async (value: string): Promise<void> => {
      component.onQueryChange({ combinator: 'and', rules: [{ field: 'title', operator: 'contains', value }] });
      component.applyFilter();
      await FLUSH();
    };
    await filterBy('beta');
    await vi.waitFor(() => expect(component.tableRecords.map(r => r['title'])).toEqual(['pick-beta']));
    expect(component.selectedCount).toBe(1);

    await filterBy('pick');
    await vi.waitFor(() => expect(component.tableRecords).toHaveLength(2));
    expect(component.tableRecords.find(r => r['id'] === alpha.id)?.['__selected']).toBe(true);

    component.confirmSelection();
    expect((confirmed() as Array<Array<{ id: string }>>).map(entities => entities.map(e => e.id))).toEqual([
      [alpha.id]
    ]);
  });

  it('选择模式：未选中时 confirm 走 selectionCancelled', async () => {
    await seedTodo('nothing-selected');
    const { component, cancelled } = await renderList({ mode: 'select' });
    await FLUSH();

    component.confirmSelection();
    expect(cancelled()).toHaveLength(1);

    component.cancelSelection();
    expect(cancelled()).toHaveLength(2);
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
    const { wrapper, child } = mountWithAiaoRx(EntityList, plain, {
      props: { namespace: 'public', name: 'Todo' }
    });
    const component = child.vm as unknown as ListVM;
    try {
      await vi.waitFor(() => expect(component.tableRecords).toHaveLength(1));
      await component.onRowDeleted(component.tableRecords[0]);
      await FLUSH();
      await vi.waitFor(() => expect(document.querySelector('[data-testid="delete-confirm-submit"]')).not.toBeNull());
      expect(document.querySelector('.entity-delete-confirm-dialog')?.textContent).not.toContain('撤销');
      await component.confirmDelete();
      await vi.waitFor(() => expect(component.tableRecords).toHaveLength(0));
      expect(component.canUndo).toBe(false);
    } finally {
      wrapper.unmount();
      await plain.destroy();
    }
  });

  it('行删除走真实 remove 路径并从列表消失', async () => {
    const victim = await seedTodo('delete-me');
    await seedTodo('keep-me');
    const { component } = await renderList();
    await FLUSH();
    expect(component.tableRecords).toHaveLength(2);

    await component.onRowDeleted({ id: victim.id });
    await FLUSH();
    // 删除需经确认弹层
    await component.confirmDelete();
    await FLUSH();

    await vi.waitFor(() => {
      expect(component.tableRecords).toHaveLength(1);
    });
    expect(await findTitles()).toEqual(['keep-me']);
  });

  it('删除被存储层拒绝时列表给出可读原因并保留该行，再次删除成功后提示消失', async () => {
    const victim = await seedTodo('referenced');
    const { wrapper, component } = await renderList();
    await FLUSH();
    expect(component.tableRecords).toHaveLength(1);
    const remove = vi
      .spyOn(rx.entityManager, 'remove')
      .mockRejectedValueOnce(new Error('FOREIGN KEY constraint failed'));
    const deleteErrorOf = (): Element | null => wrapper.element.querySelector('[data-testid="delete-error"]');

    try {
      await component.onRowDeleted({ id: victim.id });
      await FLUSH();
      await component.confirmDelete();
      await vi.waitFor(() => {
        expect(deleteErrorOf()?.textContent?.trim()).toBe('删除失败：FOREIGN KEY constraint failed');
      });
      expect(await findTitles()).toEqual(['referenced']);

      await component.onRowDeleted({ id: victim.id });
      await FLUSH();
      await component.confirmDelete();
      await vi.waitFor(() => {
        expect(component.tableRecords).toHaveLength(0);
      });
      expect(deleteErrorOf()).toBeNull();
      expect(remove).toHaveBeenCalledTimes(2);
    } finally {
      remove.mockRestore();
    }
  });

  it('view-action 图标点击输出 viewEntity', async () => {
    await seedTodo('view-me');
    const { component, viewed } = await renderList();
    await FLUSH();
    const record = component.tableRecords[0];

    await component.onIconClicked({ name: 'view-action', record });

    expect(viewed()).toEqual([record]);
  });

  it('view-action 懒加载对话框在组件销毁后不再打开（防 NG0205 竞态）', async () => {
    await seedTodo('destroy-race');
    const { wrapper, child, component, viewed } = await renderList();
    await FLUSH();
    const record = component.tableRecords[0];

    const openPromise = component.onIconClicked({ name: 'view-action', record });
    // emit 在 onIconClicked 内同步发生；unmount 会清空 test-utils 的事件记录，先取快照
    const viewedSnapshot = viewed();
    wrapper.unmount();
    await openPromise;
    await FLUSH();
    await FLUSH();

    expect(viewedSnapshot).toEqual([record]);
    expect(document.body.querySelector('.rx-dialog-pane')).toBeNull();
    void child;
  });

  describe('US-546 行级键盘入口：只用键盘定位记录、打开详情、删除，焦点回到原来那一行', () => {
    const rowEl = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="entity-row"]')!;
    const press = (target: Element, key: string): void => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    };
    const escape = (): void => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    };
    const dialogEl = (): HTMLElement | null => document.body.querySelector('.rx-dialog-pane');

    it('AC#2 / AC#4：Enter 打开与指针同一个详情对话框（同一条记录、edit 模式），Esc 关闭后焦点回到该行', async () => {
      await seedTodo('kb-first');
      await seedTodo('kb-second');
      const { child, viewed } = await renderList({ attachTo: document.body });
      await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(2));
      const target = tableOf(child).records[1]!;

      const row = rowEl();
      row.focus();
      press(row, 'ArrowDown');
      expect(row.dataset['recordId']).toBe(target['id']);
      press(row, 'Enter');

      await vi.waitFor(() => {
        expect(dialogEl()?.textContent).toContain('保存');
        const inputs = [...document.body.querySelectorAll<HTMLInputElement>('.rx-dialog-pane input')];
        expect(inputs.some(i => i.value === target['title'])).toBe(true);
      });
      expect(viewed()).toEqual([expect.objectContaining({ id: target['id'] })]);

      escape();
      await vi.waitFor(() => expect(dialogEl()).toBeNull());
      await vi.waitFor(() => {
        expect(document.activeElement).toBe(rowEl());
        expect(rowEl().dataset['recordId']).toBe(target['id']);
      });
    });

    it('AC#4：对话框打开期间列表重排（新记录插到前面），关闭后仍回到同一条记录所在的行', async () => {
      await seedTodo('stay-a');
      await seedTodo('stay-b');
      const { child } = await renderList({ attachTo: document.body });
      await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(2));
      const target = tableOf(child).records[1]!;

      const row = rowEl();
      row.focus();
      press(row, 'ArrowDown');
      press(row, 'Enter');
      await vi.waitFor(() => expect(dialogEl()).not.toBeNull());
      await seedTodo('stay-new');
      await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(3));
      const expectedIndex = tableOf(child).records.findIndex(r => r['id'] === target['id']) + 1;

      escape();
      await vi.waitFor(() => expect(dialogEl()).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(rowEl()));
      expect(rowEl().dataset['recordId']).toBe(target['id']);
      expect(rowEl().getAttribute('aria-rowindex')).toBe(String(expectedIndex));
    });

    it('AC#3 / AC#6：只读行以查看方式打开（无保存入口、字段只读），没有删除入口；点关闭后焦点回到该行', async () => {
      const { child } = await renderList({ namespace: 'rx', name: 'AiaoRxBranch', attachTo: document.body });
      await vi.waitFor(() => expect(tableOf(child).records.length).toBeGreaterThan(0));
      const record = tableOf(child).records[0]!;
      expect(record['_readonly']).toBe(true);

      const row = rowEl();
      row.focus();
      expect(document.querySelector('[data-testid="entity-row-delete"]')).toBeNull();
      expect(document.querySelector('[data-testid="entity-row-view"]')).not.toBeNull();
      press(row, 'Enter');

      await vi.waitFor(() => {
        const form = document.body.querySelector('.rx-dialog-pane form');
        expect(form?.textContent).toContain(record['id'] as string);
        expect(form?.querySelectorAll('input, select, textarea')).toHaveLength(0);
        expect(form?.textContent).not.toContain('保存');
      });
      document.body.querySelector<HTMLButtonElement>('.rx-dialog-pane button[aria-label="关闭"]')!.click();
      await vi.waitFor(() => expect(dialogEl()).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(rowEl()));
      expect(rowEl().dataset['recordId']).toBe(record['id']);
    });

    it('AC#5：键盘删除走同一个确认弹层；取消回到原行，确认后焦点落到相邻行并播报删除成功', async () => {
      await seedTodo('del-a');
      await seedTodo('del-b');
      await seedTodo('del-c');
      const { child } = await renderList({ attachTo: document.body });
      await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(3));
      const [, victim, next] = tableOf(child).records;

      const openDeleteConfirm = async (): Promise<void> => {
        press(rowEl(), 'ArrowRight');
        press(document.activeElement!, 'ArrowRight');
        expect(document.activeElement?.getAttribute('data-testid')).toBe('entity-row-delete');
        (document.activeElement as HTMLButtonElement).click();
        await vi.waitFor(() => expect(document.querySelector('[data-testid="delete-confirm-submit"]')).not.toBeNull());
      };

      const row = rowEl();
      row.focus();
      press(row, 'ArrowDown');
      await openDeleteConfirm();
      await vi.waitFor(() => {
        const dialog = document.querySelector('.entity-delete-confirm-dialog')!;
        expect(dialog.contains(document.activeElement)).toBe(true);
      });
      document.querySelector<HTMLButtonElement>('[data-delete-cancel]')!.click();
      await vi.waitFor(() => expect(document.querySelector('[data-testid="delete-confirm-submit"]')).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(rowEl()));
      expect(rowEl().dataset['recordId']).toBe(victim!['id']);

      await openDeleteConfirm();
      document.querySelector<HTMLButtonElement>('[data-testid="delete-confirm-submit"]')!.click();
      await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(2));
      await vi.waitFor(() => {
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
    const { component } = await renderList();
    await FLUSH();

    component.onSortClicked({ field: 'title', order: 'asc' });
    await vi.waitFor(() => {
      expect(component.tableRecords.map(r => r['title'])).toEqual(['sort-a', 'sort-b', 'sort-c']);
    });
  });

  it('onSortClicked 忽略 actions / 非字符串字段（排序保持不变）', async () => {
    await seedTodo('keep-order');
    const { component } = await renderList();
    await FLUSH();

    component.onSortClicked({ field: 'actions', order: 'asc' });
    component.onSortClicked({ field: 42, order: 'desc' });
    await FLUSH();
    await FLUSH();

    // 默认 id desc 未被切换
    expect(component.tableRecords.map(r => r['title'])).toEqual(['keep-order']);
  });

  it('onBatchUpdated 按 recordId 合并批量变更落库（过滤 actions 字段）', async () => {
    const target = await seedTodo('batch-me');
    const { component } = await renderList();
    await FLUSH();
    const updatesBefore = adapter.changes.filter(c => c.type === 'UPDATE').length;

    component.onBatchUpdated([
      { recordId: target.id, changes: { title: 'batch-done', actions: 'ignored' } },
      { recordId: target.id, changes: { completed: true } }
    ]);
    await vi.waitFor(() => {
      expect(component.tableRecords[0]['title']).toBe('batch-done');
    });

    expect(component.tableRecords[0]['completed']).toBe(true);
    // 同一行两条批量变更合并成一条 UPDATE（变更日志跨用例只增不减，按增量断言）
    const updates = adapter.changes.filter(c => c.type === 'UPDATE');
    expect(updates.length - updatesBefore).toBe(1);
    expect(updates.at(-1)!.patch).toMatchObject({ title: 'batch-done', completed: true });
    expect(updates.at(-1)!.patch).not.toHaveProperty('actions');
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
    const { child } = await renderList({ namespace: 'test', name: 'ReadonlyFieldNote' });
    await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(2));
    const updatesBefore = adapter.changes.filter(c => c.type === 'UPDATE').length;
    const table = tableOf(child);
    const switches = vi.spyOn(table, 'setCellSwitchState');
    const col = (field: string): number => table.columns.findIndex(column => column['field'] === field) + 1;
    const rowOf = (id: string): number => tableOf(child).records.findIndex(record => record['id'] === id) + 1;
    const rowCells = (id: string) =>
      (['code', 'archived', 'title', 'pinned'] as const).map(field => ({
        col: col(field),
        row: rowOf(id),
        field,
        cellType: field === 'archived' || field === 'pinned' ? 'switch' : 'text'
      }));
    const press = async (init: KeyboardEventInit): Promise<void> => {
      table.getElement().dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, ...init }));
      await FLUSH();
    };

    // Enter / Space 切换只读布尔列
    table.emit('selected_cell', { col: col('archived'), row: rowOf(a.id) });
    await press({ key: 'Enter' });
    await press({ key: ' ' });
    // Delete 清空：只读的 code / archived 与可写的 pinned（对照）
    table.selectedCellInfos = [rowCells(a.id).filter(cell => cell.field !== 'title')];
    await press({ key: 'Delete' });
    await vi.waitFor(() => expect(a.pinned).toBe(false));
    // 系统剪贴板整行粘贴到 b
    clipboardText = 'X-9\ttrue\tpasted\ttrue';
    table.selectedCellInfos = [rowCells(b.id)];
    await press({ key: 'v', ctrlKey: true });
    await vi.waitFor(() => expect([b.title, b.pinned]).toEqual(['pasted', true]));
    // 内部剪贴板：复制 a 整行再粘贴到 b（系统剪贴板仍是刚写入的文本 → 走内部备份）
    table.selectedCellInfos = [rowCells(a.id)];
    await press({ key: 'c', ctrlKey: true });
    table.selectedCellInfos = [rowCells(b.id)];
    await press({ key: 'v', ctrlKey: true });
    await vi.waitFor(() => expect([b.title, b.pinned]).toEqual(['a', false]));

    // 只读字段：实体内存与落库数据都不变，只读开关的视觉也从未被改写
    expect([a.code, a.archived, b.code, b.archived]).toEqual(['A-1', true, 'B-1', false]);
    expect(switches.mock.calls.filter(([column]) => column === col('archived'))).toEqual([]);
    const patches = adapter.changes.filter(c => c.type === 'UPDATE').slice(updatesBefore);
    expect(patches.length).toBeGreaterThan(0);
    expect(patches.some(c => 'code' in (c.patch ?? {}) || 'archived' in (c.patch ?? {}))).toBe(false);
  });

  it('Ctrl+Z / Ctrl+Shift+Z 键盘快捷键驱动 undo / redo', async () => {
    await seedTodo('shortcut-me');
    const { wrapper, component } = await renderList();
    await FLUSH();

    component.onCellChanged({
      col: 1,
      row: 1,
      field: 'title',
      value: 'after-edit',
      record: component.tableRecords[0]
    });
    await vi.waitFor(() => {
      expect(component.canUndo).toBe(true);
    });

    wrapper.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(component.tableRecords.map(r => r['title'])).toContain('shortcut-me');
    });
    await vi.waitFor(() => {
      expect(component.canRedo).toBe(true);
    });

    wrapper.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, cancelable: true })
    );
    await vi.waitFor(() => {
      expect(component.tableRecords.map(r => r['title'])).toContain('after-edit');
    });

    // 输入框内的按键不拦截
    const input = document.createElement('input');
    const inputEvent = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true });
    Object.defineProperty(inputEvent, 'target', { value: input });
    wrapper.element.dispatchEvent(inputEvent);
    expect(inputEvent.defaultPrevented).toBe(false);
  });

  it('creationChain 含当前实体时阻断新增（按钮隐藏、openCreateDialog 为 no-op）', async () => {
    await seedTodo('blocked');
    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Todo', creationChain: ['public:Todo'] }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    await FLUSH();

    expect(component.isCreateBlocked).toBe(true);
    expect(wrapper.element.textContent).not.toContain('+ 新增');

    expect(() => component.openCreateDialog()).not.toThrow();
    await wrapper.vm.$nextTick();
    expect(document.body.querySelector('.rx-dialog-pane')).toBeNull();
  });

  it('普通实体不显示行拖动手柄（建表开 dragOrder，运行时收起），业务表的行不标只读', async () => {
    await seedTodo('no-drag');
    const { child, component } = await renderList();
    await FLUSH();

    expect(tableOf(child).options['rowSeriesNumber']).toEqual({ title: '', width: 40, dragOrder: true });
    expect(isRowDragEnabled(tableOf(child) as never)).toBe(false);
    expect(component.tableRecords).toHaveLength(1);
    expect(component.tableRecords.some(r => r['_readonly'] === true)).toBe(false);
  });

  describe('手动排序（US-028 阶段 B）', () => {
    type Child = ReturnType<typeof mountWithAiaoRx>['child'];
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

    const tableTitles = (child: Child): unknown[] => tableOf(child).records.map(r => r['title']);
    const dragEnabled = (child: Child): boolean => isRowDragEnabled(tableOf(child) as never);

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

    async function renderTasks(fixedQuery?: typeof ACTIVE_ONLY) {
      const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
        props: { namespace: 'public', name: 'Task', ...(fixedQuery ? { fixedQuery } : {}) }
      });
      mounted.push(wrapper);
      await FLUSH();
      return { wrapper, child, component: child.vm as unknown as ListVM };
    }

    /** 挂载钉住单组的 Task 列表，等三行按手动顺序显示且拖拽可用 */
    async function renderActiveTasks() {
      await seedTasks('甲', '乙', '丙');
      const utils = await renderTasks(ACTIVE_ONLY);
      await vi.waitFor(() => {
        expect(tableTitles(utils.child)).toEqual(['甲', '乙', '丙']);
        expect(dragEnabled(utils.child)).toBe(true);
      });
      return utils;
    }

    it('分组排序实体没有钉住单组时不显示手柄，被拒的拖放零写入并恢复原顺序', async () => {
      await seedTasks('甲', '乙');
      const reorder = vi.spyOn(taskRepo(), 'reorder');
      const { child } = await renderTasks();
      await vi.waitFor(() => {
        expect(tableTitles(child)).toEqual(['甲', '乙']);
      });
      expect(dragEnabled(child)).toBe(false);

      tableOf(child).dragRow(2, 1);
      await FLUSH();

      expect(tableTitles(child)).toEqual(['甲', '乙']);
      expect(reorder).not.toHaveBeenCalled();
    });

    it('钉住单组后按手动顺序显示，拖放按界面上的邻居落库', async () => {
      const { child } = await renderActiveTasks();

      tableOf(child).dragRow(3, 1);

      await vi.waitFor(async () => {
        expect(await dbTaskTitles()).toEqual(['丙', '甲', '乙']);
      });
      await vi.waitFor(() => {
        expect(tableTitles(child)).toEqual(['丙', '甲', '乙']);
        expect(dragEnabled(child)).toBe(true);
      });
    });

    it('按列排序时收起手柄，回到默认排序后恢复', async () => {
      const { child } = await renderActiveTasks();

      tableOf(child).emit('sort_click', { field: 'title', order: 'desc' });
      await vi.waitFor(() => {
        expect(dragEnabled(child)).toBe(false);
      });

      tableOf(child).emit('sort_click', { field: 'title', order: 'normal' });
      await vi.waitFor(() => {
        expect(tableTitles(child)).toEqual(['甲', '乙', '丙']);
        expect(dragEnabled(child)).toBe(true);
      });
    });

    it('有未完成的行内编辑时拒绝拖放，落库后恢复', async () => {
      const { child, component } = await renderActiveTasks();
      const reorder = vi.spyOn(taskRepo(), 'reorder');
      const row = tableOf(child).records.findIndex(r => r['title'] === '乙') + 1;
      const col = component.tableColumns.findIndex(column => column.field === 'title') + 1;

      tableOf(child).emit('change_cell_value', { col, row, changedValue: '乙改' });
      // 同一同步段里的拖放：编辑还在排队，判定为不允许
      tableOf(child).dragRow(3, 1);

      await vi.waitFor(() => {
        expect(tableTitles(child)).toEqual(['甲', '乙改', '丙']);
        expect(dragEnabled(child)).toBe(true);
      });
      expect(reorder).not.toHaveBeenCalled();
    });

    it('落库失败时显示错误并恢复原顺序，下一次拖放照常可用', async () => {
      const { wrapper, child } = await renderActiveTasks();
      const reorder = vi.spyOn(taskRepo(), 'reorder').mockRejectedValueOnce(new Error('写入被拒'));
      const alertOf = (): Element | null => wrapper.element.querySelector('[role="alert"]');

      tableOf(child).dragRow(3, 1);

      await vi.waitFor(() => {
        expect(alertOf()?.textContent).toContain('写入被拒');
        expect(tableTitles(child)).toEqual(['甲', '乙', '丙']);
        expect(dragEnabled(child)).toBe(true);
      });

      tableOf(child).dragRow(1, 3);
      await vi.waitFor(async () => {
        expect(await dbTaskTitles()).toEqual(['乙', '丙', '甲']);
      });
      await vi.waitFor(() => {
        expect(alertOf()).toBeNull();
      });
      expect(reorder).toHaveBeenCalledTimes(2);
    });

    it('重排落库中拒绝新的拖放（不排队），落定后手柄恢复', async () => {
      const { child } = await renderActiveTasks();
      const repo = taskRepo();
      const original = repo.reorder.bind(repo);
      let release: () => void = () => undefined;
      const gate = new Promise<void>(resolve => (release = resolve));
      const reorder = vi
        .spyOn(repo, 'reorder')
        .mockImplementationOnce((...args: Parameters<typeof original>) => gate.then(() => original(...args)));

      tableOf(child).dragRow(3, 1);
      tableOf(child).dragRow(1, 3);
      await vi.waitFor(() => {
        expect(dragEnabled(child)).toBe(false);
      });
      expect(reorder).toHaveBeenCalledOnce();

      release();
      await vi.waitFor(async () => {
        expect(await dbTaskTitles()).toEqual(['丙', '甲', '乙']);
      });
      await vi.waitFor(() => {
        expect(tableTitles(child)).toEqual(['丙', '甲', '乙']);
        expect(dragEnabled(child)).toBe(true);
      });
    });

    it('重排落库期间表格保持拖放后的顺序：不重设记录，由活查询刷新', async () => {
      const { child } = await renderActiveTasks();
      const repo = taskRepo();
      const original = repo.reorder.bind(repo);
      let release: () => void = () => undefined;
      const gate = new Promise<void>(resolve => (release = resolve));
      vi.spyOn(repo, 'reorder').mockImplementationOnce((...args: Parameters<typeof original>) =>
        gate.then(() => original(...args))
      );
      const setRecordsCalls = tableOf(child).setRecordsCalls;

      tableOf(child).dragRow(3, 1);
      await vi.waitFor(() => {
        expect(dragEnabled(child)).toBe(false);
      });
      expect(tableTitles(child)).toEqual(['丙', '甲', '乙']);
      expect(tableOf(child).setRecordsCalls).toBe(setRecordsCalls);

      release();
      await vi.waitFor(() => {
        expect(dragEnabled(child)).toBe(true);
      });
      expect(tableTitles(child)).toEqual(['丙', '甲', '乙']);
      expect(await dbTaskTitles()).toEqual(['丙', '甲', '乙']);
    });

    it('AC#7 update: system 的可排序实体整表不开手柄，强制拖放零写入、sortOrder 不变', async () => {
      for (const title of ['甲', '乙']) await new LockedTask({ title }).save();
      const reorder = vi.spyOn(rx.entityManager.getRepository(LockedTask as unknown as EntityType), 'reorder');
      const { child } = await renderList({ namespace: 'test', name: 'LockedTask' });
      await vi.waitFor(() => {
        expect(tableTitles(child)).toEqual(['甲', '乙']);
        expect(tableOf(child).records.every(r => r['_readonly'] === true)).toBe(true);
      });
      const keys = tableOf(child).records.map(r => r['sortOrder']);
      expect(dragEnabled(child)).toBe(false);

      tableOf(child).dragRow(2, 1);
      await FLUSH();

      await vi.waitFor(() => {
        expect(tableTitles(child)).toEqual(['甲', '乙']);
      });
      expect(tableOf(child).records.map(r => r['sortOrder'])).toEqual(keys);
      expect(reorder).not.toHaveBeenCalled();
    });
  });

  it('系统表整表只读：不提供新增，每一行都标 _readonly', async () => {
    const { wrapper, component } = await renderList({ namespace: 'rx', name: 'AiaoRxBranch' });
    await FLUSH();

    expect(component.isCreateBlocked).toBe(true);
    expect(wrapper.element.textContent).not.toContain('+ 新增');
    expect(component.tableRecords.length).toBeGreaterThan(0);
    expect(component.tableRecords.every(r => r['_readonly'] === true)).toBe(true);
  });

  describe('US-542 外部只读、撤销开关与行装饰位', () => {
    type Child = ReturnType<typeof mountWithAiaoRx>['child'];
    type IconColumn = { icon: (args: unknown) => Array<{ name: string }> };
    type EditorColumn = { editor?: (args: unknown) => unknown };
    type HostProps = Partial<{
      namespace: string;
      name: string;
      readOnly: boolean;
      readOnlyReason: string;
      undoEnabled: boolean;
      rowDecoration: EntityRowDecorator;
      fixedQuery: { combinator: 'and'; rules: { field: string; operator: string; value: unknown }[] };
      dataSource: EntityListDataSource;
    }>;
    const ACTIVE_ONLY = {
      combinator: 'and' as const,
      rules: [{ field: 'completed', operator: '=', value: false }]
    };
    const REASON = '正在拉取远端更新，暂时只读';

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const colOf = (child: Child, field: string): number =>
      tableOf(child).columns.findIndex(c => c['field'] === field) + 1;
    const actionIconNames = (child: Child, row: number): string[] => {
      const col = colOf(child, 'actions');
      const column = tableOf(child).columns[col - 1] as unknown as IconColumn;
      return [...new Set(column.icon({ table: tableOf(child), col, row }).map(i => i.name))];
    };
    /** 某一行 title 单元格的编辑器：列上没挂编辑器（整列只读）或这一行只读时为 `undefined`。 */
    const titleEditorOf = (child: Child, row: number): unknown => {
      const col = colOf(child, 'title');
      return (tableOf(child).columns[col - 1] as unknown as EditorColumn).editor?.({ table: tableOf(child), col, row });
    };
    const noticeOf = (child: Child): string | undefined =>
      child.element.parentElement?.querySelector('[data-testid="entity-write-blocked"]')?.textContent?.trim();
    const hasCreate = (child: Child): boolean => child.text().includes('+ 新增');
    const undoButton = (child: Child) => child.find('[aria-label^="撤销 (Ctrl+Z)"]');
    const redoButton = (child: Child) => child.find('[aria-label^="重做 (Ctrl+Shift+Z)"]');
    const updates = (): number => adapter.changes.filter(c => c.type === 'UPDATE').length;
    const titles = (child: Child): unknown[] => tableOf(child).records.map(r => r['title']);

    /** 挂载宿主页面里的列表，返回改入参的函数（不重新挂载）。 */
    async function mountHost(initial: HostProps, attachTo?: HTMLElement) {
      const withEntity = (props: HostProps) => ({
        ...props,
        namespace: props.namespace ?? 'public',
        name: props.name ?? 'Todo'
      });
      const { wrapper, child } = mountWithAiaoRx(EntityList, rx, { props: withEntity(initial), attachTo });
      mounted.push(wrapper);
      await FLUSH();
      return {
        wrapper,
        child,
        component: child.vm as unknown as ListVM,
        update: async (props: HostProps) => {
          await wrapper.setProps(withEntity(props));
          await FLUSH();
        }
      };
    }

    it('AC#1 外部只读：新建、编辑、删除与批量写入口全关，详情走查看模式，列表顶部显示传入的原因', async () => {
      const target = await seedTodo('frozen');
      const { child, component, wrapper } = await mountHost({ readOnly: true, readOnlyReason: REASON });
      await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(1));

      expect(hasCreate(child)).toBe(false);
      const notice = child.find('[data-testid="entity-write-blocked"]');
      expect(notice.attributes('role')).toBe('status');
      expect(noticeOf(child)).toBe(REASON);
      expect(tableOf(child).records.every(r => r['_readonly'] === true)).toBe(true);
      expect(titleEditorOf(child, 1)).toBeUndefined();
      expect(actionIconNames(child, 1)).toEqual(['view-action']);

      // 批量写：选中单元格按 Delete 清空，不落库
      const before = updates();
      const table = tableOf(child);
      table.selectedCellInfos = [[{ col: colOf(child, 'title'), row: 1, field: 'title' }]];
      table.emit('selected_cell', { col: colOf(child, 'title'), row: 1 });
      table.getElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }));
      table.emit('change_cell_value', { col: colOf(child, 'title'), row: 1, changedValue: 'sneaky' });
      await FLUSH();
      expect(updates()).toBe(before);
      expect(tableOf(child).records[0]?.['title']).toBe('frozen');

      // 详情走查看模式：无保存入口
      await component.onIconClicked({ name: 'view-action', record: component.tableRecords[0]! });
      await vi.waitFor(() => {
        const form = document.body.querySelector('.rx-dialog-pane form');
        expect(form?.textContent).toContain(target.id);
        expect(form?.textContent).not.toContain('保存');
      });
      document.body.querySelector<HTMLButtonElement>('.rx-dialog-pane button[aria-label="关闭"]')?.click();
      await wrapper.vm.$nextTick();
      await FLUSH();
    });

    it('AC#1 外部只读：可手动排序的列表不开拖动手柄，强制拖放零写入', async () => {
      for (const title of ['甲', '乙']) await new Task({ title, completed: false }).save();
      const reorder = vi.spyOn(rx.entityManager.getRepository(Task as unknown as EntityType), 'reorder');
      const { child } = await mountHost({ name: 'Task', fixedQuery: ACTIVE_ONLY, readOnly: true });
      await vi.waitFor(() => expect(titles(child)).toEqual(['甲', '乙']));
      expect(isRowDragEnabled(tableOf(child) as never)).toBe(false);
      tableOf(child).dragRow(2, 1);
      await FLUSH();
      expect(reorder).not.toHaveBeenCalled();
    });

    it('AC#1 外部只读不带原因：顶部显示内置说明', async () => {
      const { child } = await mountHost({ readOnly: true });
      expect(noticeOf(child)).toBe('列表当前只读：不能新增、编辑或删除');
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
      const { child } = await mountHost({ name: 'Ticket', dataSource: source, readOnly: true, readOnlyReason: REASON });
      await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(1));
      expect(hasCreate(child)).toBe(false);
      expect(noticeOf(child)).toBe(REASON);
      expect(tableOf(child).records.every(r => r['_readonly'] === true)).toBe(true);
      expect(actionIconNames(child, 1)).toEqual(['view-action']);
    });

    it('AC#2 外部只读改回假：入口按实例与授权恢复，按行派生不变', async () => {
      await seedTodo('thaw');
      const { child, update } = await mountHost({ readOnly: true, readOnlyReason: REASON });
      await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(1));
      await update({ readOnly: false, readOnlyReason: REASON });

      await vi.waitFor(() => expect(noticeOf(child)).toBeUndefined());
      expect(hasCreate(child)).toBe(true);
      expect(tableOf(child).records[0]?.['_readonly']).toBeUndefined();
      expect(titleEditorOf(child, 1)).toBeDefined();
      expect(actionIconNames(child, 1)).toEqual(['view-action', 'delete-action']);

      // 按行派生不变：update 只许系统写的实体，改回假之后行仍只读、仍可删
      await new LockedTask({ title: 'locked' }).save();
      await update({ namespace: 'test', name: 'LockedTask', readOnly: false });
      await vi.waitFor(() => expect(titles(child)).toEqual(['locked']));
      expect(tableOf(child).records[0]?.['_readonly']).toBe(true);
      expect(actionIconNames(child, 1)).toEqual(['view-action', 'delete-action']);
    });

    it('AC#3 撤销开关关闭：撤销与重做按钮不显示、快捷键不响应；打开开关后恢复', async () => {
      await seedTodo('undo-off');
      const { child, update } = await mountHost({ undoEnabled: false });
      await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(1));
      tableOf(child).emit('change_cell_value', { col: colOf(child, 'title'), row: 1, changedValue: 'edited' });
      await vi.waitFor(() => expect(tableOf(child).records[0]?.['title']).toBe('edited'));

      expect(undoButton(child).exists()).toBe(false);
      expect(redoButton(child).exists()).toBe(false);
      const root = child.element as HTMLElement;
      const blocked = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true });
      root.dispatchEvent(blocked);
      expect(blocked.defaultPrevented).toBe(false);
      await FLUSH();
      expect(tableOf(child).records[0]?.['title']).toBe('edited');

      await update({ undoEnabled: true });
      await vi.waitFor(() => expect((undoButton(child).element as HTMLButtonElement).disabled).toBe(false));
      expect(redoButton(child).exists()).toBe(true);
      const allowed = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true });
      root.dispatchEvent(allowed);
      expect(allowed.defaultPrevented).toBe(true);
      await vi.waitFor(() => expect(tableOf(child).records[0]?.['title']).toBe('undo-off'));
    });

    it('AC#4 行装饰：被装饰的行在行首显示徽标，读屏念出可读名；不影响可编辑性与 _readonly', async () => {
      const pending = await seedTodo('pending');
      await seedTodo('pushed');
      await new LockedTask({ title: 'locked' }).save();
      const decorate: EntityRowDecorator = record =>
        record['title'] === 'pending' || record['title'] === 'locked' ?
          { label: '未推送', badge: '●', tone: 'warning' }
        : undefined;
      // 读屏那一层要挂进文档才能取得焦点
      const { child, update } = await mountHost({ rowDecoration: decorate }, document.body);
      await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(2));

      expect(tableOf(child).columns[0]?.['field']).toBe('_decoration');
      const format = tableOf(child).columns[0]?.['fieldFormat'] as (record: Record<string, unknown>) => string;
      const rowOf = (id: string): number => tableOf(child).records.findIndex(r => r['id'] === id) + 1;
      const pendingRow = rowOf(pending.id);
      const record = tableOf(child).records[pendingRow - 1]!;
      expect(record['_decoration']).toEqual({ label: '未推送', badge: '●', tone: 'warning' });
      expect(format(record)).toBe('●');
      expect(tableOf(child).records.find(r => r['title'] === 'pushed')?.['_decoration']).toBeUndefined();
      // 不影响可编辑性
      expect(record['_readonly']).toBeUndefined();
      expect(titleEditorOf(child, pendingRow)).toBeDefined();
      expect(actionIconNames(child, pendingRow)).toEqual(['view-action', 'delete-action']);

      // 读屏：当前行的可读名带上装饰
      const row = document.querySelector<HTMLElement>('[data-testid="entity-row"]')!;
      row.focus();
      for (let step = 1; step < pendingRow; step++) {
        row.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      }
      expect(row.getAttribute('aria-label')).toContain('未推送');

      // 只读行被装饰后仍是只读
      await update({ namespace: 'test', name: 'LockedTask', rowDecoration: decorate });
      await vi.waitFor(() => expect(titles(child)).toEqual(['locked']));
      expect(tableOf(child).records[0]).toMatchObject({ _readonly: true, _decoration: { label: '未推送' } });
    });

    it('AC#4 不给装饰时没有标记列', async () => {
      const { child } = await mountHost({});
      expect(tableOf(child).columns.some(c => c['field'] === '_decoration')).toBe(false);
    });

    it('AC#5 外部只读、撤销关闭与行装饰同时开启：只读原因与当前行可被读屏读到，axe 零违规', async () => {
      await seedTodo('pending');
      const { child, wrapper } = await mountHost(
        {
          readOnly: true,
          readOnlyReason: REASON,
          undoEnabled: false,
          rowDecoration: record => (record['title'] === 'pending' ? { label: '未推送', badge: '●' } : undefined)
        },
        document.body
      );
      await vi.waitFor(() => expect(tableOf(child).records).toHaveLength(1));
      const root = wrapper.element as HTMLElement;
      expect(root.querySelector('[role="status"][data-testid="entity-write-blocked"]')?.textContent?.trim()).toBe(
        REASON
      );
      expect(root.querySelector('[data-testid="entity-row"]')?.getAttribute('aria-label')).toContain('未推送');
      // happy-dom 不排版，颜色对比度交给浏览器内的 e2e
      const results = await axe.run(root, { rules: { 'color-contrast': { enabled: false } } });
      expect(results.violations).toEqual([]);
    });
  });

  describe('US-027 新增 / 编辑 / 删除入口按实体 permissions 派生', () => {
    type Child = ReturnType<typeof mountWithAiaoRx>['child'];
    type IconColumn = { field?: string; icon: (args: unknown) => Array<{ name: string }> };
    type EditorColumn = { field?: string; editor: (args: unknown) => unknown };

    /** 列在表格里的序号（col 0 是行序号列） */
    const colOf = (component: ListVM, field: string): number =>
      component.tableColumns.findIndex(c => c.field === field) + 1;

    /** 某一行操作列给出的图标名（去重） */
    function actionIconNames(child: Child, component: ListVM, row: number): string[] {
      const col = colOf(component, 'actions');
      const column = component.tableColumns[col - 1] as unknown as IconColumn;
      return [...new Set(column.icon({ table: tableOf(child), col, row }).map(i => i.name))];
    }

    /** 某一行 title 单元格的编辑器（`undefined` 即不可编辑） */
    function titleEditorOf(child: Child, component: ListVM, row: number): unknown {
      const col = colOf(component, 'title');
      return (component.tableColumns[col - 1] as unknown as EditorColumn).editor({ table: tableOf(child), col, row });
    }

    const rowOf = (component: ListVM, id: string): number => component.tableRecords.findIndex(r => r['id'] === id) + 1;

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
      const { wrapper, child } = mountWithAiaoRx(EntityList, readOnly, {
        props: { namespace: 'public', name: 'Todo' }
      });
      mounted.push(wrapper);
      const component = child.vm as unknown as ListVM;
      await FLUSH();
      await FLUSH();

      expect(component.isCreateBlocked).toBe(true);
      expect(wrapper.element.textContent).not.toContain('+ 新增');
      // 写入口全关时给出可读的原因（US-029 AC#20）
      expect(wrapper.find('[data-testid="entity-write-blocked"]').text()).toContain('只读实例');
      expect(
        (component.tableColumns[colOf(component, 'title') - 1] as Record<string, unknown>)['editor']
      ).toBeUndefined();
      expect(actionIconNames(child, component, 1)).toEqual(['view-action']);
      await readOnly.disconnectAll();
    });

    it('AC#10 create: system 的实体不提供新增，已有行照常可编辑可删除', async () => {
      const log = new AuditLog({ message: 'seeded-by-system' });
      await adapter.mutations({
        create: new Map<EntityType, Set<EntityBase>>([[AuditLog as unknown as EntityType, new Set([log])]]),
        update: new Map(),
        remove: new Map()
      });
      const { wrapper, child, component } = await renderList({ name: 'AuditLog' });
      await FLUSH();

      expect(component.isCreateBlocked).toBe(true);
      expect(wrapper.element.textContent).not.toContain('+ 新增');
      expect(component.tableRecords.map(r => r['_readonly'])).toEqual([undefined]);
      expect(actionIconNames(child, component, 1)).toEqual(['view-action', 'delete-action']);
    });

    it('未声明 permissions 的实体照常提供新增', async () => {
      const { wrapper, component } = await renderList();

      expect(component.isCreateBlocked).toBe(false);
      expect(wrapper.element.textContent).toContain('+ 新增');
    });

    it('AC#11 update: system 的实体：行只读、单元格无编辑器，删除仍可用并真实删除', async () => {
      const keep = new Invoice({ title: 'keep' });
      const victim = new Invoice({ title: 'victim' });
      await keep.save();
      await victim.save();
      const { child, component } = await renderList({ name: 'Invoice' });
      await FLUSH();

      expect(component.isCreateBlocked).toBe(false);
      expect(component.tableRecords.every(r => r['_readonly'] === true)).toBe(true);
      const row = rowOf(component, victim.id);
      expect(titleEditorOf(child, component, row)).toBeUndefined();
      expect(actionIconNames(child, component, row)).toEqual(['view-action', 'delete-action']);

      tableOf(child).emit('icon_click', { name: 'delete-action', col: colOf(component, 'actions'), row });
      await FLUSH();
      await FLUSH();
      // 删除需经确认弹层
      await component.confirmDelete();
      await FLUSH();

      expect(await titlesOf(Invoice as unknown as EntityType)).toEqual(['keep']);
    });

    it('AC#12 delete: system 的实体：行可编辑并落库，操作列只剩查看', async () => {
      const contract = new Contract({ title: 'draft-terms' });
      await contract.save();
      const { child, component } = await renderList({ name: 'Contract' });
      await FLUSH();

      const row = rowOf(component, contract.id);
      expect(component.tableRecords[row - 1]['_readonly']).toBeUndefined();
      expect(titleEditorOf(child, component, row)).toBeDefined();
      expect(actionIconNames(child, component, row)).toEqual(['view-action']);

      tableOf(child).emit('change_cell_value', { col: colOf(component, 'title'), row, changedValue: 'final-terms' });
      await FLUSH();

      expect(await titlesOf(Contract as unknown as EntityType)).toEqual(['final-terms']);
    });

    describe('US-029 规则形式的入口按行与授权快照派生', () => {
      type Scoped = EntityBase & { title: string; tenantId: string };
      type Wrapper = ReturnType<typeof mountWithAiaoRx>['wrapper'];
      let scoped: AiaoRx;
      let rows: { a: Scoped; b: Scoped };

      const GRANTS = [
        { scope: 'tenant:a', permissions: ['read', 'edit'] },
        { scope: 'tenant:b', permissions: ['read'] }
      ];

      const noticeOf = (wrapper: Wrapper): string | undefined => {
        const notice = wrapper.find('[data-testid="entity-write-blocked"]');
        return notice.exists() ? notice.text() : undefined;
      };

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
        // 先卸载再断开：外层的卸载排在本层 afterEach 之后
        for (const wrapper of mounted.splice(0)) {
          wrapper.unmount();
        }
        await scoped.disconnectAll();
      });

      /** 挂载 TenantNote 列表并等首页加载完成 */
      async function renderScoped() {
        const { wrapper, child } = mountWithAiaoRx(EntityList, scoped, {
          props: { namespace: 'public', name: 'TenantNote' }
        });
        mounted.push(wrapper);
        const component = child.vm as unknown as ListVM;
        await FLUSH();
        await FLUSH();
        return { wrapper, child, component };
      }

      it('快照未取到：写入口全关并说明原因，行只读、只能查看', async () => {
        const { wrapper, child, component } = await renderScoped();

        expect(noticeOf(wrapper)).toContain('还没取到授权');
        expect(component.isCreateBlocked).toBe(true);
        expect(wrapper.element.textContent).not.toContain('+ 新增');
        expect(component.tableRecords).toHaveLength(2);
        expect(component.tableRecords.every(r => r['_readonly'] === true)).toBe(true);
        expect(actionIconNames(child, component, rowOf(component, rows.a.id))).toEqual(['view-action']);
      });

      it('a 可编辑、b 只读：a 的行可编辑可删，b 的行只读只能查看，新增放行', async () => {
        await scoped.grants.set(GRANTS);
        const { wrapper, child, component } = await renderScoped();

        const rowA = rowOf(component, rows.a.id);
        const rowB = rowOf(component, rows.b.id);
        expect(noticeOf(wrapper)).toBeUndefined();
        expect(component.isCreateBlocked).toBe(false);
        expect(wrapper.element.textContent).toContain('+ 新增');
        expect(component.tableRecords[rowA - 1]['_readonly']).toBeUndefined();
        expect(titleEditorOf(child, component, rowA)).toBeDefined();
        expect(actionIconNames(child, component, rowA)).toEqual(['view-action', 'delete-action']);
        expect(component.tableRecords[rowB - 1]['_readonly']).toBe(true);
        expect(titleEditorOf(child, component, rowB)).toBeUndefined();
        expect(actionIconNames(child, component, rowB)).toEqual(['view-action']);
      });

      it('收回 a 的 edit：不重新挂载，a 的行变只读、删除入口消失，新增关闭', async () => {
        await scoped.grants.set(GRANTS);
        const { wrapper, child, component } = await renderScoped();
        expect(actionIconNames(child, component, rowOf(component, rows.a.id))).toEqual([
          'view-action',
          'delete-action'
        ]);

        await scoped.grants.set([{ scope: 'tenant:a', permissions: ['read'] }]);
        await FLUSH();
        await FLUSH();

        const rowA = rowOf(component, rows.a.id);
        expect(component.tableRecords[rowA - 1]['_readonly']).toBe(true);
        expect(actionIconNames(child, component, rowA)).toEqual(['view-action']);
        expect(component.isCreateBlocked).toBe(true);
        expect(wrapper.element.textContent).not.toContain('+ 新增');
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
        for (const wrapper of mounted.splice(0)) {
          wrapper.unmount();
        }
        await team.disconnectAll();
      });

      /** 挂载 TeamNote 列表并等首页加载完成 */
      async function renderTeam() {
        const { wrapper, child } = mountWithAiaoRx(EntityList, team, {
          props: { namespace: 'test', name: 'TeamNote' }
        });
        mounted.push(wrapper);
        const component = child.vm as unknown as ListVM;
        await FLUSH();
        await FLUSH();
        return { wrapper, child, component };
      }

      type Mounted = Awaited<ReturnType<typeof renderTeam>>;

      const expectEditable = ({ wrapper, child, component }: Mounted): void => {
        expect(component.isCreateBlocked).toBe(false);
        expect(wrapper.element.textContent).toContain('+ 新增');
        for (const row of rows) {
          const index = rowOf(component, row.id);
          expect(component.tableRecords[index - 1]['_readonly']).toBeUndefined();
          expect(titleEditorOf(child, component, index)).toBeDefined();
          expect(actionIconNames(child, component, index)).toEqual(['view-action', 'delete-action']);
        }
      };

      const expectReadOnly = ({ wrapper, child, component }: Mounted): void => {
        expect(wrapper.element.textContent).not.toContain('+ 新增');
        for (const row of rows) {
          const index = rowOf(component, row.id);
          expect(component.tableRecords[index - 1]['_readonly']).toBe(true);
          expect(titleEditorOf(child, component, index)).toBeUndefined();
          expect(actionIconNames(child, component, index)).toEqual(['view-action']);
        }
      };

      it('本库的作用域有 edit：新增放行，每一行都可编辑、可删', async () => {
        await team.grants.set(EDITOR);
        const mountedList = await renderTeam();

        expect(mountedList.component.tableRecords).toHaveLength(2);
        expectEditable(mountedList);
      });

      it('降为 read 再升回：不重新挂载，新增隐藏、所有行只读、删除入口消失，升回后恢复', async () => {
        await team.grants.set(EDITOR);
        const mountedList = await renderTeam();
        expectEditable(mountedList);

        await team.grants.set(READER);
        await FLUSH();
        await FLUSH();
        expectReadOnly(mountedList);

        await team.grants.set(EDITOR);
        await FLUSH();
        await FLUSH();
        expectEditable(mountedList);
      });
    });
  });

  it('onQueryChange / onValidationChange 驱动筛选弹层状态与按钮可用性', async () => {
    await seedTodo('filter-guard');
    const { component } = await renderList();
    await FLUSH();

    component.toggleFilterPopover();
    component.onQueryChange({ combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'x' }] });
    component.onValidationChange({ valid: false });

    expect(component.pendingQuery.rules).toHaveLength(1);
    expect(component.pendingQueryValid).toBe(false);

    component.onValidationChange({ valid: true });
    expect(component.pendingQueryValid).toBe(true);
  });

  // ── 以下为覆盖率补充用例（只加不改既有用例） ─────────────────────────────

  it('initialFilter 合法 JSON 载入初始筛选，非法 JSON 静默忽略', async () => {
    await seedTodo('initial-filter-a');
    await seedTodo('initial-filter-b');

    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: {
        namespace: 'public',
        name: 'Todo',
        initialFilter: JSON.stringify({
          combinator: 'and',
          rules: [{ field: 'title', operator: 'contains', value: 'initial-filter' }]
        })
      }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    await FLUSH();
    await FLUSH();

    expect(component.isQueryActive).toBe(true);
    expect(component.filterQuery.rules).toHaveLength(1);
    await vi.waitFor(() => {
      expect(component.tableRecords).toHaveLength(2);
    });

    // 非法 JSON：保持空筛选且不抛错
    const { wrapper: badWrapper, child: badChild } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Todo', initialFilter: '{not-json' }
    });
    mounted.push(badWrapper);
    const badComponent = badChild.vm as unknown as ListVM;
    await FLUSH();
    await FLUSH();
    expect(badComponent.isQueryActive).toBe(false);
    await vi.waitFor(() => {
      expect(badComponent.tableRecords).toHaveLength(2);
    });
  });

  it('换实体而初始条件没变时仍按初始条件查询，每次换只查一次', async () => {
    await seedTodo('keep-a');
    await seedTodo('other');
    const where = { combinator: 'and', rules: [{ field: 'title', operator: 'contains', value: 'keep' }] };
    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Todo', initialFilter: JSON.stringify(where) }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    await vi.waitFor(() => expect(component.tableRecords).toHaveLength(1));
    await wrapper.get('[data-testid="clear-filter"]').trigger('click');
    await vi.waitFor(() => expect(component.tableRecords).toHaveLength(2));

    for (const [name, entity] of Object.entries({ Task, Todo })) {
      const queries = vi.spyOn(rx.entityManager.getRepository(entity as unknown as EntityType), 'findByCursor');
      await wrapper.setProps({ name });
      await FLUSH();
      expect(queries.mock.calls.map(([options]) => options.where)).toEqual([where]);
      expect(wrapper.get('.badge-primary').text()).toBe('1');
      queries.mockRestore();
    }
    await vi.waitFor(() => expect(component.tableRecords.map(record => record['title'])).toEqual(['keep-a']));
  });

  it('fixedQuery 单独生效，与用户筛选 AND 合并', async () => {
    await seedTodo('fixed-a');
    await seedTodo('fixed-b');
    await seedTodo('other');

    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: {
        namespace: 'public',
        name: 'Todo',
        fixedQuery: {
          combinator: 'and',
          rules: [{ field: 'title', operator: 'contains', value: 'fixed' }]
        }
      }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    await FLUSH();
    await FLUSH();

    // 仅固定条件（用户筛选为空）
    await vi.waitFor(() => {
      expect(component.tableRecords.map(r => r['title']).sort()).toEqual(['fixed-a', 'fixed-b']);
    });

    // 固定 + 用户条件 AND 合并
    component.onQueryChange({
      combinator: 'and',
      rules: [{ field: 'title', operator: 'contains', value: 'fixed-a' }]
    });
    component.applyFilter();
    await vi.waitFor(() => {
      expect(component.tableRecords.map(r => r['title'])).toEqual(['fixed-a']);
    });
  });

  it('未知实体：displayName 回退 name、列回退 actionsColumn、编辑与新增全部安全 no-op', async () => {
    const updatesBefore = adapter.changes.filter(c => c.type === 'UPDATE').length;

    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Ghost' }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    await FLUSH();

    expect(component.displayName).toBe('Ghost');
    expect(component.tableRecords).toEqual([]);
    expect((component.tableColumns as Array<{ title?: string }>)[0]?.title).toBe('操作');
    expect(component.createFormFieldConfigs).toEqual([]);
    expect(component.queryBuilderFields).toEqual([]);
    expect(component.loadMore).toBeUndefined();
    expect(() => component.openCreateDialog()).not.toThrow();

    // 无实体类时 flushPending 直接返回，不产生任何变更
    component.onCellChanged({
      col: 1,
      row: 1,
      field: 'title',
      value: 'x',
      record: { id: 'ghost-id' } as EntityTableRecord
    });
    await FLUSH();
    expect(adapter.changes.filter(c => c.type === 'UPDATE').length - updatesBefore).toBe(0);
  });

  it('MANY_TO_MANY 模式渲染「+ 添加」按钮并暴露 isM2m', async () => {
    await seedTodo('m2m-item');
    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Todo', relationKind: RelationKind.MANY_TO_MANY }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    await FLUSH();

    expect(component.isM2m).toBe(true);
    const el = wrapper.element as HTMLElement;
    expect(el.textContent).toContain('+ 添加');
    expect(el.textContent).not.toContain('+ 新增');
  });

  it('键盘：无历史时 Ctrl+Z / Ctrl+Shift+Z 不拦截（独立 AiaoRX 实例）', async () => {
    // 共享 rx 的历史变更日志跨用例只增不减，canUndo 不可控；
    // 用全新实例保证 undoCount 从 0 开始；用完 destroy 解除实体类全局绑定，
    // 否则后续用例 new Todo() 会撞上「multiple AiaoRX instances」。
    const fresh = createInMemoryAiaoRx([Todo as unknown as EntityType]);
    await fresh.connect(IN_MEMORY_ADAPTER_NAME);
    try {
      const { wrapper, child } = mountWithAiaoRx(EntityList, fresh, {
        props: { namespace: 'public', name: 'Todo' }
      });
      mounted.push(wrapper);
      const component = child.vm as unknown as ListVM;
      await FLUSH();

      expect(component.canUndo).toBe(false);
      expect(component.canRedo).toBe(false);
      const el = wrapper.element as HTMLElement;

      const noopUndo = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true });
      el.dispatchEvent(noopUndo);
      expect(noopUndo.defaultPrevented).toBe(false);

      const noopRedo = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, cancelable: true });
      el.dispatchEvent(noopRedo);
      expect(noopRedo.defaultPrevented).toBe(false);
    } finally {
      await fresh.destroy();
    }
  });

  it('键盘：Meta+Z 触发 undo；TEXTAREA/SELECT/其他键不拦截', async () => {
    await seedTodo('kb-guard');
    const { wrapper, component } = await renderList();
    await FLUSH();
    const el = wrapper.element as HTMLElement;

    // Meta+Z（macOS 习惯）与 Ctrl+Z 同效
    component.onCellChanged({
      col: 1,
      row: 1,
      field: 'title',
      value: 'after-meta',
      record: component.tableRecords[0]
    });
    await vi.waitFor(() => {
      expect(component.canUndo).toBe(true);
    });
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(component.tableRecords.map(r => r['title'])).toContain('kb-guard');
    });

    // TEXTAREA / SELECT 目标不拦截
    for (const tag of ['textarea', 'select'] as const) {
      const evt = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true });
      Object.defineProperty(evt, 'target', { value: document.createElement(tag) });
      el.dispatchEvent(evt);
      expect(evt.defaultPrevented).toBe(false);
    }

    // 非 z 键不拦截
    const other = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, cancelable: true });
    el.dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);

    // 无修饰键的 z 键不拦截
    const bareZ = new KeyboardEvent('keydown', { key: 'z', cancelable: true });
    el.dispatchEvent(bareZ);
    expect(bareZ.defaultPrevented).toBe(false);
  });

  it('onCellChanged：空字段/actions 忽略，未知字段原样入变更，同值与未知记录不落库', async () => {
    const target = await seedTodo('cell-guard');
    const { component } = await renderList();
    await FLUSH();
    const updatesBefore = adapter.changes.filter(c => c.type === 'UPDATE').length;

    component.onCellChanged({ col: 1, row: 1, field: '', value: 'x', record: { id: target.id } as EntityTableRecord });
    component.onCellChanged({
      col: 1,
      row: 1,
      field: 'actions',
      value: 'x',
      record: { id: target.id } as EntityTableRecord
    });
    await FLUSH();
    expect(adapter.changes.filter(c => c.type === 'UPDATE').length - updatesBefore).toBe(0);

    // 未知字段没有元数据 → 不做类型解析，原样写入
    component.onCellChanged({
      col: 1,
      row: 1,
      field: 'mystery',
      value: 'raw',
      record: { id: target.id } as EntityTableRecord
    });
    await FLUSH();
    const mystery = adapter.changes.filter(c => c.type === 'UPDATE').at(-1)!;
    expect(mystery.patch).toMatchObject({ mystery: 'raw' });

    // 同值编辑不产生 UPDATE
    const beforeSame = adapter.changes.filter(c => c.type === 'UPDATE').length;
    component.onCellChanged({
      col: 1,
      row: 1,
      field: 'mystery',
      value: 'raw',
      record: { id: target.id } as EntityTableRecord
    });
    await FLUSH();
    expect(adapter.changes.filter(c => c.type === 'UPDATE').length - beforeSame).toBe(0);

    // 记录 id 不在列表 → flushPending 跳过
    const beforeGhost = adapter.changes.filter(c => c.type === 'UPDATE').length;
    component.onCellChanged({
      col: 1,
      row: 1,
      field: 'title',
      value: 'x',
      record: { id: 'ghost-id' } as EntityTableRecord
    });
    await FLUSH();
    expect(adapter.changes.filter(c => c.type === 'UPDATE').length - beforeGhost).toBe(0);
  });

  it('onIconClicked：未知动作与未知记录 id 安全忽略', async () => {
    const target = await seedTodo('icon-guard');
    const { component } = await renderList();
    await FLUSH();

    await component.onIconClicked({ name: 'other-action', record: { id: target.id } });
    await component.onIconClicked({ name: 'delete-action', record: { id: 'ghost-id' } });
    await FLUSH();

    expect(component.tableRecords).toHaveLength(1);
  });

  it('onBatchUpdated：全 actions（含空键）变更不落库', async () => {
    const target = await seedTodo('batch-guard');
    const { component } = await renderList();
    await FLUSH();
    const before = adapter.changes.filter(c => c.type === 'UPDATE').length;

    component.onBatchUpdated([{ recordId: target.id, changes: { actions: 'x', '': 'y' } }]);
    await FLUSH();

    expect(adapter.changes.filter(c => c.type === 'UPDATE').length - before).toBe(0);
  });

  it('onSortClicked：空白字段忽略，非法 order 回退 normal，大写 DESC 生效', async () => {
    await seedTodo('sort-x');
    await seedTodo('sort-y');
    const { component } = await renderList();
    await FLUSH();

    component.onSortClicked({ field: '   ', order: 'asc' });
    component.onSortClicked({ field: 'title', order: 42 });
    component.onSortClicked({ field: 'title', order: 'diagonal' });
    await FLUSH();
    await FLUSH();
    // 非法输入不改变默认 id desc 排序
    expect(component.tableRecords).toHaveLength(2);

    component.onSortClicked({ field: 'title', order: 'DESC' });
    await vi.waitFor(() => {
      expect(component.tableRecords.map(r => r['title'])).toEqual(['sort-y', 'sort-x']);
    });
  });

  it('选择模式：alreadyLinkedIds 过滤已关联记录，m2mAlreadyLinkedIds 合并 db 与草稿', async () => {
    const a = await seedTodo('linked-a');
    const b = await seedTodo('linked-b');
    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: {
        namespace: 'public',
        name: 'Todo',
        mode: 'select',
        alreadyLinkedIds: new Set([a.id])
      }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    await FLUSH();

    await vi.waitFor(() => {
      expect(component.tableRecords.map(r => r['id'])).toEqual([b.id]);
    });
    expect(component.m2mAlreadyLinkedIds).toEqual(new Set([a.id, b.id]));
  });

  it('onQueryChange undefined 重置为空白查询', async () => {
    const { component } = await renderList();
    await FLUSH();

    component.onQueryChange(undefined);
    expect(component.pendingQuery.rules).toEqual([]);
  });

  it('M2M 确认：父实体关系 add + save；无关系属性时只 save；无父实体安全 no-op', async () => {
    await seedTodo('m2m-a');
    await seedTodo('m2m-b');
    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Todo' }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    await FLUSH();

    // 有关系属性：add + save
    const add = vi.fn();
    const save = vi.fn().mockResolvedValue(undefined);
    const parent = { id: 'p1', save, children$: { add } };
    await wrapper.setProps({ parentEntity: parent as never, parentRelationName: 'children' });
    await FLUSH();

    component.onM2mSelectionConfirmed(component.tableRecords as never);
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0].length).toBe(2);
    await FLUSH();
    expect(save).toHaveBeenCalled();

    // 无关系属性：跳过 add，仍 save
    const saveNoRel = vi.fn().mockResolvedValue(undefined);
    const parentNoRel = { id: 'p2', save: saveNoRel };
    await wrapper.setProps({ parentEntity: parentNoRel as never });
    await FLUSH();
    component.onM2mSelectionConfirmed(component.tableRecords as never);
    await FLUSH();
    expect(saveNoRel).toHaveBeenCalled();

    // 无父实体 / 无关系名：安全 no-op
    const { wrapper: loneWrapper, child: loneChild } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Todo' }
    });
    mounted.push(loneWrapper);
    const loneComponent = loneChild.vm as unknown as ListVM;
    await FLUSH();
    expect(() => loneComponent.onM2mSelectionConfirmed([])).not.toThrow();
    expect(() => loneComponent.m2mCancelSelection()).not.toThrow();
  });

  it('M2M 确认：有父实体但无关系名时跳过关系处理', async () => {
    await seedTodo('m2m-norel-a');
    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Todo' }
    });
    mounted.push(wrapper);
    const save = vi.fn().mockResolvedValue(undefined);
    const parent = { id: 'p9', save };
    const component = child.vm as unknown as ListVM;
    // 不设置 parentRelationName
    await wrapper.setProps({ parentEntity: parent as never });
    await FLUSH();

    component.onM2mSelectionConfirmed(component.tableRecords as never);
    await FLUSH();

    expect(save).not.toHaveBeenCalled();
  });

  it('M2M 确认：草稿父实体只合并本地草稿，不 save', async () => {
    await seedTodo('m2m-draft-a');
    await seedTodo('m2m-draft-b');
    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Todo' }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    const draftAdd = vi.fn();
    const draftSave = vi.fn();
    const draftParent = { id: 'p3', save: draftSave, children$: { add: draftAdd } };
    await wrapper.setProps({
      parentEntity: draftParent as never,
      parentRelationName: 'children',
      draftParentEntity: draftParent as never
    });
    await FLUSH();

    const before = component.filteredCount;
    component.onM2mSelectionConfirmed(component.tableRecords as never);

    expect(draftAdd).toHaveBeenCalled();
    expect(draftSave).not.toHaveBeenCalled();
    // 草稿并入本地列表：db 2 条 + 草稿 2 条
    expect(component.filteredCount).toBe(before + 2);
  });

  it('openM2mSelectDialog：打开真实对话框、重入被挡、取消后可重开', async () => {
    await seedTodo('m2m-dialog');
    const { wrapper, component } = await renderList();
    await FLUSH();

    // 打开真实对话框（DialogPortal 渲染 EntityDialog + 嵌套 EntityList）
    component.openM2mSelectDialog();
    await wrapper.vm.$nextTick();
    const dialogs = document.body.querySelectorAll('.rx-dialog-pane');
    expect(dialogs.length).toBe(1);
    expect(dialogs[0].textContent).toContain('添加Todo');

    // m2mDialogOpen 已持有 → 重入被挡
    component.openM2mSelectDialog();
    await wrapper.vm.$nextTick();
    expect(document.body.querySelectorAll('.rx-dialog-pane').length).toBe(1);

    // 取消关闭对话框后允许再次打开
    component.m2mCancelSelection();
    await wrapper.vm.$nextTick();
    await FLUSH();
    expect(document.body.querySelectorAll('.rx-dialog-pane').length).toBe(0);

    component.openM2mSelectDialog();
    await wrapper.vm.$nextTick();
    expect(document.body.querySelectorAll('.rx-dialog-pane').length).toBe(1);
    component.m2mCancelSelection();
    await wrapper.vm.$nextTick();
    await FLUSH();
  });

  it('createFormFieldConfigs 直接调用返回 Todo 新建表单字段', async () => {
    const { component } = await renderList();
    await FLUSH();

    expect(component.createFormFieldConfigs.length).toBeGreaterThan(0);
  });

  it('loadMore 透传列表加载函数', async () => {
    await seedTodo('load-more');
    const { component } = await renderList();
    await FLUSH();

    const fn = component.loadMore;
    expect(typeof fn).toBe('function');
  });

  it('view-action 打开 edit 详情对话框并加载记录数据', async () => {
    await seedTodo('dialog-me');
    const { wrapper, component } = await renderList();
    await FLUSH();
    const record = component.tableRecords[0];

    await component.onIconClicked({ name: 'view-action', record });
    await vi.waitFor(() => {
      const dialog = document.body.querySelector('.rx-dialog-pane');
      expect(dialog).toBeTruthy();
      // edit 模式：表单自带动作为「取消 / 保存」
      expect(dialog?.textContent).toContain('取消');
      expect(dialog?.textContent).toContain('保存');
    });
    // 编辑模式：表单已按记录 id 从仓库加载数据
    await vi.waitFor(() => {
      const inputs = [...document.body.querySelectorAll<HTMLInputElement>('.rx-dialog-pane input')];
      expect(inputs.some(i => i.value === 'dialog-me')).toBe(true);
    });

    // 清理：点「取消」关闭对话框，避免污染后续用例的 overlay 断言
    const cancel = [...document.body.querySelectorAll<HTMLButtonElement>('.rx-dialog-pane button')].find(b =>
      b.textContent?.includes('取消')
    );
    cancel?.click();
    await wrapper.vm.$nextTick();
    await FLUSH();
    expect(document.body.querySelector('.rx-dialog-pane')).toBeNull();
  });

  it('只读行（系统表）view-action 以 view 模式打开详情：字段只读、无保存入口', async () => {
    const { wrapper, component } = await renderList({ namespace: 'rx', name: 'AiaoRxBranch' });
    await FLUSH();
    const record = component.tableRecords[0]!;
    expect(record['_readonly']).toBe(true);

    await component.onIconClicked({ name: 'view-action', record });
    await vi.waitFor(() => {
      const form = document.body.querySelector('.rx-dialog-pane form');
      expect(form?.textContent).toContain(record['id'] as string);
      expect(form?.querySelectorAll('input, select, textarea')).toHaveLength(0);
      expect(form?.textContent).not.toContain('保存');
    });

    document.body.querySelector<HTMLButtonElement>('.rx-dialog-pane button[aria-label="关闭"]')?.click();
    await wrapper.vm.$nextTick();
    await FLUSH();
    expect(document.body.querySelector('.rx-dialog-pane')).toBeNull();
  });

  it('editChain 含记录 id 时 view-action 只 emit 不打开编辑对话框（防环）', async () => {
    const chained = await seedTodo('chained');
    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Todo', editChain: [chained.id] }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    await FLUSH();
    const record = component.tableRecords[0];

    await component.onIconClicked({ name: 'view-action', record });
    await FLUSH();

    expect(((child.emitted('viewEntity') as unknown as unknown[][]) ?? []).map(e => e[0])).toEqual([record]);
    expect(document.body.querySelector('.rx-dialog-pane')).toBeNull();
  });

  it('草稿行 view-action 只 emit 不打开编辑对话框', async () => {
    await seedTodo('draft-victim');
    const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
      props: { namespace: 'public', name: 'Todo' }
    });
    mounted.push(wrapper);
    const component = child.vm as unknown as ListVM;
    const draftParent = { id: 'p-draft', save: vi.fn(), children$: { add: vi.fn() } };
    await wrapper.setProps({
      parentEntity: draftParent as never,
      parentRelationName: 'children',
      draftParentEntity: draftParent as never
    });
    await FLUSH();
    const record = component.tableRecords[0];

    // 行经级联通道进入本地草稿集合（未落库，无法按 id 打开编辑）
    component.onM2mSelectionConfirmed(component.tableRecords as never);
    await FLUSH();

    await component.onIconClicked({ name: 'view-action', record });
    await FLUSH();

    expect(((child.emitted('viewEntity') as unknown as unknown[][]) ?? []).map(e => e[0])).toEqual([record]);
    expect(document.body.querySelector('.rx-dialog-pane')).toBeNull();
  });

  describe('dirty-change：新增 / 编辑表单的未保存输入交给宿主', () => {
    const pane = (): HTMLElement | null => document.body.querySelector('.rx-dialog-pane');
    /** 对话框表单里的 title 文本框（Todo 唯一的文本字段；Tab 是 radio，completed 是复选框）。 */
    const titleInput = (): HTMLInputElement => pane()!.querySelector<HTMLInputElement>('form input[type="text"]')!;
    /** 把 title 文本框改成 `value`：Vue 表单的文本框按 input 收值。 */
    const typeTitle = async (value: string): Promise<void> => {
      titleInput().value = value;
      titleInput().dispatchEvent(new Event('input'));
      // ui-sdk 受控 Input 要等重渲染后才同步内部状态；等一帧再进下一步（对齐真实逐键输入的帧间隔）
      await nextTick();
    };
    const dialogButton = (text: string): HTMLButtonElement =>
      [...pane()!.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === text)!;
    /** 列表按顺序发出的 dirty-change。 */
    const reportsOf = (child: ReturnType<typeof mountWithAiaoRx>['child']): boolean[] =>
      ((child.emitted('dirtyChange') as unknown as boolean[][] | undefined) ?? []).map(event => event[0]!);
    async function openCreate(component: ListVM): Promise<void> {
      component.openCreateDialog();
      await vi.waitFor(() => expect(pane()?.querySelector('form input[type="text"]')).toBeTruthy());
    }
    async function openEdit(component: ListVM, title: string): Promise<void> {
      await vi.waitFor(() => expect(component.tableRecords).toHaveLength(1));
      await component.onIconClicked({ name: 'view-action', record: component.tableRecords[0]! });
      await vi.waitFor(() =>
        expect(pane()?.querySelector<HTMLInputElement>('form input[type="text"]')?.value).toBe(title)
      );
    }

    it('新增对话框随内容定高，最高不超过视口', async () => {
      const { component } = await renderList();
      await openCreate(component);
      const overlay = pane()!;
      expect(overlay.style.height).toBe('');
      expect(overlay.style.minHeight).toBe('');
      expect(overlay.style.maxHeight).toBe('calc(100dvh - 1rem)');
    });

    it('新增对话框：输入后发出 true，继续输入不重复发出，取消后回到 false', async () => {
      const { child, component } = await renderList();
      await openCreate(component);
      expect(reportsOf(child)).toEqual([]);

      await typeTitle('甲');
      await typeTitle('甲乙');
      expect(reportsOf(child)).toEqual([true]);

      dialogButton('取消').click();
      await vi.waitFor(() => expect(pane()).toBeNull());
      expect(reportsOf(child)).toEqual([true, false]);
    });

    it('新增对话框：改回原值不算未保存；保存成功后回到 false，记录落库', async () => {
      const { child, component } = await renderList();
      await openCreate(component);

      await typeTitle('甲');
      await typeTitle('');
      expect(reportsOf(child)).toEqual([true, false]);

      await typeTitle('dirty-then-saved');
      dialogButton('保存').click();
      await vi.waitFor(() => expect(pane()).toBeNull());
      expect(reportsOf(child)).toEqual([true, false, true, false]);
      await vi.waitFor(async () => expect(await findTitles()).toContain('dirty-then-saved'));
    });

    it('编辑对话框：修改后发出 true，点遮罩关闭回到 false，记录不变', async () => {
      await seedTodo('edit-me');
      const { child, component } = await renderList();
      await openEdit(component, 'edit-me');

      await typeTitle('edited-but-closed');
      expect(reportsOf(child)).toEqual([true]);

      document.body
        .querySelector<HTMLElement>('.rx-dialog-overlay')!
        .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }));
      document.body
        .querySelector<HTMLElement>('.rx-dialog-overlay')!
        .dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerType: 'mouse' }));
      await vi.waitFor(() => expect(pane()).toBeNull());
      expect(reportsOf(child)).toEqual([true, false]);
      expect(await findTitles()).toEqual(['edit-me']);
    });

    it('编辑对话框：保存成功回到 false', async () => {
      await seedTodo('before-save');
      const { child, component } = await renderList();
      await openEdit(component, 'before-save');

      await typeTitle('after-save');
      dialogButton('保存').click();
      await vi.waitFor(() => expect(pane()).toBeNull());
      expect(reportsOf(child)).toEqual([true, false]);
      await vi.waitFor(async () => expect(await findTitles()).toEqual(['after-save']));
    });

    it('卸载时仍有未保存输入：补发一次 false，宿主不会停在 true', async () => {
      // 卸载会清掉 test-utils 的 emitted() 记录：改用宿主的监听属性收事件
      const reports: boolean[] = [];
      const { wrapper, child } = mountWithAiaoRx(EntityList, rx, {
        props: { namespace: 'public', name: 'Todo', onDirtyChange: (dirty: boolean) => reports.push(dirty) }
      });
      await FLUSH();
      await openCreate(child.vm as unknown as ListVM);
      await typeTitle('没保存就离开');
      expect(reports).toEqual([true]);

      wrapper.unmount();
      expect(reports).toEqual([true, false]);
      await vi.waitFor(() => expect(pane()).toBeNull());
    });
  });
});
