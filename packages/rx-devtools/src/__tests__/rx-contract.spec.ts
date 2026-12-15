/**
 * @fileoverview RDT-013 / RDT-009 / RDT-017：与 `@aiao/rx` 的真实契约。
 *
 * @remarks
 * 其余 spec 全部跑在手写夹具上 —— 夹具是照着连接器**现在的用法**写的，
 * 于是「连接器要的形状」和「AiaoRx 真实提供的形状」之间的偏差永远测不出来：
 * 上游把 `addEventListener` 改成泛型、把 `EntityMetadata.encryptedPropertyMap`
 * 换成别的容器，夹具照跑不误，真正的信号只会以三端 demo 里的 `as any` 形式出现。
 *
 * 本文件用**真实的 `AiaoRx` 实例**调用 `init()`，一处断言都不加。
 * 它守两件事：
 *
 * 1. 类型层：`init(rx, getEntityMetadata)` 必须零断言编译通过（RDT-013）；
 * 2. 值层：订阅的事件清单必须对 `AiaoRxEventMap` 穷尽表态（RDT-009）。
 *
 * `new AiaoRx()` 只做纯内存的构造（见 `AiaoRx.ts` 构造函数），**不调用 `init()`**，
 * 因此不需要任何存储适配器，也不会碰 OPFS / IDB。
 */
import type { AiaoRxEvent, EntityMetadata, EntityType } from '@aiao/rx';
import { AiaoRx, AiaoRxBranch, getEntityMetadata, SyncType } from '@aiao/rx';
import type { VersionManager } from '@aiao/rx-plugin-history';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DevToolsAiaoRx,
  DevToolsEntityMetadata,
  DevToolsVersionManager,
  GetEntityMetadataFn
} from '../connector.js';
import { DevToolsConnector, RX_EVENT_TYPES } from '../connector.js';
import { RX_DEVTOOLS_MESSAGE } from '../types.js';
import {
  createPostMessageSpy,
  installChannelStub,
  restoreChannelStub,
  sendToConnector
} from './fixtures/devtools-channel.js';

function createAiaoRx(): AiaoRx {
  return new AiaoRx({
    dbName: 'devtools-contract',
    entities: [AiaoRxBranch],
    sync: { type: SyncType.None, local: { adapter: 'memory' } }
  });
}

