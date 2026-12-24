# M1 上线清单

把 `main` 上还没部署的管理后台、限流与举报、回退加密、断点续传一起发布，并启用 pool.aiao.io。写于 2026-12-24，由 owner 执行；按顺序做，前一步没过不做下一步。

- 命令都在 `apps/dev-rx-p2p` 目录、同一个交互终端里执行。先 `alias wrangler='pnpm exec wrangler'`，再 `wrangler login`。
- 密钥与连接串用 `read -rs` 读进变量：粘贴后回车，屏幕上不显示，也不进 shell 历史。
- **第 5 步（升级数据库）到第 6 步（发布）之间不要停**：库一升级，线上旧网页的同步就停了，发布完才恢复。选没人用的时段。
- **退路以第 6 步为界**：发布之前，恢复备份、删掉新 secret 就回到原样；发布之后只能往前修，原因见第 6 步。

## 0. 定 Worker 的名字

仓库里的 `name` 与 R2 桶名在改名时一起换掉了，但线上从没用新名字发布过：正在服务的是 `aiao-rxdb-p2p` 与桶 `aiao-rxdb-p2p-files`（改名前的名字）。不先定下来，`wrangler secret` 和发布都会落到另一个空 Worker 上。

- **建议：改回线上的名字。** 开一个 PR，把 `wrangler.jsonc` 的 `name` 与 `bucket_name` 改成上面两个（行尾注释写「改名前的名字」，旧名审计才放行）。地址、secret、副本都不动。
- 要换新名字：先做[更名切换清单](worker-rename-checklist.md)，再回到第 1 步。

检查：合并后在最新的 `main` 上运行，列出的「正式发布前还要解决」应为空。

```bash
pnpm nx run dev-rx-p2p:deploy-check
```

回退：revert 这个 PR。

## 1. 备份数据库

连接串（含密码）在 Supabase 控制台 Connect 里取。备份含用户数据，不放进仓库。

```bash
read -rs POOL_DATABASE_URL
```

```bash
pg_dump "$POOL_DATABASE_URL" --format=custom --schema=public --schema=p2p --file="$HOME/pool-before-m1.dump"
```

检查：`pg_restore --list "$HOME/pool-before-m1.dump"` 里有 `p2p devices` 与 `p2p p2p_file_manifest` 的 `TABLE DATA`。回退：不需要，只读。

## 2. 写管理后台与邀请制的 secret

管理员先在线上注册，再到 Supabase 控制台 Authentication → Users 复制用户 id（不要用邮箱认定）；`service_role` key 在 Project Settings → API。

```bash
read -rs SUPABASE_SERVICE_ROLE_KEY && export SUPABASE_SERVICE_ROLE_KEY
```

```bash
ADMIN_USER_IDS='<用户 id，逗号分隔>' node scripts/admin-secrets.mjs | wrangler secret bulk
```

```bash
printf 'true' | wrangler secret put POOL_REQUIRE_ACTIVATION
```

检查：`wrangler secret list` 有六个：`SUPABASE_URL`、`SUPABASE_ANON_KEY`、`TICKET_PRIVATE_JWK`、`SUPABASE_SERVICE_ROLE_KEY`、`ADMIN_USER_IDS`、`POOL_REQUIRE_ACTIVATION`。写 secret 会用现有代码立即生成一个新版本，旧代码不读这三个，线上行为不变。

回退：`wrangler secret delete <名字>`，逐个删掉新加的三个。

## 3. 让 Supabase 认新域名

控制台 Authentication → URL Configuration：Site URL 改成 `https://pool.aiao.io`，Redirect URLs 加上它，workers.dev 的地址保留。回退：改回原值。

## 4. 确认域名没有被占用

```bash
dig +short pool.aiao.io
```

应没有输出。有输出说明已有 DNS 记录：先弄清用途再删，发布时 wrangler 不会问就把它覆盖。DNS 与证书由第 6 步建好，这里不手工加。

## 5. 升级数据库

```bash
node scripts/supabase-setup-sql.mjs --upgrade | pbcopy
```

在 SQL Editor 新建查询，整段粘贴执行。它是一个事务，报错就什么都没改；可以重复执行。**不要用不带 `--upgrade` 的那一份**：它会在旧库上另起一套系统表，旧的触发器和日志都接不上。

检查：`select public.rx_server_protocol();` 有返回值；`select count(*) from p2p.devices;` 与升级前相同。

回退（只在第 6 步之前有效，没有演练过）：有 Supabase 每日备份的，在 Database → Backups 恢复；没有的，用第 1 步的备份。

