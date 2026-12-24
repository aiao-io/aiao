import type { FieldValidationRule } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import {
  checkMerged,
  checkMessage,
  checkRecords,
  duplicatePlaces,
  extensionChecksOf,
  type CheckRule,
  type FieldPlace,
  type MergeView
} from './checks.js';
import { twinSchema } from './client/team-entities.testing.js';
import { collaborationEnglish } from './messages.js';
import type { Records, SchemaManifest, Value } from './model.js';
import { planningSchema, uniqueFormsSchema } from './planning.testing.js';
import { choose, pick, seeded } from './random.testing.js';
import { rowAt } from './records.js';
import { isMissing, schemaModel, uniqueKey } from './schema.js';
import { assetSchema, recordKeys, recordKeyText } from './schema.testing.js';

const describeChecks = (schema: SchemaManifest, records: Records) =>
  checkRecords(schema, records).map(check => `${check.recordId}.${check.field}: ${check.message}`);
const category = { c: { entity: 'AssetCategory', fields: { name: 'Category' } } };

describe('资产清单驱动的检查（与旧版写死规则的语义对照）', () => {
  it('名称缺失、为 null 或只有空白只报必填，不参与唯一性比较', () => {
    expect(
      describeChecks(assetSchema, {
        ...category,
        absent1: { entity: 'Asset', fields: { categoryId: 'c' } },
        absent2: { entity: 'Asset', fields: { categoryId: 'c' } },
        blank1: { entity: 'Asset', fields: { name: '  ', categoryId: 'c' } },
        blank2: { entity: 'Asset', fields: { name: '  ', categoryId: 'c' } },
        bare: { entity: 'AssetCategory', fields: {} },
        nulled: { entity: 'Asset', fields: { name: null, categoryId: 'c' } }
      })
    ).toEqual([
      'absent1.name: 必填文本不能为空',
      'absent2.name: 必填文本不能为空',
      'bare.name: 必填文本不能为空',
      'blank1.name: 必填文本不能为空',
      'blank2.name: 必填文本不能为空',
      'nulled.name: 必填文本不能为空'
    ]);
  });

  it('同一实体的同名记录只有按标识排在后面的报唯一；不同实体、维护记录的事项不比较', () => {
    expect(
      describeChecks(assetSchema, {
        ...category,
        first: { entity: 'Asset', fields: { name: 'Laptop', categoryId: 'c' } },
        second: { entity: 'Asset', fields: { name: 'Laptop', categoryId: 'c' } },
        third: { entity: 'AssetCategory', fields: { name: 'Laptop' } },
        e1: { entity: 'AssetEvent', fields: { summary: 'Same', happenedAt: '2026-01-01', assetId: 'first' } },
        e2: { entity: 'AssetEvent', fields: { summary: 'Same', happenedAt: '2026-01-01', assetId: 'first' } }
      })
    ).toEqual(['second.name: 名称必须唯一']);
  });

  it('缺失、为 null、不是文本或指向别的实体的外键都是关联记录不存在', () => {
    expect(
      describeChecks(assetSchema, {
        7: { entity: 'AssetCategory', fields: { name: 'Numeric id' } },
        nulled: { entity: 'Asset', fields: { name: 'Nulled', categoryId: null } },
        absent: { entity: 'Asset', fields: { name: 'Absent' } },
        numeric: { entity: 'Asset', fields: { name: 'Numeric', categoryId: 7 } },
        wrong: { entity: 'Asset', fields: { name: 'Wrong', categoryId: 'numeric' } },
        event: { entity: 'AssetEvent', fields: { summary: 'Event', happenedAt: '2026-01-01', assetId: null } }
      })
    ).toEqual([
      'absent.categoryId: 关联记录不存在',
      'event.assetId: 关联记录不存在',
      'nulled.categoryId: 关联记录不存在',
      'numeric.categoryId: 关联记录不存在',
      'wrong.categoryId: 关联记录不存在'
    ]);
  });

  it('金额不能为负、必须是数字，日期必须是真实存在的日期，事项与日期必填', () => {
    expect(
      describeChecks(assetSchema, {
        ...category,
        a: { entity: 'Asset', fields: { name: 'A', categoryId: 'c', purchasePrice: -1, purchaseDate: '2026-02-30' } },
        b: { entity: 'Asset', fields: { name: 'B', categoryId: 'c', purchasePrice: '12', status: 3 } },
        e: { entity: 'AssetEvent', fields: { summary: '', assetId: 'a', cost: 0, happenedAt: null } },
        f: { entity: 'AssetEvent', fields: { summary: 'F', assetId: 'a', happenedAt: 1735689600000 } }
      })
    ).toEqual([
      'a.purchasePrice: 必须为非负数',
      'a.purchaseDate: 日期无效',
      'b.status: 必须为文本',
      'b.purchasePrice: 必须为数字',
      'e.summary: 必填文本不能为空',
      'e.happenedAt: 日期不能为空',
      'f.happenedAt: 日期无效'
    ]);
  });

  it('取值不合格的不参与唯一性比较：名称不是文本只报类型，不再报重名', () => {
    expect(
      describeChecks(assetSchema, {
        ...category,
        a: { entity: 'Asset', fields: { name: 5, categoryId: 'c' } },
        b: { entity: 'Asset', fields: { name: 5, categoryId: 'c' } }
      })
    ).toEqual(['a.name: 必须为文本', 'b.name: 必须为文本']);
  });

  it('删除仍被引用的记录，报错落在引用它的记录上', () => {
    expect(
      describeChecks(assetSchema, {
        a: { entity: 'Asset', fields: { name: 'A', categoryId: 'deleted' } },
        e: { entity: 'AssetEvent', fields: { summary: 'E', happenedAt: '2026-01-01', assetId: 'a' } }
      })
    ).toEqual(['a.categoryId: 关联记录不存在']);
  });

  it('记录的实体或字段不在清单里时拒绝检查', () => {
    expect(() => checkRecords(assetSchema, { x: { entity: 'Project', fields: {} } })).toThrow('实体不受支持');
    expect(() => checkRecords(assetSchema, { x: { entity: 'Asset', fields: { price: 1 } } })).toThrow('字段不受支持');
  });
});

