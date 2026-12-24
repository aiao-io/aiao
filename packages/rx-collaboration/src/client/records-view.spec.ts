import { Entity, EntityBase, PropertyType } from '@aiao/rx';
import { formatEntityFieldValue } from '@aiao/rx-model';
import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Records } from '../model.js';
import { manifestOf, planningSchema } from '../planning.testing.js';
import { assetLabels, assetSchema } from '../schema.testing.js';
import { displayValue, useLabels } from './labels.js';
import type { PendingRow } from './pending-rows.js';
import { shownValue } from './pending-text.js';
import { recordGroups } from './push-records.js';
import { cellText, readOnlyRecords, titleOf } from './records-view.js';
import { useTranslation } from './translate.js';
import { unpushedCsv } from './unpushed-export.js';
beforeEach(() => {
  vi.stubGlobal('document', new Window().document);
  useLabels(assetLabels);
});
afterEach(() => {
  useTranslation(undefined);
  useLabels(undefined);
  vi.unstubAllGlobals();
});
/** 每个实体一张表：实体标题（含条数）、表头与各行单元格的文字。 */
function tables(records: Records) {
  return [...readOnlyRecords(records, assetSchema).querySelectorAll<HTMLElement>('[data-entity]')].map(group => ({
    entity: group.dataset['entity'],
    heading: group.querySelector('h3')?.textContent,
    head: [...group.querySelectorAll('th')].map(cell => cell.textContent),
    rows: [...group.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent))
  }));
}

describe('只读记录表', () => {
  it('同一页放几份时用范围区分表格的焦点键，重绘之后找得回原来那一张（ADMIN-US-291 AC#23）', () => {
    const records: Records = { a: { entity: 'Asset', fields: { name: '显示器' } } };
    const key = (scope?: string) =>
      readOnlyRecords(records, assetSchema, scope).querySelector<HTMLElement>('.overflow-x-auto')!.dataset['focusKey'];
    expect([key(), key('version:v1'), key('anchor:t1')]).toEqual([
      'table:Asset',
      'table:version:v1:Asset',
      'table:anchor:t1:Asset'
    ]);
  });
  const records = { a: { entity: 'Asset' as const, fields: { name: '工作站', status: null, purchasePrice: 120 } } };

  it('按实体分组、字段成列：翻译实体与字段标签，空值显示「—」，用户录入的数据原样显示', () => {
    useTranslation(key => `<${key.replace('collaboration.', '')}>`);
    expect(tables(records)).toEqual([
      {
        entity: 'Asset',
        heading: '<资产>1',
        head: ['<名称>', '<状态>', '<购入价>'],
        rows: [['工作站', '—', '120']]
      }
    ]);
  });

  it('没有翻译函数时直接显示中文原文', () => {
    expect(tables(records)).toEqual([
      { entity: 'Asset', heading: '资产1', head: ['名称', '状态', '购入价'], rows: [['工作站', '—', '120']] }
    ]);
  });

  it('只显示日期的日期字段按日期显示：记录里存的是 ISO 时刻文本（落库形态），表格只取日期部分', () => {
    const dated = {
      e: { entity: 'AssetEvent' as const, fields: { summary: '安装系统', happenedAt: '2026-11-16T00:00:00.000Z' } }
    };
    expect(tables(dated)).toEqual([
      { entity: 'AssetEvent', heading: '维护记录1', head: ['事项', '日期'], rows: [['安装系统', '2026-11-16']] }
    ]);
  });

  it('实体按清单顺序排列；记录名称取实体的标题字段，没有标题取值时取实体显示名加第一个非空业务字段的值，不用记录标识（ADMIN-US-255）', () => {
    const view = tables({
      x: { entity: 'Asset', fields: { status: '在用' } },
      y: { entity: 'AssetCategory', fields: { name: '电脑' } }
    });
    expect(view.map(table => table.entity)).toEqual(['AssetCategory', 'Asset']);
    expect(view.map(table => table.rows[0][0])).toEqual(['电脑', '资产 在用']);
  });

  it('单值关联显示目标记录的名称；同一份记录里找不到目标时显示「（已删除的记录）」，不显示标识（ADMIN-US-255）', () => {
    const view = tables({
      cat: { entity: 'AssetCategory', fields: { name: '电脑' } },
      pc: { entity: 'Asset', fields: { name: '工作站', categoryId: 'cat' } },
      lost: { entity: 'Asset', fields: { name: '旧机', categoryId: 'gone' } }
    });
    const assets = view.find(table => table.entity === 'Asset')!;
    expect(assets.head).toEqual(['名称', '分类']);
    expect(assets.rows).toEqual([
      ['工作站', '电脑'],
      ['旧机', '（已删除的记录）']
    ]);
  });

  it('没有任何记录时显示「暂无记录」', () => {
    const empty = readOnlyRecords({}, assetSchema);
    expect(empty.textContent).toBe('暂无记录');
    expect(empty.dataset['empty']).toBe('true');
  });
});

