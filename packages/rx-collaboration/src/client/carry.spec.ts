import { AiaoRxUniqueViolationError } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { CollaborationError, type Records } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import {
  carryBlocker,
  carryRefusal,
  handoverRefusal,
  judgeCarry,
  repeatedRefusal,
  type CarryEntry,
  type CarryInput
} from './carry.js';
import { manifestOf, planningEntities } from './team-entities.testing.js';

/**
 * 把已推送分支上的未推送修改带到新分支（ADMIN-US-273）的三方判定：分支头（工作树条目的逆向补丁叠在此刻的取值上）、工作树（此刻的
 * 取值）与本机主干头。只看判定本身；在真实平台上的读取、重放、放弃与续做见 `team-tasks.spec.ts`。
 */

/** 资产分类的一行（记录字段齐全，没有取值的记为 null，与 `readRecords()` 读出的一样）。 */
const category = (name: string, description: string | null = null) => ({
  entity: 'AssetCategory',
  fields: { name, description }
});
/** 资产的一行。 */
const asset = (name: string, categoryId: string) => ({
  entity: 'Asset',
  fields: { name, status: '在用', purchasePrice: null, purchaseDate: null, categoryId }
});
/** 新增一条记录的工作树条目。 */
const inserted = (entity: string, id: string): CarryEntry => ({
  entity,
  entityId: id,
  operation: 'insert',
  patch: {},
  inversePatch: null
});
/** 修改一条记录的工作树条目：`before` 是改到的字段在分支头上的取值（落库形态）。 */
const updated = (entity: string, id: string, before: Record<string, unknown>): CarryEntry => ({
  entity,
  entityId: id,
  operation: 'update',
  patch: Object.fromEntries(Object.keys(before).map(field => [field, 'x'])),
  inversePatch: before
});
/** 删除一条记录的工作树条目：`before` 是删除之前的整行。 */
const deleted = (entity: string, id: string, before: Record<string, unknown>): CarryEntry => ({
  entity,
  entityId: id,
  operation: 'delete',
  patch: null,
  inversePatch: before
});
const judge = (input: Partial<CarryInput> & Pick<CarryInput, 'entries'>) =>
  judgeCarry({ schema: assetSchema, current: {}, main: {}, added: new Set(), ...input });

