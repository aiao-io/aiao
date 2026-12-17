# ScopeDisposer

```ts
type ScopeDisposer = () => void | Promise<void>;
```

Defined in: [utils/src/lifecycle/lifecycle-scope.interface.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/lifecycle/lifecycle-scope.interface.ts#L7)

撤销一次登记的句柄。

可以返回 `Promise`，[LifecycleScope.dispose](/api/utils/classes/LifecycleScope.md#dispose) 会**串行**等待它结算之后才执行下一个；
重复调用是空操作——第一次调用之后该条目已从作用域清单摘除。

## Returns

`void` \| `Promise`&lt;`void`&gt;
