import { describe, expect, it } from 'vitest';
import type { FieldMetadata, QueryBuilderRuleGroup } from '../../../query-builder/models/query-builder-state.js';
import { createQueryBuilderController } from '../../../query-builder/services/headless.js';
import {
  defaultQueryRule,
  defaultQuerySubcondition,
  queryRuleFieldChange,
  queryRuleOperatorChange,
  resolveQueryDrop
} from '../../../query-builder/utils/rule-linkage.js';

const fields: FieldMetadata[] = [
  { name: 'title', displayName: '标题', type: 'string' },
  { name: 'views', displayName: '浏览量', type: 'number' },
  { name: 'published', displayName: '已发布', type: 'boolean' },
  {
    name: 'author',
    displayName: '作者',
    type: 'relation',
    isRelation: true,
    relationFields: [{ name: 'name', displayName: '姓名', type: 'string' }]
  }
];

/** 规则树的 id 骨架：分组写成 `[id, ...children]`，规则写成 id。 */
type Shape = string | Shape[];
const shape = (group: QueryBuilderRuleGroup): Shape[] => [
  group.id,
  ...group.rules.map(item => ('rules' in item ? shape(item) : item.id))
];

describe('QueryBuilderController 公开动作（US-403 AC#7）', () => {
  it('新增、修改、删除分组与规则，调整嵌套与顺序，查询输出跟随状态', () => {
    const controller = createQueryBuilderController({ fields });
    const root = controller.snapshot.state.rootGroup.id;
    const a = controller.addRule(root, { field: 'title', operator: '=', value: 'A' });
    const group = controller.addGroup(root, 'or');
    const b = controller.addRule(group, { field: 'views', operator: '>', value: 5 });
    const c = controller.addRule(group, { field: 'title', operator: 'contains', value: 'x' });
    controller.updateGroupCombinator(root, 'or');
    controller.updateRule(c, { value: 'y' });
    expect(controller.toAiaoRxQuery()).toEqual({
      combinator: 'or',
      rules: [
        { field: 'title', operator: '=', value: 'A' },
        {
          combinator: 'or',
          rules: [
            { field: 'views', operator: '>', value: 5 },
            { field: 'title', operator: 'contains', value: 'y' }
          ]
        }
      ]
    });

    controller.moveItem(c, root, 0);
    controller.moveItem(a, group, 1);
    expect(shape(controller.snapshot.state.rootGroup)).toEqual([root, c, [group, b, a]]);
    expect(controller.snapshot.query).toEqual(controller.toAiaoRxQuery());

    controller.remove(group);
    expect(controller.toAiaoRxQuery()).toEqual({
      combinator: 'or',
      rules: [{ field: 'title', operator: 'contains', value: 'y' }]
    });
    expect(() => controller.remove(root)).toThrow();
    controller.clear();
    expect(controller.toAiaoRxQuery()).toEqual({ combinator: 'and', rules: [] });
  });

  it('嵌套与移动沿用现有限制：超过最大嵌套层级、分组移进自身都被拒绝，状态不变', () => {
    const controller = createQueryBuilderController({ fields, config: { maxNestingLevel: 3 } });
    const root = controller.snapshot.state.rootGroup.id;
    const outer = controller.addGroup(root);
    const inner = controller.addGroup(outer);
    expect(() => controller.addGroup(inner)).toThrow();
    const before = controller.snapshot.state;
    expect(() => controller.moveItem(outer, inner, 0)).toThrow();
    expect(controller.snapshot.state).toEqual(before);
  });

  it('只读控制器拒绝写动作，读取、转换与校验照常', () => {
    const controller = createQueryBuilderController({
      fields,
      readonly: true,
      initialQuery: { combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'A' }] }
    });
    const root = controller.snapshot.state.rootGroup.id;
    const rule = controller.snapshot.state.rootGroup.rules[0]!.id;
    const writes = [
      () => controller.addRule(root),
      () => controller.addGroup(root),
      () => controller.updateRule(rule, { value: 'B' }),
      () => controller.updateGroupCombinator(root, 'or'),
      () => controller.remove(rule),
      () => controller.moveItem(rule, root, 0),
      () => controller.clear(),
      () => controller.fromAiaoRxQuery({ combinator: 'and', rules: [] })
    ];
    for (const write of writes) expect(write).toThrow(/readonly/);
    expect(controller.snapshot.readonly).toBe(true);
    expect(controller.toAiaoRxQuery()).toEqual({
      combinator: 'and',
      rules: [{ field: 'title', operator: '=', value: 'A' }]
    });
    expect(controller.validate().valid).toBe(true);
  });
});

