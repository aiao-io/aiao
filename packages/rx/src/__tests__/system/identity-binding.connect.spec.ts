/**
 * @fileoverview 身份绑定守卫在真实 `connect()` 路径上的行为（US-035）。
 *
 * @remarks
 * 纯函数面见 `identity-binding.spec.ts`。这里只回答「守卫确实挂在引导里、排在一切写入之前」：
 *
 * - 内存替身适配器**会持久化**：`createTables` 写进去的迁移行、`create` 追加的迁移行，下一次打开都读得到。
 *   这样「关闭后再次打开同一个库」是真的走了一遍既有库的引导，而不是手工喂一份行名；
 * - 守卫拒绝时，建表、写迁移行一次都不能发生（本地数据不动）；
 * - 没声明身份时与没有这个功能之前逐字一致，不读也不写任何身份行。
 */

import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { AiaoRxError } from '../../AiaoRxError.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import type { EntityType } from '../../entity/entity.interface.js';
import { PropertyType, SyncType } from '../../entity/metadata-options.interface.js';
import type { IRepository } from '../../repository/repository.interface.js';
import { AiaoRxAdapterLocalBase, type IAiaoRxAdapter } from '../../rx-adapter.js';
import {
  AiaoRxIdentityMismatchError,
  getAiaoRxIdentityKey,
  identityWatermarkName,
  RX_ANONYMOUS_SUBJECT,
  RX_IDENTITY_CLAIM_NAME,
  RX_IDENTITY_WATERMARK_PREFIX,
  type AiaoRxIdentity
} from '../../system/identity-binding.js';
import { AiaoRxMigration } from '../../system/migration.js';
import { fakeTableRef } from '../fixtures/fake-table-ref.js';

/** 上一个身份留在库里的业务行：被拒之后绝不能经任何仓储读出来 */
const LEFTOVER_ROW = { id: 'row-left-by-the-previous-identity', title: 'secret' };

@Entity({ name: 'IdentityProbe', properties: [{ name: 'title', type: PropertyType.string }] })
class IdentityProbe extends EntityBase {
  title!: string;
}

const SCOPE = 'https://project-a.supabase.co';
const USER_A = '00000000-0000-4000-8000-0000000000a1';
const USER_B = '00000000-0000-4000-8000-0000000000b2';

const identityOf = (subject: string): AiaoRxIdentity => ({ scope: SCOPE, subject });
const nameOf = (subject: string): string => identityWatermarkName(getAiaoRxIdentityKey(identityOf(subject)));

/** npm 上 0.0.29 给 {@link USER_A}、{@link USER_B} 写下的绑定行（行名前缀已由适配器换成现名），写死的真实值 */
const LEGACY_ROW_A = '__rx_identity__:41385d3f0508c41725702dbfd21e08cd2447086ae7ccfec97fb458be78486db6';
const LEGACY_ROW_B = '__rx_identity__:c50024a6042d316ceeedaac0c2087f7f27bfeea50265cd408c93ed0363e73f30';
/** 0.0.30 起给 {@link USER_A} 写下的绑定行，写死的真实值 */
const CURRENT_ROW_A = '__rx_identity__:d2ca0db4dc4d48b9eb4f4cc47f89006803e3fc076cf44ae49ebd1b7201d8f9a2';

/**
 * 会持久化迁移表的本地适配器替身。
 *
 * @remarks
 * 同一个实例在多次 `connect()` 之间共用 {@link MemoryLocalAdapter.names}，就是「同一个物理库」。
 * 其余仓库一律空：本文件只关心 `rx_migration`。
 */
class MemoryLocalAdapter implements IAiaoRxAdapter {
  /** 事务按到达顺序逐个执行，与真实适配器的写锁一致 */
  #lastTransaction: Promise<unknown> = Promise.resolve();
  /** 当前事务各笔写入的撤销动作 */
  #undo: (() => void)[] = [];

