# MAX_SWITCH_ACTION_ATTEMPTS

```ts
const MAX_SWITCH_ACTION_ATTEMPTS: 5 = 5;
```

Defined in: [rx-plugin-history/src/switch-actions-freshness.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/switch-actions-freshness.ts#L29)

一次切换最多按事务里算出的新增量重来几次。

## Remarks

每次重来只留下两笔事务之间那一小段窗口（新增量是在上一笔事务里算的），连续五次都有写入落进来，说明库正被高频写入，
这时拒绝这次切换（零写入）比继续抢更好：调用方看到的是一个可以重试的错误，而不是丢掉的修改。
