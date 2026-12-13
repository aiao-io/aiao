/**
 * @fileoverview 实体表单写入冲突的无头判定（US-547）。
 *
 * @remarks
 * 三端 `EntityDetail` 只渲染，判定只在这里一份：带什么前置条件保存、拒绝怎么分流、冲突区长什么样、选定之后怎么带新基线再保存。
 * 库与实体是替身，错误用能力插件的真实错误类（本包只以类型依赖它，运行时按 `name` 认）。
 */

import type { RxDB, WorkingTreeWritePreconditions } from '@aiao/rxdb';
import { I18n } from '@aiao/rxdb-i18n';
import {
  StaleActiveBranchError,
  WorkingTreeRecordBaselineChangedError,
  type WorkingTreeRecordConflict
} from '@aiao/rxdb-plugin-working-tree';
import { describe, expect, it, vi } from 'vitest';
import { formatEntitySaveError } from '../../entity-detail/save-error.js';
import { EntityWriteGuard, renewEntityWriteExpectations } from '../../entity-detail/write-conflict.js';
import type { FormFieldConfig } from '../../entity-form/interfaces.js';
import { modelEnMessages, modelMessages } from '../../messages.js';

const ORIGINS = new WeakMap<object, Record<string, unknown>>();

vi.mock('@aiao/rxdb', async importOriginal => ({
  ...(await importOriginal<typeof import('@aiao/rxdb')>()),
  getEntityStatus: (entity: object) => ({ origin: ORIGINS.get(entity) })
}));

const FIELDS: FormFieldConfig[] = [
  { field: 'title', displayName: '标题', type: 'string' },
  { field: 'count', displayName: '数量', type: 'integer' }
];

const TOKEN = { branchId: 'feature', activationRevision: 3 };

/** 一条已落库的记录：实例上的值就是落库值 */
const storedEntity = (values: Record<string, unknown>) => {
  const entity = { ...values };
  ORIGINS.set(entity, { ...values });
  return entity;
};

const conflictOf = (init: Partial<WorkingTreeRecordConflict>): WorkingTreeRecordConflict => ({
  namespace: 'app',
  entity: 'Note',
  entityId: 'n1',
  operation: 'update',
  reason: 'changed',
  fields: [],
  current: null,
  ...init
});

/** 库替身：`capability` 为假时没有捕获钩子；`saves` 依次给出每次保存的结局 */
const fakeDatabase = (options: { capability: boolean; saves?: unknown[] }) => {
  const calls: (WorkingTreeWritePreconditions | undefined)[] = [];
  const outcomes = [...(options.saves ?? [])];
  const rxdb = {
    workingTreeCaptureHook: options.capability ? {} : undefined,
    workingTree: { status: vi.fn(async () => ({ ...TOKEN, entryCount: 0 })) },
    entityManager: {
      save: vi.fn(async (_entity: object, preconditions?: WorkingTreeWritePreconditions) => {
        calls.push(preconditions);
        const outcome = outcomes.shift();
        if (outcome) throw outcome;
      })
    }
  } as unknown as RxDB;
  return { rxdb, calls };
};

describe('带什么前置条件保存', () => {
  it('启用了提交能力的编辑：带打开时的预期分支与基线', async () => {
    const entity = storedEntity({ id: 'n1', title: 'X', count: 1 });
    const { rxdb, calls } = fakeDatabase({ capability: true });
    const guard = new EntityWriteGuard(rxdb, entity, 'edit');
    entity.title = 'Y';

    await expect(guard.save()).resolves.toEqual({ kind: 'saved' });

    expect(calls[0]?.expectedBranch).toEqual(TOKEN);
    expect(calls[0]?.baselines?.get(entity)).toEqual({ id: 'n1', title: 'X', count: 1 });
  });

  it('新建：只带预期分支', async () => {
    const { rxdb, calls } = fakeDatabase({ capability: true });
    await new EntityWriteGuard(rxdb, { id: 'n2', title: 'new' }, 'create').save();
    expect(calls[0]).toEqual({ expectedBranch: TOKEN, baselines: undefined });
  });

  it('没启用提交能力：同步走实体自带的 save()，不带前置条件，也不读工作树', () => {
    const entity = { ...storedEntity({ id: 'n1', title: 'X' }), save: vi.fn(async () => undefined) };
    const { rxdb } = fakeDatabase({ capability: false });
    void new EntityWriteGuard(rxdb, entity, 'edit').save();
    expect(entity.save, '保存的时点比没有本功能时晚了一轮').toHaveBeenCalledTimes(1);
    expect(rxdb.entityManager.save).not.toHaveBeenCalled();
    expect(rxdb.workingTree.status).not.toHaveBeenCalled();
  });
});

