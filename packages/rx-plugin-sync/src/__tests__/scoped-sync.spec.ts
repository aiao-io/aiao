import { AiaoRx, AiaoRxIdentityMismatchError, SyncType } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import { bindScopedIdentity } from '../remote-backend.js';
import { AiaoRxSyncIdentityBinding } from '../scoped-sync.entity.js';
import {
  IdentityMismatchError,
  canonicalize,
  filterFingerprint,
  identityFingerprint,
  legacyIdentityFingerprint,
  scopedDatabaseName,
  scopedIdentityKind,
  type ScopedSyncIdentity
} from '../scoped-sync.js';
import type { SyncManager } from '../SyncManager.js';

const SCOPE = 'https://project-a.supabase.co';
const anon = (): ScopedSyncIdentity => ({ scope: SCOPE, subject: 'anon' });
const user = (subject: string, scope = SCOPE): ScopedSyncIdentity => ({ scope, subject });

/**
 * npm 上 0.0.29 的 `identityFingerprint()` 对这三个身份的返回值，写死的真实值：
 * 它们已经写在用户库的绑定行里，**对不上时改代码，不改常量**
 */
const LEGACY_FINGERPRINTS = {
  anon: '6791e2aaa131a05097df6b017573bb771f0a73dd06561ad28a3e4d376725b57d',
  'user-a': 'c5a961748ab68f529351747963fadfd3bd4230b0c0a6389dd4e54fbb62f27802',
  'user-b': '9ca6d5caf86aa55d4cb1fcf8135469da709e18e996654e8d5b75dff9e3eb9de8'
} as const;

/** 0.0.30 起写进绑定行的指纹，写死的真实值，理由同上 */
const CURRENT_FINGERPRINTS = {
  anon: '56bb131dee78b7e096bd7fc98e9d444e93078fc4e63fb0f47646e7c49c912405',
  'user-a': '81bb97eaf70d91eb11a14daf5264d0db7bf8b5cc7418be6247ab19bdbbed7acd',
  'user-b': '49b814890dac7c533fd5888cb96416dcb734449e2c7be1bf9b1607033f510e92'
} as const;

const makeBinding = (identity: ScopedSyncIdentity, fingerprint = identityFingerprint(identity)) =>
  Object.assign(Object.create(AiaoRxSyncIdentityBinding.prototype) as AiaoRxSyncIdentityBinding, {
    id: 'singleton',
    identityKind: scopedIdentityKind(identity),
    identityFingerprint: fingerprint,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z')
  });

const createIdentityHarness = (identity: ScopedSyncIdentity, existing?: AiaoRxSyncIdentityBinding) => {
  const rows = existing ? [existing] : [];
  const repository = {
    find: vi.fn(async () => rows),
    create: vi.fn(async (row: AiaoRxSyncIdentityBinding) => {
      rows.push(row);
      return row;
    }),
    update: vi.fn(async (row: AiaoRxSyncIdentityBinding, patch: Partial<AiaoRxSyncIdentityBinding>) =>
      Object.assign(row, patch)
    )
  };
  const remoteAdapter = {
    syncIdentity: vi.fn(async () => identity)
  };
  const reportError = vi.fn();
  // 每个事务的 executor：核心的身份水位必须写进插件绑定行所在的同一个事务
  const executors: { getRepository: () => typeof repository }[] = [];
  const transaction = vi.fn(
    async (callback: (executor: { getRepository: () => typeof repository }) => Promise<unknown>) => {
      const executor = { getRepository: () => repository };
      executors.push(executor);
      return callback(executor);
    }
  );
  // 核心按身份写 rx_migration 水位行的入口；行为本体在核心的 identity-binding.connect.spec.ts
  const bindIdentity = vi.fn<(executor: unknown, identity: ScopedSyncIdentity) => Promise<void>>(async () => undefined);
  const sm = {
    rx: {
      // 没有声明 AiaoRxOptions.identity：核心的会话核对什么都不做
      assertCallerIdentity: vi.fn(async () => undefined),
      bindIdentity,
      entityManager: {
        instantiate: (EntityType: typeof AiaoRxSyncIdentityBinding) =>
          Object.create(EntityType.prototype) as AiaoRxSyncIdentityBinding
      },
      syncState: { reportError }
    },
    getRemoteRepositories: vi.fn(async () => ({ adapter: remoteAdapter })),
    getLocalRepositories: vi.fn(async () => ({ adapter: { getRepository: () => repository, transaction } }))
  } as unknown as SyncManager;
  return { sm, repository, remoteAdapter, reportError, rows, transaction, executors, bindIdentity };
};

