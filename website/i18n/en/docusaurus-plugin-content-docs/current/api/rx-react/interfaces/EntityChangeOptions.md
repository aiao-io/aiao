# EntityChangeOptions

Defined in: [rx-react/src/use-entity-change.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-entity-change.ts#L21)

[useEntityChange](/api/rx-react/functions/useEntityChange.md) 的时间窗配置。

## Remarks

两个字段单位均为**毫秒**，默认 `0`；同时设置时**串联**生效，
顺序固定为 `debounceTime → auditTime`，不是二选一。

仅**正有限值**生效：`0`（默认）、负值、`NaN`、`Infinity` 一律表示不挂入对应
operator。两个窗口都禁用时 patch 同步透传，组件能在同一批更新里完成重渲染。

改变窗口值会重建管道并重新订阅。

## Properties

### auditTime? \{#audittime\}

```ts
auditTime?: number;
```

Defined in: [rx-react/src/use-entity-change.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-entity-change.ts#L25)

采样窗口毫秒数：窗口内只放行最后一次 patch，为持续输入提供稳定的刷新节流。

---

### debounceTime? \{#debouncetime\}

```ts
debounceTime?: number;
```

Defined in: [rx-react/src/use-entity-change.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-entity-change.ts#L23)

防抖窗口毫秒数：安静满该时长才放行，持续输入期间不重渲染。
