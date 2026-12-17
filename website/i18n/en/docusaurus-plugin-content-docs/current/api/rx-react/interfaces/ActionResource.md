---
sidebar_label: 'ActionResource⟨Options, RT⟩'
---

# ActionResource`<Options, RT>`

Defined in: [rx-react/src/use-action.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-action.ts#L11)

[useAction](/api/rx-react/functions/useAction.md) 的返回值。

## Type Parameters

| Type Parameter                                | Description                             |
| --------------------------------------------- | --------------------------------------- |
| <a id="type-parameter-options"></a> `Options` | `execute` 的入参类型；无入参时为 `void` |
| <a id="type-parameter-rt"></a> `RT`           | 异步函数的返回值类型                    |

## Properties

### execute \{#execute\}

```ts
readonly execute: (options) => Promise<RT>;
```

Defined in: [rx-react/src/use-action.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-action.ts#L23)

触发一次调用。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `options` | `Options` |

#### Returns

`Promise`&lt;`RT`&gt;

#### Remarks

函数 identity 跨渲染稳定，可以直接进 `useEffect` / `useCallback` 的依赖数组，
同时调用的始终是**最新一次已提交渲染**传入的 `promiseFn`：从这次提交的 layout effect
（含父组件的）或提交途中同步派发的事件里调用也是如此；挂起或被丢弃、没有提交的并发渲染
不会改写它。

---

### isPending \{#ispending\}

```ts
readonly isPending: boolean;
```

Defined in: [rx-react/src/use-action.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-action.ts#L13)

是否还有在途调用；并发时按**计数**判断，最后一个 settle 后才回到 `false`。
