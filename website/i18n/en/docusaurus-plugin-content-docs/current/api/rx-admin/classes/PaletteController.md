# PaletteController

Defined in: [rx-admin/src/palette/controller.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L131)

命令面板控制器：多来源聚合、同步模糊过滤、异步源防抖与迟到结果保护、最近使用。

## Remarks

外壳内置「菜单」与「命令」两个同步源；应用可追加自己的来源，例如对接 `rx-plugin-search` 的全文搜索。

## Implements

- [`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md)&lt;[`PaletteState`](/api/rx-admin/interfaces/PaletteState.md)&gt;

## Constructors

### Constructor

```ts
new PaletteController(options): PaletteController;
```

Defined in: [rx-admin/src/palette/controller.ts:159](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L159)

创建控制器。

#### Parameters

| Parameter | Type                                                                               | Description        |
| --------- | ---------------------------------------------------------------------------------- | ------------------ |
| `options` | [`PaletteControllerOptions`](/api/rx-admin/interfaces/PaletteControllerOptions.md) | 偏好、存储与防抖。 |

#### Returns

`PaletteController`

## Accessors

### changes$ \{#changes\}

#### Get Signature

```ts
get changes$(): Observable<PaletteState>;
```

Defined in: [rx-admin/src/palette/controller.ts:151](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L151)

回放当前状态并推送后续变更。

##### Returns

`Observable`&lt;[`PaletteState`](/api/rx-admin/interfaces/PaletteState.md)&gt;

回放当前值并推送后续变更的可观察对象。

#### Implementation of

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md).[`changes$`](/api/rx-admin/interfaces/ReadableStore.md#changes)

---

### value \{#value\}

#### Get Signature

```ts
get value(): PaletteState;
```

Defined in: [rx-admin/src/palette/controller.ts:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L146)

当前状态的快照。

##### Returns

[`PaletteState`](/api/rx-admin/interfaces/PaletteState.md)

当前值的同步快照。

#### Implementation of

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md).[`value`](/api/rx-admin/interfaces/ReadableStore.md#value)

## Methods

### close() \{#close\}

```ts
close(): void;
```

Defined in: [rx-admin/src/palette/controller.ts:203](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L203)

关闭面板并取消进行中的搜索。

#### Returns

`void`

---

### hover() \{#hover\}

```ts
hover(index): void;
```

Defined in: [rx-admin/src/palette/controller.ts:247](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L247)

直接指定选中项（鼠标悬停）。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `index`   | `number` | 下标。      |

#### Returns

`void`

---

### moveSelection() \{#moveselection\}

```ts
moveSelection(delta): void;
```

Defined in: [rx-admin/src/palette/controller.ts:237](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L237)

移动选中项，首尾循环。

#### Parameters

| Parameter | Type     | Description       |
| --------- | -------- | ----------------- |
| `delta`   | `number` | 位移，通常是 ±1。 |

#### Returns

`void`

---

### open() \{#open\}

```ts
open(): void;
```

Defined in: [rx-admin/src/palette/controller.ts:197](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L197)

打开面板并清空查询。

#### Returns

`void`

---

### refresh() \{#refresh\}

```ts
refresh(): void;
```

Defined in: [rx-admin/src/palette/controller.ts:218](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L218)

按各来源当前的数据重算结果，保留查询与选中位置，不重新发起异步搜索。
同步来源背后的数据变了时调用（例如外壳菜单在面板打开之后才到，或换了语言）；面板关闭时不做任何事，下次打开本来就会重算。

#### Returns

`void`

---

### registerSource() \{#registersource\}

```ts
registerSource(source): () => void;
```

Defined in: [rx-admin/src/palette/controller.ts:179](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L179)

注册结果来源。

#### Parameters

| Parameter | Type                                                         | Description |
| --------- | ------------------------------------------------------------ | ----------- |
| `source`  | [`PaletteSource`](/api/rx-admin/interfaces/PaletteSource.md) | 来源。      |

#### Returns

注销函数：中止该来源进行中的搜索并移除它的结果与失败提示；
同一标识已换成别的来源后再调用，或重复调用，都不做任何事。

() => `void`

#### Throws

标识重复，或既不是同步源也不是异步源时抛错。

---

### select() \{#select\}

```ts
select(index?): Promise<void>;
```

Defined in: [rx-admin/src/palette/controller.ts:255](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L255)

执行选中项：先关闭面板再执行，使焦点能回到触发处。

#### Parameters

| Parameter | Type     | Description                      |
| --------- | -------- | -------------------------------- |
| `index?`  | `number` | 要执行的下标，缺省为当前选中项。 |

#### Returns

`Promise`&lt;`void`&gt;

---

### setQuery() \{#setquery\}

```ts
setQuery(query): void;
```

Defined in: [rx-admin/src/palette/controller.ts:226](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L226)

更新查询：同步源立即过滤，异步源防抖后搜索。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `query`   | `string` | 查询文本。  |

#### Returns

`void`

---

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: [rx-admin/src/palette/controller.ts:168](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L168)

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

### toggle() \{#toggle\}

```ts
toggle(): void;
```

Defined in: [rx-admin/src/palette/controller.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/controller.ts#L209)

切换面板。

#### Returns

`void`
