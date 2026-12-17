import type { AiaoRx, AiaoRxEntityLocalEventData, EntityMetadata, EntityType, UUID } from '@aiao/rx';
import {
  Entity,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_NEW_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  registerSystemEntities,
  WorktreeTableSet
} from '@aiao/rx';
import { LifecycleScope } from '@aiao/utils';
import { delMany, entries, setMany } from 'idb-keyval';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AiaoRxPluginWorkspace,
  aiaoRxPluginWorkspace,
  get_cache_id,
  WorkspaceFlushError,
  type WorkspaceCacheId
} from '../AiaoRxPluginWorkspace.js';
import { aiaoRxPluginWorkspace as exportedFactory } from '../index.js';
import { createWorkspaceStore } from '../workspace-store.js';

const idbState = vi.hoisted(() => ({
  store: new Map<IDBValidKey, unknown>(),
  stores: [] as Array<{ close: () => void }>
}));

vi.mock('../workspace-store.js', () => ({
  createWorkspaceStore: vi.fn(() => {
    const store = Object.assign(() => Promise.resolve(undefined), { close: vi.fn() });
    idbState.stores.push(store);
    return store;
  })
}));

vi.mock('idb-keyval', () => ({
  entries: vi.fn(async () => Array.from(idbState.store.entries())),
  setMany: vi.fn(async (items: Array<[IDBValidKey, unknown]>) => {
    items.forEach(([key, value]) => idbState.store.set(key, value));
  }),
  delMany: vi.fn(async (keys: IDBValidKey[]) => {
    keys.forEach(key => idbState.store.delete(key));
  })
}));

const entriesMock = vi.mocked(entries);
const setManyMock = vi.mocked(setMany);
const delManyMock = vi.mocked(delMany);
const createWorkspaceStoreMock = vi.mocked(createWorkspaceStore);

const TODO_ID_1: UUID = '00000000-0000-0000-0000-000000000001';
const TODO_ID_2: UUID = '00000000-0000-0000-0000-000000000002';
const UNKNOWN_ID: UUID = '00000000-0000-0000-0000-000000000003';
const MockEntity = class MockEntity {} as unknown as EntityType;

type TestEntityEventData = {
  type: 'NEW' | 'INSERT' | 'DELETE';
  namespace: string;
  entity: string;
  id: UUID;
  patch: Record<string, unknown> | null;
  inversePatch: Record<string, unknown> | null;
  recordAt: Date;
  origin?: 'cross-tab';
  /** 写在哪套可写检出位的影子表上（US-314 B2.3）；缺省是主表集 */
  tableSetSuffix?: string;
};

type TestEntityEvent = {
  type: string;
  entities: TestEntityEventData[];
};

type TestEventListener = (event: TestEntityEvent) => void;
type TestEntityRef = Record<string, unknown>;

function createMockAiaoRx() {
  const listeners = new Map<string, Set<TestEventListener>>();
  const getEntityType = vi.fn<(entity: string, namespace?: string) => EntityType | undefined>(() => undefined);
  // 只给草稿收录判定用：默认 schema 里查不到，按未知实体照收。
  const getEntityMetadata = vi.fn<(entity: string, namespace: string) => Pick<EntityMetadata, 'log'> | undefined>(
    () => undefined
  );
  const createEntityRef = vi.fn((_EntityType: EntityType, data: Record<string, unknown>): TestEntityRef => ({
    ...data
  }));
  const getEntityRef = vi.fn<(_EntityType: EntityType, id: UUID) => TestEntityRef | undefined>(() => undefined);
  const removeEntityCache = vi.fn<(entity: TestEntityRef) => void>();
  const save = vi.fn(async (entity: TestEntityRef) => entity);
  const saveMany = vi.fn(async (entities: TestEntityRef[]) => entities);
  const addEventListener = vi.fn((type: string, listener: TestEventListener) => {
    const typeListeners = listeners.get(type) ?? new Set<TestEventListener>();
    typeListeners.add(listener);
    listeners.set(type, typeListeners);
  });
  const removeEventListener = vi.fn((type: string, listener: TestEventListener) => {
    listeners.get(type)?.delete(listener);
  });
  // 与真实 AiaoRx 同序：`worktreeTableSet` 先换成新的一套，`worktreeTableSet$` 的订阅方再收到信号
  const worktreeTableSet$ = new BehaviorSubject<WorktreeTableSet>(WorktreeTableSet.MAIN);

  return {
    config: { dbName: 'test-db' },
    get worktreeTableSet() {
      return worktreeTableSet$.value;
    },
    worktreeTableSet$,
    schemaManager: { getEntityType, getEntityMetadata },
    entityManager: {
      createEntityRef,
      getEntityRef,
      removeEntityCache,
      save,
      saveMany
    },
    addEventListener,
    removeEventListener,
    dispatchEvent(event: TestEntityEvent) {
      listeners.get(event.type)?.forEach(listener => listener(event));
    },
    listeners
  };
}

type MockAiaoRx = ReturnType<typeof createMockAiaoRx>;

const asAiaoRx = (rx: MockAiaoRx) => rx as unknown as AiaoRx;
const asLocalEventData = (data: TestEntityEventData) => data as unknown as AiaoRxEntityLocalEventData;
const cacheId = (entity: string, id: UUID) => `default:${entity}:${id}` as WorkspaceCacheId;

function newEventData(id: UUID, patch: Record<string, unknown> = {}): TestEntityEventData {
  return {
    type: 'NEW',
    namespace: 'default',
    entity: 'Todo',
    id,
    patch: { id, ...patch },
    inversePatch: null,
    recordAt: new Date()
  };
}

function createEventData(id: UUID, patch: Record<string, unknown> = {}): TestEntityEventData {
  return {
    type: 'INSERT',
    namespace: 'default',
    entity: 'Todo',
    id,
    patch: { id, ...patch },
    inversePatch: null,
    recordAt: new Date()
  };
}

function removeEventData(id: UUID): TestEntityEventData {
  return {
    type: 'DELETE',
    namespace: 'default',
    entity: 'Todo',
    id,
    patch: null,
    inversePatch: { id, title: 'removed' },
    recordAt: new Date()
  };
}

function dispatch(rx: MockAiaoRx, type: string, data: TestEntityEventData) {
  rx.dispatchEvent({ type, entities: [data] });
}

function resetIdbMocks() {
  idbState.store.clear();
  idbState.stores.length = 0;
  vi.clearAllMocks();
  entriesMock.mockImplementation(async () => Array.from(idbState.store.entries()));
  setManyMock.mockImplementation(async items => {
    items.forEach(([key, value]) => idbState.store.set(key, value));
  });
  delManyMock.mockImplementation(async keys => {
    keys.forEach(key => idbState.store.delete(key));
  });
}

class BroadcastChannelStub {
  #messageListener: ((event: MessageEvent<unknown>) => void) | undefined;
  static instances: BroadcastChannelStub[] = [];
  readonly postMessage = vi.fn<(message: unknown) => void>();
  readonly close = vi.fn(() => undefined);

  constructor(readonly name: string) {
    BroadcastChannelStub.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent<unknown>) => void) {
    if (type === 'message') this.#messageListener = listener;
  }

  removeEventListener(type: string, listener: (event: MessageEvent<unknown>) => void) {
    if (type === 'message' && this.#messageListener === listener) this.#messageListener = undefined;
  }

  emit(data: unknown) {
    this.#messageListener?.({ data } as MessageEvent<unknown>);
  }
}

/**
 * 建插件并配一条独立的连接纪元作用域。
 *
 * 纪元资源（store、BroadcastChannel、任务泵、实体监听器）都在 `install()` 里登记，
 * 因此断开连接在用例里就是 `await scope.dispose()`；构造函数只发布 `rx.workspace`。
 */
function createScoped(rx: MockAiaoRx, options?: { autoSave?: boolean }) {
  const plugin = new AiaoRxPluginWorkspace(asAiaoRx(rx), options);
  return { plugin, scope: new LifecycleScope('workspace-spec') };
}

/** {@link createScoped} 加一次立即安装，供不关心 `install()` 返回值的用例使用。 */
function installScoped(rx: MockAiaoRx, options?: { autoSave?: boolean }) {
  const scoped = createScoped(rx, options);
  return { ...scoped, ready: scoped.plugin.install(scoped.scope) };
}

