# EntityExclusionMetadataOptions

Defined in: [rx/src/entity/exclusion-constraint.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L64)

实体级区间排他声明。

## Example

```typescript
@Entity({
  exclusions: [
    {
      name: 'occurrence_no_overlap',
      equal: ['lineId'],
      ranges: [
        { from: 'effectiveFrom', to: 'effectiveTo', bounds: '[)' },
        `{ from: 'unitFrom', to: 'unitTo', bounds: '[]' }`
      ]
    }
  ]
})
class LineOccurrence extends EntityBase {}
```

## Properties

### equal \{#equal\}

```ts
equal: readonly string[];
```

Defined in: [rx/src/entity/exclusion-constraint.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L68)

相等列（属性名或关系外键名），至少一列；任一列为 NULL 的行不参与冲突（两后端一致）。

---

### name \{#name\}

```ts
name: Uncapitalize<string>;
```

Defined in: [rx/src/entity/exclusion-constraint.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L66)

作者给的约束名，限 `[a-z][a-z0-9_]*`，进确定性约束名的中段。

---

### ranges \{#ranges\}

```ts
ranges: readonly EntityExclusionRangeOptions[];
```

Defined in: [rx/src/entity/exclusion-constraint.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L70)

区间维，至少一维；全部维同时相交才算冲突。
