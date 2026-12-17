# AcquireResult

```ts
type AcquireResult = ScopeDisposer | undefined;
```

Defined in: [utils/src/lifecycle/lifecycle-scope.interface.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/lifecycle/lifecycle-scope.interface.ts#L27)

[LifecycleScope.acquire](/api/utils/classes/LifecycleScope.md#acquire) 的 **setup 返回值**：交出撤销方式，
或返回 `undefined` 表示这次副作用无需释放。

## Remarks

名字里的 Result 指的是「setup 执行的结果」，**不是**「`acquire()` 调用的结果」——
`acquire()` 返回的是 [ScopeDisposer](/api/utils/type-aliases/ScopeDisposer.md) 本身。本类型公开导出的唯一用途，
是让调用方给自己的 setup 函数标注返回类型。

联合里**没有** `Promise<…>`：这样「资源获取跨 `await`」的写法会在编译期被挡下，
而不是在运行时静默泄漏。

## Example

```ts
const setup = (): AcquireResult => {
  const timer = setInterval(tick, 1000);
  return () => clearInterval(timer);
};
```
