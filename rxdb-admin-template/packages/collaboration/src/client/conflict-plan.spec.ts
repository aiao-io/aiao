import { getEntityMetadata } from '@aiao/rxdb';
import { extractEntityFields, validateEntityFieldValue } from '@aiao/rxdb-model';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import type { Conflict, Records } from '../model.js';
import { Milestone, planningSchema, Project } from '../planning.testing.js';
import { mergeRecords } from '../records.js';
import { schemaModel, systemFieldOf } from '../schema.js';
import {
  changedFields,
  clearConflictDrafts,
  confirmBlocker,
  conflictItems,
  draftKey,
  draftOf,
  errorsOf,
  fillRest,
  fromResolutions,
  itemState,
  progressOf,
  readDraft,
  reconcile,
  relationImpact,
  resolutionsOf,
  restCount,
  writeDraft,
  type Selection,
  type ThreeWay
} from './conflict-plan.js';
import { customError } from './resolution-input.js';

const day = (date: string) => `${date}T00:00:00.000Z`;
const project = (title: string, fields: Record<string, string | number | null> = {}) => ({
  entity: 'Project',
  fields: { title, ...fields }
});
const milestone = (name: string, projectId: string, fields: Record<string, string | number | boolean | null> = {}) => ({
  entity: 'Milestone',
  fields: { name, dueOn: day('2026-01-01'), projectId, ...fields }
});

/**
 * 一组三方内容：项目甲的预算与阶段双方各改（2 处字段冲突），我删除了项目乙而主干改了它的名称，主干删除了项目丙而我改了它、且我新加的
 * 2 个里程碑关联到它，双方各自新建了标识相同的项目丁。
 */
function threeWay(): ThreeWay {
  const base: Records = {
    jia: project('甲', { budget: 100, stage: 'plan' }),
    yi: project('乙'),
    bing: project('丙', { budget: 10 })
  };
  const source: Records = {
    jia: project('甲', { budget: 200, stage: 'build' }),
    bing: project('丙', { budget: 20, code: 'B-2' }),
    ding: project('丁', { budget: 1 }),
    m1: milestone('一期', 'bing'),
    m2: milestone('二期', 'bing')
  };
  const target: Records = {
    jia: project('甲', { budget: 300, stage: 'done' }),
    yi: project('乙（已改名）'),
    ding: project('丁', { budget: 2 })
  };
  return { base, source, target };
}
const conflictsOf = (records: ThreeWay): Conflict[] =>
  mergeRecords(records.base, records.source, records.target, [], systemFieldOf(planningSchema)).conflicts;

describe('冲突分类与呈现顺序（ADMIN-US-255 AC#3、AC#5）', () => {
  it('字段冲突拆成字段，整条记录的冲突按三方是否存在分出哪一方删除或双方新建；记录以标题呈现，按实体、标题排序', () => {
    const records = threeWay();
    const items = conflictItems(planningSchema, conflictsOf(records), records);
    expect(items.map(item => [item.conflict.key, item.kind, item.title])).toEqual([
      ['bing/$record', 'target-deleted', '丙'],
      ['ding/$record', 'both-created', '丁'],
      ['jia/budget', 'field', '甲'],
      ['jia/stage', 'field', '甲'],
      ['yi/$record', 'source-deleted', '乙（已改名）']
    ]);
    expect(items.every(item => item.entity === 'Project')).toBe(true);
    expect(items.find(item => item.conflict.key === 'jia/budget')?.field?.name).toBe('budget');
  });

  it('实体不一致按双方新建处理', () => {
    const records: ThreeWay = {
      base: {},
      source: { x: project('新项目') },
      target: { x: milestone('新里程碑', 'p') }
    };
    expect(conflictItems(planningSchema, conflictsOf(records), records).map(item => item.kind)).toEqual([
      'both-created'
    ]);
  });

  it('整条记录写明改了哪些字段：只算业务字段，系统字段不算', () => {
    const before = project('丙', { budget: 10, updatedAt: day('2026-01-01') });
    const after = project('丙', { budget: 20, code: 'B-2', updatedAt: day('2026-02-01') });
    expect(changedFields(planningSchema, before, after)).toEqual(['code', 'budget']);
    expect(changedFields(planningSchema, undefined, project('新'))).toEqual(['title']);
  });

  it('删除一条记录的影响：分支与主干里单值关联指向它的记录，列至多 5 条与总数；按记录标题排序（与差异表同一种），不按标识', () => {
    const records = threeWay();
    const impact = relationImpact(planningSchema, records, 'bing');
    expect(impact.total).toBe(2);
    // m1 是「一期」、m2 是「二期」：按标题「二期」在前，与标识的先后无关
    expect(impact.rows.map(([id]) => id)).toEqual(['m2', 'm1']);
    const many: ThreeWay = {
      ...records,
      source: Object.fromEntries(
        Array.from({ length: 7 }, (_, index) => [`m${index}`, milestone(`第 ${index} 期`, 'bing')])
      )
    };
    expect(relationImpact(planningSchema, many, 'bing')).toMatchObject({ total: 7 });
    expect(relationImpact(planningSchema, many, 'bing').rows.map(([id]) => id)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);
    expect(relationImpact(planningSchema, records, 'jia').total).toBe(0);
  });
});

