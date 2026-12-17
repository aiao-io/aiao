# DevToolsV2Message

```ts
type DevToolsV2Message = { [TType in DevToolsV2MessageType]: DevToolsV2Envelope<TType> }[DevToolsV2MessageType];
```

Defined in: [rx-devtools/src/v2/wire.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L209)

全部 v2 消息的判别联合。
