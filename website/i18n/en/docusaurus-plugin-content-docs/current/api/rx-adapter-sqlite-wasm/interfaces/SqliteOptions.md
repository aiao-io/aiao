# SqliteOptions

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L80)

SQLite 适配器配置接口

## Extends

- `SqliteOptionsBase`

## Properties

### batchTimeout? \{#batchtimeout\}

```ts
batchTimeout?: number;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L67)

#### Default

```ts
16（BALANCED）@see BATCH_TIMEOUT
```

#### Inherited from

`SqliteOptionsBase.batchTimeout`

---

### cacheSizeKb? \{#cachesizekb\}

```ts
cacheSizeKb?: number;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L64)

#### See

https://www.sqlite.org/pragma.html#pragma_cache_size

#### Default

```ts
51200;
```

#### Inherited from

`SqliteOptionsBase.cacheSizeKb`

---

### fsRoot? \{#fsroot\}

```ts
fsRoot?: FileSystemDirectoryHandle;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L36)

`fs-handle` 专用：根目录句柄

#### Inherited from

`SqliteOptionsBase.fsRoot`

---

### idbLockPolicy? \{#idblockpolicy\}

```ts
idbLockPolicy?: "exclusive" | "shared" | "shared+hint";
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L42)

`idb` 专用：锁策略

#### Default

```ts
'shared+hint';
```

#### Inherited from

`SqliteOptions`.[`idbLockPolicy`](#idblockpolicy)

---

### idbLockTimeout? \{#idblocktimeout\}

```ts
idbLockTimeout?: number;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L48)

`idb` 专用：锁超时（毫秒）

#### Default

```ts
主线程为 250，Worker 传输为 Infinity
```

#### Inherited from

`SqliteOptionsBase.idbLockTimeout`

---

### readonly? \{#readonly\}

```ts
readonly?: boolean;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L31)

只读打开（`SQLITE_OPEN_READONLY`）

#### Inherited from

`SqliteOptionsBase.readonly`

---

### repositories? \{#repositories\}

```ts
repositories?: Record<string, SqliteRepositoryConstructor<RepositoryBase<RepositoryEntityType>>>;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L81)

---

### sharedWorker? \{#sharedworker\}

```ts
sharedWorker?: boolean;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L52)

#### Inherited from

`SqliteOptionsBase.sharedWorker`

---

### sharedWorkerInstance? \{#sharedworkerinstance\}

```ts
sharedWorkerInstance?: SharedWorker;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L53)

#### Inherited from

`SqliteOptionsBase.sharedWorkerInstance`

---

### vfs? \{#vfs\}

```ts
vfs?: SupportVFS;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L21)

存储预设。默认 `idb`

#### Inherited from

`SqliteOptionsBase.vfs`

---

### wasmUrl? \{#wasmurl\}

```ts
wasmUrl?: string;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L26)

wasm 文件 URL。不传则由 @subframe7536/sqlite-wasm 使用其内置默认路径

#### Inherited from

`SqliteOptionsBase.wasmUrl`

---

### worker? \{#worker\}

```ts
worker?: boolean;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L50)

#### Inherited from

`SqliteOptionsBase.worker`

---

### workerInstance? \{#workerinstance\}

```ts
workerInstance?: Worker;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L51)

#### Inherited from

`SqliteOptionsBase.workerInstance`

---

### workerOwnership? \{#workerownership\}

```ts
workerOwnership?: "caller" | "client";
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite.interface.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite.interface.ts#L61)

Worker transport 的生命周期所有者。

`caller`（默认）允许同一 Worker 在断开后复用，调用方最终负责 `terminate()`；
`client` 会在客户端代理释放或初始化失败时终止 Worker。

#### Inherited from

`SqliteOptions`.[`workerOwnership`](#workerownership)