describe('非资产清单（项目 / 里程碑 / 标签）的检查', () => {
  const valid: Records = {
    p1: { entity: 'Project', fields: { title: 'Alpha', code: 'A', budget: 10, stage: 'plan' } },
    t1: { entity: 'Tag', fields: { label: 'urgent' } },
    m1: { entity: 'Milestone', fields: { name: 'Kickoff', dueOn: '2026-03-01', projectId: 'p1', tagId: 't1' } },
    m2: { entity: 'Milestone', fields: { name: 'Kickoff', dueOn: '2026-03-02', projectId: 'p1', tagId: null } }
  };

  it('合法数据没有检查结果：里程碑名可以重复，可空的标签关联可以为空', () => {
    expect(checkRecords(planningSchema, valid)).toEqual([]);
  });

  it('必填、唯一（标题与非标题字段）、必选与可空关联、枚举、整数、上下界、步长与布尔都由清单驱动', () => {
    expect(
      describeChecks(planningSchema, {
        ...valid,
        p2: { entity: 'Project', fields: { title: 'Alpha', code: 'A', budget: -5, stage: 'late' } },
        p3: { entity: 'Project', fields: { code: 'B', budget: 2000000 } },
        t2: { entity: 'Tag', fields: { label: 'urgent', color: false } },
        m3: { entity: 'Milestone', fields: { name: 'M3', weight: 2.5, dueOn: 'soon', projectId: 'p9', done: 'yes' } },
        m4: { entity: 'Milestone', fields: { name: 'M4', weight: 0, dueOn: '2026-01-01', tagId: 'p1' } },
        m5: { entity: 'Milestone', fields: { name: 'M5', weight: 11, dueOn: '2026-01-01', projectId: 'p1' } }
      })
    ).toEqual([
      'm3.projectId: 关联记录不存在',
      'm3.weight: 必须为整数',
      'm3.dueOn: 日期无效',
      'm3.done: 必须为布尔值',
      'm4.projectId: 关联记录不存在',
      'm4.tagId: 关联记录不存在',
      'm4.weight: 数值小于允许的最小值',
      'm5.weight: 数值大于允许的最大值',
      'p2.title: 名称必须唯一',
      'p2.code: 取值必须唯一',
      'p2.budget: 必须为非负数',
      'p2.stage: 取值不在允许范围内',
      'p3.title: 必填文本不能为空',
      'p3.budget: 数值大于允许的最大值',
      't2.label: 名称必须唯一',
      't2.color: 必须为文本'
    ]);
  });

  it('按落库形态解读取值：SQLite 上的布尔是 0 / 1，日期是 ISO 时刻文本，都照常通过；其余取值照旧报错', () => {
    expect(
      describeChecks(planningSchema, {
        ...valid,
        m3: {
          entity: 'Milestone',
          fields: { name: 'M3', dueOn: '2026-03-01T00:00:00.000Z', projectId: 'p1', done: 1 }
        },
        m4: {
          entity: 'Milestone',
          fields: { name: 'M4', dueOn: '2026-03-01T08:30:00.000Z', projectId: 'p1', done: 0 }
        },
        m5: { entity: 'Milestone', fields: { name: 'M5', dueOn: '2026-03-01', projectId: 'p1', done: 2 } }
      })
    ).toEqual(['m5.done: 必须为布尔值']);
  });
});

