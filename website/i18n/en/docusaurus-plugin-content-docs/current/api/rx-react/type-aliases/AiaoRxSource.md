---
sidebar_label: 'AiaoRxSource⟨T⟩'
---

# AiaoRxSource`<T>`

```ts
type AiaoRxSource<T> = T | Promise<T> | (() => T | Promise<T>);
```

Defined in: [rx-react/src/rx-react.tsx:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L28)

`AiaoRxProvider` 接受的数据库形态：实例、Promise，或返回二者之一的工厂。

## Type Parameters

| Type Parameter                                                                    | Default type                          | Description |
| --------------------------------------------------------------------------------- | ------------------------------------- | ----------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`AiaoRx`](/api/rx/classes/AiaoRx.md) | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | 数据库类型  |

## Remarks

三个框架包（Angular / React / Vue）的 provider 收的是**同一个**联合类型，
名字也相同 —— 这是三框架对称铁律的落点之一：同一段「怎么把库交给框架」的说明
在三端逐字成立，用户换框架时不需要重学。

允许 Promise 是为了「候选走动态 `import()`」这类场景（US-207 E11）：
桌面分支不应被静态 import 打进 web bundle，而 `await import()` 只能给出 Promise。

**非实例的 source 必须是稳定引用**（模块级常量或 `useMemo` 的结果）。写成内联箭头
`db={() => setup()}` 会让每次渲染都拿到新身份，于是每次渲染都重建一次数据库 ——
这是 React 依赖数组的固有语义，不是本包能替你兜住的。

**会被 `<Activity>` 隐藏的 Provider 请传工厂或已就绪实例，不要传 Promise。** 隐藏与卸载
一样会执行 effect 清理，清理时两者无从区分，Provider 只能照所有权规则销毁自己持有的库
（`destroy()` 是终态）。重显时工厂会被重新调用、建出一个新库；Promise 不能重新求值，只会
再解析出那个已销毁的实例 —— Provider 不会把它交出去，而是让 `useAiaoRx()` 抛出明确的错误
（`useAiaoRxOptional()` 为 `undefined`）。工厂每次调用都必须新建数据库，交回一个已被
Provider 销毁过的实例同样按错误处理；要共享同一个库，直接传实例。