/** 声明了身份的宿主：会话核对用真实 AiaoRx 的 assertCallerIdentity，本地库是内存里的一张绑定表 */
const createDeclaredIdentityHarness = (declared: ScopedSyncIdentity) => {
  const rx = new AiaoRx({
    dbName: `scoped-identity-${crypto.randomUUID().slice(0, 8)}`,
    entities: [],
    sync: { type: SyncType.None },
    identity: declared
  });
  let session = declared;
  const rows: AiaoRxSyncIdentityBinding[] = [];
  const repository = {
    find: vi.fn(async () => rows),
    create: vi.fn(async (row: AiaoRxSyncIdentityBinding) => {
      rows.push(row);
      return row;
    })
  };
  const remoteAdapter = {
    syncIdentity: vi.fn(async () => session),
    callerIdentity: vi.fn(async () => session)
  };
  const sm = {
    rx: {
      assertCallerIdentity: (remote: never) => rx.assertCallerIdentity(remote),
      bindIdentity: vi.fn(async () => undefined),
      entityManager: {
        instantiate: (EntityType: typeof AiaoRxSyncIdentityBinding) =>
          Object.create(EntityType.prototype) as AiaoRxSyncIdentityBinding
      },
      syncState: rx.syncState
    },
    getRemoteRepositories: vi.fn(async () => ({ adapter: remoteAdapter })),
    getLocalRepositories: vi.fn(async () => ({
      adapter: {
        getRepository: () => repository,
        transaction: async (callback: (executor: { getRepository: () => typeof repository }) => Promise<unknown>) =>
          callback({ getRepository: () => repository })
      }
    }))
  } as unknown as SyncManager;
  return {
    sm,
    rows,
    remoteAdapter,
    syncState: rx.syncState,
    switchSession: (next: ScopedSyncIdentity) => {
      session = next;
    }
  };
};

describe('scoped sync identity helpers', () => {
  it('canonicalizes nested values deterministically', () => {
    const left = canonicalize({ b: 2, a: [new Date('2026-01-01T00:00:00.000Z'), null] });
    const right = canonicalize({ a: ['2026-01-01T00:00:00.000Z', null], b: 2 });

    expect(left).toBe(right);
    expect(canonicalize({ b: 2, a: 1 })).toBe(canonicalize({ a: 1, b: 2 }));
  });

  it('对象键按 UTF-16 码元排序，与运行环境的语言区域无关（指纹变了会触发整区快照重拉）', () => {
    // 语言区域排序（localeCompare）把大小写、标点排得因地而异，丹麦语还把 `aa` 排到 `z` 后面；码元序处处一样
    expect(canonicalize({ b: 1, B: 2, a: 3, _: 4, aa: 5, z: 6 })).toBe('{"B":2,"_":4,"a":3,"aa":5,"b":1,"z":6}');
  });

  it('为 anon、用户 A 和用户 B 生成稳定且不含原文的指纹', () => {
    const anonFingerprint = identityFingerprint(anon());
    const userA = identityFingerprint(user('user-a'));
    const userB = identityFingerprint(user('user-b'));

    expect(anonFingerprint).toBe(identityFingerprint(anon()));
    expect(new Set([anonFingerprint, userA, userB]).size).toBe(3);
    expect(userA).not.toContain('user-a');
  });

  it.each(['anon', 'user-a', 'user-b'] as const)('%s 的现行指纹与 0.0.29 的旧指纹都是写死的值', subject => {
    expect(identityFingerprint(user(subject))).toBe(CURRENT_FINGERPRINTS[subject]);
    expect(legacyIdentityFingerprint(user(subject))).toBe(LEGACY_FINGERPRINTS[subject]);
  });

  it('按身份隔离数据库名并拒绝空基础名', () => {
    const anonName = scopedDatabaseName('recipes', anon());
    const userName = scopedDatabaseName('recipes', user('user-a'));

    expect(anonName).not.toBe(userName);
    expect(scopedDatabaseName(' recipes ', user('user-a'))).toBe(userName);
    expect(userName).not.toContain('user-a');
    expect(() => scopedDatabaseName('   ', anon())).toThrow('non-empty base database name');
  });

  it('插件的身份指纹与核心的身份键同一编码：核心报身份不匹配时给出的键，就是插件算出的指纹', async () => {
    const rx = new AiaoRx({
      dbName: `fingerprint-${crypto.randomUUID().slice(0, 8)}`,
      entities: [],
      sync: { type: SyncType.None },
      identity: user('user-a')
    });

    const error = await rx
      .assertCallerIdentity({ callerIdentity: async () => user('user-b') })
      .catch((rejection: unknown) => rejection);

    expect(error).toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(error).toMatchObject({
      clientKey: identityFingerprint(user('user-a')),
      foundKeys: [identityFingerprint(user('user-b'))]
    });
    expect(scopedDatabaseName('notes', user('user-a'))).toBe(
      `notes-${identityFingerprint(user('user-a')).slice(0, 16)}`
    );
  });

  it('为条件范围生成顺序稳定且可区分的指纹', () => {
    const first = { combinator: 'and' as const, rules: [{ field: 'tenantId', operator: '=', value: 'tenant-1' }] };
    const same = { combinator: 'and' as const, rules: [{ value: 'tenant-1', operator: '=', field: 'tenantId' }] };
    const different = { combinator: 'and' as const, rules: [{ field: 'tenantId', operator: '=', value: 'tenant-2' }] };

    expect(filterFingerprint(first)).toBe(filterFingerprint(same));
    expect(filterFingerprint(first)).not.toBe(filterFingerprint(different));
    expect(filterFingerprint(undefined)).toBe('all');
  });
});

