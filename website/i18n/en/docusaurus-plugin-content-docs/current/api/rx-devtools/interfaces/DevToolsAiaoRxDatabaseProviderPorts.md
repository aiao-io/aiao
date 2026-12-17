# DevToolsAiaoRxDatabaseProviderPorts

Defined in: [rx-devtools/src/rx/database-provider.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/rx/database-provider.ts#L58)

`database` provider 的构造端口。

## Properties

### canClearI18nMissing? \{#cancleari18nmissing\}

```ts
readonly canClearI18nMissing?: boolean;
```

Defined in: [rx-devtools/src/rx/database-provider.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/rx/database-provider.ts#L92)

当前session确实允许清空诊断。

---

### getEntityMetadata \{#getentitymetadata\}

```ts
getEntityMetadata: GetEntityMetadataFn;
```

Defined in: [rx-devtools/src/rx/database-provider.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/rx/database-provider.ts#L77)

实体元数据读取函数；异常按上游语义透传（不遮罩等于明文泄漏）。

---

### i18n? \{#i18n\}

```ts
readonly i18n?: DevToolsI18nPort;
```

Defined in: [rx-devtools/src/rx/database-provider.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/rx/database-provider.ts#L90)

应用显式提供的国际化运行时。

---

### runtime \{#runtime\}

```ts
readonly runtime: "browser" | "electron" | "tauri";
```

Defined in: [rx-devtools/src/rx/database-provider.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/rx/database-provider.ts#L80)

仅用于 descriptor 显示。

## Methods

### emitEvent() \{#emitevent\}

```ts
emitEvent(eventType, data): void;
```

Defined in: [rx-devtools/src/rx/database-provider.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/rx/database-provider.ts#L88)

把一条已遮罩、已序列化的 AiaoRx 事件推给对端。

#### Parameters

| Parameter   | Type      | Description                  |
| ----------- | --------- | ---------------------------- |
| `eventType` | `string`  | `AiaoRxEventMap` 的键。      |
| `data`      | `unknown` | 事件载荷；调用方不再持有它。 |

#### Returns

`void`

---

### getAiaoRx() \{#getaiaorx\}

```ts
getAiaoRx(): DevToolsAiaoRx | undefined;
```

Defined in: [rx-devtools/src/rx/database-provider.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/rx/database-provider.ts#L74)

取当前 AiaoRx 实例。

#### Returns

[`DevToolsAiaoRx`](/api/rx-devtools/type-aliases/DevToolsAiaoRx.md) \| `undefined`

#### Remarks

返回 `undefined` 表示尚未 init：所有操作回 `provider_unavailable`（可重试），
而不是回一份空结果——空结果会让面板把「还没连上」显示成「这个库是空的」。

实例可以在运行期被换掉（含变回 `undefined`），实体索引与事件订阅都会跟着重建。
换实例没有通知：provider 在每次操作入口与每条事件的转发边界重新读取它，发现换了就作废
实体索引、摘掉旧实例上的全部监听；开启过事件（调用过 `events` 且其后没有 `dispose()`）时
立即在当前实例上重建订阅。旧实例在切换之后发出的事件一律不转发。
从换掉到下一次操作（或旧实例的下一条事件）之前，新实例上的事件还没有人订阅——
要立刻接上的宿主在换实例后调用一次任意操作即可。
同一个实例必须按身份原样返回：每次都包一层新对象会被当成一直在换实例。
