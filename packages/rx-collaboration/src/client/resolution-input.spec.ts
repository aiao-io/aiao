import { describe, expect, it } from 'vitest';
import { collaborationEnglish } from '../messages.js';
import { CollaborationError, type Value } from '../model.js';
import { planningSchema } from '../planning.testing.js';
import { schemaModel, type EntityModel, type RecordField } from '../schema.js';
import { assetSchema } from '../schema.testing.js';
import { controlOf, customError, customValue, rawOf, readResolution } from './resolution-input.js';

/** 夹具里一个实体与它的一个记录字段。 */
function fieldOf(schema: typeof planningSchema, entity: string, name: string): [EntityModel, RecordField] {
  const model = schemaModel(schema).entity(entity)!;
  return [model, model.field(name)!];
}
const planning = (entity: string, name: string) => fieldOf(planningSchema, entity, name);
const asset = (entity: string, name: string) => fieldOf(assetSchema, entity, name);
/** 手动填写的控件原文与是否清空。 */
const typed = (raw: string, cleared = false) => ({ raw, cleared });

describe('手动填写的控件随字段类型变化（ADMIN-US-255 AC#3）', () => {
  it.each([
    ['Project', 'title', 'text'],
    ['Project', 'budget', 'number'],
    ['Project', 'stage', 'enum'],
    ['Milestone', 'weight', 'number'],
    ['Milestone', 'dueOn', 'datetime'],
    ['Milestone', 'done', 'boolean'],
    ['Milestone', 'projectId', 'record'],
    ['Milestone', 'tagId', 'record']
  ])('%s.%s 用 %s', (entity, name, control) => {
    expect(controlOf(planning(entity, name)[1])).toBe(control);
  });

  it('只记日期的字段用日期选择', () => {
    expect(controlOf(asset('Asset', 'purchaseDate')[1])).toBe('date');
    expect(controlOf(asset('AssetEvent', 'assetId')[1])).toBe('record');
  });
});

describe('控件原文与落库形态互换', () => {
  it('只记日期：控件是年月日，写回 UTC 零点的 ISO 时刻文本，不经时区换算', () => {
    const [, field] = asset('Asset', 'purchaseDate');
    expect(rawOf(field, '2026-03-15T00:00:00.000Z')).toEqual(typed('2026-03-15'));
    expect(customValue(field, '2026-04-01', false, [])).toBe('2026-04-01T00:00:00.000Z');
  });

  it('日期时间：控件是本地时间，写回同一时刻的 ISO 文本', () => {
    const [, field] = planning('Milestone', 'dueOn');
    const iso = '2026-05-01T08:30:00.000Z';
    const raw = rawOf(field, iso).raw;
    expect(raw).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(customValue(field, raw, false, [])).toBe(iso);
  });

  it('数字与整数写回数字；文本、枚举原样', () => {
    expect(customValue(planning('Project', 'budget')[1], '1200.5', false, [])).toBe(1200.5);
    expect(customValue(planning('Milestone', 'weight')[1], ' 3 ', false, [])).toBe(3);
    expect(customValue(planning('Project', 'stage')[1], 'build', false, [])).toBe('build');
    expect(customValue(planning('Project', 'code')[1], 'P-1', false, [])).toBe('P-1');
    expect(rawOf(planning('Project', 'budget')[1], 42)).toEqual(typed('42'));
  });

  it('布尔沿用这个字段在三方取值里的形态：本机存成 0 与 1 时写数字，否则写 JSON 布尔', () => {
    const [, done] = planning('Milestone', 'done');
    expect(customValue(done, 'true', false, [0, 1, undefined])).toBe(1);
    expect(customValue(done, 'false', false, [0, 1, undefined])).toBe(0);
    expect(customValue(done, 'true', false, [false, true, null])).toBe(true);
    expect(rawOf(done, 1)).toEqual(typed('true'));
    expect(rawOf(done, false)).toEqual(typed('false'));
  });

  it('关联写对方的记录标识；「不关联」与「清空」写 null', () => {
    const [, tag] = planning('Milestone', 'tagId');
    expect(customValue(tag, 'tag-1', false, [])).toBe('tag-1');
    expect(customValue(tag, '', false, [])).toBeNull();
    expect(customValue(planning('Project', 'code')[1], 'ignored', true, [])).toBeNull();
    expect(rawOf(planning('Project', 'code')[1], null)).toEqual(typed('', true));
  });
});