  readonly name = 'identity-binding-memory';
  readonly names: string[] = [];
  /** 迁移表是否已经建过：`isTableExisted(AiaoRxMigration)` 的答案 */
  tablesCreated = false;
  createTablesCalls = 0;
  /** 探针实体的仓储被读了几次：被拒之后仓储一次都不该碰到适配器 */
  probeFinds = 0;
  /** `create()` 追加进迁移表的行名（不含 `createTables` 随建表写下的） */
  readonly appended: string[] = [];
  /**
   * 写某个迁移行之前调用：模拟另一个标签页在本实例读完之后抢先提交了别的行。
   * 迁移表的行名有唯一索引，重名的写入按 `23505` 失败，与真实适配器一致。
   */
  beforeCreate: ((name: string) => void) | undefined;
  /** 迁移行删除落下之后调用：抛错即模拟「改了一半、提交之前失败」 */
  afterRemove: ((name: string) => void) | undefined;

  constructor(initialNames: readonly string[] = []) {
    if (initialNames.length > 0) {
      this.names.push(...initialNames);
      this.tablesCreated = true;
    }
  }

  migrateSystemSchema(): Promise<void> {
    return Promise.resolve();
  }

  completeBootstrap(): void {
    // no-op
  }

  /** 取基类的默认实现：分步跑迁移、补缺表 */
  upgradeEntityTables(...args: Parameters<AiaoRxAdapterLocalBase['upgradeEntityTables']>): Promise<void> {
    return AiaoRxAdapterLocalBase.prototype.upgradeEntityTables.apply(this as unknown as AiaoRxAdapterLocalBase, args);
  }

  async connect(): Promise<IAiaoRxAdapter> {
    return this;
  }

  async disconnect(): Promise<void> {
    // no-op
  }

  async version(): Promise<string> {
    return '1.0.0';
  }

  getRepository<T extends EntityType, RT extends IRepository<T> = IRepository<T>>(EntityType: T): RT {
    return this.#repositoryFor<T>(EntityType) as RT;
  }

  async saveMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    return entities;
  }

  async removeMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    return entities;
  }

  async mutations<T extends EntityType>(): Promise<InstanceType<T>[]> {
    return [];
  }

  async isTableExisted(): Promise<boolean> {
    return this.tablesCreated;
  }

  async createTables(_types: EntityType[], entities: InstanceType<EntityType>[] = []): Promise<boolean> {
    this.createTablesCalls += 1;
    this.tablesCreated = true;
    for (const entity of entities) {
      if (entity instanceof AiaoRxMigration) this.names.push(entity.name);
    }
    return true;
  }

  async transaction<T extends () => Promise<unknown>>(fun: T): Promise<Awaited<ReturnType<T>>> {
    return (await fun()) as Awaited<ReturnType<T>>;
  }

  async bootstrapTransaction<T extends (executor: unknown) => Promise<unknown>>(
    fun: T
  ): Promise<Awaited<ReturnType<T>>> {
    const executor = {
      id: 'identity-binding-bootstrap',
      state: 'active',
      query: async () => ({ rowsAffected: 0, rows: [], columns: [] }),
      tableRef: fakeTableRef,
      mutations: async () => [],
      getRepository: (EntityType: unknown) => this.#repositoryFor(EntityType),
      saveMany: async (entities: InstanceType<EntityType>[]) => entities,
      removeMany: async (entities: InstanceType<EntityType>[]) => entities,
      mergeChanges: async () => undefined,
      run: (inner: (nested: unknown) => Promise<unknown>) => inner(executor)
    };
    const run = this.#lastTransaction.then(() => this.#runAtomically(() => fun(executor)));
    this.#lastTransaction = run.catch(() => undefined);
    return (await run) as Awaited<ReturnType<T>>;
  }

  /** 事务体抛错就撤销它自己的写入；{@link beforeCreate} 里模拟的对端提交不在本事务里，留着 */
  async #runAtomically<R>(body: () => Promise<R>): Promise<R> {
    this.#undo = [];
    try {
      return await body();
    } catch (error) {
      for (const undo of this.#undo.reverse()) undo();
      throw error;
    }
  }

  #repositoryFor<T extends EntityType>(EntityType: unknown): IRepository<T> {
    if (EntityType === AiaoRxMigration) {
      return {
        find: async () => this.names.map(name => ({ name })) as InstanceType<T>[],
        count: async () => this.names.length,
        create: async entity => {
          const name = (entity as unknown as AiaoRxMigration).name;
          this.beforeCreate?.(name);
          if (this.names.includes(name)) {
            throw Object.assign(new Error(`UNIQUE constraint failed: rx_migration.name (${name})`), {
              code: '23505'
            });
          }
          this.appended.push(name);
          this.names.push(name);
          this.#undo.push(() => this.names.splice(this.names.lastIndexOf(name), 1));
          return entity;
        },
        // 迁移行的 `name` 只读，真实适配器会以空补丁拒绝
        update: async () => Promise.reject(new Error('rx_migration rows are immutable')),
        remove: async entity => {
          const { name } = entity as unknown as AiaoRxMigration;
          const index = this.names.indexOf(name);
          this.names.splice(index, 1);
          this.#undo.push(() => this.names.splice(index, 0, name));
          this.afterRemove?.(name);
          return entity;
        }
      };
    }
    return {
      find: async () => {
        if (EntityType !== IdentityProbe) return [];
        this.probeFinds += 1;
        return [LEFTOVER_ROW as InstanceType<T>];
      },
      count: async () => 0,
      create: async entity => entity,
      update: async entity => entity,
      remove: async entity => entity
    };
  }
}