describe('批量、进度与是否可确认（AC#3、AC#4）', () => {
  const records = threeWay();
  const items = conflictItems(planningSchema, conflictsOf(records), records);
  const picked = (entries: [string, Selection][]) => new Map(entries);

  it('批量只填未处理的（整条记录的冲突也在其列），已有的选择、待重新确认与手动填写都不覆盖；之后仍可逐项改', () => {
    const before = picked([
      ['jia/budget', { choice: 'custom', raw: '-1' }],
      ['yi/$record', { choice: 'target', recheck: true }]
    ]);
    expect(restCount(items, before)).toBe(3);
    const after = fillRest(items, before, 'target');
    expect(restCount(items, after)).toBe(0);
    expect(after.get('jia/budget')).toEqual({ choice: 'custom', raw: '-1' });
    expect(after.get('yi/$record')).toEqual({ choice: 'target', recheck: true });
    for (const key of ['bing/$record', 'ding/$record', 'jia/stage'])
      expect(after.get(key)).toEqual({ choice: 'target' });
    expect(before.size).toBe(2);
  });

  it('手动填写不通过时确认停用并指向这一处；其余写明还差几处（未处理、待重新确认）；全部处理后可以确认', () => {
    const invalid = fillRest(items, picked([['jia/budget', { choice: 'custom', raw: '-1' }]]), 'source');
    const errors = errorsOf(items, invalid);
    expect(errors.get('jia/budget')).toBe('必须为非负数');
    expect(itemState(invalid.get('jia/budget'), errors.get('jia/budget'))).toBe('open');
    expect(confirmBlocker(items, invalid, errors)).toEqual({
      reason: 'invalid',
      key: 'jia/budget',
      message: '必须为非负数'
    });
    const pending = picked([
      ['jia/budget', { choice: 'source' }],
      ['yi/$record', { choice: 'target', recheck: true }]
    ]);
    expect(confirmBlocker(items, pending, errorsOf(items, pending))).toEqual({
      reason: 'pending',
      key: 'bing/$record',
      open: 3,
      recheck: 1
    });
    expect(itemState(pending.get('yi/$record'), undefined)).toBe('recheck');
    expect(progressOf(items, pending, errorsOf(items, pending))).toEqual({ total: 5, resolved: 1 });
    const done = fillRest(items, picked([['jia/budget', { choice: 'custom', raw: '250' }]]), 'source');
    expect(confirmBlocker(items, done, errorsOf(items, done))).toBeNull();
    expect(progressOf(items, done, errorsOf(items, done))).toEqual({ total: 5, resolved: 5 });
  });

  it('确认交出的选择：按位置、落库形态；先批量再改其中一处，与逐项选择的结果相同', () => {
    const batch = fillRest(items, new Map(), 'target');
    batch.set('jia/stage', { choice: 'source' });
    const manual = picked([
      ['bing/$record', { choice: 'target' }],
      ['ding/$record', { choice: 'target' }],
      ['jia/budget', { choice: 'target' }],
      ['jia/stage', { choice: 'source' }],
      ['yi/$record', { choice: 'target' }]
    ]);
    expect(resolutionsOf(items, batch)).toEqual(resolutionsOf(items, manual));
    const merged = (selections: Map<string, Selection>) =>
      mergeRecords(
        records.base,
        records.source,
        records.target,
        resolutionsOf(items, selections),
        systemFieldOf(planningSchema)
      );
    expect(merged(batch)).toEqual(merged(manual));
    expect(merged(batch).conflicts).toEqual([]);
    const custom = picked([...manual, ['jia/budget', { choice: 'custom', raw: '250' }]]);
    expect(resolutionsOf(items, custom)).toContainEqual({ key: 'jia/budget', choice: 'custom', value: 250 });
  });
});