describe('写回起点之前核对唯一取值：让出的取值又被另一条记录用上时写不回去（ADMIN-US-229 AC#7）', () => {
  const rule = (...fields: string[]) => ({ fields, normalized: false });
  const refusal = (entries: readonly CarryEntry[], current: Records, rules = [rule('name')]) =>
    handoverRefusal(assetSchema, entries, current, () => rules);
  const fresh = { ...inserted('AssetCategory', 'fresh'), patch: { name: '办公', description: null } };
  const renamed = { ...updated('AssetCategory', 'office', { name: '办公' }), patch: { name: '旧办公' } };

  it.each([
    ['删掉之后用同名新建', deleted('AssetCategory', 'office', { name: '办公', description: null }), {}],
    ['改名之后用旧名新建', renamed, { office: category('旧办公') }]
  ])('%s：写明是哪条记录的哪个字段，先改成别的取值', (_what, released, rest) => {
    const reason = refusal([released, fresh], { ...rest, fresh: category('办公') });
    expect(reason).toContain('「办公」的「分类名」用了这批修改里另一条记录让出来的取值');
  });

  it('两条记录互换取值同样写不回去', () => {
    const entries = [
      { ...updated('AssetCategory', 'a', { name: '甲' }), patch: { name: '乙' } },
      { ...updated('AssetCategory', 'b', { name: '乙' }), patch: { name: '甲' } }
    ];
    expect(refusal(entries, { a: category('乙'), b: category('甲') })).toContain('「乙」的「分类名」');
  });

  it('只是改名、新建别的名称、改了不要求唯一的字段：写得回去', () => {
    const other = { ...inserted('AssetCategory', 'fresh'), patch: { name: '仓储', description: '旧说明' } };
    const described = { ...updated('AssetCategory', 'store', { description: '旧说明' }), patch: { description: '新' } };
    const current = { office: category('旧办公'), fresh: category('仓储', '旧说明'), store: category('库房', '新') };
    expect(refusal([renamed, other, described], current)).toBeNull();
  });

  it('一对一关联在库里也是唯一的：删掉占着它的记录、新建一条指向同一个，写不回去；多对一的可以', () => {
    const entries = [
      deleted('Asset', 'old', asset('旧电脑', 'office').fields),
      { ...inserted('Asset', 'fresh'), patch: asset('新电脑', 'office').fields }
    ];
    const current = { fresh: asset('新电脑', 'office') };
    expect(refusal(entries, current, [rule('name'), rule('categoryId')])).toContain('「新电脑」的「分类」用了');
    expect(refusal(entries, current)).toBeNull();
  });

  describe('几个字段合起来唯一', () => {
    const together = [rule('categoryId', 'status')];
    const row = (name: string, categoryId: string, status: string | null) => ({
      ...asset(name, categoryId),
      fields: { ...asset(name, categoryId).fields, status }
    });
    const repaired = { ...updated('Asset', 'old', { status: '在用' }), patch: { status: '送修' } };

    it('只改了其中一个字段、旧的组合又被新建的用上：写明是哪几个字段；另一个字段不同就不算', () => {
      const current = (categoryId: string) => ({
        old: row('旧电脑', 'office', '送修'),
        fresh: row('新电脑', categoryId, '在用')
      });
      const entries = [repaired, inserted('Asset', 'fresh')];
      expect(refusal(entries, current('office'), together)).toContain('「新电脑」的「分类、状态」用了');
      expect(refusal(entries, current('store'), together)).toBeNull();
    });

    it('有一个字段没有取值的不算重复；声明了 normalized 的索引把它当空文本，大小写也不分', () => {
      const entries = [{ ...repaired, inversePatch: { status: null } }, inserted('Asset', 'fresh')];
      const current = { old: row('旧电脑', 'office', '送修'), fresh: row('新电脑', 'office', null) };
      expect(refusal(entries, current, together)).toBeNull();
      const normalized = together.map(item => ({ ...item, normalized: true }));
      expect(refusal(entries, current, normalized)).toContain('「新电脑」的「分类、状态」用了');
      const cased = [{ ...repaired, inversePatch: { status: 'Idle' } }, inserted('Asset', 'fresh')];
      const idle = { ...current, fresh: row('新电脑', 'office', 'IDLE') };
      expect(refusal(cased, idle, together)).toBeNull();
      expect(refusal(cased, idle, normalized)).not.toBeNull();
    });

    it('约束里有清单之外的字段（系统字段）时判不出，不拦', () => {
      const current = { old: row('旧电脑', 'office', '送修'), fresh: row('新电脑', 'office', '在用') };
      expect(refusal([repaired, inserted('Asset', 'fresh')], current, [rule('status', 'createdBy')])).toBeNull();
    });
  });

  it('判不出、写的时候才撞上的：写明是哪个实体的哪几个字段', () => {
    const repeated = new AiaoRxUniqueViolationError('assets', 'Asset', 'name', new Error('duplicate key'), [
      'name',
      'categoryId'
    ]);
    expect(repeatedRefusal(assetSchema, repeated)).toBe(
      '这批修改里有「Asset」的「名称、分类」与另一条记录重复，之前存成的版本因此放不回待推送的清单：先把其中一条改成别的取值再试；修改都在此设备'
    );
  });
});

