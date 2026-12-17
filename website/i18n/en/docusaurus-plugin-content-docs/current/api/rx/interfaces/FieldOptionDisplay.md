# FieldOptionDisplay

Defined in: [rx/src/entity/cascade-options.interface.ts:168](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/cascade-options.interface.ts#L168)

单个枚举选项的展示元数据。

## Remarks

选项值的唯一真相源是 `enum` 数组，本接口只承载展示信息：删除、禁用或重命名 `label`
都不能破坏已有数据。`disabled` 只影响展示，不改变枚举合法性。

## Properties

### color? \{#color\}

```ts
color?: string;
```

Defined in: [rx/src/entity/cascade-options.interface.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/cascade-options.interface.ts#L170)

---

### disabled? \{#disabled\}

```ts
disabled?: boolean;
```

Defined in: [rx/src/entity/cascade-options.interface.ts:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/cascade-options.interface.ts#L171)

---

### label? \{#label\}

```ts
label?: string;
```

Defined in: [rx/src/entity/cascade-options.interface.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/cascade-options.interface.ts#L169)
