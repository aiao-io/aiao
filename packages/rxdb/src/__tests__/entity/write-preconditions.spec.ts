/**
 * @fileoverview 公开写入口把写入前置条件交给能力插件（US-333）。
 *
 * @remarks
 * 判据在 `@aiao/rxdb-plugin-working-tree`，六个后端的确定时序用例在它的 conformance 套件里。这里只钉核心这一侧的四件事：
 *
 * 1. **不表态时零差异（AC#10）**：`undefined` 与 `{}` 都不开新事务、不调钩子，写照旧走主端仓库。
 * 2. **表了态就在业务写的同一个事务里、业务写之前核对**：钩子拿到的 executor 正是随后写入的那一个；钩子抛出，写一次都不发生。
 * 3. **交给钩子的行在开事务之前算好**：更新是提交的 patch、删除为空，基线按实例取。
 * 4. **没启用提交能力、或主端不在本地时明确拒绝**：放行等于假装核对过。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkingTreeCaptureHook } from '../../capture/capture-interceptor.js';
import type { WorkingTreeWritePreconditionCheck } from '../../capture/write-preconditions.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { ENTITY_STATIC_TYPES, type EntityType, type UUID } from '../../entity/entity.interface.js';
import { getEntityMutations } from '../../entity/entity.utils.js';
import { PropertyType } from '../../entity/metadata-options.interface.js';
import type { IRepository } from '../../repository/repository.interface.js';
import { uuid } from '../../rxdb-utils.js';
import type { RxDB } from '../../RxDB.js';
import { RxDBError } from '../../RxDBError.js';
import type { TransactionExecutor } from '../../transaction/transaction-executor.interface.js';
import { createTestDB, type MockLocalAdapter } from '../fixtures/test-db-setup.js';

@Entity({
  name: 'PreconditionNote',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'body', type: PropertyType.string, nullable: true }
  ]
})
class PreconditionNote extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  title!: string;
  body!: string | null;
}

const ENTITIES: EntityType[] = [PreconditionNote];
const EXPECTED = { branchId: 'main', activationRevision: 3 };

interface Context {
  rxdb: RxDB;
  adapter: MockLocalAdapter;
  repository: IRepository<EntityType>;
  cleanup: () => Promise<void>;
}

/** 钩子替身：记下每次核对拿到的 executor 与入参，按需抛错 */
const fakeHook = (reject?: Error) => {
  const calls: { executor: TransactionExecutor; check: WorkingTreeWritePreconditionCheck }[] = [];
  const hook = {
    assertWritePreconditions: vi.fn(async (executor: TransactionExecutor, check: WorkingTreeWritePreconditionCheck) => {
      calls.push({ executor, check });
      if (reject) throw reject;
    })
  } as unknown as WorkingTreeCaptureHook;
  return { hook, calls };
};

const stored = (ctx: Context, title = 'stored'): PreconditionNote =>
  ctx.rxdb.entityManager.createEntityRef(PreconditionNote, { id: uuid(), title, body: null } as never, {
    local: true,
    modified: false
  }) as PreconditionNote;

const rejectionOf = (write: Promise<unknown>): Promise<unknown> =>
  write.then(
    () => {
      throw new Error('写入应被拒绝，却成功了');
    },
    (error: unknown) => error
  );

