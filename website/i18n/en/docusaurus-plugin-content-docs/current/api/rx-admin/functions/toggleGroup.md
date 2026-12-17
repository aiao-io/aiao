# toggleGroup()

```ts
function toggleGroup(open, id): Set<string>;
```

Defined in: [rx-admin/src/layout/menu.ts:207](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L207)

切换分组展开状态；各分组互不影响，展开一个不会收起其他分组。

## Parameters

| Parameter | Type                          | Description         |
| --------- | ----------------------------- | ------------------- |
| `open`    | `ReadonlySet`&lt;`string`&gt; | 当前展开的分组 id。 |
| `id`      | `string`                      | 被切换的分组 id。   |

## Returns

`Set`&lt;`string`&gt;

新的展开集合，不修改入参。
