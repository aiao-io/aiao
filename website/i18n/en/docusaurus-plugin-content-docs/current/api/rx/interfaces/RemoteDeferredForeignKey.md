# RemoteDeferredForeignKey

Defined in: [rx/src/rx-adapter.ts:975](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L975)

推送时先写空、同一个请求里再补写的外键属性（US-038）

## Remarks

外键成环的实体（例如双向一对一）排不出写入顺序：同步插件选出环上可空的外键，让远端先把这一列写空、
写完同一请求里的其他行之后再补写，环就在一个请求里落齐。

## Properties

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx/src/rx-adapter.ts:979](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L979)

实体名

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx/src/rx-adapter.ts:977](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L977)

实体命名空间

---

### property \{#property\}

```ts
readonly property: string;
```

Defined in: [rx/src/rx-adapter.ts:981](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L981)

外键属性名（不是列名，适配器按元数据换成列）
