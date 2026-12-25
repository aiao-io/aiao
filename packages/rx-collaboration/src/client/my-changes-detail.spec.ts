import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetLabels, assetSchema } from '../schema.testing.js';
import { useLabels } from './labels.js';
import {
  detailHead,
  detailNote,
  fullDataToggle,
  fullDataView,
  operations,
  pendingFieldChanges,
  pendingFieldLines,
  recordDetail,
  type FieldLine
} from './my-changes-detail.js';
import type { PendingRow } from './pending-rows.js';
import { recordName } from './pending-text.js';
import { useTranslation } from './translate.js';

let window: Window;
beforeEach(() => {
  window = new Window({ url: 'https://app.test/my-changes' });
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
  useLabels(assetLabels);
});
afterEach(() => {
  useTranslation(undefined);
  useLabels(undefined);
  vi.unstubAllGlobals();
});

const row = (overrides: Partial<PendingRow> = {}): PendingRow => ({
  key: 'assets:Asset:a2',
  entity: 'Asset',
  recordId: 'a2',
  operation: 'update',
  before: { name: '显示器', purchasePrice: 1500, status: null, updatedAt: '2026-12-09T08:00:00Z' },
  after: { name: '显示器 27 寸', purchasePrice: 1800, status: '', updatedAt: '2026-12-10T08:00:00Z' },
  fields: ['name', 'purchasePrice', 'status', 'updatedAt'],
  unchanged: false,
  ...overrides
});
const cells = (line: Element) => [...line.querySelectorAll('td')].map(cell => cell.textContent);
const lines = (node: ParentNode) => [...node.querySelectorAll<HTMLElement>('[data-testid="my-changes-field"]')];