describe('记录基线已变：冲突选择', () => {
  const rejected = (fields: WorkingTreeRecordConflict['fields'], current: Record<string, unknown>) =>
    new WorkingTreeRecordBaselineChangedError([conflictOf({ fields, current })]);

  it('AC#1 被拒后进入冲突区，并排给出原值、当前值与我的修改，输入保留', async () => {
    const entity = storedEntity({ id: 'n1', title: 'X', count: 1 });
    const { rxdb } = fakeDatabase({
      capability: true,
      saves: [
        rejected([{ field: 'title', baseline: 'X', current: 'Y1', mine: 'Y2' }], { id: 'n1', title: 'Y1', count: 1 })
      ]
    });
    const guard = new EntityWriteGuard(rxdb, entity, 'edit');
    entity.title = 'Y2';

    await expect(guard.save()).resolves.toEqual({ kind: 'conflict' });

    expect(entity.title, '被拒之后输入没了').toBe('Y2');
    expect(guard.view(FIELDS)).toMatchObject({
      title: '这条记录在你编辑期间被改过，请逐项选定后再保存',
      fields: [{ field: 'title', displayName: '标题', original: 'X', current: 'Y1', mine: 'Y2', choice: null }],
      pendingCount: 1,
      pendingMessage: '还有 1 个字段待选',
      canSave: false,
      firstPendingField: 'title',
      labels: {
        original: '原值',
        current: '当前值',
        mine: '我的修改',
        keepCurrent: '保留当前值',
        useMine: '使用我的修改'
      }
    });
  });

  it('只是别人改了我没动的字段（我的值等于原值）：不进冲突区，取当前值、带新基线自动再保存一次；和真冲突的字段混在一起时只问真冲突的那个', async () => {
    const entity = storedEntity({ id: 'n1', title: 'X', count: 1 });
    const { rxdb, calls } = fakeDatabase({
      capability: true,
      saves: [rejected([{ field: 'count', baseline: 1, current: 2, mine: 1 }], { id: 'n1', title: 'X', count: 2 })]
    });
    const guard = new EntityWriteGuard(rxdb, entity, 'edit');
    entity.title = 'Y';
    await expect(guard.save()).resolves.toEqual({ kind: 'saved' });
    expect(entity).toMatchObject({ title: 'Y', count: 2 });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.baselines?.get(entity)).toEqual({ id: 'n1', title: 'X', count: 2 });

    const mixed = storedEntity({ id: 'n1', title: 'X', count: 1 });
    const second = fakeDatabase({
      capability: true,
      saves: [
        rejected(
          [
            { field: 'title', baseline: 'X', current: 'Z', mine: 'Y' },
            { field: 'count', baseline: 1, current: 2, mine: 1 }
          ],
          { id: 'n1', title: 'Z', count: 2 }
        )
      ]
    });
    const both = new EntityWriteGuard(second.rxdb, mixed, 'edit');
    mixed.title = 'Y';
    await expect(both.save()).resolves.toEqual({ kind: 'conflict' });
    expect(both.view(FIELDS)?.fields.map(field => field.field)).toEqual(['title']);
    expect(mixed.count).toBe(2);
  });

  it('AC#2 选「使用我的修改」：带新基线再保存；选「保留当前值」：字段改回当前值', async () => {
    const current = { id: 'n1', title: 'Y1', count: 5 };
    const titleConflict = rejected([{ field: 'title', baseline: 'X', current: 'Y1', mine: 'Y2' }], current);
    for (const [choice, expected] of [
      ['mine', 'Y2'],
      ['current', 'Y1']
    ] as const) {
      const entity = storedEntity({ id: 'n1', title: 'X', count: 1 });
      const { rxdb, calls } = fakeDatabase({ capability: true, saves: [titleConflict] });
      const guard = new EntityWriteGuard(rxdb, entity, 'edit');
      entity.title = 'Y2';
      await guard.save();

      guard.choose('title', choice);
      await expect(guard.save()).resolves.toEqual({ kind: 'saved' });

      expect(entity.title).toBe(expected);
      expect(calls[1]?.baselines?.get(entity), '再保存没有带拒绝时读到的记录作新基线').toEqual(current);
      expect(guard.hasConflict).toBe(false);
    }
  });

  it('AC#3 两个字段冲突、只选了一个：不能保存，也不发写；两个都选定后才能保存', async () => {
    const entity = storedEntity({ id: 'n1', title: 'X', count: 1 });
    const { rxdb } = fakeDatabase({
      capability: true,
      saves: [
        rejected(
          [
            { field: 'title', baseline: 'X', current: 'Y1', mine: 'Y2' },
            { field: 'count', baseline: 1, current: 2, mine: 3 }
          ],
          { id: 'n1', title: 'Y1', count: 2 }
        )
      ]
    });
    const guard = new EntityWriteGuard(rxdb, entity, 'edit');
    await guard.save();

    guard.choose('title', 'mine');
    const view = guard.view(FIELDS);
    expect(view).toMatchObject({ pendingCount: 1, canSave: false, firstPendingField: 'count' });
    expect(view?.fields.map(field => field.choice)).toEqual(['mine', null]);
    await expect(guard.save()).resolves.toEqual({ kind: 'conflict' });
    expect(rxdb.entityManager.save).toHaveBeenCalledTimes(1);

    guard.choose('count', 'current');
    expect(guard.canSave).toBe(true);
    expect(guard.view(FIELDS)?.pendingMessage).toBe('');
  });

  it('AC#4 选定之后记录又被改：再次被拒，回到冲突区显示新的当前值，已有的选择保留', async () => {
    const entity = storedEntity({ id: 'n1', title: 'X', count: 1 });
    const { rxdb } = fakeDatabase({
      capability: true,
      saves: [
        rejected([{ field: 'title', baseline: 'X', current: 'Y1', mine: 'Y2' }], { id: 'n1', title: 'Y1' }),
        rejected([{ field: 'title', baseline: 'Y1', current: 'Y3', mine: 'Y2' }], { id: 'n1', title: 'Y3' })
      ]
    });
    const guard = new EntityWriteGuard(rxdb, entity, 'edit');
    entity.title = 'Y2';
    await guard.save();
    guard.choose('title', 'mine');

    await expect(guard.save()).resolves.toEqual({ kind: 'conflict' });

    expect(guard.view(FIELDS)?.fields[0]).toMatchObject({ current: 'Y3', mine: 'Y2', choice: 'mine' });
    expect(entity.title).toBe('Y2');
  });

  it('不再冲突的字段上的旧选择随之丢弃；值按字段类型格式化，空值显示为（空）', async () => {
    const entity = storedEntity({ id: 'n1', title: 'X', count: 1 });
    const { rxdb } = fakeDatabase({
      capability: true,
      saves: [
        rejected(
          [
            { field: 'title', baseline: 'X', current: 'Y1', mine: 'Y2' },
            { field: 'count', baseline: 1, current: 2, mine: 3 }
          ],
          { id: 'n1' }
        ),
        rejected([{ field: 'count', baseline: 2, current: null, mine: 3 }], { id: 'n1' })
      ]
    });
    const guard = new EntityWriteGuard(rxdb, entity, 'edit');
    await guard.save();
    guard.choose('title', 'mine');
    guard.choose('count', 'mine');
    await guard.save();

    expect(guard.view(FIELDS)?.fields).toEqual([
      { field: 'count', displayName: '数量', original: '2', current: '（空）', mine: '3', choice: 'mine' }
    ]);
  });

  it('英文界面：冲突区词条齐全', async () => {
    const runtime = new I18n({
      locale: 'en',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rxdb-model', messages: modelEnMessages }]
    });
    const entity = storedEntity({ id: 'n1', title: 'X' });
    const { rxdb } = fakeDatabase({
      capability: true,
      saves: [rejected([{ field: 'title', baseline: 'X', current: 'Y1', mine: 'Y2' }], { id: 'n1' })]
    });
    const guard = new EntityWriteGuard(rxdb, entity, 'edit');
    await guard.save();
    expect(guard.view(FIELDS, runtime)).toMatchObject({
      title: 'This record changed while you were editing. Choose a value for each field, then save.',
      pendingMessage: '1 field(s) still need a choice',
      labels: {
        original: 'Original',
        current: 'Current',
        mine: 'Mine',
        keepCurrent: 'Keep current value',
        useMine: 'Use my change'
      }
    });
    runtime.destroy();
  });

  it('别的记录的冲突、或这条记录已被删除：不进冲突区，按普通拒绝交回', async () => {
    const entity = storedEntity({ id: 'n1', title: 'X' });
    const other = new WorkingTreeRecordBaselineChangedError([conflictOf({ entityId: 'n9', current: {} })]);
    const missing = new WorkingTreeRecordBaselineChangedError([conflictOf({ reason: 'missing' })]);
    const { rxdb } = fakeDatabase({ capability: true, saves: [other, missing] });
    const guard = new EntityWriteGuard(rxdb, entity, 'edit');

    await expect(guard.save()).resolves.toEqual({ kind: 'rejected', error: other });
    await expect(guard.save()).resolves.toEqual({ kind: 'rejected', error: missing });
    expect(guard.hasConflict).toBe(false);
    expect(formatEntitySaveError(missing, undefined, FIELDS)).toBe('保存失败：这条记录已被删除');
  });
});

