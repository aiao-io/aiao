# CapabilityEnabledEvent

Defined in: [rx/src/rx-events.ts:661](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L661)

能力启用事件（FR-037）。

## Remarks

由启用方所在的连接经网关广播，同源的其他连接收到后自行接通该能力。
发起方**不会**收到自己的这条事件：它在 `enable()` 里已经同步接通过了。

## Constructors

### Constructor

```ts
new CapabilityEnabledEvent(capability): CapabilityEnabledEvent;
```

Defined in: [rx/src/rx-events.ts:664](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L664)

#### Parameters

| Parameter    | Type     | Description                                           |
| ------------ | -------- | ----------------------------------------------------- |
| `capability` | `string` | 能力名，与 `AiaoRxSystemContribution.capability` 同值 |

#### Returns

`CapabilityEnabledEvent`

## Properties

### capability \{#capability\}

```ts
readonly capability: string;
```

Defined in: [rx/src/rx-events.ts:666](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L666)

能力名，与 `AiaoRxSystemContribution.capability` 同值

---

### type \{#type\}

```ts
readonly type: "CAPABILITY_ENABLED" = CAPABILITY_ENABLED_EVENT;
```

Defined in: [rx/src/rx-events.ts:662](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L662)
