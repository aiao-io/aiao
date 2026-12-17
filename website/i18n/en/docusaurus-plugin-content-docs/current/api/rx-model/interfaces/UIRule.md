# UIRule

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L10)

UI 规则（宽松类型，用于查询构建器组件内部）

## Description

由于 Rule\<T\> 是联合类型，在 UI 组件中难以处理部分更新。
此类型提供宽松的字段类型，方便 UI 组件操作。

## Properties

### field \{#field\}

```ts
field: string;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L19)

字段名

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L14)

规则唯一标识符

---

### operator \{#operator\}

```ts
operator: string;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L24)

操作符

---

### value? \{#value\}

```ts
value?: unknown;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L29)

规则值（可选）

---

### where? \{#where\}

```ts
where?: QueryBuilderRuleGroup<Record<string, unknown>>;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L33)

EXISTS/NOT EXISTS 操作符的子查询条件
