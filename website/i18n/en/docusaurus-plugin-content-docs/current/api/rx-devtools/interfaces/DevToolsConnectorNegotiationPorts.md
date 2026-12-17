# DevToolsConnectorNegotiationPorts

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L48)

connector 协商机的构造端口。

## Properties

### capability \{#capability\}

```ts
readonly capability: DevToolsCapability;
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L54)

owner 本地可信配置的档位；在 HANDSHAKE 里只是**告知**，不是权限输入。

---

### clock \{#clock\}

```ts
readonly clock: DevToolsClock;
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L52)

时间戳来源。

---

### descriptors \{#descriptors\}

```ts
readonly descriptors: readonly DevToolsProviderDescriptor[];
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L56)

本 session 存在的 provider descriptor。

---

### legacyHandshake \{#legacyhandshake\}

```ts
readonly legacyHandshake: AnyDevToolsMessage;
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L58)

owner 构造的 eager v1 握手；本模块只决定它何时出门。

---

### send \{#send\}

```ts
readonly send: (message) => void;
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L50)

出站回调。

#### Parameters

| Parameter | Type                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| `message` | [`DevToolsConnectorNegotiationMessage`](/api/rx-devtools/type-aliases/DevToolsConnectorNegotiationMessage.md) |

#### Returns

`void`

---

### supportedVersions? \{#supportedversions\}

```ts
readonly supportedVersions?: readonly number[];
```

Defined in: [rx-devtools/src/v2/negotiation-connector.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-connector.ts#L60)

本端支持的协议版本；缺省 `[2, 1]`——v1 由 eager legacy 握手兑现。
