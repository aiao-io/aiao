# EntityExclusionRangeOptions

Defined in: [rx/src/entity/exclusion-constraint.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L37)

区间排他的一维区间：起止两列与边界。

## Properties

### bounds \{#bounds\}

```ts
bounds: '[)' | '[]';
```

Defined in: [rx/src/entity/exclusion-constraint.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L43)

区间边界。

---

### from \{#from\}

```ts
from: string;
```

Defined in: [rx/src/entity/exclusion-constraint.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L39)

区间起点列（属性名）；值为 NULL 即该侧无界。

---

### to \{#to\}

```ts
to: string;
```

Defined in: [rx/src/entity/exclusion-constraint.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/exclusion-constraint.ts#L41)

区间终点列（属性名）；值为 NULL 即该侧无界。
