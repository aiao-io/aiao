---
id: ADMIN-US-270
title: 托管 Supabase 上线复验
status: Backlog
priority: Medium
epic: ADMIN-EPIC-004
created: 2026-11-30
updated: 2026-11-30
tags: [admin, collaboration, deployment, operations, supabase]
dependsOn: [ADMIN-US-217, ADMIN-US-220]
capabilities: []
---

# 用户故事：托管 Supabase 上线复验

## 作为/我想要/以便

**作为** Admin 模板的部署与运维负责人
**我想要** 第一次把协作服务部署到托管 Supabase 时，把只能在托管环境验证的事项按部署手册逐项复验并留下证据
**以便** 在本机预演栈上通过的发布、邮件、监控、回滚与备份流程在托管环境里同样成立，上线不靠推断

## 解锁条件

价值待证（根 [CONVENTIONS「价值待证」](../../../../requirements/CONVENTIONS.md#价值待证)）：产品还没有部署到任何托管 Supabase 项目，今天没有用户踩得到的症状。出现以下任一信号即可提请解锁：

- 决定把协作服务部署到托管 Supabase（staging 或 production）；
- 预演栈与托管环境的差异（[部署手册「与真实 Supabase 云的差异」](../../../deploy/README.md#9-与真实-supabase-云的差异)）造成一次验收分歧或线上故障。

## 背景

- 现状：[D-12](../../decisions.md#d-12验收环境用本地自托管-supabase) 把部署与真实邮件相关的验收放在本机的自托管 Supabase 预演栈上完成，[ADMIN-US-217](ADMIN-US-217-production-deployment-operations.md)、[ADMIN-US-220](ADMIN-US-220-supabase-only-deployment.md) 与 [ADMIN-US-201](ADMIN-US-201-supabase-email-otp-session.md) 的相关 AC 以预演栈的结果关闭。托管环境要做的事只列在[部署手册「上线前在真实环境要做的事」](../../../deploy/README.md#10-上线前在真实环境要做的事)，没有 AC 与状态。
- 与旧故事的关系：D-12 第 3 条定了上云不是 217、220、201 的关闭条件、不重开它们；本故事承载这次复验。217 的验收证据与 220 AC#3 的「托管平台的冷启动与 CPU 计量」指向本故事。本故事不承接旧验收，也不改判它们。

## 范围边界

### In Scope

- 托管项目的配置：非对称 JWT 签名密钥、access token 有效期、`db-max-rows`、真实 SMTP 与验证码模板、Realtime 私有频道的评估
- 发布流水线：手册八步接进 CI，发布记录与失败即停
- 迁移、密钥与环境变量在托管项目上的等价检查
- 真实邮箱与发件域名、部署地址上的三端协作验收、托管函数的冷启动与 CPU 计量、规模预算与定时审计归档
- 监控告警、回滚演练、备份与按时间点恢复

### Out of Scope

- 新的协作产品能力；本故事只复验 ADMIN-US-201～220 已定义的行为
- 多区域部署、自动扩缩容与计费
- 预演栈上已通过的 AC 的改判：托管环境里不成立的项登记为上线阻塞，在本故事内修复或另立故事

## 验收标准

| #   | 前置条件                                                  | 操作                                                                         | 预期结果                                                                                                                                                           | 状态 |
| --- | --------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 托管 Supabase 上已建 staging 与 production 两个项目       | 按部署手册第 10 节第 1 步配置两个项目并逐项核对                              | 非对称 JWT 签名密钥已启用，access token 有效期在 10～15 分钟，`db-max-rows` 不小于 500，真实 SMTP 与验证码模板已配置；Realtime「只允许私有频道」的评估结论写进手册 | ⬜   |
| 2   | CI 发布流水线已按手册的八步接好                           | 向 staging 与 production 各发布一次；再向 staging 发布一次并在任一步注入失败 | 先执行迁移，再发布函数与三端产物，每次发布有记录留在 CI 制品或发布系统里；注入失败的那次停在失败处，staging 仍是上一版本                                           | ⬜   |
| 3   | 干净的 staging 项目                                       | 连续执行两次产品迁移，导出产品结构                                           | 第二次不报错、不产生变更；导出的产品结构与仓库的结构快照一致                                                                                                       | ⬜   |
| 4   | staging 的三端产物与托管函数的密钥清单                    | 运行密钥扫描与环境变量核对的等价检查                                         | 零命中：前端产物与仓库不含服务端密钥，服务端密钥只在托管函数的密钥里                                                                                               | ⬜   |
| 5   | staging 已配置真实 SMTP 与发件域名                        | 用真实邮箱请求验证码并登录；另取一码，等它按配置的有效期过期后提交           | 真实邮箱收到验证码，发件域名的 SPF 与 DKIM 校验通过，登录成功；过期的验证码被拒绝，重新请求的可用                                                                  | ⬜   |
| 6   | staging 部署完成                                          | 对部署地址运行三端协作 e2e 与 RLS 验收                                       | 全部通过，结果与这次发布的标识关联                                                                                                                                 | ⬜   |
| 7   | staging 上的托管 Edge Function                            | 按 ADMIN-US-220 AC#3 的规模复测冷启动与 CPU 计量                             | 各档的 CPU 与内存都在托管限额之内，数据与预演栈的结果并列登记；超出限额的那一档登记为上线阻塞                                                                      | ⬜   |
| 8   | staging 上累积了 ADMIN-US-217 AC#6 规模的回执、审计与通知 | 执行普通命令并读取团队快照；开启定时审计归档并等它运行一次                   | 单次命令耗时与快照体积在 217 AC#6 的预算内；审计按策略归档后仍可逐页查询                                                                                           | ⬜   |
| 9   | staging 已接入监控服务与告警                              | 人为触发一次未处理错误；让健康检查失败一次再恢复                             | 错误进入监控，令牌、验证码与受邀邮箱都已脱敏；健康检查失败时告警发出，恢复后告警解除                                                                               | ⬜   |
| 10  | staging 上有两个连续的发布                                | 按回滚预案从新版本回滚                                                       | 函数与三端回到上一版本，共享数据与回滚前相同，回滚后继续写入成功                                                                                                   | ⬜   |
| 11  | staging 开着每日备份与按时间点恢复                        | 把备份恢复到一个新项目，再按一个时间点恢复一次                               | 两次恢复出的数据分别与备份时、所选时间点一致；恢复步骤与耗时写进手册                                                                                               | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：尚未开始。交付时按 AC 编号补复验命令与证据目录（与 `deploy/evidence/` 下的预演证据并列），各条的数字写进部署手册。

## 技术笔记

- AC#3 使用 `rxdb-admin-template:migration-schema-check` 验证仓库基线和 staging 两次迁移的结构导出。基线与操作命令登记在部署手册第 10 节第 3 步。 [部署手册](../../../deploy/README.md#10-上线前在真实环境要做的事)
- AC#6 使用 `rxdb-admin-template:e2e-hosted` 对照已上传的三端首页和命令入口的发布 ID，核对三端与 RLS 结果。
- AC#8 使用 `rxdb-admin-template:retention-check -- --staging <project-ref>`，以实际发布的健康检查、命令耗时、响应体积、定时作业和归档前后完整分页作为证据。
- 复验清单以部署手册第 10 节为准，两边的差异看第 9 节。手册增删条目时同步本故事的 AC，AC 编号只追加不重排。
- 预演栈上的命令是这里的蓝本：`migration-check`、`env-check`、`secrets-check`、`e2e-local`、`retention-check`、`monitor-drill`、`rollback-drill`（产品根 `project.json`）；托管环境没有对应命令的，写出等价的操作步骤并进手册。
- 托管函数部署即在线、没有预览（手册第 9 节）：AC#2 的失败演练里，函数之后到原子切换之前注入的失败要确认旧前端仍能用新函数，迁移与命令契约向后兼容。
- 定时审计归档在托管项目上用 pg_cron 配置（手册第 10 节第 7 步）。
- 不新增产品功能，不改协作包与迁移；修复托管环境暴露的问题时按问题所在另开 PR 并引用本故事。

## 实现文件

- `rxdb-admin-template/deploy/README.md` —— 第 9、10 节的复验结果与托管环境的操作步骤
- CI 发布流水线（新增）—— 按手册八步发布到 staging 与 production

## References

- [ADMIN-US-217 协作服务生产部署与运维闭环](ADMIN-US-217-production-deployment-operations.md)
- [ADMIN-US-220 协作服务只部署 Supabase 即可运行](ADMIN-US-220-supabase-only-deployment.md)
- [ADMIN-US-201 Supabase 邮箱验证码登录与会话恢复](ADMIN-US-201-supabase-email-otp-session.md)
- [D-12 验收环境用本地自托管 Supabase](../../decisions.md#d-12验收环境用本地自托管-supabase)
- [部署手册](../../../deploy/README.md)
- [ADMIN-EPIC-004](../../epics/ADMIN-EPIC-004.md)
