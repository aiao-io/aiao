# EntityCheckMetadataOptions

Defined in: [rx/src/entity/check-constraint.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L116)

实体级 CHECK 声明。

## Example

```typescript
@Entity({
  checks: [
    {
      name: 'unit_range',
      rule: `{ combinator: 'and', rules: [{ field: 'unitFrom', operator: '<=', ref: 'unitTo' }] }`
    }
  ]
})
class Item extends EntityBase {}
```

## Properties

### name \{#name\}

```ts
name: Uncapitalize<string>;
```

Defined in: [rx/src/entity/check-constraint.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L118)

作者给的约束名，限 `[a-z][a-z0-9_]*`，进确定性约束名的中段。

---

### rule \{#rule\}

```ts
rule: CheckRuleGroup;
```

Defined in: [rx/src/entity/check-constraint.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L120)

单行规则组。
