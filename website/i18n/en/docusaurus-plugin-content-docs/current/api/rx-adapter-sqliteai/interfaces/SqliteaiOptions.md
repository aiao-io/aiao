# SqliteaiOptions

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L49)

SqliteAI 适配器完整选项（含可选的自定义 Repository 注册表）。

## Extends

- `SqliteaiOptionsBase`

## Properties

### batchTimeout? \{#batchtimeout\}

```ts
batchTimeout?: number;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L30)

#### Default

```ts
16（BALANCED）@see BATCH_TIMEOUT
```

#### Inherited from

`SqliteaiOptionsBase.batchTimeout`

---

### cacheSizeKb? \{#cachesizekb\}

```ts
cacheSizeKb?: number;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L28)

#### See

https://www.sqlite.org/pragma.html#pragma_cache_size

#### Default

```ts
51200;
```

#### Inherited from

`SqliteaiOptionsBase.cacheSizeKb`

---

### locateFile? \{#locatefile\}

```ts
locateFile?: (name) => string;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L24)

自定义 Emscripten 资源定位函数；不能传给 worker。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

#### Returns

`string`

#### Remarks

函数身份参与模块缓存判定：`sqliteaiLoad` 的模块级 WASM 缓存按引用比较 `locateFile`，
传同一个引用才复用已加载的模块。请传模块级的稳定引用；每次新建内联闭包（哪怕源码相同）
都会被当成另一份配置，重新初始化一遍 WASM。

#### Inherited from

`SqliteaiOptionsBase.locateFile`

---

### opfs? \{#opfs\}

```ts
opfs?: boolean;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L13)

#### Inherited from

`SqliteaiOptionsBase.opfs`

---

### opfsFallback? \{#opfsfallback\}

```ts
opfsFallback?: OpfsFallback;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L32)

OPFS 数据库打开失败时的行为。@default 'throw'

#### See

Oo1ClientBase

#### Inherited from

`SqliteaiOptionsBase.opfsFallback`

---

### opfsProxyPath? \{#opfsproxypath\}

```ts
opfsProxyPath?: string;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L15)

#### Inherited from

`SqliteaiOptionsBase.opfsProxyPath`

---

### print? \{#print\}

```ts
print?: (msg) => void;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L25)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `msg`     | `string` |

#### Returns

`void`

#### Inherited from

`SqliteaiOptionsBase.print`

---

### printErr? \{#printerr\}

```ts
printErr?: (msg) => void;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L26)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `msg`     | `string` |

#### Returns

`void`

#### Inherited from

`SqliteaiOptionsBase.printErr`

---

### repositories? \{#repositories\}

```ts
repositories?: Record<string, SqliteaiRepositoryConstructor<RepositoryBase<AnyEntityType>>>;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L50)

---

### sharedWorker? \{#sharedworker\}

```ts
sharedWorker?: boolean;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L35)

#### Inherited from

`SqliteaiOptionsBase.sharedWorker`

---

### sharedWorkerInstance? \{#sharedworkerinstance\}

```ts
sharedWorkerInstance?: SharedWorker;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L36)

#### Inherited from

`SqliteaiOptionsBase.sharedWorkerInstance`

---

### wasmPath? \{#wasmpath\}

```ts
wasmPath?: string;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L14)

#### Inherited from

`SqliteaiOptionsBase.wasmPath`

---

### worker? \{#worker\}

```ts
worker?: boolean;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L33)

#### Inherited from

`SqliteaiOptionsBase.worker`

---

### workerInstance? \{#workerinstance\}

```ts
workerInstance?: Worker;
```

Defined in: [rx-adapter-sqliteai/src/sqliteai.interface.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/sqliteai.interface.ts#L34)

#### Inherited from

`SqliteaiOptionsBase.workerInstance`