const databases = new Set<AiaoRx>();
let databaseIndex = 0;

const open = (adapter: MemoryLocalAdapter, identity?: AiaoRxIdentity, entities: EntityType[] = []): AiaoRx => {
  databaseIndex += 1;
  const database = new AiaoRx({
    dbName: `identity-binding-${databaseIndex}`,
    entities,
    sync: { local: { adapter: adapter.name }, type: SyncType.None },
    ...(identity ? { identity } : {})
  });
  database.adapter(adapter.name, () => adapter);
  databases.add(database);
  return database;
};

const identityRows = (names: readonly string[]): string[] =>
  names.filter(name => name.startsWith(RX_IDENTITY_WATERMARK_PREFIX));

afterEach(async () => {
  await Promise.all(Array.from(databases, database => database.disconnectAll()));
  databases.clear();
});

describe('新库：建库时记下身份', () => {
  it('绑定行随建表同一批写入，而不是建好之后另写', async () => {
    const adapter = new MemoryLocalAdapter();
    await open(adapter, identityOf(USER_A)).connect(adapter.name);

    expect(adapter.createTablesCalls).toBe(1);
    expect(identityRows(adapter.names)).toEqual([nameOf(USER_A)]);
    // 随建表写下的行不经 create()：绑定行没有「建好之后另写」的那一步
    expect(adapter.appended).toEqual([]);
  });

  it('不声明身份：不写任何身份行', async () => {
    const adapter = new MemoryLocalAdapter();
    await open(adapter).connect(adapter.name);

    expect(identityRows(adapter.names)).toEqual([]);
  });
});

describe('既有库：同一个身份再次打开', () => {
  it('关闭后以同一个身份再打开：正常连接，不再写绑定行', async () => {
    const adapter = new MemoryLocalAdapter();
    const first = open(adapter, identityOf(USER_A));
    await first.connect(adapter.name);
    await first.disconnectAll();
    const rowsAfterFirstOpen = [...adapter.names];

    await expect(open(adapter, identityOf(USER_A)).connect(adapter.name)).resolves.toBe(adapter);

    expect(adapter.names).toEqual(rowsAfterFirstOpen);
    expect(identityRows(adapter.names)).toHaveLength(1);
  });
});