describe('写入前置条件：核心写入口（US-333）', () => {
  let ctx: Context;

  beforeEach(async () => {
    const { rxdb, adapter, cleanup } = await createTestDB({ entities: ENTITIES });
    const repository = adapter.stubEntityRepository(PreconditionNote);
    ctx = { rxdb, adapter, repository, cleanup };
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.cleanup();
  });

  const installHook = (hook: WorkingTreeCaptureHook): void => {
    vi.spyOn(ctx.rxdb, 'workingTreeCaptureHook', 'get').mockReturnValue(hook);
  };

  describe('AC#10 不表态时与今天逐字节一致', () => {
    it.each([
      ['省略', undefined],
      ['空对象', {}],
      ['空的基线表', { baselines: new Map() }]
    ])('%s：不开新事务、不调钩子，更新照旧走主端仓库', async (_label, preconditions) => {
      const { hook, calls } = fakeHook();
      installHook(hook);
      const note = stored(ctx);
      note.title = 'changed';

      await ctx.rxdb.entityManager.save(note, preconditions);

      expect(calls).toHaveLength(0);
      expect(ctx.adapter.transaction).not.toHaveBeenCalled();
      expect(ctx.repository.update).toHaveBeenCalledTimes(1);
    });

    it('批量写不表态：走适配器自己的 mutations()，不开新事务', async () => {
      const { hook, calls } = fakeHook();
      installHook(hook);
      const note = stored(ctx);
      note.title = 'changed';

      await ctx.rxdb.entityManager.saveMany([note]);

      expect(calls).toHaveLength(0);
      expect(ctx.adapter.transaction).not.toHaveBeenCalled();
      expect(ctx.adapter.mutations).toHaveBeenCalledTimes(1);
    });
  });

  describe('表了态：同一个事务、业务写之前核对', () => {
    it('更新：钩子拿到的是提交的 patch 与按实例取的基线，executor 正是随后写入的那一个', async () => {
      const { hook, calls } = fakeHook();
      installHook(hook);
      const note = stored(ctx, 'X');
      const baseline = { id: note.id, title: 'X', body: null };
      note.title = 'Y';
      let checkedBeforeWrite = false;
      vi.mocked(ctx.repository.update).mockImplementation(async entity => {
        checkedBeforeWrite = calls.length === 1;
        return entity;
      });

      await ctx.rxdb.entityManager.save(note, { expectedBranch: EXPECTED, baselines: new Map([[note, baseline]]) });

      expect(ctx.adapter.transaction).toHaveBeenCalledTimes(1);
      expect(checkedBeforeWrite, '核对没有排在业务写之前').toBe(true);
      expect(calls[0].check.expectedBranch).toEqual(EXPECTED);
      expect(calls[0].check.writes).toEqual([
        expect.objectContaining({ operation: 'update', entity: note, id: note.id, values: { title: 'Y' }, baseline })
      ]);
    });

    it.each(['create', 'delete'] as const)('%s：钩子抛出时一条写都没发', async operation => {
      const rejection = new Error('预期分支不符');
      const { hook, calls } = fakeHook(rejection);
      installHook(hook);
      const write =
        operation === 'create' ?
          ctx.rxdb.entityManager.save(
            ctx.rxdb.entityManager.instantiate(PreconditionNote, { title: 'n', body: null }),
            {
              expectedBranch: EXPECTED
            }
          )
        : ctx.rxdb.entityManager.remove(stored(ctx), { expectedBranch: EXPECTED });

      expect(await rejectionOf(write)).toBe(rejection);
      expect(calls[0].check.writes[0].operation).toBe(operation);
      expect(ctx.repository.create).not.toHaveBeenCalled();
      expect(ctx.repository.remove).not.toHaveBeenCalled();
    });

    it('批量写：整批一次核对，行按创建、更新、删除排；钩子抛出时 executor.mutations 一次都没调', async () => {
      const rejection = new Error('基线已变');
      const { hook, calls } = fakeHook(rejection);
      installHook(hook);
      const created = ctx.rxdb.entityManager.instantiate(PreconditionNote, { title: 'new', body: null });
      const updated = stored(ctx, 'old');
      updated.title = 'edited';
      const removed = stored(ctx, 'gone');
      const options = getEntityMutations({ needSaveEntities: [updated, created], needRemoveEntities: [removed] });

      const error = await rejectionOf(
        ctx.rxdb.entityManager.mutations(options, {
          expectedBranch: EXPECTED,
          baselines: new Map([[updated, { title: 'old' }]])
        })
      );

      expect(error).toBe(rejection);
      expect(calls).toHaveLength(1);
      expect(calls[0].check.writes.map(write => [write.operation, write.entity])).toEqual([
        ['create', created],
        ['update', updated],
        ['delete', removed]
      ]);
      expect(calls[0].check.writes[1]).toMatchObject({ values: { title: 'edited' }, baseline: { title: 'old' } });
      expect(calls[0].check.writes[2].baseline).toBeUndefined();
      expect(ctx.adapter.mutations).not.toHaveBeenCalled();
    });
  });

  describe('无从核对时明确拒绝', () => {
    it('没启用提交能力：带前置条件的写被拒，一条都没写', async () => {
      const note = stored(ctx);
      note.title = 'changed';

      const error = await rejectionOf(ctx.rxdb.entityManager.save(note, { expectedBranch: EXPECTED }));

      expect(error).toBeInstanceOf(RxDBError);
      expect((error as Error).message).toContain('启用提交能力');
      expect(ctx.repository.update).not.toHaveBeenCalled();
    });
  });
});
