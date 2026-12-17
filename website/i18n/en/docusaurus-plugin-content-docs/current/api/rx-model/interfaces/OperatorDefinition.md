# OperatorDefinition

Defined in: [rx-model/src/query-builder/models/operator.interface.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/operator.interface.ts#L9)

操作符定义
包含操作符的元数据和约束

## Properties

### applicableTypes \{#applicabletypes\}

```ts
applicableTypes: PropertyType[];
```

Defined in: [rx-model/src/query-builder/models/operator.interface.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/operator.interface.ts#L36)

适用的字段类型

---

### key \{#key\}

```ts
key: OperatorName;
```

Defined in: [rx-model/src/query-builder/models/operator.interface.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/operator.interface.ts#L13)

操作符键值（使用 AiaoRx 的 OperatorName）

---

### label \{#label\}

```ts
label: string;
```

Defined in: [rx-model/src/query-builder/models/operator.interface.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/operator.interface.ts#L18)

显示标签（支持国际化）

---

### labelKey? \{#labelkey\}

```ts
labelKey?: string;
```

Defined in: [rx-model/src/query-builder/models/operator.interface.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/operator.interface.ts#L21)

内置标签目录键；自定义 label 保持优先。

---

### valueType \{#valuetype\}

```ts
valueType: 'array' | 'single' | 'range' | 'none' | 'subquery';
```

Defined in: [rx-model/src/query-builder/models/operator.interface.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/operator.interface.ts#L31)

值类型

- single: 单个值 (例如 "=")
- array: 值数组 (例如 "in")
- range: 范围值 [min, max] (例如 "between")
- none: 无需值 (例如 "null")
- subquery: 子查询条件 (例如 "exists" - 可选的嵌套规则组)
