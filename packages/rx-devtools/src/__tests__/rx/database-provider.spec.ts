/**
 * AiaoRx `database` provider（US-904 阶段 D AC#46）。
 *
 * @remarks
 * 这个 provider 是三端共用的：`runtime` 只进 descriptor 的显示字段，其余一律同构。
 * 因此 descriptor 用例把 `electron` 与 `browser` 两份并排比对——除 `runtime` 外必须逐字段相等，
 * 任何「按 runtime 分叉」的实现都会在这里变红。
 */

import type { EntityType } from '@aiao/rx';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RX_EVENT_TYPES } from '../../connector-events.js';
import type { DevToolsEntityMetadata, GetEntityMetadataFn } from '../../connector-types.js';
import type { DevToolsProviderResult } from '../../provider/types.js';
import { createDevToolsAiaoRxDatabaseProvider } from '../../rx/database-provider.js';
import { createMockAiaoRx, listenerCount, MOCK_DB_NAME, MOCK_VERSION, type MockAiaoRx } from '../fixtures/mock-rx.js';

class Article {}
class Comment {}
class BranchEntity {}

const ARTICLE = Article as unknown as EntityType;
const COMMENT = Comment as unknown as EntityType;
const BRANCH = BranchEntity as unknown as EntityType;

const METADATA = new Map<EntityType, DevToolsEntityMetadata>([
  [ARTICLE, { name: 'Article', namespace: 'public', encryptedPropertyMap: new Map([['body', null]]) }],
  [COMMENT, { name: 'Comment', namespace: 'public' }],
  [BRANCH, { name: 'AiaoRxBranch', namespace: 'rx' }]
]);

const metadataReader =
  (table: ReadonlyMap<EntityType, DevToolsEntityMetadata>): GetEntityMetadataFn =>
  entity =>
    table.get(entity);

/** 造一个同步吐出 `documents` 的 repository；`calls` 收下每次查询的 limit。 */
function repositoryOf(documents: readonly unknown[], calls: (number | undefined)[] = []) {
  return {
    find(options: { limit?: number }) {
      calls.push(options.limit);
      return {
        subscribe(callback: (data: unknown[]) => void) {
          callback([...documents]);
          return { unsubscribe: () => undefined };
        }
      };
    }
  };
}

/** 按实体分派的 entityManager：没登记的实体拿到空 repository。 */
function entityManagerOf(table: ReadonlyMap<EntityType, readonly unknown[]>, calls: (number | undefined)[] = []) {
  return { getRepository: (entity: EntityType) => repositoryOf(table.get(entity) ?? [], calls) };
}

function expectOk(result: DevToolsProviderResult): Record<string, unknown> {
  expect(result.outcome).toBe('ok');
  if (result.outcome !== 'ok') throw new Error('unreachable');
  return result.result as Record<string, unknown>;
}

function expectFailed(result: DevToolsProviderResult): string {
  expect(result.outcome).toBe('failed');
  if (result.outcome !== 'failed') throw new Error('unreachable');
  return result.error.code;
}

