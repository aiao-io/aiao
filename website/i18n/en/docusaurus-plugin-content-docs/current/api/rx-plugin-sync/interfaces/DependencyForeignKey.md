# DependencyForeignKey

Defined in: [rx-plugin-sync/src/dependency-graph.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L63)

依赖图上的一条外键：`from` 的 `properties` 指向 `to`

## Remarks

关系外键（多对一、一对一）的属性是 `<关系名>Id`；实体级复合外键是它的全部属性。复合外键按 `MATCH SIMPLE`
判可空：任一属性为空就不检查，所以只要有一个属性可空，这条外键就能先写空、再补写。

成环时推送要把互相引用的行并进同一批、拉取要补齐被引用的行，都得从一行的值认出它引用的是哪一行：
靠的是 [DependencyForeignKey.referencedIdProperty](#referencedidproperty)。

## Properties

### from \{#from\}

```ts
readonly from: RepositoryIdentifier;
```

Defined in: [rx-plugin-sync/src/dependency-graph.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L65)

持有外键的仓库

---

### name \{#name\}

```ts
readonly name: string;
```

Defined in: [rx-plugin-sync/src/dependency-graph.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L69)

关系名或复合外键名

---

### nullable \{#nullable\}

```ts
readonly nullable: boolean;
```

Defined in: [rx-plugin-sync/src/dependency-graph.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L81)

能不能先写空

---

### nullableProperties \{#nullableproperties\}

```ts
readonly nullableProperties: readonly string[];
```

Defined in: [rx-plugin-sync/src/dependency-graph.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L83)

先写空时置空的那些属性：`properties` 里可空的那几个

---

### properties \{#properties\}

```ts
readonly properties: readonly string[];
```

Defined in: [rx-plugin-sync/src/dependency-graph.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L71)

本侧参与外键的属性

---

### referencedIdProperty? \{#referencedidproperty\}

```ts
readonly referencedIdProperty?: string;
```

Defined in: [rx-plugin-sync/src/dependency-graph.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L79)

本侧存着被引用行 id 的属性：关系外键就是它那一列，复合外键是映射到被引用实体 `id` 的那一个

#### Remarks

复合外键引用的是别的唯一列（不含 `id`）时没有：只凭本行的值认不出被引用的是哪一行，成环时这条外键不参与
推送并组与拉取补齐。手写的图省略外键时补出的边同样没有。

---

### to \{#to\}

```ts
readonly to: RepositoryIdentifier;
```

Defined in: [rx-plugin-sync/src/dependency-graph.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/dependency-graph.ts#L67)

被引用的仓库
