# RelationFieldActionContext

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:104

可编辑关联字段的扩展操作上下文。

## Properties

### field \{#field\}

```ts
field: FormFieldConfig;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:106

当前关联字段。

---

### select \{#select\}

```ts
select: (id) => void;
```

Defined in: packages/rx-model/dist/entity-form/interfaces.d.ts:108

将已保存记录的 ID 写入主表单。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`void`