beforeEach(() => {
  resetIdbMocks();
  BroadcastChannelStub.instances = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AiaoRxPluginWorkspace', () => {
  let rx: MockAiaoRx;
  let plugin: AiaoRxPluginWorkspace;
  let scope: LifecycleScope;

  beforeEach(() => {
    rx = createMockAiaoRx();
    ({ plugin, scope } = installScoped(rx));
  });

  afterEach(async () => {
    await scope.dispose();
  });

  it('has the workspace name and package entrypoint', () => {
    expect(plugin.name).toBe('workspace');
    expect(plugin.lifecycle).toBe('scoped');
    expect(exportedFactory).toBe(aiaoRxPluginWorkspace);
  });

  it('registers and removes entity event listeners', async () => {
    expect(rx.addEventListener).toHaveBeenCalledWith(ENTITY_LOCAL_NEW_EVENT, expect.any(Function));
    expect(rx.addEventListener).toHaveBeenCalledWith(ENTITY_LOCAL_REMOVE_EVENT, expect.any(Function));
    expect(rx.addEventListener).toHaveBeenCalledWith(ENTITY_LOCAL_CREATE_EVENT, expect.any(Function));

    await scope.dispose();

    expect(rx.removeEventListener).toHaveBeenCalledWith(ENTITY_LOCAL_NEW_EVENT, expect.any(Function));
    expect(rx.removeEventListener).toHaveBeenCalledWith(ENTITY_LOCAL_REMOVE_EVENT, expect.any(Function));
    expect(rx.removeEventListener).toHaveBeenCalledWith(ENTITY_LOCAL_CREATE_EVENT, expect.any(Function));
  });

  it('构造只发布身份，纪元资源要等到 install()', () => {
    const bare = createMockAiaoRx();
    const barePlugin = new AiaoRxPluginWorkspace(asAiaoRx(bare));

    // 身份属性摘不掉，属于注册期；监听器与 store 属于连接纪元
    expect(Object.getOwnPropertyDescriptor(bare, 'workspace')?.value).toBe(barePlugin);
    expect(bare.addEventListener).not.toHaveBeenCalled();
  });

  it('断开重连后是全新的纪元资源，同一个实例继续可用', async () => {
    dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Epoch 1' }));
    expect(plugin.cacheCount).toBe(1);

    await scope.dispose();
    // 纪元草稿随纪元一起丢弃，changes$ 不会因此完成
    expect(plugin.cacheCount).toBe(0);

    scope = new LifecycleScope('workspace-spec-epoch-2');
    await plugin.install(scope);

    dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_2, { title: 'Epoch 2' }));
    expect(plugin.cacheCount).toBe(1);
    expect(idbState.stores).toHaveLength(2);
  });

  it('attaches itself as a non-writable rx property', () => {
    expect(Object.getOwnPropertyDescriptor(rx, 'workspace')).toMatchObject({
      value: plugin,
      configurable: false,
      enumerable: false,
      writable: false
    });
  });

  describe('event handling', () => {
    it('caches a new entity', () => {
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Test' }));

      expect(plugin.cacheCount).toBe(1);
      expect(plugin.list()[0]?.data).toMatchObject({ id: TODO_ID_1, title: 'Test' });
    });

    it('ignores malformed entity event data', () => {
      rx.dispatchEvent({
        type: ENTITY_LOCAL_NEW_EVENT,
        entities: [{ ...newEventData(TODO_ID_1), entity: '' }]
      });

      expect(plugin.cacheCount).toBe(0);
    });

    it.each(['AiaoRxBranch', 'AiaoRxChange', 'AiaoRxMigration', 'AiaoRxSync'])(
      '忽略系统实体 %s 的 NEW 事件',
      entity => {
        rx.dispatchEvent({
          type: ENTITY_LOCAL_NEW_EVENT,
          entities: [{ ...newEventData(TODO_ID_1), namespace: 'rx', entity }]
        });

        expect(plugin.cacheCount).toBe(0);
      }
    );

    it('不误伤 rx namespace 下的自定义实体', () => {
      rx.dispatchEvent({
        type: ENTITY_LOCAL_NEW_EVENT,
        entities: [{ ...newEventData(TODO_ID_1), namespace: 'rx', entity: 'CustomEntity' }]
      });

      expect(plugin.cacheCount).toBe(1);
    });

    it('stores an empty patch when NEW event patch is not an object', async () => {
      rx.dispatchEvent({
        type: ENTITY_LOCAL_NEW_EVENT,
        entities: [{ ...newEventData(TODO_ID_1), patch: null }]
      });

      expect(plugin.list()[0]?.data).toEqual({});
      await plugin.flush();
      expect(idbState.store.get(cacheId('Todo', TODO_ID_1))).toEqual({});
    });

    it('removes a cached entity on remove', () => {
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Test' }));
      dispatch(rx, ENTITY_LOCAL_REMOVE_EVENT, removeEventData(TODO_ID_1));

      expect(plugin.cacheCount).toBe(0);
    });

    it('removes a cached entity after database creation', () => {
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Test' }));
      dispatch(rx, ENTITY_LOCAL_CREATE_EVENT, createEventData(TODO_ID_1, { title: 'Test' }));

      expect(plugin.cacheCount).toBe(0);
    });

    /**
     * ENTITY_LOCAL_CREATE_EVENT / ENTITY_LOCAL_REMOVE_EVENT 是全局事件：数据库的每一次
     * INSERT/DELETE（含远端同步落库、批量导入、其它 tab 经网关转发的变更）都会派发，
     * 绝大多数与本插件的草稿缓存毫无关系。`#delete()` 不做存在性判断就无条件生效，
     * 会让这些无关事件也污染 `#need_delete_ids` 并触发一次多余的 IndexedDB 删除事务
     * 与一次 `changes$` 发射。
     */
    it('与草稿缓存无关的 CREATE/REMOVE 事件不得触发多余的删除事务或变更通知', async () => {
      const changes = vi.fn();
      const subscription = plugin.changes$.subscribe(changes);

      dispatch(rx, ENTITY_LOCAL_CREATE_EVENT, createEventData(UNKNOWN_ID, { title: 'unrelated insert' }));
      dispatch(rx, ENTITY_LOCAL_REMOVE_EVENT, removeEventData(UNKNOWN_ID));
      await plugin.flush();

      expect(changes).not.toHaveBeenCalled();
      expect(setManyMock).not.toHaveBeenCalled();
      expect(delManyMock).not.toHaveBeenCalled();

      subscription.unsubscribe();
    });
  });

  describe('public API', () => {
    it('lists cached entities without exposing mutable internal data', () => {
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Test', completed: false }));

      const listed = plugin.list();
      listed[0]!.data.title = 'mutated outside';

      expect(plugin.list()).toEqual([
        {
          cacheId: cacheId('Todo', TODO_ID_1),
          namespace: 'default',
          entity: 'Todo',
          id: TODO_ID_1,
          data: { id: TODO_ID_1, title: 'Test', completed: false }
        }
      ]);
    });

    it('discards a draft and removes its entity cache', () => {
      const entityRef = { id: TODO_ID_1 };
      rx.schemaManager.getEntityType.mockReturnValue(MockEntity);
      rx.entityManager.getEntityRef.mockReturnValue(entityRef);
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Test' }));

      expect(plugin.discard(cacheId('Todo', TODO_ID_1))).toBe(true);
      expect(plugin.discard(cacheId('Todo', TODO_ID_1))).toBe(false);
      expect(rx.entityManager.removeEntityCache).toHaveBeenCalledWith(entityRef);
    });

    it('discards drafts without registered entity types or entity refs', () => {
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'orphan' }));
      expect(plugin.discard(cacheId('Todo', TODO_ID_1))).toBe(true);
      expect(rx.entityManager.removeEntityCache).not.toHaveBeenCalled();

      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_2, { title: 'no-ref' }));
      rx.schemaManager.getEntityType.mockReturnValue(MockEntity);
      rx.entityManager.getEntityRef.mockReturnValue(undefined);
      expect(plugin.discard(cacheId('Todo', TODO_ID_2))).toBe(true);
      expect(rx.entityManager.removeEntityCache).not.toHaveBeenCalled();
    });

    it('emits changes when cache state changes', () => {
      const changes = vi.fn();
      const subscription = plugin.changes$.subscribe(changes);

      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1));

      expect(changes).toHaveBeenCalledTimes(1);
      subscription.unsubscribe();
    });
  });

  describe('flush', () => {
    it('returns immediately when no changes are queued', async () => {
      await expect(plugin.flush()).resolves.toBeUndefined();

      expect(setManyMock).not.toHaveBeenCalled();
      expect(delManyMock).not.toHaveBeenCalled();
    });

    it('persists changes added while another flush is pending', async () => {
      let resolveFirstWrite: (() => void) | undefined;
      setManyMock.mockImplementationOnce(async items => {
        await new Promise<void>(resolve => {
          resolveFirstWrite = resolve;
        });
        items.forEach(([key, value]) => idbState.store.set(key, value));
      });

      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Test 1' }));
      await vi.waitFor(() => expect(resolveFirstWrite).toBeTypeOf('function'));
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_2, { title: 'Test 2' }));

      resolveFirstWrite?.();
      await plugin.flush();

      expect(idbState.store.get(cacheId('Todo', TODO_ID_1))).toMatchObject({ title: 'Test 1' });
      expect(idbState.store.get(cacheId('Todo', TODO_ID_2))).toMatchObject({ title: 'Test 2' });
    });

    it('rejects a failed write without spinning and allows an explicit retry', async () => {
      setManyMock.mockRejectedValueOnce(new Error('IndexedDB write failed'));
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Retry me' }));

      await expect(plugin.flush()).rejects.toThrow('IndexedDB write failed');
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(setManyMock).toHaveBeenCalledTimes(1);
      expect(plugin.cacheCount).toBe(1);

      await plugin.flush();

      expect(setManyMock).toHaveBeenCalledTimes(2);
      expect(idbState.store.get(cacheId('Todo', TODO_ID_1))).toMatchObject({ title: 'Retry me' });
    });

    it('prefers newer queued save over failed-task restoration', async () => {
      let resolveWrite: (() => void) | undefined;
      setManyMock.mockImplementationOnce(async items => {
        await new Promise<void>(resolve => {
          resolveWrite = resolve;
        });
        items.forEach(([key, value]) => idbState.store.set(key, value));
      });
      setManyMock.mockRejectedValueOnce(new Error('write failed after supersede'));

      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'v1' }));
      await vi.waitFor(() => expect(resolveWrite).toBeTypeOf('function'));

      // 第一次写入进行中时用更新的保存覆盖，再让下一次写入失败。
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'v2' }));
      resolveWrite?.();
      await expect(plugin.flush()).rejects.toThrow('write failed after supersede');

      // 失败后，更新的 v2 仍应可恢复并刷新。
      await plugin.flush();
      expect(idbState.store.get(cacheId('Todo', TODO_ID_1))).toMatchObject({ title: 'v2' });
    });

    // RWS-003：`await` 之后必须复核纪元。写盘任务跨越一次断连重连时，旧任务手里的
    // `#pending`、任务队列、flush waiter 都已经属于新纪元——它结算的只能是自己那一批。
    it('旧纪元迟到的写盘不结算新纪元的 flush()', async () => {
      let landStaleWrite: (() => void) | undefined;
      let landFreshWrite: (() => void) | undefined;
      setManyMock
        .mockImplementationOnce(async items => {
          await new Promise<void>(resolve => {
            landStaleWrite = resolve;
          });
          items.forEach(([key, value]) => idbState.store.set(key, value));
        })
        .mockImplementationOnce(async items => {
          await new Promise<void>(resolve => {
            landFreshWrite = resolve;
          });
          items.forEach(([key, value]) => idbState.store.set(key, value));
        });

      // 第一纪元的写盘卡在 IndexedDB 上
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Epoch 1' }));
      await vi.waitFor(() => expect(landStaleWrite).toBeTypeOf('function'));

      // 断连重连：纪元状态复位，store 换新，旧任务还在飞
      await scope.dispose();
      scope = new LifecycleScope('workspace-spec-epoch-2');
      await plugin.install(scope);

      // 新纪元自己的写盘同样还没落地
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_2, { title: 'Epoch 2' }));
      await vi.waitFor(() => expect(landFreshWrite).toBeTypeOf('function'));

      let flushed = false;
      const flushing = plugin.flush().then(() => void (flushed = true));

      landStaleWrite?.();
      await new Promise(resolve => setTimeout(resolve, 10));

      // flush() 的语义是「队列里的草稿已经进了 IndexedDB」——旧纪元写完不算数
      expect(flushed).toBe(false);
      expect(idbState.store.has(cacheId('Todo', TODO_ID_2))).toBe(false);

      landFreshWrite?.();
      await flushing;

      expect(flushed).toBe(true);
      expect(idbState.store.get(cacheId('Todo', TODO_ID_2))).toMatchObject({ title: 'Epoch 2' });
    });

    // RWS-FRESH-02：草稿存的是「用户正在编辑的实体」，字段类型由业务定义，插件管不着。
    // 一个函数字段就足以让 `structuredClone` 失败 —— 旧实现把它送进事务，让 put() 同步抛
    // DataCloneError，而 setMany 的整批 put 共用一个事务、异常穿出后事务不 abort，
    // 于是「整批失败」只是错觉，磁盘上留的是半批数据。
    it('不可克隆的草稿在进事务前被挑走，同批其他草稿照常落盘', async () => {
      const poisoned = newEventData(TODO_ID_2, { title: '不可克隆' });
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: '可克隆' }));
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, poisoned);
      // 坏字段在 NEW 之后才写进去 —— 与真实时序一致：用户是在草稿创建后继续编辑的。
      // （若在 NEW 之前就带上函数，先炸的是 #entityEventHandler 里的跨 tab 广播，见 RWS-FRESH-03。）
      poisoned.patch!['boom'] = () => undefined;

      const reason = await plugin.flush().then(
        () => undefined,
        (error: unknown) => error
      );

      expect(reason).toBeInstanceOf(WorkspaceFlushError);
      expect((reason as Error).name).toBe('WorkspaceFlushError');
      expect((reason as Error).message).toBeTruthy();
      // 调用方唯一的补救手段是 discard(cacheId)，所以错误必须点名是哪一条
      expect((reason as WorkspaceFlushError).cacheIds).toEqual([cacheId('Todo', TODO_ID_2)]);

      // 送进事务的只有可克隆的那批
      expect(setManyMock).toHaveBeenCalledTimes(1);
      expect(setManyMock.mock.calls[0][0].map(([key]) => key)).toEqual([cacheId('Todo', TODO_ID_1)]);
      expect(idbState.store.get(cacheId('Todo', TODO_ID_1))).toMatchObject({ title: '可克隆' });
      expect(idbState.store.has(cacheId('Todo', TODO_ID_2))).toBe(false);
    });

    it('克隆失败后回队列的是活引用，改好字段重试即可落盘', async () => {
      const event = newEventData(TODO_ID_1, { title: '毒草稿' });
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, event);
      event.patch!['meta'] = { boom: () => undefined };

      await expect(plugin.flush()).rejects.toBeInstanceOf(WorkspaceFlushError);
      expect(idbState.store.has(cacheId('Todo', TODO_ID_1))).toBe(false);

      // 旧实现回填的是 #runTask 里那份浅拷贝快照，它的 meta 仍指向带函数的旧对象 ——
      // 调用方把实体改好也没用，这条草稿此后每次 flush 都以同一个错误失败，
      // 而 #hasQueuedChanges() 恒真，同一个工作区里其他草稿也跟着永远存不下去。
      event.patch!['meta'] = { fixed: true };

      await expect(plugin.flush()).resolves.toBeUndefined();
      expect(idbState.store.get(cacheId('Todo', TODO_ID_1))).toMatchObject({
        title: '毒草稿',
        meta: { fixed: true }
      });
    });

    it('毒草稿卡在队列里时，之后新建的草稿依然能落盘，discard 后 flush 恢复正常', async () => {
      const poisoned = newEventData(TODO_ID_1, { title: '毒草稿' });
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, poisoned);
      poisoned.patch!['boom'] = () => undefined;
      await expect(plugin.flush()).rejects.toBeInstanceOf(WorkspaceFlushError);

      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_2, { title: '后来的' }));
      await expect(plugin.flush()).rejects.toBeInstanceOf(WorkspaceFlushError);
      expect(idbState.store.get(cacheId('Todo', TODO_ID_2))).toMatchObject({ title: '后来的' });

      expect(plugin.discard(cacheId('Todo', TODO_ID_1))).toBe(true);
      await expect(plugin.flush()).resolves.toBeUndefined();
    });

    it('评审：删除阶段失败时保留已落盘草稿，并允许显式重试删除', async () => {
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'remove me' }));
      await plugin.flush();
      plugin.discard(cacheId('Todo', TODO_ID_1));
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_2, { title: 'keep me' }));
      const failure = new Error('delete phase failed');
      delManyMock.mockRejectedValueOnce(failure);

      await expect(plugin.flush()).rejects.toBe(failure);
      expect(idbState.store.has(cacheId('Todo', TODO_ID_1))).toBe(true);
      expect(idbState.store.get(cacheId('Todo', TODO_ID_2))).toEqual({ id: TODO_ID_2, title: 'keep me' });

      await plugin.flush();
      expect(idbState.store.has(cacheId('Todo', TODO_ID_1))).toBe(false);
      expect(idbState.store.get(cacheId('Todo', TODO_ID_2))).toEqual({ id: TODO_ID_2, title: 'keep me' });
    });

    it('评审：删除失败期间的新草稿值不会被旧批次恢复覆盖', async () => {
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'remove me' }));
      await plugin.flush();
      plugin.discard(cacheId('Todo', TODO_ID_1));
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_2, { title: 'older' }));
      const failure = new Error('delete phase failed with a new draft');
      delManyMock.mockImplementationOnce(async () => {
        dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_2, { title: 'newer' }));
        throw failure;
      });

      await expect(plugin.flush()).rejects.toBe(failure);
      await plugin.flush();
      expect(idbState.store.has(cacheId('Todo', TODO_ID_1))).toBe(false);
      expect(idbState.store.get(cacheId('Todo', TODO_ID_2))).toEqual({ id: TODO_ID_2, title: 'newer' });
    });

    it('persists deletions from discard and create events', async () => {
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Discard' }));
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_2, { title: 'Create' }));
      await plugin.flush();

      plugin.discard(cacheId('Todo', TODO_ID_1));
      dispatch(rx, ENTITY_LOCAL_CREATE_EVENT, createEventData(TODO_ID_2));
      await plugin.flush();

      expect(idbState.store.has(cacheId('Todo', TODO_ID_1))).toBe(false);
      expect(idbState.store.has(cacheId('Todo', TODO_ID_2))).toBe(false);
    });

    it('纪元释放丢弃未落盘的排队变更时应 reject 挂起的 flush()，而非伪装成功', async () => {
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Unflushed' }));

      const flushPromise = plugin.flush();
      await scope.dispose();

      await expect(flushPromise).rejects.toThrow(/released with unflushed changes/);
      expect(setManyMock).not.toHaveBeenCalled();
    });

    it('已弃用的 destroy() 与释放作用域是同一条拆卸路径', async () => {
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Unflushed' }));

      const flushPromise = plugin.flush();
      await plugin.destroy();

      await expect(flushPromise).rejects.toThrow(/released with unflushed changes/);
      expect(rx.removeEventListener).toHaveBeenCalledWith(ENTITY_LOCAL_NEW_EVENT, expect.any(Function));
      // 幂等：作用域已释放，再走一次不产生新动作
      await expect(scope.dispose()).resolves.toBeUndefined();
    });

    it('纪元释放期间存在挂起写入时应 reject 已注册的 flush() waiter', async () => {
      let resolveWrite: (() => void) | undefined;
      setManyMock.mockImplementationOnce(async items => {
        await new Promise<void>(resolve => {
          resolveWrite = resolve;
        });
        items.forEach(([key, value]) => idbState.store.set(key, value));
      });

      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'In-flight' }));
      await vi.waitFor(() => expect(resolveWrite).toBeTypeOf('function'));

      const flushPromise = plugin.flush();
      await Promise.resolve();

      // 写入还卡在半路时释放纪元：waiter 不能装作成功
      await scope.dispose();
      await expect(flushPromise).rejects.toThrow(/released with unflushed changes/);

      // 迟到的写入落回已释放的纪元，不得再唤醒任何人
      resolveWrite?.();
    });

    it('纪元释放之后调用 flush() 必须立即 fail-fast，而非永久挂起', async () => {
      await scope.dispose();

      await expect(plugin.flush()).rejects.toThrow(/not installed in the current connection epoch/);
    });
  });
});

