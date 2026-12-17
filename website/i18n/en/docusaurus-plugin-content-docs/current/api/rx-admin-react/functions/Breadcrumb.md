# Breadcrumb()

```ts
function Breadcrumb(): ReactElement<unknown, string | JSXElementConstructor<any>> | null;
```

Defined in: [rx-admin-react/src/layout/header.tsx:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/header.tsx#L91)

面包屑：当前页在菜单中的路径。

## Returns

\| `ReactElement`&lt;`unknown`, `string` \| `JSXElementConstructor`&lt;`any`&gt;&gt;
\| `null`

面包屑元素；偏好关闭、只有一级且要求隐藏、或没有匹配时为空。