describe('rx contract', () => {
  let connector: DevToolsConnector;
  let postMessageSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    installChannelStub();
    postMessageSpy = createPostMessageSpy();
    vi.spyOn(window, 'postMessage').mockImplementation(postMessageSpy as unknown as typeof window.postMessage);
    connector = new DevToolsConnector();
  });

  afterEach(() => {
    connector.disconnect();
    restoreChannelStub();
    vi.restoreAllMocks();
  });

  /** 完成握手，把连接器从「缓冲」切到「直发」—— 出站断言必须在这之后做。 */
  function ackHandshake(): void {
    sendToConnector({
      source: RX_DEVTOOLS_MESSAGE,
      direction: 'devtools-to-page',
      type: 'HANDSHAKE_ACK',
      payload: null,
      timestamp: 0,
      sequence: 1
    });
  }

  describe('type contract', () => {
    it('MUST accept a real AiaoRX instance and getEntityMetadata without any assertion', () => {
      const rx = createAiaoRx();

      // 这一行就是断言本身：它一旦编译不过，三端 demo 就得重新长回 `as any`。
      // 运行时不抛 = 连接器没有依赖任何 AiaoRx 上不存在的成员。
      expect(() => connector.init(rx, getEntityMetadata)).not.toThrow();
    });

    it('MUST keep the real AiaoRX assignable to DevToolsAiaoRx and EntityMetadata to DevToolsEntityMetadata', () => {
      // 纯编译期断言：赋值方向必须是「真实类型 → devtools 类型」。
      // 反向不成立是刻意的，devtools 的形状比上游宽（见 DevToolsEntityMetadata 的 @remarks）。
      const rx: DevToolsAiaoRx = createAiaoRx();
      const metadata: DevToolsEntityMetadata = getEntityMetadata(AiaoRxBranch);
      const widened: DevToolsEntityMetadata = {} as EntityMetadata;
      const readMetadata: GetEntityMetadataFn = getEntityMetadata;

      expect(rx.version).toBe(createAiaoRx().version);
      expect(metadata.name).toBe('AiaoRxBranch');
      expect(widened).toBeDefined();
      expect(readMetadata(AiaoRxBranch)?.name).toBe('AiaoRxBranch');
    });

    // `DevToolsVersionManager` 是本包唯一手写的上游形状——`VersionManager` 住在
    // `@aiao/rx-plugin-history` 里，而装不装历史插件是宿主的自由，devtools 不该
    // 把它写进自己的依赖拓扑（见 `connector-types.ts` 的 @remarks）。手写就会漂移，
    // 所以这里把真实 `VersionManager` 赋过去：上游改了三个分支写方法中任何一个的签名，
    // 这一行先编译失败，而不是等面板发出一条永远失败的命令。
    //
    // 插件只作为 **devDependency + type-only import** 出现：类型在编译期擦除，
    // 不进运行时产物，也不给 devtools 的消费者增加安装拓扑负担。
    it('MUST keep the real VersionManager assignable to DevToolsVersionManager', () => {
      const versionManager: DevToolsVersionManager = {} as VersionManager;

      expect(versionManager).toBeDefined();
    });

    it('MUST read encrypted property names off the real EntityMetadata shape', () => {
      // 连接器只取 keys() 当加密字段名单。上游若把 encryptedPropertyMap 换成
      // 非 Map 容器，这条先红 —— 而不是等到面板把密文当明文播出去。
      const metadata: DevToolsEntityMetadata = getEntityMetadata(AiaoRxBranch);
      const names = [...(metadata.encryptedPropertyMap?.keys() ?? [])];

      expect(Array.isArray(names)).toBe(true);
    });
  });

  describe('event subscription exhaustiveness', () => {
    it('MUST subscribe every AiaoRxEventMap key', () => {
      const rx = createAiaoRx();
      const addEventListener = vi.spyOn(rx, 'addEventListener');

      connector.init(rx, getEntityMetadata);

      const subscribed = new Set(addEventListener.mock.calls.map(([type]) => type));

      expect([...subscribed].sort()).toEqual([...RX_EVENT_TYPES].sort());
    });

    // US-023 AC#31：穷尽性断言对「新事件被填成 false」是绿的 —— 清单里有键就算表过态。
    // 远端失效是 QueryCache 诊断的关键一环，必须显式钉成转发。
    //
    // 断言落在**出站消息**上，不落在 `RX_EVENT_SUBSCRIPTIONS.REMOTE_ENTITY_INVALIDATED === true`：
    // 后者只是在读回配置表自己写的那一格，转发链上任何一环断掉（订阅没建、遮罩把它吃了、
    // 序列化丢了 eventType）它都照绿。这里走的是真实链路 ——
    // 真 `AiaoRx` 派发 → 连接器监听 → 遮罩 → 序列化 → 传输层。
    it('MUST forward REMOTE_ENTITY_INVALIDATED all the way to the transport', () => {
      const rx = createAiaoRx();
      connector.init(rx, getEntityMetadata);
      ackHandshake();
      postMessageSpy.mockClear();

      // 走公开 API 而不是手搓事件对象：宿主推送通道就是这么用的（见 AiaoRx.ts 的用例注释）。
      rx.invalidateRemoteEntity('AiaoRxBranch');

      const forwarded = postMessageSpy.mock.calls
        .map(([message]) => message as { type: string; payload: { eventType: string; data: Record<string, unknown> } })
        .filter(message => message.type === 'EVENT' && message.payload.eventType === 'REMOTE_ENTITY_INVALIDATED');

      expect(forwarded, '远端失效没有到达传输层').toHaveLength(1);
      expect(forwarded[0].payload.data['entity']).toBe('AiaoRxBranch');
    });

    it('MUST NOT subscribe an event name that AiaoRX does not dispatch', () => {
      // SYNC_START 这类拼错的事件名不会报错，只会静默订阅一个永不触发的键
      // ——本仓的两条边界用例就曾这样对着零事件跑绿。反向核对：清单里的每个名字
      // 都必须能在真实实例上完成一次「派发 → 收到」闭环。
      const rx = createAiaoRx();
      const received: string[] = [];
      for (const type of RX_EVENT_TYPES) rx.addEventListener(type, event => received.push(event.type));

      for (const type of RX_EVENT_TYPES) {
        // 本条测的是**事件名**，不是 payload 形状：`entities: []` 只是为了让
        // AiaoRx 内部那个读 `event.entities` 的 QueryManager 监听器能走完。
        rx.dispatchEvent({ type, entities: [] } as unknown as AiaoRxEvent);
      }

      expect(received).toEqual([...RX_EVENT_TYPES]);
    });

    it('MUST detach every listener it attached on disconnect', () => {
      const rx = createAiaoRx();
      const removeEventListener = vi.spyOn(rx, 'removeEventListener');

      connector.init(rx, getEntityMetadata);
      connector.disconnect();

      expect(removeEventListener.mock.calls.map(([type]) => type).sort()).toEqual([...RX_EVENT_TYPES].sort());
    });
  });

  describe('entity collection', () => {
    it('MUST resolve registered entities through the real metadata reader', () => {
      const rx = createAiaoRx();
      const entities: EntityType[] = [...rx.config.entities];

      connector.init(rx, getEntityMetadata);

      expect(entities.map(entity => getEntityMetadata(entity).name)).toContain('AiaoRxBranch');
    });

    // `config.entities` 是**活数组**（`LIVE_BEHAVIOUR_CONFIG_KEYS` 把它排除在冻结之外）：
    // `SchemaManager.init()` 往里补系统实体，插件 `install()` 往里 push 自己的实体。
    // `dev-rx-http` / `dev-rx-supabase` 都是先 `connector.init()` 再 `rx.init()`，
    // 于是快照式的注册表连 `AiaoRxChange` 都看不见 —— 面板报「实体不存在」的那条路。
    it('MUST see entities that AiaoRX registers after the connector was initialised', () => {
      const rx = new AiaoRx({
        dbName: 'devtools-contract-late',
        entities: [],
        sync: { type: SyncType.None, local: { adapter: 'memory' } }
      });

      connector.init(rx, getEntityMetadata);
      // 真实注册动作：与 `SchemaManager.init()` / `AiaoRxPluginStorage.install()` 同一条语句。
      rx.config.entities.push(AiaoRxBranch);
      ackHandshake();
      postMessageSpy.mockClear();

      sendToConnector({
        source: RX_DEVTOOLS_MESSAGE,
        direction: 'devtools-to-page',
        type: 'INSPECT_DB',
        payload: null,
        timestamp: 0,
        sequence: 2
      });

      const dbInfo = postMessageSpy.mock.calls
        .map(([message]) => message as { type: string; payload: { entities: { name: string }[] } })
        .filter(message => message.type === 'DB_INFO');

      expect(dbInfo[0].payload.entities.map(entity => entity.name)).toContain('AiaoRxBranch');
    });
  });
});
