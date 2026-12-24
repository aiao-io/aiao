---
id: US-915
title: Supabase SQL 模板包：@aiao/supabase-sql
status: Done
priority: High
epic: epic-018-server-public-packages
created: 2026-12-08
updated: 2026-12-24
tags: [supabase, sql, rls, audit, templates, server, packaging]
---

# 用户故事：Supabase SQL 模板包

## 作为/我想要/以便

**作为** 要在 Supabase 上搭数据边界与运营表的应用维护者
**我想要** 把已验证的数据库设计沉淀成公共模板包 `@aiao/supabase-sql`——授权快照、审计归档、邀请与配额四套 `.sql` 模板，参数化表名与策略，每套配干净库上的验收用例
**以便** 新产品与闭源企业平台按同一套模板生成迁移，不用各自重写一遍 RLS 授权与审计归档

## 解决的问题

admin-template 迁移已验证了四套通用数据库设计：`rx_caller_grants()` 授权快照（一个作用域一行、authenticated 执行、撤权即时生效）、审计热表/归档表/合并只读投影与 `archive_audit()`（策略：天数或保留条数）、邀请（令牌哈希、原子消费、邮箱验证）、配额（用量表 + 限额表 + 计量）。这些设计散在各产品迁移里，模板化后按参数生成，附带验收用例防止模板与实现漂移。

## 立项

2026-12-18 owner 拍板：开源发布到 npm `@aiao` 作用域，Admin 在同一个 PR 里改用本包，仓库里只维护模板这一份设计。

## 范围边界

### In Scope

- **包结构**：`packages/supabase-sql`（发布名 `@aiao/supabase-sql`），四套模板 + 参数化说明 + 验收用例
- **授权快照模板**：grants 函数与调用口径——一个作用域一行，`authenticated` 执行，权限只按成员表裁决、撤权即时生效；配「快照与 RLS 实际裁决一致」用例
- **审计归档模板**：热表只插不删、`archive_audit()` 分批移入归档表（以状态列/唯一约束保证重复与并发执行幂等、不产生重复事件）、合并只读投影、策略参数（天数/条数）、pg_cron 调度脚本
- **邀请模板**：令牌只存哈希、原子消费（重复使用拒绝）、邮箱已验证才入会、预览与撤回语义
- **配额模板**：用量表 + 限额表 + 计量函数；检查与扣减原子（单语句条件更新或等价约束），并发请求不可超额
- **验收**：每套模板在隔离的 Supabase 兼容 PostgreSQL（含 `authenticated` 角色、`auth.uid()` 助手与 pg_cron 扩展的兼容安装，或由验收前置脚本补装）上可执行并通过用例；参数替换后用例仍通过
- **Admin 同 PR 改用**：Admin 对应的四份迁移与按 Admin 参数生成的模板结果一致，同 PR 加一条一致性用例守住；Admin 的安装集核对与服务端集成用例照常通过

### Out of Scope

- 各产品的实际表结构与策略取值（按模板自写，闭源企业平台的迁移在闭源仓库）
- 生产运维流程（归档命令的调度方式由消费方按 pg_cron 或 CLI 自选）

## 验收标准

