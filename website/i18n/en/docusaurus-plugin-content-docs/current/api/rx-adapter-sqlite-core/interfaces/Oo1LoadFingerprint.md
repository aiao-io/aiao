# Oo1LoadFingerprint

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:268](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L268)

决定「加载到哪个 WASM 模块」的配置指纹。

## Remarks

SQLI-001 / SQLAI-001：两个官方适配器都用模块级单例缓存 `Oo1Static`，
但缓存键只记「是否用过 OPFS proxy patch」——
第一次用 `/a/sqlite.wasm` 初始化后，第二个 client 明确传 `/b/sqlite.wasm`
也会**静默拿到第一个模块**；两个不同 proxy URL 只要都启用 patch 同样命中同一缓存。

这里只纳入**真正决定加载什么**的字段。`print` / `printErr` 是模块级日志通道，
不影响加载哪个二进制，故不参与指纹（首次加载生效，后续调用传的会被忽略）。
`locateFile` 按**函数身份**比较：同一个回调复用，换一个回调（哪怕源码相同的另一个闭包）就重载——
函数没法按值比，但引用相等是可靠的，只比「有没有提供」会让第二个回调一次都不被调用。

## Properties

### hasLocateFile \{#haslocatefile\}

```ts
readonly hasLocateFile: boolean;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:272](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L272)

---

### locateFile? \{#locatefile\}

```ts
readonly locateFile?: (name) => string;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:274](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L274)

调用方给的 `locateFile` 回调本身，按引用比较；没给时为 `undefined`

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

#### Returns

`string`

---

### opfs \{#opfs\}

```ts
readonly opfs: boolean;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:269](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L269)

---

### opfsProxyPath \{#opfsproxypath\}

```ts
readonly opfsProxyPath: string | undefined;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:271](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L271)

---

### wasmPath \{#wasmpath\}

```ts
readonly wasmPath: string | undefined;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:270](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts#L270)
