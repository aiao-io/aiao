import { describe, expect, it } from 'vitest';
import type { ChangeSet, Records } from '../model.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import {
  firstParentChain,
  mergeUpdate,
  referencedIds,
  successionMessage,
  threeWayOf,
  touchedOf,
  updateConfirmLines,
  updateProblems,
  type UpdateCopyInput
} from './branch-update.js';
import { twinSchema } from './team-entities.testing.js';

/** 一条分类记录（落库形态之外的系统字段按需带上）。 */
const category = (name: string, description: string | null = null, extra: Record<string, string> = {}) => ({
  entity: 'AssetCategory',
  fields: { name, description, ...extra }
});

/**
 * 起点 B：三条分类。分支（我）把「办公」的说明改成「我的说明」、把「仓储」改名、新增「新增的」；主干把「办公」的说明改成「主干的说明」、
 * 把「仓储」的说明改成「主干说明」（与我改的不是同一字段）、新增「主干新增」。
 */
function scenario() {
  const base: Records = {
    office: category('办公', '旧说明'),
    store: category('仓储', '旧仓储'),
    quiet: category('闲置', '没人动')
  };
  const branch: Records = {
    ...base,
    office: category('办公', '我的说明'),
    store: category('仓储二', '旧仓储'),
    fresh: category('新增的', null)
  };
  const main: Records = {
    ...base,
    office: category('办公', '主干的说明'),
    store: category('仓储', '主干说明'),
    theirs: category('主干新增', null)
  };
  return { base, branch, main, branchUnits: diffAssets(base, branch), mainUnits: diffAssets(base, main) };
}

/** 三方推导的输入：只读三方都需要的记录（分支一侧与主干一侧各自现读）。 */
function sides(input: ReturnType<typeof scenario>, units: readonly ChangeSet[] = input.branchUnits) {
  const touched = touchedOf([...units, ...input.mainUnits]);
  const ids = [...touched.values()].flatMap(set => [...set]);
  const pick = (records: Records) =>
    Object.fromEntries(ids.flatMap(id => (records[id] ? [[id, records[id]] as const] : [])));
  return { touched, ids, current: pick(input.branch), main: pick(input.main), branchUnits: units };
}

