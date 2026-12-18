# @aiao/rx-plugin-team

团队成员、邀请与协作实时的平台参考实现（Supabase）。规则取自 Admin 协作包的现行版本，做成可复用的一份：

- **成员与六项权限**（`read / edit / comment / review / merge / manage`）：授予不能超出授予者自己的权限，也不能调整权限比自己多的成员；团队里至少留一名有效的 `manage` 成员（撤掉最后一名的 `manage`、移出他、他自己退出都被拒）；每次改权限，成员的权限代次加一。
- **授权快照**：`rx_caller_grants()` / `rx_caller_scopes()` 从成员表派生（作用域键 `team:<团队>`，另有调用者自己的 `user:<uid>`），只交出邮箱已验证的有效成员的作用域；Supabase 适配器连接与 `rx.grants.refresh()` 读的就是它。
- **邀请**：创建、重发（换令牌、旧链接失效）、撤销、预览、接受、拒绝；表里只存令牌摘要，只有服务端确认的已验证邮箱与邀请目标一致的登录用户能接受，一次性消费。
- **团队私有频道** `rx:team:<团队>`：只有团队的可读成员能加入（频道策略按授权快照判定）；服务端在事务里发 `changed`（修订号、类别与标识）与 `revoked`（被撤权的成员），成员变动由触发器自动发；频道上的 Presence 显示谁在线、正在看哪条记录。

成员表、授权快照与邀请这三部分由 [`@aiao/supabase-sql`](../supabase-sql/README.md) 的模板生成，不另写一份。

## 安装

```bash
pnpm add @aiao/rx-plugin-team @supabase/supabase-js
```

## 部署参考 SQL

参考 SQL 随包发布在 `sql/`，按顺序以迁移所有者执行（每个文件自带事务、可重复执行）：

| 文件                 | 内容                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `01-teams.sql`       | `rx_team` schema 与团队表（团队标识只用字母、数字、下划线与连字符）                                                        |
| `02-grants.sql`      | 成员表、`rx_caller_grants()` 与 `rx_caller_scopes()`（模板生成）                                                           |
| `03-invitations.sql` | 邀请表、`rx_team_invitation_preview()` 与邀请命令（模板生成）                                                              |
| `04-members.sql`     | `rx_team.ensure_team()`（部署方建团队与第一名管理员）、`rx_team_members()`、`rx_team_set_permissions()`、`rx_team_leave()` |
| `05-realtime.sql`    | 团队频道的广播与频道策略、成员变动触发器、服务端广播入口 `rx_team_broadcast()`（只授给 `service_role`）                    |

频道策略建在 `realtime.messages` 上：Realtime 首次连库建出它之后再执行（或重跑）`05-realtime.sql`。`02-grants.sql` 覆盖平台默认的 `rx_caller_grants()`，与平台日志同步 SQL 一起装时放在平台脚本之后。`@aiao/rx-plugin-team/server` 的 `teamMigrationFiles` 按顺序列出这五个文件。

团队由部署方建立（自助建团队不在范围内）：

```sql
SELECT rx_team.ensure_team('acme', 'Acme', '<管理员的 auth.users.id>', 'admin@acme.test');
```

## 客户端

```ts
import { aiaoRxPluginTeam, type AiaoRxPluginTeam } from '@aiao/rx-plugin-team';

rx.use(aiaoRxPluginTeam, { supabase });
const [team] = rx.getPlugins('team') as AiaoRxPluginTeam[];

// 成员与邀请命令：失败抛 TeamCommandError（code 是固定的错误码）
const members = await team.members.list('acme');
await team.members.setPermissions('acme', members[1].userId, ['read', 'edit'], members[1].generation);
const { token } = await team.members.invite('acme', {
  id: crypto.randomUUID(),
  email: 'new@acme.test',
  permissions: ['read', 'edit'],
  expiresAt: Date.now() + 7 * 86_400_000
});

// 团队私有频道：收到点名本会话成员的撤权事件时插件重读授权快照
const channel = team.channel('acme', { userId, sessionId: crypto.randomUUID() });
channel.join();
channel.view({ recordId: 'order-42' });
channel.state$.subscribe(state => render(state.status, state.presence));
```

`TeamChannel` 也可以不经插件直接用（`new TeamChannel(supabase, { teamId, session, onRevoked })`）。Angular / React / Vue 用各自的绑定包订阅同一个频道：`@aiao/rx-plugin-team-angular`、`@aiao/rx-plugin-team-react`、`@aiao/rx-plugin-team-vue` 的 `useTeamChannel(channel)`，三端字段同名同义。

### 错误码

`forbidden`（没有这项权限、授予超出自己的权限、邀请身份不满足）、`invalid`、`exists`、`conflict`（预期的代次或版本号已过期）、`state`（会失去最后一名 manage 成员，或邀请状态不允许）、`not_found`、`declined`、`voided`、`expired`；其余为 `unknown`，原始消息在 `detail`。

## 服务端

```ts
import { teamEventStatement } from '@aiao/rx-plugin-team/server';

await client.query('BEGIN');
// … 命令的写入 …
const { text, values } = teamEventStatement({
  teamId: 'acme',
  event: 'changed',
  revision: 7,
  kinds: ['orders'],
  ids: ['o-1']
});
await client.query(text, values); // 提交才发，回滚不发
await client.query('COMMIT');
```

`./server` 零依赖，Node 与 Edge Function（Deno）都能导入；前端产物不引入它。

## 网络中断

关掉页面或离开频道，其他成员立即收到离开；网络中断（没有 FIN）时，在线状态由 Realtime 的空闲超时移除（约一分钟）。

## 验收

`pnpm nx run rx-plugin-team:test-stack` 起一个一次性 Supabase 栈（不碰本 checkout 的共享测试栈）、只装本包的参考 SQL，经 PostgREST 与 Realtime 跑成员、邀请、撤权、在线成员与频道授权的用例，跑完整栈删除。`pnpm nx run rx-plugin-team:generate-sql` 从模板重新生成 `02`、`03` 两份。
