/**
 * @fileoverview US-029 阶段 C — 授权快照的远端来源（核心一侧；Supabase 真栈见适配器包）。
 *
 * 1. 来源规则：有实体声明了作用域、且远端适配器报告授权（`callerGrants()`）时，快照来自远端，应用设入被拒；
 *    没有声明作用域的实体时远端一次都不问；
 * 2. `refresh()`：先核对身份再问远端；本地已连上就写进本地库，没连上只发布；
 * 3. 远端连接时刷新一次：连不上远端（离线）沿用上次的快照，远端缺函数等配置错误让连接失败；
 * 4. 本地读回不拿旧行盖掉更新的远端快照；
 * 5. 交错的刷新：后开始的那次胜出，内存与本地库里的那一行都不被先开始、晚到的那次盖掉（同一毫秒、内容相同也一样）。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { AiaoRxError, NetworkOfflineError } from '../../AiaoRxError.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import type { EntityType } from '../../entity/entity.interface.js';
import { PropertyType, SyncType } from '../../entity/metadata-options.interface.js';
import { AiaoRxGrantSnapshot, type AiaoRxGrant } from '../../grants/grant-snapshot.js';
import { AiaoRxGrantState, RX_GRANT_STATE_ID } from '../../grants/grant-state.js';
import { AiaoRxIdentityMismatchError, type AiaoRxIdentity } from '../../system/identity-binding.js';
import { createMockAdapter, type MockLocalAdapter } from '../fixtures/test-db-setup.js';

@Entity({
  name: 'RemoteScopedItem',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'tenantId', type: PropertyType.string }
  ],
  access: { scope: { property: 'tenantId', prefix: 'tenant:' } },
  permissions: { update: { requires: 'edit' } }
})
class RemoteScopedItem extends EntityBase {}

@Entity({ name: 'RemotePlainItem', properties: [{ name: 'title', type: PropertyType.string }] })
class RemotePlainItem extends EntityBase {}

const SCOPE = 'https://project-a.supabase.co';
const ME: AiaoRxIdentity = { scope: SCOPE, subject: '00000000-0000-4000-8000-0000000000a1' };
const SOMEONE_ELSE: AiaoRxIdentity = { scope: SCOPE, subject: '00000000-0000-4000-8000-0000000000b2' };

const REMOTE_GRANTS: AiaoRxGrant[] = [
  { scope: 'tenant:a', permissions: ['read', 'edit'] },
  { scope: 'tenant:b', permissions: ['read'] }
];

/** 降权之后：tenant:a 只剩 read */
const READ_ONLY: AiaoRxGrant[] = [{ scope: 'tenant:a', permissions: ['read'] }];

type RemoteMock = MockLocalAdapter & {
  callerGrants?: ReturnType<typeof vi.fn<() => Promise<readonly AiaoRxGrant[]>>>;
  callerIdentity: ReturnType<typeof vi.fn<() => Promise<AiaoRxIdentity>>>;
};

interface Setup {
  entities?: EntityType[];
  /** 远端是否报告授权；`false` 时远端没有 `callerGrants` */
  reportsGrants?: boolean;
  identity?: AiaoRxIdentity;
  session?: AiaoRxIdentity;
}

const opened: AiaoRx[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map(rx => rx.disconnectAll()));
});

const setup = ({ entities = [RemoteScopedItem], reportsGrants = true, identity, session = ME }: Setup = {}) => {
  const rx = new AiaoRx({
    dbName: `grants-remote-${Math.random().toString(36).slice(2)}`,
    entities,
    identity,
    sync: { type: SyncType.Full, local: { adapter: 'sqlite' }, remote: { adapter: 'remote' } }
  });
  opened.push(rx);
  const local = createMockAdapter(rx);
  const remote = createMockAdapter(rx) as RemoteMock;
  remote.name = 'remote';
  remote.callerIdentity = vi.fn(async () => session);
  if (reportsGrants) remote.callerGrants = vi.fn(async () => REMOTE_GRANTS);
  const state = local.stubEntityRepository(AiaoRxGrantState);
  rx.adapter('sqlite', () => local);
  rx.adapter('remote', () => remote);
  rx.init();
  return { rx, local, remote, state };
};