describe('更新分支的三方推导（ADMIN-US-256 步骤三）', () => {
  it('三方只取分支改过与主干起点之后改过的记录，起点由分支单元反推，主干没动过的记录起点即分支值', () => {
    const input = scenario();
    const { touched, ids, current, main, branchUnits } = sides(input);
    expect(touched).toEqual(new Map([['AssetCategory', new Set(['fresh', 'office', 'store', 'theirs'])]]));
    expect(ids).not.toContain('quiet');
    const records = threeWayOf(assetSchema, { current, main, branchUnits });
    // 起点：分支一侧的单元从此刻的取值反推回去；分支新增的那条起点上没有
    expect(records.base).toEqual({
      office: category('办公', '旧说明'),
      store: category('仓储', '旧仓储')
    });
    // 主干新增、分支没动过的那条：分支上没有，起点也没有
    expect(records.source['theirs']).toBeUndefined();
    expect(records.target['theirs']).toEqual(category('主干新增', null));
    expect(records.source['fresh']).toEqual(category('新增的', null));
  });

  it('没有冲突时重放内容等于合并结果相对主干头的差', () => {
    const input = scenario();
    // 分支只改仓储的名称与新增一条：与主干没有同字段冲突
    const units = diffAssets(input.base, {
      ...input.base,
      store: category('仓储二', '旧仓储'),
      fresh: category('新增的', null)
    });
    const { current, main } = sides(input, units);
    const records = threeWayOf(assetSchema, {
      current: { ...current, office: input.base['office'] },
      main,
      branchUnits: units
    });
    const merged = mergeUpdate(assetSchema, records, current, []);
    expect(merged.conflicts).toEqual([]);
    expect(merged.changes).toEqual([
      { operation: 'insert', entity: 'AssetCategory', id: 'fresh', fields: { name: '新增的', description: null } },
      { operation: 'update', entity: 'AssetCategory', id: 'store', fields: { name: '仓储二' } }
    ]);
  });

  it('同字段两处冲突按所选：用我的取我的值、用主干的取主干的值，改了不同字段的两人修改都保留', () => {
    const input = scenario();
    input.branch['quiet'] = category('闲置', '我也改了');
    input.main['quiet'] = category('闲置', '主干也改了');
    const branchUnits = diffAssets(input.base, input.branch);
    const mainUnits = diffAssets(input.base, input.main);
    const { current, main } = sides({ ...input, branchUnits, mainUnits }, branchUnits);
    const records = threeWayOf(assetSchema, { current, main, branchUnits });
    const open = mergeUpdate(assetSchema, records, current, []);
    expect(open.conflicts.map(conflict => conflict.key)).toEqual(['office/description', 'quiet/description']);
    const chosen = mergeUpdate(assetSchema, records, current, [
      { key: 'office/description', choice: 'source' },
      { key: 'quiet/description', choice: 'target' }
    ]);
    expect(chosen.conflicts).toEqual([]);
    expect(chosen.merged['office']).toEqual(category('办公', '我的说明'));
    expect(chosen.merged['quiet']).toEqual(category('闲置', '主干也改了'));
    // 仓储：我改了名称、主干改了说明，两人的修改都在
    expect(chosen.merged['store']).toEqual(category('仓储二', '主干说明'));
    // 重放只写与主干头不同的字段：选「用主干的」的那处与主干相同，不写
    expect(chosen.changes).toEqual([
      { operation: 'insert', entity: 'AssetCategory', id: 'fresh', fields: { name: '新增的', description: null } },
      { operation: 'update', entity: 'AssetCategory', id: 'office', fields: { description: '我的说明' } },
      { operation: 'update', entity: 'AssetCategory', id: 'store', fields: { name: '仓储二' } }
    ]);
  });

  it('冲突全部选用主干的、或主干已含相同取值时重放为空', () => {
    const base: Records = { office: category('办公', '旧说明') };
    const branch: Records = { office: category('办公', '我的说明') };
    const units = diffAssets(base, branch);
    const conflicting = threeWayOf(assetSchema, {
      current: branch,
      main: { office: category('办公', '主干的说明') },
      branchUnits: units
    });
    const target = mergeUpdate(assetSchema, conflicting, branch, [{ key: 'office/description', choice: 'target' }]);
    expect(target.changes).toEqual([]);
    const same = threeWayOf(assetSchema, { current: branch, main: branch, branchUnits: units });
    expect(mergeUpdate(assetSchema, same, branch, []).changes).toEqual([]);
  });

  it('删除也按三方：分支删掉、主干没动的记录在主干头上删除；主干删掉、分支没动的不再出现', () => {
    const base: Records = { office: category('办公', '旧'), store: category('仓储', '旧') };
    const branch: Records = { store: category('仓储', '旧') };
    const main: Records = { office: category('办公', '旧') };
    const units = diffAssets(base, branch);
    const touched = [...touchedOf([...units, ...diffAssets(base, main)]).get('AssetCategory')!];
    expect(touched.sort()).toEqual(['office', 'store']);
    const records = threeWayOf(assetSchema, { current: branch, main, branchUnits: units });
    const merged = mergeUpdate(assetSchema, records, branch, []);
    expect(merged.merged).toEqual({});
    expect(merged.changes).toEqual([{ operation: 'delete', entity: 'AssetCategory', id: 'office' }]);
  });

  it('系统字段不产生冲突也不进重放：单元带着的审计时间被去掉，只比较记录字段', () => {
    const base: Records = { office: category('办公', '旧', { updatedAt: '2026-01-01T00:00:00.000Z' }) };
    const branch: Records = { office: category('办公', '我的', { updatedAt: '2026-02-01T00:00:00.000Z' }) };
    const units = diffAssets(base, branch);
    expect(units[0]?.patch).toHaveProperty('updatedAt');
    const records = threeWayOf(assetSchema, {
      current: { office: category('办公', '我的') },
      main: { office: category('办公', '旧') },
      branchUnits: units
    });
    expect(records.base['office']).toEqual(category('办公', '旧'));
    const merged = mergeUpdate(assetSchema, records, { office: category('办公', '我的') }, []);
    expect(merged.conflicts).toEqual([]);
    expect(merged.changes).toEqual([
      { operation: 'update', entity: 'AssetCategory', id: 'office', fields: { description: '我的' } }
    ]);
  });

  it('写入新分支的取值来自分支一侧读出的原值：日期只是写法不同（落库文本与读出的 ISO 时刻）时不算修改，也不写回归一后的形态', () => {
    const asset = (fields: Record<string, unknown>) => ({ entity: 'Asset', fields: fields as never });
    // 起点与主干上的购入日期是落库文本（日期），分支上读出的是同一时刻的 ISO 文本；分支只改了购入价
    const base: Records = { a: asset({ name: '笔记本', purchasePrice: 1, purchaseDate: '2026-01-02' }) };
    const stored: Records = { a: asset({ name: '笔记本', purchasePrice: 2, purchaseDate: '2026-01-02' }) };
    const read: Records = {
      a: asset({ name: '笔记本', purchasePrice: 2, purchaseDate: '2026-01-02T00:00:00.000Z' })
    };
    const units = diffAssets(base, stored);
    const records = threeWayOf(assetSchema, { current: read, main: base, branchUnits: units });
    const merged = mergeUpdate(assetSchema, records, read, []);
    expect(merged.conflicts).toEqual([]);
    expect(merged.changes).toEqual([{ operation: 'update', entity: 'Asset', id: 'a', fields: { purchasePrice: 2 } }]);
    // 主干没有这条（分支新增）时整条写入，取值是分支上读出的原值
    const added = threeWayOf(assetSchema, { current: read, main: {}, branchUnits: diffAssets({}, stored) });
    const inserted = mergeUpdate(assetSchema, added, read, []);
    expect(inserted.changes).toEqual([
      {
        operation: 'insert',
        entity: 'Asset',
        id: 'a',
        fields: expect.objectContaining({ purchasePrice: 2, purchaseDate: '2026-01-02T00:00:00.000Z' })
      }
    ]);
  });
});

