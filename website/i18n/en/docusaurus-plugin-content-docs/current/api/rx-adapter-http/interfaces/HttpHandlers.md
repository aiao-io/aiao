# HttpHandlers

Defined in: [rx-adapter-http/src/http.interface.ts:238](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L238)

阶段 A 的 handler 集合。

## Remarks

**命名方向要注意**：handler 字段一律带 `on` 前缀，而**适配器类上的方法名不带**。
`fetchMetadata` / `findByIds` 是 `AiaoRxAdapterRemoteBase` 的 abstract，必须同名；
`create` / `update` / `delete` 是 `QueryCacheRemoteAdapter` 的 optional duck，
`QueryCacheEngine` 先 `if (!this.remoteAdapter.create)` 特性探测再调用——
把类方法也取成 `onCreate` 会让探测判 `false`，写入口静默退化成「不支持 create」，
而配置里明明配了 handler。

## Properties

### onCreate? \{#oncreate\}

```ts
onCreate?: CreateHandler;
```

Defined in: [rx-adapter-http/src/http.interface.ts:241](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L241)

---

### onDelete? \{#ondelete\}

```ts
onDelete?: DeleteHandler;
```

Defined in: [rx-adapter-http/src/http.interface.ts:243](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L243)

---

### onFetchMetadata \{#onfetchmetadata\}

```ts
onFetchMetadata: FetchMetadataHandler;
```

Defined in: [rx-adapter-http/src/http.interface.ts:239](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L239)

---

### onFindByIds \{#onfindbyids\}

```ts
onFindByIds: FindByIdsHandler;
```

Defined in: [rx-adapter-http/src/http.interface.ts:240](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L240)

---

### onIsTableExisted? \{#onistableexisted\}

```ts
onIsTableExisted?: IsTableExistedHandler;
```

Defined in: [rx-adapter-http/src/http.interface.ts:247](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L247)

未配置则复用 `onFetchMetadata` 的 `limit: 1` 探测

---

### onUpdate? \{#onupdate\}

```ts
onUpdate?: UpdateHandler;
```

Defined in: [rx-adapter-http/src/http.interface.ts:242](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L242)

---

### onVersion? \{#onversion\}

```ts
onVersion?: VersionHandler;
```

Defined in: [rx-adapter-http/src/http.interface.ts:245](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L245)

未配置则 `version()` 抛 unsupported，**不得**回落到本包 `package.json` 的版本号