describe('既有库：换了身份', () => {
  it('库已绑定 A，以 B 打开：拒绝连接，建表与写迁移行一次都不发生', async () => {
    const adapter = new MemoryLocalAdapter(['0001-init', nameOf(USER_A)]);
    const database = open(adapter, identityOf(USER_B));

    const error = await database.connect(adapter.name).catch((rejection: unknown) => rejection);

    expect(error).toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(error).toMatchObject({
      source: 'database',
      clientKey: getAiaoRxIdentityKey(identityOf(USER_B)),
      foundKeys: [getAiaoRxIdentityKey(identityOf(USER_A))]
    });
    expect(adapter.createTablesCalls).toBe(0);
    expect(adapter.appended).toEqual([]);
    expect(adapter.names).toEqual(['0001-init', nameOf(USER_A)]);
    expect(database.localAdapterIfConnected).toBeUndefined();
  });

  // AC#4 的后半句：连接被拒不只是抛了个错，仓储也读不到上一个身份留下的行。
  it('被拒之后查询任意仓储：读不到上一个身份留下的行', async () => {
    const adapter = new MemoryLocalAdapter([nameOf(USER_A)]);
    const database = open(adapter, identityOf(USER_B), [IdentityProbe]);
    await expect(database.connect(adapter.name)).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);

    const find = firstValueFrom(
      database.entityManager.getRepository(IdentityProbe).find({ where: { combinator: 'and', rules: [] } })
    ).then(
      rows => ({ rows }),
      (error: unknown) => ({ error })
    );
    const outcome = await Promise.race([
      find,
      new Promise<'still-waiting'>(resolve => setTimeout(() => resolve('still-waiting'), 100))
    ]);

    expect(outcome).not.toHaveProperty('rows');
    expect(adapter.probeFinds).toBe(0);
  });

  it('对照：同一个身份打开，同一个仓储的读会到达适配器（上一条不是读不到而已）', async () => {
    const adapter = new MemoryLocalAdapter([nameOf(USER_A)]);
    const database = open(adapter, identityOf(USER_A), [IdentityProbe]);
    await database.connect(adapter.name);

    // 替身返回的是普通对象，仓储装不成实体；这里只关心读有没有到达适配器
    await firstValueFrom(
      database.entityManager.getRepository(IdentityProbe).find({ where: { combinator: 'and', rules: [] } })
    ).catch(() => undefined);

    expect(adapter.probeFinds).toBeGreaterThan(0);
  });

  it('被拒之后不会因为重试而放行：再连一次仍然拒绝', async () => {
    const adapter = new MemoryLocalAdapter([nameOf(USER_A)]);
    const database = open(adapter, identityOf(USER_B));

    await expect(database.connect(adapter.name)).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
    await expect(database.connect(adapter.name)).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(adapter.appended).toEqual([]);
  });

  it('库已绑定 anon，登录后仍用这个库：同样拒绝', async () => {
    const adapter = new MemoryLocalAdapter([nameOf(RX_ANONYMOUS_SUBJECT)]);

    await expect(open(adapter, identityOf(USER_A)).connect(adapter.name)).rejects.toBeInstanceOf(
      AiaoRxIdentityMismatchError
    );
    expect(adapter.appended).toEqual([]);
  });

  it('同一个用户在另一个后端：也是另一个身份，拒绝', async () => {
    const adapter = new MemoryLocalAdapter([nameOf(USER_A)]);
    const otherBackend: AiaoRxIdentity = { scope: 'https://project-b.supabase.co', subject: USER_A };

    await expect(open(adapter, otherBackend).connect(adapter.name)).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
  });
});

// 评审 #7：竞争行在、绑定行不在，正常路径写不出（两行同一个事务写下），只有手工改库才出现。
// 库属于谁说不清，与身份对不上同样处理：连接失败，读路径也撤回
describe('既有库：身份认领残缺', () => {
  it('竞争行在、绑定行不在：拒绝连接，不补写绑定，仓储读不到库里的行', async () => {
    const adapter = new MemoryLocalAdapter(['0001-init', RX_IDENTITY_CLAIM_NAME]);
    const database = open(adapter, identityOf(USER_B), [IdentityProbe]);

    await expect(database.connect(adapter.name)).rejects.toThrow('identity claim is incomplete');

    const find = firstValueFrom(
      database.entityManager.getRepository(IdentityProbe).find({ where: { combinator: 'and', rules: [] } })
    ).then(
      rows => ({ rows }),
      (error: unknown) => ({ error })
    );
    const outcome = await Promise.race([
      find,
      new Promise<'still-waiting'>(resolve => setTimeout(() => resolve('still-waiting'), 100))
    ]);

    expect(outcome).not.toHaveProperty('rows');
    expect(adapter.probeFinds).toBe(0);
    expect(adapter.appended).toEqual([]);
    expect(database.localAdapterIfConnected).toBeUndefined();
  });
});

describe('本功能之前建的库：没有绑定', () => {
  it('第一次带身份打开：就地绑定，之后以别的身份打开被拒', async () => {
    const adapter = new MemoryLocalAdapter(['0001-init']);

    await open(adapter, identityOf(USER_A)).connect(adapter.name);
    expect(identityRows(adapter.appended)).toEqual([nameOf(USER_A)]);

    await expect(open(adapter, identityOf(USER_B)).connect(adapter.name)).rejects.toBeInstanceOf(
      AiaoRxIdentityMismatchError
    );
    expect(identityRows(adapter.names)).toEqual([nameOf(USER_A)]);
  });
});

