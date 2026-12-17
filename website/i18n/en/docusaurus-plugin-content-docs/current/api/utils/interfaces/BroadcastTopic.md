---
sidebar_label: 'BroadcastTopic⟨T⟩'
---

# BroadcastTopic`<T>`

Defined in: [utils/src/@browser/broadcast-channel-pool.ts:3](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/broadcast-channel-pool.ts#L3)

## Type Parameters

| Type Parameter                    | Default type |
| --------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T` | `unknown`    |

## Properties

### close \{#close\}

```ts
close: () => void;
```

Defined in: [utils/src/@browser/broadcast-channel-pool.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/broadcast-channel-pool.ts#L13)

关闭本 topic 持有的 channel。幂等；关闭后 `emit` 是空操作。

#### Returns

`void`

#### Remarks

UTL-009：以前 channel 的生命周期绑在 RxJS observer 计数上（最后一次退订就 close），
于是「谁拥有这个资源」是隐式的、且会被订阅时机意外触发。现在改为**显式所有权**。

---

### emit \{#emit\}

```ts
emit: (message) => void;
```

Defined in: [utils/src/@browser/broadcast-channel-pool.ts:5](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/broadcast-channel-pool.ts#L5)

#### Parameters

| Parameter | Type |
| --------- | ---- |
| `message` | `T`  |

#### Returns

`void`

---

### message$ \{#message\}

```ts
message$: Observable<T>;
```

Defined in: [utils/src/@browser/broadcast-channel-pool.ts:4](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/broadcast-channel-pool.ts#L4)
