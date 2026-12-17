---
sidebar_label: 'QueryBuilderRuleGroup⟨T⟩'
---

# QueryBuilderRuleGroup`<T>`

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L81)

规则组（复用 AiaoRx RuleGroup 类型 + UI 元数据）

## Type Parameters

| Type Parameter                    | Default type                        | Description |
| --------------------------------- | ----------------------------------- | ----------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; | 实体类型    |

## Properties

### combinator \{#combinator\}

```ts
combinator: 'and' | 'or';
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L90)

逻辑组合符

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L85)

规则组唯一标识符

---

### rules \{#rules\}

```ts
rules: (
  | QueryBuilderRuleGroup<T>
  | QueryBuilderRule<T>)[];
```

Defined in: [rx-model/src/query-builder/models/query-builder-state.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/query-builder-state.ts#L95)

子规则列表（支持嵌套）
