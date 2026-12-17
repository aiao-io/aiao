# Oo1LoadOptions

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L22)

`oo1` WASM 加载选项，所有 sqlite/sqliteai 适配器共享。

`oo1` 指上游官方 SQLite WASM 的 **Object Oriented API v1**
（`sqlite3.oo1.DB`），不是 rx 自创缩写；本文件只服务走该面的
`@sqlite.org/sqlite-wasm` / `@sqliteai/sqlite-wasm` 加载路径。

- `opfs`：是否启用 OPFS 持久化（需要 Worker / Atomics 支持）
- `wasmPath`：手动指定 sqlite3.wasm URL，覆盖默认相对路径
- `opfsProxyPath`：OPFS proxy worker 脚本的自定义路径（用于 bundler 重写）
- `locateFile`：完全自定义资源解析逻辑，优先级最高
- `print` / `printErr`：覆盖默认日志通道
- `cacheSizeKb` / `batchTimeout`：透传给 SqliteClient 初始化

## Properties

### batchTimeout? \{#batchtimeout\}

```ts
batchTimeout?: number;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L30)

---

### cacheSizeKb? \{#cachesizekb\}

```ts
cacheSizeKb?: number;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L29)

---

### locateFile? \{#locatefile\}

```ts
locateFile?: (name) => string;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L26)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

#### Returns

`string`

---

### opfs? \{#opfs\}

```ts
opfs?: boolean;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L23)

---

### opfsProxyPath? \{#opfsproxypath\}

```ts
opfsProxyPath?: string;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L25)

---

### print? \{#print\}

```ts
print?: (msg) => void;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L27)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `msg`     | `string` |

#### Returns

`void`

---

### printErr? \{#printerr\}

```ts
printErr?: (msg) => void;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L28)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `msg`     | `string` |

#### Returns

`void`

---

### wasmPath? \{#wasmpath\}

```ts
wasmPath?: string;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L24)