describe('来源规则', () => {
  it('声明了作用域、远端报告授权：快照来自远端，应用设入被拒，一行都不写', async () => {
    const { rx, local } = setup();

    await expect(rx.grants.set(REMOTE_GRANTS)).rejects.toThrow(/remote[\s\S]*refresh\(\)/);
    expect(local.transaction).not.toHaveBeenCalled();
    expect(rx.grants.snapshot).toBe(AiaoRxGrantSnapshot.UNKNOWN);
  });

  it('远端不报告授权：应用设入照常', async () => {
    const { rx } = setup({ reportsGrants: false });

    await rx.grants.set(REMOTE_GRANTS);

    expect(rx.grants.snapshot.source).toBe('app');
  });

  it('没有实体声明作用域：refresh() 不问远端，设入照常', async () => {
    const { rx, remote } = setup({ entities: [RemotePlainItem] });

    await rx.grants.refresh();
    await rx.grants.set(REMOTE_GRANTS);

    expect(remote.callerGrants).not.toHaveBeenCalled();
    expect(remote.callerIdentity).not.toHaveBeenCalled();
    expect(rx.grants.snapshot.source).toBe('app');
  });

  it('远端不报告授权时 refresh() 什么都不做', async () => {
    const { rx, remote } = setup({ reportsGrants: false });

    await rx.grants.refresh();

    expect(remote.callerIdentity).not.toHaveBeenCalled();
    expect(rx.grants.snapshot).toBe(AiaoRxGrantSnapshot.UNKNOWN);
  });
});

describe('refresh()', () => {
  it('本地已连上：先核对身份再问远端，写进本地库之后发布，来源是 remote', async () => {
    const { rx, remote, state } = setup({ identity: ME });
    await rx.connect('sqlite');

    await rx.grants.refresh();

    expect(remote.callerIdentity.mock.invocationCallOrder[0]).toBeLessThan(
      remote.callerGrants?.mock.invocationCallOrder[0] ?? 0
    );
    expect(rx.grants.snapshot.status).toBe('known');
    expect(rx.grants.snapshot.source).toBe('remote');
    expect(rx.grants.snapshot.has('tenant:a', 'edit')).toBe(true);
    expect(state.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: RX_GRANT_STATE_ID, source: 'remote', grants: rx.grants.snapshot.grants })
    );
  });

  it('会话是别的身份：拒绝，不问远端的授权，快照不变', async () => {
    const { rx, remote } = setup({ identity: ME, session: SOMEONE_ELSE });
    await rx.connect('sqlite');

    await expect(rx.grants.refresh()).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);

    expect(remote.callerGrants).not.toHaveBeenCalled();
    expect(rx.grants.snapshot).toBe(AiaoRxGrantSnapshot.UNKNOWN);
  });

  it('本地还没连上：只发布、不落库（下一次刷新再落库）', async () => {
    const { rx, local } = setup();

    await rx.grants.refresh();

    expect(rx.grants.snapshot.source).toBe('remote');
    expect(local.transaction).not.toHaveBeenCalled();
  });

  it('远端报错：原样抛出，快照不变', async () => {
    const { rx, remote } = setup();
    const failure = new AiaoRxError('rx_caller_grants() is missing');
    remote.callerGrants?.mockRejectedValueOnce(failure);

    await expect(rx.grants.refresh()).rejects.toBe(failure);
    expect(rx.grants.snapshot).toBe(AiaoRxGrantSnapshot.UNKNOWN);
  });

  it('两次刷新交错：先开始的那次晚到，不拿更早的结果盖掉后一次', async () => {
    const { rx, remote } = setup();
    let releaseFirst!: (grants: readonly AiaoRxGrant[]) => void;
    remote.callerGrants
      ?.mockImplementationOnce(() => new Promise(resolve => (releaseFirst = resolve)))
      .mockImplementationOnce(async () => [{ scope: 'tenant:a', permissions: ['read'] }]);

    const first = rx.grants.refresh();
    await vi.waitFor(() => expect(remote.callerGrants).toHaveBeenCalledTimes(1));
    await rx.grants.refresh();
    releaseFirst(REMOTE_GRANTS);
    await first;

    expect(rx.grants.snapshot.has('tenant:a', 'edit')).toBe(false);
  });

  it('远端交回的授权形状不对：报错，不当成空快照', async () => {
    const { rx, remote } = setup();
    remote.callerGrants?.mockResolvedValueOnce([{ scope: '', permissions: ['edit'] }]);

    await expect(rx.grants.refresh()).rejects.toThrow(AiaoRxError);
    expect(rx.grants.snapshot).toBe(AiaoRxGrantSnapshot.UNKNOWN);
  });
});

