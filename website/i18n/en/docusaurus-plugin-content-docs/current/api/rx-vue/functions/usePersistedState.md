# usePersistedState()

```ts
function usePersistedState<T>(namespace, name, initialValue): PersistedState<T>;
```

Defined in: [rx-vue/src/use-persisted-state.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-persisted-state.ts#L150)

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

[`PersistedState`](/api/rx-vue/interfaces/PersistedState.md)&lt;`T`&gt;

见 [PersistedState](/api/rx-vue/interfaces/PersistedState.md)

## Throws

同 `namespace + name` 此前以不同**值类型**注册过时抛出

## Example

```ts
const theme = usePersistedState('my-app', 'theme', 'dark');

theme.value.value = 'light'; // 立即落盘到 'my-app:theme'
```

## Remarks

同 `namespace + name` 始终返回同一份状态：两个调用点互相可见，也不会各自
拿着陈旧副本互相覆盖盘上数据。后续调用传入的 `initialValue` 会被忽略，
但仍参与**类型标签**校验 —— 同 key 换值类型直接抛错，而不是静默串型。

`namespace` 与 `name` 可以包含任意字符：两者在持久化键里各自转义，不会互相串号；
含 `:` 或 `%` 的旧键在首次读取时一次性迁移到新键。

非浏览器环境（SSR）下不读也不写 `localStorage`，状态退化成纯内存值，不会抛错。
客户端在 setup 时就从盘上恢复，hydrate 的首帧即盘上值：与服务端渲染的 `initialValue` 不同时
Vue 会报 hydration mismatch 并按客户端值修补 DOM。要首屏与服务端 HTML 一致，把依赖该值的渲染
推迟到 `onMounted` 之后，或在对应节点上加 `data-allow-mismatch`（Vue 3.5+）。React 侧借
`getServerSnapshot` 先对齐再切换；这里做不到同样的事 —— 同 key 始终是同一个 `Ref`，
不能按调用点各给一份 hydrate 快照。服务端渲染时（setup 或 `app.runWithContext` 内）状态按请求隔离：
同一请求内同 key 共享，连续或并发的请求之间互不可见；在这两种上下文之外调用拿到的是
进程级状态，服务端不要在那里放请求相关的值。

暂不监听 `storage` 事件，因此**不跨标签页同步**。

三端等价实现：Angular `usePersistedState`（`WritableSignal`）、React
`usePersistedState`（快照 + setter）。持久化内核是共享的
`@aiao/utils` `PersistedStateRegistry`，键格式三端一致。