describe('QueryBuilderController 字段联动、子查询与校验（US-403 AC#8）', () => {
  it('按默认构建器的联动建规则：关系字段 exists 加子条件，换字段、换操作符重置值与子查询', () => {
    const controller = createQueryBuilderController({ fields });
    const root = controller.snapshot.state.rootGroup.id;
    const rule = controller.addRule(root, defaultQueryRule(fields[0]!));
    controller.updateRule(rule, queryRuleFieldChange(controller.snapshot.fields, 'author'));
    const where = defaultQuerySubcondition(fields[3]!.relationFields ?? [])!;
    controller.updateRule(rule, { where: { ...where, rules: [{ ...where.rules[0]!, value: '张三' }] } });
    const withWhere = controller.toAiaoRxQuery().rules[0];
    expect(withWhere).toMatchObject({
      field: 'author',
      operator: 'exists',
      where: { combinator: 'and', rules: [{ field: 'name', operator: '=', value: '张三' }] }
    });
    expect(withWhere).not.toHaveProperty('value');

    controller.updateRule(rule, queryRuleOperatorChange('notNull'));
    expect(controller.snapshot.state.rootGroup.rules[0]).toMatchObject({
      field: 'author',
      operator: 'notNull',
      value: null,
      where: undefined
    });
    // 换字段同样要清掉子查询：先恢复 exists 与子条件，再换字段
    controller.updateRule(rule, { ...queryRuleOperatorChange('exists'), where });
    expect(controller.snapshot.state.rootGroup.rules[0]).toMatchObject({ operator: 'exists', where });
    controller.updateRule(rule, queryRuleFieldChange(controller.snapshot.fields, 'published'));
    expect(controller.snapshot.state.rootGroup.rules[0]).toMatchObject({
      field: 'published',
      operator: '=',
      value: false,
      where: undefined
    });
    expect(controller.snapshot.valid).toBe(true);
  });

  it('不合法输入的错误带规则 ID：同一字段两条规则只有一条出错时，定位到出错的那一条', () => {
    const controller = createQueryBuilderController({ fields });
    const root = controller.snapshot.state.rootGroup.id;
    controller.addRule(root, { field: 'views', operator: '>', value: 5 });
    const bad = controller.addRule(root, { field: 'views', operator: '>', value: '不是数字' });
    const unknown = controller.addRule(root, { field: 'gone', operator: '=', value: 'x' });
    const { valid, errors = [] } = controller.snapshot.validation;
    expect(valid).toBe(false);
    expect(new Set(errors.map(error => error.ruleId))).toEqual(new Set([bad, unknown]));
    expect(errors.find(error => error.ruleId === unknown)).toMatchObject({ field: 'gone', rule: 'fieldExists' });
    expect(controller.validate().errors?.map(error => error.ruleId)).toEqual(errors.map(error => error.ruleId));
  });

  it('子查询里的错误归到外层的关系规则，字段带外层前缀', () => {
    const controller = createQueryBuilderController({ fields });
    const root = controller.snapshot.state.rootGroup.id;
    const rule = controller.addRule(root, defaultQueryRule(fields[3]!));
    controller.updateRule(rule, {
      where: {
        id: '',
        combinator: 'and',
        rules: [{ id: '', field: 'name', operator: 'between', value: 'x' }]
      }
    });
    const errors = controller.snapshot.validation.errors ?? [];
    expect(errors.length).toBeGreaterThan(0);
    for (const error of errors)
      expect(error).toMatchObject({ ruleId: rule, field: expect.stringMatching(/^author\./) });
  });

  it('拖放落点经 resolveQueryDrop 换算后移动，与默认构建器的拖放结果一致', () => {
    const controller = createQueryBuilderController({ fields });
    const root = controller.snapshot.state.rootGroup.id;
    const a = controller.addRule(root, defaultQueryRule(fields[0]!));
    const b = controller.addRule(root, defaultQueryRule(fields[1]!));
    const group = controller.addGroup(root);
    const c = controller.addRule(group, defaultQueryRule(fields[2]!));
    const drop = (item: string, target: string, position: 'before' | 'after' | 'into'): void => {
      const to = resolveQueryDrop(controller.snapshot.state.rootGroup, item, target, position)!;
      controller.moveItem(item, to.groupId, to.index);
    };
    drop(a, b, 'after');
    expect(shape(controller.snapshot.state.rootGroup)).toEqual([root, b, a, [group, c]]);
    drop(b, group, 'into');
    expect(shape(controller.snapshot.state.rootGroup)).toEqual([root, a, [group, c, b]]);
    drop(c, a, 'before');
    expect(shape(controller.snapshot.state.rootGroup)).toEqual([root, c, a, [group, b]]);
  });

  it('平铺条件：同一字段的同一操作符重复时不通过，关掉后恢复（US-551）', () => {
    const controller = createQueryBuilderController({ fields });
    const rule = { ...defaultQueryRule(fields[0]!), value: 'x' };
    controller.addRule(undefined, rule);
    const second = controller.addRule(undefined, rule);
    controller.addRule(undefined, { ...rule, operator: '!=' });
    expect(controller.validate().valid).toBe(true);
    const events: boolean[] = [];
    controller.subscribe((snapshot, event) => event.type === 'validationChanged' && events.push(snapshot.valid));

    controller.setFlat(true);
    expect(controller.validate().errors).toEqual([expect.objectContaining({ ruleId: second, rule: 'duplicate' })]);
    controller.setFlat(false);
    expect(controller.validate().valid).toBe(true);
    expect(events).toEqual([false, true]);
  });

  it('平铺条件：「或」与分组都不通过，各条都说明原因；不到两项条件时「或」没有意义（US-551）', () => {
    const controller = createQueryBuilderController({ fields });
    const field = fields[0]!.name;
    const rule = (value: string, operator = '=') => ({ field, operator, value });
    controller.setFlat(true);
    const load = (query: unknown) => {
      controller.fromAiaoRxQuery(query as never);
      return controller.validate().errors?.map(error => [error.rule, error.field]);
    };
    expect(load({ combinator: 'or', rules: [rule('a'), rule('b', '!=')] })).toEqual([
      ['flatCombinator', field],
      ['flatCombinator', field]
    ]);
    expect(load({ combinator: 'and', rules: [rule('a'), { combinator: 'and', rules: [rule('b', '!=')] }] })).toEqual([
      ['flatGroup', field]
    ]);
    expect(load({ combinator: 'and', rules: [{ combinator: 'and', rules: [] }] })).toEqual([['flatGroup', '']]);
    expect(
      load({ combinator: 'and', rules: [{ combinator: 'or', rules: [{ combinator: 'and', rules: [rule('c')] }] }] })
    ).toEqual([['flatGroup', field]]);
    expect(load({ combinator: 'or', rules: [] })).toBeUndefined();
    expect(load({ combinator: 'or', rules: [rule('a')] })).toBeUndefined();
    expect(load({ combinator: 'or', rules: [{ combinator: 'or', rules: [rule('a')] }] })).toEqual([
      ['flatGroup', field]
    ]);
    expect(load({ combinator: 'and', rules: [rule('a'), rule('b', '!=')] })).toBeUndefined();
  });
});
