# PGliteNotifyPayload

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L25)

PGlite 通知 payload 结构
从 NOTIFY 消息中解析的数据

## Properties

### ids \{#ids\}

```ts
ids: (string | number)[];
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L31)

受影响的行 ID 数组

---

### operation \{#operation\}

```ts
operation: PGliteChangeType;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L27)

操作类型

---

### table \{#table\}

```ts
table: string;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L29)

表名
