# DEFAULT_NOTIFY_MAX_PENDING_EVENTS

```ts
const DEFAULT_NOTIFY_MAX_PENDING_EVENTS: 5000 = 5000;
```

Defined in: [rx-adapter-pglite/src/notify/notification-batcher.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/notify/notification-batcher.ts#L36)

单个窗口内累积事件的上限，超过即立即冲刷，形成背压。
