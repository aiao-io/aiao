/**
 * 同步刚结算就又写入一条：待推数与待推清单必须跟上。
 *
 * @remarks
 * 待推数从前靠一条活的计数查询触发重算，而活查询按数值去重：推送让它 1 → 0、紧接着的写入让它 0 → 1，
 * 两次重查合到一起读到的都是 1，与推送之前发射过的相同，不发射，也就不重算。
 * 「推送完成」那次重算读到的 0 就一直留在界面上，推送按钮停在禁用。
 *
 * 这里用真实的 `AiaoRx` 与查询管线，只把存储换成内存里的变更表。
 */
import {
  type AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxSync,
  type CountOptions,
  EntityLocalCreatedEvent,
  EntityLocalUpdatedEvent,
  type EntityType,
  type FindOptions,
  type IRepository,
  isEntityMatchWhere,
  RepositorySyncCompleteEvent,
  type RuleGroup,
  type UUID
} from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestDBWithRemote, delay } from './fixtures/test-db-setup.js';
import { User } from './fixtures/test-entities.js';

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** 变更表里的一行 */
type ChangeRow = Pick<
  AiaoRxChange,
  'id' | 'branchId' | 'entity' | 'entityId' | 'namespace' | 'remoteId' | 'revertChangeId' | 'transactionId' | 'type'
> &
  Record<'createdAt' | 'updatedAt', Date> &
  Record<'inversePatch' | 'patch' | 'redoInvalidatedAt' | 'rejectedAt', object | null>;

const matching = (rows: readonly ChangeRow[], where: unknown): ChangeRow[] =>
  rows.filter(row => isEntityMatchWhere(row, where as RuleGroup<AiaoRxChange>));

/** 按条件数行；带 `groupBy` 时数的是事务 */
const countRows = (rows: readonly ChangeRow[], options: CountOptions<EntityType>): number => {
  const matched = matching(rows, options.where);
  return options.groupBy ? new Set(matched.map(row => row.transactionId)).size : matched.length;
};

class ChangeLog {
  readonly #rows: ChangeRow[] = [];
  readonly #sync = { namespace: 'public', entity: 'User', branchId: 'main', lastPushedChangeId: null as number | null };
  /** 变更表查询的结果在发起那一刻取定，等这个 Promise 才交出来 */
  gate: Promise<void> = Promise.resolve();

  constructor(readonly rx: AiaoRx) {}

