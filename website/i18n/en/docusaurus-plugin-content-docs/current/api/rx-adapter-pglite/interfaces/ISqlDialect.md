# ISqlDialect

Defined in: [rx-adapter-pglite/src/sql\_dialect.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/sql_dialect.ts#L12)

SQL 方言接口
定义数据库特定的 SQL 语法转换方法

## Methods

### escapeIdentifier() \{#escapeidentifier\}

```ts
escapeIdentifier(identifier): string;
```

Defined in: [rx-adapter-pglite/src/sql\_dialect.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/sql_dialect.ts#L31)

转义标识符（表名、列名等）

#### Parameters

| Parameter    | Type     | Description |
| ------------ | -------- | ----------- |
| `identifier` | `string` | 标识符      |

#### Returns

`string`

转义后的标识符

---

### getConcatOperator() \{#getconcatoperator\}

```ts
getConcatOperator(): string;
```

Defined in: [rx-adapter-pglite/src/sql\_dialect.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/sql_dialect.ts#L43)

获取字符串连接操作符

#### Returns

`string`

字符串连接操作符

---

### getJsonExtractOperator() \{#getjsonextractoperator\}

```ts
getJsonExtractOperator(): string;
```

Defined in: [rx-adapter-pglite/src/sql\_dialect.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/sql_dialect.ts#L37)

获取 JSON 提取操作符

#### Returns

`string`

JSON 提取操作符

---

### getParameterPlaceholder() \{#getparameterplaceholder\}

```ts
getParameterPlaceholder(index): string;
```

Defined in: [rx-adapter-pglite/src/sql\_dialect.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/sql_dialect.ts#L24)

获取参数占位符

#### Parameters

| Parameter | Type     | Description           |
| --------- | -------- | --------------------- |
| `index`   | `number` | 参数索引（从 1 开始） |

#### Returns

`string`

占位符字符串

---

### getReturningClause() \{#getreturningclause\}

```ts
getReturningClause(): string;
```

Defined in: [rx-adapter-pglite/src/sql\_dialect.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/sql_dialect.ts#L17)

获取自增主键的 RETURNING 子句

#### Returns

`string`

RETURNING 子句字符串