describe('installation and lifecycle boundaries', () => {
  it('loads known and unknown entity drafts from IndexedDB', async () => {
    idbState.store.set(cacheId('Todo', TODO_ID_1), { id: TODO_ID_1, title: 'Known' });
    idbState.store.set(cacheId('Unknown', UNKNOWN_ID), { id: UNKNOWN_ID, title: 'Unknown' });
    const rx = createMockAiaoRx();
    rx.schemaManager.getEntityType.mockImplementation(entity => (entity === 'Todo' ? MockEntity : undefined));
    const { plugin, scope } = createScoped(rx);

    try {
      const installPromise = plugin.install(scope);
      expect(plugin.ready).toBe(installPromise);
      await plugin.ready;

      expect(plugin.cacheCount).toBe(2);
      expect(rx.entityManager.createEntityRef).toHaveBeenCalledTimes(1);
    } finally {
      await scope.dispose();
    }
  });

  // flush() 挂在旧纪元还没装完的 ready 上，期间断连重连：旧调用醒来时看到的是新纪元的 store，
  // 不能拿新纪元的队列冒充自己那一批已经落盘——旧纪元没落盘的草稿在释放时已经丢了。
  it('挂在旧纪元 ready 上的 flush() 跨过断连重连后拒绝，不结算新纪元的队列', async () => {
    let finishRestore: (() => void) | undefined;
    entriesMock.mockImplementationOnce(async () => {
      await new Promise<void>(resolve => {
        finishRestore = resolve;
      });
      return [];
    });
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx);
    const nextScope = new LifecycleScope('workspace-spec-epoch-2');

    try {
      void plugin.install(scope).catch(() => undefined);
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Epoch 1' }));
      const staleFlush = plugin.flush();
      const settled = staleFlush.then(
        () => 'resolved',
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      );

      await scope.dispose();
      await plugin.install(nextScope);
      finishRestore?.();

      await expect(settled).resolves.toBe('workspace plugin is not installed in the current connection epoch');
      expect(idbState.store.has(cacheId('Todo', TODO_ID_1))).toBe(false);
    } finally {
      await nextScope.dispose();
    }
  });

  it('首次 IndexedDB 读取失败后保留 rejected ready，并允许显式重试 install', async () => {
    entriesMock.mockRejectedValueOnce(new Error('indexeddb open failed'));
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx);

    try {
      const failed = plugin.install(scope);
      await expect(failed).rejects.toThrow('indexeddb open failed');
      await expect(plugin.ready).rejects.toThrow('indexeddb open failed');

      idbState.store.set(cacheId('Todo', TODO_ID_1), { id: TODO_ID_1, title: 'Recovered' });
      const retried = plugin.install(scope);
      expect(retried).not.toBe(failed);
      await expect(retried).resolves.toBeUndefined();
      expect(plugin.list()[0]?.data).toMatchObject({ title: 'Recovered' });
    } finally {
      await scope.dispose();
    }
  });

  it('恢复后段水合失败时不发布半份状态，修复后重试读取最新快照', async () => {
    const firstId = cacheId('Todo', TODO_ID_1);
    const secondId = cacheId('Todo', TODO_ID_2);
    idbState.store.set(42 as unknown as IDBValidKey, { title: '损坏记录' });
    idbState.store.set(firstId, { id: TODO_ID_1, title: '旧快照' });
    idbState.store.set(secondId, { id: TODO_ID_2, title: '触发失败' });
    const rx = createMockAiaoRx();
    rx.schemaManager.getEntityType.mockReturnValue(MockEntity);
    const firstRef = { id: TODO_ID_1, title: '旧快照' };
    rx.entityManager.createEntityRef.mockReturnValueOnce(firstRef).mockImplementationOnce(() => {
      throw new Error('hydrate failed');
    });
    const { plugin, scope } = createScoped(rx);

    try {
      await expect(plugin.install(scope)).rejects.toThrow('hydrate failed');

      expect(plugin.cacheCount).toBe(0);
      expect(plugin.corruptedEntries).toEqual([]);
      expect(rx.entityManager.removeEntityCache).toHaveBeenCalledWith(firstRef);

      idbState.store.set(firstId, { id: TODO_ID_1, title: '新快照' });
      idbState.store.delete(secondId);
      rx.entityManager.createEntityRef.mockImplementation((_EntityType, data) => ({ ...data }));

      await expect(plugin.install(scope)).resolves.toBeUndefined();
      expect(plugin.list()).toEqual([
        expect.objectContaining({ cacheId: firstId, data: expect.objectContaining({ title: '新快照' }) })
      ]);
      expect(plugin.corruptedEntries).toHaveLength(1);
    } finally {
      await scope.dispose();
    }
  });

  it('纪元之外没有 channel，跨 tab 消息无从送达；恢复只认 IndexedDB', async () => {
    vi.stubGlobal('BroadcastChannel', BroadcastChannelStub as unknown as typeof BroadcastChannel);
    const id = cacheId('Todo', TODO_ID_1);
    idbState.store.set(id, { id: TODO_ID_1, title: '旧草稿' });
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx, { autoSave: false });

    // channel 属于纪元：install() 之前它根本不存在，也就没有"漏收"这回事
    expect(BroadcastChannelStub.instances).toHaveLength(0);

    try {
      await plugin.install(scope);

      // 断连期间对端的删除会落在共享的 IndexedDB 上，恢复时自然读不到；
      // 这里 store 里仍有记录，说明没人删过，草稿就该原样回来
      expect(plugin.list()).toEqual([expect.objectContaining({ cacheId: id })]);
    } finally {
      await scope.dispose();
    }
  });

  // RWS-005：restore 把任意 `IDBValidKey` 强转成 `WorkspaceCacheId`，再直接 `(key as string).split(':')`。
  // 数字 key 会抛原生 TypeError，`install()` 失败后 `ready` **永久 rejected**，
  // 此后每一次 flush() 都先在 `await this.ready` 上失败 —— 一条坏记录让整个插件报废。
  it('一条损坏记录不得阻断其余合法草稿', async () => {
    idbState.store.set(42 as unknown as IDBValidKey, { id: TODO_ID_1, title: 'Numeric key' });
    idbState.store.set(cacheId('Todo', TODO_ID_1), { id: TODO_ID_1, title: 'Good' });
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx);

    try {
      await expect(plugin.install(scope)).resolves.toBeUndefined();
      await expect(plugin.ready).resolves.toBeUndefined();

      expect(plugin.cacheCount).toBe(1);
      expect(plugin.list()[0]?.data).toMatchObject({ title: 'Good' });
      expect(plugin.corruptedEntries).toHaveLength(1);
      expect(plugin.corruptedEntries[0]?.key).toBe(42);
      // flush 仍必须可用
      await expect(plugin.flush()).resolves.toBeUndefined();
    } finally {
      await scope.dispose();
    }
  });

  // 身份必须自洽：cacheId 里的 id 与 data.id 不一致时，早先会按 data.id 建实体缓存、
  // 却按 cacheId 的另一个 id 管理 workspace —— 同一条草稿被两个身份分别持有。
  it.each([
    ['缺少身份段', 'default::' + TODO_ID_1, { id: TODO_ID_1 }],
    ['非 UUID 的 id', 'default:Todo:not-a-uuid', { id: 'not-a-uuid' }],
    ['data.id 与 cacheId 不一致', 'default:Todo:' + TODO_ID_1, { id: TODO_ID_2 }],
    ['data 不是普通对象', 'default:Todo:' + TODO_ID_1, ['not', 'a', 'record']]
  ])('拒绝损坏的持久化记录：%s', async (_name, key, data) => {
    idbState.store.set(key as IDBValidKey, data);
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx);

    try {
      await plugin.install(scope);

      expect(plugin.cacheCount).toBe(0);
      expect(plugin.corruptedEntries).toHaveLength(1);
      expect(rx.entityManager.createEntityRef).not.toHaveBeenCalled();
    } finally {
      await scope.dispose();
    }
  });

  // RWS-003：`#restoreEntries()` 在 `await entries()` 之后不复核 `#destroyed`。
  // 数据库在读取期间被销毁时，destroy() 已清空缓存并关闭资源，
  // 旧快照随后仍会 createEntityRef 并重填两个 cache 集合 —— 已销毁实例被重新填充。
  it('destroy 期间完成的 restore 不得重新填充已销毁实例', async () => {
    let resolveEntries: ((value: Array<[IDBValidKey, unknown]>) => void) | undefined;
    entriesMock.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveEntries = resolve;
        })
    );
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx);

    const installPromise = plugin.install(scope);
    await scope.dispose();
    resolveEntries?.([[cacheId('Todo', TODO_ID_1), { id: TODO_ID_1, title: 'Late' }]]);
    await installPromise.catch(() => undefined);

    expect(plugin.cacheCount).toBe(0);
    expect(rx.entityManager.createEntityRef).not.toHaveBeenCalled();
  });

  it('does not overwrite a newer live draft with stale restore data', async () => {
    let resolveEntries: ((value: Array<[IDBValidKey, unknown]>) => void) | undefined;
    entriesMock.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveEntries = resolve;
        })
    );
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx);

    try {
      const installPromise = plugin.install(scope);
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Live draft' }));
      resolveEntries?.([[cacheId('Todo', TODO_ID_1), { id: TODO_ID_1, title: 'Stale draft' }]]);
      await installPromise;

      expect(plugin.list()[0]?.data).toMatchObject({ title: 'Live draft' });
    } finally {
      await scope.dispose();
    }
  });

  it('清理身份自洽的存量系统草稿，但保留伪系统坏记录', async () => {
    idbState.store.set('rx:AiaoRxBranch:main', { id: 'main', activated: true });
    idbState.store.set('rx:AiaoRxSync:public:Todo:main', { id: 'public:Todo:main' });
    idbState.store.set('rx:AiaoRxBranch:other', { id: 'mismatch', activated: false });
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx);

    try {
      await plugin.install(scope);

      expect(idbState.store.has('rx:AiaoRxBranch:main')).toBe(false);
      expect(idbState.store.has('rx:AiaoRxSync:public:Todo:main')).toBe(false);
      expect(idbState.store.has('rx:AiaoRxBranch:other')).toBe(true);
      expect(plugin.corruptedEntries).toEqual([
        { key: 'rx:AiaoRxBranch:other', reason: expect.stringContaining('不是合法 UUID') }
      ]);
    } finally {
      await scope.dispose();
    }
  });

  /**
   * `#restoreEntries` 只用 `#cache_entities.has()` 判「是否已被更新的实时草稿占用」，
   * 没看 `#need_delete_ids`。恢复窗口（IDB 异步读，启动期通常 10–100ms）内用户 discard 掉的草稿，
   * 会被旧快照重新写回内存并 `createEntityRef` —— 草稿「复活」；
   * 但它不在 `#need_save_entities` 里，随后的 flush 又把它从 IndexedDB 删掉。
   * 用户看到的是「删掉的草稿又回来了，重启后再次消失」。
   */
  it('恢复窗口内被 discard 的草稿不得复活', async () => {
    let resolveEntries: ((value: Array<[IDBValidKey, unknown]>) => void) | undefined;
    entriesMock.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveEntries = resolve;
        })
    );
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx);
    const id = cacheId('Todo', TODO_ID_1);

    try {
      const installPromise = plugin.install(scope);

      // 窗口内：草稿先出现（实时事件），再被用户丢弃
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Draft' }));
      expect(plugin.discard(id)).toBe(true);

      // IDB 旧快照仍含该草稿
      resolveEntries?.([[id, { id: TODO_ID_1, title: 'Draft' }]]);
      await installPromise;

      expect(plugin.list()).toEqual([]);
      expect(plugin.cacheCount).toBe(0);
    } finally {
      await scope.dispose();
    }
  });

  it.each([
    ['CREATE', ENTITY_LOCAL_CREATE_EVENT, createEventData],
    ['REMOVE', ENTITY_LOCAL_REMOVE_EVENT, removeEventData]
  ])('恢复窗口内先收到 %s 时不得复活旧草稿', async (_name, type, eventData) => {
    let resolveEntries: ((value: Array<[IDBValidKey, unknown]>) => void) | undefined;
    entriesMock.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveEntries = resolve;
        })
    );
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx, { autoSave: false });
    const id = cacheId('Todo', TODO_ID_1);
    const stored = { id: TODO_ID_1, title: '旧草稿' };
    idbState.store.set(id, stored);

    try {
      const installPromise = plugin.install(scope);
      dispatch(rx, type, eventData(TODO_ID_1));
      resolveEntries?.([[id, stored]]);
      await installPromise;

      expect(plugin.list()).toEqual([]);
      await plugin.flush();
      expect(idbState.store.has(id)).toBe(false);
    } finally {
      await scope.dispose();
    }
  });

  it('恢复窗口内的跨 tab remove 不得让旧草稿复活', async () => {
    vi.stubGlobal('BroadcastChannel', BroadcastChannelStub as unknown as typeof BroadcastChannel);
    let resolveEntries: ((value: Array<[IDBValidKey, unknown]>) => void) | undefined;
    entriesMock.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveEntries = resolve;
        })
    );
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx, { autoSave: false });
    const id = cacheId('Todo', TODO_ID_1);
    const stored = { id: TODO_ID_1, title: '旧草稿' };
    idbState.store.set(id, stored);

    try {
      // channel 由 install() 同步建起，restore 还悬着——这是最早能收到消息的时刻
      const installPromise = plugin.install(scope);
      const channel = BroadcastChannelStub.instances[0]!;
      channel.emit({ type: 'remove', clientId: 'peer', cacheId: id });
      resolveEntries?.([[id, stored]]);
      await installPromise;

      expect(plugin.list()).toEqual([]);
      await plugin.flush();
      expect(idbState.store.has(id)).toBe(false);
    } finally {
      await scope.dispose();
    }
  });

  it('BroadcastChannel 构造失败时已登记的那半资源退回，换个作用域即可重试', async () => {
    class ThrowingBroadcastChannel {
      constructor() {
        throw new DOMException('blocked', 'SecurityError');
      }
    }
    vi.stubGlobal('BroadcastChannel', ThrowingBroadcastChannel as unknown as typeof BroadcastChannel);
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx);

    // 身份属于注册期，构造时就发布；纪元资源获取失败不回收它
    expect(Object.getOwnPropertyDescriptor(rx, 'workspace')?.value).toBe(plugin);
    expect(() => plugin.install(scope)).toThrow(/blocked/);

    await scope.dispose();
    expect(idbState.stores[0]?.close).toHaveBeenCalledOnce();
    expect([...rx.listeners.values()].every(listeners => listeners.size === 0)).toBe(true);

    vi.stubGlobal('BroadcastChannel', BroadcastChannelStub as unknown as typeof BroadcastChannel);
    const retryScope = new LifecycleScope('workspace-spec-retry');
    try {
      await plugin.install(retryScope);
      expect(rx.addEventListener).toHaveBeenCalledTimes(3);
    } finally {
      await retryScope.dispose();
    }
  });

  it('clientId 生成失败时不留下一个没人关的 channel', async () => {
    vi.stubGlobal('BroadcastChannel', BroadcastChannelStub as unknown as typeof BroadcastChannel);
    // crypto.randomUUID 只在安全上下文里有，而 BroadcastChannel 在 http:// 页面照常存在——
    // 两者都要的这一条因此可能「channel 建成了、id 取不到」
    const randomUUID = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      throw new TypeError('crypto.randomUUID is not a function');
    });
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx);

    try {
      expect(() => plugin.install(scope)).toThrow(/randomUUID/);

      // 在 acquire 里取 id 的话，new 出来的 channel 不进清单，dispose() 够不着它
      expect(BroadcastChannelStub.instances).toHaveLength(0);

      await scope.dispose();
      expect(idbState.stores[0]?.close).toHaveBeenCalledOnce();
    } finally {
      // 本 spec 没有全局 restoreMocks，桩留着会毒到后面每一个建 channel 的用例
      randomUUID.mockRestore();
    }
  });

  it('workspace store 创建失败时不留残余，重试后 flush 正常完成', async () => {
    const rx = createMockAiaoRx();
    createWorkspaceStoreMock.mockImplementationOnce(() => {
      throw new Error('store unavailable');
    });
    const { plugin, scope } = createScoped(rx);

    expect(() => plugin.install(scope)).toThrow('store unavailable');
    expect(rx.addEventListener).not.toHaveBeenCalled();
    await scope.dispose();

    const retryScope = new LifecycleScope('workspace-spec-retry');
    try {
      await plugin.install(retryScope);
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'retry' }));
      await plugin.flush();
      expect(idbState.store.get(cacheId('Todo', TODO_ID_1))).toMatchObject({ title: 'retry' });
    } finally {
      await retryScope.dispose();
    }
  });

  it('BroadcastChannel 监听器注册失败时 channel 本身仍被关闭', async () => {
    class ThrowingListenerBroadcastChannel extends BroadcastChannelStub {
      override addEventListener(type: string, listener: (event: MessageEvent<unknown>) => void) {
        super.addEventListener(type, listener);
        throw new Error('channel listener unavailable');
      }
    }
    vi.stubGlobal('BroadcastChannel', ThrowingListenerBroadcastChannel as unknown as typeof BroadcastChannel);
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx);

    expect(() => plugin.install(scope)).toThrow('channel listener unavailable');

    // 建 channel 与挂监听是两条登记：挂监听这条没进清单，建 channel 那条进了，
    // 所以 new 出来的 channel 依然有人关——这正是拆成两条的理由
    await scope.dispose();
    expect(BroadcastChannelStub.instances[0]?.close).toHaveBeenCalledOnce();
    expect(idbState.stores[0]?.close).toHaveBeenCalledOnce();
    expect([...rx.listeners.values()].every(listeners => listeners.size === 0)).toBe(true);
  });

  it.each([1, 2, 3])('第 %i 个 AiaoRX 监听器注册失败时完整回滚并允许重试', async failureAt => {
    vi.stubGlobal('BroadcastChannel', BroadcastChannelStub as unknown as typeof BroadcastChannel);
    const rx = createMockAiaoRx();
    const originalAddEventListener = rx.addEventListener.getMockImplementation()!;
    let callCount = 0;
    rx.addEventListener.mockImplementation((type, listener) => {
      callCount++;
      // 先抛再登记：真实 addEventListener 抛错意味着监听器没挂上去
      if (callCount === failureAt) throw new Error(`listener ${failureAt} unavailable`);
      originalAddEventListener(type, listener);
    });
    const { plugin, scope } = createScoped(rx);

    expect(() => plugin.install(scope)).toThrow(`listener ${failureAt} unavailable`);

    await scope.dispose();
    expect([...rx.listeners.values()].every(listeners => listeners.size === 0)).toBe(true);
    expect(BroadcastChannelStub.instances[0]?.close).toHaveBeenCalledOnce();
    expect(idbState.stores[0]?.close).toHaveBeenCalledOnce();

    rx.addEventListener.mockImplementation(originalAddEventListener);
    const retryScope = new LifecycleScope('workspace-spec-retry');
    try {
      await plugin.install(retryScope);
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'retry' }));
      await plugin.flush();
      expect(idbState.store.get(cacheId('Todo', TODO_ID_1))).toMatchObject({ title: 'retry' });
    } finally {
      await retryScope.dispose();
    }
  });

  it('workspace 属性发布失败时构造期没有任何资源需要回滚', async () => {
    vi.stubGlobal('BroadcastChannel', BroadcastChannelStub as unknown as typeof BroadcastChannel);
    const rx = createMockAiaoRx();
    let rejectWorkspaceDefinition = true;
    const proxiedAiaoRx = new Proxy(rx, {
      defineProperty(target, property, attributes) {
        if (property === 'workspace' && rejectWorkspaceDefinition) {
          rejectWorkspaceDefinition = false;
          return false;
        }
        return Reflect.defineProperty(target, property, attributes);
      }
    });

    expect(() => aiaoRxPluginWorkspace(asAiaoRx(proxiedAiaoRx))).toThrow(TypeError);
    expect(Object.hasOwn(rx, 'workspace')).toBe(false);
    // 发布身份是构造期唯一的宿主写入，失败时连 store 都还没建
    expect(idbState.stores).toHaveLength(0);
    expect(BroadcastChannelStub.instances).toHaveLength(0);
    expect([...rx.listeners.values()].every(listeners => listeners.size === 0)).toBe(true);

    const plugin = aiaoRxPluginWorkspace(asAiaoRx(proxiedAiaoRx)) as AiaoRxPluginWorkspace;
    const scope = new LifecycleScope('workspace-spec-retry');
    try {
      await plugin.install(scope);
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'retry' }));
      await plugin.flush();
      expect(idbState.store.get(cacheId('Todo', TODO_ID_1))).toMatchObject({ title: 'retry' });
    } finally {
      await scope.dispose();
    }
  });

  it('returns the installed instance from repeated factory calls without new listeners', async () => {
    const rx = createMockAiaoRx();
    const { plugin, scope, ready } = installScoped(rx);

    try {
      await ready;
      // 身份已发布，工厂只会把同一个实例交回来，不会重复获取纪元资源
      expect(aiaoRxPluginWorkspace(asAiaoRx(rx))).toBe(plugin);
      expect(rx.addEventListener).toHaveBeenCalledTimes(3);
    } finally {
      await scope.dispose();
    }
  });

  it('rejects direct duplicate construction before registering listeners', async () => {
    const rx = createMockAiaoRx();
    const { scope, ready } = installScoped(rx);

    try {
      await ready;
      expect(() => new AiaoRxPluginWorkspace(asAiaoRx(rx))).toThrow('workspace plugin is already installed');
      expect(rx.addEventListener).toHaveBeenCalledTimes(3);
    } finally {
      await scope.dispose();
    }
  });

  it('rejects an incompatible pre-existing workspace property without listeners', () => {
    const rx = createMockAiaoRx();
    Object.defineProperty(rx, 'workspace', { value: Object.freeze({}) });

    expect(() => aiaoRxPluginWorkspace(asAiaoRx(rx))).toThrow(
      'workspace plugin is already installed with an incompatible instance'
    );
    expect(rx.addEventListener).not.toHaveBeenCalled();
  });

  it('honors autoSave false until flush is explicitly requested', async () => {
    const rx = createMockAiaoRx();
    const { plugin, scope, ready } = installScoped(rx, { autoSave: false });

    try {
      await ready;
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'Manual flush' }));
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(setManyMock).not.toHaveBeenCalled();
      expect(idbState.store.size).toBe(0);

      await plugin.flush();
      expect(idbState.store.get(cacheId('Todo', TODO_ID_1))).toMatchObject({ title: 'Manual flush' });
    } finally {
      await scope.dispose();
    }
  });
});

