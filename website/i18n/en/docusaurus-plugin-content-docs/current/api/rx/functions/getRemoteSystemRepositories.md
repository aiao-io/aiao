# getRemoteSystemRepositories()

```ts
function getRemoteSystemRepositories(
  rx,
  until?
): Promise<{
  adapter: RemoteAiaoRxAdapter;
  branchRepository: RemoteAiaoRxBranchRepository;
  changeRepository: RemoteAiaoRxChangeRepository;
}>;
```

Defined in: [rx/src/system/system-repositories.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system-repositories.ts#L127)

取远端适配器上的系统表仓库。

## Parameters

| Parameter | Type                                  | Description                                                                                            |
| --------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | AiaoRx 实例                                                                                            |
| `until?`  | `Observable`&lt;`unknown`&gt;         | 可选：发出时放弃等待并抛 [AiaoRxError](/api/rx/classes/AiaoRxError.md)（例如调用方的连接纪元已经结束） |

## Returns

`Promise`&lt;\{
`adapter`: [`RemoteAiaoRxAdapter`](/api/rx/type-aliases/RemoteAiaoRxAdapter.md);
`branchRepository`: [`RemoteAiaoRxBranchRepository`](/api/rx/interfaces/RemoteAiaoRxBranchRepository.md);
`changeRepository`: [`RemoteAiaoRxChangeRepository`](/api/rx/interfaces/RemoteAiaoRxChangeRepository.md);
\}&gt;
