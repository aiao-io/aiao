# Worker 更名切换清单

`wrangler.jsonc` 的 `name` 就是线上 Worker 的身份。改了它再发布，Cloudflare 不会重命名，而是另建一个空的 Worker。所以更名是一次迁移，由 owner 决定时机并执行。写于 2026-12-24。

## 现在的状况

| 项     | 线上正在用（改名前的名字）                 | 仓库里写的          |
| ------ | ------------------------------------------ | ------------------- |
| Worker | `aiao-rxdb-p2p`（改名前）                  | `aiao-rx-p2p`       |
| R2 桶  | `aiao-rxdb-p2p-files`（改名前）            | `aiao-rx-p2p-files` |
| 地址   | `aiao-rxdb-p2p.aiao.workers.dev`（改名前） | 还不存在（404）     |

仓库里的名字是 2026-12-15 批量改名时带过来的，没有用它发布过。

## 三种选法

| 选法                   | 结果                                                                    | 建议                                                               |
| ---------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------ |
| A 改回线上的名字       | 不迁移；地址、secret、副本都不动。用户看到的是 pool.aiao.io，与名字无关 | **推荐**，见[上线清单](launch-checklist.md)第 0 步                 |
| B 用仓库里现在的名字   | 按下面的步骤迁移一次；以后按 D-02 更名 aiao-pool 时还要再迁移一次       | 不建议                                                             |
| C 直接换成 `aiao-pool` | 按下面的步骤迁移一次，与 D-02 一致                                      | 想在 M1 就完成更名时选它。旧 Worker 原样留着，出问题能把域名指回去 |

发布脚本在名字与线上不同时拒绝发布，除非明确带上 `--new-worker=<名字>`。

## 更名会影响什么

| 对象           | 影响                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 访问地址       | 新的 `<名字>.aiao.workers.dev`；旧地址继续由旧 Worker 服务，直到删掉它。pool.aiao.io 只能属于一个 Worker，发布时改指新的 |
| secret         | 新 Worker 一个都没有，六个全部重写。签票私钥换新会让正在握手的连接重试一次，已建立的会话不受影响                         |
| Durable Object | 新的命名空间。信令只有在线状态，自动重连；限流计数从零开始，最长影响一天的配额                                           |
| R2 副本        | 桶不属于 Worker，新 Worker 绑定原来的桶就能读到全部副本。**不要顺手改桶名**：桶不能改名，换桶要整桶复制                  |
| 回滚           | 新 Worker 没有历史版本，退路是把域名指回旧 Worker                                                                        |
| 浏览器数据     | 登录态、设备登记和本机副本按网址存。用 pool.aiao.io 的不受影响；还在用 workers.dev 的换地址后要重新登录、重新共享        |
| Supabase       | Redirect URLs 要加上新的 workers.dev 地址                                                                                |

## 步骤

命令在 `apps/dev-rx-p2p` 目录的交互终端里执行，先 `alias wrangler='pnpm exec wrangler'`。下面以 `aiao-pool` 为例。

1. 开 PR：`wrangler.jsonc` 的 `name` 改成 `aiao-pool`，`bucket_name` 改成线上的桶（见上表，行尾注释写「改名前的名字」）。合并后在最新的 `main` 上跑 `pnpm nx run dev-rx-p2p:deploy-check`，只应剩下名字不同这一条。回退：revert。
2. 写 secret。Worker 还不存在，wrangler 会问要不要新建，答是。回退：`wrangler delete --name aiao-pool`，这时它还没有流量。

   ```bash
   SUPABASE_URL='https://<ref>.supabase.co' SUPABASE_ANON_KEY='<anon key>' node scripts/deploy-secrets.mjs --new-ticket-key | wrangler secret bulk
   ```

   ```bash
   read -rs SUPABASE_SERVICE_ROLE_KEY && export SUPABASE_SERVICE_ROLE_KEY
   ```

   ```bash
   ADMIN_USER_IDS='<用户 id>' node scripts/admin-secrets.mjs | wrangler secret bulk
   ```

   ```bash
   printf 'true' | wrangler secret put POOL_REQUIRE_ACTIVATION
   ```

3. 数据库还没升级的，按[上线清单](launch-checklist.md)第 1、3、5 步做完。
4. 发布。pool.aiao.io 已经挂在旧 Worker 上时，这一步会直接改指新的，不再询问。

   ```bash
   pnpm nx run dev-rx-p2p:deploy --new-worker=aiao-pool
   ```

   回退：Workers → 旧 Worker → Settings → Domains & Routes 把 pool.aiao.io 加回去，再 revert 第 1 步的 PR。旧 Worker 要能用现在的库才行：它如果还是数据库升级之前的版本，退回去也同步不了。

5. 按上线清单第 7、8 步核对，提交 `requirements/evidence/releases.json`，把 [AGENTS.md](../../AGENTS.md) 与[决策](../decisions.md)里的线上地址改成新的。
6. 旧 Worker 至少留一周。确认没有访问后删除；删除会一起删掉它的 Durable Object 数据，**不可恢复**：

   ```bash
   wrangler delete --name aiao-rxdb-p2p # 改名前的 Worker
   ```
