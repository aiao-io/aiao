# BoardLabelService

Defined in: [rx-plugin-board/src/label-service.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/label-service.ts#L31)

板级标签服务：创建 / 改名 / 改色与「确认在事务外、复核在事务内」的删除（见文件头）。

## Constructors

### Constructor

```ts
new BoardLabelService(rx, ctx): BoardLabelService;
```

Defined in: [rx-plugin-board/src/label-service.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/label-service.ts#L32)

#### Parameters

| Parameter | Type                                                                            |
| --------- | ------------------------------------------------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                           |
| `ctx`     | () => [`BoardHostContext`](/api/rx-plugin-board/interfaces/BoardHostContext.md) |

#### Returns

`BoardLabelService`

## Methods

### createLabel() \{#createlabel\}

```ts
createLabel(input): Promise<BoardLabel>;
```

Defined in: [rx-plugin-board/src/label-service.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/label-service.ts#L37)

#### Parameters

| Parameter     | Type                                       |
| ------------- | ------------------------------------------ |
| `input`       | \{ `color`: `string`; `name`: `string`; \} |
| `input.color` | `string`                                   |
| `input.name`  | `string`                                   |

#### Returns

`Promise`&lt;[`BoardLabel`](/api/rx-plugin-board/classes/BoardLabel.md)&gt;

---

### executeLabelDelete() \{#executelabeldelete\}

```ts
executeLabelDelete(plan): Promise<void>;
```

Defined in: [rx-plugin-board/src/label-service.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/label-service.ts#L79)

事务内复核并删除：集合变化零写退出；先清关联再删定义，失败整批回滚。

#### Parameters

| Parameter | Type                                                                    |
| --------- | ----------------------------------------------------------------------- |
| `plan`    | [`LabelDeletePlan`](/api/rx-plugin-board/interfaces/LabelDeletePlan.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### listLabels() \{#listlabels\}

```ts
listLabels(): Promise<BoardLabel[]>;
```

Defined in: [rx-plugin-board/src/label-service.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/label-service.ts#L100)

当前板全部标签（创建时间升序、同时刻按 id，US-536 三端对拍顺序）。

#### Returns

`Promise`&lt;[`BoardLabel`](/api/rx-plugin-board/classes/BoardLabel.md)[]&gt;

---

### planLabelDelete() \{#planlabeldelete\}

```ts
planLabelDelete(labelId): Promise<LabelDeletePlan>;
```

Defined in: [rx-plugin-board/src/label-service.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/label-service.ts#L69)

删除清单：标签与全部关联行（事务外读取）。

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `labelId` | `` `${string}-${string}-${string}-${string}-${string}` `` |

#### Returns

`Promise`&lt;[`LabelDeletePlan`](/api/rx-plugin-board/interfaces/LabelDeletePlan.md)&gt;

---

### recolorLabel() \{#recolorlabel\}

```ts
recolorLabel(labelId, color): Promise<BoardLabel>;
```

Defined in: [rx-plugin-board/src/label-service.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/label-service.ts#L61)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `labelId` | `` `${string}-${string}-${string}-${string}-${string}` `` |
| `color`   | `string`                                                  |

#### Returns

`Promise`&lt;[`BoardLabel`](/api/rx-plugin-board/classes/BoardLabel.md)&gt;

---

### renameLabel() \{#renamelabel\}

```ts
renameLabel(labelId, name): Promise<BoardLabel>;
```

Defined in: [rx-plugin-board/src/label-service.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/label-service.ts#L53)

#### Parameters

| Parameter | Type                                                      |
| --------- | --------------------------------------------------------- |
| `labelId` | `` `${string}-${string}-${string}-${string}-${string}` `` |
| `name`    | `string`                                                  |

#### Returns

`Promise`&lt;[`BoardLabel`](/api/rx-plugin-board/classes/BoardLabel.md)&gt;
