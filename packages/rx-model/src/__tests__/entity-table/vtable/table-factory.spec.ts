// @vitest-environment happy-dom
import { I18n } from '@aiao/rx-i18n';
import type { ListTableConstructorOptions } from '@visactor/vtable';
import { describe, expect, it, vi } from 'vitest';
import {
  _resetEditorRegistry,
  buildTableOptions,
  createListTable,
  ensureBaseEditorRegistered,
  registerEditor
} from '../../../entity-table/vtable/table-factory.js';
import { modelEnMessages, modelMessages } from '../../../messages.js';

vi.mock('@visactor/vtable', async importOriginal => ({
  ...(await importOriginal<typeof import('@visactor/vtable')>()),
  ListTable: class {
    readonly #listeners = new Map<string, (event: object) => void>();
    readonly colCount = 0;

    constructor(
      _container: HTMLElement,
      private readonly options: ListTableConstructorOptions
    ) {}

    on(event: string, listener: (event: object) => void): void {
      this.#listeners.set(event, listener);
    }

    fireListeners(event: string, payload: object): void {
      this.#listeners.get(event)?.(payload);
    }

    getBodyColumnDefine(col: number) {
      return this.options.columns?.[col];
    }

    release(): void {
      this.#listeners.clear();
    }
  }
}));

describe('ensureBaseEditorRegistered', () => {
  it('does not throw on first call', () => {
    _resetEditorRegistry();
    expect(() => ensureBaseEditorRegistered()).not.toThrow();
  });

  it('is idempotent (second call is a no-op)', () => {
    _resetEditorRegistry();
    ensureBaseEditorRegistered();
    expect(() => ensureBaseEditorRegistered()).not.toThrow();
  });
});

describe('_resetEditorRegistry', () => {
  it('allows re-registration after reset', () => {
    ensureBaseEditorRegistered();
    _resetEditorRegistry();
    expect(() => ensureBaseEditorRegistered()).not.toThrow();
  });
});

describe('buildTableOptions', () => {
  it('returns default options with records and columns', () => {
    const records = [{ id: '1', name: 'test' }] as Record<string, unknown>[];
    const columns = [{ field: 'name', title: 'Name' }];
    const opts = buildTableOptions(records, columns, false);

    expect(opts.records).toBe(records);
    expect(opts.columns).toBe(columns);
    expect(opts.widthMode).toBe('autoWidth');
    expect(opts.autoFillWidth).toBe(true);
    expect(opts.rightFrozenColCount).toBe(1);
    expect(opts.hierarchyIndent).toBe(20);
    expect(opts.editCellTrigger).toEqual(['keydown', 'doubleclick']);
  });

  it('merges custom options', () => {
    const opts = buildTableOptions([], [], true, { widthMode: 'standard', defaultRowHeight: 40 });
    expect(opts.widthMode).toBe('standard');
    expect(opts.defaultRowHeight).toBe(40);
    expect(opts.autoFillWidth).toBe(true);
  });

  it('includes theme', () => {
    const opts = buildTableOptions([], [], false);
    expect(opts.theme).toBeDefined();
  });

  it('includes rowSeriesNumber with drag', () => {
    const opts = buildTableOptions([], [], false);
    expect(opts.rowSeriesNumber).toEqual({ title: '', width: 40, dragOrder: true });
  });
});

describe('registerEditor', () => {
  it('does not throw', () => {
    expect(() => registerEditor('test-editor', {})).not.toThrow();
  });
});

describe('createListTable', () => {
  const readonlyRecord = { id: '1', name: 'test', _readonly: true };
  const doubleClick = {
    col: 0,
    row: 1,
    cellLocation: 'body',
    field: 'name',
    originData: readonlyRecord,
    target: undefined
  } as const;
  const setup = (locale = 'zh-Hans') => {
    const container = document.createElement('div');
    const i18n = new I18n({
      locale,
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });
    const columns = [
      { field: 'name', title: 'Name', editor: 'input-editor' },
      { field: 'id', title: 'ID', _readonly: true }
    ];
    const notify = vi.fn();
    const table = createListTable(container, [readonlyRecord], columns, false, undefined, i18n, notify);
    return { table, notify };
  };

  it.each([
    ['zh-Hans', '此记录仅可查看，无法编辑。'],
    ['en', 'This record is read-only and cannot be edited.']
  ])('notifies the host in %s when a read-only record is double-clicked', (locale, message) => {
    const { table, notify } = setup(locale);
    table.fireListeners('dblclick_cell', doubleClick);
    expect(notify).toHaveBeenCalledExactlyOnceWith(message);
    table.release();
  });

  it('外部只读（US-542）把列标成不可编辑时，双击只读行照样提示', () => {
    const container = document.createElement('div');
    const notify = vi.fn();
    const columns = [{ field: 'name', title: 'Name', _readonly: true, _hostReadonly: true }];
    const table = createListTable(container, [readonlyRecord], columns, false, undefined, undefined, notify);
    table.fireListeners('dblclick_cell', doubleClick);
    expect(notify).toHaveBeenCalledOnce();
    table.release();
  });

  it.each([
    ['可编辑行', { originData: { id: '2', name: 'edit' } }],
    ['列头', { row: 0, cellLocation: 'columnHeader' }],
    ['系统列', { col: 1, field: 'id' }],
    ['行号', { field: undefined }],
    ['分组行', { originData: { ...readonlyRecord, vtableMerge: true } }],
    ['新增行', { originData: { ...readonlyRecord, _isAddRow: true } }],
    ['表格空白处', { originData: undefined }]
  ] as const)('双击%s时不弹 Toast', (_name, event) => {
    const { table, notify } = setup();
    table.fireListeners('dblclick_cell', { ...doubleClick, ...event });
    expect(notify).not.toHaveBeenCalled();
    table.release();
  });
});
