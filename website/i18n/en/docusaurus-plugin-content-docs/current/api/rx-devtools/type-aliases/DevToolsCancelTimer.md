# DevToolsCancelTimer

```ts
type DevToolsCancelTimer = () => void;
```

Defined in: [rx-devtools/src/v2/clock.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/clock.ts#L24)

取消一个已登记的定时任务。

## Returns

`void`

## Remarks

必须幂等：重复调用、或在回调已经触发之后调用，都不得抛错或产生副作用。
协议里到处是「先取消再进入终态」的写法，幂等是那些路径的前提。
