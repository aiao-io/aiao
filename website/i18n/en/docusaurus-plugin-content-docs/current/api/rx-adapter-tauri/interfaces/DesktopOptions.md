# DesktopOptions

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-options.interface.d.ts:13

桌面适配器选项。

## Extends

- [`IAiaoRxAdapterOptions`](/api/rx/type-aliases/IAiaoRxAdapterOptions.md)
- [`SqliteBaseOptions`](/api/rx-adapter-sqlite-core/interfaces/SqliteBaseOptions.md)

## Properties

### batchTimeout? \{#batchtimeout\}

```ts
batchTimeout?: number;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-options.interface.d.ts:38

变更事件的防抖窗口（毫秒），省略时用 host 的默认值。

#### Remarks

与 wasm 适配器的同名选项同义：窗口内的连续写入合并成一次派发。
调小它降低响应延迟，调大它减少唤醒次数；无论怎么配，一批最多攒 `MAX_BATCH_WAIT_MS`。

---

### databaseName? \{#databasename\}

```ts
databaseName?: string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-options.interface.d.ts:30

覆盖逻辑数据库名。

#### Remarks

省略时按 `${rx.config.dbName}${DEFAULT_DATABASE_SUFFIX}` 推导。
它是**应用作用域内的逻辑名**，不是路径；物理位置只有 host 知道（AC#3）。
接管一个已存在的库、或多个 AiaoRx 实例要共用同一个文件时才需要显式指定。

---

### repositories? \{#repositories\}

```ts
repositories?: Record<string, AdapterRepositoryConstructor<AiaoRxAdapterSqliteBase>>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/sqlite-core.types.d.ts:92

#### Inherited from

[`SqliteBaseOptions`](/api/rx-adapter-sqlite-core/interfaces/SqliteBaseOptions.md).[`repositories`](/api/rx-adapter-sqlite-core/interfaces/SqliteBaseOptions.md#repositories)

---

### transport? \{#transport\}

```ts
transport?: DesktopHostTransport;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-options.interface.d.ts:21

与 host 通信的传输层。

#### Remarks

省略时从 preload 注入的全局读取（见 `resolveDesktopHostTransport`）。
显式传入主要用于测试，以及 renderer 之外的宿主（worker、Node 集成测试）。
