---
id: ADMIN-US-270
title: 上线复验：在本地预演栈上核对配置、发布、邮件、监控、回滚与备份
status: Done
priority: Medium
epic: ADMIN-EPIC-004
created: 2026-11-30
updated: 2026-12-31
tags: [admin, collaboration, deployment, operations, supabase]
dependsOn: [ADMIN-US-217, ADMIN-US-220]
capabilities: []
---

# 用户故事：上线复验：在本地预演栈上核对配置、发布、邮件、监控、回滚与备份

## 作为/我想要/以便

**作为** Admin 模板的部署与运维负责人
**我想要** 把部署手册里上线前要复验的事项，凡是本地自托管预演栈能验证的，都在 CI 的全新预演栈上自动跑一遍并留下证据
**以便** 发布、邮件、监控、回滚与备份的流程有可复跑的证据，真正上云时只剩托管环境才有的那几项按清单做

## 背景

- 改写依据：[D-39](../../decisions.md#d-39上线复验改为在本地预演栈上验证admin-us-270)。本故事原要求在托管 Supabase 的 staging 与 production 两个项目上复验（价值待证，决定上云时解锁）；2026-12-13 产品负责人定为「改为本地验证成功即可」。AC 编号不变，每一条改为预演栈上能验证的版本；对应关系照 [D-12](../../decisions.md#d-12验收环境用本地自托管-supabase) 第 2 条：「staging」是预演栈上按发布流水线发布出去的版本，邮箱是预演栈的收件服务，监控是预演栈的错误收集器。
- 运行环境：`.github/workflows/admin-deploy-acceptance.yml` 在 GitHub Actions 的全新机器上从零起预演栈（`deploy/local/`），按顺序跑九步：迁移核对、发布与失败演练、密钥与配置核对、验证码邮件、三端协作 e2e 与 RLS、规模与归档、监控演练、回滚演练、备份演练。AC#7 的资源基准在平台仓库的基准工作流里跑，见 AC 表下的接替注记。部署层与演练会替换在线的发布、清空数据卷，不在开发机上跑。
- 只有托管环境才有的事项不在本故事里，留在[部署手册](../../../deploy/README.md#10-上线前在真实环境要做的事)第 10 节作上线清单：真实 SMTP 与发件域名的 SPF、DKIM，控制台的签名密钥迁移与轮换，托管函数的冷启动与 CPU 计量，平台的每日备份与按时间点恢复，监控服务的告警，pg_cron 的定时作业，Supavisor、TLS 与静态托管。两边的差异见手册第 9 节。
- 与旧故事的关系：[ADMIN-US-217](ADMIN-US-217-production-deployment-operations.md)、[ADMIN-US-220](ADMIN-US-220-supabase-only-deployment.md) 与 [ADMIN-US-201](ADMIN-US-201-supabase-email-otp-session.md) 的相关 AC 已按 D-12 以预演栈的结果关闭，本故事不重开、不改判它们；本故事补上它们没有核对的配置项、跳过即失败的口径、发布标识的关联与备份恢复。

## 范围边界

### In Scope

- 预演栈上的配置核对：非对称签名密钥、access token 有效期、`db-max-rows`、发信与验证码模板；Realtime「只允许私有频道」的评估写进手册
- 发布流水线与失败演练、迁移两次与结构快照、密钥扫描
- 验证码邮件、对部署地址的三端协作 e2e 与 RLS、函数的资源用量、规模预算与审计归档
- 监控演练、回滚演练、整库备份与恢复
- 部署验收工作流成为常设的复验入口，证据目录整个作为 CI 制品上传

### Out of Scope

- 新的协作产品能力；本故事只复验 ADMIN-US-201～220 已定义的行为
- 托管环境才有的事项（见背景第 3 条），多区域部署、自动扩缩容与计费
- 预演栈上已通过的 AC 的改判

## 验收标准

| #   | 前置条件                                                  | 操作                                                                                                          | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                  | 状态 |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | CI 在全新的本地预演栈上按手册八步完成一次发布             | 运行 `env-check` 的配置核对                                                                                   | 不带 apikey 读得到 JWKS，里面只有非对称公钥，没有私钥分量与对称密钥；所有者登录拿到的 access token 以 ES256 签发，kid 在 JWKS 里，签发方是预演栈的 Auth，有效期在 10～15 分钟；用共享密钥另签的 HS256 令牌提交命令被拒（401），同一请求带真实令牌通过身份校验；PostgREST 的 `db-max-rows` 不小于 500；GoTrue 经 SMTP 发信、验证码模板已配置、不自动确认邮箱；Realtime「只允许私有频道」的评估结论写进手册 | ✅   |
| 2   | 同 AC#1                                                   | 按手册八步发布；以这次发布为线上运行失败演练，第 1～8 步与第 8 步切换之后各注入一次失败；回滚演练里再发布一次 | 每次发布先安装平台 SQL 与产品迁移，再部署函数，最后发布并切换三端与用户端产物；每次发布与每次失败都在发布记录里留一行，随 CI 制品留存；注入失败的每一次都停在该步、之后的步骤跳过、补偿成功，`current` 链接与函数健康检查仍是上一版本                                                                                                                                                                     | ✅   |
| 3   | 全新的预演栈                                              | 按安装清单连续安装两次，导出产品结构                                                                          | 第二次不报错、不产生变更；导出的产品结构与仓库的结构快照逐字节一致                                                                                                                                                                                                                                                                                                                                        | ✅   |
| 4   | 预演栈上的这次发布                                        | 运行 `env-check` 与 `secrets-check`                                                                           | 零命中：三端、用户端与函数的产物和仓库不含服务端密钥，服务端密钥只在需要它的容器环境里                                                                                                                                                                                                                                                                                                                    | ✅   |
| 5   | 预演栈的收件服务（GoTrue 经 SMTP 投递）                   | 三端各用一个新账号请求验证码并登录；另取一码，等它按配置的有效期过期后提交，再请求新码                        | 邮件送到收件服务，主题与正文是产品模板（只有 6 位验证码，没有登录链接），登录成功；过期的验证码被拒，新码可用；三个用例都实际运行，没有跳过                                                                                                                                                                                                                                                               | ✅   |
| 6   | 预演栈上的这次发布                                        | 对部署地址跑三端协作 e2e（`collaboration.spec.ts`，react、angular、vue）与 RLS 验收                           | 全部通过、没有跳过，三端结果一致；运行前后各站点、函数健康检查与 `current` 链接报告的发布标识相同，结果记下这个标识                                                                                                                                                                                                                                                                                       | ✅   |
| 7   | 预演栈的函数运行时按线上限额起 worker                     | 按 ADMIN-US-220 AC#3 的规模跑 Edge 资源基准                                                                   | 线上限额下各档都返回 200；各档的 CPU 与内存读数随 CI 制品留存，与 220 AC#3 的结果并列                                                                                                                                                                                                                                                                                                                     | ✅   |
| 8   | 演练工作台里写入 ADMIN-US-217 AC#6 规模的回执、审计与通知 | 普通命令各执行 100 次并读取团队快照；按策略执行审计归档（定时作业调用的同一个函数）；归档后再测一次           | 归档前后普通命令的服务端 p95 都在 50 ms 内，团队快照都不超过 50 KB；归档前后审计总数相同、移出的条数与数据库一致；归档后审计逐页翻完、最近一窗与按变更请求筛选的结果与归档前逐条相同                                                                                                                                                                                                                      | ✅   |
| 9   | 函数的错误上报指向预演栈的错误收集器                      | 人为触发两次未处理错误（发邀请、拒绝邀请）；先停连接池、再停 Auth，各让健康检查失败一次再恢复                 | 两次请求各回 500 且不带细节，收集器与函数日志都收到；报告里的邮箱、验证码与令牌已换成占位符，任何地方都不含 access token、验证码、受邀邮箱、邀请令牌与密钥原值；健康检查在两次故障期间报告不可用的组件，恢复后报告正常                                                                                                                                                                                    | ✅   |
| 10  | 预演栈上已有线上发布 A，回滚演练再发布 B                  | 在 A、B 上各合并一条记录，按回滚预案从 B 回滚到 A，回滚后再合并一条，三端各跑一次浏览器冒烟                   | 函数与三端回到 A；主干头、修订号、审计总数与主干记录与回滚前相同；回滚后写入成功；三端冒烟都实际运行并通过                                                                                                                                                                                                                                                                                                | ✅   |
| 11  | 预演栈的数据库里有这次验收累积的数据                      | 在同一快照里整库导出并取数据摘要，恢复到一个新库再取一次摘要，之后删除演练库                                  | 恢复只出现允许清单里的错误（只能装在一个库里的扩展）；`public`、`admin_private`、`auth.users` 与 `auth.identities` 每张表的行数与摘要、序列的值都与备份时一致；备份与恢复的耗时写进手册                                                                                                                                                                                                                   | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

接替注记（平台 [US-605](../../../../requirements/stories/tooling/US-605-monorepo-after-admin-template-split.md)）：AC#7 的规模、限额与「各档都返回 200」不变（线上限额下有一个请求不是 200，`benchmark-edge` 就失败），跑它的地方由部署验收改为平台仓库的基准工作流 `.github/workflows/admin-benchmark.yml`（手动触发，`-f job=collaboration` 只跑这两项基准）。基准量的是协作包自己的代码，在自己起的临时容器里跑，不碰预演栈。`benchmark-edge` 与 `benchmark-growth` 的报告留在那次运行的制品 `admin-collaboration-benchmark` 里，`collect-evidence` 不再要它们。下面 AC#7 的证据是基准还在部署验收里时跑出来的。

验收证据（分支 `claude/rx-admin-template-features-43826c`，提交 `ab5cb93ff`）：部署验收工作流 `.github/workflows/admin-deploy-acceptance.yml` 的运行 [49160050788](https://github.com/aiao-io/aiao/actions/runs/49160050788) 在全新的预演栈上十步全部成功，`collect-evidence` 的输出整个作为制品上传，入库在 [`deploy/evidence/local-preview-us270/`](../../../deploy/evidence/local-preview-us270/)。发布 A 是 `r20261213-203429-ab5cb93`，回滚演练里的发布 B 是 `r20261213-210351-ab5cb93`。复跑：手动触发这个工作流，或把它的 `# rerun:` 计数加一；AC#7 用 `gh workflow run admin-benchmark.yml -f job=collaboration`，不带 `job` 会连规模复测一起跑。

- AC#1 ✅：[`ac3-env-check.json`](../../../deploy/evidence/local-preview-us270/ac3-env-check.json) 的 `configuration.checks` 五项全部为真。JWKS 只有一把 EC / ES256 公钥（成员只有 `alg crv key_ops kid kty use x y`）；所有者登录拿到的 access token 是 ES256，kid 在 JWKS 里，签发方 `http://127.0.0.1:4500/auth/v1`，`ttlSeconds: 900`；同一请求的 HS256 令牌得 401 `unauthenticated`、真实令牌得 409 `invalid`；`PGRST_DB_MAX_ROWS` 为 1000；GoTrue 的 SMTP 与两份验证码模板已配置、`GOTRUE_MAILER_AUTOCONFIRM` 为 `false`。Realtime「只允许私有频道」的评估写进[部署手册](../../../deploy/README.md#10-上线前在真实环境要做的事)第 10 节第 1 条：产品只用私有频道，托管项目上应开启。
- AC#2 ✅：[`ac2-deployments.json`](../../../deploy/evidence/local-preview-us270/ac2-deployments.json) 记下发布 A、九次注入失败、回滚演练里的发布 B 与回滚回 A 的每一条记录；[`ac2-failure-drill.json`](../../../deploy/evidence/local-preview-us270/ac2-failure-drill.json) 在第 1～8 步与第 8 步切换之后各注入一次失败，每一次的八项核对（非零退出、记下失败的步骤、之后跳过、补偿成功、`current` 不变、预备链接已删、函数仍是 A、旧版本照常送出）全部为真。
- AC#3 ✅：[`ac1-migration-check.json`](../../../deploy/evidence/local-preview-us270/ac1-migration-check.json) 的核对全部为真，含 `secondRunSucceeded`、`fullDumpIdentical`、`productDumpIdentical`、`catalogIdentical` 与 `dataUnchanged`；导出的 [`ac1-product-schema.sql`](../../../deploy/evidence/local-preview-us270/ac1-product-schema.sql) 与仓库里的结构快照（`deploy/evidence/local-preview-2026-12-13/ac1-product-schema.sql`）逐字节相同。
- AC#4 ✅：[`ac3-env-check.json`](../../../deploy/evidence/local-preview-us270/ac3-env-check.json) 的 `problems` 为空：产物、仓库与容器环境里没有服务端密钥，服务端密钥只在需要它的容器里；工作流第 3 步的 `secrets-check` 同时通过。
- AC#5 ✅：[`ac4-otp.json`](../../../deploy/evidence/local-preview-us270/ac4-otp.json) 是三端各一例的 [`deployed-otp.spec.ts`](../../../apps/fullstack-e2e/e2e/deployed-otp.spec.ts)「邮箱验证码：真实发信后登录成功；过期的验证码被拒绝，重新请求后可用」，`unexpected` 与 `skipped` 都是 0，`releaseVerified` 为真；用例另断言邮件正文是产品模板（含「你的一次性验证码」，没有链接）。
- AC#6 ✅：[`ac5-e2e.json`](../../../deploy/evidence/local-preview-us270/ac5-e2e.json) 对部署地址跑 [`collaboration.spec.ts`](../../../apps/fullstack-e2e/e2e/collaboration.spec.ts)（react、angular、vue）与 [`deployed-rls.spec.ts`](../../../apps/fullstack-e2e/e2e/deployed-rls.spec.ts)，`unexpected` 与 `skipped` 都是 0，`parity` 为空（三端一致），运行前后的发布标识都是发布 A、`releaseVerified` 为真。
- AC#7 ✅：[`us270-ac7-edge-resource.json`](../../../deploy/evidence/local-preview-us270/us270-ac7-edge-resource.json) 在线上限额（CPU 软限 1000 ms、硬限 2000 ms，内存 256 MB）下各档都返回 200；最重的一档是一万条记录的合并，CPU 1852 ms、内存 48 MB，离硬限只剩约一成，读数与 [ADMIN-US-220](ADMIN-US-220-supabase-only-deployment.md) AC#3 并列登记。收紧到 1000 ms 或 64 MB 的余量档按预期失败，记在 `margins`。规模增长的读数在 [`us270-growth.json`](../../../deploy/evidence/local-preview-us270/us270-growth.json)。
- AC#8 ✅：[`ac6-retention.json`](../../../deploy/evidence/local-preview-us270/ac6-retention.json) 的八项核对全部为真：归档前后普通命令的服务端 p95 都在 50 ms 内、团队快照都在 50 KB 内，归档移出的条数与数据库一致、审计总数不变，归档后逐页翻完、最近一窗与按变更请求筛选的结果与归档前相同。归档调用的是定时作业用的同一个函数；pg_cron 的定时作业留在部署手册第 10 节第 7 条。
- AC#9 ✅：[`ac7-monitor.json`](../../../deploy/evidence/local-preview-us270/ac7-monitor.json) 的核对全部为真：两次未处理错误回 500 且不带细节，收集器与函数日志都收到；报告里的邮箱、验证码与令牌换成了占位符，任何地方都不含令牌、验证码、受邀邮箱与密钥原值；停连接池与停 Auth 时健康检查报告对应的组件，恢复后正常。监控服务的告警留在部署手册第 10 节第 8 条。
- AC#10 ✅：[`ac8-rollback-drill.json`](../../../deploy/evidence/local-preview-us270/ac8-rollback-drill.json) 的六项核对全部为真：B 上线后回滚到 A，主干数据与回滚前相同，两次合并都在，回滚后在 A 上继续写入成功，三端冒烟按跳过即失败的口径通过。
- AC#11 ✅：[`us270-ac11-backup-drill.json`](../../../deploy/evidence/local-preview-us270/us270-ac11-backup-drill.json) 的九项核对全部为真：同一快照里整库导出并取摘要，恢复到新库 `admin_restore_drill` 之后 `public`、`admin_private`、`auth.users` 与 `auth.identities` 每张表的行数与摘要、序列的值都与备份时一致，恢复没有报错，演练库与导出文件已删除。这次库里只有验收留下的发布、工作台与账号（规模夹具在 AC#8 结束时已删除），备份与恢复各在一秒之内，耗时写进部署手册第 8 节。平台的每日备份与按时间点恢复留在部署手册第 10 节第 9 条。

## 技术笔记

- 入口都在产品根 `project.json`：`migration-check`（AC#3）、`deploy-local` 与 `failure-drill`（AC#2）、`env-check` 与 `secrets-check`（AC#1、AC#4）、`e2e-local`（AC#5、AC#6）、`retention-check`（AC#8）、`monitor-drill`（AC#9）、`rollback-drill`（AC#10）、`backup-drill`（AC#11）；基准是 `rx-collaboration:benchmark-edge` 与 `benchmark-growth`（AC#7，在平台仓库的基准工作流里跑）。`collect-evidence` 把部署验收各项最近一次的结果写成 JSON，本故事新增的备份演练以 `us270-` 开头。
- 配置核对（AC#1）在 `env-check` 的 `configuration` 一节，判定逻辑在 `deploy/scripts/lib/config-check.mjs`。所有者登录走 GoTrue 的 `admin/generate_link` 与 `verify`，`env-check` 不依赖服务端构建；HS256 令牌照真实令牌的声明与 kid 用 `JWT_SECRET` 重签，同一请求带真实令牌应得 409 `invalid`（身份通过、命令类型不认识），用来证明 401 是因为算法。预演栈上只有命令入口只认非对称令牌：交给 PostgREST 与 Realtime 的 JWKS 里另有对称密钥，它们仍接受共享密钥签的令牌。
- 跳过即失败（AC#5、AC#6、AC#10）：`deploy/scripts/lib/e2e-run.mjs` 读 Playwright 的 JSON 报告，有用例被跳过或一条没跑就判失败；运行前后各读一次发布标识（`current` 与函数链接、函数健康检查、三端首页与经三端改写的健康检查），不一致即失败；三端都跑时做三端比对。回滚演练的冒烟按同一口径判定。
- 备份演练（AC#11）：`deploy/scripts/backup-drill.mjs` 在数据库容器里以 `supabase_admin` 开一个只读的可重复读事务，`pg_export_snapshot()` 之后在同一快照里 `pg_dump` 并算摘要，备份期间不必停写。恢复到同一实例的新库 `admin_restore_drill`；只允许 pg_cron、pg_net 这类只能装在一个库里的扩展报错，其余错误一律判失败；演练库与导出文件在结束时删除。
- 真正上云时的做法与工具（`e2e-hosted`、`hosted-secrets-check`、`retention-check --staging`）保留，按手册第 10 节的上线清单使用。

## 实现文件

- `.github/workflows/admin-deploy-acceptance.yml` —— 常设的预演栈部署验收，九步，证据目录整个上传
- `.github/workflows/admin-benchmark.yml` —— 协作包的两项基准（AC#7），报告作为制品上传
- `rx-admin-template/deploy/scripts/env-check.mjs`、`lib/config-check.mjs` —— 配置核对
- `rx-admin-template/deploy/scripts/e2e-deployed.mjs`、`lib/e2e-run.mjs`、`rollback-drill.mjs` —— 跳过即失败与发布标识
- `rx-admin-template/deploy/scripts/backup-drill.mjs`、`lib/digest.mjs` —— 备份演练
- `rx-admin-template/deploy/scripts/collect-evidence.mjs`、`lib/evidence-files.mjs` —— 证据收集
- `rx-admin-template/apps/fullstack-e2e/e2e/deployed-otp.spec.ts` —— 验证码邮件正文是产品模板
- `rx-admin-template/deploy/README.md` —— 第 8～10 节

## References

- [D-39 上线复验改为在本地预演栈上验证](../../decisions.md#d-39上线复验改为在本地预演栈上验证admin-us-270)
- [D-12 验收环境用本地自托管 Supabase](../../decisions.md#d-12验收环境用本地自托管-supabase)
- [ADMIN-US-217 协作服务生产部署与运维闭环](ADMIN-US-217-production-deployment-operations.md)
- [ADMIN-US-220 协作服务只部署 Supabase 即可运行](ADMIN-US-220-supabase-only-deployment.md)
- [ADMIN-US-201 Supabase 邮箱验证码登录与会话恢复](ADMIN-US-201-supabase-email-otp-session.md)
- [部署手册](../../../deploy/README.md)
- [ADMIN-EPIC-004](../../epics/ADMIN-EPIC-004.md)
