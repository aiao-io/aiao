# WaSqliteMiniProgramOptions

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:227](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L227)

微信小程序版 wa-sqlite adapter 配置（微信便利形状）。

保持为 interface，下游可以继续 `extends` / `implements`。平台无关的注入方式见
[WaSqliteMiniProgramHostOptions](/api/rx-adapter-miniprogram/interfaces/WaSqliteMiniProgramHostOptions.md)，adapter 与客户端接收二者的联合
[WaSqliteMiniProgramAdapterOptions](/api/rx-adapter-miniprogram/type-aliases/WaSqliteMiniProgramAdapterOptions.md)。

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

### host? \{#host\}

```ts
host?: undefined;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:234](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L234)

与 `wechat` 互斥。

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

### wechat \{#wechat\}

```ts
wechat: MiniProgramWechatApi;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:232](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L232)

微信小程序全局 `wx`，是 `host: createWechatMiniProgramHost(wx)` 的便利形状。
显式注入，避免把平台全局藏进库内部。
