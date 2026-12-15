/**
 * rx-plugin-replay-vue - Vue 会话回放组件
 *
 * 提供 {@link Replayer}，把 `@aiao/rx-plugin-replay` 的 `mountReplayer` 包成 props / emits / `expose` 的组件。
 * 与 Angular `ao-replayer`、React `Replayer` 同一组输入 / 输出 / 命令（contracts/replayer-component.md §3）。
 *
 * @packageDocumentation
 */

// 只再导出组件事件类型与恢复提示文案，其余 core 成员从 `@aiao/rx-plugin-replay`（peer）直接 import
export { replayRestoreHint, type ReplayerCommitRestoreEvent } from '@aiao/rx-plugin-replay';
export { Replayer, type ReplayerRef } from './replayer.js';
