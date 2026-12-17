# ParsedExclusionViolation

Defined in: [rx/src/system/exclusion-violation.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/exclusion-violation.ts#L33)

识别出的区间排他违约：约束名，加上能拿到的冲突键原文。

## Properties

### constraintName \{#constraintname\}

```ts
readonly constraintName: string;
```

Defined in: [rx/src/system/exclusion-violation.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/exclusion-violation.ts#L35)

约束名（`ex_` 起头才可能是元数据声明的）

---

### detail? \{#detail\}

```ts
readonly detail?: string;
```

Defined in: [rx/src/system/exclusion-violation.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/exclusion-violation.ts#L37)

PG 的 `DETAIL` 原文（`Key (…)=(…) conflicts with existing key (…)=(…).`）

---

### payload? \{#payload\}

```ts
readonly payload?: string;
```

Defined in: [rx/src/system/exclusion-violation.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/exclusion-violation.ts#L39)

SQLite 触发器消息里的 JSON 载荷（逐维 `[本行起点, 本行终点, 已有行起点, 已有行终点]`）
