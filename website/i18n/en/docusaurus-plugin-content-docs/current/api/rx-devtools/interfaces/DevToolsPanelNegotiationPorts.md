# DevToolsPanelNegotiationPorts

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L46)

panel 协商机的构造端口。

## Properties

### clock \{#clock\}

```ts
readonly clock: DevToolsClock;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L50)

1,000 ms 决策窗口的唯一计时来源。

---

### send \{#send\}

```ts
readonly send: (message) => void;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L48)

出站回调；由 904c 的薄 driver 接到具体 transport 上。

#### Parameters

| Parameter | Type                                                                                                  |
| --------- | ----------------------------------------------------------------------------------------------------- |
| `message` | [`DevToolsPanelNegotiationMessage`](/api/rx-devtools/type-aliases/DevToolsPanelNegotiationMessage.md) |

#### Returns

`void`

---

### supportedVersions? \{#supportedversions\}

```ts
readonly supportedVersions?: readonly number[];
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L52)

本端支持的协议版本；非空、严格降序、≤ 8 项，每项 1–255。缺省为 `[2, 1]`。
