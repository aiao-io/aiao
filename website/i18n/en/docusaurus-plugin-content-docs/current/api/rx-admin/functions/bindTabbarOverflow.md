# bindTabbarOverflow()

```ts
function bindTabbarOverflow(list, tabs, onHiddenChange): TabbarOverflow;
```

Defined in: [rx-admin/src/tabs/tabbar-overflow.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabbar-overflow.ts#L52)

处理页签栏的横向溢出：报告没有完整显示的页签，并让当前页签始终滚进视口。

## Parameters

| Parameter        | Type                                              | Description                                            |
| ---------------- | ------------------------------------------------- | ------------------------------------------------------ |
| `list`           | `HTMLUListElement`                                | 直接包含 `.admin-tab` 的横向滚动列表，顺序与存储一致。 |
| `tabs`           | [`TabsStore`](/api/rx-admin/classes/TabsStore.md) | 页签存储。                                             |
| `onHiddenChange` | (`keys`) => `void`                                | 没有完整显示的页签键变化时的回调。                     |

## Returns

[`TabbarOverflow`](/api/rx-admin/interfaces/TabbarOverflow.md)

句柄，见 [TabbarOverflow](/api/rx-admin/interfaces/TabbarOverflow.md)。

## Remarks

- 当前页签变了（切换页面、打开新页签）、列表自身尺寸变了（窗口、侧栏、偏好面板、「更多页签」按钮出现），
  就把当前页签滚到完整可见处；当前页签没变时不动，用户用滚轮滚出的位置不会被拉回。
- 滚动、尺寸变化、页签增删与改名后重新计算被视口裁掉的页签（部分露出也算），按页签顺序给出键；
  结果变了才调用 `onHiddenChange`，绑定时必调用一次，使用方的旧状态因此总会被清掉。
- 页签与存储按下标对应，`.admin-tab` 的数量与存储不一致（渲染还没跟上）时不计算，等下一次变化。
- 当前页签用 `data-active="true"` 标记，列表必须是真实的横向滚动容器。