describe('cross-tab synchronization', () => {
  beforeEach(() => {
    vi.stubGlobal('BroadcastChannel', BroadcastChannelStub as unknown as typeof BroadcastChannel);
  });

  it('keeps and persists incoming drafts whose entity type is not registered yet', async () => {
    const rx = createMockAiaoRx();
    const { plugin, scope } = installScoped(rx);
    const channel = BroadcastChannelStub.instances[0]!;
    const unknownCacheId = cacheId('Unknown', UNKNOWN_ID);

    try {
      channel.emit({
        type: 'add',
        clientId: 'other-tab',
        cacheId: unknownCacheId,
        data: { id: UNKNOWN_ID, title: 'Lazy module draft' }
      });
      await plugin.flush();

      expect(plugin.list()).toEqual([
        expect.objectContaining({
          cacheId: unknownCacheId,
          data: expect.objectContaining({ title: 'Lazy module draft' })
        })
      ]);
      expect(idbState.store.get(unknownCacheId)).toMatchObject({ title: 'Lazy module draft' });
      expect(rx.entityManager.createEntityRef).not.toHaveBeenCalled();
    } finally {
      await scope.dispose();
    }
  });

  it('广播同步抛错时保留草稿、记录错误并继续派发后续监听器', async () => {
    const rx = createMockAiaoRx();
    const { plugin, scope } = installScoped(rx);
    const channel = BroadcastChannelStub.instances[0]!;
    const downstream = vi.fn();
    rx.addEventListener(ENTITY_LOCAL_NEW_EVENT, downstream);
    channel.postMessage.mockImplementation(() => {
      throw new DOMException('cannot clone', 'DataCloneError');
    });
    const event = newEventData(TODO_ID_1, { boom: () => undefined });

    try {
      expect(() => dispatch(rx, ENTITY_LOCAL_NEW_EVENT, event)).not.toThrow();
      expect(downstream).toHaveBeenCalledOnce();
      expect(plugin.cacheCount).toBe(1);
      expect(plugin.corruptedEntries).toEqual([
        { key: cacheId('Todo', TODO_ID_1), reason: expect.stringContaining('无法跨 tab 同步') }
      ]);
    } finally {
      await scope.dispose();
    }
  });

  /**
   * BroadcastChannel 的 payload 是结构化克隆后的**不可信输入**：灰度期新旧版本 tab 并存、
   * 或任意同源脚本发消息，都会直接落进 `msg.clientId` / `msg.cacheId.split(':')`。
   * 核心的 `AiaoRxTabsGateway` 对同一场景早有 `isGatewayMessage` / `isAiaoRxEventLike` 守卫，
   * 本插件却用裸 BroadcastChannel 另起炉灶。
   */
  it.each([
    ['null', null],
    ['空对象', {}],
    ['cacheId 非字符串', { type: 'add', clientId: 'x', cacheId: 123, data: {} }],
    ['cacheId 非三段式', { type: 'add', clientId: 'x', cacheId: 'bad', data: {} }],
    ['缺 clientId', { type: 'add', cacheId: 'public:Todo:id', data: {} }],
    ['add 缺 data', { type: 'add', clientId: 'x', cacheId: 'public:Todo:id' }],
    ['data 非对象', { type: 'add', clientId: 'x', cacheId: 'public:Todo:id', data: 'oops' }],
    ['未知 type', { type: 'evil', clientId: 'x', cacheId: 'public:Todo:id', data: {} }]
  ])('畸形跨 tab 消息（%s）必须被丢弃：不抛错、不写缓存、不持久化', async (_name, payload) => {
    const rx = createMockAiaoRx();
    const { plugin, scope } = installScoped(rx);
    const channel = BroadcastChannelStub.instances[0]!;

    try {
      expect(() => channel.emit(payload)).not.toThrow();
      await plugin.flush();

      expect(plugin.list()).toEqual([]);
      expect(idbState.store.size).toBe(0);
    } finally {
      await scope.dispose();
    }
  });

  it('释放纪元时清掉入站草稿并关闭 channel', async () => {
    const rx = createMockAiaoRx();
    const entityRef = { id: TODO_ID_1, title: 'Shared draft' };
    rx.schemaManager.getEntityType.mockReturnValue(MockEntity);
    rx.entityManager.getEntityRef.mockReturnValue(entityRef);
    const { plugin, scope } = installScoped(rx);
    const channel = BroadcastChannelStub.instances[0]!;
    const todoCacheId = cacheId('Todo', TODO_ID_1);

    channel.emit({
      type: 'add',
      clientId: 'other-tab',
      cacheId: todoCacheId,
      data: { id: TODO_ID_1, title: 'Shared draft' }
    });
    channel.emit({ type: 'remove', clientId: 'other-tab', cacheId: todoCacheId });
    await plugin.flush();
    await scope.dispose();

    expect(rx.entityManager.createEntityRef).toHaveBeenCalledOnce();
    expect(rx.entityManager.removeEntityCache).toHaveBeenCalledWith(entityRef);
    expect(plugin.cacheCount).toBe(0);
    expect(idbState.store.has(todoCacheId)).toBe(false);
    expect(channel.close).toHaveBeenCalledOnce();
  });

  // 不关这条连接，页面存活期间任何 indexedDB.deleteDatabase(dbName) 都会永久 blocked
  // —— DevTools「清理所有数据」误报 + 二次点击死寂的根因。
  it('释放纪元时归还 IndexedDB 连接', async () => {
    const rx = createMockAiaoRx();
    const { scope } = installScoped(rx);
    const store = idbState.stores.at(-1);

    expect(createWorkspaceStore).toHaveBeenCalledWith('test-db', 'workspace');

    await scope.dispose();

    expect(store?.close).toHaveBeenCalledOnce();
  });

  it('ignores sync messages from the same client and remove without entity cache', async () => {
    const rx = createMockAiaoRx();
    rx.schemaManager.getEntityType.mockReturnValue(MockEntity);
    rx.entityManager.getEntityRef.mockReturnValue(undefined);
    const { plugin, scope } = installScoped(rx);
    const channel = BroadcastChannelStub.instances[0]!;
    const todoCacheId = cacheId('Todo', TODO_ID_1);

    try {
      // 从出站消息中捕获 clientId。
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'local' }));
      await vi.waitFor(() => expect(channel.postMessage).toHaveBeenCalled());
      const outbound = channel.postMessage.mock.calls[0]![0] as {
        type: string;
        clientId: string;
        cacheId: WorkspaceCacheId;
        data: Record<string, unknown>;
      };

      channel.emit({
        type: 'add',
        clientId: outbound.clientId,
        cacheId: todoCacheId,
        data: { id: TODO_ID_1, title: 'echo' }
      });
      expect(plugin.list()[0]?.data).toMatchObject({ title: 'local' });

      channel.emit({ type: 'remove', clientId: 'peer', cacheId: todoCacheId });
      expect(plugin.cacheCount).toBe(0);
      expect(rx.entityManager.removeEntityCache).not.toHaveBeenCalled();
    } finally {
      await scope.dispose();
    }
  });

  it('does not broadcast cross-tab originated NEW events', async () => {
    const rx = createMockAiaoRx();
    const { plugin, scope } = installScoped(rx);
    const channel = BroadcastChannelStub.instances[0]!;

    try {
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, {
        ...newEventData(TODO_ID_1, { title: 'from peer' }),
        origin: 'cross-tab'
      });
      await plugin.flush();
      expect(channel.postMessage).not.toHaveBeenCalled();
      expect(plugin.cacheCount).toBe(1);
    } finally {
      await scope.dispose();
    }
  });
});

