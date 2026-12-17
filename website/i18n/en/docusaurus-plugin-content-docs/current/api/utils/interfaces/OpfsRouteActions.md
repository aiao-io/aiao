# OpfsRouteActions

Defined in: [utils/src/@browser/opfs-route-sync.ts:2](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/opfs-route-sync.ts#L2)

[OpfsRouteSync.sync](/api/utils/classes/OpfsRouteSync.md#sync) 需要的两个副作用回调。

## Properties

### init \{#init\}

```ts
init: path => Promise<void>;
```

Defined in: [utils/src/@browser/opfs-route-sync.ts:4](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/opfs-route-sync.ts#L4)

首次同步时调用，负责把浏览器打开到 `path`。抛错则本轮同步失败，下次 `sync` 会重试初始化。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `path`    | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### navigateTo \{#navigateto\}

```ts
navigateTo: path => Promise<void>;
```

Defined in: [utils/src/@browser/opfs-route-sync.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/opfs-route-sync.ts#L6)

已初始化后目标路径与当前路径不同才调用。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `path`    | `string` |

#### Returns

`Promise`&lt;`void`&gt;