describe('三方判定：整组能带走时交出要在新分支上写入的修改（ADMIN-US-273 AC#1）', () => {
  it('新增的记录带全部记录字段；改本机主干上已有的记录只写与本机主干不同的字段，取值来自工作树', () => {
    const current: Records = { fresh: category('新增的'), office: category('办公', '我的说明') };
    const main: Records = { office: category('办公', '旧说明') };
    const result = judge({
      entries: [inserted('AssetCategory', 'fresh'), updated('AssetCategory', 'office', { description: '旧说明' })],
      current,
      main
    });
    expect(result.problems).toEqual([]);
    expect(result.changes).toEqual([
      { operation: 'insert', entity: 'AssetCategory', id: 'fresh', fields: { name: '新增的', description: null } },
      { operation: 'update', entity: 'AssetCategory', id: 'office', fields: { description: '我的说明' } }
    ]);
  });

  it('本机主干改了另一个字段：不算不一致，新分支上留着本机主干的取值、只写我改的字段', () => {
    const result = judge({
      entries: [updated('AssetCategory', 'office', { description: '旧说明' })],
      current: { office: category('办公', '我的说明') },
      main: { office: category('办公室', '旧说明') }
    });
    expect(result.problems).toEqual([]);
    expect(result.changes).toEqual([
      { operation: 'update', entity: 'AssetCategory', id: 'office', fields: { description: '我的说明' } }
    ]);
  });

  it('本机主干上已是我改成的值：不写；删掉的记录在本机主干上没变时删除，本机主干也已删掉时不写', () => {
    const result = judge({
      entries: [
        updated('AssetCategory', 'same', { description: '旧' }),
        deleted('AssetCategory', 'gone', { name: '要删的', description: null }),
        deleted('AssetCategory', 'both', { name: '两边都删了', description: null })
      ],
      current: { same: category('同值', '新') },
      main: { same: category('同值', '新'), gone: category('要删的') }
    });
    expect(result.problems).toEqual([]);
    expect(result.changes).toEqual([{ operation: 'delete', entity: 'AssetCategory', id: 'gone' }]);
  });

  it('落库形态不同的同一取值不算不一致：布尔的 0 / 1 与 true / false、日期文本的不同写法（sqlite 与实体读出的形态）', () => {
    const schema = manifestOf(planningEntities);
    const current: Records = {
      project: { entity: 'Project', fields: { title: '新名字', active: true } },
      milestone: {
        entity: 'Milestone',
        fields: { label: '里程碑', points: 3, due: '2026-12-01T00:00:00.000Z', projectId: 'project' }
      }
    };
    const main: Records = {
      project: { entity: 'Project', fields: { title: '旧名字', active: true } },
      milestone: {
        entity: 'Milestone',
        fields: { label: '里程碑', points: 3, due: '2026-12-01T00:00:00.000Z', projectId: 'project' }
      }
    };
    const result = judgeCarry({
      schema,
      entries: [
        { ...updated('Project', 'project', { title: '旧名字', active: 1 }), patch: { title: '新名字', active: 1 } },
        updated('Milestone', 'milestone', { points: 2, due: '2026-12-01T00:00:00+00:00' })
      ],
      current,
      main,
      added: new Set()
    });
    expect(result.problems).toEqual([]);
    expect(result.changes).toEqual([
      { operation: 'update', entity: 'Project', id: 'project', fields: { title: '新名字' } }
    ]);
  });
});

