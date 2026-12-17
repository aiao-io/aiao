# HandshakePayload

Defined in: [rx-devtools/src/types.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L81)

握手载荷：协议版本 + 本页授予的能力档。

## Remarks

旧版本连接器发送 `payload: null` 或 v1 形态，[isDevToolsMessage](/api/rx-devtools/functions/isDevToolsMessage.md) 仍然接受，
以便对端能识别出版本不匹配并给出诊断。DevTools 侧读不到 capabilities 时按
`'full'` 理解（历史行为）。

## Properties

### capabilities \{#capabilities\}

```ts
capabilities: DevToolsCapability;
```

Defined in: [rx-devtools/src/types.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L85)

本页授予 DevTools 的能力档。

---

### protocolVersion \{#protocolversion\}

```ts
protocolVersion: 2;
```

Defined in: [rx-devtools/src/types.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L83)

页面侧实现的协议版本。
