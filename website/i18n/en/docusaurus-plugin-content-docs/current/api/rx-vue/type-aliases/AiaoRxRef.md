---
sidebar_label: 'AiaoRxRef⟨T⟩'
---

# AiaoRxRef`<T>`

```ts
type AiaoRxRef<T> = Readonly<Ref<T | undefined>>;
```

Defined in: [rx-vue/src/rx-vue.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/rx-vue.ts#L38)

injector 返回的只读数据库引用；`undefined` 表示数据库尚未就绪。

## Type Parameters

| Type Parameter                                                                    |
| --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`AiaoRx`](/api/rx/classes/AiaoRx.md) |
