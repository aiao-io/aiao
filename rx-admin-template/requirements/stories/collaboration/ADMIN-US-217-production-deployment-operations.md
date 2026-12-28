---
id: ADMIN-US-217
title: 协作服务生产部署与运维闭环
status: Done
priority: High
epic: ADMIN-EPIC-004
created: 2026-11-17
updated: 2026-11-30
tags: [admin, collaboration, deployment, operations, supabase]
dependsOn: [ADMIN-US-218, ADMIN-US-219, ADMIN-US-220]
capabilities: []
---

# 用户故事：协作服务生产部署与运维闭环

## 作为/我想要/以便

**作为** Admin 模板的部署与运维负责人
**我想要** 用可重复的流程把迁移、协作 API 和三端应用部署到 staging 与 production，并在部署后逐条验收、长期监控
**以便** 协作故事获得部署环境的验收证据，服务在长期运行后仍可用、可排障、可回滚。

## 范围边界

### In Scope

- Supabase 项目与 PostgreSQL 迁移：干净项目上可重复执行，部署流水线先执行迁移再发布。
- 命令入口（Edge Function，见 [ADMIN-US-220](ADMIN-US-220-supabase-only-deployment.md)）与三端静态产物的部署；环境变量与 secret 集中管理，前端产物不含任何服务端 secret。
- staging 与 production 两套环境；邮件发送服务与 passwordless 验证码模板配置。
- 部署后验收：对部署地址运行三端协作 E2E 与 RLS 验收，补齐 [ADMIN-US-201](ADMIN-US-201-supabase-email-otp-session.md) AC#2 / #3 的真实邮箱证据。
- 长期运行护栏：工作区状态的保留策略与快照规模预算、健康检查、错误监控、发布记录与回滚预案。

### Out of Scope

- OAuth、企业 SSO、计费、多区域部署和自动扩缩容。
- 新的协作产品能力；本故事守护已交付协作故事的部署形态与迁移。

## 验收标准