describe('远端连接时刷新一次', () => {
  it('connect(远端)：问一次远端，快照来自远端', async () => {
    const { rx, remote } = setup();
    await rx.connect('sqlite');

    await rx.connect('remote');

    expect(remote.callerGrants).toHaveBeenCalledTimes(1);
    expect(rx.grants.snapshot.source).toBe('remote');
  });

  it('连不上远端（离线）：连接照常完成，沿用上次的快照', async () => {
    const { rx, remote } = setup();
    await rx.connect('sqlite');
    await rx.grants.refresh();
    const before = rx.grants.snapshot;
    remote.callerGrants?.mockRejectedValueOnce(new NetworkOfflineError(new TypeError('Failed to fetch')));

    await rx.connect('remote');

    expect(rx.grants.snapshot).toBe(before);
  });

  it('远端缺函数等配置错误：连接失败，错误原样抛出', async () => {
    const { rx, remote } = setup();
    await rx.connect('sqlite');
    const failure = new AiaoRxError('The server has no public.rx_caller_grants()');
    remote.callerGrants?.mockRejectedValueOnce(failure);

    await expect(rx.connect('remote')).rejects.toBe(failure);
    expect(rx.grants.snapshot).toBe(AiaoRxGrantSnapshot.UNKNOWN);
  });

  it('没有实体声明作用域：连接时不问远端', async () => {
    const { rx, remote } = setup({ entities: [RemotePlainItem] });

    await rx.connect('remote');

    expect(remote.callerGrants).not.toHaveBeenCalled();
  });
});

describe('本地读回不盖掉更新的远端快照', () => {
  it('内存里已有远端快照：库里那一行更旧，不发布', async () => {
    const { rx, local } = setup();
    await rx.grants.refresh();
    const fresh = rx.grants.snapshot;
    local.stubEntityRepository(AiaoRxGrantState, [
      Object.assign(rx.entityManager.instantiate(AiaoRxGrantState), {
        id: RX_GRANT_STATE_ID,
        source: 'remote',
        grants: [{ scope: 'tenant:a', permissions: ['read'] }],
        updatedAt: new Date(0)
      })
    ]);

    await rx.grants.load(local);

    expect(rx.grants.snapshot).toBe(fresh);
  });

  it('库里那一行更新：发布它', async () => {
    const { rx, local } = setup();
    await rx.grants.refresh();
    local.stubEntityRepository(AiaoRxGrantState, [
      Object.assign(rx.entityManager.instantiate(AiaoRxGrantState), {
        id: RX_GRANT_STATE_ID,
        source: 'remote',
        grants: [{ scope: 'tenant:a', permissions: ['read'] }],
        updatedAt: new Date(Date.now() + 60_000)
      })
    ]);

    await rx.grants.load(local);

    expect(rx.grants.snapshot.has('tenant:a', 'edit')).toBe(false);
  });

  it('库里没有那一行：内存里的快照不变', async () => {
    const { rx, local } = setup();
    await rx.grants.refresh();
    const fresh = rx.grants.snapshot;
    local.stubEntityRepository(AiaoRxGrantState);

    await rx.grants.load(local);

    expect(rx.grants.snapshot).toBe(fresh);
  });
});

/** 让替身仓库记住写下的那一行：读回与改写都落在返回的数组上，像真的本地库一样 */
const persistent = (local: MockLocalAdapter, rows: AiaoRxGrantState[] = []): AiaoRxGrantState[] => {
  const state = local.stubEntityRepository(AiaoRxGrantState, rows);
  vi.mocked(state.create).mockImplementation(async row => {
    rows.push(row as AiaoRxGrantState);
    return row;
  });
  vi.mocked(state.update).mockImplementation(async (row, fields) => Object.assign(row, fields));
  return rows;
};

