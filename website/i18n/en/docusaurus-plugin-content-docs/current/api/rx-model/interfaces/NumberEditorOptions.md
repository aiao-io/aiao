# NumberEditorOptions

Defined in: [rx-model/src/entity-table/editors/number-editor.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/number-editor.ts#L11)

数字编辑器的可选行为配置

## Properties

### bigint? \{#bigint\}

```ts
bigint?: boolean;
```

Defined in: [rx-model/src/entity-table/editors/number-editor.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/number-editor.ts#L13)

true 为 64 位大整数模式（值类型 bigint）

---

### max? \{#max\}

```ts
max?: number;
```

Defined in: [rx-model/src/entity-table/editors/number-editor.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/number-editor.ts#L17)

最大值（含）

---

### min? \{#min\}

```ts
min?: number;
```

Defined in: [rx-model/src/entity-table/editors/number-editor.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/number-editor.ts#L15)

最小值（含）

---

### step? \{#step\}

```ts
step?: number;
```

Defined in: [rx-model/src/entity-table/editors/number-editor.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/number-editor.ts#L19)

取值步长（相对 min 对齐）
