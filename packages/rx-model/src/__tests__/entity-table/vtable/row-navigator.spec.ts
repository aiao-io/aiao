// @vitest-environment happy-dom
/**
 * @fileoverview 行级键盘入口（US-546）：画布之外叠一层与表格行同步的无障碍 DOM，
 * 只用键盘逐行定位、打开详情、删除，焦点按记录标识回到原来那一行。
 */
import { I18n } from '@aiao/rx-i18n';
import type * as VTable from '@visactor/vtable';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { actionsColumn, getRowActions } from '../../../entity-table/columns/column-utils.js';
import type { EntityTableRecord } from '../../../entity-table/interfaces.js';
import {
  createEntityRowNavigator,
  describeEntityRow,
  type EntityRowNavigator
} from '../../../entity-table/vtable/row-navigator.js';
import { modelEnMessages, modelMessages } from '../../../messages.js';

type Handler = (args: unknown) => void;

/** 行号即表格行（第 0 行是表头），只保留行导航用到的方法面。 */
class RowTable {
  readonly columnHeaderLevelCount = 1;
  readonly handlers = new Map<string, Handler[]>();
  readonly scrolledRows: number[] = [];
  on(type: string, handler: Handler): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
  }
  emit(type: string, args: unknown = {}): void {
    for (const handler of this.handlers.get(type) ?? []) handler(args);
  }
  scrollToCell(cell: { row: number }): void {
    this.scrolledRows.push(cell.row);
  }
  getCellRelativeRect(_col: number, row: number): { top: number; height: number } {
    return { top: row * 40, height: 40 };
  }
}

const columns = [
  { field: 'id', title: 'ID' },
  { field: 'title', title: '标题' },
  { field: 'done', title: '完成' },
  { field: 'note', title: '备注', fieldFormat: (r: Record<string, unknown>) => `«${String(r['note'])}»` },
  { field: 'extra', title: '额外' },
  { field: 'createdAt', title: '创建时间' },
  actionsColumn('操作', '删除', record => record['_readonly'] !== true, '查看')
] as unknown as Record<string, unknown>[];

const rows = (...ids: string[]): EntityTableRecord[] =>
  ids.map(id => ({ id, title: `t-${id}`, done: false, note: id, extra: 'x' }));

let navigator: EntityRowNavigator | undefined;
afterEach(() => {
  navigator?.destroy();
  navigator = undefined;
  document.body.innerHTML = '';
});

function mount(records: EntityTableRecord[], options: { loadMore?: () => void; i18n?: I18n } = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const table = new RowTable();
  const onAction = vi.fn();
  navigator = createEntityRowNavigator({
    host,
    table: table as unknown as VTable.ListTable,
    idField: 'id',
    i18n: options.i18n,
    onAction,
    loadMore: options.loadMore
  });
  navigator.update(records, columns);
  const row = () => host.querySelector<HTMLElement>('[data-testid="entity-row"]')!;
  const list = () => host.querySelector<HTMLElement>('[data-testid="entity-row-nav"]')!;
  const key = (target: HTMLElement, value: string) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }));
  return { host, table, onAction, row, list, key };
}

describe('getRowActions', () => {
  it('与操作列的画布图标同一判定：可删的行有查看与删除，不可删的行只剩查看', () => {
    expect(getRowActions(columns, { id: 'a' })).toEqual(['view', 'delete']);
    expect(getRowActions(columns, { id: 'b', _readonly: true })).toEqual(['view']);
  });

  it('没有操作列的表格没有行内操作', () => {
    expect(getRowActions([{ field: 'title' }], { id: 'a' })).toEqual([]);
  });
});