describe('唯一性按归一后的取值比较', () => {
  it('布尔的 0 / 1 与 false / true、同一时刻的不同 ISO 写法判为同值；不带时区的日期时间时刻不确定，原样比较', () => {
    expect(
      describeChecks(uniqueFormsSchema, {
        a: { entity: 'Slot', fields: { startsAt: '2026-03-01', pinned: 1 } },
        b: { entity: 'Slot', fields: { startsAt: '2026-03-01T00:00:00.000Z', pinned: true } },
        c: { entity: 'Slot', fields: { startsAt: '2026-03-01T08:00:00+08:00', pinned: 0 } },
        d: { entity: 'Slot', fields: { startsAt: '2026-03-01T00:00Z', pinned: false } },
        e: { entity: 'Slot', fields: { startsAt: '2026-03-01T00:00:00' } },
        f: { entity: 'Slot', fields: { startsAt: '2026-03-01T08:30:00.000Z' } }
      })
    ).toEqual([
      'b.startsAt: 取值必须唯一',
      'b.pinned: 取值必须唯一',
      'c.startsAt: 取值必须唯一',
      'd.startsAt: 取值必须唯一',
      'd.pinned: 取值必须唯一'
    ]);
  });
});

describe('一对一关联的外键也是唯一的（ADMIN-US-221）', () => {
  const asset = (name: string, twinId: string | null = null) => ({
    entity: 'Asset',
    fields: { name, categoryId: 'c', twinId }
  });

  it('两条记录关联同一条时，按标识排在后面的报唯一；没有取值的不比较，多对一的可以指向同一条', () => {
    const records = { ...category, a: asset('甲', 'c1'), b: asset('乙', 'c1'), c1: asset('丙'), d: asset('丁') };
    expect(describeChecks(twinSchema, records)).toEqual(['b.twinId: 取值必须唯一']);
    expect(describeChecks(twinSchema, { ...records, b: asset('乙', 'd') })).toEqual([]);
  });

  it('定向检查：与主干上没改动的记录关联同一条也报出来', () => {
    const key = uniqueKey('Asset', schemaModel(twinSchema).entity('Asset')!.field('twinId')!, 'c1');
    const name = uniqueKey('Asset', schemaModel(twinSchema).entity('Asset')!.field('name')!, '乙');
    const view: MergeView = {
      touched: ['b'],
      merged: { b: asset('乙', 'c1') },
      related: { ...category, a: asset('甲', 'c1'), c1: asset('丙') },
      known: ['c', 'a', 'c1'],
      suspects: [],
      holders: { [key]: ['a'], [name]: [] }
    };
    expect(checkMerged(twinSchema, view).map(check => `${check.recordId}.${check.field}`)).toEqual(['b.twinId']);
  });
});