describe('手动填写的校验：与合并预览检查同一套取值规则（valueRule、checkMessage）', () => {
  const error = (entity: string, name: string, raw: string, cleared = false, sides: (Value | undefined)[] = []) => {
    const [model, field] = planning(entity, name);
    return customError(field, model, typed(raw, cleared), sides);
  };

  it('数值超出范围、不是整数、不在刻度上时写明原因；合法时没有', () => {
    expect(error('Project', 'budget', '-5')).toBe('必须为非负数');
    expect(error('Project', 'budget', '2000000')).toBe('数值大于允许的最大值');
    expect(error('Project', 'budget', '500')).toBeNull();
    expect(error('Milestone', 'weight', '1.5')).toBe('必须为整数');
    expect(error('Milestone', 'weight', '0')).toBe('数值小于允许的最小值');
    expect(error('Milestone', 'weight', 'abc')).toBe('必须为数字');
  });

  it('枚举不在选项里、日期无效时写明原因', () => {
    expect(error('Project', 'stage', 'nope')).toBe('取值不在允许范围内');
    const [, purchaseDate] = asset('Asset', 'purchaseDate');
    const [assetModel] = asset('Asset', 'name');
    expect(customError(purchaseDate, assetModel, typed('2026-02-30'), [])).toBe('日期无效');
    expect(customError(purchaseDate, assetModel, typed('2026-02-28'), [])).toBeNull();
  });

  it('必填字段为空或被清空时写明必填；可为空的字段可以清空；非必填文本没填写时要求填写或清空', () => {
    expect(error('Project', 'title', '  ')).toBe('必填文本不能为空');
    expect(error('Project', 'title', '', true)).toBe('必填文本不能为空');
    expect(error('Milestone', 'dueOn', '')).toBe('日期不能为空');
    expect(error('Project', 'code', '', true)).toBeNull();
    expect(error('Project', 'code', '')).toBe('请填写取值');
  });

  it('关联：不可为空的必须选一条记录，可为空的「不关联」通过', () => {
    expect(error('Milestone', 'projectId', '')).toBe('请选择一条记录');
    expect(error('Milestone', 'projectId', 'p-1')).toBeNull();
    expect(error('Milestone', 'tagId', '')).toBeNull();
  });
});

describe('从控件状态读取一处冲突的选择（不再解析 JSON）', () => {
  const [model, budget] = planning('Project', 'budget');
  const target = { field: budget, entity: model, sides: [100, 200, 300] as Value[] };

  it('没有选择时不产生选择；用我的、用主干的只产出选择本身，忽略手动填写的原文', () => {
    expect(readResolution('p/budget', undefined, target)).toBeNull();
    expect(readResolution('p/budget', { choice: 'source', raw: 'junk' }, target)).toStrictEqual({
      key: 'p/budget',
      choice: 'source'
    });
    expect(readResolution('p/$record', { choice: 'target' }, null)).toStrictEqual({
      key: 'p/$record',
      choice: 'target'
    });
  });

  it('手动填写产出落库形态的取值', () => {
    expect(readResolution('p/budget', { choice: 'custom', raw: '250' }, target)).toStrictEqual({
      key: 'p/budget',
      choice: 'custom',
      value: 250
    });
    const [codeModel, code] = planning('Project', 'code');
    expect(
      readResolution(
        'p/code',
        { choice: 'custom', raw: 'x', cleared: true },
        { field: code, entity: codeModel, sides: [] }
      )
    ).toStrictEqual({ key: 'p/code', choice: 'custom', value: null });
  });

  it('手动填写不通过校验时抛出带原因的错误；整条记录的冲突没有手动填写', () => {
    expect(() => readResolution('p/budget', { choice: 'custom', raw: '-1' }, target)).toThrow(
      expect.objectContaining({ name: 'CollaborationError', code: 'invalid', message: '必须为非负数' })
    );
    expect(() => readResolution('p/$record', { choice: 'custom' }, null)).toThrow(CollaborationError);
  });

  it('所有可能显示给用户的原因都有英文词条', () => {
    for (const message of ['请填写取值', '请选择一条记录', '请求字段不合法'])
      expect(Object.hasOwn(collaborationEnglish, message), message).toBe(true);
  });
});