describe('get_cache_id', () => {
  it('formats namespace, entity and id', () => {
    expect(get_cache_id(asLocalEventData(newEventData(TODO_ID_1)))).toBe(cacheId('Todo', TODO_ID_1));
  });
});

describe('评审：workspace 旧安装结果不能修改新纪元', () => {
  function delayedEntries() {
    let resolve!: (rows: Array<[IDBValidKey, unknown]>) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<Array<[IDBValidKey, unknown]>>((accept, refuse) => {
      resolve = accept;
      reject = refuse;
    });
    return { promise, resolve, reject };
  }

  it.each(['old-first', 'new-first'] as const)('旧读取与新读取按 %s 结算时，已删除草稿不能复活', async order => {
    const id = cacheId('Todo', TODO_ID_1);
    const stored = { id: TODO_ID_1, title: 'deleted during new restore' };
    idbState.store.set(id, stored);
    const oldRead = delayedEntries();
    const newRead = delayedEntries();
    entriesMock.mockImplementationOnce(() => oldRead.promise).mockImplementationOnce(() => newRead.promise);
    const rx = createMockAiaoRx();
    const { plugin, scope } = createScoped(rx, { autoSave: false });
    const obsolete = plugin.install(scope);
    await scope.dispose();
    const nextScope = new LifecycleScope('review-workspace-next');
    try {
      const current = plugin.install(nextScope);
      dispatch(rx, ENTITY_LOCAL_REMOVE_EVENT, removeEventData(TODO_ID_1));
      if (order === 'old-first') {
        oldRead.resolve([]);
        await obsolete;
      }
      newRead.resolve([[id, stored]]);
      await current;
      if (order === 'new-first') {
        oldRead.resolve([]);
        await obsolete;
      }
      expect(plugin.cacheCount).toBe(0);
      await plugin.flush();
      expect(idbState.store.has(id)).toBe(false);
    } finally {
      oldRead.resolve([]);
      newRead.resolve([]);
      await nextScope.dispose();
      await obsolete.catch(() => undefined);
    }
  });

  it.each(['before-reinstall', 'after-reinstall'] as const)(
    '旧读取在 %s 失败时不能使成功的新安装重新读取',
    async order => {
      const oldRead = delayedEntries();
      entriesMock.mockImplementationOnce(() => oldRead.promise);
      const rx = createMockAiaoRx();
      const { plugin, scope } = createScoped(rx, { autoSave: false });
      const failure = new Error('obsolete IndexedDB read failed');
      const obsolete = plugin.install(scope);
      const obsoleteResult = obsolete.catch((error: unknown) => error);
      await scope.dispose();
      const nextScope = new LifecycleScope('review-workspace-next');
      try {
        if (order === 'before-reinstall') {
          oldRead.reject(failure);
          await obsoleteResult;
        }
        const current = plugin.install(nextScope);
        await current;
        if (order === 'after-reinstall') {
          oldRead.reject(failure);
          await obsoleteResult;
        }
        const repeat = plugin.install(nextScope);
        await repeat;
        expect(repeat).toBe(current);
        expect(entriesMock).toHaveBeenCalledTimes(2);
      } finally {
        oldRead.resolve([]);
        await nextScope.dispose();
        await obsoleteResult;
      }
    }
  );
});

