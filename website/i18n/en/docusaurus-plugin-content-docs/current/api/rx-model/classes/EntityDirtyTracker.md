# EntityDirtyTracker

Defined in: [rx-model/src/entity-form/dirty-tracker.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/dirty-tracker.ts#L47)

「有没有未保存输入」的汇总状态。

## Remarks

两类来源，任一有未保存内容即为 true：

- 表单字段：[EntityDirtyTracker.recordField](#recordfield) 记下表单发出的字段变化。每个字段在本次编辑里第一次变化时的
  `previousValue` 记作基线，之后取值与基线结构相同（改回原值、把新建表单的字段清空）就不算未保存；
  `null`、`undefined` 与空串都算空值、彼此相等——表单把清空的输入解析成 `null`，而原值可能是空串。
  不直接读表单控制器的 `dirty`：详情组件会把用户输入回灌成表单的 `data`（create 模式的草稿数据、Vue 端 edit 模式的
  覆盖项），每次回灌都把表单基线挪到最新输入，`dirty` 随即回到 false；字段变化事件则不受回灌影响。
  以表单交给控制器的取值为准：Angular 的表单在 `change`（失焦或回车）时才提交取值，失焦之前的按键还不是表单输入。
- 具名子来源：[EntityDirtyTracker.setSource](#setsource) 报告嵌套部件的状态，如对话框里的详情、关系页签里的嵌套列表、
  随父实体一起保存的本地草稿。

一次编辑结束（保存成功、交给宿主、取消、关闭）时调用 [EntityDirtyTracker.reset](#reset)，字段与子来源一起清空。

只在状态真正变化时通知。订阅即对齐：订阅时已有未保存输入立即通知 true；取消订阅时它最近收到的是 true，就补发 false。
每个监听看到的都是从 false 开始、true / false 交替、以 false 收尾的序列：组件卸载（含 React StrictMode 回放、
`<Activity>` 隐藏）时取消订阅，宿主就不会停在 true；重新订阅时状态若仍未保存，再收到一次 true。

## Constructors

### Constructor

```ts
new EntityDirtyTracker(): EntityDirtyTracker;
```

#### Returns

`EntityDirtyTracker`

## Accessors

### dirty \{#dirty\}

#### Get Signature

```ts
get dirty(): boolean;
```

Defined in: [rx-model/src/entity-form/dirty-tracker.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/dirty-tracker.ts#L56)

当前是否有未保存输入。

##### Returns

`boolean`

## Methods

### recordField() \{#recordfield\}

```ts
recordField(event): void;
```

Defined in: [rx-model/src/entity-form/dirty-tracker.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/dirty-tracker.ts#L65)

记下表单的一次字段变化。

#### Parameters

| Parameter | Type                                                                                                                                  | Description                                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `event`   | `Pick`&lt;[`FormFieldChangeEvent`](/api/rx-model/interfaces/FormFieldChangeEvent.md), `"field"` \| `"previousValue"` \| `"value"`&gt; | 表单发出的字段变化；只读 `field`、`previousValue` 与 `value`，基线与取值都留存副本， 宿主之后原地修改数组或对象不会改写判定。 |

#### Returns

`void`

---

### reset() \{#reset\}

```ts
reset(): void;
```

Defined in: [rx-model/src/entity-form/dirty-tracker.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/dirty-tracker.ts#L88)

结束一次编辑：清空字段与子来源，之后的输入按新的一次编辑重新取基线。

#### Returns

`void`

---

### setSource() \{#setsource\}

```ts
setSource(key, dirty): void;
```

Defined in: [rx-model/src/entity-form/dirty-tracker.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/dirty-tracker.ts#L81)

报告一个具名子来源是否有未保存内容。

#### Parameters

| Parameter | Type      | Description                                                        |
| --------- | --------- | ------------------------------------------------------------------ |
| `key`     | `string`  | 子来源的名字，同一个部件每次用同一个名字；同名再次报告覆盖上一次。 |
| `dirty`   | `boolean` | 该子来源是否有未保存内容。                                         |

#### Returns

`void`

---

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: [rx-model/src/entity-form/dirty-tracker.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/dirty-tracker.ts#L99)

订阅后续状态变化。

#### Parameters

| Parameter  | Type                                                                       | Description                                                  |
| ---------- | -------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `listener` | [`EntityDirtyListener`](/api/rx-model/type-aliases/EntityDirtyListener.md) | 状态变化时调用；订阅时已有未保存输入，立即以 true 调用一次。 |

#### Returns

取消订阅函数，可重复调用；取消时这个监听最近收到的是 true，就再以 false 调用一次。

() => `void`
