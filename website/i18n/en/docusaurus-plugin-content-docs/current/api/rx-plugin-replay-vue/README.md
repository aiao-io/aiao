# rx-plugin-replay-vue

[`@aiao/rx-plugin-replay`](/api/rx-plugin-replay/README.md) 的 Vue 集成层。提供 `Replayer` 组件，把核心包的 `mountReplayer` 包成 props / emits / `expose` 命令。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-plugin-replay @aiao/rx-plugin-replay-vue vue rxjs
```

## 用法

```vue
<script lang="ts" setup>
import type { ReplayManager } from '@aiao/rx-plugin-replay';
import {
  Replayer,
  replayRestoreHint,
  type ReplayerCommitRestoreEvent,
  type ReplayerRef
} from '@aiao/rx-plugin-replay-vue';
import { ref, useTemplateRef } from 'vue';

defineProps<{ replay: ReplayManager; sessionId: string }>();

const replayer = useTemplateRef<ReplayerRef>('replayer');
const time = ref(0);
const hint = ref<string | null>(null);

function onRestore({ result }: ReplayerCommitRestoreEvent): void {
  if (result.ok) hint.value = null;
  else hint.value = result.reason === 'error' ? result.error.message : replayRestoreHint(result.reason);
}
</script>

<template>
  <Replayer
    :initial-time="0"
    :replay="replay"
    :session-id="sessionId"
    @commit-restore="onRestore"
    @time-change="time = $event"
    ref="replayer"
  />
  <button @click="replayer?.play()" type="button">播放</button>
  <button @click="replayer?.pause()" type="button">暂停</button>
  <p>{{ time }} ms</p>
  <p v-if="hint" role="alert">{{ hint }}</p>
</template>
```

`replay` 传 `db.replay`。录制插件要先装进连接纪元（`db.use(aiaoRxPluginReplay, …)` 之后 `await db.connect()`），否则组件加载会话时拿到 `not_installed`。

| 成员                              | 说明                                                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `replay`（必填）                  | `ReplayManager`；换成别的门面会重新加载                                                                             |
| `sessionId`（必填）               | 要回放的会话                                                                                                        |
| `initialTime`                     | 加载完成后落到的时刻（相对会话起点的 ms，默认 0）；之后再改等价于 `seek()`                                          |
| `time-change`                     | 播放 / 拖动时间轴时发出当前时刻（ms）                                                                               |
| `commit-restore`                  | 点 commit 标记恢复工作树后的结果，被拒绝时用 `replayRestoreHint(reason)` 取提示；`reason` 为 `'error'` 时看 `error` |
| `play()` / `pause()` / `seek(ms)` | 经模板 `ref`（`ReplayerRef`）调用；加载完成前调用是空操作（`seek` 会记下目标时刻）                                  |

组件卸载时自动释放回放器。rrweb 回放端在组件首次加载会话时才按需 `import('rrweb')`。

三框架同功能对称：Angular 用 `ao-replayer`（[`@aiao/rx-plugin-replay-angular`](/api/rx-plugin-replay-angular/README.md)），React 用 `Replayer`（[`@aiao/rx-plugin-replay-react`](/api/rx-plugin-replay-react/README.md)）。

## 文档

- 仓库主页：[https://github.com/aiao-io/aiao](https://github.com/aiao-io/aiao)
- 插件指南见项目文档站

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)

rx-plugin-replay-vue - Vue 会话回放组件

提供 [Replayer](/api/rx-plugin-replay-vue/variables/Replayer.md)，把 `@aiao/rx-plugin-replay` 的 `mountReplayer` 包成 props / emits / `expose` 的组件。
与 Angular `ao-replayer`、React `Replayer` 同一组输入 / 输出 / 命令（contracts/replayer-component.md §3）。

## Interfaces

| Interface                                                                                        | Description                                                                  |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| [ReplayerCommitRestoreEvent](/api/rx-plugin-replay-vue/interfaces/ReplayerCommitRestoreEvent.md) | 点 commit 标记恢复的结果；`restoreToCommit()` 抛错时 `reason` 为 `'error'`。 |

## Type Aliases

| Type Alias                                                           | Description                                                                            |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [ReplayerRef](/api/rx-plugin-replay-vue/type-aliases/ReplayerRef.md) | 经模板 `ref` 拿到的命令（`expose`）；加载完成前调用是空操作（`seek` 会记下目标时刻）。 |

## Variables

| Variable                                                                      | Description                                                                                                              |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [Replayer](/api/rx-plugin-replay-vue/variables/Replayer.md)                   | 会话回放组件：在根 `div` 上挂核心的 `mountReplayer`，props 变化走 `update()`，卸载前 `destroy()`。                       |
| [replayRestoreHint](/api/rx-plugin-replay-vue/variables/replayRestoreHint.md) | `restoreToCommit()` 被拒时给用户看的一句英文提示（`git show 2e820521:specs/005-us-909-session-replay/research.md` D8）。 |
