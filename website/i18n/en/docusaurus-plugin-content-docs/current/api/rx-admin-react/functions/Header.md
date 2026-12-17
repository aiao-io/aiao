# Header()

```ts
function Header(props): ReactElement<unknown, string | JSXElementConstructor<any>> | null;
```

Defined in: [rx-admin-react/src/layout/header.tsx:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/header.tsx#L156)

顶栏：菜单开关、品牌（顶栏布局时）、水平菜单、面包屑与部件。

## Parameters

| Parameter | Type                                                           | Description    |
| --------- | -------------------------------------------------------------- | -------------- |
| `props`   | [`HeaderProps`](/api/rx-admin-react/interfaces/HeaderProps.md) | 菜单与扩展槽。 |

## Returns

\| `ReactElement`&lt;`unknown`, `string` \| `JSXElementConstructor`&lt;`any`&gt;&gt;
\| `null`

顶栏元素；内容最大化时为空。
