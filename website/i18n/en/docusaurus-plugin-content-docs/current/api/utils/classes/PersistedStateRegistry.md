# PersistedStateRegistry

Defined in: [utils/src/@browser/persisted-state.ts:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/persisted-state.ts#L173)

按 `namespace` / `name` 两级复用的持久化状态注册表。

## Remarks

这是三端 `useState` / `usePersistedState` 的**框架无关内核**：键转义、旧键迁移、
类型标签校验、`undefined` 的落盘语义、写盘失败可观测都只在这里定义一份（RVU-010）。
框架侧只负责把 [PersistedStateEntry](/api/utils/interfaces/PersistedStateEntry.md) 包成各自的响应式容器
（Angular `Signal`、Vue `Ref`、React `useSyncExternalStore`）。

采用**嵌套 Map**，namespace 与 name 各占一层，进程内不可能串号（RAN-005）。

非浏览器环境（SSR、Node）下不读也不写 `localStorage`，状态退化成纯内存值，
因此服务端渲染不会因为缺少 `localStorage` 抛错。

暂不监听 `storage` 事件，因此**不跨标签页同步**：另一个标签页的写入不会反映到本实例。

## Example

```ts
const registry = new PersistedStateRegistry({ onError: console.error });
const theme = registry.entry('my-app', 'theme', 'dark');

theme.subscribe(() => render(theme.get()));
theme.set('light'); // 落盘到 'my-app:theme' 并通知订阅者
```

## Constructors

### Constructor

```ts
new PersistedStateRegistry(options?): PersistedStateRegistry;
```

Defined in: [utils/src/@browser/persisted-state.ts:180](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/persisted-state.ts#L180)

#### Parameters

| Parameter  | Type                                                                                      | Description                                                                                |
| ---------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `options?` | [`PersistedStateRegistryOptions`](/api/utils/interfaces/PersistedStateRegistryOptions.md) | 见 [PersistedStateRegistryOptions](/api/utils/interfaces/PersistedStateRegistryOptions.md) |

#### Returns

`PersistedStateRegistry`

## Methods

### entry() \{#entry\}

```ts
entry<T>(
   namespace,
   name,
   initialValue
): PersistedStateEntry<T>;
```

Defined in: [utils/src/@browser/persisted-state.ts:198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/persisted-state.ts#L198)

取得（必要时创建）某个键的状态入口。

#### Type Parameters

| Type Parameter                    | Description |
| --------------------------------- | ----------- |
| <a id="type-parameter-t"></a> `T` | 状态值类型  |

#### Parameters

| Parameter      | Type     | Description                                        |
| -------------- | -------- | -------------------------------------------------- |
| `namespace`    | `string` | 命名空间；与 `name` 各自转义后组成持久化键         |
| `name`         | `string` | 键名                                               |
| `initialValue` | `T`      | **仅首次注册生效**的初值；盘上已有值时以盘上值为准 |

#### Returns

[`PersistedStateEntry`](/api/utils/interfaces/PersistedStateEntry.md)&lt;`T`&gt;

同 `namespace + name` 始终返回**同一个** [PersistedStateEntry](/api/utils/interfaces/PersistedStateEntry.md) 对象

#### Throws

同键此前以不同**值类型**注册过时抛出（RAN-010）

#### Remarks

首次创建时会把解析出的初值**立即落盘一次**：这样「初值即约定」在盘上可见，
也让 `undefined` 初值顺手清掉可能遗留的旧键。

---

### find() \{#find\}

```ts
find<T>(namespace, name):
  | PersistedStateEntry<T>
  | undefined;
```

Defined in: [utils/src/@browser/persisted-state.ts:227](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/persisted-state.ts#L227)

查已登记的状态入口，没有就返回 `undefined`。

#### Type Parameters

| Type Parameter                      | Description |
| ----------------------------------- | ----------- |
| <a id="type-parameter-t-1"></a> `T` | 状态值类型  |

#### Parameters

| Parameter   | Type     | Description |
| ----------- | -------- | ----------- |
| `namespace` | `string` | 命名空间    |
| `name`      | `string` | 键名        |

#### Returns

\| [`PersistedStateEntry`](/api/utils/interfaces/PersistedStateEntry.md)&lt;`T`&gt;
\| `undefined`

已登记时是 [PersistedStateRegistry.entry](#entry) 交出的**同一个**对象，否则 `undefined`

#### Remarks

只查不建：不读盘、不登记，也不做类型标签校验 —— 类型在登记时由 `entry()` 把关。
给「拿不到初值、又不能在这里新建」的调用方用：React 绑定层在 hydrate 提交后订阅时，
键可能已由别处登记，这时不能拿陈旧的初值重新校验一次类型。
