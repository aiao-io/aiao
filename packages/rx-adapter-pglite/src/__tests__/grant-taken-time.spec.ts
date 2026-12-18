/**
 * @fileoverview US-041 — 授权快照的取得时间不借用 `updatedAt`（PGlite，AC#1～#5、#7）。
 *
 * SQLite 一族的同一组断言在 `rx-adapter-sqlite-core` 的 `shared-grant-taken-time.suite.ts`，两边结果一致（AC#6）。
 * 交错的刷新放在同一个实例、同一个本地库上：判先后的比较在落库的事务里、对着库里那一行做。
 */

import {
  AiaoRx,
  AiaoRxGrantState,
  Entity,
  EntityBase,
  PropertyType,
  SyncType,
  type AiaoRxGrant,
  type EntityType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../index.js';
import { generateDbName } from './test-utils.js';

const REMOTE = 'grant-taken-time-remote';

/** 授权快照那一行的主键（`RX_GRANT_STATE_ID`） */
const STATE_ID = 'current';

/** 一次授权请求的往返：落库的写入时刻因此明显晚于取得时间 */
const ROUND_TRIP_MS = 8;

/** 授权按规范化后的形状写（权限排序），读回的就是这个形状 */
const EDITOR: AiaoRxGrant[] = [{ scope: 'tenant:a', permissions: ['edit', 'read'] }];
const READER: AiaoRxGrant[] = [{ scope: 'tenant:a', permissions: ['read'] }];
const OUTSIDER: AiaoRxGrant[] = [{ scope: 'tenant:b', permissions: ['read'] }];

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/** 按调用顺序挂起的一次授权请求 */
interface PendingGrants {
  resolve(grants: readonly AiaoRxGrant[]): void;
}

/**
 * 报告授权的远端替身：默认隔一个往返交回 {@link FakeGrantsRemote.grants}；`hold()` 之后的请求挂起，由用例按序放行
 */
class FakeGrantsRemote {
  #holding = false;
  readonly name = REMOTE;
  grants: readonly AiaoRxGrant[] = EDITOR;
  readonly pending: PendingGrants[] = [];
  hold(): void {
    this.#holding = true;
  }

  async callerGrants(): Promise<readonly AiaoRxGrant[]> {
    if (!this.#holding) {
      await sleep(ROUND_TRIP_MS);
      return this.grants;
    }
    return new Promise(resolve => this.pending.push({ resolve }));
  }

  async disconnect(): Promise<void> {
    // 替身没有连接可断
  }
}

describe('授权快照的取得时间（US-041） [pglite]', () => {
  @Entity({
    name: 'GrantTimeItem',
    properties: [
      { name: 'title', type: PropertyType.string },
      { name: 'tenantId', type: PropertyType.string }
    ],
    access: { scope: { property: 'tenantId', prefix: 'tenant:' } },
    permissions: { update: { requires: 'edit' } }
  })
  class GrantTimeItem extends EntityBase {
    declare title: string;
    declare tenantId: string;
  }

  const opened: AiaoRx[] = [];

  afterEach(async () => {
    await Promise.all(opened.splice(0).map(rx => rx.disconnectAll()));
  });

  const open = async (remote: boolean): Promise<{ db: AiaoRxAdapterPGlite; remote: FakeGrantsRemote }> => {
    const fake = new FakeGrantsRemote();
    const rx = new AiaoRx({
      dbName: generateDbName(),
      context: { userId: 'test-user' },
      entities: [GrantTimeItem],
      sync: { local: { adapter: 'pglite' }, ...(remote ? { remote: { adapter: REMOTE } } : {}), type: SyncType.None }
    });
    rx.adapter('pglite', database => new AiaoRxAdapterPGlite(database, {}));
    rx.adapter(REMOTE, () => fake as never);
    rx.use(aiaoRxPluginHistory);
    opened.push(rx);
    return { db: (await rx.connect('pglite')) as AiaoRxAdapterPGlite, remote: fake };
  };

  /** 关库重开同一个库：不连远端，快照只能从库里读回 */
  const reopen = async (rx: AiaoRx): Promise<void> => {
    await rx.disconnectAll();
    await rx.connect('pglite');
  };

  const takenAtOf = (rx: AiaoRx): number | undefined => rx.grants.snapshot.updatedAt?.getTime();

  const storedRow = async (db: AiaoRxAdapterPGlite): Promise<AiaoRxGrantState | undefined> => {
    const [row] = await db.transaction(executor =>
      executor.getRepository(AiaoRxGrantState).find({
        where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: STATE_ID }] },
        limit: 1
      })
    );
    return row;
  };

  /** 起一次刷新，等它的远端请求真正发出去（取得时间已取）；包一层，免得 async 把这次刷新拍平成等它写完 */
  const startRefresh = async (rx: AiaoRx, remote: FakeGrantsRemote): Promise<{ done: Promise<void> }> => {
    const before = remote.pending.length;
    const done = rx.grants.refresh();
    await vi.waitFor(() => expect(remote.pending.length).toBe(before + 1));
    return { done };
  };

  it('AC#1 刷新改写过那一行：离线重开读回的取得时间与关库前内存里的逐毫秒相同', async () => {
    const { db, remote } = await open(true);
    await db.rx.grants.refresh();
    remote.grants = READER;
    await db.rx.grants.refresh();
    const before = db.rx.grants.snapshot;
    const rx = db.rx;

    await reopen(rx);

    expect(takenAtOf(rx)).toBe(before.updatedAt?.getTime());
    expect(rx.grants.snapshot.source).toBe('remote');
    expect(rx.grants.snapshot.grants).toEqual(before.grants);
  });

  it('AC#2 应用设入的快照改写过一次：关库重开读回的取得时间不变', async () => {
    const { db } = await open(false);
    await db.rx.grants.set(EDITOR);
    await sleep(ROUND_TRIP_MS);
    await db.rx.grants.set(READER);
    const before = db.rx.grants.snapshot;
    const rx = db.rx;

    await reopen(rx);

    expect(takenAtOf(rx)).toBe(before.updatedAt?.getTime());
    expect(rx.grants.snapshot.source).toBe('app');
    expect(rx.grants.snapshot.grants).toEqual(before.grants);
  });

  it('AC#3 A 先开始、B 在 A 的请求途中开始、A 先写完：B 写完之后库里与内存都是 B 的授权', async () => {
    const { db, remote } = await open(true);
    await db.rx.grants.refresh();
    remote.hold();
    const a = await startRefresh(db.rx, remote);
    await sleep(ROUND_TRIP_MS);
    const b = await startRefresh(db.rx, remote);
    await sleep(ROUND_TRIP_MS);
    remote.pending[0].resolve(READER);
    await a.done;
    await sleep(ROUND_TRIP_MS);
    remote.pending[1].resolve(OUTSIDER);
    await b.done;

    expect(db.rx.grants.snapshot.grants).toEqual(OUTSIDER);
    expect((await storedRow(db))?.grants).toEqual(OUTSIDER);
    const rx = db.rx;
    await reopen(rx);
    expect(rx.grants.snapshot.grants).toEqual(OUTSIDER);
  });

  it('AC#4 B 先开始、A 后开始：无论谁先写完，后开始的 A 胜出', async () => {
    const { db, remote } = await open(true);
    await db.rx.grants.refresh();
    remote.hold();
    const first = await startRefresh(db.rx, remote);
    const second = await startRefresh(db.rx, remote);
    remote.pending[1].resolve(READER);
    await second.done;
    remote.pending[0].resolve(OUTSIDER);
    await first.done;
    expect(db.rx.grants.snapshot.grants).toEqual(READER);
    expect((await storedRow(db))?.grants).toEqual(READER);

    const third = await startRefresh(db.rx, remote);
    const fourth = await startRefresh(db.rx, remote);
    remote.pending[2].resolve(OUTSIDER);
    await third.done;
    await sleep(ROUND_TRIP_MS);
    remote.pending[3].resolve(EDITOR);
    await fourth.done;
    expect(db.rx.grants.snapshot.grants).toEqual(EDITOR);
    expect((await storedRow(db))?.grants).toEqual(EDITOR);
  });

  it('AC#5 旧版本改写过的那一行照常读回；之后刷新一次，读回的取得时间符合 AC#1', async () => {
    const { db, remote } = await open(true);
    await db.rx.grants.refresh();
    // 旧版本的改写：UPDATE 那一行，存下的是写入时刻
    await db.transaction(async executor => {
      const repository = executor.getRepository(AiaoRxGrantState);
      const [row] = await repository.find({
        where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: STATE_ID }] },
        limit: 1
      });
      await repository.update(row, { source: 'remote', grants: READER, updatedAt: new Date() });
    });
    const legacy = await storedRow(db);
    const rx = db.rx;

    await reopen(rx);
    expect(rx.grants.snapshot.status).toBe('known');
    expect(rx.grants.snapshot.grants).toEqual(READER);
    expect(takenAtOf(rx)).toBe(legacy?.updatedAt.getTime());
    expect(rx.grants.snapshot.has('tenant:a', 'edit')).toBe(false);

    remote.grants = EDITOR;
    await rx.grants.refresh();
    const refreshed = rx.grants.snapshot;
    await reopen(rx);
    expect(takenAtOf(rx)).toBe(refreshed.updatedAt?.getTime());
    expect(rx.grants.snapshot.has('tenant:a', 'edit')).toBe(true);
  });

  it('AC#7 新建一行时显式给 updatedAt：落库与读回都是给定的值', async () => {
    const { db } = await open(false);
    const given = new Date(Date.UTC(2020, 0, 2, 3, 4, 5, 678));
    const created = Object.assign(db.rx.entityManager.instantiate(AiaoRxGrantState), {
      id: STATE_ID,
      source: 'app',
      grants: EDITOR,
      updatedAt: given
    });
    await db.transaction(executor => executor.getRepository(AiaoRxGrantState).create(created));
    expect((await storedRow(db))?.updatedAt.getTime()).toBe(given.getTime());

    const item = Object.assign(db.rx.entityManager.instantiate(GrantTimeItem), {
      title: 'given',
      tenantId: 'a',
      updatedAt: given
    });
    await db.mutations({
      create: new Map<EntityType, Set<EntityBase>>([[GrantTimeItem, new Set([item])]]),
      update: new Map(),
      remove: new Map()
    });
    const [stored] = await db.transaction(executor =>
      executor.getRepository(GrantTimeItem).find({
        where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: item.id }] },
        limit: 1
      })
    );
    expect(new Date(stored.updatedAt).getTime()).toBe(given.getTime());
  });
});
