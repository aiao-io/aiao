# CompiledExclusionConstraint

Defined in: [rx/src/entity/exclusion-constraint.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L100)

编译后的区间排他：两后端 DDL、漂移比对与违约归一化共用。

## Properties

### equal \{#equal\}

```ts
equal: readonly CompiledExclusionColumn[];
```

Defined in: [rx/src/entity/exclusion-constraint.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L104)

相等列。

---

### name \{#name\}

```ts
name: string;
```

Defined in: [rx/src/entity/exclusion-constraint.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L102)

确定性约束名（`ex_` 起头，含定义哈希）。

---

### ranges \{#ranges\}

```ts
ranges: readonly CompiledExclusionRange[];
```

Defined in: [rx/src/entity/exclusion-constraint.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L106)

区间维。
