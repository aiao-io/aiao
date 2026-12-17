# createSystemClock()

```ts
function createSystemClock(): DevToolsClock;
```

Defined in: [rx-devtools/src/v2/clock.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/clock.ts#L61)

基于宿主 `Date.now` / `setTimeout` 的真实时钟。

## Returns

[`DevToolsClock`](/api/rx-devtools/interfaces/DevToolsClock.md)

一个直接委托宿主计时器的 [DevToolsClock](/api/rx-devtools/interfaces/DevToolsClock.md)。

## Remarks

生产路径（`DevToolsConnector` 与 panel 协商端）的默认值。测试与 conformance driver
应改用 `@aiao/rx-devtools/testing` 的 `createFakeClock()`。
