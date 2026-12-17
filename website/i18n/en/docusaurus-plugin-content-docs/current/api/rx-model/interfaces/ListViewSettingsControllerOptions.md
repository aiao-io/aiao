# ListViewSettingsControllerOptions

Defined in: [rx-model/src/entity-list/list-view-settings.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view-settings.ts#L6)

列表配置交互控制器使用的字段顺序与重排回调。

## Properties

### fields \{#fields\}

```ts
fields: () => readonly string[];
```

Defined in: [rx-model/src/entity-list/list-view-settings.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view-settings.ts#L8)

当前字段序列，顺序与面板中的字段行一致。

#### Returns

readonly `string`[]

---

### onReorder \{#onreorder\}

```ts
onReorder: (fields) => void;
```

Defined in: [rx-model/src/entity-list/list-view-settings.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view-settings.ts#L10)

提交字段的新顺序。

#### Parameters

| Parameter | Type       |
| --------- | ---------- |
| `fields`  | `string`[] |

#### Returns

`void`

---

### positionPopover? \{#positionpopover\}

```ts
positionPopover?: boolean;
```

Defined in: [rx-model/src/entity-list/list-view-settings.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view-settings.ts#L12)

定位由外部弹层接管时，关闭内部的 DOM 弹层监听。
