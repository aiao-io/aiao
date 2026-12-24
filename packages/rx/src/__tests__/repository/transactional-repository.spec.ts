import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { PropertyType } from '../../entity/metadata-options.interface.js';
import { transactionalRepository } from '../../repository/transactional-repository.js';
import { AiaoRxBranch } from '../../system/branch.js';
import { WorktreeTableSet, WorktreeTableSetMismatchError } from '../../system/worktree-table-set.js';
import { createMockAdapter, createTestDB } from '../fixtures/test-db-setup.js';

@Entity({ name: 'TransactionalNote', properties: [{ name: 'title', type: PropertyType.string }] })
class TransactionalNote extends EntityBase {
  declare title: string;
}

const shadow = WorktreeTableSet.of('wt_txrepo', [TransactionalNote]);

describe('公开仓库的事务边界', () => {
  let context: Awaited<ReturnType<typeof createTestDB>>;

  beforeEach(async () => {
    context = await createTestDB({ entities: [TransactionalNote] });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await context.cleanup();
  });

  it.each(['create', 'update', 'remove'] as const)('%s 在排队之后检查来源，旧实体不进入执行器仓库', async operation => {
    const { rx, adapter } = context;
    const entity = new TransactionalNote({ title: 'main' });
    const scoped = adapter.stubEntityRepository(TransactionalNote);
    const repository = transactionalRepository(adapter, TransactionalNote, { ...scoped });
    const release = Promise.withResolvers<void>();
    const execute = adapter.transaction.getMockImplementation()!;
    adapter.transaction.mockImplementation(async (...args) => {
      await release.promise;
      return execute(...args);
    });

    const writing =
      operation === 'update' ? repository.update(entity, { title: 'edit' }) : repository[operation](entity);
    vi.spyOn(rx, 'worktreeTableSet', 'get').mockReturnValue(shadow);
    release.resolve();

    await expect(writing).rejects.toBeInstanceOf(WorktreeTableSetMismatchError);
    expect(scoped[operation]).not.toHaveBeenCalled();
  });

  it('读方法走只读事务，写方法走写事务', async () => {
    const { adapter } = context;
    const entity = new TransactionalNote({ title: 'main' });
    const scoped = Object.assign(adapter.stubEntityRepository(TransactionalNote), {
      get: vi.fn(async () => entity),
      findByRowIds: vi.fn(async () => [entity]),
      findDescendants: vi.fn(async () => [entity]),
      countDescendants: vi.fn(async () => 1),
      findAncestors: vi.fn(async () => [entity]),
      countAncestors: vi.fn(async () => 1)
    });
    const repository = transactionalRepository(adapter, TransactionalNote, { ...scoped });
    const reads = vi.spyOn(adapter, 'runInReadTransaction');
    const writes = vi.spyOn(adapter, 'runInTransaction');
    const all = { where: { combinator: 'and' as const, rules: [] } };

    await repository.get();
    await repository.find(all);
    await repository.count(all);
    await repository.findByRowIds();
    await repository.findDescendants();
    await repository.countDescendants();
    await repository.findAncestors();
    await repository.countAncestors();
    expect(reads).toHaveBeenCalledTimes(8);
    // 默认实现等同于不记日志的 runInTransaction：没有读写之分的适配器行为不变
    expect(writes.mock.calls.map(([, transactionLog]) => transactionLog)).toEqual(Array(8).fill(false));

    reads.mockClear();
    writes.mockClear();
    await repository.create(entity);
    await repository.update(entity, { title: 'edit' });
    await repository.remove(entity);
    expect(reads).not.toHaveBeenCalled();
    expect(writes).toHaveBeenCalledTimes(3);
  });

  it('读取、树查询与行号查询在事务里生成结果，并等待回填完成', async () => {
    const { adapter } = context;
    const entity = new TransactionalNote({ title: 'shadow' });
    const entered = Promise.withResolvers<void>();
    const hydrated = Promise.withResolvers<void>();
    const scoped = Object.assign(adapter.stubEntityRepository(TransactionalNote), {
      findByRowIds: vi.fn(async () => [entity]),
      findAncestors: vi.fn(async () => [entity]),
      metadata: { name: 'TransactionalNote' },
      getEntityRef: () => entity
    });
    vi.mocked(scoped.find).mockImplementation(async () => {
      entered.resolve();
      await hydrated.promise;
      return [entity];
    });
    const repository = transactionalRepository(adapter, TransactionalNote, { ...scoped });
    let settled = false;
    const reading = repository.find({ where: { combinator: 'and', rules: [] } }).then(rows => {
      settled = true;
      return rows;
    });
    await entered.promise;
    expect(settled).toBe(false);
    hydrated.resolve();

    expect(await reading).toEqual([entity]);
    expect(await repository.findByRowIds()).toEqual([entity]);
    expect(await repository.findAncestors()).toEqual([entity]);
    const transactions = adapter.transaction.mock.calls.length;
    expect(repository.getEntityRef()).toBe(entity);
    expect(repository.metadata).toBe(scoped.metadata);
    expect(adapter.transaction.mock.calls).toHaveLength(transactions);
  });

  it('另一个适配器关闭失败时，仍等本地连接结束再复位挂载', async () => {
    const { rx, adapter } = context;
    await rx.connect('sqlite');
    adapter.stubEntityRepository(AiaoRxBranch, [rx.entityManager.instantiate(AiaoRxBranch, { id: 'held' })]);
    await rx.mountWorktreeTableSet(shadow);
    const failing = createMockAdapter(rx);
    failing.disconnect.mockRejectedValue(new Error('remote close failed'));
    rx.adapter('other', () => failing);
    await rx.getAdapter('other');
    let duringClose: WorktreeTableSet | undefined;
    adapter.disconnect.mockImplementation(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      duringClose = rx.worktreeTableSet;
    });

    await expect(rx.disconnectAll()).rejects.toThrow('remote close failed');
    expect(duringClose).toBe(shadow);
    expect(rx.worktreeTableSet).toBe(WorktreeTableSet.MAIN);
  });
});
