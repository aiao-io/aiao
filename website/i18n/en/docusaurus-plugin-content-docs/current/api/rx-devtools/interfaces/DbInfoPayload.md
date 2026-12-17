# DbInfoPayload

Defined in: [rx-devtools/src/types.ts:220](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L220)

数据库信息响应载荷。

## Remarks

`null` 表示连接器还没拿到实体元数据（`init` 时未传 `getEntityMetadata`），
与「数据库为空」是两件事，不要合并处理。

## Properties

### capabilities \{#capabilities\}

```ts
capabilities: DevToolsCapability;
```

Defined in: [rx-devtools/src/types.ts:226](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L226)

本页授予 DevTools 的能力档；面板据此禁用越权按钮。

---

### dbName \{#dbname\}

```ts
dbName: string;
```

Defined in: [rx-devtools/src/types.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L224)

被观测数据库名。

---

### entities \{#entities\}

```ts
entities: DbInfoEntity[];
```

Defined in: [rx-devtools/src/types.ts:228](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L228)

已注册且带可用元数据的实体列表。

---

### version \{#version\}

```ts
version: string;
```

Defined in: [rx-devtools/src/types.ts:222](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L222)

被观测 AiaoRx 实例的版本号。
