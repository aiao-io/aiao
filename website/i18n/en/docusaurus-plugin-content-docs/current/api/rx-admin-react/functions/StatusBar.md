# StatusBar()

```ts
function StatusBar(props): ReactElement<unknown, string | JSXElementConstructor<any>> | null;
```

Defined in: [rx-admin-react/src/layout/status-bar.tsx:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/status-bar.tsx#L24)

底部状态栏：位于页脚之下、贴住窗口底边，左右各一个扩展位，装必须常驻可见的位置与状态信息。

## Parameters

| Parameter | Type                                                                 | Description  |
| --------- | -------------------------------------------------------------------- | ------------ |
| `props`   | [`StatusBarProps`](/api/rx-admin-react/interfaces/StatusBarProps.md) | 左右扩展位。 |

## Returns

\| `ReactElement`&lt;`unknown`, `string` \| `JSXElementConstructor`&lt;`any`&gt;&gt;
\| `null`

状态栏元素；两侧都没有内容时为空。

## Remarks

两侧都没有内容时不渲染，不占高度；有内容时在所有布局模式、内容最大化与窄屏下都显示，不随页脚隐藏。
它是带本地化名称的 `region` 地标。窄屏放不下时单行收起：右侧先收缩，不换行、不出现横向滚动条。
