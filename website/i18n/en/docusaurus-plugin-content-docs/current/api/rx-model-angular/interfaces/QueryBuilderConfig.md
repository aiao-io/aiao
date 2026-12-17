---
sidebar_label: 'QueryBuilderConfig⟨T⟩'
---

# QueryBuilderConfig`<T>`

Defined in: packages/rx-model/dist/query-builder/models/config.interface.d.ts:6

查询构建器配置

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Properties

### customOperators? \{#customoperators\}

```ts
customOperators?: OperatorDefinition[];
```

Defined in: packages/rx-model/dist/query-builder/models/config.interface.d.ts:22

自定义操作符

---

### initialQuery? \{#initialquery\}

```ts
initialQuery?: QueryBuilderRuleGroup<T>;
```

Defined in: packages/rx-model/dist/query-builder/models/config.interface.d.ts:14

初始查询

---

### maxNestingLevel? \{#maxnestinglevel\}

```ts
maxNestingLevel?: number;
```

Defined in: packages/rx-model/dist/query-builder/models/config.interface.d.ts:18

最大嵌套层级（默认 5）

---

### readonly? \{#readonly\}

```ts
readonly?: boolean;
```

Defined in: packages/rx-model/dist/query-builder/models/config.interface.d.ts:26

是否只读模式

---

### schema? \{#schema\}

```ts
schema?: SchemaInfo;
```

Defined in: packages/rx-model/dist/query-builder/models/config.interface.d.ts:10

Schema 信息