describe('并入的主干版本数（ADMIN-US-256）', () => {
  it('并入的主干版本数只按第一父链计：升级前合并形状的主干版本带进来的侧枝不算', () => {
    const commits = [
      { commitId: 'side', parentIds: ['b0'] },
      { commitId: 'm1', parentIds: ['b0'] },
      { commitId: 'm2', parentIds: ['m1', 'side'] },
      { commitId: 'm3', parentIds: ['m2'] }
    ];
    expect(firstParentChain(commits, 'm3', 'b0')).toEqual(['m3', 'm2', 'm1']);
    expect(firstParentChain(commits, 'b0', 'b0')).toEqual([]);
    // 起点不在新起点的第一父链上：本机主干与分支对不上，按内部错误拒绝，不猜
    expect(() => firstParentChain(commits, 'm3', 'elsewhere')).toThrow();
  });
});

describe('更新前的定向检查（ADMIN-US-256 AC#6）', () => {
  it('定向检查撞唯一键时写明我的哪条与主干哪条记录、哪个字段', () => {
    const merged: Records = {
      mine: category('电脑', null),
      theirs: category('电脑', '主干新增的'),
      fine: category('别的', null)
    };
    const problems = updateProblems(assetSchema, {
      merged,
      touched: ['mine', 'theirs', 'fine'],
      related: {},
      known: [],
      mine: new Set(['mine', 'fine'])
    });
    expect(problems).toEqual([
      {
        recordId: 'mine',
        namespace: 'assets',
        entity: 'AssetCategory',
        name: '电脑',
        field: 'name',
        label: '分类名',
        message: '名称必须唯一',
        other: { recordId: 'theirs', name: '电脑' }
      }
    ]);
  });

  it('我的与主干的两条记录一对一关联了同一条：同样写明是哪两条、哪个字段', () => {
    const asset = (name: string, twinId: string | null) => ({
      entity: 'Asset',
      fields: { name, categoryId: 'c', twinId }
    });
    const problems = updateProblems(twinSchema, {
      merged: { mine: asset('我的', 'spare'), theirs: asset('主干的', 'spare') },
      touched: ['mine', 'theirs'],
      related: { c: category('电脑', null), spare: asset('备机', null) },
      known: ['c', 'spare'],
      mine: new Set(['mine'])
    });
    expect(problems).toMatchObject([
      {
        recordId: 'mine',
        field: 'twinId',
        label: '备机',
        message: '取值必须唯一',
        other: { recordId: 'theirs', name: '主干的' }
      }
    ]);
  });

  it('关联的对方不在改动过的记录里时，按主干头上读到的判断；没读到的就是主干上已没有', () => {
    const asset = { entity: 'Asset', fields: { name: '笔记本', categoryId: 'gone' } };
    const merged: Records = { laptop: asset };
    expect(referencedIds(assetSchema, merged, ['laptop'])).toEqual(new Map([['AssetCategory', new Set(['gone'])]]));
    const problems = updateProblems(assetSchema, {
      merged,
      touched: ['laptop'],
      related: {},
      known: ['gone'],
      mine: new Set(['laptop'])
    });
    expect(problems.map(problem => [problem.recordId, problem.field])).toEqual([['laptop', 'categoryId']]);
    const present = updateProblems(assetSchema, {
      merged,
      touched: ['laptop'],
      related: { gone: category('还在', null) },
      known: ['gone'],
      mine: new Set(['laptop'])
    });
    expect(present).toEqual([]);
  });
});

