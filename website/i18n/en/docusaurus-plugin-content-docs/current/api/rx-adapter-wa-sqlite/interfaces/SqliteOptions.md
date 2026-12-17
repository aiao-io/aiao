# SqliteOptions

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L77)

wa-sqlite 适配器配置。

## Extends

- `SqliteOptionsBase`

## Properties

### async? \{#async\}

```ts
async?: boolean;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L29)

加载哪个 wasm 构建：`true` = asyncify（`wa-sqlite-async.wasm`），`false` = 同步（`wa-sqlite.wasm`）。

#### Remarks

不指定时由所选 VFS 声明的能力决定。**同时支持两种模式的 VFS（如 `OPFSCoopSyncVFS`）
适配器无从猜测**，若 `wasmPath` 指向同步产物就必须显式传 `false`——
asyncify glue 与非 asyncify wasm 的 import/export 不兼容，混搭会在实例化阶段失败。

#### Inherited from

`SqliteOptionsBase.async`

---

### batchTimeout? \{#batchtimeout\}

```ts
batchTimeout?: number;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L67)

#### Default

```ts
16（BALANCED）@see BATCH_TIMEOUT（从包根导出）
```

#### Inherited from

`SqliteOptionsBase.batchTimeout`

---

### cacheSizeKb? \{#cachesizekb\}

```ts
cacheSizeKb?: number;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L65)

#### See

https://www.sqlite.org/pragma.html#pragma_cache_size

#### Default

```ts
51200;
```

#### Inherited from

`SqliteOptionsBase.cacheSizeKb`

---

### locateFile? \{#locatefile\}

```ts
locateFile?: (name) => string;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L63)

自定义 wasm 文件定位；函数引用也是重复初始化 identity 的一部分。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

#### Returns

`string`

#### Inherited from

`SqliteOptionsBase.locateFile`

---

### repositories? \{#repositories\}

```ts
repositories?: Record<string, SqliteRepositoryConstructor<RepositoryBase<AnyEntityType>>>;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L78)

---

### sharedWorker? \{#sharedworker\}

```ts
sharedWorker?: boolean;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L48)

使用 SharedWorker；必须与 [SqliteOptionsBase.sharedWorkerInstance](#sharedworkerinstance) 同时提供，且不能与 worker 同时启用。

#### Inherited from

`SqliteOptionsBase.sharedWorker`

---

### sharedWorkerInstance? \{#sharedworkerinstance\}

```ts
sharedWorkerInstance?: SharedWorker;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L54)

外部创建的 SharedWorker。

#### Remarks

适配器只使用其 port，不接管 SharedWorker 的生命周期。

#### Inherited from

`SqliteOptionsBase.sharedWorkerInstance`

---

### vfs? \{#vfs\}

```ts
vfs?: SupportVFS;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L20)

#### Inherited from

`SqliteOptionsBase.vfs`

---

### wasmPath? \{#wasmpath\}

```ts
wasmPath?: string;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L38)

wasm 产物的完整 URL。

#### Remarks

必须与 [SqliteOptionsBase.async](#async) 解析出的构建匹配。文件名明确指向对面那个构建时
会在加载前抛错；data URI / blob / 带哈希的自定义文件名不受命名约定限制。
需要自行接管解析请改用 [SqliteOptionsBase.locateFile](#locatefile)。

#### Inherited from

`SqliteOptionsBase.wasmPath`

---

### worker? \{#worker\}

```ts
worker?: boolean;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L40)

使用 dedicated Worker；必须与 [SqliteOptionsBase.workerInstance](#workerinstance) 同时提供。

#### Inherited from

`SqliteOptionsBase.worker`

---

### workerInstance? \{#workerinstance\}

```ts
workerInstance?: Worker;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L46)

外部创建的 dedicated Worker。

#### Remarks

适配器只使用该实例，不接管 `terminate()` 所有权。

#### Inherited from

`SqliteOptionsBase.workerInstance`

---

### workerOwnership? \{#workerownership\}

```ts
workerOwnership?: "caller" | "client";
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite.interface.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite.interface.ts#L61)

Worker transport 的生命周期所有者。

`caller`（默认）保留线程供后续连接复用；`client` 会在客户端代理释放或初始化失败时终止 dedicated Worker，
并释放 SharedWorker 的根端口。

#### Inherited from

`SqliteOptions`.[`workerOwnership`](#workerownership)
