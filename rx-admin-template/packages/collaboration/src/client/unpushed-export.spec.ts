import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { collaborationEnglish } from '../messages.js';
import { assetLabels, assetSchema } from '../schema.testing.js';
import { useLabels } from './labels.js';
import type { PendingRow } from './pending-rows.js';
import { useTranslation } from './translate.js';
import { exportFileName, unpushedCsv } from './unpushed-export.js';

const row = (overrides: Partial<PendingRow> & Pick<PendingRow, 'recordId' | 'operation'>): PendingRow => ({
  key: `assets:AssetCategory:${overrides.recordId}`,
  entity: 'AssetCategory',
  before: null,
  after: null,
  fields: [],
  unchanged: false,
  ...overrides
});

describe('导出修改清单（ADMIN-US-234 AC#4）', () => {
  beforeEach(() => useLabels(assetLabels));
  afterEach(() => useLabels(undefined));

  it('每行一个字段变化，列为分支、实体、记录、操作、字段、改前、改后；实体与字段用界面标签、记录用显示名，带 UTF-8 BOM', () => {
    const csv = unpushedCsv(
      [
        {
          name: '调价',
          rows: [
            row({ recordId: 'c1', operation: 'insert', after: { name: '新分类' }, fields: ['name'] }),
            row({
              recordId: 'c2',
              operation: 'update',
              before: { name: '办公' },
              after: { name: '办公设备' },
              fields: ['name']
            }),
            row({ recordId: 'c3', operation: 'delete', before: { name: '旧的' }, fields: ['name'] })
          ]
        }
      ],
      assetSchema
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      '分支,实体,记录,操作,字段,改前,改后',
      '调价,分类,新分类,新增,名称,,新分类',
      '调价,分类,办公设备,修改,名称,办公,办公设备',
      '调价,分类,旧的,删除,名称,旧的,',
      ''
    ]);
  });
  it('多条分支在同一个文件里，「分支」列区分；新增后删除与没有字段差异的记录各占一行、字段为空；记录列用显示名，没有字段可取时写实体名、不写记录标识（ADMIN-US-255）', () => {
    const csv = unpushedCsv(
      [
        { name: '甲', rows: [row({ recordId: 'c1', operation: 'insert-delete' })] },
        {
          name: '乙',
          rows: [
            row({ recordId: 'c2', operation: 'update', before: { name: '同' }, after: { name: '同' }, unchanged: true })
          ]
        }
      ],
      assetSchema
    );
    expect(csv.slice(1).split('\r\n').slice(1, 3)).toEqual(['甲,分类,分类,新增后删除,,,', '乙,分类,同,修改,,,']);
  });
  it('改前与改后都是空值的字段不导出（2026-12-11）：新增只导出有数据的字段；一个字段也没填的新记录与空串、null 互改的更新各占一行、字段为空', () => {
    const csv = unpushedCsv(
      [
        {
          name: '甲',
          rows: [
            row({
              recordId: 'c1',
              operation: 'insert',
              after: { name: '有名字', description: null },
              fields: ['description', 'name']
            }),
            row({
              recordId: 'c2',
              operation: 'insert',
              after: { name: null, description: '' },
              fields: ['description', 'name']
            }),
            row({
              recordId: 'c3',
              operation: 'update',
              before: { description: null },
              after: { description: '' },
              fields: ['description']
            })
          ]
        }
      ],
      assetSchema
    );
    expect(csv.slice(1).split('\r\n').slice(1, 4)).toEqual([
      '甲,分类,有名字,新增,名称,,有名字',
      '甲,分类,分类,新增,,,',
      '甲,分类,分类,修改,,,'
    ]);
  });
  it('含逗号、引号与换行的单元格加引号；以公式字符开头的单元格前加单引号，防止表格软件当公式执行', () => {
    const csv = unpushedCsv(
      [
        {
          name: '=SUM(A1)',
          rows: [row({ recordId: 'c1', operation: 'insert', after: { name: '甲,"乙"\n丙' }, fields: ['name'] })]
        }
      ],
      assetSchema
    );
    expect(csv.slice(1).split('\r\n')[1]).toBe(`'=SUM(A1),分类,"甲,""乙""\n丙",新增,名称,,"甲,""乙""\n丙"`);
  });
  it('界面是英文时列标题、实体、操作与字段都用英文标签，分支名与业务值原样不翻译（ADMIN-US-268 AC#8）', () => {
    const english = collaborationEnglish as Readonly<Record<string, string>>;
    useTranslation((key, values) =>
      (english[key.slice('collaboration.'.length)] ?? key).replace(
        /\{(v\d+)\}/g,
        (_match, name: string) => values[name] ?? ''
      )
    );
    try {
      const csv = unpushedCsv(
        [
          {
            name: '调价',
            rows: [row({ recordId: 'c1', operation: 'insert', after: { name: '新分类' }, fields: ['name'] })]
          }
        ],
        assetSchema
      );
      expect(csv.slice(1).split('\r\n').slice(0, 2)).toEqual([
        'Branch,Entity,Record,Actions,Field,Before,After',
        '调价,Category,新分类,Added,Name,,新分类'
      ]);
    } finally {
      useTranslation(undefined);
    }
  });
  it('文件名：修改清单、分支名与本机日期，去掉文件名里不能用的字符', () => {
    expect(exportFileName(['调价/二月'], new Date(2026, 11, 3))).toBe('修改清单-调价_二月-2026-12-03.csv');
    expect(exportFileName(['甲', '乙'], new Date(2026, 0, 9))).toBe('修改清单-2026-01-09.csv');
  });
});
