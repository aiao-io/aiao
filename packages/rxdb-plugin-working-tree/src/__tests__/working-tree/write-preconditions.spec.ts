/**
 * @fileoverview 写入前置条件的判据（US-333）：预期分支与记录基线。
 *
 * @remarks
 * 六个后端的确定时序用例在 `testing/write-preconditions.suite.ts`；这里钉判据本身的每一条分支，执行器是替身：
 *
 * - 预期分支：分支标识与激活次数都要对上；`branchId: null` 只断言激活次数；没带预期分支时一次令牌都不读。
 * - 记录基线：更新只比要写的字段，两边改成同一个值不算冲突；删除比基线里的全部字段；簿记字段不比；
 *   基线里没有的字段不比；记录已不存在是 `missing`；创建带基线说明读出过这条记录，同样核对。
 * - 查询数：令牌一次、记录按实体一次，与行数无关（AC#12）。
 */

import {
  Entity,
  EntityBase,
  PropertyType,
  type TransactionExecutor,
  type WorkingTreePreconditionedWrite
} from '@aiao/rxdb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readActiveBranchToken } from '../../working-tree/capture-runtime.js';
import { StaleActiveBranchError } from '../../working-tree/write-entry.js';
import {
  assertWorkingTreeWritePreconditions,
  captureWorkingTreeWriteBaseline,
  WorkingTreeRecordBaselineChangedError
} from '../../working-tree/write-preconditions.js';

vi.mock('../../working-tree/capture-runtime.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../working-tree/capture-runtime.js')>()),
  readActiveBranchToken: vi.fn()
}));

// 替身行没有实体状态：落库值就是行本身
vi.mock('@aiao/rxdb', async importOriginal => ({
  ...(await importOriginal<typeof import('@aiao/rxdb')>()),
  getEntityStatus: vi.fn((row: object) => ({ origin: row }))
}));

@Entity({
  name: 'PreconditionPost',
  namespace: 'app',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'body', type: PropertyType.string, nullable: true }
  ]
})
class PreconditionPost extends EntityBase {
  declare title: string;
  declare body: string | null;
}

@Entity({ name: 'PreconditionTag', namespace: 'app', properties: [{ name: 'label', type: PropertyType.string }] })
class PreconditionTag extends EntityBase {
  declare label: string;
}

type Row = Record<string, unknown>;

/** 执行器替身：按实体登记库里的行，记下每次 `find` 的入参 */
const fakeExecutor = (tables: Map<unknown, Row[]>) => {
  const finds: { EntityType: unknown; options: { limit?: number } }[] = [];
  const executor = {
    getRepository: (EntityType: unknown) => ({
      find: vi.fn(async (options: { where: { rules: { value: unknown[] }[] }; limit?: number }) => {
        finds.push({ EntityType, options });
        const ids = new Set(options.where.rules[0].value);
        return (tables.get(EntityType) ?? []).filter(row => ids.has(row['id']));
      })
    })
  } as unknown as TransactionExecutor;
  return { executor, finds };
};

const write = (init: Partial<WorkingTreePreconditionedWrite> & Pick<WorkingTreePreconditionedWrite, 'operation'>) =>
  ({
    EntityType: PreconditionPost,
    entity: {},
    id: 'p1',
    values: {},
    baseline: undefined,
    ...init
  }) as WorkingTreePreconditionedWrite;

const TOKEN = { branchId: 'feature', activationRevision: 4 };

const rejectionOf = (run: Promise<unknown>): Promise<unknown> =>
  run.then(
    () => undefined,
    (error: unknown) => error
  );

beforeEach(() => {
  vi.mocked(readActiveBranchToken).mockReset();
  vi.mocked(readActiveBranchToken).mockResolvedValue(TOKEN);
});