describe('预期分支不符：写明原因，不进冲突选择', () => {
  it('AC#6 换了分支：提示提交时预期的分支与此刻所在的分支', async () => {
    const stale = new StaleActiveBranchError(TOKEN, { branchId: 'main', activationRevision: 4 });
    const { rxdb } = fakeDatabase({ capability: true, saves: [stale] });
    const guard = new EntityWriteGuard(rxdb, storedEntity({ id: 'n1', title: 'X' }), 'edit');

    await expect(guard.save()).resolves.toEqual({ kind: 'rejected', error: stale });

    expect(guard.hasConflict).toBe(false);
    expect(formatEntitySaveError(stale, undefined, FIELDS)).toBe(
      '保存失败：提交时预期的分支是 feature，此刻所在的分支是 main，输入已保留'
    );
  });

  it('AC#7 甲 → 乙 → 甲：分支标识相同、激活次数变了，提示分支被切换过', () => {
    const stale = new StaleActiveBranchError(TOKEN, { branchId: 'feature', activationRevision: 5 });
    expect(formatEntitySaveError(stale, undefined, FIELDS)).toBe(
      '保存失败：分支 feature 在编辑期间被切换过，不能安全保存，输入已保留'
    );
  });
});

describe('用户明确切回表单打开时的分支：重新记下预期分支', () => {
  /** 库此刻所在的位置可变的替身 */
  const movableDatabase = () => {
    const fake = fakeDatabase({ capability: true });
    let position = { ...TOKEN };
    vi.mocked(fake.rxdb.workingTree.status).mockImplementation(async () => ({ ...position, entryCount: 0 }) as never);
    return { ...fake, moveTo: (next: typeof TOKEN) => (position = next) };
  };

  it('同一条分支往返之后切回：打开着的表单按切回之后的激活次数保存', async () => {
    const { rxdb, calls, moveTo } = movableDatabase();
    const guard = new EntityWriteGuard(rxdb, { id: 'n2', title: 'new' }, 'create');
    await Promise.resolve();
    moveTo({ branchId: 'feature', activationRevision: 5 });

    await renewEntityWriteExpectations(rxdb);
    await guard.save();

    expect(calls[0]?.expectedBranch).toEqual({ branchId: 'feature', activationRevision: 5 });
  });

  it('表单是在别的分支上打开的：不动它的预期分支，保存照样按预期分支不符被拒', async () => {
    const { rxdb, calls, moveTo } = movableDatabase();
    const guard = new EntityWriteGuard(rxdb, { id: 'n2', title: 'new' }, 'create');
    await Promise.resolve();
    moveTo({ branchId: 'main', activationRevision: 9 });

    await renewEntityWriteExpectations(rxdb);
    await guard.save();

    expect(calls[0]?.expectedBranch).toEqual(TOKEN);
  });

  it('没有打开着的表单：不读工作树', async () => {
    const { rxdb } = fakeDatabase({ capability: true });
    await renewEntityWriteExpectations(rxdb);
    expect(rxdb.workingTree.status).not.toHaveBeenCalled();
  });

  it('宿主确认表单都是为此刻的分支填的（anyBranch）：打开时的读数晚于另一个标签页的切换、记下的是别的分支，也按此刻的位置重记', async () => {
    const { rxdb, calls, moveTo } = movableDatabase();
    // 页面负载高：打开时的读取落在另一个标签页切走之后，记下的是「别的分支」
    moveTo({ branchId: 'main', activationRevision: 9 });
    const guard = new EntityWriteGuard(rxdb, { id: 'n2', title: 'new' }, 'create');
    await Promise.resolve();
    // 用户选了切回本页的分支
    moveTo({ branchId: 'feature', activationRevision: 10 });

    await renewEntityWriteExpectations(rxdb, { anyBranch: true });
    await guard.save();

    expect(calls[0]?.expectedBranch).toEqual({ branchId: 'feature', activationRevision: 10 });
  });

  it('anyBranch 时打开时的读数还没回来也照样重记：迟到的旧读数不再算数', async () => {
    const { rxdb, calls, moveTo } = movableDatabase();
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    const status = vi.mocked(rxdb.workingTree.status);
    const first = status.getMockImplementation()!;
    // 第一次读取（打开时）挂起，放行之后才读到当时的位置
    status.mockImplementationOnce(async () => {
      await gate;
      return first();
    });
    const guard = new EntityWriteGuard(rxdb, { id: 'n2', title: 'new' }, 'create');
    moveTo({ branchId: 'feature', activationRevision: 10 });

    await renewEntityWriteExpectations(rxdb, { anyBranch: true });
    release();
    await guard.save();

    expect(calls[0]?.expectedBranch).toEqual({ branchId: 'feature', activationRevision: 10 });
  });
});

