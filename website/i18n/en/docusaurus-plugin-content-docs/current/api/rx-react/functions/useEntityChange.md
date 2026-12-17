# useEntityChange()

```ts
function useEntityChange<T>(entity, options?): EntityChangeResource<T>;
```

Defined in: [rx-react/src/use-entity-change.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-entity-change.ts#L102)

把实体的 patch 流桥接到 React 渲染，让原地修改能实时反映到视图。

## Type Parameters

| Type Parameter                                        | Description  |
| ----------------------------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T` _extends_ `unknown` | 实体实例类型 |

## Parameters

| Parameter  | Type                                                                     | Description                                                               |
| ---------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `entity`   | `T` \| `undefined`                                                       | 要监听的实体实例；为 `undefined` 时不建立订阅                             |
| `options?` | [`EntityChangeOptions`](/api/rx-react/interfaces/EntityChangeOptions.md) | 见 [EntityChangeOptions](/api/rx-react/interfaces/EntityChangeOptions.md) |

## Returns

[`EntityChangeResource`](/api/rx-react/interfaces/EntityChangeResource.md)&lt;`T`&gt;

见 [EntityChangeResource](/api/rx-react/interfaces/EntityChangeResource.md)

## Throws

AiaoRxError 传入的不是已挂载的 AiaoRx 实体实例时，由 `getEntityStatus` 抛出

## Example

```tsx
// 输入停止 200ms 后才重渲染
const live = useEntityChange(todo, { debounceTime: 200 });

return <div>{live.value?.title}</div>;
```

## Remarks

实体是原地可变的类实例，React 看不到它们的字段变化。编辑中的实体需要在多处实时预览时，
用这个 hook 把 `patches$` 接进渲染依赖。

`patches$` 带 `shareReplay(1)`：订阅时如果该实体此前已有 patch，会**立即**收到一次
重放，因此 `revision` 可能在挂载后马上变成 `1`。

订阅随组件卸载自动清理；实体或时间窗变化时先退订旧订阅再重建。
`revision` 跨实体切换**继续累加**（与 Vue 侧一致），只有 `error` 会复位。

三端等价实现：Angular 的 `AiaoRxEntityChangeDirective`（OnPush 视图用 `markForCheck`）、
Vue 的 `useEntityChange`（`shallowRef` + `triggerRef`）。时间窗判定共用
`@aiao/utils` 的 `withTimeWindows`，三端语义完全一致。