| #   | 前置条件                                           | 操作                                                                 | 预期结果                                                                                                                                | 状态 |
| --- | -------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 干净 Supabase 兼容库（隔离容器，含所需角色与扩展） | 执行授权快照模板 + 用例                                              | 一个作用域一行；authenticated 执行；撤权即时生效；快照与 RLS 实际裁决一致                                                               | ✅   |
| 2   | 同上                                               | 执行审计归档模板 + 用例                                              | 热表只插不删；archive_audit() 分批移入归档且重复/重叠执行不产生重复事件；合并只读投影可查归档事件；策略参数生效；pg_cron 调度脚本可安装 | ✅   |
| 3   | 同上                                               | 执行邀请模板 + 用例                                                  | 令牌只存哈希；原子消费（重复使用拒绝）；未验证邮箱不入会；预览与撤回语义正确                                                            | ✅   |
| 4   | 同上                                               | 执行配额模板 + 用例                                                  | 用量与限额计量生效；并发消耗不可超额；超限拒绝                                                                                          | ✅   |
| 5   | 模板参数替换（表名/函数名/策略）                   | 重跑全部用例                                                         | 用例仍通过                                                                                                                              | ✅   |
| 6   | 按 Admin 的参数生成四套模板                        | 与 Admin 对应的四份迁移比对，再跑 Admin 的安装集核对与服务端集成用例 | 生成结果与迁移一致；核对与用例全部通过                                                                                                  | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 包：`packages/supabase-sql`（`@aiao/supabase-sql`，0.0.30，`js-lib`，零依赖，Node 端生成期工具），进 Nx release 的 `packages/*`、`requirements/package-graph.json`（role `tool`）与 `requirements/api-baseline/supabase-sql.json`。四套模板是包内的 `templates/*.sql`（另有审计归档的调度脚本 `audit-archive-cron.sql`），渲染函数 `callerGrantsSql` / `auditArchiveSql` / `auditArchiveCronSql` / `invitationsSql` / `quotaSql` 校验参数后按占位符约定渲染（README「占位符约定」）。单测 `src/template.spec.ts`、`src/templates.spec.ts`；真实 PostgreSQL 验收 `scripts/acceptance.mjs`。复验：`pnpm nx run-many -t lint test build typecheck -p supabase-sql`、`pnpm nx run supabase-sql:test-postgres`。
- 验收环境：`test-postgres` 每组参数起一个一次性 `supabase/postgres:17.6.1.136` 容器（authenticated / anon 角色、`auth.uid()`、pg_cron 与 Supabase 项目一致），前置脚本只补 GoTrue 维护的 `auth.users.email_confirmed_at`，以迁移所有者 `postgres` 装四套模板（每套连装两遍，验幂等）后逐条断言；跑完删容器。
- AC#1 ✅：「授权快照」一组：一个作用域一行、权限原样交出；authenticated 有执行权、anon 与 PUBLIC 没有，匿名调用报 42501；邮箱未验证的账号与停用成员拿不到分区；业务表的读写策略经 `rx_caller_scopes` 判定，四个账号 × 三个分区逐一比对「快照里有没有 read / edit」与「RLS 实际放不放行读写」，全部一致；撤权即时生效——同一个会话里，另一个连接提交了降权，下一条语句的快照就不含该作用域的 edit、写入被 RLS 拒绝。
- AC#2 ✅：「审计归档」一组：写入角色只能插入热表（行级安全下只有追加策略），改写、删除、清空与登录用户写入都报 42501；按天数分批（每批不超过 `p_batch`）移走全部旧事件，归档行的序号、时间与内容原样；按保留条数每个分区只留最新的若干条；参数不合法报 22023、什么都不移；四个连接同时反复归档两千条旧事件，总数不变、归档表没有重复事件、各连接移动之和等于两千、重跑移动 0 行；合并只读投影对成员只给出他可读分区的热表加归档事件，客户端直读归档表被拒；pg_cron 调度脚本装两遍只留一个作业，作业命令本身可执行。
- AC#3 ✅：「邀请」一组：表里只有 SHA-256 摘要、没有令牌列，邮箱存小写；邀请的权限不能超出邀请人自己的权限、只有成员管理者能邀请；预览只对已验证的目标邮箱给出名称、邀请人、权限与有效期，别的账号、错误令牌一律返回空；邮箱不一致或未验证的接受被拒且邀请仍是待接受；目标账号接受后入会，重复接受返回原结果，别人再用被拒；同一份邀请五个并发接受都返回同一结果、只入会一次；带过期版本号的重发被拒，重发后旧链接被拒、新链接可用；撤回后预览与接受都是 voided，拒绝后都是 declined（再拒绝一次返回原结果），过期给 expired，邀请人失去邀请里的权限后给 voided。
- AC#4 ✅：「配额」一组：限额 1000 时三次各扣 400，第三次返回 false、用量停在 800；归还（负数）不受限额约束；没有覆盖值时取调用方给的部署级默认值；60 个连接同时各扣 100，恰好 10 个成功、用量恰好等于限额；登录用户不能直接调用计量函数；成员份额列存在、从 0 起计。
- AC#5 ✅：`test-postgres` 的第二组参数把 schema、成员表、分区（两个分区列）、作用域键模式、授权函数与按权限取作用域的函数、热表 / 归档表 / 归档函数 / 键列 / 序号列 / 时间列、邀请表与五个邀请函数、令牌入参（改为调用方传摘要）、限额表 / 用量表 / 计量函数与各列全部换掉，同一套用例全部通过。
- AC#6 ✅：Admin 改用本包：协作包 `src/server/sql-templates.ts` 写 Admin 的参数，`pnpm nx run admin-collaboration:generate-sql` 重写四份迁移（`202611180003_audit_archive`、`202611290001_rx_caller_grants`、`202612020245_invitation_preview_decline`、`202612070248_quota`），文件开头注明是生成物；`src/server/sql-templates.spec.ts` 核对磁盘上的四份与按参数渲染的结果逐字相同（守住「不手改生成物」）。语义比对 `pnpm nx run admin-collaboration:sql-templates-parity`：两个一次性 `supabase/postgres` 容器各经安装清单 `installAdmin()` 装一遍，一边是四份手写原文（取自 `--base`，默认 `main`）、一边是模板生成的四份加拆出的两份，按技术笔记里的口径比对 `public`、`admin_private` 与频道策略，结果逐项相同；故意改掉生成物里的一个读取条件、给归档表多授一条权限，两处都被报出。`supabase/install-baseline.json` 里授权函数的定义摘要随生成物的注释更新（安装集核对按 `pg_get_functiondef` 的摘要比对，函数体里的注释换了）。`invitation-preview.spec.ts`（PGlite 上执行生成的预览函数，与引擎的 `accept()` 逐场景对照）、`read-policy-migrations.spec.ts`、`migrate.spec.ts` 与 `deploy` 的迁移说明门禁通过；`pnpm nx run admin-collaboration:test` 与 `admin-collaboration:test-integration`（含 `install.integration.spec.ts` 的安装集核对）通过。Admin 三端全栈 e2e 照常由 PR #12 的 CI 跑。
- ADMIN-US-290 阶段 M 之后 AC#6 的比对面：Admin 的五份生成物里只有审计归档（`202611180003_audit_archive`）与授权函数（`202611290001_rx_caller_grants`）两份仍与 `main` 的手写原文比对；邀请预览（`202612020245_invitation_preview_decline`，改读平台的邀请表、团队级）、配额（`202612070248_quota`，成员份额改存 `admin_private.member_usage`）与新生成的 `role_of()`（`202612190290_member_roles`）没有适用的原文——原文读写的 `admin_private.memberships` 表与 `admin_private.invitations` 在阶段 M 已经不在——`sql-templates-parity` 两边都装生成物（`sql-templates.ts` 的 `original: 'none'`）。这三份的语义改由 Admin 的 `sql-templates.spec.ts`（生成参数）与集成用例（`team-members.integration.spec.ts` 的邀请、预览与触发器函数同口径，配额的集成用例）核对，记在 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 M 的验收证据。
- ADMIN-US-290 阶段 C（S3）之后 AC#6 的比对面：Admin 的生成物由五份变四份，授权函数不再由模板生成——Admin 的 `rx_caller_grants()` 同时给出 `team:<团队>`（读平台的 `rx_team.members`）与 `team:<团队>:app:<应用>` 两种作用域键，模板只有一张成员表、一种作用域，只在手写的 `202611290001_team_grants.sql` 里定义一次，生成的 `202611290001_rx_caller_grants` 删掉（全量重跑时也不再有少了团队作用域的空窗）。`sql-templates-parity` 只剩审计归档一份与 `main` 的手写原文比对，其余三份（邀请预览、配额、`role_of()`）照旧两边都装生成物。配额模板的工作区投影与存量回填那一份手写迁移随阶段 C 删掉（从空库重建，D-31），工作区投影改读平台的工作台，定义在 `202612200290_team_storage.sql`。授权模板本身不变，平台与别的应用照旧可以用。记在 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 C 的验收证据。
- 修复（ADMIN-US-290 阶段 M 评审发现）：邀请模板的邀请与撤销、成员模板的改权限，比较交换的预期值传 NULL 时原先悄悄跳过核对；现在在加锁之前以 `invalid`（`22023`）拒绝并点名参数，比较改用 `IS DISTINCT FROM`（邀请不传预期版本仍按默认的 0）。`templates.spec.ts` 核对渲染结果，`test-postgres` 两组参数各加 NULL 的检查；平台由它生成的 `sql/03-invitations.sql` 随之重新生成，见 [US-341](../collaboration/US-341-team-member-rules-invitation-list.md)。Admin 只取邀请模板的预览，生成物不变。
- 修复（协作包评审发现，影响已发布的 0.0.31）：审计归档模板的合并只读投影原先顶层就是 `UNION ALL`、两支各判一次作用域。PostgreSQL 展平这种视图，把调用方的筛选条件推进两支、排在作用域判定之前，`security_barrier` 不起作用：没有作用域的登录用户用以反斜杠结尾的 `LIKE` 模式探测，前缀对上看不到的行就报 `22025`，没对上是零行，内容可以逐段猜出来（不会直接返回行）。现在两表在子查询里合并、作用域在外层判定一次；列、类型与授权不变，`CREATE OR REPLACE VIEW` 直接替换旧视图，按键列与序号列筛选照样走两张表的索引。`audit-projection.spec.ts`（PGlite）核对探测、授权读者、索引与旧视图替换，`test-postgres` 两组参数各加一条探测检查。用过投影部分的库要重新生成并执行 SQL（README「审计归档」）；仓库里没有投影部分的生成物（Admin 只取归档部分，它自己的 `admin_audit_events` 是手写的，另行修复）。

