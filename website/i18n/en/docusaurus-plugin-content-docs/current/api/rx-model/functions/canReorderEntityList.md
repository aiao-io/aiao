# canReorderEntityList()

```ts
function canReorderEntityList(state): boolean;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L92)

实体列表当前是否允许拖拽排序

## Parameters

| Parameter | Type                                                               | Description |
| --------- | ------------------------------------------------------------------ | ----------- |
| `state`   | [`ListReorderState`](/api/rx-model/interfaces/ListReorderState.md) | 列表状态    |

## Returns

`boolean`

全部条件满足时为 `true`：手动排序实体、字符串主键、未按列排序、无用户筛选、非选择模式、
固定查询钉住一条完整排序域、已全部加载、没有只读行 / 草稿 / 未完成编辑 / 未落定的重排

## Example

```typescript
const enabled = canReorderEntityList({ metadata, sortOrder: 'normal', fixedQuery, ...flags });
```