describe('平台报了唯一的几处里 Admin 报哪几处', () => {
  const slot = (startsAt: Value, pinned: Value = null) => ({ entity: 'Slot', fields: { startsAt, pinned } });
  const at = (entityId: string, field = 'startsAt'): FieldPlace => ({ entity: 'Slot', entityId, field });

  it('同值的按标识排在第一的不报，没有点到的持有者也算在内；取值不合格的都不报；只见到一条的照报', () => {
    const records: Records = {
      s2: slot('2026-03-01'),
      s1: slot('2026-03-01T00:00:00.000Z'),
      s3: slot('2026-03-01T08:00:00+08:00'),
      s4: slot('不是日期'),
      s5: slot('不是日期'),
      s6: slot('2026-04-01')
    };
    expect(
      duplicatePlaces(
        uniqueFormsSchema,
        records,
        ['s1', 's2', 's4', 's5', 's6'].map(id => at(id))
      )
    ).toEqual(['s2', 's3', 's6'].map(id => at(id)));
  });

  it('没有点到的取值不管：它们的重复另有平台报出的那一处', () => {
    const records: Records = { s1: slot('2026-03-01', 1), s2: slot('2026-03-01', true), s3: slot('2026-04-01', 1) };
    expect(duplicatePlaces(uniqueFormsSchema, records, [at('s1'), at('s2')])).toEqual([at('s2')]);
  });
});

describe('规则到词条的映射', () => {
  const rules: CheckRule[] = [
    'date',
    'email',
    'enum',
    'integer',
    'json',
    'number',
    'numberArray',
    'phone',
    'range',
    'required',
    'stringArray',
    'type',
    'url',
    'urlScheme',
    'uuid',
    'unique',
    'relation'
  ] satisfies (FieldValidationRule | 'unique' | 'relation')[];
  it('每条规则都映射到中英词条都有的协作文案，平台的中文固定文案不会直接显示', () => {
    const model = schemaModel(planningSchema);
    const entity = model.entity('Project')!;
    const messages = new Set<string>();
    for (const field of entity.fields)
      for (const rule of rules) {
        const value = rule === 'range' ? -1 : 'x';
        if (rule === 'range' && field.name !== 'budget') continue;
        messages.add(checkMessage(rule, field, entity, value));
      }
    for (const message of messages) expect(Object.hasOwn(collaborationEnglish, message), message).toBe(true);
    expect([...messages].some(message => message.includes(' 是必填项') || message.includes('必须是'))).toBe(false);
  });
});

/** 随机的项目数据：小名称池（容易重名）、随机悬空的外键、偶尔不合法的取值。 */
function randomRecords(next: () => number, count: number): Records {
  const records: Records = {};
  const ids = Array.from({ length: count }, (_, index) => `r${index}`);
  for (const id of ids) {
    const kind = pick(next, 3);
    const other = () => (next() < 0.8 ? choose(next, ids) : `gone${pick(next, 3)}`);
    if (kind === 0)
      records[id] = {
        entity: 'Project',
        fields: { title: `P${pick(next, 6)}`, code: next() < 0.5 ? `C${pick(next, 4)}` : null }
      };
    else if (kind === 1) records[id] = { entity: 'Tag', fields: { label: `T${pick(next, 5)}` } };
    else
      records[id] = {
        entity: 'Milestone',
        fields: {
          name: `M${pick(next, 3)}`,
          dueOn: '2026-04-01',
          projectId: other(),
          tagId: next() < 0.5 ? other() : null,
          weight: pick(next, 12)
        }
      };
  }
  return records;
}

/**
 * 按定向检查的约定从完整的 T 与合并结果造出 MergeView：只给改动记录、与它们共用唯一键的记录、
 * 引用了它们的记录，以及这些记录指向的记录。T 本身必须通过检查（与生产里的不变量一致）。
 */
function viewOf(target: Records, merged: Records, touched: string[]): MergeView {
  const touchedSet = new Set(touched);
  const mergedTouched = Object.fromEntries(touched.flatMap(id => (rowAt(merged, id) ? [[id, merged[id]]] : [])));
  const holders: Record<string, string[]> = {};
  for (const [id, row] of Object.entries(target))
    for (const key of recordKeys(planningSchema, row))
      if (key.kind === 'unique') (holders[recordKeyText(key)] ??= []).push(id);
  const suspects = Object.keys(target).filter(id => {
    if (touchedSet.has(id)) return false;
    const keys = recordKeys(planningSchema, target[id]);
    return keys.some(key => (key.kind === 'reference' ? touchedSet.has(key.value) : true));
  });
  const unchanged = Object.keys(target).filter(id => !touchedSet.has(id));
  const related = Object.fromEntries(unchanged.map(id => [id, target[id]]));
  // 改动记录指向的记录都要查过（T 里不存在的也登记为查过），与仓储的预读一致
  const targets = Object.values(mergedTouched).flatMap(row =>
    recordKeys(planningSchema, row).flatMap(key => (key.kind === 'reference' ? [key.value] : []))
  );
  return {
    touched,
    merged: mergedTouched,
    related,
    known: [...new Set([...unchanged, ...targets.filter(id => !touchedSet.has(id))])],
    suspects,
    holders
  };
}

