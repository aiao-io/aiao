# WaSqliteMiniProgramBaseOptions

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L205)

与宿主注入方式无关的 adapter 配置。

## Extends

- [`IAiaoRxAdapterOptions`](/api/rx/type-aliases/IAiaoRxAdapterOptions.md)

## Extended by

- [`WaSqliteMiniProgramHostOptions`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramHostOptions.md)
- [`WaSqliteMiniProgramOptions`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramOptions.md)

## Properties

### cacheSizeKb? \{#cachesizekb\}

```ts
cacheSizeKb?: number;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:215](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L215)

SQLite 页缓存，单位 KB。

---

### databaseRoot? \{#databaseroot\}

```ts
databaseRoot?: string;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L213)

数据库文件目录。默认 `${host.userDataPath}/rx-wa-sqlite`（微信为 `wx.env.USER_DATA_PATH`）。

---

### moduleFactory \{#modulefactory\}

```ts
moduleFactory: WaSqliteModuleFactory;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:207](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L207)

同步 wa-sqlite 模块工厂，取自 `loadSubframeModuleFactory()`。

---

### repositories? \{#repositories\}

```ts
repositories?: Record<string, WaSqliteMiniProgramRepositoryConstructor<RepositoryBase<AnyEntityType>>>;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:217](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L217)

覆盖默认仓库实现。

---

### wasmPath? \{#wasmpath\}

```ts
wasmPath?: string;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:211](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L211)

代码包内 wasm 路径。小程序 WASM 运行时不接受 URL 或 ArrayBuffer。

---

### wasmRuntime \{#wasmruntime\}

```ts
wasmRuntime: MiniProgramWasmRuntime;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L209)

小程序 WASM 运行时，微信为全局 `WXWebAssembly`，抖音为 `TTWebAssembly`。