describe('两个身份同时第一次打开本功能之前建的库', () => {
  // 另一个标签页以 A 的身份打开同一个库，在本实例（B）读完「还没绑定」之后、写下绑定之前抢先提交。
  // 两边竞争同一个固定名的竞争行：B 的写入撞唯一键，重读之后看到 A 的绑定，拒绝连接
  it('后到的一方撞上竞争行的唯一键：重读后拒绝连接，库里只留先到的那一个身份', async () => {
    const adapter = new MemoryLocalAdapter(['0001-init']);
    let raced = false;
    adapter.beforeCreate = name => {
      if (raced || name !== RX_IDENTITY_CLAIM_NAME) return;
      raced = true;
      adapter.names.push(RX_IDENTITY_CLAIM_NAME, nameOf(USER_A));
    };

    await expect(open(adapter, identityOf(USER_B)).connect(adapter.name)).rejects.toBeInstanceOf(
      AiaoRxIdentityMismatchError
    );

    expect(raced).toBe(true);
    expect(identityRows(adapter.names)).toEqual([nameOf(USER_A)]);
    // B 自己一条身份行、一条竞争行都没写下
    expect(adapter.appended.filter(name => name === RX_IDENTITY_CLAIM_NAME || identityRows([name]).length > 0)).toEqual(
      []
    );
    await expect(open(adapter, identityOf(USER_A)).connect(adapter.name)).resolves.toBe(adapter);
  });

  it('同一个身份的两个标签页同时绑定：后到的一方撞唯一键后重读，看到的正是自己的绑定，照常连接', async () => {
    const adapter = new MemoryLocalAdapter(['0001-init']);
    let raced = false;
    adapter.beforeCreate = name => {
      if (raced || name !== RX_IDENTITY_CLAIM_NAME) return;
      raced = true;
      adapter.names.push(RX_IDENTITY_CLAIM_NAME, nameOf(USER_A));
    };

    await expect(open(adapter, identityOf(USER_A)).connect(adapter.name)).resolves.toBe(adapter);

    expect(raced).toBe(true);
    expect(identityRows(adapter.names)).toEqual([nameOf(USER_A)]);
  });
});