describe('选择草稿与重新确认（AC#6）', () => {
  const records = threeWay();
  const conflicts = conflictsOf(records);
  const items = conflictItems(planningSchema, conflicts, records);
  const chosen = new Map<string, Selection>([
    ['jia/budget', { choice: 'custom', raw: '250' }],
    ['jia/stage', { choice: 'source' }],
    ['yi/$record', { choice: 'target' }]
  ]);
  const draft = draftOf(items, chosen, 'b|s|t');

  it('三方版本没变：选择与所填的值原样带出，不标待重新确认', () => {
    const back = reconcile(draft, conflicts, 'b|s|t');
    expect(back.changed).toBe(false);
    expect([...back.selections]).toEqual([...chosen]);
  });

  it('分支或主干变化：三个值都没变的保留并标待重新确认，值变了的清空，不再冲突的移除', () => {
    const moved: ThreeWay = {
      ...records,
      // 主干又改了项目甲的阶段（那一处的主干值变了），并且不再改预算（预算不再冲突）
      target: { ...records.target, jia: project('甲', { budget: 100, stage: 'plan-b' }) }
    };
    const back = reconcile(draft, conflictsOf(moved), 'b|s|t2');
    expect(back.changed).toBe(true);
    expect([...back.selections]).toEqual([['yi/$record', { choice: 'target', recheck: true }]]);
  });

  it('没有草稿时什么都不带出', () => {
    expect(reconcile(null, conflicts, 'b|s|t')).toEqual({ selections: new Map(), changed: false });
  });

  it('当前合并预览里已有的选择按位置配对带出：手动填写的值换回控件原文；不是针对这一组三方版本的标待重新确认', () => {
    const resolutions = [
      { key: 'jia/budget', choice: 'custom' as const, value: 250 },
      { key: 'yi/$record', choice: 'source' as const },
      { key: 'gone/name', choice: 'source' as const }
    ];
    expect([...fromResolutions(items, resolutions, true)]).toEqual([
      ['jia/budget', { choice: 'custom', raw: '250', cleared: false }],
      ['yi/$record', { choice: 'source' }]
    ]);
    expect(fromResolutions(items, resolutions, false).get('yi/$record')).toEqual({ choice: 'source', recheck: true });
  });

  it('草稿存在会话存储里，键是 用户 × 工作台 × 场景；形状不对的清掉；退出账号删除该用户的全部草稿', () => {
    const storage = new Window().sessionStorage;
    const mine = draftKey({ userId: 'u1', teamId: 't', appId: 'a', scenario: 'pr:1' });
    const other = draftKey({ userId: 'u2', teamId: 't', appId: 'a', scenario: 'pr:1' });
    expect(mine).not.toBe(other);
    expect(mine.startsWith('admin-collaboration-form:')).toBe(true);
    writeDraft(storage, mine, draft);
    writeDraft(storage, other, draft);
    storage.setItem('admin-collaboration-form:unrelated', 'kept');
    expect(readDraft(storage, mine)).toEqual(draft);
    clearConflictDrafts(storage, 'u1');
    expect(readDraft(storage, mine)).toBeNull();
    expect(readDraft(storage, other)).toEqual(draft);
    expect(storage.getItem('admin-collaboration-form:unrelated')).toBe('kept');
    for (const broken of ['{oops', '[]', '{"versions":1,"items":{}}', '{"versions":"v","items":{"k":{"values":[]}}}']) {
      storage.setItem(mine, broken);
      expect(readDraft(storage, mine), broken).toBeNull();
      expect(storage.getItem(mine)).toBeNull();
    }
    writeDraft(storage, other, draftOf(items, new Map(), 'v'));
    expect(storage.getItem(other)).toBeNull();
  });
});

describe('与平台表单的校验对照（validateEntityFieldValue）', () => {
  /** 项目与里程碑夹具每个属性字段的一组样例：控件原文与平台表单拿到的值。 */
  const samples: Record<string, Record<string, [string, unknown][]>> = {
    Project: {
      title: [
        ['', ''],
        ['新项目', '新项目']
      ],
      code: [['P-1', 'P-1']],
      budget: [
        ['-1', -1],
        ['0', 0],
        ['500', 500],
        ['1000001', 1000001]
      ],
      stage: [
        ['plan', 'plan'],
        ['later', 'later']
      ]
    },
    Milestone: {
      name: [
        ['', ''],
        ['一期', '一期']
      ],
      weight: [
        ['0', 0],
        ['1', 1],
        ['10', 10],
        ['11', 11],
        ['2.5', 2.5]
      ],
      dueOn: [
        ['', ''],
        ['2026-03-15T09:30', '2026-03-15T09:30']
      ],
      done: [
        ['true', true],
        ['false', false]
      ]
    }
  };
  const configs = [Project, Milestone].map(type => extractEntityFields(getEntityMetadata(type)));

  it('项目与里程碑每个属性字段的样例值：面板通过与否和平台表单一致', () => {
    const model = schemaModel(planningSchema);
    for (const [entity, fields] of Object.entries(samples))
      for (const [name, values] of Object.entries(fields)) {
        const entityModel = model.entity(entity)!;
        const field = entityModel.field(name)!;
        const config = configs.flat().find(item => item.field === name)!;
        for (const [raw, platform] of values) {
          const panel = customError(field, entityModel, { raw, cleared: false }, []) === null;
          expect(panel, `${entity}.${name} = ${raw}`).toBe(validateEntityFieldValue(config, platform) === null);
        }
      }
  });
});
