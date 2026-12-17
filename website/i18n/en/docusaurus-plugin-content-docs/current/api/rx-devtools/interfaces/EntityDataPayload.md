# EntityDataPayload

Defined in: [rx-devtools/src/types.ts:344](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L344)

实体查询结果载荷。

## Properties

### \_meta? \{#_meta\}

```ts
_meta?: object;
```

Defined in: [rx-devtools/src/types.ts:354](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L354)

附加诊断信息，仅在有内容时出现。

#### encryptedFields?

```ts
encryptedFields?: string[];
```

本次结果中被遮罩的字段名。

#### errorCode?

```ts
errorCode?:
  | "ENTITY_NOT_FOUND"
  | "ENTITY_AMBIGUOUS"
  | "RX_NOT_READY"
  | "KEYRING_LOCKED";
```

结构化错误码，供面板做分支处理而不必匹配文案。

类型收窄到 [DevToolsEntityErrorCode](/api/rx-devtools/type-aliases/DevToolsEntityErrorCode.md)，但运行时校验保持宽松 ——
面板可能连到比自己新的连接器，未知码必须能安全落地。

---

### data \{#data\}

```ts
data: unknown[];
```

Defined in: [rx-devtools/src/types.ts:352](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L352)

已序列化且已遮罩的文档列表；失败时为空数组。

---

### entityName \{#entityname\}

```ts
entityName: string;
```

Defined in: [rx-devtools/src/types.ts:346](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L346)

回显请求的实体名，便于面板把响应对回请求。

---

### error \{#error\}

```ts
error: string | null;
```

Defined in: [rx-devtools/src/types.ts:350](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L350)

查询失败时的可读描述；成功为 `null`。

---

### namespace? \{#namespace\}

```ts
namespace?: string;
```

Defined in: [rx-devtools/src/types.ts:348](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L348)

回显请求中的 namespace；旧客户端未传时省略。
