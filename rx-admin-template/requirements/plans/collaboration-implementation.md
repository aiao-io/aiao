# 协作实现与验收记录

日期：2026-11-16（个别条目补记到 2026-11-18）。范围：ADMIN-US-201～216、共享契约 C01～C06。

**历史记录，已冻结，不再维护。** 文中的实现边界、协议上限、测试环境与通过条数都是记录当时的事实，此后已被 ADMIN-US-217～224 改变；现行实现边界见[协作包 README](../../../packages/rx-collaboration/README.md)，故事状态与验收证据以各故事为准，上云前的复验事项见[部署手册](../../deploy/README.md)。

## 实现边界

下表源码路径以协作包的目录为根：当时是 `rx-admin-template/packages/collaboration/`，2026-12-24 起是 `packages/rx-collaboration/`。

| 能力                 | 实现位置                                                                                     | 行为                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 真实身份与每请求授权 | `src/client/controller.ts`、`src/server/http.ts`、`src/server/access.ts`                     | Supabase OTP 建立会话，服务端逐请求验证用户；浏览器不持有 service role key                                             |
| 团队、邀请和权限     | `src/server/membership.ts`、`src/client/admin-view.ts`                                       | 邀请版本、邮箱匹配、权限代次、六项权限和撤权失效；管理员复制邀请链接交付目标用户                                       |
| 任务工作树与提交图   | `src/client/team-tasks.ts`、`src/server/tasks.ts`                                            | 2026-11-18 起改为团队库的 working-tree 分支（ADMIN-US-221），按用户/团队/应用分库；提交 ID、父链、作者与服务端一致     |
| 离线与分叉恢复       | `src/client/controller.ts`、`src/client/offline-shell.ts`、三端 `public/collaboration-sw.js` | 热续作、冷启动判定、退出锁定、未知结果查询；分叉另存后可拉取原任务，后续新编辑仍受保护                                 |
| 实时刷新             | `src/client/workspace-feed.ts`、`src/server/repository.ts`                                   | 订阅工作区版本通知后重新通过 API 授权读取；重连刷新、退出/切团队取消订阅、迟到回调隔离；同一上下文云端变更顺序执行     |
| PR、差异与候选       | `src/client/pr-view.ts`、`src/records.ts`、`src/server/governance.ts`                        | 四页签、显式 shared 目标、三方字段合并、冲突选择、最终完整性检查及版本失效                                             |
| 审核与阻塞           | `src/server/governance.ts`、`src/server/discussion.ts`                                       | 批准绑定当前候选；无候选时仍可按来源提交提出要求修改；多阶段/人数/指定审核人；已解决的必须处理线程在锚定结果变化后重开 |
| 讨论、通知与在线成员 | `src/client/pr-view.ts`、`src/client/mount.ts`、`src/server/discussion.ts`                   | 字段定位、回复、处理历史、提及、筛选和未读；15 秒心跳、45 秒过期；实时重绘保留表单和历史展开状态                       |
| 原子合并与 RLS       | `src/server/repository.ts`、产品 `supabase/migrations/202611160001_collaboration.sql`        | 同一工作区行锁内更新共享数据/头、逐记录变更、PR、提交、回执和审计；普通客户端只可按 RLS 读取投影                       |
| 三端与语言           | 三端 `/collaboration` 路由、`src/messages.ts`                                                | 懒加载同一共享 DOM UI；切换语言保留未保存输入；原匿名工作台、数据库名称和连接前恢复入口保留                            |

截至 2026-11-16，团队模式使用产品快照协议、IndexedDB 和共享编辑器，尚未直接接入 `rx-plugin-working-tree`；接入见 [ADMIN-US-221](../stories/collaboration/ADMIN-US-221-task-drafts-on-working-tree.md)。

首版使用完整快照：每请求最多 2 MiB、每任务最多 10000 条记录、每次上传最多 100 个提交；超限明确拒绝。尚未针对大型团队或长期历史进行容量与负载验收。

## 验证结果

结构化结果见 [验证摘要](evidence/collaboration-2026-11-16.json)。

| 层级                 | 命令或入口                                                                                                               | 结果                                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| 产品单元             | `NX_NO_CLOUD=true pnpm nx test admin-collaboration`                                                                      | 72 项通过，10 个测试文件；覆盖权限/候选/审批、HTTP、会话并发、回执、分叉、IndexedDB、表单及实时订阅                                |
| 产品类型与 lint      | `NX_NO_CLOUD=true pnpm nx run-many -t typecheck,lint -p admin-collaboration --parallel=1`                                | 通过，ESLint 零 warning                                                                                                            |
| PostgreSQL 集成      | `NX_NO_CLOUD=true pnpm nx run admin-collaboration:test-integration`                                                      | 7 项通过；初始化幂等/中途失败回滚、邀请消费与撤销/重发并发、RLS/直接写拒绝、并发上传头、合并与五类状态变更交错、事务失败回滚及重试 |
| 三端协作浏览器       | `NX_NO_CLOUD=true pnpm nx run admin-collaboration:e2e`                                                                   | 27 项分批通过，三端各 9 场景；完整运行先通过 24 项，补齐新任务/状态等待后单独复跑三端主流程 3 项通过，非同一轮全绿                 |
| 原应用单元与静态检查 | 三端 `test` / `lint` / `typecheck`                                                                                       | React 72 项、Angular 69 项、Vue 69 项通过                                                                                          |
| 原匿名浏览器回归     | 三端 `e2e --workers=1 --grep='工作台\|备份\|恢复'`                                                                       | React 43 项、Angular 43 项通过；Vue 首轮 42 项通过，1 项表格等待竞态修复后在三端分别复验通过（共覆盖三端 129 项，不是同一轮全绿）  |
| 覆盖率               | `NX_NO_CLOUD=true pnpm nx test admin-collaboration --coverage --coverage.reporter=text --coverage.reporter=json-summary` | statements 90.97%、functions 90.53%、lines 93.67%、branches 83.59%                                                                 |