/**
 * 插件贡献的系统表：模块加载之后才经 `registerSystemEntities()` 进登记簿（真实时机是插件 `use()`），
 * 模块加载期算出的那份系统表快照里没有它。
 */
@Entity({
  namespace: 'plugin_it',
  name: 'PluginLedger',
  tableName: 'plugin_it_ledger',
  log: false,
  properties: [{ name: 'note', type: PropertyType.string, nullable: true }]
})
class PluginLedger extends EntityBase {}

/**
 * 草稿缓存不收的两类实体（US-311）。
 *
 * - 系统表：库自己的簿记行不是用户编辑。判定读的必须是活登记——工作树插件的十一张表都是 `use()` 时才登记的。
 * - 关闭变更日志（`log: false`）的实体：实体的 CREATE / REMOVE 事件只从变更日志派生，它们保存与删除一个事件
 *   也不发，草稿在这里永远等不到收尾（storage 的 `StorageFileMeta` 每上传一次就留一条）。
 */
describe('不收的实体：插件系统表与关闭变更日志的实体', () => {
  const PLUGIN_CACHE_ID = `plugin_it:PluginLedger:${TODO_ID_1}` as WorkspaceCacheId;
  const UNLOGGED_CACHE_ID = `files_it:FileMeta:${TODO_ID_2}` as WorkspaceCacheId;

  const markUnlogged = (rx: MockAiaoRx) =>
    rx.schemaManager.getEntityMetadata.mockImplementation((entity: string, namespace: string) =>
      namespace === 'files_it' && entity === 'FileMeta' ? { log: false } : undefined
    );

  beforeAll(() => {
    registerSystemEntities([PluginLedger]);
  });

  beforeEach(() => {
    vi.stubGlobal('BroadcastChannel', BroadcastChannelStub as unknown as typeof BroadcastChannel);
  });

  it('模块加载之后登记的插件系统表：NEW 不进缓存、不广播、不落盘', async () => {
    const rx = createMockAiaoRx();
    const { plugin, scope, ready } = installScoped(rx);

    try {
      await ready;
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, {
        ...newEventData(TODO_ID_1, { note: '簿记行' }),
        namespace: 'plugin_it',
        entity: 'PluginLedger'
      });
      await plugin.flush();

      expect(plugin.cacheCount).toBe(0);
      expect(BroadcastChannelStub.instances[0]!.postMessage).not.toHaveBeenCalled();
      expect(idbState.store.size).toBe(0);
    } finally {
      await scope.dispose();
    }
  });

  it('关闭变更日志的实体：NEW 不进缓存、不广播、不落盘', async () => {
    const rx = createMockAiaoRx();
    markUnlogged(rx);
    const { plugin, scope, ready } = installScoped(rx);

    try {
      await ready;
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, {
        ...newEventData(TODO_ID_2, { opfsPath: 'a.txt' }),
        namespace: 'files_it',
        entity: 'FileMeta'
      });
      await plugin.flush();

      expect(rx.schemaManager.getEntityMetadata).toHaveBeenCalledWith('FileMeta', 'files_it');
      expect(plugin.cacheCount).toBe(0);
      expect(BroadcastChannelStub.instances[0]!.postMessage).not.toHaveBeenCalled();
      expect(idbState.store.size).toBe(0);
    } finally {
      await scope.dispose();
    }
  });

  it('写变更日志的实体照收：log 显式为 true 与 schema 里查不到的实体都不受影响', async () => {
    const rx = createMockAiaoRx();
    rx.schemaManager.getEntityMetadata.mockImplementation((entity: string) =>
      entity === 'Todo' ? { log: true } : undefined
    );
    const { plugin, scope, ready } = installScoped(rx);

    try {
      await ready;
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: 'logged' }));
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, { ...newEventData(UNKNOWN_ID), entity: 'LazyModuleEntity' });

      expect(plugin.list().map(entry => entry.cacheId)).toEqual([
        cacheId('Todo', TODO_ID_1),
        cacheId('LazyModuleEntity', UNKNOWN_ID)
      ]);
    } finally {
      await scope.dispose();
    }
  });

  it('另一个标签页广播这两类实体的 add：丢弃', async () => {
    const rx = createMockAiaoRx();
    markUnlogged(rx);
    const { plugin, scope, ready } = installScoped(rx);
    const channel = BroadcastChannelStub.instances[0]!;

    try {
      await ready;
      channel.emit({ type: 'add', clientId: 'other-tab', cacheId: PLUGIN_CACHE_ID, data: { id: TODO_ID_1 } });
      channel.emit({ type: 'add', clientId: 'other-tab', cacheId: UNLOGGED_CACHE_ID, data: { id: TODO_ID_2 } });
      await plugin.flush();

      expect(plugin.list()).toEqual([]);
      expect(idbState.store.size).toBe(0);
    } finally {
      await scope.dispose();
    }
  });

  it('恢复时删掉身份自洽的这两类存量草稿；身份不自洽的照旧登记为坏记录', async () => {
    idbState.store.set(PLUGIN_CACHE_ID, { id: TODO_ID_1 });
    idbState.store.set(UNLOGGED_CACHE_ID, { id: TODO_ID_2, opfsPath: 'a.txt' });
    idbState.store.set('plugin_it:PluginLedger:not-a-uuid', { id: 'mismatch' });
    const rx = createMockAiaoRx();
    markUnlogged(rx);
    const { plugin, scope, ready } = installScoped(rx);

    try {
      await ready;

      expect(idbState.store.has(PLUGIN_CACHE_ID)).toBe(false);
      expect(idbState.store.has(UNLOGGED_CACHE_ID)).toBe(false);
      expect(plugin.list()).toEqual([]);
      expect(plugin.corruptedEntries).toEqual([
        { key: 'plugin_it:PluginLedger:not-a-uuid', reason: expect.stringContaining('不是合法 UUID') }
      ]);
    } finally {
      await scope.dispose();
    }
  });
});