describe('定向检查与整份检查一致', () => {
  it('随机改动 T 的一部分记录，只检查改动与受牵连的记录得到与整份检查相同的结果', () => {
    let compared = 0;
    let withIssues = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const next = seeded(seed);
      const target = randomRecords(next, 8 + pick(next, 8));
      // T 必须通过检查：去掉有问题的记录直到干净
      for (let round = 0; round < 20 && checkRecords(planningSchema, target).length; round++)
        for (const check of checkRecords(planningSchema, target)) delete target[check.recordId];
      if (checkRecords(planningSchema, target).length) continue;
      const merged = structuredClone(target);
      const extra = randomRecords(next, 4);
      const touched: string[] = [];
      for (const id of Object.keys(target).filter(() => next() < 0.3)) {
        touched.push(id);
        if (next() < 0.4) delete merged[id];
        else merged[id] = extra[choose(next, Object.keys(extra))];
      }
      for (const [index, row] of Object.values(extra).entries())
        if (next() < 0.5) {
          touched.push(`n${index}`);
          merged[`n${index}`] = row;
        }
      const full = checkRecords(planningSchema, merged);
      const view = viewOf(target, merged, touched);
      const holders: Record<string, readonly string[]> = { ...view.holders };
      for (const row of Object.values(view.merged))
        for (const key of recordKeys(planningSchema, row))
          if (key.kind === 'unique') holders[recordKeyText(key)] ??= [];
      expect(checkMerged(planningSchema, { ...view, holders }), `seed ${seed}`).toEqual(full);
      compared++;
      if (full.length) withIssues++;
    }
    expect(compared).toBeGreaterThan(200);
    expect(withIssues).toBeGreaterThan(50);
  });

  it('用到没有预读的唯一键或记录时按内部错误处理，不当作没有冲突', () => {
    const target: Records = { p1: { entity: 'Project', fields: { title: 'Alpha' } } };
    const merged: Records = {
      m1: { entity: 'Milestone', fields: { name: 'M', dueOn: '2026-01-01', projectId: 'p1' } }
    };
    const base: MergeView = { touched: ['m1'], merged, related: target, known: ['p1'], suspects: [], holders: {} };
    expect(checkMerged(planningSchema, base)).toEqual([]);
    expect(() => checkMerged(planningSchema, { ...base, known: [] })).toThrow(/not preloaded/);
    const project: Records = { p2: { entity: 'Project', fields: { title: 'Alpha' } } };
    expect(() => checkMerged(planningSchema, { ...base, touched: ['p2'], merged: project })).toThrow(/not preloaded/);
    expect(isMissing('  ')).toBe(true);
  });
});

describe('部署注入的特殊业务检查', () => {
  const changed = [{ id: 'c', before: undefined, after: category.c }];

  it('拿到的清单与记录是副本，它改不到命令的状态；交回的检查只留记录、字段与说明', () => {
    const checks = extensionChecksOf(
      input => {
        input.changed[0].after = undefined;
        input.schema.entities.length = 0;
        return [{ recordId: 'c', field: 'name', message: '不行', extra: 1 } as never];
      },
      assetSchema,
      changed
    );
    expect(checks).toEqual([{ recordId: 'c', field: 'name', message: '不行' }]);
    expect(changed[0].after).toBe(category.c);
    expect(assetSchema.entities.length).toBeGreaterThan(0);
  });

  it('交回的检查三项不都是文本：按内部错误处理', () => {
    const broken = () => [{ recordId: 'c', field: null, message: '不行' } as never];
    expect(() => extensionChecksOf(broken, assetSchema, changed)).toThrow(/malformed checks/);
  });
});
