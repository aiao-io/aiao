# @aiao/rx-plugin-team-vue

[`@aiao/rx-plugin-team`](../rx-plugin-team/README.md) 的 Vue 绑定：`useTeamChannel(channel)` 订阅团队私有频道的状态——加入状态 `status`、在线会话 `presence`、最近一次变更通知 `lastChange` 与撤权事件 `lastRevocation`、本会话成员是否已被撤权 `revoked`，每个字段一个 ComputedRef。

三端同名同义：Angular（`Signal`）、React（渲染快照）、Vue（`ComputedRef`），只是容器形态不同。频道的加入与离开由应用控制（`channel.join()` / `channel.leave()`），绑定只订阅状态。

## 安装

```bash
pnpm add @aiao/rx-plugin-team @aiao/rx-plugin-team-vue
```

## 用法

```vue
<script lang="ts" setup>
const { presence } = useTeamChannel(channel);
</script>

<template>
  <Avatar v-for="member in presence" :key="member.sessionId" :record="member.recordId" :user="member.userId" />
</template>
```