describe('bindScopedIdentity', () => {
  it('首次交换数据时绑定身份摘要', async () => {
    const harness = createIdentityHarness(anon());

    await expect(bindScopedIdentity(harness.sm)).resolves.toBeUndefined();

    expect(harness.remoteAdapter.syncIdentity).toHaveBeenCalledTimes(1);
    expect(harness.repository.create).toHaveBeenCalledTimes(1);
    expect(harness.rows[0]).toMatchObject({
      id: 'singleton',
      identityKind: 'anon',
      identityFingerprint: identityFingerprint(anon())
    });
  });

  it('同一用户刷新令牌后继续使用原库', async () => {
    const identity = user('user-a');
    const harness = createIdentityHarness(identity, makeBinding(identity));

    await expect(bindScopedIdentity(harness.sm)).resolves.toBeUndefined();

    expect(harness.repository.create).not.toHaveBeenCalled();
    expect(harness.reportError).not.toHaveBeenCalled();
    // 已有插件绑定只核对：本修复之前写下、缺核心水位的开发库不回填（未发布，见 RV-01a2118227d9715ab33e8ef2556bb4b6）
    expect(harness.bindIdentity).not.toHaveBeenCalled();
  });

  it('身份变化时阻止同步并写入同步错误', async () => {
    const harness = createIdentityHarness(user('user-b'), makeBinding(user('user-a')));

    const error = await bindScopedIdentity(harness.sm).catch((rejection: unknown) => rejection);

    expect(error).toBeInstanceOf(IdentityMismatchError);
    expect(error).toMatchObject({ boundIdentityKind: 'user', currentIdentityKind: 'user' });
    expect(harness.reportError).toHaveBeenCalledWith(error);
    expect(harness.repository.create).not.toHaveBeenCalled();
  });

  it('身份不匹配是核心 AiaoRxIdentityMismatchError 的子类：应用按核心的类 catch 就能接住', async () => {
    const harness = createIdentityHarness(anon(), makeBinding(user('user-a')));

    const error = await bindScopedIdentity(harness.sm).catch((rejection: unknown) => rejection);

    expect(error).toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(error).toMatchObject({
      source: 'database',
      clientKey: identityFingerprint(anon()),
      foundKeys: [identityFingerprint(user('user-a'))],
      boundIdentityKind: 'user',
      currentIdentityKind: 'anon'
    });
  });

  it('并发首次绑定时以事务内已存在的绑定为准', async () => {
    const repository = {
      find: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([makeBinding(user('user-a'))]),
      create: vi.fn()
    };
    const remoteAdapter = { syncIdentity: vi.fn(async () => user('user-a')) };
    const bindIdentity = vi.fn(async () => undefined);
    const sm = {
      rx: {
        assertCallerIdentity: vi.fn(async () => undefined),
        bindIdentity,
        entityManager: {
          instantiate: (EntityType: typeof AiaoRxSyncIdentityBinding) =>
            Object.create(EntityType.prototype) as AiaoRxSyncIdentityBinding
        },
        syncState: { reportError: vi.fn() }
      },
      getRemoteRepositories: vi.fn(async () => ({ adapter: remoteAdapter })),
      getLocalRepositories: vi.fn(async () => ({
        adapter: {
          getRepository: () => repository,
          transaction: async (callback: (executor: { getRepository: () => typeof repository }) => Promise<unknown>) =>
            callback({ getRepository: () => repository })
        }
      }))
    } as unknown as SyncManager;

    await expect(bindScopedIdentity(sm)).resolves.toBeUndefined();
    expect(repository.create).not.toHaveBeenCalled();
    expect(bindIdentity).not.toHaveBeenCalled();
  });

  // RV-01a2118227d9715ab33e8ef2556bb4b6：只写插件这一行，应用之后改为声明身份打开同一个库时核心看不到绑定，
  // 会把装着这个会话数据的库就地绑给打开它的那个身份
  it('第一次按会话绑定：核心的身份水位与插件绑定行写在同一个事务里，核心那一行先写', async () => {
    const harness = createIdentityHarness(user('user-a'));

    await expect(bindScopedIdentity(harness.sm)).resolves.toBeUndefined();

    expect(harness.bindIdentity).toHaveBeenCalledTimes(1);
    expect(harness.bindIdentity).toHaveBeenCalledWith(harness.executors[0], user('user-a'));
    expect(harness.bindIdentity.mock.invocationCallOrder[0]).toBeLessThan(
      harness.repository.create.mock.invocationCallOrder[0]
    );
  });

  it('库已绑定别的身份（曾以别的身份声明打开）：拒绝并写入同步错误，插件绑定一行不写', async () => {
    const harness = createIdentityHarness(user('user-b'));
    const mismatch = new AiaoRxIdentityMismatchError('database', identityFingerprint(user('user-b')), [
      identityFingerprint(user('user-a'))
    ]);
    harness.bindIdentity.mockRejectedValueOnce(mismatch);

    const error = await bindScopedIdentity(harness.sm).catch((rejection: unknown) => rejection);

    expect(error).toBe(mismatch);
    expect(harness.reportError).toHaveBeenCalledWith(mismatch);
    expect(harness.repository.create).not.toHaveBeenCalled();
  });

  it('核心写水位时的其他错误原样抛出，不写进同步面板', async () => {
    const harness = createIdentityHarness(user('user-a'));
    const failure = new Error('disk full');
    harness.bindIdentity.mockRejectedValueOnce(failure);

    await expect(bindScopedIdentity(harness.sm)).rejects.toBe(failure);
    expect(harness.reportError).not.toHaveBeenCalled();
    expect(harness.repository.create).not.toHaveBeenCalled();
  });

  it('并发首次绑定时别的身份抢先写下了绑定：拒绝并写入同步错误', async () => {
    const harness = createIdentityHarness(user('user-b'));
    harness.repository.find.mockResolvedValueOnce([]).mockResolvedValueOnce([makeBinding(user('user-a'))]);

    const error = await bindScopedIdentity(harness.sm).catch((rejection: unknown) => rejection);

    expect(error).toBeInstanceOf(IdentityMismatchError);
    expect(harness.reportError).toHaveBeenCalledWith(error);
    expect(harness.repository.create).not.toHaveBeenCalled();
  });
});

