# ConnectorDatabasePorts

Defined in: [rx-devtools/src/connector-providers.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-providers.ts#L141)

`database` 领域的接入口；**三项缺一不可**。

## Remarks

写成一个整体而不是三个各自可选的字段，是为了让「接了一半」在类型上就不存在：

- 没有 `getEntityMetadata` 就不知道哪些字段是密文，遮罩表会算成空集，查询结果与事件把
  密文列**原样**推给面板；
- 没有 `emitEvent` 则 `events` 订阅建得起来、事件却无处可去，面板会一直等一条不会来的帧。

两种情况都必须表现为「不宣告这个领域」，而不是「宣告之后少做一件事」。

## Properties

### emitEvent \{#emitevent\}

```ts
emitEvent: (eventType, data) => void;
```

Defined in: [rx-devtools/src/connector-providers.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-providers.ts#L147)

把一条已遮罩的 AiaoRx 事件推给对端；通常接 v2 端点的 `emitEvent`。

#### Parameters

| Parameter   | Type      |
| ----------- | --------- |
| `eventType` | `string`  |
| `data`      | `unknown` |

#### Returns

`void`

---

### getAiaoRx \{#getaiaorx\}

```ts
getAiaoRx: () => DevToolsAiaoRx | undefined;
```

Defined in: [rx-devtools/src/connector-providers.ts:143](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-providers.ts#L143)

取当前 AiaoRx 实例；返回 `undefined` 表示还没 init（操作回 `provider_unavailable`）。

#### Returns

[`DevToolsAiaoRx`](/api/rx-devtools/type-aliases/DevToolsAiaoRx.md) \| `undefined`

---

### getEntityMetadata \{#getentitymetadata\}

```ts
getEntityMetadata: GetEntityMetadataFn;
```

Defined in: [rx-devtools/src/connector-providers.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-providers.ts#L145)

实体元数据读取函数（通常是 `@aiao/rx` 的 `getEntityMetadata`）。
