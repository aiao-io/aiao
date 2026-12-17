---
sidebar_label: 'AiaoRxMutationsMap⟨T⟩'
---

# AiaoRxMutationsMap`<T>`

Defined in: [rx/src/rx-adapter.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L150)

一次事务内要落库的全部变更，按「建 / 删 / 改」分好组

## Remarks

用 `Set` 而不是数组：同一个实体实例在一次刷写里可能被多条路径收集到（级联、关系反向维护），
去重靠身份而不是靠调用方自律，否则同一行会被写两遍。

三组的执行顺序由适配器决定而不是由本结构表达——外键约束要求建在引用之前、删在被引用之后，
那是适配器 `mutations()` 实现的职责。

## Type Parameters

| Type Parameter                                                                                 | Default type                                       |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Properties

### create \{#create\}

```ts
create: Map<T, Set<InstanceType<T>>>;
```

Defined in: [rx/src/rx-adapter.ts:151](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L151)

---

### remove \{#remove\}

```ts
remove: Map<T, Set<InstanceType<T>>>;
```

Defined in: [rx/src/rx-adapter.ts:152](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L152)

---

### update \{#update\}

```ts
update: Map<T, Set<InstanceType<T>>>;
```

Defined in: [rx/src/rx-adapter.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L153)