// 0.0.29 算指纹用的域字符串与现在不同：同一个会话在旧库里是另一个指纹
describe('bindScopedIdentity：0.0.29 写下的绑定行', () => {
  it('同一个会话身份：认作本人，在一个事务里先收敛核心水位、再把绑定行改写成现行指纹', async () => {
    const harness = createIdentityHarness(user('user-a'), makeBinding(user('user-a'), LEGACY_FINGERPRINTS['user-a']));

    await expect(bindScopedIdentity(harness.sm)).resolves.toBeUndefined();

    expect(harness.rows).toHaveLength(1);
    expect(harness.rows[0]).toMatchObject({
      id: 'singleton',
      identityKind: 'user',
      identityFingerprint: CURRENT_FINGERPRINTS['user-a'],
      createdAt: new Date('2026-01-01T00:00:00.000Z')
    });
    expect(harness.transaction).toHaveBeenCalledTimes(1);
    expect(harness.bindIdentity).toHaveBeenCalledExactlyOnceWith(harness.executors[0], user('user-a'));
    expect(harness.bindIdentity.mock.invocationCallOrder[0]).toBeLessThan(
      harness.repository.update.mock.invocationCallOrder[0]
    );
    expect(harness.repository.create).not.toHaveBeenCalled();
    expect(harness.reportError).not.toHaveBeenCalled();

    // 改写之后与现行库一样：只核对、不再开事务
    await expect(bindScopedIdentity(harness.sm)).resolves.toBeUndefined();
    expect(harness.transaction).toHaveBeenCalledTimes(1);
  });

  it('另一个会话身份：拒绝并写入同步错误，绑定行不动', async () => {
    const harness = createIdentityHarness(user('user-b'), makeBinding(user('user-a'), LEGACY_FINGERPRINTS['user-a']));

    const error = await bindScopedIdentity(harness.sm).catch((rejection: unknown) => rejection);

    expect(error).toBeInstanceOf(IdentityMismatchError);
    expect(error).toMatchObject({
      boundFingerprint: LEGACY_FINGERPRINTS['user-a'],
      currentFingerprint: CURRENT_FINGERPRINTS['user-b']
    });
    expect(harness.reportError).toHaveBeenCalledWith(error);
    expect(harness.transaction).not.toHaveBeenCalled();
    expect(harness.rows[0]?.identityFingerprint).toBe(LEGACY_FINGERPRINTS['user-a']);
  });

  it('核心水位属于别的身份：拒绝并写入同步错误，绑定行不改写', async () => {
    const harness = createIdentityHarness(user('user-a'), makeBinding(user('user-a'), LEGACY_FINGERPRINTS['user-a']));
    const mismatch = new AiaoRxIdentityMismatchError('database', CURRENT_FINGERPRINTS['user-a'], [
      CURRENT_FINGERPRINTS['user-b']
    ]);
    harness.bindIdentity.mockRejectedValueOnce(mismatch);

    await expect(bindScopedIdentity(harness.sm)).rejects.toBe(mismatch);

    expect(harness.reportError).toHaveBeenCalledWith(mismatch);
    expect(harness.repository.update).not.toHaveBeenCalled();
  });

  it('另一个标签页抢先改写完：事务里重读到现行指纹，不再写', async () => {
    const harness = createIdentityHarness(user('user-a'));
    harness.repository.find
      .mockResolvedValueOnce([makeBinding(user('user-a'), LEGACY_FINGERPRINTS['user-a'])])
      .mockResolvedValueOnce([makeBinding(user('user-a'), CURRENT_FINGERPRINTS['user-a'])]);

    await expect(bindScopedIdentity(harness.sm)).resolves.toBeUndefined();

    expect(harness.transaction).toHaveBeenCalledTimes(1);
    expect(harness.bindIdentity).not.toHaveBeenCalled();
    expect(harness.repository.update).not.toHaveBeenCalled();
    expect(harness.repository.create).not.toHaveBeenCalled();
  });
});

describe('bindScopedIdentity：声明了 AiaoRxOptions.identity', () => {
  it('会话不是声明的身份：先拒绝，一行绑定都不写；换回声明的身份之后照常绑定并同步', async () => {
    const harness = createDeclaredIdentityHarness(user('user-a'));
    harness.switchSession(user('user-b'));

    const error = await bindScopedIdentity(harness.sm).catch((rejection: unknown) => rejection);

    expect(error).toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(error).not.toBeInstanceOf(IdentityMismatchError);
    expect(harness.rows).toEqual([]);
    expect(harness.remoteAdapter.syncIdentity).not.toHaveBeenCalled();
    expect(harness.syncState.snapshot.lastError).toBe(error);

    harness.switchSession(user('user-a'));
    await expect(bindScopedIdentity(harness.sm)).resolves.toBeUndefined();
    expect(harness.rows).toEqual([
      expect.objectContaining({ identityFingerprint: identityFingerprint(user('user-a')) })
    ]);
  });
});
