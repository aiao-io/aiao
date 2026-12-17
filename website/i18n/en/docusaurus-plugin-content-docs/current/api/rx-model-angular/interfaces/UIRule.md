# UIRule

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:9

UI 规则（宽松类型，用于查询构建器组件内部）

## Description

由于 Rule\<T\> 是联合类型，在 UI 组件中难以处理部分更新。
此类型提供宽松的字段类型，方便 UI 组件操作。

## Properties

### field \{#field\}

```ts
field: string;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:17

字段名

---

### id \{#id\}

```ts
id: string;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:13

规则唯一标识符

---

### operator \{#operator\}

```ts
operator: string;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:21

操作符

---

### value? \{#value\}

```ts
value?: unknown;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:25

规则值（可选）

---

### where? \{#where\}

```ts
where?: QueryBuilderRuleGroup<Record<string, unknown>>;
```

Defined in: packages/rx-model/dist/query-builder/models/query-builder-state.d.ts:29

EXISTS/NOT EXISTS 操作符的子查询条件