describe('保存被预期分支不符拒绝：当前位置还是表单打开时的分支就按此刻的激活次数重试一次', () => {
  /** 库位置可变的替身：第一次保存给预期分支不符，之后照常 */
  const selfHealDatabase = () => {
    const stale = new StaleActiveBranchError(TOKEN, { branchId: 'feature', activationRevision: 5 });
    const fake = fakeDatabase({ capability: true, saves: [stale] });
    let position = { ...TOKEN };
    vi.mocked(fake.rxdb.workingTree.status).mockImplementation(async () => ({ ...position, entryCount: 0 }) as never);
    return { ...fake, stale, moveTo: (next: typeof TOKEN) => (position = next) };
  };

  it('同一条分支、激活次数又变了（切回之后另一个标签页跟随，又激活一次）：按此刻的激活次数重试并保存成功', async () => {
    const { rxdb, calls, moveTo } = selfHealDatabase();
    const guard = new EntityWriteGuard(rxdb, { id: 'n2', title: 'new' }, 'create');
    await Promise.resolve();
    // 用户选了「切回原分支」：宿主按切回之后的激活次数明确续期
    moveTo({ branchId: 'feature', activationRevision: 5 });
    await renewEntityWriteExpectations(rxdb);
    // 随后另一个标签页跟随切回，同一条分支又激活一次
    moveTo({ branchId: 'feature', activationRevision: 6 });

    await expect(guard.save()).resolves.toEqual({ kind: 'saved' });

    expect(calls).toHaveLength(2);
    expect(calls[0]?.expectedBranch).toEqual({ branchId: 'feature', activationRevision: 5 });
    expect(calls[1]?.expectedBranch).toEqual({ branchId: 'feature', activationRevision: 6 });
  });

  it('此刻已在别的分支上：不重试，照旧按预期分支不符拒绝（甲 → 乙 → 甲的保护不变）', async () => {
    const { rxdb, calls, stale, moveTo } = selfHealDatabase();
    const guard = new EntityWriteGuard(rxdb, { id: 'n2', title: 'new' }, 'create');
    await Promise.resolve();
    moveTo({ branchId: 'feature', activationRevision: 5 });
    await renewEntityWriteExpectations(rxdb);
    moveTo({ branchId: 'main', activationRevision: 9 });

    await expect(guard.save()).resolves.toEqual({ kind: 'rejected', error: stale });

    expect(calls).toHaveLength(1);
  });

  it('没有明确续期过（用户没选切回）：不重试，甲 → 乙 → 甲的往返切换保护照旧', async () => {
    const { rxdb, calls, stale } = selfHealDatabase();
    const guard = new EntityWriteGuard(rxdb, { id: 'n2', title: 'new' }, 'create');
    await Promise.resolve();
    // 位置还是同一条分支但激活次数变了，且没有明确续期：照旧拒绝
    vi.mocked(rxdb.workingTree.status).mockImplementation(
      async () => ({ branchId: 'feature', activationRevision: 6, entryCount: 0 }) as never
    );

    await expect(guard.save()).resolves.toEqual({ kind: 'rejected', error: stale });

    expect(calls).toHaveLength(1);
  });
});
