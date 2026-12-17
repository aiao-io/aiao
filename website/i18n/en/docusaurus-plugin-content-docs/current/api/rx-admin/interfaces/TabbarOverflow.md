# TabbarOverflow

Defined in: [rx-admin/src/tabs/tabbar-overflow.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabbar-overflow.ts#L10)

[bindTabbarOverflow](/api/rx-admin/functions/bindTabbarOverflow.md) 的句柄。

## Properties

### dispose \{#dispose\}

```ts
readonly dispose: () => void;
```

Defined in: [rx-admin/src/tabs/tabbar-overflow.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabbar-overflow.ts#L18)

解绑侦听器与观察器，可重复调用。

#### Returns

`void`

---

### reveal \{#reveal\}

```ts
readonly reveal: (key) => void;
```

Defined in: [rx-admin/src/tabs/tabbar-overflow.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabbar-overflow.ts#L16)

把页签滚到完整可见处。页签不存在、渲染还没跟上存储时什么也不做。
点「更多页签」里的条目时调用：被点的页签可能正是当前页签（用户手动把它滚出了视口），此时切换页面不会有任何变化，只能靠它滚回来。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `key`     | `string` | 页签键。    |

#### Returns

`void`
