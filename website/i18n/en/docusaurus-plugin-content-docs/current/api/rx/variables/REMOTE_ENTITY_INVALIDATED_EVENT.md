# REMOTE_ENTITY_INVALIDATED_EVENT

```ts
const REMOTE_ENTITY_INVALIDATED_EVENT: 'REMOTE_ENTITY_INVALIDATED';
```

Defined in: [rx/src/rx-events.ts:149](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L149)

远端某个实体的数据已变，本地针对它的查询缓存不再可信（US-023）。

## Remarks

由宿主在收到自己的推送通道（WebSocket / SSE / 轮询）时经
[AiaoRx.invalidateRemoteEntity](/api/rx/classes/AiaoRx.md#invalidateremoteentity) 上报。粒度是**整个实体**而不是单行：
`QueryCache` 的失效面由查询的 `where` 决定，行级信息在这一层没有用武之地。

与 [REMOTE\_CHANGES\_PENDING\_EVENT](/api/rx/variables/REMOTE_CHANGES_PENDING_EVENT.md) 无关 —— 后者不在 [AiaoRxEventMap](/api/rx/interfaces/AiaoRxEventMap.md) 里，
全仓没有派发点。