describe('预期分支', () => {
  it('分支与激活次数都对上：放行，并交回读到的令牌供捕获复用', async () => {
    const { executor } = fakeExecutor(new Map());
    await expect(
      assertWorkingTreeWritePreconditions(executor, { expectedBranch: { ...TOKEN }, writes: [] })
    ).resolves.toEqual(TOKEN);
    expect(readActiveBranchToken).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['分支不同', { branchId: 'main', activationRevision: 4 }],
    ['同一分支、激活次数不同（甲 → 乙 → 甲）', { branchId: 'feature', activationRevision: 2 }],
    ['只断言激活次数且对不上', { branchId: null, activationRevision: 3 }]
  ])('%s：抛 StaleActiveBranchError，写明预期与当前，一条记录都不读', async (_label, expected) => {
    const { executor, finds } = fakeExecutor(new Map());
    const error = await rejectionOf(
      assertWorkingTreeWritePreconditions(executor, {
        expectedBranch: expected,
        writes: [write({ operation: 'update', values: { title: 'x' }, baseline: { title: 'y' } })]
      })
    );
    expect(error).toBeInstanceOf(StaleActiveBranchError);
    expect((error as StaleActiveBranchError).expected).toEqual(expected);
    expect((error as StaleActiveBranchError).actual).toEqual(TOKEN);
    expect(finds).toHaveLength(0);
  });

  it('只断言激活次数且对得上：放行', async () => {
    const { executor } = fakeExecutor(new Map());
    await expect(
      assertWorkingTreeWritePreconditions(executor, {
        expectedBranch: { branchId: null, activationRevision: 4 },
        writes: []
      })
    ).resolves.toEqual(TOKEN);
  });

  it('没带预期分支：一次令牌都不读，交回 undefined', async () => {
    const { executor } = fakeExecutor(new Map());
    await expect(
      assertWorkingTreeWritePreconditions(executor, { expectedBranch: undefined, writes: [] })
    ).resolves.toBe(undefined);
    expect(readActiveBranchToken).not.toHaveBeenCalled();
  });
});

