# ListViewSettingsController

Defined in: [rx-model/src/entity-list/list-view-settings.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view-settings.ts#L26)

三框架共用的列表配置弹层定位、指针拖拽与键盘重排。

## Constructors

### Constructor

```ts
new ListViewSettingsController(root, options): ListViewSettingsController;
```

Defined in: [rx-model/src/entity-list/list-view-settings.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view-settings.ts#L34)

#### Parameters

| Parameter | Type                                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------- |
| `root`    | `HTMLElement`                                                                                        |
| `options` | [`ListViewSettingsControllerOptions`](/api/rx-model/interfaces/ListViewSettingsControllerOptions.md) |

#### Returns

`ListViewSettingsController`

## Methods

### cancelDrag() \{#canceldrag\}

```ts
cancelDrag(): void;
```

Defined in: [rx-model/src/entity-list/list-view-settings.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view-settings.ts#L71)

弹层关闭时丢弃尚未提交的拖拽。

#### Returns

`void`

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-model/src/entity-list/list-view-settings.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view-settings.ts#L60)

释放弹层与拖拽监听，取消尚未提交的拖拽。

#### Returns

`void`
