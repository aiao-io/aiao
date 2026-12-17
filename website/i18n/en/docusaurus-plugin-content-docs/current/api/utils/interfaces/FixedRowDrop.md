---
sidebar_label: 'FixedRowDrop⟨Id⟩'
---

# FixedRowDrop`<Id>`

Defined in: [utils/src/@browser/fixed-row-drag.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L15)

松手时的落点：被拖行的 id、起拖时的 id 序列与起止下标。

只有在松手时列表的 id 序列仍与起拖时逐项相同才会回调，`ids[fromIndex] === id` 恒成立，
下标可以直接对着 `ids` 换算邻居；是否构成移动（起止相同）由调用方判断。

## Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-id"></a> `Id` |

## Properties

### fromIndex \{#fromindex\}

```ts
fromIndex: number;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L21)

被拖行的下标

---

### id \{#id\}

```ts
id: Id;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L17)

被拖行的 id

---

### ids \{#ids\}

```ts
ids: readonly Id[];
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L19)

起拖时（也即松手时）的 id 序列

---

### toIndex \{#toindex\}

```ts
toIndex: number;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L23)

落点下标，已钳在 `[0, ids.length - 1]`