describe('AiaoRX database provider（AC#46）', () => {
  let rx: MockAiaoRx;
  let emitted: { eventType: string; data: unknown }[];

  /** 显式指定实例——`undefined` 表示「还没 init」，不能写成默认参数（传 undefined 会落回默认值）。 */
  const createWith = (instance: MockAiaoRx | undefined, runtime: 'browser' | 'electron' = 'electron') =>
    createDevToolsAiaoRxDatabaseProvider({
      getAiaoRx: () => instance,
      getEntityMetadata: metadataReader(METADATA),
      runtime,
      emitEvent: (eventType, data) => emitted.push({ eventType, data })
    });

  const create = (runtime: 'browser' | 'electron' = 'electron') => createWith(rx, runtime);

  beforeEach(() => {
    emitted = [];
    // 夹具默认的 repository 从不回调，查询会一直挂到超时；这里换成「同步回空集」的版本。
    rx = createMockAiaoRx({
      config: { dbName: MOCK_DB_NAME, entities: [ARTICLE, COMMENT, BRANCH] },
      entityManager: entityManagerOf(new Map())
    });
  });

  it('descriptor 宣告全部七个语义操作，runtime 只影响显示', () => {
    const electron = create('electron').descriptor;
    const browser = create('browser').descriptor;

    expect(electron.domain).toBe('database');
    expect(electron.kind).toBe('rx');
    expect(electron.operations).toEqual([
      'inspect',
      'query',
      'events',
      'get-branches',
      'switch-branch',
      'create-branch',
      'delete-branch'
    ]);
    // 数据库领域没有字节传输：声明非零上限等于允许对端在这个领域上发起 transfer。
    expect(electron.limits.maxTransferBytes).toBe(0);
    expect(electron.runtime).toBe('electron');
    expect(browser.runtime).toBe('browser');
    expect({ ...electron, runtime: 'browser' }).toEqual(browser);
  });

  it('inspect 回库名、版本与实体清单（含加密字段）', async () => {
    const result = expectOk(await create().invoke('inspect', {}));

    expect(result['dbName']).toBe(MOCK_DB_NAME);
    expect(result['version']).toBe(MOCK_VERSION);
    expect(result['entities']).toEqual([
      { name: 'Article', namespace: 'public', encryptedFields: ['body'] },
      { name: 'Comment', namespace: 'public', encryptedFields: [] },
      { name: 'AiaoRxBranch', namespace: 'rx', encryptedFields: [] }
    ]);
  });

  it('AiaoRX 未就绪时回 provider_unavailable，而不是空结果', async () => {
    expect(expectFailed(await createWith(undefined).invoke('inspect', {}))).toBe('provider_unavailable');
    expect(expectFailed(await createWith(undefined).invoke('query', { entityName: 'Article' }))).toBe(
      'provider_unavailable'
    );
    expect(expectFailed(await createWith(undefined).invoke('get-branches', {}))).toBe('provider_unavailable');
    expect(expectFailed(await createWith(undefined).invoke('switch-branch', { id: 'main' }))).toBe(
      'provider_unavailable'
    );
  });

  it('query 按 limit 取数并遮罩加密字段', async () => {
    const calls: (number | undefined)[] = [];
    rx = createMockAiaoRx({
      config: { dbName: MOCK_DB_NAME, entities: [ARTICLE] },
      entityManager: entityManagerOf(new Map([[ARTICLE, [{ id: '1', body: 'secret', title: 'ok' }]]]), calls)
    });

    const result = expectOk(await create().invoke('query', { entityName: 'Article', limit: 5 }));

    expect(calls).toEqual([5]);
    expect(result['entityName']).toBe('Article');
    expect(result['encryptedFields']).toEqual(['body']);
    expect(result['documents']).toEqual([{ id: '1', body: '[encrypted]', title: 'ok' }]);
  });

  it('未知实体回 resource_not_found，重名且未指定 namespace 回 resource_conflict', async () => {
    expect(expectFailed(await create().invoke('query', { entityName: 'Nope' }))).toBe('resource_not_found');
    expect(expectFailed(await create().invoke('query', {}))).toBe('invalid_path');

    const ambiguous = new Map(METADATA);
    ambiguous.set(COMMENT, { name: 'Article', namespace: 'private' });
    const provider = createDevToolsAiaoRxDatabaseProvider({
      getAiaoRx: () => rx,
      getEntityMetadata: metadataReader(ambiguous),
      runtime: 'electron',
      emitEvent: () => undefined
    });

    expect(expectFailed(await provider.invoke('query', { entityName: 'Article' }))).toBe('resource_conflict');
    // 指定 namespace 即可消歧，不该被上一条的歧义状态污染。
    expect(expectOk(await provider.invoke('query', { entityName: 'Article', namespace: 'private' }))['namespace']).toBe(
      'private'
    );
  });

  it('查询订阅报错时映射成 provider 错误，且不泄漏原文', async () => {
    rx = createMockAiaoRx({
      config: { dbName: MOCK_DB_NAME, entities: [ARTICLE] },
      entityManager: {
        getRepository: () => ({
          find: () => {
            throw new Error('SELECT * FROM article WHERE token = "secret"');
          }
        })
      }
    });

    const result = await create().invoke('query', { entityName: 'Article' });

    expect(result.outcome).toBe('failed');
    if (result.outcome !== 'failed') throw new Error('unreachable');
    expect(result.error.code).toBe('operation_failed');
    expect(result.error.message).toBeUndefined();
  });

  it('events 订阅全部 RX_EVENT_TYPES 并逐类派发', async () => {
    const provider = create();
    const result = expectOk(await provider.invoke('events', {}));

    expect(result['eventTypes']).toBe(RX_EVENT_TYPES.length);
    expect(listenerCount(rx)).toBe(RX_EVENT_TYPES.length);

    for (const type of RX_EVENT_TYPES) rx.emit(type, { type });
    expect(emitted.map(entry => entry.eventType)).toEqual([...RX_EVENT_TYPES]);

    provider.dispose();
    expect(listenerCount(rx)).toBe(0);
  });

  it('派发出去的事件已按实体加密字段遮罩', async () => {
    const provider = create();
    await provider.invoke('events', {});

    rx.emit('ENTITY_LOCAL_CREATE', {
      type: 'ENTITY_LOCAL_CREATE',
      entities: [{ entity: 'Article', namespace: 'public', data: { id: '1', body: 'secret', title: 'ok' } }]
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0].data).toMatchObject({
      entities: [{ entity: 'Article', data: { id: '1', body: '[encrypted]', title: 'ok' } }]
    });
    provider.dispose();
  });

  it('events 重复调用不重复订阅', async () => {
    const provider = create();
    await provider.invoke('events', {});
    await provider.invoke('events', {});

    expect(listenerCount(rx)).toBe(RX_EVENT_TYPES.length);
    provider.dispose();
  });

  it('get-branches 回 id 与激活态；没有分支实体时回 resource_not_found', async () => {
    rx = createMockAiaoRx({
      config: { dbName: MOCK_DB_NAME, entities: [ARTICLE, BRANCH] },
      entityManager: entityManagerOf(
        new Map([
          [
            BRANCH,
            [
              { id: 'main', activated: true },
              { id: 'feature', activated: false }
            ]
          ]
        ])
      )
    });

    expect(expectOk(await create().invoke('get-branches', {}))['branches']).toEqual([
      { id: 'main', activated: true },
      { id: 'feature', activated: false }
    ]);

    // 没装版本插件时必须是可判别的失败：回空数组等于把「不支持分支」谎报成「一个分支都没有」。
    rx = createMockAiaoRx({ config: { dbName: MOCK_DB_NAME, entities: [ARTICLE] } });
    expect(expectFailed(await create().invoke('get-branches', {}))).toBe('resource_not_found');
  });

  it('分支三个写操作走 versionManager，缺 id 回 invalid_path', async () => {
    const switchBranch = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined);
    const createBranch = vi.fn<(value: string) => Promise<unknown>>().mockResolvedValue({});
    const removeBranch = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined);
    rx = createMockAiaoRx({ versionManager: { switchBranch, createBranch, removeBranch } });
    const provider = create();

    expect(expectOk(await provider.invoke('switch-branch', { id: 'feature' }))).toEqual({ id: 'feature' });
    expect(expectOk(await provider.invoke('create-branch', { id: 'feature' }))).toEqual({ id: 'feature' });
    expect(expectOk(await provider.invoke('delete-branch', { id: 'feature' }))).toEqual({ id: 'feature' });
    expect(switchBranch).toHaveBeenCalledWith('feature');
    expect(createBranch).toHaveBeenCalledWith('feature');
    expect(removeBranch).toHaveBeenCalledWith('feature');

    expect(expectFailed(await provider.invoke('switch-branch', {}))).toBe('invalid_path');
    expect(expectFailed(await provider.invoke('create-branch', { id: '' }))).toBe('invalid_path');
    expect(expectFailed(await provider.invoke('delete-branch', { id: 42 }))).toBe('invalid_path');
    expect(switchBranch).toHaveBeenCalledTimes(1);
  });

  // 与上面 `get-branches` 的 `resource_not_found` 同调，但缺的东西不同：那里缺的是某个分支
  // 实体，这里缺的是这台宿主的**能力** —— 历史 / 分支子系统自 US-025 阶段 C 起随
  // `@aiao/rx-plugin-history` 走，宿主没装就没有这个槽位。让一次没发生的写回 `ok` 是最坏的
  // 一种谎报：面板会照着它刷新 UI，而库里什么都没变。
  it('宿主没装历史插件时三个写操作回 provider_unsupported', async () => {
    rx = createMockAiaoRx({ versionManager: undefined });
    const provider = create();

    expect(expectFailed(await provider.invoke('switch-branch', { id: 'feature' }))).toBe('provider_unsupported');
    expect(expectFailed(await provider.invoke('create-branch', { id: 'feature' }))).toBe('provider_unsupported');
    expect(expectFailed(await provider.invoke('delete-branch', { id: 'feature' }))).toBe('provider_unsupported');
  });

  it('versionManager 抛错时映射成脱敏的 provider 错误', async () => {
    rx = createMockAiaoRx({
      versionManager: {
        switchBranch: () => Promise.reject(new Error('boom at /Users/secret/db.sqlite')),
        createBranch: () => Promise.resolve({}),
        removeBranch: () => Promise.resolve()
      }
    });

    const result = await create().invoke('switch-branch', { id: 'feature' });

    expect(result.outcome).toBe('failed');
    if (result.outcome !== 'failed') throw new Error('unreachable');
    expect(result.error.code).toBe('operation_failed');
    // 平台异常原文里带绝对路径，映射层结构上不转发 message。
    expect(result.error.message).toBeUndefined();
  });

  it('未声明的操作回 provider_unsupported', async () => {
    expect(expectFailed(await create().invoke('export', {}))).toBe('provider_unsupported');
    expect(expectFailed(await create().invoke('list', {}))).toBe('provider_unsupported');
  });

  // 端口合同：`getAiaoRx()` 的返回值可以在运行期变化，事件订阅要跟着当前实例走。
  // 只在 `events` 里换绑时，旧库事件继续混进面板、新库事件无人转发，旧实例还被监听器拖住无法回收。
  describe('运行期换实例', () => {
    const articleCreated = (id: string) => ({
      type: 'ENTITY_LOCAL_CREATE',
      entities: [{ entity: 'Article', namespace: 'public', data: { id, body: 'secret', title: id } }]
    });

    /** 两个互不相干的库；用例改写 `state.current` 模拟宿主在运行期换实例。 */
    const createSwitchable = () => {
      const oldDb = createMockAiaoRx({
        config: { dbName: 'old-db', entities: [ARTICLE] },
        entityManager: entityManagerOf(new Map([[ARTICLE, [{ id: 'o1', body: 'secret', title: 'old' }]]]))
      });
      const newDb = createMockAiaoRx({
        config: { dbName: 'new-db', entities: [ARTICLE] },
        entityManager: entityManagerOf(new Map([[ARTICLE, [{ id: 'n1', body: 'secret', title: 'new' }]]]))
      });
      const state: { current: MockAiaoRx | undefined } = { current: oldDb };
      const provider = createDevToolsAiaoRxDatabaseProvider({
        getAiaoRx: () => state.current,
        getEntityMetadata: metadataReader(METADATA),
        runtime: 'electron',
        emitEvent: (eventType, data) => emitted.push({ eventType, data })
      });
      return { oldDb, newDb, state, provider };
    };

    it('开启事件后换实例：inspect / query 回新库，只转发新库事件，dispose 后两侧都不留监听', async () => {
      const { oldDb, newDb, state, provider } = createSwitchable();
      await provider.invoke('events', {});
      expect(expectOk(await provider.invoke('inspect', {}))['dbName']).toBe('old-db');
      state.current = newDb;

      expect(expectOk(await provider.invoke('inspect', {}))['dbName']).toBe('new-db');
      expect(expectOk(await provider.invoke('query', { entityName: 'Article' }))['documents']).toEqual([
        { id: 'n1', body: '[encrypted]', title: 'new' }
      ]);
      expect(listenerCount(oldDb)).toBe(0);
      expect(listenerCount(newDb)).toBe(RX_EVENT_TYPES.length);

      oldDb.emit('ENTITY_LOCAL_CREATE', articleCreated('from-old'));
      expect(emitted).toEqual([]);

      newDb.emit('ENTITY_LOCAL_CREATE', articleCreated('from-new'));
      expect(emitted).toHaveLength(1);
      expect(emitted[0].data).toMatchObject({
        entities: [{ entity: 'Article', data: { id: 'from-new', body: '[encrypted]', title: 'from-new' } }]
      });

      provider.dispose();
      expect(listenerCount(oldDb)).toBe(0);
      expect(listenerCount(newDb)).toBe(0);
    });

    it('换实例后、下一次操作之前旧库发来的事件不转发，订阅随即换到当前实例', async () => {
      const { oldDb, newDb, state, provider } = createSwitchable();
      await provider.invoke('events', {});
      state.current = newDb;

      oldDb.emit('ENTITY_LOCAL_CREATE', articleCreated('from-old'));

      expect(emitted).toEqual([]);
      expect(listenerCount(oldDb)).toBe(0);
      expect(listenerCount(newDb)).toBe(RX_EVENT_TYPES.length);

      newDb.emit('ENTITY_LOCAL_CREATE', articleCreated('from-new'));
      expect(emitted.map(entry => entry.eventType)).toEqual(['ENTITY_LOCAL_CREATE']);

      provider.dispose();
      expect(listenerCount(newDb)).toBe(0);
    });

    it('实例回到未就绪时摘掉旧监听；重新就绪后不必再调 events 即恢复订阅', async () => {
      const { oldDb, newDb, state, provider } = createSwitchable();
      await provider.invoke('events', {});

      state.current = undefined;
      expect(expectFailed(await provider.invoke('inspect', {}))).toBe('provider_unavailable');
      expect(listenerCount(oldDb)).toBe(0);

      state.current = newDb;
      expectOk(await provider.invoke('inspect', {}));
      expect(listenerCount(newDb)).toBe(RX_EVENT_TYPES.length);

      provider.dispose();
      expect(listenerCount(newDb)).toBe(0);
    });

    it('没开过事件或已 dispose 时，换实例不会自行订阅', async () => {
      const { oldDb, newDb, state, provider } = createSwitchable();
      state.current = newDb;
      expectOk(await provider.invoke('inspect', {}));
      expect(listenerCount(newDb)).toBe(0);

      await provider.invoke('events', {});
      provider.dispose();
      state.current = oldDb;
      expectOk(await provider.invoke('inspect', {}));

      expect(listenerCount(oldDb)).toBe(0);
      expect(listenerCount(newDb)).toBe(0);
    });
  });
});
