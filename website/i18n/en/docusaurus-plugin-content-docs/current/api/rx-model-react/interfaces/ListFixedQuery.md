# ListFixedQuery

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:6

列表的固定查询（详情页关系标签传入），结构同查询构建器的规则组

## Properties

### combinator \{#combinator\}

```ts
readonly combinator: "and" | "or";
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:8

规则组合方式

---

### rules \{#rules\}

```ts
readonly rules: readonly unknown[];
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:10

规则；嵌套规则组视为不能钉住排序域