/** 组件层的清单：带枚举选项文字与货币、百分比、评分、时长格式的数字（ADMIN-US-255 AC#2；不改共用的夹具）。 */
@Entity({
  name: 'Quote',
  namespace: 'planning',
  tableName: 'quote',
  displayName: '报价',
  properties: [
    { name: 'subject', type: PropertyType.string, nullable: true, displayName: '事由' },
    {
      name: 'status',
      type: PropertyType.enum,
      enum: ['draft', 'sent'],
      options: { draft: { label: '草稿' } },
      nullable: true,
      displayName: '状态'
    },
    { name: 'amount', type: PropertyType.number, format: { kind: 'currency', currency: 'CNY' }, nullable: true },
    { name: 'rate', type: PropertyType.number, format: { kind: 'percentage', scale: '0..1' }, nullable: true },
    { name: 'score', type: PropertyType.number, format: { kind: 'rating', min: 0, max: 5, step: 1 }, nullable: true },
    { name: 'hours', type: PropertyType.number, format: { kind: 'duration', unit: 'h' }, nullable: true },
    { name: 'sentAt', type: PropertyType.date, nullable: true }
  ]
})
class Quote extends EntityBase {
  subject?: string;
  status?: string;
  amount?: number;
  rate?: number;
  score?: number;
  hours?: number;
  sentAt?: string;
}
const quoteSchema = manifestOf([Quote], 1);

describe('未推送修改里的枚举（ADMIN-US-291 AC#21）', () => {
  it('推送弹窗、「我的修改」与导出的清单显示选项文字，与差异表一致；没有选项文字时原样', () => {
    expect(displayValue(quoteSchema, 'Quote', 'status', 'draft')).toBe('草稿');
    expect(displayValue(quoteSchema, 'Quote', 'status', 'sent')).toBe('sent');
    expect(displayValue(quoteSchema, 'Quote', 'subject', 'draft')).toBe('draft');
    expect(shownValue(quoteSchema, 'Quote', 'status', 'draft', '—')).toBe('草稿');
    expect(shownValue(quoteSchema, 'Quote', 'status', null, '—')).toBe('—');
    const rows: PendingRow[] = [
      {
        key: 'planning:Quote:q1',
        entity: 'Quote',
        recordId: 'q1',
        operation: 'update',
        before: { subject: '三季度', status: 'sent' },
        after: { subject: '三季度', status: 'draft' },
        fields: ['status'],
        unchanged: false
      }
    ];
    const [group] = recordGroups(rows, quoteSchema);
    expect(group.querySelector('li li')?.textContent).toBe('状态：sent → 草稿');
    expect(unpushedCsv([{ name: '甲', rows }], quoteSchema)).toContain(',状态,sent,草稿');
  });
  it('选项文字经词条表翻译', () => {
    // 只翻译词条表里有的文字，与差异表相同
    const listed = JSON.parse(JSON.stringify(quoteSchema).replaceAll('草稿', '待审核')) as typeof quoteSchema;
    useTranslation(key => key.replace('collaboration.', 'EN '));
    expect(shownValue(listed, 'Quote', 'status', 'draft', '—')).toBe('EN 待审核');
    expect(shownValue(quoteSchema, 'Quote', 'status', 'draft', '—')).toBe('草稿');
  });
});

