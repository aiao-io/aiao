# IdleTimerOptions

Defined in: [utils/src/@browser/IdleTimer.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/IdleTimer.ts#L24)

[IdleTimer](/api/utils/classes/IdleTimer.md) 的构造参数。

## Properties

### timeout? \{#timeout\}

```ts
timeout?: number;
```

Defined in: [utils/src/@browser/IdleTimer.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/IdleTimer.ts#L32)

多少毫秒内没有用户交互就算空闲。

必须是**非负安全整数**；`0` 是合法值，表示下一个宏任务即判定为空闲。

#### Default

```ts
2000;
```
