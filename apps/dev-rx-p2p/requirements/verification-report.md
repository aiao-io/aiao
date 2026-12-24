# 验收记录

> 本页回答「每项能力的证据来自哪一层、还缺哪一层」。故事状态与关闭条件只在[状态概览](status-overview.md)维护；带日期的执行记录在[计划与验收记录](plans/README.md)。

## 证据分层

| 层             | 典型入口                                                                                  | 能证明                                            | 不能证明                         |
| -------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------- | -------------------------------- |
| 单元与内存协议 | `pnpm nx test rx-plugin-p2p`                                                              | 状态机、帧格式、分块校验、会话协议                | 真实网络、真实浏览器存储         |
| 真实浏览器 e2e | `dev-rx-p2p-e2e`：真实 WebRTC DataChannel 双上下文、桌面两进程 TLS 双进程夹具             | 真实 DataChannel / TLS socket 上的协议行为        | 公网、第三方客户端、真实团队规模 |
| 本地真栈       | 隔离 Supabase 栈 + 本地 wrangler Worker（US-713 验收入口）                                | Auth、RLS、管理接口、信令踢下线在真实服务上的行为 | 正式环境已启用                   |
| 正式环境       | 线上 aiao-rxdb-p2p.aiao.workers.dev（改名前的 Worker，还在服务；见[发布配方](#发布配方)） | 线上发布、账号/清单/直传/回退的真实链路           | 真实团队持续使用、滥用演练       |

内存协议测试不充当任何 AC 的验收证据（根 epic-013 的口径同样适用）；fixture 的 URL 结果只验证请求约束，不替代真实跨 origin 行为；dry-run 不代表已发布。

## 当前证据

| 事项                     | 结果                                                                                                    | 证据边界                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| rx:US-708 会话层         | 10 条 AC 经真实 DataChannel 双上下文与 TLS 双进程夹具验收，随 aiao-io/rxdb#172 合并                     | 浏览器 WebRTC 与桌面 TCP，不经服务器中转                             |
| rx:US-713 管理后台       | 11 条 AC 全部关闭：在隔离 Supabase 栈与真 Worker 上验收，AC#11 由 `main` 的 CI 确认（运行 50112672179） | 处置结果以数据库与 R2 实际状态为准                                   |
| 线上验收（2026-11-05）   | 8/8 全绿；线上版本 aa0962b2（源 6f1dfcbf）                                                              | 只覆盖当时的版本：没有管理后台、限流、回退加密与断点续传             |
| 管理后台上线             | 未执行；2026-12-24 匿名访问线上 `/api/admin/accounts` 与 `/api/reports` 都是 404                        | 按[上线清单](plans/launch-checklist.md)执行                          |
| 测试账号                 | 待清理                                                                                                  | 上线后用 /admin 处置，见[上线清单](plans/launch-checklist.md)第 9 步 |
| 桌面端（rx:US-714 / M2） | 未开工                                                                                                  | Electron 先行、Tauri 补位（D-05）                                    |

## 产品化增量的验收（2026-11-05，本地真栈）

| 入口                                                                                                 | 结果    | 证据边界                                                |
| ---------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------- |
| 单元与内存协议（`dev-rx-p2p:test`）                                                                  | 466/466 | 信封/分块 AEAD、限流窗口、举报与邀请路由                |
| 全量 demo e2e（admin / fallback-encryption / governance / interaction / server-contract / transfer） | 27/27   | 真实 Chrome + 本地 Worker（wrangler）+ 隔离 Supabase 栈 |
| 门禁 e2e（governance-gated，`POOL_REQUIRE_ACTIVATION=true`）                                         | 1/1     | 未激活被挡、邀请码激活放行、管理员豁免                  |
| 限流 e2e（governance-limits，短窗口覆盖）                                                            | 1/1     | 信令 hello 超限被拒、他账号不受影响                     |
| 真栈日志复核（三轮运行输出）                                                                         | 零命中  | 无密钥特征（kty/JWK/私钥材料）、无明文块                |

## 断点续传的验收（GitHub Actions）

| 入口                                                                | 结果  | 证据边界                                                              |
| ------------------------------------------------------------------- | ----- | --------------------------------------------------------------------- |
| `ci / e2e (p2p remote)` 的 `playwright.demo.config.ts` 组（见下文） | 48/48 | 真实 Chrome + 本地 Worker（wrangler）+ 隔离 Supabase 栈，不是正式环境 |

覆盖 POOL-US-501 的八条 AC 与 POOL-US-101 AC6，对应提交 `052e0767`、[运行 51526205471](https://github.com/aiao-io/aiao/actions/runs/51526205471)。日志用点号输出，不逐条写标题，所以「断点续传的用例都跑了」是按数量推算的：该提交的 `src/demo` 共 50 条用例，配置排除 governance-gated 与 governance-limits 各 1 条（它们另有入口），正好 48 条；用例里没有 skip，日志也没有 flaky 或 skipped。其中 [resumable-download.spec.ts](../../dev-rx-p2p-e2e/src/demo/resumable-download.spec.ts) 占 11 条。

正式环境（线上 Worker 与 R2）的复验是 POOL-US-101 阶段 D，随 M1 上线执行。断点续传也还没部署。

## 限流存储与日志的验收（GitHub Actions）

POOL-US-102 AC9 的用例是 [governance-privacy](../../dev-rx-p2p-e2e/src/demo/governance-privacy.spec.ts)，在 `ci / e2e (p2p remote)` 的 `playwright.demo.limits.chrome.mts` 组里跑：真实 Chrome + 本地 Worker（wrangler）+ 隔离 Supabase 栈，不是正式环境。

**断言会失败**：提交 `b3ecabd0`、[运行 51554895615](https://github.com/aiao-io/aiao/actions/runs/51554895615)、作业 [159337433418](https://github.com/aiao-io/aiao/actions/runs/51554895615/job/159337433418)。那一次故意让 Worker 把上传内容写进限流键、把举报正文写进日志，让客户端把内容密钥放进请求地址。每次重试都报出同样四行：

```text
aiao-rx-p2p-PoolLimiter/99de01171b57f010a10be82265944e1315a4dfed12f2835b9fa216127126e811.sqlite-wal 含文件内容（hex）
aiao-rx-p2p-PoolLimiter/99de01171b57f010a10be82265944e1315a4dfed12f2835b9fa216127126e811.sqlite-wal 含密文内容（hex）
worker.log 含内容密钥（base64）
worker.log 含举报正文（原文）
```

同一次执行里，限流键的格式检查也报出了带内容的 `fallback-upload:` 键。

**没有报出的一处**：Worker 还用 `console.log` 直接打印了上传的字节数组。按 wrangler 的代码，`wrangler dev` 打印这种值只写类型名，不写内容，所以扫描看不到。用例因此加了一条：日志里出现只剩类型名的值就失败。这一条由扫描的自检用例验证，没有在真栈上再泄漏一次。

**撤销泄漏后全绿**：提交 `c62608db`、[运行 51562780998](https://github.com/aiao-io/aiao/actions/runs/51562780998)、作业 [159364764797](https://github.com/aiao-io/aiao/actions/runs/51562780998/job/159364764797)，这一组 3/3。AC9 由它关闭。

## 发布配方

M1 的首次上线按[上线清单](plans/launch-checklist.md)走；之后每次发布：

1. 改动合进 `main`，本机切到最新的 `main`，工作区干净。
2. `pnpm nx run dev-rx-p2p:deploy-check`：正式构建，检查配置、迁移标签与产物，跑 `wrangler deploy --dry-run`，列出正式发布前还要解决的事。不登录、不改线上；CI 每次跑 `e2e-remote` 之前也会先跑它。
3. 它提示数据库脚本有变化时，先备份，再执行 `node scripts/supabase-setup-sql.mjs --upgrade` 打印的 SQL。
4. `pnpm nx run dev-rx-p2p:deploy`：在交互终端执行，要先 `wrangler login`。Worker 与网页是同一个版本，一起上线。脚本依次核对 secret 与数据库、发布、等每个地址都换成新版本、写回滚点。
5. 把 `requirements/evidence/releases.json` 的新记录提交进仓库。

线上现在是哪个 Worker、哪个版本，以 [releases.json](evidence/releases.json) 的第一条为准。它是改名前的 `aiao-rxdb-p2p`，`wrangler.jsonc` 沿用这个名字（owner 2026-12-24 决定）；两边不同时，发布脚本拒绝正式发布，`release.spec.ts` 也会红。

### 回滚点记录

`releases.json` 是一个数组，最新的在前，由发布脚本写入：

| 字段                  | 含义                                                                           |
| --------------------- | ------------------------------------------------------------------------------ |
| `releasedAt`          | 发布时间                                                                       |
| `worker`、`bucket`    | 线上的 Worker 名与 R2 桶名；与 `wrangler.jsonc` 不同时拒绝发布                 |
| `versionId`、`commit` | 这次的 Cloudflare 版本号与源码提交                                             |
| `addresses`           | 发布后逐个核对过的地址                                                         |
| `migrations`          | 已经在线上应用过的 Durable Object 迁移；用过的标签不能再改，改了发布脚本会报错 |
| `schemaSha256`        | 升级 SQL 的哈希；与上次不同就要先升级数据库                                    |
| `verified`            | 发布后的线上核对通过没有；没通过也会写下记录                                   |
| `rollback.versionId`  | 要退回的版本号：`wrangler rollback <版本号>`，Worker 与网页一起退              |
| `rollback.blockedBy`  | 不能只退 Worker 的原因；非空时先处理完再退，否则只能往前修                     |

`wrangler rollback` 只退代码，不退数据库、R2 与 Durable Object 里的数据，也只能选最近 100 个版本。
