---
sidebar_label: 'WaSqliteClientRuntime⟨TOptions⟩'
---

# WaSqliteClientRuntime`<TOptions>`

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L47)

wa-sqlite 客户端的平台运行时。

## Type Parameters

| Type Parameter                                                     |
| ------------------------------------------------------------------ |
| <a id="type-parameter-toptions"></a> `TOptions` _extends_ `object` |

## Properties

### clientName \{#clientname\}

```ts
readonly clientName: string;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L48)

## Methods

### initializationSql()? \{#initializationsql\}

```ts
initializationSql ? cacheSizeKb : string;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L53)

#### Parameters

| Parameter     | Type     |
| ------------- | -------- |
| `cacheSizeKb` | `number` |

#### Returns

`string`

---

### load() \{#load\}

```ts
load(dbName, options): Promise<LoadedWaSqliteClientRuntime>;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L49)

#### Parameters

| Parameter | Type       |
| --------- | ---------- |
| `dbName`  | `string`   |
| `options` | `TOptions` |

#### Returns

`Promise`&lt;`LoadedWaSqliteClientRuntime`&gt;

---

### open() \{#open\}

```ts
open<T>(
   attempt,
   dbName,
   options
): Promise<T>;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L66)

执行打开，并决定打开失败后要不要整个重来。

#### Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

#### Parameters

| Parameter | Type                       | Description                                                                              |
| --------- | -------------------------- | ---------------------------------------------------------------------------------------- |
| `attempt` | () => `Promise`&lt;`T`&gt; | 一次完整的打开：`load` 新建模块与 VFS → `open_v2` → 初始化 SQL；失败时已关掉这一次的 VFS |
| `dbName`  | `string`                   | 库名                                                                                     |
| `options` | `TOptions`                 | 平台加载配置                                                                             |

#### Returns

`Promise`&lt;`T`&gt;

`attempt` 的结果

#### Remarks

重来就再调一次 `attempt`，不复用失败那次的模块与 VFS。浏览器对 `OPFSCoopSyncVFS` 按退避重试（US-221：整页刷新时
上一个页面还占着库文件的同步访问句柄）；不需要重试的平台直接 `attempt()`。

---

### releaseListener()? \{#releaselistener\}

```ts
releaseListener?(listener): void;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L52)

释放运行时的远端监听代理；使用本地回调的平台无需提供。

#### Parameters

| Parameter  | Type                                                                                                                                                  |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;[`SqliteChangeEvent`](/api/rx-adapter-sqlite-core/interfaces/SqliteChangeEvent.md)&gt; |

#### Returns

`void`

---

### resolve() \{#resolve\}

```ts
resolve(dbName, options): ResolvedWaSqliteClientOptions;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L50)

#### Parameters

| Parameter | Type       |
| --------- | ---------- |
| `dbName`  | `string`   |
| `options` | `TOptions` |

#### Returns

[`ResolvedWaSqliteClientOptions`](/api/rx-adapter-wa-sqlite/interfaces/ResolvedWaSqliteClientOptions.md)
