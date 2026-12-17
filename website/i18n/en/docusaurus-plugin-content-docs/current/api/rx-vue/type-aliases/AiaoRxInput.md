---
sidebar_label: 'AiaoRxInput⟨T⟩'
---

# AiaoRxInput`<T>`

```ts
type AiaoRxInput<T> = AiaoRxSource<T> | Ref<T | undefined> | undefined;
```

Defined in: [rx-vue/src/rx-vue.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/rx-vue.ts#L33)

`provideAiaoRx` 接受的数据库形态（Vue 超集）。

## Type Parameters

| Type Parameter                                                                    |
| --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`AiaoRx`](/api/rx/classes/AiaoRx.md) |

## Remarks

在三端共享的 [AiaoRxSource](/api/rx-vue/type-aliases/AiaoRxSource.md) 之外多收两种：

- `Ref<T | undefined>` —— 调用方自己持有的响应式引用，由调用方决定何时填上。
  这是 Vue 独有的形态，也是它先于另外两端就支持异步就绪的原因。
- `undefined` —— 尚未就绪的占位。

这两种都归**调用方**所有，provider 不接管它们的生命周期，见 [provideAiaoRx](/api/rx-vue/variables/provideAiaoRx.md)。