| #   | 前置条件                                                   | 操作                                                   | 预期结果                                                                                               | 状态 |
| --- | ---------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 干净的 Supabase 项目                                       | 连续执行两次产品迁移                                   | 第二次不报错、不产生变更；表、RLS、授权与 Realtime publication 与仓库迁移一致                          | ✅   |
| 2   | 部署流水线已配置                                           | 发布到 staging 或 production                           | 先执行迁移，再发布协作 API 与三端产物；任一步失败即停止发布，线上保留上一版本                          | ✅   |
| 3   | 构建产物与部署配置                                         | 运行密钥扫描并检查部署环境变量                         | 前端产物与仓库不含 service role key、数据库连接串等 secret；服务端 secret 只来自部署环境               | ✅   |
| 4   | staging 已配置邮件服务与验证码模板                         | 用真实邮箱请求并使用验证码；另取一码等其自然过期再提交 | 真实邮箱收到验证码并完成登录；过期验证码被拒绝且可重新请求                                             | ✅   |
| 5   | staging 部署完成                                           | 对部署地址运行三端协作 E2E 与 RLS 验收                 | 全部通过，结果与该次发布记录关联                                                                       | ✅   |
| 6   | 工作区累积回执 2 万（另有过期 5 千）、审计 5 万、通知 1 万 | 执行普通命令并读取团队快照                             | 普通命令服务端 p95 ≤ 50 ms，团队快照 ≤ 50 KB；保留期内的幂等重试仍返回原结果；审计按策略归档且仍可查询 | ✅   |
| 7   | 协作 API 运行中                                            | 访问健康检查，并人为触发一次未处理错误                 | 健康检查反映数据库与 Auth 可用性；错误进入监控，记录中不含 token、验证码或受邀邮箱                     | ✅   |
| 8   | 新版本发布后发现回归                                       | 按回滚预案操作                                         | 应用回到上一版本；已执行迁移有对应的回滚或前向修复说明，共享数据不丢失                                 | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（按 [D-12](../../decisions.md#d-12验收环境用本地自托管-supabase)，验收环境是本机的自托管 Supabase 预演栈 `deploy/local/`；证据目录 `rx-admin-template/deploy/evidence/local-preview-2026-11-29/`，从零建栈，发布 `r20261129-062347-de83d51`，各条的数字见[部署手册](../../../deploy/README.md)「本地预演复验（2026-11-29）」一节）：

- AC#1：`rx-admin-template:migration-check` 在干净栈上连续两次执行产品迁移，第二次不报错；整库与产品结构导出逐字节相同，目录快照（RLS、策略、授权、publication、专用角色与产品函数，含 `public.rx_caller_grants()`）与数据摘要都不变，产品表全部开着 RLS、都不在 publication 里。
- AC#2：`deploy-local` 按八步发布（迁移 → 专用角色口令 → 函数 → 初始化 → 三端构建 → 发布目录 → 健康检查 → 原子切换），每次发布有 release ID 与逐步记录；`failure-drill` 依次在第 1～8 步注入失败，每次都停在失败处、补偿成功，函数与三端仍是上一版。
- AC#3：`env-check` 与 `secrets-check` 对发布出去的三端产物、仓库文件与各容器环境逐字节查密钥原值与规则，零命中；服务端密钥只在需要它的容器里，三端下发的公开配置只有地址与 anon key。仓库侧的密钥扫描门禁是 `pnpm nx run rx-admin-template:secrets-check`（先构建三端，再扫产品根被跟踪的文件与三端产物）。规则：服务端角色 JWT、`sb_secret_` 密钥、带密码的数据库连接串、PEM 私钥、JWK 形态的私钥（含 `d` 的 EC / RSA / OKP、含 `k` 的 `oct`，本产品签名私钥 `JWT_KEYS` 的实际形态，公钥 JWK 不算）；产物里另禁服务端变量名（出现即说明服务端模块被打进前端包，清单含全栈用例与部署环境里的服务端密钥变量）；报告只带打码前缀。规则用例在 `secrets-test`，并入产品根 `test`；被跟踪文件的扫描不需要构建，单列为 `secrets-check-tracked`，同样并入产品根 `test`，每个 PR 都跑。
- AC#4：`e2e-local -- --otp 20`：GoTrue 经 SMTP 按产品模板把验证码发到预演栈的收件服务，三端各用它登录成功；有效期配成 20 秒，到期之后提交被拒、重新请求的码可用。
- AC#5：`e2e-local` 对部署地址跑三端协作 e2e 与 PostgREST / Realtime 层的 RLS 矩阵，全部通过，结果与发布 ID 一起记进 `.state/acceptance.jsonl`（证据里的 `ac5-e2e.json`）。
- AC#6：`retention-check`：回执 2 万（另有过期 5 千）、审计 5 万、通知 1 万的规模下，普通命令服务端 p95 在 50 ms 预算内（一组超出时补测几组、按中位数判，把机器的磁盘停住与代码变慢分开，规则见部署手册第 7 节），团队页约 10 KB（预算 50 KB）；保留期内的重试返回原结果，过期后按新请求裁决；审计按策略归档后全部逐页可查。
- AC#7：`monitor-drill`：健康检查反映数据库与 Auth 的可用性（停连接池、停 Auth 分别 503，恢复后 200）；人为触发的未处理错误回 500，进入错误收集器与函数日志，令牌、验证码与受邀邮箱都已脱敏。
- AC#8：`rollback-drill`：在 A 上合并 → 发布 B 并合并 → 回滚到 A，函数与三端回到 A，共享数据与回滚前相同，回滚后继续写入成功，三端冒烟通过；每个迁移的回滚与前向修复办法登记在 `supabase/migrations.json`，新增迁移不登记则 `deploy-test` 不通过。

预演守着的三项约束：迁移对 `admin_private` 先收回再授予，重跑后授权顺序不变；过期验证码在登录页按错误码映射到协作词条，不显示 GoTrue 的英文原文；归档视图分页时冷热两表各自限量后合并，读取量不随审计总量线性增长。

上云时按部署手册「上线前在真实环境要做的事」逐项复验：托管的 SMTP 与发件域名、Supavisor 与 TLS、静态托管的改写与回退、监控告警、备份与 PITR、托管函数的冷启动与 CPU 计量。这次复验由 [ADMIN-US-270](ADMIN-US-270-hosted-supabase-reverification.md) 承载，不是本故事的关闭条件（D-12 第 3 条）。

接替注记（去向与证据入口以[旧 AC 连续性对照表](../../ac-continuity.md#admin-us-217-协作服务生产部署与运维闭环)为准）：AC#1 的前置「干净的 Supabase 项目」由 [ADMIN-US-281](ADMIN-US-281-mixed-install-set.md) 改为先装平台日志 SQL 的项目：迁移核对按安装清单连续安装两次，数据摘要另含平台的登记表与日志表（ADMIN-US-281 AC#8）。

## 技术笔记

- 本故事排在协作后端收敛之后（[D-09](../../decisions.md#d-09协作后端收敛方向)）：差量提交、拆表与有界命令成本由 [ADMIN-US-218](ADMIN-US-218-delta-commits-bounded-cost.md) 交付，RLS 读取、Broadcast、Presence 与本地 JWT 校验由 [ADMIN-US-219](ADMIN-US-219-supabase-native-read-realtime.md) 交付，只部署 Supabase 的形态由 [ADMIN-US-220](ADMIN-US-220-supabase-only-deployment.md) 交付。本故事在部署环境中验证它们的预算与保留策略（AC#6），不再在首版整行 JSONB 上治理状态增长。
- 审计查询入口落地时，同步补 `(team_id, app_id, created_at)` 等对应索引，避免按时间范围全表扫描。
- 命令入口已对请求头与请求体接收设置超时（10 秒 / 60 秒），慢速客户端无法长期占用连接；连接上限、限流与 TLS 由部署环境负责。
- 协作 e2e 每次经 `packages/rx-collaboration/scripts/e2e-own-stack.sh` 起一个一次性的隔离 Supabase 栈，`scripts/browser-server.mjs` 直连该栈的数据库（见[协作包 README](../../../../packages/rx-collaboration/README.md)）；正式部署必须让 `ADMIN_DATABASE_URL` 指向同一 Supabase 项目数据库。
- 部署事项：
  - 部署顺序见协作包 README「只部署 Supabase」：迁移 → 用 `nx run rx-collaboration:service-role` 设专用角色口令 → `build-edge` 后 `supabase functions deploy admin-collaboration --no-verify-jwt` → 设函数密钥（`ADMIN_DATABASE_URL` 经 Supavisor 6543 端口、`ADMIN_JWKS_URL`、`ADMIN_JWT_ISSUER`、`ADMIN_ALLOWED_ORIGINS`）→ `bootstrap`（读 `ADMIN_OWNER_DATABASE_URL`）→ 三端静态站点把 `/collaboration-api/*` 改写到函数地址。
  - 身份：在项目上启用非对称 JWT 签名密钥；access token 有效期缩短到 10～15 分钟。
  - PostgREST `db-max-rows` 设为 ≥ 500；评估开启 Realtime「只允许私有频道」；监控 `realtime.send` 的 WARNING（它不抛错，靠跳号补齐兜底），确认 `realtime.messages` 的分区清理。
  - Supavisor 连接的 SSL 与 CA 配置；本地是用 PgBouncer 代测 transaction 模式的约束。托管环境的冷启动与 CPU 计量要复测。
  - CI 需要能拉取 `supabase/edge-runtime:v1.74.0` 与固定摘要的 PgBouncer 镜像。

## 实现文件

- 密钥扫描：[check-secrets.mjs](../../../scripts/check-secrets.mjs)、[check-secrets.spec.mjs](../../../scripts/check-secrets.spec.mjs)，目标定义在 [project.json](../../../project.json)。
- 本地预演：`rx-admin-template/deploy/`（本地栈 compose、发布 / 回滚 / 演练脚本、运维手册 `deploy/README.md`、迁移登记 `supabase/migrations.json`），Nx 目标见产品根 `project.json`（`local-up`、`deploy-local`、`rollback-local`、`e2e-local`、`migration-check`、`failure-drill` 等）。
- 健康检查与监控：`packages/rx-collaboration/src/server/health.ts`、`monitor.ts`；审计归档：`supabase/migrations/202611180003_audit_archive.sql`、`src/server/audit-archive.ts`；已部署目标的 e2e：`e2e/deployed-*.spec.ts`。

## References

- [协作首版共享契约](../../collaboration-contract.md)
- [协作实现与验收记录](../../plans/collaboration-implementation.md)
- [ADMIN-EPIC-004](../../epics/ADMIN-EPIC-004.md)