```bash
psql "$POOL_DATABASE_URL" -c 'DROP SCHEMA p2p CASCADE' && pg_restore --clean --if-exists --dbname="$POOL_DATABASE_URL" "$HOME/pool-before-m1.dump"
```

## 6. 发布 Worker 与网页

```bash
pnpm nx run dev-rx-p2p:deploy
```

**Worker 和网页必须一起上线**，这条命令就是一个版本带上两者。只换网页，服务器回退的断点续传会报错：旧 Worker 不支持只取文件的一段。不要单独上传静态资源，也不要灰度。

脚本先查 secret 与数据库，发布后等 pool.aiao.io 与 workers.dev 两个地址都换成这一次的版本（新域名签证书要几分钟），再把回滚点写进 `requirements/evidence/releases.json`。把这个文件提交进仓库。

回退：**这一次不能 `wrangler rollback`**。限流用了新的 Durable Object 类，Cloudflare 不允许跨过这种迁移回滚；库也已经升级，旧网页用不了。出问题就在 `main` 上修好再发一次。域名有问题时，在 Workers → Settings → Domains & Routes 删掉 pool.aiao.io，workers.dev 照常可用。从下一次发布起，记录里会给出能用的 `wrangler rollback <版本号>`。

## 7. 核对后台并发邀请码

1. 管理员登录 https://pool.aiao.io/admin ，账号、在线设备、服务器副本、举报、邀请码都能列出来。
2. 用一个普通账号登录：看不到「管理后台」，页面要求输入邀请码；激活后能共享和下载。
3. 给现有团队成员发码。换了域名，每个人都要重新登录、重新登记设备；旧地址下的本机副本不会跟过来，要重新共享。

回退：`printf 'false' | wrangler secret put POOL_REQUIRE_ACTIVATION` 关掉邀请制，立即生效。反过来，出事故时不发新码就能挡住新账号。

## 8. 在正式环境复验 POOL-US-101 AC1、AC2

两个浏览器各登录一个已激活的测试账号 A、B。准备一个 1 MiB 左右、开头是一段独特文字（下称哨兵）的文件，文件名也用独特的。

1. 开一个终端收 Worker 日志，保持运行：

   ```bash
   wrangler tail --format json | tee /tmp/pool-tail.log
   ```

2. 在 A 的开发者工具控制台粘贴下面这段，再勾选「同时保留服务器副本」共享文件，记下打印出来的内容密钥：

   ```js
   const generate = crypto.subtle.generateKey.bind(crypto.subtle);
   crypto.subtle.generateKey = async (...args) => {
     const key = await generate(...args);
     if (key.algorithm?.name !== 'AES-GCM') return key;
     const bytes = new Uint8Array(await crypto.subtle.exportKey('raw', key));
     console.log('hex', Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''));
     console.log('base64', btoa(String.fromCharCode(...bytes)));
     return key;
   };
   ```

3. **AC1**：在 B 的文件行上看 `data-source`，形如 `/api/files/enc/<哈希>`。直接从 R2 取这个对象，它的 SHA-256 应等于 `<哈希>`，且搜不到哨兵（输出 0）：

   ```bash
   wrangler r2 object get '<桶名>/files/enc/<哈希>' --remote --file /tmp/pool-copy.bin
   shasum -a 256 /tmp/pool-copy.bin
   grep -a -c '<哨兵>' /tmp/pool-copy.bin
   ```

   关掉 A，在 B 下载：卡片显示「服务器回退」，保存出来的文件与原文件 `shasum` 相同。

4. **AC2**：停掉第 1 个终端。第一条应大于 0（日志确实录到了这次传输），第二条应为 0：

   ```bash
   grep -c 'files/enc' /tmp/pool-tail.log
   grep -c -F -e '<哨兵>' -e '<文件名>' -e '<密钥 hex>' -e '<密钥 base64>' /tmp/pool-tail.log
   ```

5. 删掉 `/tmp/pool-tail.log`、`/tmp/pool-copy.bin`，把日期、版本号与结果写进[验收记录](../verification-report.md)，POOL-US-101 就可以关闭。

没过就不要继续邀请用户：关不掉的泄漏按事故处理，在 `/admin` 删掉相关副本，修好再发。

## 9. 清理测试账号

在 `/admin` 做，不手写 SQL：

1. 「账号」里逐个核对邮箱，删除测试账号。会一起清掉设备登记、持有声明和信封。
2. 「服务器副本」里删除测试文件，以及加密上线之前留下的明文副本（地址不带 `enc/` 的那些）。

回退：**删除不可恢复**。拿不准的账号先封禁，封禁可以解除。
