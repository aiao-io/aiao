---
id: US-608
title: 补齐工作树与提交历史的发布门禁证据
status: Backlog
priority: Medium
epic: epic-006-working-tree-commits
created: 2026-12-31
updated: 2026-12-31
tags: [release-gate, encryption, performance, api-surface, working-tree]
---

# 用户故事：补齐工作树与提交历史的发布门禁证据

## 作为/我想要/以便

**作为** 决定这项能力能不能算稳定的维护者
**我想要** 三条「不满足」的发布门禁要么有证据，要么把写错的条文改对
**以便** epic-006 是因为做完而关闭，不会因为条文做不到一直开着

## 现状

[门禁现状](../../epics/epic-006-working-tree-commits.md#门禁现状)里三条不满足：

- **门禁 6（加密）**：没有发现泄漏，但也没有扫过。[`scanForPlaintext()`](../../../packages/rx-adapter-encrypted/src/test-helpers.ts) 没有工作树的用例调用，两份单测的文件头却写着由它负责。
- **门禁 7（绝对性能）**：从没有评估过。CI 固定带 `--no-gate`，没有入口传 `--release`，没有指定固定的性能机，[`evaluateAbsoluteGate`](../../../benchmarks/node/working-tree/working-tree.bench.ts) 没有单测。
- **门禁 8（命名）**：条文要求插件包的导出也用 `Commit*` / `WorkingTree*` 前缀，主入口 237 个导出里 136 个不符，都已经发布。

## 范围边界

### In Scope

- 门禁 6 的真实扫描
- 门禁 8 改条文，并让检查脚本按新条文执行
- 门禁 7：owner 指定机器就补齐；不指定就移出关闭条件，改成发布前可选的一次测量

### Out of Scope

- 门禁 1：等下一次迁移发布时的真实升级记录
- 门禁 2、10 剩下的一处：拉来的内容切换分支后带过去，改不改由 owner 定
- 给已发布的导出改名

## 验收标准

| #   | 前置条件                                                  | 操作                                                               | 预期结果                                                                                     | 状态 |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ---- |
| 1   | 真的加密后端，加密字段里写入明文哨兵                      | 提交、留着未提交修改、恢复、物化分支后，导出全部系统表与数据库文件 | 哨兵一次都不出现；SQLite 系与 PGlite 都跑                                                    | ⬜   |
| 2   | AC#1 的用例                                               | 故意让一处写入明文                                                 | 用例变红，说得出在哪张表、哪一列                                                             | ⬜   |
| 3   | `commit-encryption.spec.ts` 与 `entry-encryption.spec.ts` | 阅读文件头                                                         | 说法与实际一致，指向 AC#1 的用例                                                             | ⬜   |
| 4   | 门禁 8 的条文                                             | owner 确认后改写                                                   | 正向前缀只管核心包，例外逐名登记并写原因；插件包只适用「不复活旧导出」与「不与草稿缓存重名」 | ⬜   |
| 5   | API 检查脚本                                              | 给核心包加一个没有前缀、也没登记的提交相关导出                     | 检查变红；现有的几个例外都已登记                                                             | ⬜   |
| 6   | owner 指定了固定性能机                                    | 用传 `--release` 的入口跑一次                                      | 绝对预算逐项有结论并归档；机器不匹配时拒绝给出通过；`evaluateAbsoluteGate` 有单测            | ⬜   |
| 7   | owner 决定不指定机器                                      | 改门禁 7 的条文                                                    | 关闭条件只留普通 CI 的相对回归，绝对测量写成发布前可选；AC#6 改为候选                        | ⬜   |
| 8   | 上面各条完成                                              | 更新门禁现状表与路线图                                             | 三条都有新结论；路线图「还缺的证据」一节只剩仍要 owner 定的                                  | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。AC#6 与 AC#7 按 owner 的决定二选一。

## 技术笔记

- 扫描要看数据库文件与导出的行两处：只看行会漏掉空闲页里的旧内容。空闲页里若有明文，先分清是加密之前留下的还是提交写进去的。
- 发现真的泄漏时按缺陷处理，先修再补门禁，不在本故事里改条文绕过。

## 实现文件

- `packages/rx-adapter-encrypted/`、`packages/rx-plugin-working-tree/src/__tests__/` — 扫描用例
- `scripts/audit/` — API 检查
- `benchmarks/node/working-tree/` — 绝对性能入口
- `requirements/epics/epic-006-working-tree-commits.md`、`requirements/roadmap.md`

## References

- [epic-006 发布门禁](../../epics/epic-006-working-tree-commits.md#门禁现状)
- [US-306 工作树与提交操作](../collaboration/US-306-working-tree-commits.md)
