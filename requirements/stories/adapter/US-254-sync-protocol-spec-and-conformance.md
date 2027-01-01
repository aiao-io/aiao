---
id: US-254
title: 同步协议写成规范，配一套远端适配器都要过的用例
status: Backlog
priority: Low
epic: epic-020-sync-reliability
created: 2026-12-31
updated: 2026-12-31
tags: [adapter, sync, protocol, conformance, supabase]
---

# 用户故事：同步协议有规范，有用例

## 作为/我想要/以便

**作为** 想把 AiaoRX 接到自己后端的开发者，以及维护同步插件的人
**我想要** 一份写明远端必须做到什么的规范，和一套能直接跑的用例
**以便** 不用读 Supabase 的 SQL 去猜协议；测试里用的远端替身也不会悄悄与真的后端不一样

## 今天的症状

1. **协议只写在代码里。** 远端要做到什么，散在 [`AiaoRxAdapterRemoteBase`](../../../packages/rx/src/rx-adapter.ts) 的注释、[Supabase 文档](../../../website/docs/adapters/supabase.md)与服务端 SQL 里。[HTTP 协议文档](../../../website/docs/adapters/http-protocol.md)只覆盖在线浏览（QueryCache），不含完整同步。
2. **替身各写各的。** 同步用例里的远端替身有好几份，例如 [`recording-remote.ts`](../../../packages/rx-adapter-electron/src/__tests__/recording-remote.ts) 与 [`scripted-remote-fixture.ts`](../../../packages/rx-adapter-pglite/src/__tests__/scripted-remote-fixture.ts)，没有一处核对它们与真的 Supabase 行为相同。**推断**：替身比真后端宽松的地方，用例会照样变绿。
3. **完整同步只有 Supabase。** 要不要做第二个后端，现在没有判断的依据：不知道哪些是协议，哪些是 Supabase 的做法。

## 范围边界

### In Scope

- 一份与后端无关的同步协议规范
- 一套远端适配器用例，对真的 Supabase 跑，也对测试替身跑
- 重复的替身合成一份，由同一套用例保证它像真的

### Out of Scope

- 第二个支持完整同步的后端：规范与用例做完之后再由 owner 决定，见[最后一节](#做完之后要决定的)
- 改协议或改服务端 SQL；规范照现状写，发现的缺陷另开故事
- 让 HTTP 适配器支持完整同步
- 新增适配器抽象或基类

## 验收标准

| #   | 前置条件                   | 操作                                                             | 预期结果                                                                                                                                                                     | 状态 |
| --- | -------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 协议规范                   | 对照同步插件实际调用的每个远端方法                               | 逐个写明：拉取进度与顺序、一次推送是一个事务、逐条回执与被拒的含义、重推怎么认出来、时间格式、分支、远端身份、按授权分区、能力开关、错误码；每条标必须、可选或 Supabase 特有 | ⬜   |
| 2   | 用例套件，真的 Supabase    | 在 CI 的真实栈上跑                                               | 全部通过；每条用例写明对应规范的哪一条                                                                                                                                       | ⬜   |
| 3   | 用例套件，合并后的测试替身 | 跑同一套                                                         | 全部通过；原来各自的替身删掉，用到它们的同步用例仍全绿                                                                                                                       | ⬜   |
| 4   | 替身或适配器的副本         | 逐个改坏：重推写第二遍、回执少一条、子记录排在父记录前、进度跳号 | 每一种都让套件变红，并指出违反哪一条                                                                                                                                         | ⬜   |
| 5   | 只支持部分能力的远端       | 声明不支持之后跑套件                                             | 对应用例显式跳过并列出；没声明却做不到的算失败                                                                                                                               | ⬜   |
| 6   | 第三方开发者               | 只看规范与套件的说明，写一个内存远端                             | 不读 Supabase 代码就能跑通；套件从 `@aiao/rx-test` 引入，导出有 TSDoc                                                                                                        | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 做完之后要决定的

要不要做第二个支持完整同步的后端，以及做哪一个。[LiveStore 调研](../../livestore-research.md)把「统一同步后端契约」的触发条件定为出现第二个后端；本故事不新增抽象，只把已有的协议写下来、把替身对齐，不提前触发那一条。

## 技术笔记

- 排在 [US-346](../collaboration/US-346-pending-conflicts-manual-resolution.md) 与 [US-250](./US-250-server-written-change-log.md) 阶段 D 之后：两者都会改变推拉的约定，先写规范要写两遍。
- 错误码与逐条回执的现行语义以 [US-218](./US-218-supabase-rls-push-integrity.md)、US-250 的结论为准。

## 实现文件

- `packages/rx-test/src/` — 远端适配器套件与测试替身
- `packages/rx-adapter-supabase/` — 接入套件
- `packages/rx-adapter-electron/src/__tests__/`、`packages/rx-adapter-pglite/src/__tests__/` — 换用合并后的替身
- `website/docs/adapters/` — 协议规范

## References

- [US-213 HTTP 适配器 wire 级集成测试](./US-213-http-wire-integration-test.md)：同样的思路，对象是在线浏览协议
- [LiveStore 调研](../../livestore-research.md)
