# TabsStore

Defined in: [rx-admin/src/tabs/tabs-store.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L82)

页签状态：打开 / 关闭 / 固定 / 排序 / 访问历史，并按偏好持久化到会话或本机。

## Remarks

路由器无关：外壳在每次路由变化后调用 [TabsStore.open](#open)，
关闭当前页签时本类返回应跳转的地址，由外壳调用路由器完成跳转。

## Implements

- [`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md)&lt;[`TabsState`](/api/rx-admin/interfaces/TabsState.md)&gt;

## Constructors

### Constructor

```ts
new TabsStore(options): TabsStore;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L105)

创建页签状态并从持久化介质恢复。

#### Parameters

| Parameter | Type                                                               | Description  |
| --------- | ------------------------------------------------------------------ | ------------ |
| `options` | [`TabsStoreOptions`](/api/rx-admin/interfaces/TabsStoreOptions.md) | 配置与存储。 |

#### Returns

`TabsStore`

## Accessors

### changes$ \{#changes\}

#### Get Signature

```ts
get changes$(): Observable<TabsState>;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L97)

回放当前状态并推送后续变更。

##### Returns

`Observable`&lt;[`TabsState`](/api/rx-admin/interfaces/TabsState.md)&gt;

回放当前值并推送后续变更的可观察对象。

#### Implementation of

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md).[`changes$`](/api/rx-admin/interfaces/ReadableStore.md#changes)

---

### value \{#value\}

#### Get Signature

```ts
get value(): TabsState;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L92)

当前状态的同步快照。

##### Returns

[`TabsState`](/api/rx-admin/interfaces/TabsState.md)

当前值的同步快照。

#### Implementation of

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md).[`value`](/api/rx-admin/interfaces/ReadableStore.md#value)

## Methods

### close() \{#close\}

```ts
close(key): CloseOutcome;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L145)

关闭页签。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `key`     | `string` | 页签键。    |

#### Returns

[`CloseOutcome`](/api/rx-admin/type-aliases/CloseOutcome.md)

应跳转的地址，见 [CloseOutcome](/api/rx-admin/type-aliases/CloseOutcome.md)。

---

### closeAll() \{#closeall\}

```ts
closeAll(): CloseOutcome;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:180](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L180)

关闭全部非固定页签。

#### Returns

[`CloseOutcome`](/api/rx-admin/type-aliases/CloseOutcome.md)

见 [CloseOutcome](/api/rx-admin/type-aliases/CloseOutcome.md)。

---

### closeLeft() \{#closeleft\}

```ts
closeLeft(key): CloseOutcome;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:163](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L163)

关闭左侧页签。

#### Parameters

| Parameter | Type     | Description  |
| --------- | -------- | ------------ |
| `key`     | `string` | 基准页签键。 |

#### Returns

[`CloseOutcome`](/api/rx-admin/type-aliases/CloseOutcome.md)

见 [CloseOutcome](/api/rx-admin/type-aliases/CloseOutcome.md)。

---

### closeOthers() \{#closeothers\}

```ts
closeOthers(key): CloseOutcome;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L154)

关闭其余页签。

#### Parameters

| Parameter | Type     | Description    |
| --------- | -------- | -------------- |
| `key`     | `string` | 保留的页签键。 |

#### Returns

[`CloseOutcome`](/api/rx-admin/type-aliases/CloseOutcome.md)

见 [CloseOutcome](/api/rx-admin/type-aliases/CloseOutcome.md)。

---

### closeRight() \{#closeright\}

```ts
closeRight(key): CloseOutcome;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:172](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L172)

关闭右侧页签。

#### Parameters

| Parameter | Type     | Description  |
| --------- | -------- | ------------ |
| `key`     | `string` | 基准页签键。 |

#### Returns

[`CloseOutcome`](/api/rx-admin/type-aliases/CloseOutcome.md)

见 [CloseOutcome](/api/rx-admin/type-aliases/CloseOutcome.md)。

---

### deactivate() \{#deactivate\}

```ts
deactivate(): void;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L136)

当前路由不属于任何页签时，清除活动状态并保留已有页签与访问历史。

#### Returns

`void`

---

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L210)

停止跟随偏好变化。

#### Returns

`void`

---

### open() \{#open\}

```ts
open(url, title): void;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L129)

打开或激活页签（路由变化后调用）。已有同键页签（例如同一页面的子路径）时更新它的地址与标题，不新增页签。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `url`     | `string` | 当前地址。  |
| `title`   | `string` | 标题。      |

#### Returns

`void`

---

### reorder() \{#reorder\}

```ts
reorder(key, toIndex): void;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:197](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L197)

移动页签。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `key`     | `string` | 页签键。    |
| `toIndex` | `number` | 目标下标。  |

#### Returns

`void`

---

### retitle() \{#retitle\}

```ts
retitle(resolve): void;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L205)

重新解析标题（语言切换、菜单更新后）。

#### Parameters

| Parameter | Type                               | Description                            |
| --------- | ---------------------------------- | -------------------------------------- |
| `resolve` | (`url`) => `string` \| `undefined` | 由地址返回标题，`undefined` 保持原样。 |

#### Returns

`void`

---

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L120)

订阅后续变更。

#### Parameters

| Parameter  | Type                | Description |
| ---------- | ------------------- | ----------- |
| `listener` | (`value`) => `void` | 变更回调。  |

#### Returns

退订函数。

() => `void`

#### Implementation of

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md).[`subscribe`](/api/rx-admin/interfaces/ReadableStore.md#subscribe)

---

### togglePin() \{#togglepin\}

```ts
togglePin(key): void;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L188)

切换固定状态。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `key`     | `string` | 页签键。    |

#### Returns

`void`
