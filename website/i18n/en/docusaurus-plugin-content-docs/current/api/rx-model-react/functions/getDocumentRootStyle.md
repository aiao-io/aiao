# getDocumentRootStyle()

```ts
function getDocumentRootStyle(): Pick<CSSStyleDeclaration, 'getPropertyValue'> | undefined;
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-theme.d.ts:32

获取文档根元素的计算样式

## Returns

`Pick`&lt;`CSSStyleDeclaration`, `"getPropertyValue"`&gt; \| `undefined`

文档根元素计算样式；非浏览器环境（无 document）时返回 undefined
