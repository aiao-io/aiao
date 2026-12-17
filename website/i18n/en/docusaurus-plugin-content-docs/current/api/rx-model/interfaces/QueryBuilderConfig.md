---
sidebar_label: 'QueryBuilderConfig⟨T⟩'
---

# QueryBuilderConfig`<T>`

Defined in: [rx-model/src/query-builder/models/config.interface.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/config.interface.ts#L6)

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

Defined in: [rx-model/src/query-builder/models/config.interface.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/config.interface.ts#L25)

自定义操作符

---

### initialQuery? \{#initialquery\}

```ts
initialQuery?: QueryBuilderRuleGroup<T>;
```

Defined in: [rx-model/src/query-builder/models/config.interface.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/config.interface.ts#L15)

初始查询

---

### maxNestingLevel? \{#maxnestinglevel\}

```ts
maxNestingLevel?: number;
```

Defined in: [rx-model/src/query-builder/models/config.interface.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/config.interface.ts#L20)

最大嵌套层级（默认 5）

---

### readonly? \{#readonly\}

```ts
readonly?: boolean;
```

Defined in: [rx-model/src/query-builder/models/config.interface.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/config.interface.ts#L30)

是否只读模式

---

### schema? \{#schema\}

```ts
schema?: SchemaInfo;
```

Defined in: [rx-model/src/query-builder/models/config.interface.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/config.interface.ts#L10)

Schema 信息
