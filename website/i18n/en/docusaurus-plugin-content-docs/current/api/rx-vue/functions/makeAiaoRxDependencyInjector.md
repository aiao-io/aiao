# makeAiaoRxDependencyInjector()

```ts
function makeAiaoRxDependencyInjector<T>(): AiaoRxDependencyInjection<T>;
```

Defined in: [rx-vue/src/rx-vue.ts:182](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/rx-vue.ts#L182)

创建一组类型安全的 AiaoRx Vue 依赖注入函数。

## Type Parameters

| Type Parameter                                                                    |
| --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`AiaoRx`](/api/rx/classes/AiaoRx.md) |

## Returns

[`AiaoRxDependencyInjection`](/api/rx-vue/interfaces/AiaoRxDependencyInjection.md)&lt;`T`&gt;

AiaoRx provider 与同步、响应式 injector。

## Remarks

每次调用生成独立的注入 key，因此多次调用得到的是**互相隔离**的 provider/injector
（与 React 的 `makeAiaoRxProvider` 每次新建 context 对齐）。key 若提到模块顶层，
两套注入器会读写同一个 Symbol，后 provide 的数据库覆盖前者，而泛型 `T` 只是虚假的
编译期断言 —— 拿到的可能是另一套注入的数据库。
