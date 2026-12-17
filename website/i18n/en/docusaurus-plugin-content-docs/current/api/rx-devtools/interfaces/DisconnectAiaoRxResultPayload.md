# DisconnectAiaoRxResultPayload

Defined in: [rx-devtools/src/types.ts:168](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L168)

断开 AiaoRx 实例的结果载荷。

## Remarks

三个字段不是独立的：`status` 决定 `success` 与 `error`。
`failed` ⇒ `success === false` 且 `error` 非空；其余状态 ⇒ `success === true` 且 `error === null`。
这条矩阵由 [isDevToolsMessage](/api/rx-devtools/functions/isDevToolsMessage.md) 在协议边界强制，见其 `DISCONNECT_RX_RESULT` 分支。

## Properties

### error \{#error\}

```ts
error: string | null;
```

Defined in: [rx-devtools/src/types.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L174)

失败原因；成功时为 `null`。

---

### requestId \{#requestid\}

```ts
requestId: string;
```

Defined in: [rx-devtools/src/types.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L170)

回显请求的 `requestId`，用于把结果对回发起方。

---

### status \{#status\}

```ts
status: DisconnectStatus;
```

Defined in: [rx-devtools/src/types.ts:176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L176)

断开走到了哪条路径。

---

### success \{#success\}

```ts
success: boolean;
```

Defined in: [rx-devtools/src/types.ts:172](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L172)

是否已确定不再持有该实例。
