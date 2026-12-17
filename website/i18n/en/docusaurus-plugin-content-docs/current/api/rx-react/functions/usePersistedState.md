# usePersistedState()

```ts
function usePersistedState<T>(namespace, name, initialValue): PersistedState<T>;
```

Defined in: [rx-react/src/use-persisted-state.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-persisted-state.ts#L101)

创建（或复用）一份持久化到 `localStorage` 的命名空间状态。

## Type Parameters

| Type Parameter                    | Description |
| --------------------------------- | ----------- |
| <a id="type-parameter-t"></a> `T` | 状态值类型  |

## Parameters

| Parameter      | Type     | Description                                        |
| -------------- | -------- | -------------------------------------------------- |
| `namespace`    | `string` | 状态命名空间                                       |
| `name`         | `string` | 键名；与 `namespace` 各自转义后组成持久化键        |
| `initialValue` | `T`      | **仅首次注册生效**的初值；盘上已有值时以盘上值为准 |

## Returns

[`PersistedState`](/api/rx-react/interfaces/PersistedState.md)&lt;`T`&gt;

见 [PersistedState](/api/rx-react/interfaces/PersistedState.md)

## Throws

同 `namespace + name` 此前以不同**值类型**注册过时，在客户端渲染期抛出（服务端渲染不登记，也就不校验）

## Example

```tsx
const theme = usePersistedState('my-app', 'theme', 'dark');

return <button onClick={() => theme.setValue('light')}>{theme.value}</button>;
```

## Remarks

同 `namespace + name` 始终对应同一份状态：两个组件互相可见，一处写入另一处立刻重渲染，
也不会各自拿着陈旧副本互相覆盖盘上数据。后续调用传入的 `initialValue` 会被忽略，
但仍参与**类型标签**校验 —— 同 key 换值类型直接抛错，而不是静默串型。

`namespace` 与 `name` 可以包含任意字符：两者在持久化键里各自转义，不会互相串号；
含 `:` 或 `%` 的旧键在首次读取时一次性迁移到新键。

订阅走 `useSyncExternalStore`，因此在并发渲染与 `StrictMode` 下都不会读到撕裂的快照。
服务端渲染（`getServerSnapshot`）恒为**本次调用**的 `initialValue`、`persistError` 恒为
`undefined`：不读也不写 `localStorage`，也不碰进程内注册表（不读、不登记），连续或并发的请求之间
互不可见，同 key 跨请求换值类型也不抛错；同一次渲染里同 key 的调用点各自渲染自己的初值。
客户端 hydrate 用同一个快照对齐服务端 HTML，提交后再切到注册表里的当前值（盘上值或首次注册的初值），
不产生 hydration mismatch。

暂不监听 `storage` 事件，因此**不跨标签页同步**。

三端等价实现：Angular `usePersistedState`（`WritableSignal`）、Vue
`usePersistedState`（`Ref`）。持久化内核是共享的 `@aiao/utils`
`PersistedStateRegistry`，键格式三端一致。