describe('改动的详情（修改页签与历史页签共用，2026-12-11）', () => {
  it('待推送的一行换成字段行：系统字段不算改动、改前与改后都是空值的字段不列；标签按数据模式清单，取值是界面文字', () => {
    expect(pendingFieldLines(row(), assetSchema)).toEqual([
      { name: 'name', label: '名称', before: '显示器', after: '显示器 27 寸', changed: true },
      { name: 'purchasePrice', label: '购入价', before: '1500', after: '1800', changed: true }
    ]);
    // 新增后又删除与没有字段差异的修改没有字段可列；还没有数据模式清单时字段名与取值原样
    expect(pendingFieldLines(row({ operation: 'insert-delete', before: null, after: null }), assetSchema)).toEqual([]);
    expect(pendingFieldLines(row({ unchanged: true }), assetSchema)).toEqual([]);
    expect(pendingFieldLines(row(), undefined).map(line => line.name)).toEqual(['name', 'purchasePrice', 'updatedAt']);
  });

  it('一条记录的详情：头部是名称、实体与操作，工具在最右边；字段表是字段、改前、改后，改前标红、改后标绿', () => {
    const tool = document.createElement('button');
    const title = document.createElement('h3');
    title.textContent = '显示器 27 寸';
    const fields: FieldLine[] = [
      { name: 'name', label: '名称', before: '显示器', after: '显示器 27 寸', changed: true }
    ];
    const detail = recordDetail({
      title,
      entity: '资产',
      operation: 'update',
      fields,
      empty: '没有字段差异',
      tools: [tool]
    });
    expect(detail.dataset['testid']).toBe('my-changes-record');
    expect(detail.dataset['operation']).toBe('update');
    const head = detail.querySelector<HTMLElement>('[data-testid="my-changes-detail-head"]')!;
    expect(head.firstElementChild?.textContent).toBe('显示器 27 寸资产修改');
    expect(head.lastElementChild).toBe(tool);
    expect([...detail.querySelectorAll('th')].map(cell => cell.textContent)).toEqual(['字段', '改前', '改后']);
    const [line] = lines(detail);
    expect(line.dataset).toMatchObject({ field: 'name', changed: 'true' });
    expect(cells(line)).toEqual(['名称', '显示器', '显示器 27 寸']);
    const [, before, after] = [...line.querySelectorAll('td')];
    expect(before.className).toContain('bg-error/10');
    expect(after.className).toContain('bg-success/10');
  });

  it('字段表与完整数据的表都能用键盘停上去左右滚动（ADMIN-US-291 AC#23）', () => {
    const frames = (node: HTMLElement) =>
      [...node.querySelectorAll<HTMLElement>('.overflow-x-auto')].map(frame => [
        frame.tabIndex,
        frame.getAttribute('aria-label')
      ]);
    const holder = document.createElement('div');
    holder.append(pendingFieldChanges(row(), assetSchema));
    expect(frames(holder)).toEqual([[0, `${recordName(row(), assetSchema)} 的字段差异`]]);
    expect(frames(fullDataView({ a2: { entity: 'Asset', fields: { name: '显示器' } } }, assetSchema))).toEqual([
      [0, '资产']
    ]);
  });

  it('没改的字段作上下文（历史页签）：排在改动的字段之后、颜色淡一些、两边相同、不标红绿', () => {
    const fields: FieldLine[] = [
      { name: 'name', label: '名称', before: '甲', after: '乙', changed: true },
      { name: 'description', label: '说明', before: '电脑', after: '电脑', changed: false }
    ];
    const detail = recordDetail({
      title: document.createElement('span'),
      entity: '分类',
      operation: 'update',
      fields,
      empty: '没有字段差异'
    });
    const [changed, context] = lines(detail);
    expect(changed.dataset['changed']).toBe('true');
    expect(context.dataset['changed']).toBe('false');
    expect(context.className).toContain('text-base-content/70');
    expect([...context.querySelectorAll('td')].some(cell => cell.className.includes('bg-'))).toBe(false);
  });

  it('没有字段可列时写说明（中文原文经词条表翻译）；表上方可以放提示', () => {
    // 词条表里有的原文才交给翻译函数（`没有字段差异` 在词条表里）
    useTranslation(key => `[${key.replace('collaboration.', '')}]`);
    const note = document.createElement('p');
    note.textContent = '提示';
    const detail = recordDetail({
      title: document.createElement('span'),
      entity: '资产',
      operation: 'update',
      fields: [],
      empty: '没有字段差异',
      notes: [note]
    });
    expect(lines(detail)).toHaveLength(0);
    expect(detail.querySelector('table')).toBeNull();
    expect(detail.textContent).toContain('提示');
    expect(detail.textContent).toContain('[没有字段差异]');
  });

  it('放弃修改的确认框里逐条列出字段差异：字段表；新增后又删除、没有字段差异时是一句说明', () => {
    expect(lines(pendingFieldChanges(row(), assetSchema)).map(line => line.dataset['field'])).toEqual([
      'name',
      'purchasePrice'
    ]);
    expect(
      pendingFieldChanges(row({ operation: 'insert-delete', before: null, after: null }), assetSchema).textContent
    ).toBe('推送后云端不留这条记录');
    expect(pendingFieldChanges(row({ unchanged: true }), assetSchema).textContent).toBe('没有字段差异');
  });

  it('头部与说明：头部左边是标题、右边是工具；操作的写法与颜色（新增绿、修改黄、删除红）', () => {
    const left = document.createElement('span');
    const tool = document.createElement('button');
    const head = detailHead([left], [tool]);
    expect(head.dataset['testid']).toBe('my-changes-detail-head');
    expect([...head.children].map(node => node.tagName.toLowerCase())).toEqual(['div', 'button']);
    expect(head.firstElementChild?.firstElementChild).toBe(left);
    expect(detailHead([]).children).toHaveLength(1);
    expect(detailNote('需要联网').textContent).toBe('需要联网');
    expect(Object.entries(operations).map(([operation, value]) => [operation, value.label, value.tone])).toEqual([
      ['insert', '新增', 'success'],
      ['update', '修改', 'warning'],
      ['delete', '删除', 'error'],
      ['insert-delete', '新增后删除', 'ghost']
    ]);
  });

  it('「查看这个版本的完整数据」开关：按下时写「查看改动的记录」并带 aria-pressed，点它调用切换', () => {
    const toggle = vi.fn();
    const off = fullDataToggle(false, toggle);
    expect(off.dataset['testid']).toBe('my-changes-full-data');
    expect(off.dataset['focusKey']).toBe('full-data');
    expect(off.getAttribute('aria-pressed')).toBe('false');
    expect(off.textContent).toBe('查看这个版本的完整数据');
    off.click();
    expect(toggle).toHaveBeenCalledOnce();
    const on = fullDataToggle(true, toggle);
    expect(on.getAttribute('aria-pressed')).toBe('true');
    expect(on.textContent).toBe('查看改动的记录');
  });

  it('完整数据：只读的记录表，每个实体一张表，用户数据原样；没有记录时写暂无记录', () => {
    const full = fullDataView(
      {
        a1: { entity: 'Asset', fields: { name: '显示器', purchasePrice: 1800 } },
        c1: { entity: 'AssetCategory', fields: { name: '办公' } }
      },
      assetSchema
    );
    expect(full.dataset['testid']).toBe('my-changes-full');
    expect(
      [...full.querySelectorAll<HTMLElement>('[data-entity]')].map(group => group.dataset['entity']).sort()
    ).toEqual(['Asset', 'AssetCategory']);
    expect(full.textContent).toContain('显示器');
    expect(full.querySelector('input, textarea')).toBeNull();
    expect(fullDataView({}, assetSchema).textContent).toContain('暂无记录');
  });
});