describe('describeEntityRow', () => {
  it('读出位置与前三个主要字段：跳过 id、时间戳与操作列，按列的格式化显示值', () => {
    expect(describeEntityRow({ id: 'a', title: '苹果', done: true, note: 'n', extra: 'x' }, columns, 0, 3)).toBe(
      '第 1 行，共 3 行：标题：苹果；完成：是；备注：«n»'
    );
  });

  it('空值读作未填写；英文界面用英文词条', () => {
    const i18n = new I18n({
      locale: 'en',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });
    expect(describeEntityRow({ id: 'a', title: '', done: false, note: 'n' }, columns, 1, 2, i18n)).toBe(
      'Row 2 of 2: 标题: Not provided; 完成: No; 备注: «n»'
    );
    i18n.destroy();
  });
});

describe('EntityRowNavigator', () => {
  it('渲染当前行：网格、行位置、可读名与行内操作按钮；只有当前行在 Tab 顺序里', () => {
    const { host, row, list } = mount(rows('a', 'b', 'c'));
    const grid = host.querySelector('[role="grid"]')!;

    expect(list().getAttribute('tabindex')).toBe('-1');
    expect(grid.getAttribute('aria-rowcount')).toBe('3');
    expect(row().getAttribute('role')).toBe('row');
    expect(row().getAttribute('tabindex')).toBe('0');
    expect(row().getAttribute('aria-rowindex')).toBe('1');
    expect(row().dataset['recordId']).toBe('a');
    expect(row().getAttribute('aria-label')).toBe('第 1 行，共 3 行：标题：t-a；完成：否；备注：«a»');
    const view = host.querySelector<HTMLButtonElement>('[data-testid="entity-row-view"]')!;
    const remove = host.querySelector<HTMLButtonElement>('[data-testid="entity-row-delete"]')!;
    expect(view.getAttribute('aria-label')).toBe('查看第 1 行');
    expect(remove.getAttribute('aria-label')).toBe('删除第 1 行');
    expect(view.tabIndex).toBe(-1);
    expect(remove.tabIndex).toBe(-1);
    expect([...host.querySelectorAll('[tabindex="0"]')]).toEqual([row()]);
  });

  it('焦点进入这一层之前，当前行跟着列表第一行走；进入之后按记录标识记住位置', () => {
    const { row, key } = mount(rows('a', 'b'));
    navigator!.update(rows('new', 'a', 'b'), columns);
    expect(row().dataset['recordId']).toBe('new');

    row().focus();
    key(row(), 'ArrowDown');
    (document.activeElement as HTMLElement).blur();
    navigator!.update(rows('newer', 'new', 'a', 'b'), columns);
    expect(row().dataset['recordId']).toBe('a');
  });

  it('上下方向键逐行移动，Home / End 到首尾；移动时把画布滚到该行并让焦点指示跟上', () => {
    const { table, row, key } = mount(rows('a', 'b', 'c'));
    row().focus();

    key(row(), 'ArrowDown');
    expect(row().dataset['recordId']).toBe('b');
    expect(row().getAttribute('aria-rowindex')).toBe('2');
    expect(table.scrolledRows.at(-1)).toBe(2);
    expect(row().style.top).toBe('80px');
    expect(document.activeElement).toBe(row());
    expect(row().dataset['focused']).toBe('true');

    key(row(), 'End');
    expect(row().dataset['recordId']).toBe('c');
    key(row(), 'ArrowUp');
    expect(row().dataset['recordId']).toBe('b');
    key(row(), 'Home');
    expect(row().dataset['recordId']).toBe('a');
    key(row(), 'ArrowUp');
    expect(row().dataset['recordId']).toBe('a');
  });

  it('移到已加载区域末尾再按下：触发分批加载，新行到达后移到下一条', () => {
    const loadMore = vi.fn();
    const { row, key } = mount(rows('a', 'b'), { loadMore });
    row().focus();
    key(row(), 'End');
    key(row(), 'ArrowDown');

    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(row().dataset['recordId']).toBe('b');

    navigator!.update(rows('a', 'b', 'c', 'd'), columns);
    expect(row().dataset['recordId']).toBe('c');
    expect(row().getAttribute('aria-rowindex')).toBe('3');
    expect(document.activeElement).toBe(row());
  });

  it('Enter 打开当前行的详情：与指针点「查看」图标走同一个动作名', () => {
    const { row, key, onAction } = mount(rows('a', 'b'));
    row().focus();
    key(row(), 'ArrowDown');
    key(row(), 'Enter');

    expect(onAction).toHaveBeenCalledWith('view-action', expect.objectContaining({ id: 'b' }));
  });

  it('左右方向键在行与行内操作之间移动，按钮点击触发对应动作，Esc 回到行', () => {
    const { host, row, key, onAction } = mount(rows('a'));
    const view = host.querySelector<HTMLButtonElement>('[data-testid="entity-row-view"]')!;
    const remove = host.querySelector<HTMLButtonElement>('[data-testid="entity-row-delete"]')!;
    row().focus();

    key(row(), 'ArrowRight');
    expect(document.activeElement).toBe(view);
    key(view, 'ArrowRight');
    expect(document.activeElement).toBe(remove);
    remove.click();
    expect(onAction).toHaveBeenLastCalledWith('delete-action', expect.objectContaining({ id: 'a' }));
    key(remove, 'ArrowLeft');
    expect(document.activeElement).toBe(view);
    key(view, 'ArrowLeft');
    expect(document.activeElement).toBe(row());
    key(row(), 'ArrowRight');
    key(view, 'Escape');
    expect(document.activeElement).toBe(row());
  });

  it('焦点在行内操作上时列表刷新：焦点留在同一个操作上；该操作不再可用时回到行', () => {
    const { host, row, key } = mount(rows('a'));
    row().focus();
    key(row(), 'ArrowRight');
    key(document.activeElement as HTMLElement, 'ArrowRight');

    navigator!.update(rows('a'), columns);
    expect(document.activeElement).toBe(host.querySelector('[data-testid="entity-row-delete"]'));

    navigator!.update([{ id: 'a', title: 'ro', _readonly: true }], columns);
    expect(document.activeElement).toBe(row());
  });

  it('不可删的行（只读或没有删除权）：键盘与读屏都找不到删除入口', () => {
    const { host, row, key, onAction } = mount([{ id: 'a', title: 'ro', _readonly: true }]);
    row().focus();

    expect(host.querySelector('[data-testid="entity-row-delete"]')).toBeNull();
    expect(host.textContent).not.toContain('删除');
    key(row(), 'ArrowRight');
    key(document.activeElement as HTMLElement, 'ArrowRight');
    expect(document.activeElement?.getAttribute('data-testid')).toBe('entity-row-view');
    key(row(), 'Delete');
    expect(onAction).not.toHaveBeenCalled();
  });

  it('不抢占画布已占用的键：Delete、Backspace、Space 在行上什么都不做，也不拦截', () => {
    const { row, key, onAction } = mount(rows('a'));
    row().focus();
    for (const value of ['Delete', 'Backspace', ' ']) {
      expect(key(row(), value)).toBe(true);
    }
    expect(onAction).not.toHaveBeenCalled();
  });

  it('关闭详情后焦点按记录标识回到原来那一行，即使列表期间重排', () => {
    const { row, key } = mount(rows('a', 'b', 'c'));
    row().focus();
    key(row(), 'ArrowDown');
    key(row(), 'Enter');
    (document.activeElement as HTMLElement).blur();

    navigator!.update(rows('c', 'a', 'b'), columns);
    navigator!.restoreFocus();

    expect(document.activeElement).toBe(row());
    expect(row().dataset['recordId']).toBe('b');
    expect(row().getAttribute('aria-rowindex')).toBe('3');
  });

  it('记录已不在列表里：焦点回到列表本身', () => {
    const { row, key, list } = mount(rows('a', 'b'));
    row().focus();
    key(row(), 'Enter');
    navigator!.update(rows('b'), columns);
    navigator!.restoreFocus();

    expect(document.activeElement).toBe(list());
  });

  it('指针打开的对话框关闭时不动焦点（画布图标点击清掉键盘来源）', () => {
    const { row, key, table } = mount(rows('a', 'b'));
    row().focus();
    key(row(), 'Enter');
    table.emit('icon_click', { name: 'view-action', col: 1, row: 2 });
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();

    navigator!.restoreFocus();
    expect(document.activeElement).toBe(outside);
  });

  it('删除确认后：等记录从列表消失再把焦点落到相邻行；最后一行落到上一行；列表变空落到列表本身', () => {
    const { row, key, list, host } = mount(rows('a', 'b', 'c'));
    row().focus();
    key(row(), 'ArrowDown');
    key(row(), 'ArrowRight');
    key(document.activeElement as HTMLElement, 'ArrowRight');
    (document.activeElement as HTMLElement).click();

    navigator!.restoreFocus({ removed: true });
    navigator!.update(rows('a', 'c'), columns);
    expect(document.activeElement).toBe(row());
    expect(row().dataset['recordId']).toBe('c');

    key(row(), 'Enter');
    navigator!.restoreFocus({ removed: true });
    navigator!.update(rows('a'), columns);
    expect(row().dataset['recordId']).toBe('a');

    key(row(), 'Enter');
    navigator!.update([], columns);
    navigator!.restoreFocus({ removed: true });
    expect(document.activeElement).toBe(list());
    expect(host.querySelector('[role="grid"]')?.hasAttribute('hidden')).toBe(true);
  });

  it('要求回到当前行时不管从哪里来都把焦点交过去，不滚动表格；一行都没有时落到列表本身', () => {
    const { row, key, table, list } = mount(rows('a', 'b'));
    const outside = document.body.appendChild(document.createElement('button'));
    outside.focus();
    navigator!.restoreFocus({ current: true });
    expect(document.activeElement).toBe(row());
    expect(row().dataset['recordId']).toBe('a');
    expect(table.scrolledRows).toEqual([]);

    key(row(), 'ArrowDown');
    outside.focus();
    navigator!.restoreFocus({ current: true });
    expect(document.activeElement).toBe(row());
    expect(row().dataset['recordId']).toBe('b');

    outside.focus();
    navigator!.update([], columns);
    navigator!.restoreFocus({ current: true });
    expect(document.activeElement).toBe(list());
  });

  it('列表本身获得焦点时，方向键回到当前行', () => {
    const { row, key, list } = mount(rows('a', 'b'));
    list().focus();
    key(list(), 'ArrowDown');
    expect(document.activeElement).toBe(row());
  });

  it('画布滚动时焦点指示跟着重新定位；语言切换时可读名随之刷新', async () => {
    const i18n = new I18n({
      locale: 'zh-Hans',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });
    const { table, row, host } = mount(rows('a'), { i18n });
    table.getCellRelativeRect = () => ({ top: 7, height: 40 });
    table.emit('scroll');
    expect(row().style.top).toBe('7px');

    await i18n.setLocale('en');
    expect(row().getAttribute('aria-label')).toBe('Row 1 of 1: 标题: t-a; 完成: No; 备注: «a»');
    expect(host.querySelector('[data-testid="entity-row-view"]')?.getAttribute('aria-label')).toBe('View row 1');
    i18n.destroy();
  });

  it('焦点离开这一层后焦点指示与行内操作收起', () => {
    const { row } = mount(rows('a'));
    row().focus();
    expect(row().dataset['focused']).toBe('true');
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();
    expect(row().dataset['focused']).toBeUndefined();
  });

  it('destroy 移除整层 DOM', () => {
    const { host } = mount(rows('a'));
    navigator!.destroy();
    navigator = undefined;
    expect(host.children).toHaveLength(0);
  });
});