describe('草稿按检出位分区（US-314 B2.4）', () => {
  @Entity({ namespace: 'default', name: 'Todo', properties: [{ name: 'title', type: PropertyType.string }] })
  class PartitionTodo extends EntityBase {}

  /** 不进影子表集的实体（形同 QueryCache 同步的实体）：无论挂哪套都写主表集 */
  @Entity({ namespace: 'default', name: 'Lookup', properties: [{ name: 'title', type: PropertyType.string }] })
  class PartitionLookup extends EntityBase {}

  const CHECKOUT = WorktreeTableSet.of('wt_a', [PartitionTodo]);
  const OTHER_CHECKOUT = WorktreeTableSet.of('wt_b', [PartitionTodo]);
  const LOOKUP_ID: UUID = '00000000-0000-0000-0000-000000000004';
  const shadowKey = (suffix: string, id: UUID) => `${suffix}:${cacheId('Todo', id)}`;

  /** 让替身认得这两个实体：草稿可见与否按实体在挂着那套表上写落在哪套表判 */
  const createPartitionAiaoRx = () => {
    const rx = createMockAiaoRx();
    rx.schemaManager.getEntityMetadata.mockImplementation((entity: string, namespace: string) => {
      if (namespace !== 'default') return undefined;
      if (entity === 'Todo') return getEntityMetadata(PartitionTodo);
      if (entity === 'Lookup') return getEntityMetadata(PartitionLookup);
      return undefined;
    });
    return rx;
  };

  const lookupNewEvent = (id: UUID): TestEntityEventData => ({ ...newEventData(id), entity: 'Lookup' });
  const sortedIds = (plugin: AiaoRxPluginWorkspace) =>
    plugin
      .list()
      .map(entry => entry.cacheId)
      .sort();

  beforeEach(() => {
    vi.stubGlobal('BroadcastChannel', BroadcastChannelStub as unknown as typeof BroadcastChannel);
  });

  it('挂在检出位上新建的草稿存在带后缀的键下；主表集的草稿键照旧', async () => {
    const rx = createPartitionAiaoRx();
    rx.worktreeTableSet$.next(CHECKOUT);
    const { plugin, scope, ready } = installScoped(rx);

    try {
      await ready;
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, {
        ...newEventData(TODO_ID_1, { title: '检出位里' }),
        tableSetSuffix: 'wt_a'
      });
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, lookupNewEvent(LOOKUP_ID));
      await plugin.flush();

      expect([...idbState.store.keys()].sort()).toEqual(
        [shadowKey('wt_a', TODO_ID_1), cacheId('Lookup', LOOKUP_ID)].sort()
      );
      // 公开的草稿主键不带分区
      expect(sortedIds(plugin)).toEqual([cacheId('Todo', TODO_ID_1), cacheId('Lookup', LOOKUP_ID)].sort());
    } finally {
      await scope.dispose();
    }
  });

  it('只恢复挂着那套表读得到的草稿；别的检出位与主表集的原样留在库里', async () => {
    idbState.store.set(cacheId('Todo', TODO_ID_1), { id: TODO_ID_1, title: '主检出位的' });
    idbState.store.set(shadowKey('wt_a', TODO_ID_2), { id: TODO_ID_2, title: '这个检出位的' });
    idbState.store.set(shadowKey('wt_b', UNKNOWN_ID), { id: UNKNOWN_ID, title: '别的检出位的' });
    idbState.store.set(cacheId('Lookup', LOOKUP_ID), { id: LOOKUP_ID, title: '不进影子表的实体' });
    const rx = createPartitionAiaoRx();
    rx.worktreeTableSet$.next(CHECKOUT);
    const { plugin, scope, ready } = installScoped(rx);

    try {
      await ready;

      expect(sortedIds(plugin)).toEqual([cacheId('Todo', TODO_ID_2), cacheId('Lookup', LOOKUP_ID)].sort());
      expect(idbState.store.size).toBe(4);
    } finally {
      await scope.dispose();
    }
  });

  it('换挂：旧视图排队的写先落盘，再换成新视图的草稿；挂回来原样恢复', async () => {
    idbState.store.set(shadowKey('wt_a', TODO_ID_2), { id: TODO_ID_2, title: '检出位里的' });
    const rx = createPartitionAiaoRx();
    const { plugin, scope, ready } = installScoped(rx, { autoSave: false });

    try {
      await ready;
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: '主检出位上没存的' }));
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, lookupNewEvent(LOOKUP_ID));
      expect(idbState.store.has(cacheId('Todo', TODO_ID_1))).toBe(false);

      rx.worktreeTableSet$.next(CHECKOUT);
      await plugin.ready;

      expect(idbState.store.get(cacheId('Todo', TODO_ID_1))).toMatchObject({ title: '主检出位上没存的' });
      expect(sortedIds(plugin)).toEqual([cacheId('Todo', TODO_ID_2), cacheId('Lookup', LOOKUP_ID)].sort());

      rx.worktreeTableSet$.next(WorktreeTableSet.MAIN);
      await plugin.ready;

      expect(sortedIds(plugin)).toEqual([cacheId('Todo', TODO_ID_1), cacheId('Lookup', LOOKUP_ID)].sort());
    } finally {
      await scope.dispose();
    }
  });

  it('只认挂着那套表上的收尾：别的表集上同 id 的 CREATE 不清这条草稿', async () => {
    const rx = createPartitionAiaoRx();
    rx.worktreeTableSet$.next(CHECKOUT);
    const { plugin, scope, ready } = installScoped(rx);

    try {
      await ready;
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, { ...newEventData(TODO_ID_1), tableSetSuffix: 'wt_a' });
      dispatch(rx, ENTITY_LOCAL_CREATE_EVENT, createEventData(TODO_ID_1));
      expect(plugin.cacheCount).toBe(1);

      dispatch(rx, ENTITY_LOCAL_CREATE_EVENT, { ...createEventData(TODO_ID_1), tableSetSuffix: 'wt_a' });
      expect(plugin.cacheCount).toBe(0);
    } finally {
      await scope.dispose();
    }
  });

  it('跨标签页：广播带上分区，收方只收挂着同一套表读得到的', async () => {
    const rx = createPartitionAiaoRx();
    const { plugin, scope, ready } = installScoped(rx);
    const channel = BroadcastChannelStub.instances[0]!;

    try {
      await ready;
      channel.emit({
        type: 'add',
        clientId: 'other-tab',
        cacheId: cacheId('Todo', TODO_ID_1),
        partition: 'wt_a',
        data: { id: TODO_ID_1 }
      });
      channel.emit({
        type: 'add',
        clientId: 'other-tab',
        cacheId: cacheId('Todo', TODO_ID_2),
        data: { id: TODO_ID_2 }
      });
      expect(plugin.list().map(entry => entry.cacheId)).toEqual([cacheId('Todo', TODO_ID_2)]);

      rx.worktreeTableSet$.next(OTHER_CHECKOUT);
      await plugin.ready;
      dispatch(rx, ENTITY_LOCAL_NEW_EVENT, { ...newEventData(UNKNOWN_ID), tableSetSuffix: 'wt_b' });

      expect(channel.postMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'add', cacheId: cacheId('Todo', UNKNOWN_ID), partition: 'wt_b' })
      );
    } finally {
      await scope.dispose();
    }
  });

  it('discard 删的是带后缀的那个键', async () => {
    idbState.store.set(shadowKey('wt_a', TODO_ID_1), { id: TODO_ID_1, title: '检出位里的' });
    const rx = createPartitionAiaoRx();
    rx.worktreeTableSet$.next(CHECKOUT);
    const { plugin, scope, ready } = installScoped(rx);

    try {
      await ready;
      expect(plugin.discard(cacheId('Todo', TODO_ID_1))).toBe(true);
      await plugin.flush();

      expect(idbState.store.has(shadowKey('wt_a', TODO_ID_1))).toBe(false);
    } finally {
      await scope.dispose();
    }
  });

  it('四段键的首段不是表集后缀：登记成坏记录，不删', async () => {
    idbState.store.set(`nope:${cacheId('Todo', TODO_ID_1)}`, { id: TODO_ID_1 });
    const rx = createPartitionAiaoRx();
    const { plugin, scope, ready } = installScoped(rx);

    try {
      await ready;

      expect(plugin.list()).toEqual([]);
      expect(plugin.corruptedEntries).toEqual([
        { key: `nope:${cacheId('Todo', TODO_ID_1)}`, reason: expect.stringContaining('三段式') }
      ]);
      expect(idbState.store.size).toBe(1);
    } finally {
      await scope.dispose();
    }
  });

  /**
   * 同一实体在两个分区上可以各有一条草稿（主表集与检出位上同一个 UUID）。换挂之后、旧视图排着的写落盘之前，
   * 新视图照常收新建与广播 —— 两条草稿的公开主键一样，排队必须按带分区的完整键各占一格，各自结算。
   */
  describe('换挂恢复窗口里两个分区上同 UUID 的草稿', () => {
    const mainKey = cacheId('Todo', TODO_ID_1);
    const checkoutKey = shadowKey('wt_a', TODO_ID_1);
    const storedTitle = (key: string) => (idbState.store.get(key) as { title?: string } | undefined)?.title;
    const viewTitles = (plugin: AiaoRxPluginWorkspace) =>
      plugin.list().map(entry => [entry.cacheId, entry.data['title']]);

    it('ready 之前在检出位上新建同 UUID 的草稿：主表集排着的那条照样落到主表集的键', async () => {
      const rx = createPartitionAiaoRx();
      const { plugin, scope, ready } = installScoped(rx, { autoSave: false });

      try {
        await ready;
        dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: '主表集上没存的' }));
        rx.worktreeTableSet$.next(CHECKOUT);
        dispatch(rx, ENTITY_LOCAL_NEW_EVENT, {
          ...newEventData(TODO_ID_1, { title: '检出位上同 UUID 的' }),
          tableSetSuffix: 'wt_a'
        });
        await plugin.ready;
        await plugin.flush();

        expect(storedTitle(mainKey)).toBe('主表集上没存的');
        expect(storedTitle(checkoutKey)).toBe('检出位上同 UUID 的');
        expect(viewTitles(plugin)).toEqual([[mainKey, '检出位上同 UUID 的']]);

        rx.worktreeTableSet$.next(WorktreeTableSet.MAIN);
        await plugin.ready;
        expect(viewTitles(plugin)).toEqual([[mainKey, '主表集上没存的']]);
      } finally {
        await scope.dispose();
      }
    });

    it('ready 之前收到另一个标签页同 UUID 的检出位草稿：两个分区的键各自落盘', async () => {
      const rx = createPartitionAiaoRx();
      const { plugin, scope, ready } = installScoped(rx, { autoSave: false });
      const channel = BroadcastChannelStub.instances[0]!;

      try {
        await ready;
        dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: '主表集上没存的' }));
        rx.worktreeTableSet$.next(CHECKOUT);
        channel.emit({
          type: 'add',
          clientId: 'other-tab',
          cacheId: mainKey,
          partition: 'wt_a',
          data: { id: TODO_ID_1, title: '另一个标签页的' }
        });
        await plugin.ready;
        await plugin.flush();

        expect(storedTitle(mainKey)).toBe('主表集上没存的');
        expect(storedTitle(checkoutKey)).toBe('另一个标签页的');

        rx.worktreeTableSet$.next(WorktreeTableSet.MAIN);
        await plugin.ready;
        expect(viewTitles(plugin)).toEqual([[mainKey, '主表集上没存的']]);
      } finally {
        await scope.dispose();
      }
    });

    it('旧分区排着删除、新分区新建同 UUID：主表集那条照删，检出位那条照存', async () => {
      idbState.store.set(mainKey, { id: TODO_ID_1, title: '主表集已落盘的' });
      const rx = createPartitionAiaoRx();
      const { plugin, scope, ready } = installScoped(rx, { autoSave: false });

      try {
        await ready;
        expect(plugin.discard(mainKey)).toBe(true);
        rx.worktreeTableSet$.next(CHECKOUT);
        dispatch(rx, ENTITY_LOCAL_NEW_EVENT, {
          ...newEventData(TODO_ID_1, { title: '检出位上同 UUID 的' }),
          tableSetSuffix: 'wt_a'
        });
        await plugin.ready;
        await plugin.flush();

        expect(idbState.store.has(mainKey)).toBe(false);
        expect(storedTitle(checkoutKey)).toBe('检出位上同 UUID 的');

        rx.worktreeTableSet$.next(WorktreeTableSet.MAIN);
        await plugin.ready;
        expect(plugin.list()).toEqual([]);
      } finally {
        await scope.dispose();
      }
    });

    it('旧分区排着新建、新分区的恢复窗口里删除同 UUID：主表集那条照存，检出位那条照删', async () => {
      idbState.store.set(checkoutKey, { id: TODO_ID_1, title: '检出位已落盘的' });
      const rx = createPartitionAiaoRx();
      const { plugin, scope, ready } = installScoped(rx, { autoSave: false });

      try {
        await ready;
        dispatch(rx, ENTITY_LOCAL_NEW_EVENT, newEventData(TODO_ID_1, { title: '主表集上没存的' }));
        // 换挂前那次落盘失败：主表集那条回到队列，与新视图恢复窗口里登记的删除同时排着
        setManyMock.mockRejectedValueOnce(new Error('IndexedDB 写盘失败'));
        rx.worktreeTableSet$.next(CHECKOUT);
        dispatch(rx, ENTITY_LOCAL_REMOVE_EVENT, { ...removeEventData(TODO_ID_1), tableSetSuffix: 'wt_a' });
        await plugin.ready;
        await plugin.flush();

        expect(storedTitle(mainKey)).toBe('主表集上没存的');
        expect(idbState.store.has(checkoutKey)).toBe(false);
      } finally {
        await scope.dispose();
      }
    });
  });
});