/** 第一次问远端挂起、第二次立即交回 `second`；返回放行第一次的函数 */
const interleave = (remote: RemoteMock, second: readonly AiaoRxGrant[]) => {
  let releaseFirst!: (grants: readonly AiaoRxGrant[]) => void;
  remote.callerGrants
    ?.mockImplementationOnce(() => new Promise(resolve => (releaseFirst = resolve)))
    .mockImplementationOnce(async () => second);
  return (grants: readonly AiaoRxGrant[]) => releaseFirst(grants);
};

describe('交错的刷新：后开始的那次胜出', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('先开始的那次晚到：本地库里那一行也不被它改写，离线重开读回的是后一次', async () => {
    const { rx, local, remote } = setup();
    const rows = persistent(local);
    await rx.connect('sqlite');
    const releaseFirst = interleave(remote, READ_ONLY);

    const first = rx.grants.refresh();
    await vi.waitFor(() => expect(remote.callerGrants).toHaveBeenCalledTimes(1));
    await rx.grants.refresh();
    releaseFirst(REMOTE_GRANTS);
    await first;

    expect(rx.grants.snapshot.has('tenant:a', 'edit')).toBe(false);
    expect(rows).toHaveLength(1);
    expect(rows[0].grants).toEqual(READ_ONLY);
    const reopened = setup();
    reopened.local.stubEntityRepository(AiaoRxGrantState, rows);
    await reopened.rx.grants.load(reopened.local);
    expect(reopened.rx.grants.snapshot.has('tenant:a', 'read')).toBe(true);
    expect(reopened.rx.grants.snapshot.has('tenant:a', 'edit')).toBe(false);
  });

  it('两次刷新开始于同一毫秒：照样按开始的先后，不拿墙上时钟打平', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-28T00:00:00.000Z'));
    const { rx, local, remote } = setup();
    const rows = persistent(local);
    await rx.connect('sqlite');
    const releaseFirst = interleave(remote, READ_ONLY);

    const first = rx.grants.refresh();
    await vi.waitFor(() => expect(remote.callerGrants).toHaveBeenCalledTimes(1));
    await rx.grants.refresh();
    releaseFirst(REMOTE_GRANTS);
    await first;

    expect(rx.grants.snapshot.has('tenant:a', 'edit')).toBe(false);
    expect(rows[0].grants).toEqual(READ_ONLY);
  });

  it('后一次的内容与当前相同：照样记下它更新，夹在中间、晚到的旧结果不被采用', async () => {
    const { rx, remote } = setup();
    remote.callerGrants?.mockResolvedValueOnce(READ_ONLY);
    await rx.grants.refresh();
    const releaseFirst = interleave(remote, READ_ONLY);

    const first = rx.grants.refresh();
    await vi.waitFor(() => expect(remote.callerGrants).toHaveBeenCalledTimes(2));
    await rx.grants.refresh();
    releaseFirst(REMOTE_GRANTS);
    await first;

    expect(rx.grants.snapshot.has('tenant:a', 'edit')).toBe(false);
  });

  it('内容不变的刷新推进取得时间，但不发快照事件', async () => {
    const { rx } = setup();
    await rx.grants.refresh();
    const before = rx.grants.snapshot;
    const events: AiaoRxGrantSnapshot[] = [];
    const subscription = rx.grants.snapshot$.subscribe(snapshot => events.push(snapshot));

    await rx.grants.refresh();
    subscription.unsubscribe();

    expect(rx.grants.snapshot.equals(before)).toBe(true);
    expect(Number(rx.grants.snapshot.updatedAt)).toBeGreaterThan(Number(before.updatedAt));
    expect(events).toEqual([before]);
  });

  it('共享本地库的另一个实例刚写下更新的一行：不改写它，内存采用库里那一份', async () => {
    const { rx, local } = setup();
    const newer = Object.assign(rx.entityManager.instantiate(AiaoRxGrantState), {
      id: RX_GRANT_STATE_ID,
      source: 'remote',
      grants: READ_ONLY,
      updatedAt: new Date(Date.now() + 60_000)
    });
    const rows = persistent(local, [newer]);
    await rx.connect('sqlite');

    await rx.grants.refresh();

    expect(rows).toEqual([newer]);
    expect(rows[0].grants).toEqual(READ_ONLY);
    expect(rx.grants.snapshot.has('tenant:a', 'read')).toBe(true);
    expect(rx.grants.snapshot.has('tenant:a', 'edit')).toBe(false);
  });
});
