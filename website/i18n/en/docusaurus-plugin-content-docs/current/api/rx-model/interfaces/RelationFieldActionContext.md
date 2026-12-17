# RelationFieldActionContext

Defined in: [rx-model/src/entity-form/interfaces.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L116)

可编辑关联字段的扩展操作上下文。

## Properties

### field \{#field\}

```ts
field: FormFieldConfig;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L118)

当前关联字段。

---

### select \{#select\}

```ts
select: (id) => void;
```

Defined in: [rx-model/src/entity-form/interfaces.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/interfaces.ts#L120)

将已保存记录的 ID 写入主表单。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`void`
