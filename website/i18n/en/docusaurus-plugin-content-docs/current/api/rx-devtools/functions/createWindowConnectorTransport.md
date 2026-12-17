# createWindowConnectorTransport()

```ts
function createWindowConnectorTransport(): DevToolsConnectorTransport;
```

Defined in: [rx-devtools/src/connector-transport.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-transport.ts#L72)

浏览器实现：window 总线 + MessageChannel 私有端口。

## Returns

[`DevToolsConnectorTransport`](/api/rx-devtools/interfaces/DevToolsConnectorTransport.md)

现有 connector 行为的传输层。