  repositoryOf(EntityClass: EntityType, fallback: IRepository<EntityType>): IRepository<EntityType> {
    if (EntityClass === AiaoRxChange) return { ...fallback, find: this.#find, count: this.#count };
    if (EntityClass === AiaoRxSync) return { ...fallback, find: async () => [{ ...this.#sync }] };
    if (EntityClass === AiaoRxBranch) return { ...fallback, find: async () => [this.#branch()] };
    return fallback;
  }

  /** 本地写入提交之后：变更表多一行，再派变更元事件 */
  write(id: number): void {
    const at = new Date();
    const row: ChangeRow = {
      id,
      branchId: 'main',
      namespace: 'public',
      entity: 'User',
      entityId: `user-${id}` as UUID,
      type: 'INSERT',
      patch: { name: `user-${id}` },
      inversePatch: null,
      transactionId: null,
      remoteId: null,
      revertChangeId: null,
      redoInvalidatedAt: null,
      rejectedAt: null,
      createdAt: at,
      updatedAt: at
    };
    this.#rows.push(row);
    this.rx.dispatchEvent(new EntityLocalCreatedEvent([this.#eventOf(row, null)]));
  }

  /** 推送回执落库：写 `remoteId`、推进水位，派变更元事件与「推送完成」 */
  settlePush(id: number): void {
    const row = this.#rows.find(item => item.id === id)!;
    const before = { ...row };
    row.remoteId = 1000 + id;
    row.updatedAt = new Date();
    this.#sync.lastPushedChangeId = id;
    this.rx.dispatchEvent(new EntityLocalUpdatedEvent([this.#eventOf(row, before)]));
    this.rx.dispatchEvent(new RepositorySyncCompleteEvent('push', 'public', 'User', { pushed: 1 }));
  }

  /** 一轮什么都没拉到的拉取：只有「拉取完成」，变更表没有写入 */
  settleEmptyPull(): void {
    this.rx.dispatchEvent(new RepositorySyncCompleteEvent('pull', 'public', 'User', { pulled: 0 }));
  }

  readonly #count = async (options: CountOptions<EntityType>): Promise<number> => {
    const count = countRows(this.#rows, options);
    await this.gate;
    return count;
  };

  readonly #find = async (options: FindOptions<EntityType>): Promise<AiaoRxChange[]> => {
    const matched = matching(this.#rows, options.where).sort((a, b) => b.id - a.id);
    const changes = matched.map(row =>
      this.rx.entityManager.createEntityRef(AiaoRxChange, Object.assign(new AiaoRxChange(), row), {
        local: true,
        remote: false,
        modified: false
      })
    );
    await this.gate;
    return changes;
  };

  #branch(): AiaoRxBranch {
    const data = { id: 'main', activated: true, local: true, remote: false, parentId: null, fromChangeId: null };
    return this.rx.entityManager.createEntityRef(AiaoRxBranch, Object.assign(new AiaoRxBranch(), data), {
      local: true,
      remote: false,
      modified: false
    });
  }

  /** 两个后端派变更元事件时，`patch` 都是整行 */
  #eventOf(row: ChangeRow, before: ChangeRow | null) {
    return {
      type: before ? 'UPDATE' : 'INSERT',
      namespace: 'rx',
      entity: 'AiaoRxChange',
      id: row.id,
      patch: { ...row },
      inversePatch: before,
      recordAt: row.updatedAt
    } as never;
  }
}

const open = async () => {
  const { rx, localAdapter, cleanup } = await createTestDBWithRemote({ entities: [User] });
  cleanups.push(cleanup);
  const log = new ChangeLog(rx);
  const fallback = localAdapter.getRepository(User) as IRepository<EntityType>;
  localAdapter.getRepository.mockImplementation(EntityClass => log.repositoryOf(EntityClass, fallback));
  await rx.connect('sqlite');

  const seen = { count: -1, list: -1 };
  rx.versionManager.pushableCount$.subscribe(count => (seen.count = count));
  rx.versionManager.pushableHistories$.subscribe(histories => (seen.list = histories.length));
  const settled = (expected: number) =>
    vi.waitFor(() => expect(seen).toEqual({ count: expected, list: expected }), { timeout: 10_000 });
  return { log, settled };
};

/** 压住空闲回调：活查询按它分片处理实体事件，主线程一忙就会晚到 */
const holdIdleCallbacks = () => {
  const held: IdleRequestCallback[] = [];
  vi.stubGlobal('requestIdleCallback', (callback: IdleRequestCallback) => held.push(callback));
  return () => {
    vi.unstubAllGlobals();
    for (const callback of held.splice(0)) callback({ didTimeout: true, timeRemaining: () => 10 });
  };
};

describe('同步刚结算就又写入一条', () => {
  it('计数回到推送之前的数值：待推数与清单照样跟上', async () => {
    const { log, settled } = await open();
    log.write(1);
    await settled(1);

    const releaseIdle = holdIdleCallbacks();
    log.settlePush(1);
    await settled(0);
    log.write(2);
    releaseIdle();

    await settled(1);
  });

  it('「拉取完成」那次重算的查询还没回来：写入之后的重算不搭它的车', async () => {
    const { log, settled } = await open();
    log.write(1);
    await settled(1);

    let openGate: () => void = () => undefined;
    log.gate = new Promise(resolve => (openGate = resolve));
    const releaseIdle = holdIdleCallbacks();
    log.settleEmptyPull();
    await delay(50);
    log.write(2);
    await delay(50);
    openGate();
    await delay(50);
    releaseIdle();

    await settled(2);
  });
});
