/** 字段旁与摘要共用的问题清单（US-105 T2）。 */
import { describe, expect, it } from 'vitest';
import { saveFailureIssue } from '../../entity-detail/save-issue.js';
import { displayedFieldErrors, firstErrorField } from '../../entity-form/form-issues.js';
import { buildFormIssues, issueFocusField } from '../../entity-form/issue-list.js';
import { saveIssueFieldErrors, type EntitySaveFailure, type FormFieldConfig, type FormIssue } from '../../headless.js';

const fields: FormFieldConfig[] = [
  { field: 'name', displayName: '名称', type: 'string' },
  { field: 'price', displayName: '价格', type: 'number' },
  { field: 'category', displayName: '分类', type: 'string' },
  { field: 'tenant', displayName: '租户', type: 'string', hidden: true },
  { field: 'code', displayName: '编码', type: 'string', readonly: true }
];

const failureOf = (constrained: readonly string[], kind: EntitySaveFailure['kind'] = 'unique'): EntitySaveFailure => ({
  kind,
  fields: constrained,
  submitted: {},
  cause: new Error('UNIQUE constraint failed: asset.name')
});

const issueOf = (constrained: readonly string[], kind?: EntitySaveFailure['kind']): FormIssue =>
  saveFailureIssue(failureOf(constrained, kind), fields);

const priceError = { field: 'price', message: '价格 不能小于 0' };

describe('问题清单的顺序与归并', () => {
  it('按表单顺序，表单级问题在最后', () => {
    const errors = [priceError, { field: 'category', message: '分类 是必填项' }];
    expect(buildFormIssues(fields, errors, issueOf(['name'])).map(issue => issue.key)).toEqual([
      'save',
      'field:price',
      'field:category'
    ]);
    expect(buildFormIssues(fields, errors, issueOf([], 'unknown')).map(issue => issue.key)).toEqual([
      'field:price',
      'field:category',
      'save'
    ]);
    expect(buildFormIssues(fields, [], null)).toEqual([]);
  });

  it('校验问题带字段与文案；同一字段先校验后保存', () => {
    const issues = buildFormIssues(fields, [priceError], issueOf(['price'], 'check'));
    expect(issues.map(issue => issue.source)).toEqual(['validation', 'save']);
    expect(issues[0]).toEqual({
      key: 'field:price',
      source: 'validation',
      fields: ['price'],
      message: '价格 不能小于 0'
    });
  });

  it('联合约束只出一条，相关字段齐全并按表单顺序', () => {
    expect(buildFormIssues(fields, [], issueOf(['category', 'name']))).toEqual([
      {
        key: 'save',
        source: 'save',
        fields: ['name', 'category'],
        message: '名称和分类的组合已存在，请调整其中一项。'
      }
    ]);
  });
});

describe('隐藏与只读字段', () => {
  it('不进 fields 也不进文案；多字段唯一只剩一个可编辑字段时不说它自身重复', () => {
    for (const other of ['tenant', 'code']) {
      expect(issueOf(['name', other])).toMatchObject({
        fields: ['name'],
        message: '名称与其他内容的组合已存在，请调整名称。'
      });
    }
    expect(issueOf(['name', 'tenant', 'category'])).toMatchObject({
      fields: ['name', 'category'],
      message: '名称和分类的组合已存在，请调整其中一项。'
    });
  });

  it.each(['unique', 'check', 'exclusion'] as const)('%s 没有可编辑的相关字段时按表单级提示', kind => {
    expect(issueOf(['tenant', 'code'], kind)).toMatchObject({
      fields: [],
      message: '有一项不能在此修改的内容与已有数据冲突，请检查关联记录或联系管理员。'
    });
  });

  it('不在这张表单里的字段同样不进清单', () => {
    expect(issueOf(['name', 'warehouse'])).toMatchObject({
      fields: ['name'],
      message: '名称与其他内容的组合已存在，请调整名称。'
    });
  });
});

describe('定位与展开', () => {
  it('issueFocusField 只在恰好一条、只涉及一个字段时返回字段', () => {
    expect(issueFocusField([])).toBeUndefined();
    expect(issueFocusField(buildFormIssues(fields, [priceError], null))).toBe('price');
    expect(issueFocusField([issueOf(['name'])])).toBe('name');
    expect(issueFocusField([issueOf(['name', 'category'])])).toBeUndefined();
    expect(issueFocusField([issueOf([], 'network')])).toBeUndefined();
    expect(issueFocusField(buildFormIssues(fields, [priceError], issueOf(['name'])))).toBeUndefined();
  });

  it('saveIssueFieldErrors 把保存问题按字段展开，不含校验问题与表单级问题', () => {
    const joint = issueOf(['name', 'category']);
    expect(saveIssueFieldErrors(buildFormIssues(fields, [priceError], joint))).toEqual([
      { field: 'name', message: joint.message },
      { field: 'category', message: joint.message }
    ]);
    expect(saveIssueFieldErrors([issueOf([], 'unknown')])).toEqual([]);
  });
});

describe('字段旁要显示的错误', () => {
  const parseError = { field: 'price', message: '价格 请输入数字', reason: { kind: 'parse', value: '一' } } as const;

  it('先表单自己的，再宿主传入的；同一字段多条都在，文案相同只留一条', () => {
    const shown = displayedFieldErrors(
      [priceError],
      [
        { field: 'price', message: '价格已存在，请使用其他价格。' },
        { field: 'price', message: priceError.message },
        { field: 'name', message: '名称已存在，请使用其他名称。' }
      ]
    );
    expect([...shown]).toEqual([
      ['price', [priceError.message, '价格已存在，请使用其他价格。']],
      ['name', ['名称已存在，请使用其他名称。']]
    ]);
  });

  it('字段已有自己的错误时，宿主回传的校验结果（带 reason）不再显示；没有时照常显示', () => {
    const stale = { ...parseError, message: 'Price must be a number' };
    expect(displayedFieldErrors([parseError], [stale]).get('price')).toEqual([parseError.message]);
    expect(displayedFieldErrors([], [stale]).get('price')).toEqual([stale.message]);
    expect(displayedFieldErrors([], undefined).size).toBe(0);
  });
});

it('校验没通过时聚焦第一个出错又能修改的字段，跳过只读的', () => {
  const readonlyFirst = fields.map((config, index) => ({ ...config, readonly: index === 0 }));
  const [first, second] = readonlyFirst.map(({ field }) => ({ field, message: `${field} 出错` }));
  expect(firstErrorField({ fields: readonlyFirst, visibleErrors: [first!, second!] })).toBe(second!.field);
  expect(firstErrorField({ fields: readonlyFirst, visibleErrors: [first!] })).toBeUndefined();
});