describe('取值的显示规则（ADMIN-US-255 AC#2）：差异表与冲突面板共用', () => {
  const show = (schema: typeof assetSchema, entity: string, field: string, value: unknown, records: Records = {}) =>
    cellText(schema, records, entity, field, value as never);

  it('空值显示「—」；布尔显示「是」「否」，本机存成 0 与 1 时也一样', () => {
    for (const empty of [null, undefined, '']) expect(show(planningSchema, 'Milestone', 'name', empty)).toBe('—');
    expect([true, 1, false, 0].map(value => show(planningSchema, 'Milestone', 'done', value))).toEqual([
      '是',
      '是',
      '否',
      '否'
    ]);
  });

  it('只记日期的字段只显示年月日（不经时区换算）；其余日期时间与平台实体表格的写法相同', () => {
    expect(show(assetSchema, 'AssetEvent', 'happenedAt', '2026-11-16T00:00:00.000Z')).toBe('2026-11-16');
    const at = '2026-03-04T08:30:00.000Z';
    expect(show(planningSchema, 'Milestone', 'dueOn', at)).toBe(formatEntityFieldValue('date', at));
    expect(show(quoteSchema, 'Quote', 'sentAt', at)).toBe(formatEntityFieldValue('date', at));
  });

  it('货币、百分比、评分与时长格式的数字与平台实体表格的写法相同；只带上下界的数字原样', () => {
    const quote = quoteSchema.entities[0]!.fields;
    const format = (field: string) => quote.find(item => item.field === field)!.format;
    for (const [field, value] of [
      ['amount', 1234.5],
      ['rate', 0.25],
      ['score', 4],
      ['hours', 3]
    ] as const)
      expect(show(quoteSchema, 'Quote', field, value), field).toBe(
        formatEntityFieldValue('number', value, format(field))
      );
    expect(show(quoteSchema, 'Quote', 'amount', 1234.5)).toBe('1234.5 CNY');
    expect(show(planningSchema, 'Project', 'budget', 1200)).toBe('1200');
  });

  it('枚举有选项文字时显示选项文字，没有时显示枚举值', () => {
    expect(show(quoteSchema, 'Quote', 'status', 'draft')).toBe('草稿');
    expect(show(quoteSchema, 'Quote', 'status', 'sent')).toBe('sent');
    expect(show(planningSchema, 'Project', 'stage', 'build')).toBe('build');
  });

  it('关联字段显示对方的记录标题：先在给定的记录里找，再交调用方的查找函数，都找不到时显示「（已删除的记录）」，不显示标识', () => {
    const records: Records = { p1: { entity: 'Project', fields: { title: '官网改版' } } };
    expect(show(planningSchema, 'Milestone', 'projectId', 'p1', records)).toBe('官网改版');
    const lookup = (id: string) => (id === 'p2' ? { entity: 'Project', fields: { title: '主干上的项目' } } : undefined);
    expect(cellText(planningSchema, records, 'Milestone', 'projectId', 'p2', lookup)).toBe('主干上的项目');
    expect(cellText(planningSchema, records, 'Milestone', 'projectId', 'gone', lookup)).toBe('（已删除的记录）');
  });

  it('记录名称：标题字段有值时取它；没有时取实体显示名加第一个非空业务字段的值；什么都没有时只写实体显示名', () => {
    useLabels(undefined);
    const quote = (fields: Records[string]['fields']) => titleOf(undefined, 'q1', { entity: 'Quote', fields });
    expect(titleOf(undefined, 'q1', { entity: 'Quote', fields: {} })).toBe('Quote');
    expect(quote({ subject: null, status: 'draft' })).toBe('Quote draft');
  });
});
