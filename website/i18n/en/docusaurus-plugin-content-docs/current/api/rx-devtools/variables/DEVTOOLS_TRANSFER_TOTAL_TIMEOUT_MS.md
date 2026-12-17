# DEVTOOLS_TRANSFER_TOTAL_TIMEOUT_MS

```ts
const DEVTOOLS_TRANSFER_TOTAL_TIMEOUT_MS: 600000;
```

Defined in: [rx-devtools/src/v2/constants.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/constants.ts#L78)

transfer 的总时长上限，单位毫秒；从 START 通过 guard 起算。

## Remarks

10 分钟在 1 GiB 上限下等价于要求约 1.7 MiB/s 的最低吞吐，本地 IPC / Port 远高于此。
流式传输不适用 15 秒端到端时限——那个值在 1 GiB 上限下必然误杀。
