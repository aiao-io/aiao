# getLocalSystemRepositories()

```ts
function getLocalSystemRepositories(
  rx,
  until?
): Promise<{
  adapter: LocalAiaoRxAdapter;
  branchRepository: LocalAiaoRxBranchRepository;
  changeRepository: LocalAiaoRxChangeRepository;
}>;
```

Defined in: [rx/src/system/system-repositories.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system-repositories.ts#L114)

取本地适配器上的系统表仓库。

## Parameters

| Parameter | Type                                  | Description                                                                                            |
| --------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | AiaoRx 实例                                                                                            |
| `until?`  | `Observable`&lt;`unknown`&gt;         | 可选：发出时放弃等待并抛 [AiaoRxError](/api/rx/classes/AiaoRxError.md)（例如调用方的连接纪元已经结束） |

## Returns

`Promise`&lt;\{
`adapter`: [`LocalAiaoRxAdapter`](/api/rx/type-aliases/LocalAiaoRxAdapter.md);
`branchRepository`: [`LocalAiaoRxBranchRepository`](/api/rx/interfaces/LocalAiaoRxBranchRepository.md);
`changeRepository`: [`LocalAiaoRxChangeRepository`](/api/rx/interfaces/LocalAiaoRxChangeRepository.md);
\}&gt;
