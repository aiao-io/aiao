# WaSqliteMiniProgramHostOptions

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:238](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L238)

以平台无关的 [MiniProgramHost](/api/rx-adapter-miniprogram/interfaces/MiniProgramHost.md) 注入宿主的 adapter 配置。

## Extends

- [`WaSqliteMiniProgramBaseOptions`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md)

## Properties

### cacheSizeKb? \{#cachesizekb\}

```ts
cacheSizeKb?: number;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:215](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L215)

SQLite 页缓存，单位 KB。

#### Inherited from

[`WaSqliteMiniProgramBaseOptions`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md).[`cacheSizeKb`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md#cachesizekb)

---

### databaseRoot? \{#databaseroot\}

```ts
databaseRoot?: string;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L213)

数据库文件目录。默认 `${host.userDataPath}/rx-wa-sqlite`（微信为 `wx.env.USER_DATA_PATH`）。

#### Inherited from

[`WaSqliteMiniProgramBaseOptions`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md).[`databaseRoot`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md#databaseroot)

---

### host \{#host\}

```ts
host: MiniProgramHost;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:240](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L240)

平台无关的小程序宿主。

---

### moduleFactory \{#modulefactory\}

```ts
moduleFactory: WaSqliteModuleFactory;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:207](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L207)

同步 wa-sqlite 模块工厂，取自 `loadSubframeModuleFactory()`。

#### Inherited from

[`WaSqliteMiniProgramBaseOptions`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md).[`moduleFactory`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md#modulefactory)

---

### repositories? \{#repositories\}

```ts
repositories?: Record<string, WaSqliteMiniProgramRepositoryConstructor<RepositoryBase<AnyEntityType>>>;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:217](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L217)

覆盖默认仓库实现。

#### Inherited from

[`WaSqliteMiniProgramBaseOptions`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md).[`repositories`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md#repositories)

---

### wasmPath? \{#wasmpath\}

```ts
wasmPath?: string;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:211](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L211)

代码包内 wasm 路径。小程序 WASM 运行时不接受 URL 或 ArrayBuffer。

#### Inherited from

[`WaSqliteMiniProgramBaseOptions`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md).[`wasmPath`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md#wasmpath)

---

### wasmRuntime \{#wasmruntime\}

```ts
wasmRuntime: MiniProgramWasmRuntime;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L209)

小程序 WASM 运行时，微信为全局 `WXWebAssembly`，抖音为 `TTWebAssembly`。

#### Inherited from

[`WaSqliteMiniProgramBaseOptions`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md).[`wasmRuntime`](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramBaseOptions.md#wasmruntime)

---

### wechat? \{#wechat\}

```ts
wechat?: undefined;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:242](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L242)

与 `host` 互斥。
