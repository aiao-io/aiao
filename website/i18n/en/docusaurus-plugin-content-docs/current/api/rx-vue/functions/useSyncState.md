# useSyncState()

```ts
function useSyncState(): SyncStateResource;
```

Defined in: [rx-vue/src/use-sync-state.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-sync-state.ts#L69)

读取当前数据库的同步状态。

## Returns

[`SyncStateResource`](/api/rx-vue/interfaces/SyncStateResource.md)

见 [SyncStateResource](/api/rx-vue/interfaces/SyncStateResource.md)

## Throws

没有 provider、数据库尚未就绪时各抛一条不同的文案；异步 source 创建失败时
原样抛出创建异常（与 `useAiaoRx` 同语义）

## Example

```vue
<script lang="ts" setup>
import { useSyncState } from '@aiao/rx-vue';

const sync = useSyncState();
</script>

<template>
  <span v-if="!sync.online.value">离线 · 待推 {{ sync.pendingCount }} 条</span>
</template>
```

## Remarks

**必须在 setup 中调用** —— 它经 `useAiaoRx()` 取库（`inject` 只在 setup 期可用），
订阅随当前作用域销毁自动退订。

数据库取不到时**抛错而不是**返回一份「一切正常」的默认值：那会把「面板没接上」
伪装成「没有待推变更」，恰好是最需要出声的时候不出声。

上游是 `BehaviorSubject` 支撑的流，订阅当场就会覆盖初值，因此这里给的
`snapshot` 初值实际上观察不到 —— 它仍取自同一份快照，不引入第二个初值口径。

`provideAiaoRx()` 收调用方持有的 `Ref` 时，换成另一个已就绪的库会当场退掉旧库的订阅、
从新库的快照起步并跟随它（与 React 随 provider 重新取 hub 同语义）；`Ref` 暂时变成
`undefined` 时保持上一个库的状态，直到下一个库就绪。
