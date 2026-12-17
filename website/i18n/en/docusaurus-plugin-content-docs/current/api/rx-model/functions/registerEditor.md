# registerEditor()

```ts
function registerEditor(name, editor): void;
```

Defined in: [rx-model/src/entity-table/vtable/table-factory.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-factory.ts#L58)

注册自定义编辑器

业务层调用此函数注册领域相关编辑器（如属性类型选择器）。

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `name`    | `string`  | 编辑器名称  |
| `editor`  | `unknown` | 编辑器实例  |

## Returns

`void`