## 技术笔记

- 来源：`rx-admin-template/supabase/migrations/` 下的 `202611290001_rx_caller_grants.sql`、`202611180003_audit_archive.sql`、`202612020245_invitation_preview_decline.sql`、`202612070248_quota.sql`，已在 main
- 验收方式沿用仓库 SQL 验收脚本先例（临时库执行迁移 + 用例断言）；并发类断言（归档重叠执行、邀请并发接受、配额并发计量）要多连接，所以验收脚本是 Node + `pg`，不是逐条 psql 用例
- 模板参数化用占位符约定（`{{名称}}` 与 `-- {{#名称}}` / `-- {{^名称}}` 块），包内 README 附生成示例；渲染函数负责校验标识符与转义字面量，模板正文不拼接调用方输入
- 模板按 Admin 的数据模型泛化：成员表形状（分区列、`user_id`、`email`、`permissions`、`generation`、`active`、生成列 `can_read`）三套模板共用；每套模板分成几部分（`parts`），Admin 已有的表由它自己的早期迁移建，生成时只取它需要的部分（授权快照只要函数，审计只要归档表与归档函数，邀请只要状态约束与预览，配额只要三组列与授权）
- Admin 的四份迁移里有模板之外的产品内容：通知的类别与详情（原在邀请那一份）、配额用量的存量回填与工作区投影（原在配额那一份）。它们原样拆到紧随其后的两份手写迁移 `202612020245_notification_kinds.sql`、`202612070248_quota_usage_backfill.sql`（文件名排在原文件之后、下一份之前，与原文件的语句之间没有依赖），登记进 `deploy/migrations.json`。生成物开头注明来源，不手改
- 邀请的命令（创建与重发、撤销、接受、拒绝）在 Admin 由领域引擎执行（epic-017 决策 1：TypeScript 引擎），所以 Admin 只取预览；模板里的命令函数给只用 SQL 的部署（平台参考实现 US-239）。令牌入参两种：`token`（函数里算摘要，默认）与 `hash`（调用方传摘要，Admin 引擎的口径）
- AC#6 的比对口径（`admin-collaboration:sql-templates-parity`）：两边都经安装清单从空库装到底，比对最终目录——四份涉及的对象在后续迁移里没有被重新定义，所以比最终状态即可。函数比签名、语言、易变性、定义者与否、`search_path` 等配置、返回类型、参数（含默认值）、anon / authenticated / service_role / admin_collaboration / PUBLIC 的执行权，以及去掉 `--` 注释与空白差异之后的函数体；表、视图与序列比类型、行级安全开关、列（顺序、类型、非空、默认值、生成与自增）、约束、索引、各角色的表权限与列权限、视图定义；另比触发器（函数、时机、是否生效）与行级策略（`public`、`admin_private` 与 Realtime 消息表上的，比命令、角色与条件）。注释与空白不算差异（生成物的注释来自模板），其余一处不同即失败

## 实现文件

- `packages/supabase-sql/` — 新包：四套模板（`templates/`）、渲染函数（`src/`）与验收用例（`scripts/acceptance.mjs`）
- `rx-admin-template/packages/collaboration/src/server/sql-templates.ts`、`sql-templates.spec.ts`、`scripts/generate-sql.mjs`、`scripts/sql-templates-parity.mjs` — Admin 的模板参数、生成物核对、重新生成与语义比对
- `rx-admin-template/supabase/migrations/` — 四份改为生成物，拆出 `202612020245_notification_kinds.sql`、`202612070248_quota_usage_backfill.sql`；`supabase/install-baseline.json`、`deploy/migrations.json` 随之更新

## References

- [US-203 Supabase 适配器](../adapter/US-203-supabase-adapter.md)
- [US-234 Supabase 租户成员权限](../adapter/US-234-supabase-tenant-member-permissions.md)