// 0.0.29 算身份摘要用的域字符串与现在不同：同一个身份在旧库里是另一个摘要。原主人必须打得开自己的库，
// 别人照样打不开；打开之后库里只留现行摘要这一行
describe('0.0.29 绑定过身份的库', () => {
  it('原主人打开：认作本人，旧摘要那一行换成现行摘要，竞争行与业务迁移不动', async () => {
    const adapter = new MemoryLocalAdapter(['0001-init', RX_IDENTITY_CLAIM_NAME, LEGACY_ROW_A]);

    await expect(open(adapter, identityOf(USER_A)).connect(adapter.name)).resolves.toBe(adapter);

    expect(adapter.names.slice(0, 2)).toEqual(['0001-init', RX_IDENTITY_CLAIM_NAME]);
    expect(identityRows(adapter.names)).toEqual([CURRENT_ROW_A]);
    expect(adapter.appended).not.toContain(RX_IDENTITY_CLAIM_NAME);
  });

  it('改写之后再次打开：原主人照常，别人被拒', async () => {
    const adapter = new MemoryLocalAdapter([RX_IDENTITY_CLAIM_NAME, LEGACY_ROW_A]);
    await open(adapter, identityOf(USER_A)).connect(adapter.name);
    const rowsAfterRewrite = [...adapter.names];

    await expect(open(adapter, identityOf(USER_A)).connect(adapter.name)).resolves.toBe(adapter);
    await expect(open(adapter, identityOf(USER_B)).connect(adapter.name)).rejects.toBeInstanceOf(
      AiaoRxIdentityMismatchError
    );
    expect(adapter.names).toEqual(rowsAfterRewrite);
  });

  it('别人打开：拒绝，库里一行不动，原主人之后照常打开', async () => {
    const rows = ['0001-init', RX_IDENTITY_CLAIM_NAME, LEGACY_ROW_A];
    const adapter = new MemoryLocalAdapter(rows);

    await expect(open(adapter, identityOf(USER_B)).connect(adapter.name)).rejects.toMatchObject({
      name: 'AiaoRxIdentityMismatchError',
      foundKeys: [LEGACY_ROW_A.slice(RX_IDENTITY_WATERMARK_PREFIX.length)]
    });
    expect(adapter.names).toEqual(rows);
    expect(adapter.createTablesCalls).toBe(0);

    await expect(open(adapter, identityOf(USER_A)).connect(adapter.name)).resolves.toBe(adapter);
  });

  it('本身份的旧、新两行都在：收敛成现行摘要一行', async () => {
    const adapter = new MemoryLocalAdapter([RX_IDENTITY_CLAIM_NAME, LEGACY_ROW_A, CURRENT_ROW_A]);

    await expect(open(adapter, identityOf(USER_A)).connect(adapter.name)).resolves.toBe(adapter);

    expect(identityRows(adapter.names)).toEqual([CURRENT_ROW_A]);
  });

  it('本身份的旧行与别人的行都在：两个人都打不开，一行不动', async () => {
    const rows = [RX_IDENTITY_CLAIM_NAME, LEGACY_ROW_A, LEGACY_ROW_B];
    const adapter = new MemoryLocalAdapter(rows);

    for (const subject of [USER_A, USER_B]) {
      await expect(open(adapter, identityOf(subject)).connect(adapter.name)).rejects.toBeInstanceOf(
        AiaoRxIdentityMismatchError
      );
    }
    expect(adapter.names).toEqual(rows);
  });

  it('改写途中失败：整笔回滚、连接失败；同一个实例重连成功', async () => {
    const adapter = new MemoryLocalAdapter([RX_IDENTITY_CLAIM_NAME, LEGACY_ROW_A]);
    adapter.afterRemove = () => {
      adapter.afterRemove = undefined;
      throw new Error('injected rewrite failure');
    };
    const database = open(adapter, identityOf(USER_A));

    await expect(database.connect(adapter.name)).rejects.toThrow('injected rewrite failure');
    expect(identityRows(adapter.names)).toEqual([LEGACY_ROW_A]);
    expect(database.localAdapterIfConnected).toBeUndefined();

    await expect(database.connect(adapter.name)).resolves.toBe(adapter);
    expect(identityRows(adapter.names)).toEqual([CURRENT_ROW_A]);
  });

  it('同一身份的两个标签页同时首次打开：都连上，库里只有一行绑定', async () => {
    const adapter = new MemoryLocalAdapter([RX_IDENTITY_CLAIM_NAME, LEGACY_ROW_A]);

    await expect(
      Promise.all([
        open(adapter, identityOf(USER_A)).connect(adapter.name),
        open(adapter, identityOf(USER_A)).connect(adapter.name)
      ])
    ).resolves.toEqual([adapter, adapter]);

    expect(identityRows(adapter.names)).toEqual([CURRENT_ROW_A]);
  });

  it('不声明身份打开：不核对也不改写', async () => {
    const adapter = new MemoryLocalAdapter([RX_IDENTITY_CLAIM_NAME, LEGACY_ROW_A]);

    await expect(open(adapter).connect(adapter.name)).resolves.toBe(adapter);
    expect(identityRows(adapter.names)).toEqual([LEGACY_ROW_A]);
  });
});

