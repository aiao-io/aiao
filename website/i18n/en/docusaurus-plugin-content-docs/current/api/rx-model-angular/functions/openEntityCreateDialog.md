# openEntityCreateDialog()

```ts
function openEntityCreateDialog(dialog, data): DialogRef<unknown, EntityDetailComponent>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:719](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L719)

打开标准实体新建表单，可在已有实体弹窗里继续使用。

## Parameters

| Parameter | Type                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------ |
| `dialog`  | `Dialog`                                                                                                           |
| `data`    | `Omit`&lt;[`EntityDetailDialogData`](/api/rx-model-angular/interfaces/EntityDetailDialogData.md), `"formMode"`&gt; |

## Returns

`DialogRef`&lt;`unknown`, [`EntityDetailComponent`](/api/rx-model-angular/classes/EntityDetailComponent.md)&gt;
