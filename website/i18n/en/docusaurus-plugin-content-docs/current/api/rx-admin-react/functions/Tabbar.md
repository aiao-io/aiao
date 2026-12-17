# Tabbar()

```ts
function Tabbar(): ReactElement<unknown, string | JSXElementConstructor<any>> | null;
```

Defined in: [rx-admin-react/src/tabbar/tabbar.tsx:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/tabbar/tabbar.tsx#L59)

页签栏：多页签、固定、拖拽 / 键盘排序、右键菜单、中键关闭、滚轮横向滚动；
切换页面时自动滚到当前页签，放不下的页签收进最后的「更多页签」菜单。

## Returns

\| `ReactElement`&lt;`unknown`, `string` \| `JSXElementConstructor`&lt;`any`&gt;&gt;
\| `null`

页签栏元素；偏好关闭或还没有页签时为空。
