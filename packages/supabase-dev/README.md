# @aiao/supabase-dev

Supabase 产品的本地开发与验收配套（Node 端，零依赖）：幂等初始化、一次性隔离栈、开发导航与固定端口。产品自己的数据——预置账号、工作台、服务清单、导航页模板——都经参数注入，本包只提供机制。

| 能力           | 导出                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 幂等初始化     | `@aiao/supabase-dev/sql`：`ensureRows`、`withBootstrapLock`、`rolePasswordStatement`、`scramVerifier`；`ensureAuthUsers` |
| 一次性隔离栈   | `runIsolatedStack`                                                                                                       |
| 开发导航       | `createDashboardServer`、`listenLoopback`、`renderTemplate`、`escapeHtml`、`probeHttp`、`probeTcp`、`latestCode`         |
| 固定端口与常驻 | `checkPorts`、`assertPortAvailable`、`untilStopped`                                                                      |

## 安装

```bash
pnpm add -D @aiao/supabase-dev
```

## 幂等初始化

稳定键初始化走唯一约束上的原子 upsert：`INSERT … ON CONFLICT (<稳定键>) DO NOTHING`，已有的行（含被修改过的）原样保留，重复或并发执行都不产生重复记录。并发启动的初始化经事务级咨询锁串行，挡住 `ALTER ROLE` 这类并发会报 `tuple concurrently updated` 的语句。服务角色的口令只以 SCRAM-SHA-256 校验值发给数据库，明文不出现在 SQL 与数据库日志里。

```ts
import { ensureRows, rolePasswordStatement, withBootstrapLock } from '@aiao/supabase-dev/sql';
import pg from 'pg';

const client = new pg.Client(process.env['OWNER_DATABASE_URL']);
await client.connect();
await withBootstrapLock(client, 'my-app-bootstrap', async () => {
  await ensureRows(client, {
    table: 'app.workspaces',
    key: ['team_id', 'app_id'],
    rows: [{ team_id: 'local', app_id: 'assets', name: '本地工作台' }]
  });
  await client.query(await rolePasswordStatement('app_service', process.env['SERVICE_PASSWORD'] ?? ''));
});
await client.end();
```

`@aiao/supabase-dev/sql` 只用 WebCrypto 与标准库，Edge Function（Deno）里也能导入；`ensureAuthUsers(emails, { supabaseUrl, serviceKey })` 在本地 Auth 里备好邮箱已验证的测试账号（已有的保留 ID，只重新确认邮箱）。

## 一次性隔离栈

起栈 → 按调用方给的安装集装 SQL → 跑验收 → 删除。成功、步骤失败、起栈失败与收到 SIGINT / SIGTERM 时都删栈（只删一次），不依赖共享测试库，跑完无残留。必需步骤（如装迁移）失败时后面的步骤不再执行；非必需步骤失败时其余核对照常执行、一次报全。

```ts
import { runIsolatedStack } from '@aiao/supabase-dev';

const result = await runIsolatedStack({
  up: () => run('supabase', ['start', '--workdir', stackDir]),
  down: () => run('supabase', ['stop', '--no-backup', '--workdir', stackDir]),
  steps: [
    { name: 'install', required: true, run: () => applyMigrations(databaseUrl) },
    { name: 'e2e', run: () => run('pnpm', ['exec', 'playwright', 'test']) }
  ]
});
for (const failure of result.failures) console.error(failure);
process.exitCode = result.ok ? 0 : 1;
```

## 开发导航

`createDashboardServer({ render, status, codes, reset? })` 提供 `/`（导航页）、`/status.json`（服务状态）、`/codes.json`（测试账号的最新验证码）与 `/reset-data`（同源 POST 重置数据）。安全边界：

- **只监听 127.0.0.1**：用 `listenLoopback(server, port)` 监听固定端口，被占用时报错不换号；
- **只接受回环 Host 头**（`127.0.0.1:<端口>`、`localhost:<端口>`、`[::1]:<端口>`），其余一律 403，挡住 DNS 重绑定；
- 响应不缓存、不带来源、CSP 限制脚本与嵌入；重置只接受 Origin 与 Host 一致的 POST，同一时间只跑一次；
- 页面里可能有本机数据库口令，所以导航只在本地开发时运行、**不进任何构建产物**；service role key、JWT 密钥这类能越权的密钥不要放进页面。

验证码从本地收件服务（Supabase CLI 栈自带的 inbucket）读取：`latestCode(email, { mailUrl, subject })` 返回该邮箱最新一封指定标题邮件里的 6 位验证码。

## 固定端口与常驻脚本

- `checkPorts([{ name, port, host? }])` 并行检查、一次报全：端口被占用时报出占用者（pid、命令与目录），**不换号**；
- `untilStopped(stop)` 让常驻脚本在收到 SIGINT / SIGTERM、或启动者消失（被 SIGKILL 后进程被系统收养）时调用一次 `stop`，固定端口不会被孤儿进程占住。

## 验收

```bash
pnpm nx run supabase-dev:test            # 单测
pnpm nx run supabase-dev:test-postgres   # 一次性 postgres 容器上的幂等初始化与隔离栈（跑完无残留）
```

## License

MIT
