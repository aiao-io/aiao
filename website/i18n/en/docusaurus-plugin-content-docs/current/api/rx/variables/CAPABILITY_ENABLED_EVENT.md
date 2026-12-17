# CAPABILITY_ENABLED_EVENT

```ts
const CAPABILITY_ENABLED_EVENT: 'CAPABILITY_ENABLED';
```

Defined in: [rx/src/rx-events.ts:166](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L166)

某个能力刚在**另一条连接**上被启用（FR-037）。

## Remarks

能力位是单向的闩：只有启用，没有停用。所以这条事件也只有一个方向 —— 收到它的一端把
该能力在本连接上接通，不存在与之对称的「收到就拆」。

载荷只有能力名，没有适配器、没有执行器、没有任何句柄：接通要用的东西只有本连接自己知道，
跨连接送过来的那一份指向的是**别人**的纪元。

不进 [AiaoRxEntityEventMap](/api/rx/interfaces/AiaoRxEntityEventMap.md)：它不带 `entities`，[isCrossTabEvent](/api/rx/functions/isCrossTabEvent.md) 对它恒为 `false`，
一旦被网关的实体转发路径捎带出去就会在两端之间无限回声（每次回声换一个 `messageId`，
去重窗口拦不住）。它的跨连接投递由 AiaoRxTabsGateway.broadcastCapabilityEnabled
显式单向完成。