覆盖率四项均超过产品包采用的 80% 检查线，但统计范围仅为单元实际加载的源码。完整页面、生产启动入口及 PostgreSQL repository 的集成/浏览器执行不计入上述数字，不能作为整个产品的全源码覆盖率。

2026-11-17 代码评审修复后的复验（本地，未合入）：

| 层级                 | 命令或入口                                                                   | 结果                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 产品单元             | `NX_NO_CLOUD=true pnpm nx test admin-collaboration`                          | 158 项通过，17 个测试文件；新增协作词条门禁、邀请链接 fragment、冲突值解析、Service Worker 来源校验与离线外壳、接受邀请不预读回执等用例 |
| 产品类型与 lint      | `NX_NO_CLOUD=true pnpm nx run-many -t typecheck,lint -p admin-collaboration` | 通过，ESLint 零 warning                                                                                                                 |
| PostgreSQL 集成      | `NX_NO_CLOUD=true pnpm nx run admin-collaboration:test-integration`          | 8 项通过；RLS 用例补充五张公开表的直接 INSERT 拒绝                                                                                      |
| 三端协作浏览器       | `NX_NO_CLOUD=true pnpm nx run admin-collaboration:e2e`                       | 30 项同一轮全部通过（三端各 10 项）；修复了评审前一轮引入的「接受邀请先读回执被拒」回归，并消除撤权锁定与接受邀请两处用例竞态           |
| 原应用单元与静态检查 | 三端 `test` / `lint` / `typecheck`                                           | React 115 项、Angular 130 项、Vue 129 项通过；Angular 接入组件测试环境，三端均有页面级单测                                              |
| 原应用浏览器         | 三端 `e2e --workers=4`                                                       | React、Angular 各 104 项通过；Vue 103 项通过，1 项（刷新后搜索）在 4 并发下超时，单独串行重复 3 次通过                                  |

三端协作浏览器的九组场景：

1. 真实 OTP、跨实体编辑、保存刷新、离线同步、PR 说明和目标、无候选要求修改、批准/合并权限分离、四页签、阻塞讨论、通知定位、合并、历史恢复草稿再经审批合并、级联删除预览和检查服务失败恢复；编辑器执行 axe 检查。
2. Service Worker 离线冷启动、缓存授权过期锁定、重新联网和退出。
3. 错账号不能消费邀请、正确账号接受、验证码不可重复使用。
4. 匿名资产预览确认后导入任务，原数据库和共享头保持不变。
5. 中英文切换保留未保存内容，业务值和用户 PR 标题不被翻译。
6. 双设备分叉另存，再拉取原任务远端，保留两份版本，并为分叉创建独立 PR。
7. 两阶段审批、人数不足拒绝合并、审核者无合并入口、在线成员，以及另一用户批准后真实 Realtime 通知触发刷新。
8. 双团队切换保留各自任务，隔离草稿、API 读取、通知与在线成员。
9. 六项权限独立授予和撤回、无权限入口/直接请求拒绝、指定审核人、并行两人门槛和成员撤权锁定。

## 测试环境与部署差异

浏览器 fixture 由隔离 Supabase Auth 的管理测试接口生成 OTP，再通过真实 `verifyOtp` 登录。此流程验证身份协议、验证码重复使用拒绝和用户隔离，未验证 SMTP 投递、邮件模板或真实邮箱收件。

业务事务在每次运行独立创建的临时 PostgreSQL 中执行。为覆盖真实 Realtime，fixture 只把工作区版本与可读成员投影同步到隔离 Supabase CI 数据库，不复制业务记录；这段桥接仅存在于测试脚本。正式部署必须让协作 API 的 `ADMIN_DATABASE_URL` 指向同一 Supabase 项目数据库，并执行包含 `admin_workspace_versions` publication 的迁移；生产代码在同一事务中写入版本通知。

Playwright 通过 SIGTERM 关闭 fixture，清理当次用户、投影和临时数据库；共享隔离 Supabase 栈通过 `rx-adapter-supabase:test-env-down` 收尾。历史遗留的本任务临时容器已清理。

## 记录当时的已知边界

- 首版存储为整行 JSONB、每个提交存全量记录、全量快照下发，单次操作成本随历史增长；收敛见 [协作后端收敛实施计划](collaboration-convergence-tasks.md) 与 ADMIN-US-218～221。
- 验证码投递、自然到期与部署相关的验收由 [ADMIN-US-217](../stories/collaboration/ADMIN-US-217-production-deployment-operations.md) 按 D-12 在本地自托管 Supabase 上完成。

## 复验与运行入口

运行配置、迁移、可信初始化和 API 启动见 [产品协作包说明](../../../packages/rx-collaboration/README.md)。产品需求门禁：

```bash
NX_NO_CLOUD=true pnpm nx run rx-admin-template:requirements-check
NX_NO_CLOUD=true pnpm nx run rx-admin-template:requirements-test
```