describe('记录基线', () => {
  const posts = (rows: Row[]) => fakeExecutor(new Map<unknown, Row[]>([[PreconditionPost, rows]]));

  it('更新：要写的字段被改成别的值是冲突，列出基线值、当前值与我要写的值', async () => {
    const { executor } = posts([{ id: 'p1', title: 'Y1', body: null, updatedAt: new Date(2) }]);
    const error = await rejectionOf(
      assertWorkingTreeWritePreconditions(executor, {
        expectedBranch: undefined,
        writes: [write({ operation: 'update', values: { title: 'Y2' }, baseline: { title: 'X', body: null } })]
      })
    );
    expect(error).toBeInstanceOf(WorkingTreeRecordBaselineChangedError);
    const changed = error as WorkingTreeRecordBaselineChangedError;
    expect(changed.name).toBe('WorkingTreeRecordBaselineChangedError');
    expect(changed.conflicts).toEqual([
      {
        namespace: 'app',
        entity: 'PreconditionPost',
        entityId: 'p1',
        operation: 'update',
        reason: 'changed',
        fields: [{ field: 'title', baseline: 'X', current: 'Y1', mine: 'Y2' }],
        current: { id: 'p1', title: 'Y1', body: null, updatedAt: new Date(2) }
      }
    ]);
    expect(changed.message).toContain('PreconditionPost#p1 的 title 已被改过');
  });

  it.each([
    ['别人改的是另一个字段', { id: 'p1', title: 'X', body: '对方写的' }],
    ['两边改成同一个值', { id: 'p1', title: 'Y', body: null }],
    ['基线之后谁都没改', { id: 'p1', title: 'X', body: null }]
  ])('更新：%s，放行', async (_label, current) => {
    const { executor } = posts([current]);
    await expect(
      assertWorkingTreeWritePreconditions(executor, {
        expectedBranch: undefined,
        writes: [write({ operation: 'update', values: { title: 'Y' }, baseline: { title: 'X', body: null } })]
      })
    ).resolves.toBeUndefined();
  });

  it('更新：簿记字段与基线里没有的字段不比', async () => {
    const { executor } = posts([{ id: 'p1', title: 'X', body: '后来的', updatedAt: new Date(9) }]);
    await expect(
      assertWorkingTreeWritePreconditions(executor, {
        expectedBranch: undefined,
        writes: [
          write({
            operation: 'update',
            values: { updatedAt: new Date(10), body: '我写的' },
            baseline: { title: 'X', updatedAt: new Date(1) }
          })
        ]
      })
    ).resolves.toBeUndefined();
  });

  it('删除：基线里任何字段被改过都是冲突（簿记字段除外）', async () => {
    const { executor } = posts([{ id: 'p1', title: 'X', body: '对方写的', updatedAt: new Date(5) }]);
    const error = await rejectionOf(
      assertWorkingTreeWritePreconditions(executor, {
        expectedBranch: undefined,
        writes: [write({ operation: 'delete', baseline: { id: 'p1', title: 'X', body: null, updatedAt: new Date(1) } })]
      })
    );
    expect((error as WorkingTreeRecordBaselineChangedError).conflicts[0].fields).toEqual([
      { field: 'body', baseline: null, current: '对方写的', mine: undefined }
    ]);
  });

  it('删除：只有簿记字段变了，放行', async () => {
    const { executor } = posts([{ id: 'p1', title: 'X', updatedAt: new Date(5) }]);
    await expect(
      assertWorkingTreeWritePreconditions(executor, {
        expectedBranch: undefined,
        writes: [write({ operation: 'delete', baseline: { id: 'p1', title: 'X', updatedAt: new Date(1) } })]
      })
    ).resolves.toBeUndefined();
  });

  it.each(['update', 'delete', 'create'] as const)('%s：记录已不存在是 missing', async operation => {
    const { executor } = posts([]);
    const error = await rejectionOf(
      assertWorkingTreeWritePreconditions(executor, {
        expectedBranch: undefined,
        writes: [write({ operation, values: { title: 'Y' }, baseline: { title: 'X' } })]
      })
    );
    const [conflict] = (error as WorkingTreeRecordBaselineChangedError).conflicts;
    expect(conflict).toMatchObject({ operation, reason: 'missing', fields: [], current: null });
    expect((error as Error).message).toContain('PreconditionPost#p1 已不存在');
  });

  it('没带基线的写不读记录', async () => {
    const { executor, finds } = posts([]);
    await assertWorkingTreeWritePreconditions(executor, {
      expectedBranch: undefined,
      writes: [write({ operation: 'update', values: { title: 'Y' } }), write({ operation: 'create', values: {} })]
    });
    expect(finds).toHaveLength(0);
  });

  it('批量：记录按实体一次读、显式给 limit，错误按写入顺序列出全部不符的条目', async () => {
    const tables = new Map<unknown, Row[]>([
      [
        PreconditionPost,
        Array.from({ length: 300 }, (_, index) => ({ id: `p${index}`, title: index === 7 ? '对方改的' : 'X' }))
      ],
      [PreconditionTag, [{ id: 't1', label: '对方改的' }]]
    ]);
    const { executor, finds } = fakeExecutor(tables);
    const writes = [
      ...Array.from({ length: 300 }, (_, index) =>
        write({ operation: 'update', id: `p${index}`, values: { title: 'Y' }, baseline: { title: 'X' } })
      ),
      write({ operation: 'delete', EntityType: PreconditionTag, id: 't1', baseline: { label: 'L' } })
    ];

    const error = await rejectionOf(assertWorkingTreeWritePreconditions(executor, { expectedBranch: TOKEN, writes }));

    expect(readActiveBranchToken).toHaveBeenCalledTimes(1);
    expect(finds.map(find => [find.EntityType, find.options.limit])).toEqual([
      [PreconditionPost, 300],
      [PreconditionTag, 1]
    ]);
    expect((error as WorkingTreeRecordBaselineChangedError).conflicts.map(conflict => conflict.entityId)).toEqual([
      'p7',
      't1'
    ]);
  });
});

describe('captureWorkingTreeWriteBaseline', () => {
  it('交回落库值的深拷贝：之后实体或原值被改，基线不跟着变', () => {
    const origin = { id: 'p1', title: 'X', tags: ['a'] };
    const baseline = captureWorkingTreeWriteBaseline(origin);
    origin.title = '改了';
    origin.tags.push('b');
    expect(baseline).toEqual({ id: 'p1', title: 'X', tags: ['a'] });
  });
});
