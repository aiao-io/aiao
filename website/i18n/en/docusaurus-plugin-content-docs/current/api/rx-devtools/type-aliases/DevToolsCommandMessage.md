# DevToolsCommandMessage

```ts
type DevToolsCommandMessage =
  | HandshakeAckMessage
  | DevToolsDisconnectMessage
  | DisconnectAiaoRxMessage
  | ClearMessage
  | PingMessage
  | InspectDbMessage
  | QueryEntityMessage
  | GetBranchesMessage
  | SwitchBranchMessage
  | CreateBranchMessage
  | DeleteBranchMessage;
```

Defined in: [rx-devtools/src/types.ts:425](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L425)

所有允许进入页面命令处理器的消息。
