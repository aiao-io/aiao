# CompiledConditionalUniqueIndex

Defined in: [rx/src/entity/conditional-unique-index.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/conditional-unique-index.ts#L28)

编译后的条件唯一索引：名字、列与 where 谓词，两后端建索引 DDL 与漂移比对共用。

## Properties

### columns \{#columns\}

```ts
columns: readonly string[];
```

Defined in: [rx/src/entity/conditional-unique-index.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/conditional-unique-index.ts#L32)

索引列的物理列名（按声明序）。

---

### name \{#name\}

```ts
name: string;
```

Defined in: [rx/src/entity/conditional-unique-index.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/conditional-unique-index.ts#L30)

确定性索引名（`uq_` 起头，含定义哈希）。

---

### normalized \{#normalized\}

```ts
normalized: boolean;
```

Defined in: [rx/src/entity/conditional-unique-index.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/conditional-unique-index.ts#L34)

列是否按 `normalized` 口径参与比较（`lower(COALESCE(CAST(列 AS TEXT), ''))`）。

---

### where \{#where\}

```ts
where: string;
```

Defined in: [rx/src/entity/conditional-unique-index.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/conditional-unique-index.ts#L36)

只拼字面量的 where 谓词（可直接嵌入 `WHERE ...`）。