// RV-01a2118227d9715ab33e8ef2556bb4b6：没声明身份时，同步插件按第一次同步的会话绑定本地库。
// 只写插件自己那一行的话，应用之后改为声明身份打开同一个库，核心看不到绑定，会把装着上一个身份数据的库
// 就地绑给打开它的那个身份：原主人从此打不开，新身份读得到原主人的数据
describe('没声明身份时按会话写下的绑定（bindIdentity）', () => {
  const bindAs = (database: AiaoRx, adapter: MemoryLocalAdapter, subject: string) =>
    adapter.bootstrapTransaction(executor => database.bindIdentity(executor as never, identityOf(subject)));

  it('之后以别的身份声明打开被拒，以这个身份声明打开照常连接', async () => {
    const adapter = new MemoryLocalAdapter();
    const undeclared = open(adapter);
    await undeclared.connect(adapter.name);
    await bindAs(undeclared, adapter, USER_A);
    await undeclared.disconnectAll();

    expect(identityRows(adapter.names)).toEqual([nameOf(USER_A)]);
    expect(adapter.names).toContain(RX_IDENTITY_CLAIM_NAME);
    await expect(open(adapter, identityOf(USER_B)).connect(adapter.name)).rejects.toBeInstanceOf(
      AiaoRxIdentityMismatchError
    );
    await expect(open(adapter, identityOf(USER_A)).connect(adapter.name)).resolves.toBe(adapter);
    expect(identityRows(adapter.names)).toEqual([nameOf(USER_A)]);
  });

  it('库已绑定这个身份（声明身份打开时写下的）：不重复写，以它结尾的水位行只有一条', async () => {
    const adapter = new MemoryLocalAdapter();
    const declared = open(adapter, identityOf(USER_A));
    await declared.connect(adapter.name);
    const rowsAfterOpen = [...adapter.names];

    await bindAs(declared, adapter, USER_A);

    expect(adapter.names).toEqual(rowsAfterOpen);
    expect(adapter.appended).toEqual([]);
  });

  it('库绑定的是这个身份 0.0.29 的旧摘要：改写成现行摘要；别的会话身份仍被拒', async () => {
    const adapter = new MemoryLocalAdapter([RX_IDENTITY_CLAIM_NAME, LEGACY_ROW_A]);
    const undeclared = open(adapter);
    await undeclared.connect(adapter.name);

    await expect(bindAs(undeclared, adapter, USER_B)).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(identityRows(adapter.names)).toEqual([LEGACY_ROW_A]);

    await bindAs(undeclared, adapter, USER_A);
    expect(identityRows(adapter.names)).toEqual([CURRENT_ROW_A]);
  });

  it('库已绑定别的身份：抛身份不匹配，一行不写', async () => {
    const adapter = new MemoryLocalAdapter([RX_IDENTITY_CLAIM_NAME, nameOf(USER_A)]);
    const undeclared = open(adapter);
    await undeclared.connect(adapter.name);
    // 打开既有库时引导会补写指纹行；这里只看绑定本身写了什么
    const appendedBeforeBind = [...adapter.appended];

    const error = await bindAs(undeclared, adapter, USER_B).catch((rejection: unknown) => rejection);

    expect(error).toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(error).toMatchObject({
      source: 'database',
      clientKey: getAiaoRxIdentityKey(identityOf(USER_B)),
      foundKeys: [getAiaoRxIdentityKey(identityOf(USER_A))]
    });
    expect(adapter.appended).toEqual(appendedBeforeBind);
  });

  it('会话身份不合法（空 subject）：拒绝，不当作 anon，一行不写', async () => {
    const adapter = new MemoryLocalAdapter();
    const undeclared = open(adapter);
    await undeclared.connect(adapter.name);

    await expect(
      adapter.bootstrapTransaction(executor =>
        undeclared.bindIdentity(executor as never, { scope: SCOPE, subject: '' })
      )
    ).rejects.toBeInstanceOf(AiaoRxError);
    expect(identityRows(adapter.names)).toEqual([]);
  });
});

describe('不声明身份：与没有这个功能时一致', () => {
  it('没有绑定的既有库：不写任何行', async () => {
    const adapter = new MemoryLocalAdapter(['0001-init']);

    await expect(open(adapter).connect(adapter.name)).resolves.toBe(adapter);
    expect(identityRows(adapter.appended)).toEqual([]);
  });

  it('已绑定 A 的库不带身份打开：照常连接，不核对也不改绑', async () => {
    const adapter = new MemoryLocalAdapter([nameOf(USER_A)]);

    await expect(open(adapter).connect(adapter.name)).resolves.toBe(adapter);
    expect(identityRows(adapter.appended)).toEqual([]);
    expect(identityRows(adapter.names)).toEqual([nameOf(USER_A)]);
  });
});

describe('身份声明本身', () => {
  it('形状不对在构造时就拒绝，不等到连接', () => {
    expect(
      () =>
        new AiaoRx({
          dbName: 'identity-binding-invalid',
          entities: [],
          sync: { type: SyncType.None },
          identity: { scope: '', subject: USER_A }
        })
    ).toThrow(AiaoRxError);
  });

  it('构造时取自有副本：之后改动调用方的对象，不影响本实例', () => {
    const declared = { scope: SCOPE, subject: USER_A };
    const database = new AiaoRx({
      dbName: 'identity-binding-copy',
      entities: [],
      sync: { type: SyncType.None },
      identity: declared
    });

    declared.subject = USER_B;

    expect(database.config.identity).toEqual({ scope: SCOPE, subject: USER_A });
    expect(database.config.identity).not.toBe(declared);
    expect(Object.isFrozen(declared)).toBe(false);
  });
});
