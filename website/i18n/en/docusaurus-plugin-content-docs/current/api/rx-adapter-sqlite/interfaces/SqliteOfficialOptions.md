# SqliteOfficialOptions

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L51)

官方 sqlite-wasm 适配器的完整选项。

## Extends

- `SqliteOfficialOptionsBase`

## Properties

### batchTimeout? \{#batchtimeout\}

```ts
batchTimeout?: number;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L31)

#### Default

```ts
16（BALANCED）@see BATCH_TIMEOUT
```

#### Inherited from

`SqliteOfficialOptionsBase.batchTimeout`

---

### cacheSizeKb? \{#cachesizekb\}

```ts
cacheSizeKb?: number;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L29)

#### See

https://www.sqlite.org/pragma.html#pragma_cache_size

#### Default

```ts
51200;
```

#### Inherited from

`SqliteOfficialOptionsBase.cacheSizeKb`

---

### locateFile? \{#locatefile\}

```ts
locateFile?: (name) => string;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L23)

自定义 Emscripten 资源定位函数；不能传给 worker。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

#### Returns

`string`

#### Remarks

函数身份参与模块缓存判定：`sqliteLoad` 的模块级 WASM 缓存按引用比较 `locateFile`，
传同一个引用才复用已加载的模块。请传模块级的稳定引用；每次新建内联闭包（哪怕源码相同）
都会被当成另一份配置，重新初始化一遍 WASM。

#### Inherited from

`SqliteOfficialOptionsBase.locateFile`

---

### opfs? \{#opfs\}

```ts
opfs?: boolean;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L10)

是否使用 OPFS 持久化数据库。

#### Inherited from

`SqliteOfficialOptionsBase.opfs`

---

### opfsFallback? \{#opfsfallback\}

```ts
opfsFallback?: OpfsFallback;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L33)

OPFS 数据库打开失败时的行为。@default 'throw'

#### See

Oo1ClientBase

#### Inherited from

`SqliteOfficialOptionsBase.opfsFallback`

---

### opfsProxyPath? \{#opfsproxypath\}

```ts
opfsProxyPath?: string;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L14)

OPFS proxy worker 文件的显式 URL。

#### Inherited from

`SqliteOfficialOptionsBase.opfsProxyPath`

---

### print? \{#print\}

```ts
print?: (msg) => void;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L25)

sqlite 标准输出处理函数；不能传给 worker。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `msg`     | `string` |

#### Returns

`void`

#### Inherited from

`SqliteOfficialOptionsBase.print`

---

### printErr? \{#printerr\}

```ts
printErr?: (msg) => void;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L27)

sqlite 标准错误处理函数；不能传给 worker。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `msg`     | `string` |

#### Returns

`void`

#### Inherited from

`SqliteOfficialOptionsBase.printErr`

---

### repositories? \{#repositories\}

```ts
repositories?: Record<string, SqliteOfficialRepositoryConstructor<RepositoryBase<AnyEntityType>>>;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L53)

按实体名覆盖默认 Repository / TreeRepository 的构造器。

---

### sharedWorker? \{#sharedworker\}

```ts
sharedWorker?: boolean;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L39)

是否在 shared worker 中运行客户端。

#### Inherited from

`SqliteOfficialOptionsBase.sharedWorker`

---

### sharedWorkerInstance? \{#sharedworkerinstance\}

```ts
sharedWorkerInstance?: SharedWorker;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L41)

由调用方创建并持有的 shared worker。

#### Inherited from

`SqliteOfficialOptionsBase.sharedWorkerInstance`

---

### wasmPath? \{#wasmpath\}

```ts
wasmPath?: string;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L12)

sqlite WASM 文件的显式 URL。

#### Inherited from

`SqliteOfficialOptionsBase.wasmPath`

---

### worker? \{#worker\}

```ts
worker?: boolean;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L35)

是否在专用 worker 中运行客户端。

#### Inherited from

`SqliteOfficialOptionsBase.worker`

---

### workerInstance? \{#workerinstance\}

```ts
workerInstance?: Worker;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official.interface.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official.interface.ts#L37)

由调用方创建并持有的专用 worker；适配器断开时不会代替调用方终止它。

#### Inherited from

`SqliteOfficialOptionsBase.workerInstance`