describe('三方判定：带不走的项与整组不带（ADMIN-US-273 AC#2～#4）', () => {
  it('改的是本分支已推送的版本里新增的记录：依赖已推送内容，用记录显示名写明，不交出任何修改（AC#2）', () => {
    const result = judge({
      entries: [updated('AssetCategory', 'pushed', { description: null })],
      current: { pushed: category('戊的分类', '改了说明') },
      added: new Set(['pushed'])
    });
    expect(result.problems).toEqual([
      { kind: 'depends', entity: 'AssetCategory', recordId: 'pushed', name: '戊的分类' }
    ]);
    expect(result.changes).toEqual([]);
  });

  it('两项里一项依赖已推送内容：只写明那一项，整组都不带（AC#3）', () => {
    const result = judge({
      entries: [inserted('AssetCategory', 'fresh'), updated('AssetCategory', 'pushed', { description: null })],
      current: { fresh: category('新增的'), pushed: category('乙的分类', '改了说明') },
      added: new Set(['pushed'])
    });
    expect(result.problems.map(problem => [problem.kind, problem.name])).toEqual([['depends', '乙的分类']]);
    expect(result.changes).toEqual([]);
  });

  it('删掉本分支已推送的版本里新增的记录、新增的记录引用它：都依赖已推送内容；引用这组里新建的记录不算', () => {
    const result = judge({
      entries: [
        deleted('AssetCategory', 'pushed', { name: '已推送的分类', description: null }),
        inserted('Asset', 'laptop'),
        inserted('AssetCategory', 'fresh'),
        inserted('Asset', 'phone')
      ],
      current: {
        laptop: asset('笔记本', 'pushed-too'),
        fresh: category('新分类'),
        phone: asset('手机', 'fresh')
      },
      added: new Set(['pushed', 'pushed-too'])
    });
    expect(result.problems.map(problem => [problem.kind, problem.recordId])).toEqual([
      ['depends', 'pushed'],
      ['depends', 'laptop']
    ]);
  });

  it('同一字段：分支头与本机主干取值不同、工作树也改了它——用记录显示名与字段标签写明（AC#4）', () => {
    const result = judge({
      entries: [inserted('AssetCategory', 'fresh'), updated('AssetCategory', 'office', { description: '旧说明' })],
      current: { fresh: category('新增的'), office: category('办公', '我的说明') },
      main: { office: category('办公', '主干说明') }
    });
    expect(result.problems).toEqual([
      { kind: 'field', entity: 'AssetCategory', recordId: 'office', name: '办公', label: '说明' }
    ]);
    expect(result.changes).toEqual([]);
  });

  it('一边删了另一边改了、改到的引用在本机主干上已经没有：整条记录与本机主干不一致', () => {
    const result = judge({
      entries: [
        deleted('AssetCategory', 'changed', { name: '主干改过', description: null }),
        updated('AssetCategory', 'removed', { description: null }),
        updated('Asset', 'laptop', { categoryId: 'office' })
      ],
      current: { removed: category('主干删了', '我改的'), laptop: asset('笔记本', 'gone') },
      main: { changed: category('主干改过', '主干的说明'), laptop: asset('笔记本', 'office'), office: category('办公') }
    });
    expect(result.problems.map(problem => [problem.kind, problem.recordId])).toEqual([
      ['record', 'changed'],
      ['record', 'removed'],
      ['record', 'laptop']
    ]);
  });
});

describe('带不走时的错误与停用原因（ADMIN-US-273 AC#2～#5）', () => {
  it('带不走：错误码 carry，消息写明整组都没带走、逐项原因与出路，details 交出逐项', () => {
    const depends = { kind: 'depends' as const, entity: 'AssetCategory', recordId: 'a', name: '戊的分类' };
    const field = { kind: 'field' as const, entity: 'AssetCategory', recordId: 'b', name: '办公', label: '说明' };
    const onlyDepends = carryRefusal([depends]);
    expect(onlyDepends).toBeInstanceOf(CollaborationError);
    expect(onlyDepends).toMatchObject({ code: 'carry', details: { problems: [depends] } });
    expect(onlyDepends.message).toBe(
      '这些修改都没有带走，仍留在原分支上 「戊的分类」的修改依赖本分支已推送的内容 可以改选「留在原分支」'
    );
    expect(carryRefusal([depends, field]).message).toBe(
      '这些修改都没有带走，仍留在原分支上 「戊的分类」的修改依赖本分支已推送的内容 「办公」的「说明」与本机主干不一致 可以留在原分支，之后用「更新分支」处理'
    );
  });

  it('已推送的分支上有待确认的上传或云端头之后的本机版本时停用并写明原因；没有时、仅在此设备的分支不受限（AC#5）', () => {
    const reason = '上次推送的结果尚未确认，先重试或确认上次推送';
    expect(carryBlocker({ registered: true, unpushed: 0, uploads: [{}] })).toBe(reason);
    expect(carryBlocker({ registered: true, unpushed: 1, uploads: [] })).toBe(reason);
    expect(carryBlocker({ registered: true, unpushed: 0, uploads: [] })).toBeNull();
    // 本机版本都已随另存出的新分支到了云端：只剩工作树里的修改，可以带走
    const archived = { taskId: 'f', head: 'h1' };
    const forked = { registered: true, unpushed: 1, uploads: [], forkArchive: archived };
    expect(carryBlocker({ ...forked, localHead: 'h1' })).toBeNull();
    expect(carryBlocker({ ...forked, localHead: 'h2' })).toBe(reason);
    expect(carryBlocker({ ...forked, localHead: 'h1', uploads: [{}] })).toBe(reason);
    expect(carryBlocker({ registered: false, unpushed: 1, uploads: [{}] })).toBeNull();
  });
});
