# OperatorDefinition

Defined in: packages/rx-model/dist/query-builder/models/operator.interface.d.ts:7

操作符定义
包含操作符的元数据和约束

## Properties

### applicableTypes \{#applicabletypes\}

```ts
applicableTypes: PropertyType[];
```

Defined in: packages/rx-model/dist/query-builder/models/operator.interface.d.ts:30

适用的字段类型

---

### key \{#key\}

```ts
key: OperatorName;
```

Defined in: packages/rx-model/dist/query-builder/models/operator.interface.d.ts:11

操作符键值（使用 AiaoRx 的 OperatorName）

---

### label \{#label\}

```ts
label: string;
```

Defined in: packages/rx-model/dist/query-builder/models/operator.interface.d.ts:15

显示标签（支持国际化）

---

### labelKey? \{#labelkey\}

```ts
labelKey?: string;
```

Defined in: packages/rx-model/dist/query-builder/models/operator.interface.d.ts:17

内置标签目录键；自定义 label 保持优先。

---

### valueType \{#valuetype\}

```ts
valueType: 'array' | 'single' | 'range' | 'none' | 'subquery';
```

Defined in: packages/rx-model/dist/query-builder/models/operator.interface.d.ts:26

值类型

- single: 单个值 (例如 "=")
- array: 值数组 (例如 "in")
- range: 范围值 [min, max] (例如 "between")
- none: 无需值 (例如 "null")
- subquery: 子查询条件 (例如 "exists" - 可选的嵌套规则组)
