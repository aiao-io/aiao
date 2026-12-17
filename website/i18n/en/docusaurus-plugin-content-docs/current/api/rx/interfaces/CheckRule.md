# CheckRule

Defined in: [rx/src/entity/check-constraint.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L83)

CHECK 单行规则：字段与字面量比较，或字段对字段（`ref`）比较，或空值判定。

- `value` 只在比较 / 成员 / 区间操作符上出现，按字段列类型编译成字面量；
- `ref` 指向同实体的另一列，只配比较操作符，与 `value` 互斥；
- `null` / `notNull` 两者都不带。

## Properties

### field \{#field\}

```ts
field: string;
```

Defined in: [rx/src/entity/check-constraint.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L85)

参与比较的字段（属性名，不支持关系路径）。

---

### operator \{#operator\}

```ts
operator:
  | "="
  | "!="
  | "<"
  | ">"
  | "<="
  | ">="
  | "in"
  | "notIn"
  | "between"
  | "notBetween"
  | "null"
  | "notNull";
```

Defined in: [rx/src/entity/check-constraint.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L87)

操作符，限 [CHECK\_OPERATORS](/api/rx/variables/CHECK_OPERATORS.md)。

---

### ref? \{#ref\}

```ts
ref?: string;
```

Defined in: [rx/src/entity/check-constraint.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L91)

对字段比较的目标字段（同实体另一列）。

---

### value? \{#value\}

```ts
value?: unknown;
```

Defined in: [rx/src/entity/check-constraint.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L89)

比较用的字面量；`in` / `notIn` 收数组，`between` / `notBetween` 收二元组。