describe('更新分支的确认框文案与版本说明（ADMIN-US-256）', () => {
  const copy = (change: Partial<UpdateCopyInput> = {}): string[] =>
    updateConfirmLines({
      kind: 'local',
      name: '调价',
      mainVersions: 3,
      empty: false,
      offline: false,
      unpushed: 1,
      pushedVersions: 2,
      batches: 1,
      request: false,
      ...change
    });

  it('确认框文案：仅在此设备、离线、为空三种', () => {
    expect(copy()).toEqual(['主干的 3 个新版本将并进分支「调价」', '不会推送，修改仍只存在于此设备']);
    expect(copy({ offline: true })).toEqual([
      '主干的 3 个新版本将并进分支「调价」',
      '不会推送，修改仍只存在于此设备',
      '当前离线：只并入此设备已有的主干版本'
    ]);
    expect(copy({ empty: true })).toEqual([
      '主干的 3 个新版本将并进分支「调价」',
      '不会推送，修改仍只存在于此设备',
      '更新后这条分支没有修改'
    ]);
  });

  it('已推送分支的确认框写明推送到哪条分支、谁能看到、几项只在此设备、原来几个版本收进更新前的历史', () => {
    expect(copy({ kind: 'pushed' })).toEqual([
      '会把主干的 3 个版本并进分支并一并推送',
      '推送到「调价」',
      '本工作台有查看权的成员都能看到',
      '其中 1 项是未推送、只存在于此设备的修改',
      '原来的 2 个版本收进「更新前的历史」，更新后的分支从 1 个版本开始'
    ]);
    expect(copy({ kind: 'pushed', empty: true, unpushed: 0 })).toEqual([
      '会把主干的 3 个版本并进分支并一并推送',
      '推送到「调价」',
      '本工作台有查看权的成员都能看到',
      '原来的 2 个版本收进「更新前的历史」',
      '更新后这条分支没有修改'
    ]);
  });

  it('已推送分支的净变更超过单个版本的上限：确认框写明更新后的分支拆成几个版本、一个请求装得下的随更新发出，其余留在此设备之后推送续传', () => {
    expect(copy({ kind: 'pushed', batches: 3 })).toEqual([
      '会把主干的 3 个版本并进分支并一并推送',
      '推送到「调价」',
      '本工作台有查看权的成员都能看到',
      '其中 1 项是未推送、只存在于此设备的修改',
      '原来的 2 个版本收进「更新前的历史」，更新后的分支拆成 3 个版本',
      '修改超过单个版本的上限：一个请求装得下的版本随更新发出，其余留在此设备、计入未推送，之后点推送续传'
    ]);
    // 重放为空时没有版本可拆，不写分批
    expect(copy({ kind: 'pushed', batches: 3, empty: true, unpushed: 0 })).toEqual([
      '会把主干的 3 个版本并进分支并一并推送',
      '推送到「调价」',
      '本工作台有查看权的成员都能看到',
      '原来的 2 个版本收进「更新前的历史」',
      '更新后这条分支没有修改'
    ]);
  });

  it('审核中的分支（ADMIN-US-257 AC#1）：另写明变更请求会跟到更新后的分支、已有的批准需要重新给出；更新后没有修改时再写明审核中的变更请求需要撤回', () => {
    expect(copy({ kind: 'pushed', request: true }).slice(-1)).toEqual([
      '变更请求会跟到更新后的分支，已有的批准需要重新给出'
    ]);
    expect(copy({ kind: 'pushed', request: true, empty: true }).slice(-3)).toEqual([
      '更新后这条分支没有修改',
      '变更请求会跟到更新后的分支，已有的批准需要重新给出',
      '审核中的变更请求需要撤回'
    ]);
  });

  it('版本说明写明并入了主干的几个版本', () => {
    expect(successionMessage(3)).toBe('更新分支：并入主干的 3 个版本');
  });
});
