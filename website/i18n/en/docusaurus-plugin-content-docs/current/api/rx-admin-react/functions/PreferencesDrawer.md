# PreferencesDrawer()

```ts
function PreferencesDrawer(): ReactElement<unknown, string | JSXElementConstructor<any>> | null;
```

Defined in: [rx-admin-react/src/preferences/preferences-drawer.tsx:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/preferences/preferences-drawer.tsx#L129)

偏好面板：由 schema 驱动的五个页签，页脚提供重置 / 复制 / 导入配置。

## Returns

\| `ReactElement`&lt;`unknown`, `string` \| `JSXElementConstructor`&lt;`any`&gt;&gt;
\| `null`

面板元素；桌面端关闭时为空。

## Remarks

桌面端宽度下停靠在右侧，占据一列、界面随之变窄，这样调整顶栏部件等设置时能实时看到页面上的变化；
移动端宽度下仍是覆盖在页面上的原生模态抽屉。所在页签、导入状态在关闭再打开、以及跨过断点切换呈现方式时保留。
