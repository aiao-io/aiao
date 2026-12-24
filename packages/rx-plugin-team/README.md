# @aiao/rx-plugin-team

团队成员、邀请与协作实时的平台参考实现（Supabase）。规则取自 Admin 协作包的现行版本，做成可复用的一份：

- **成员与六项权限**（`read / edit / comment / review / merge / manage`）：授予不能超出授予者自己的权限，也不能调整权限比自己多的成员；团队里至少留一名「最后一名管理员」——有效且持有团队配置的权限集合的成员，默认集合只有 `manage`（让这样的成员从一名变成零名的改权限、移出与退出都被拒，见下文「成员规则」）；每次改权限，成员的权限代次加一。
- **授权快照**：`rx_caller_grants()` / `rx_caller_scopes()` 从成员表派生（作用域键 `team:<团队>`，另有调用者自己的 `user:<uid>`），只交出邮箱已验证的有效成员的作用域；Supabase 适配器连接与 `rx.grants.refresh()` 读的就是它。平台默认的 `rx_caller_grants()` 单独一个文件，应用有自己的授权口径时可以不装、在成员表上定义自己的（见「[应用独占授权函数](#应用独占授权函数)」）。
- **邀请**：创建、重发（换令牌、旧链接失效）、撤销、预览、接受、拒绝；表里只存令牌摘要，只有服务端确认的已验证邮箱与邀请目标一致的登录用户能接受，一次性消费。团队可以把邀请能授予的权限限定为几个组合（角色预设）；持有 `manage` 的成员能读本团队的邀请列表（US-341）。
- **团队私有频道** `rx:team:<团队>`：只有团队的可读成员能加入（频道策略按授权快照判定）；服务端在事务里发 `changed`（修订号、类别与标识）与 `revoked`（被撤权的成员，写明其中谁仍持有 read），成员变动由触发器自动发，上传成功之后发 `refs`（US-343）；频道上的 Presence 显示谁在线、正在看哪条记录，以及应用登记的在线字段（如在看的 PR 与所在分支）。
- **提交图的远端交换**（US-321）：提交、提交变更与引用存在服务端、按分区（团队 × 应用）隔离；上传经命令入口按预期头比较交换，校验父链、作者与内容指纹，同一操作 ID 幂等；下载经只读函数按页、父先于子，与工作树的 `exportCommits()` / `importCommits()` 直接对接，跨设备保留提交身份（ID、父链、作者、指纹）。
- **仅经 PR 写入**（US-322）：分区登记工作台（schema 清单与合并规则）之后，清单里的实体只经数据 PR 改变共享数据——主干只经合并命令推进；服务端生成不可变的合并候选（绑定 B / S / T、冲突选择、结果摘要、schema 版本与规则版本），三方字段级合并与冲突裁决、按清单检查（必填、唯一、引用、取值，以及类型、格式、范围与步长）、审核聚合（要求修改阻塞、不能自审、批准随权限代次失效、审批阶段），一个事务原子合并并写审计；合并提交经提交交换下载回各端。合并的形状按工作台配置：默认双父合并提交，可设为压缩合并（US-336），主干只写单父版本、下载按主干序号分页、客户端落地单父的合并。

成员表、授权快照与邀请这三部分由 [`@aiao/supabase-sql`](../supabase-sql/README.md) 的模板生成，不另写一份。

## 安装

```bash
pnpm add @aiao/rx-plugin-team @supabase/supabase-js
# 提交图的远端交换另要工作树插件与历史插件（建分支、切分支走 rx.versionManager，由 @aiao/rx-plugin-history 提供）
pnpm add @aiao/rx-plugin-working-tree @aiao/rx-plugin-history
```

## 部署参考 SQL

参考 SQL 随包发布在 `sql/`，按顺序以迁移所有者执行（每个文件自带事务、可重复执行）：

| 文件                    | 内容                                                                                                                                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01-teams.sql`          | `rx_team` schema 与团队表（团队标识只用字母、数字、下划线与连字符；团队的两项成员规则配置）                                                                                                                                        |
| `02-members-scopes.sql` | 成员表 `rx_team.members` 与 `rx_caller_scopes()`（模板生成）；不创建、不替换 `rx_caller_grants()`                                                                                                                                  |
| `03-invitations.sql`    | 邀请表、`rx_team_invitation_preview()` 与邀请命令（模板生成）                                                                                                                                                                      |
| `04-members.sql`        | `rx_team.ensure_team()`（部署方建团队与第一名管理员）、`rx_team.set_member_rules()`（部署方设成员规则）、`rx_team_members()`、`rx_team_set_permissions()`、`rx_team_leave()`；邀请的权限组合检查与邀请列表 `rx_team_invitations()` |
| `05-realtime.sql`       | 团队频道的广播与频道策略、成员变动触发器（撤权写明是否失去 read）、服务端广播入口 `rx_team_broadcast()`（授给 `service_role`，命令入口的角色在 `06` 里授予）                                                                       |
| `06-commits.sql`        | 提交、提交变更、引用与幂等回执四张表；命令入口的角色 `rx_team_commands`（也能执行 `rx_team_broadcast()`）与上传之后的通知 `rx_team.commit_event()`；只读投影 `rx_team_refs` 与 `rx_team_commit_page()`                             |
| `07-pulls.sql`          | 仅经 PR 写入：工作台、主干内容、PR、候选、审核、审计与回执；命令入口锁团队行、读成员与发通知的定义者函数（US-322）                                                                                                                 |
| `08-default-grants.sql` | 平台默认的 `rx_caller_grants()`（模板生成）：作用域键 `team:<团队>` 与 `user:<uid>`。**可以不装**：应用定义自己的授权函数时跳过，前提是它给出 `team:<团队>`                                                                        |

频道策略建在 `realtime.messages` 上：Realtime 首次连库建出它之后再执行（或重跑）`05-realtime.sql`。`08-default-grants.sql` 覆盖平台日志同步 SQL 里的 `rx_caller_grants()`，两套一起装时放在平台脚本之后。`@aiao/rx-plugin-team/server` 的 `teamMigrationFiles` 按顺序列出这八个文件，最后一个就是 `teamDefaultGrantsFile`。

### 应用独占授权函数

同一个库里既装团队 SQL、又有自己授权口径的应用（例如一个工作区既按团队、又按团队 × 应用授权）装 `01`～`07`，**不装** `08-default-grants.sql`，在它们之后用自己的迁移定义 `public.rx_caller_grants()`：

- **签名与返回列不变**：`RETURNS TABLE (scope text, permissions text[])`，一个作用域一行，`authenticated` 执行；读 `rx_team.members`（`can_read` 为真的行）。
- **必须给出 `team:<团队>`**：平台的读取函数（`rx_team_refs`、`rx_team_commit_page()`、`rx_team_members()`）与团队私有频道的策略都按 `'team:' || 团队 = ANY(rx_caller_scopes('read'))` 判读权，缺这一行时它们对该成员都读不到。另给的作用域键（例如 `team:<团队>:app:<应用>`）照样出现在 `rx_caller_scopes()` 里，应用自己的 RLS 按它写。
- **安装顺序**：`01`～`07` → 应用的授权函数。`02-members-scopes.sql` 建 `rx_caller_scopes()` 时不要求授权函数已经存在（函数体推迟到第一次调用时解析）；授权函数装上之前调 `rx_caller_scopes()` 报函数不存在，不会当成空授权。
- **升级与重跑**：重跑 `01`～`07` 不创建、不替换、不改授权函数的定义与执行权，应用的版本一直生效；只是不要把 `08-default-grants.sql` 放进应用的安装集，否则它会把应用的函数换回平台默认。

```sql
-- 应用的迁移：在 01～07 之后执行
CREATE OR REPLACE FUNCTION public.rx_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT s.scope, s.permissions FROM (
      SELECT 'team:' || m.team_id AS scope, m.permissions            -- 平台按它判读权
      FROM rx_team.members m WHERE m.user_id = auth.uid()::text AND m.can_read
      UNION ALL
      SELECT 'team:' || m.team_id || ':app:' || a.app_id, m.permissions  -- 应用自己的 RLS 按它判读写
      FROM rx_team.members m JOIN app.team_apps a ON a.team_id = m.team_id
      WHERE m.user_id = auth.uid()::text AND m.can_read
    ) s
    ORDER BY 1;
END
$$;
REVOKE ALL ON FUNCTION public.rx_caller_grants() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_caller_grants() TO authenticated;
```

团队由部署方建立（自助建团队不在范围内）：

```sql
SELECT rx_team.ensure_team('acme', 'Acme', '<管理员的 auth.users.id>', 'admin@acme.test');
```

### 成员规则

每个团队有两项成员规则（US-341），只由部署方以迁移所有者经 `rx_team.set_member_rules()` 设置，客户端没有写它们的入口：

- **最后一名管理员须持有的权限集合**（默认 `{manage}`，必含 `manage`）：改权限、移出与退出时，这次改动让「有效且持有整个集合的成员」从至少一名变成零名就以 `state` 拒绝，细节写明这个集合；从两名变成一名不受影响。这一条排在「不能调整权限比自己多的成员」之前判。
- **邀请可授予的权限组合**（默认不限：邀请人权限之内、含 `read` 的任意组合）：邀请（创建与重发）的权限按集合不等于其中任何一组时以 `invalid` 拒绝，细节列出允许的组合。每个组合都须含 `read`。

```sql
-- 至少留一名六项俱全的管理员；邀请只能是五个角色预设之一
SELECT rx_team.set_member_rules('acme',
  ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage'],
  '[["read","edit","comment","review","merge","manage"], ["read","edit","comment","review","merge"],
    ["read","edit","comment"], ["read","comment","review"], ["read"]]'::jsonb);
```

函数把两项配置规整成按词表顺序、去重之后再存，与库里一样时不写团队行、返回 `false`（部署脚本重跑无变化），改了返回 `true`；设置时团队里须已有一名有效成员持有整个集合（否则 `state`），团队不存在为 `not_found`。第三个参数给 `NULL` 即不限邀请组合。邀请组合只在创建与重发时检查，配置之前发出、还未接受的邀请照常可用。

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
// 邀请列表：只有持有 manage 的成员读得到（其余调用者得到空表），不含令牌；状态 pending / accepted / declined / revoked / expired
const invitations = await team.members.listInvitations('acme');

// 团队私有频道：收到点名本会话成员的撤权事件时插件重读授权快照
const channel = team.channel('acme', { userId, sessionId: crypto.randomUUID() });
channel.join();
channel.view({ recordId: 'order-42' });
channel.state$.subscribe(state => render(state.status, state.presence));
```

`TeamChannel` 也可以不经插件直接用（`new TeamChannel(supabase, { teamId, session, onRevoked, presenceFields })`）。Angular / React / Vue 用各自的绑定包订阅同一个频道：`@aiao/rx-plugin-team-angular`、`@aiao/rx-plugin-team-react`、`@aiao/rx-plugin-team-vue` 的 `useTeamChannel(channel)`，三端字段同名同义。

### 频道上的事件与在线信息（US-343）

- **上传之后广播**：每次上传成功提交，频道收到 `changed`（`kinds: ['refs']`、`ids: [引用名]`），**不带团队修订号**（`revision` 为 `null`）——上传不锁团队行，拿不到修订号；客户端按「去读一下」处理，不靠修订号去重。上传被拒、重发同一操作 ID 都不发。
- **撤权写明是否失去 read**：`revoked` 带 `keepsRead`（其中仍持有 read、只被降级的成员）。`TeamChannel` 只在本会话的成员失去 read 时置 `revoked`；只被降级时不置，但照样调 `onRevoked`（插件据此重读授权快照，实体随快照变成只读）。别的成员失去 read 时，他的会话立即从 `presence` 去掉，不等在线超时；他的会话都离开频道之后不再记着他，重新加入的照常显示。不带 `keepsRead` 的事件（服务端经 `teamEventStatement` 发的、旧版参考 SQL 发的）按都失去了 read 算，与之前相同。
- **可扩展的在线信息**：应用在插件选项（或 `TeamChannel` 选项）里登记在线字段，`view()` 带上它们一并上报，`presence` 的每个会话带 `fields`（登记过的每个字段一项，没上报的为 `null`）。字段名至多 16 个、不重复，以字母开头、只含字母数字与下划线；取值是 `null` 或 1～256 个字符的字符串。发送前与接收后都按登记过滤：`view()` 带了未登记的字段或不合规的值直接报错、不上报；收到的在线信息里有未登记的字段或不合规的值，整条丢弃。不登记时与之前相同（`presence` 不带 `fields`）。

```ts
rx.use(aiaoRxPluginTeam, { supabase, presenceFields: ['prId', 'branchId'] });
const channel = team.channel('acme', { userId, sessionId: crypto.randomUUID() });
channel.join();
channel.view({ recordId: 'order-42', fields: { prId: 'pr-7', branchId: 'tasks/42' } });
channel.state$.subscribe(state => {
  if (state.revoked) lock(); // 失去了 read；只被降级时 lastRevocation.keepsRead 里有自己，不锁
  render(state.presence.map(session => [session.userId, session.fields?.['prId']]));
});
```

断开连接时插件离开它打开的全部频道：频道只离开、不结束（状态回到 `idle`，状态流照常），重新连接后可以再 `join()`。`channel.dispose()` 结束三条流，之后 `join()` 报错，要再加入就新开一个频道；已结束的频道交给三端的 `useTeamChannel` 时都停在最后的快照。

### 错误码

`forbidden`（没有这项权限、授予超出自己的权限、邀请身份不满足）、`invalid`（参数不合规，或邀请的权限不在团队允许的组合里）、`exists`、`conflict`（预期的代次或版本号已过期）、`state`（会失去最后一名持有「最后一名管理员」集合的成员，或邀请状态不允许）、`not_found`、`declined`、`voided`、`expired`；其余为 `unknown`，原始消息在 `detail`。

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

这条语句调 `public.rx_team_broadcast()`：`service_role` 与命令入口的角色 `rx_team_commands`（及其成员，US-343）能执行，应用自己的类别（如 `notices`）照样经它发，载荷照旧只有修订号、类别与标识；客户端角色执行不了。应用另有自己的服务端角色时，由应用的迁移授予执行权（`GRANT EXECUTE ON FUNCTION public.rx_team_broadcast(text, text, jsonb) TO <应用的角色>`，或让它成为 `rx_team_commands` 的成员），重跑参考 SQL 不收回。

`./server` 不导入 `node:` 模块与数据库驱动，Node 与 Edge Function（Deno）都能导入；它依赖 `@aiao/supabase-jwt`（验签）、`@aiao/error-reporting`（错误上报）与 `@aiao/rx-plugin-working-tree/exchange`（交换记录的解析与指纹）。前端产物不引入它。

## 提交图的远端交换

working-tree 只交付了本地一半（`exportCommits()` / `importCommits()`）；服务端一半在这里：命令入口收上传、只读函数给下载，与 Admin 协作包的提交通道同一套规则（epic-017 决策 1：TypeScript 领域引擎，Edge Function 与 Node 两个入口共用）。

### 规则

- **分区**：提交、提交变更、引用与回执都带团队与应用两个键（`{ teamId, appId }`），不同分区互不可见；读写权限按 `team:<团队>` 作用域判定（授权快照同一份）。上传要团队里带 `edit` 的有效成员（邮箱已验证），下载要可读成员。
- **根**：每个分区至多一个根（没有父的提交）。第一台设备上传的根就是这个分区的根（`exportCommits()` 不给 `afterCommitId` 时交出整条历史，含启用时写下的基线）；其余设备在**空库**上启用之后先拉取（`importCommits()` 把本机的基线换成服务端那一份），再提交、上传。
- **上传**：一批至多 100 个提交、请求体至多 4 MiB，父先于子，最后一个是新头。引用不存在时 `expectedHead` 为 `null`，链首要接在服务端已有的提交上（或是分区的第一个根）；引用存在时链首的父必须是 `expectedHead`，且它就是当前头，否则 `diverged` 并带回当前头。新提交的作者必须是调用者；内容指纹按平台规则（`@aiao/rx-plugin-working-tree/exchange`）复算；同一个提交 ID 已经存了另一份内容是 `conflict`。合并提交只由服务端写（US-322），上传里不收。
- **幂等**：同一操作 ID 在 30 天内重发返回原回执、不重复写；同一个 ID 配了别的请求或别的调用者是 `idempotency`。过期之后同一 ID 按新请求处理，提交仍按提交 ID 去重。
- **通知**（US-343）：上传成功提交时向团队频道发 `changed`（`refs`、引用名，不带团队修订号），经 `rx_team.commit_event()`，与上传同一个事务，回滚不发；不锁团队行，上传照旧不与成员命令、合并在团队行上串行。存储接口 `TeamCommitStore` 因此多了 `announceRef(teamId, ref)`，换别的数据库驱动时一并实现。
- **下载**：`rx_team_commit_page(团队, 应用, 引用, 已知提交, 每页个数)` 交出已知提交之后到头为止的一页（至多 100 个），父先于子，可以原样交给 `importCommits()`；返回一个 jsonb，不受 PostgREST `max-rows` 截断。已知提交要在这条引用的第一父链上（本机只从这条引用导入时恒成立），否则报 `ancestry`。合并提交与它带进来的侧枝在同一页、侧枝在前。不是可读成员时返回 `null`（客户端报 `forbidden`）。
- **工作台的主干按主干序号下载**（US-336）：引用是登记了工作台的分区的主干时，按 `rx_team.trunk_commits` 的主干序号取已知提交之后的合并提交，双父合并另带它的侧枝（按写入顺序在前），压缩合并压进去的分支提交不下发；页里的压缩合并另列在 `squashes`（主干上的版本、PR、候选引用、来源引用与合并时的来源头），页里没有时不带这一项。双父与单父的合并混存时照样成组下发。
- **成本**：上传只读这一批与链首的父，与历史长度无关；主干的下载只走主干序号与侧枝序号两个索引的区间、不展开祖先，成本只与要下发的主干提交有关；任务分支的下载每页从头沿第一父链走到已知提交，成本与「已知提交之后的提交数」成正比（见 US-321「已知边界」）。

### 客户端

```ts
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginTeam, type AiaoRxPluginTeam } from '@aiao/rx-plugin-team';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';

rx.use(aiaoRxPluginHistory);
rx.use(aiaoRxPluginWorkingTree);
rx.use(aiaoRxPluginTeam, { supabase, commands: { url: `${supabaseUrl}/functions/v1/rx-team-commits` } });
const [team] = rx.getPlugins('team') as AiaoRxPluginTeam[];
const sync = team.commitSync({ teamId: 'acme', appId: 'notes' });

// 推送当前分支在服务端之后的提交（远端头由应用记着：上次推送或拉取的结果里有；拉主干带 landing 时另记 landedTrunkHead，见下）
const pushed = await sync.push({ ref: 'tasks/42', expectedHead: remoteHead });
if (!pushed.ok) {
  // 别的设备先推进了：另存为新分支，从分叉点（服务端已有的最后一个提交）之后推到新引用，原提交身份不变
  await rx.workingTree.createBranchFromCommit('tasks-42-mine', localHead);
  await rx.versionManager.switchBranch('tasks-42-mine');
  await sync.push({ ref: 'tasks/42-mine', expectedHead: null, since: remoteHead });
}

// 拉取：按页下载、逐页导入当前分支
const pulled = await sync.pull({ ref: 'tasks/42', afterCommitId: remoteHead });

// 压缩合并的工作台（US-336）：拉主干时带 landing，主干导入本机的主干分支（当前分支不是它时不切换），
// 被合并的本机分支干净且是当前分支时切回主干；有未推送修改时留在分支上，结果写明。
// landedTrunkHead 由应用保存：上一次成功落地的拉取的 head，第一次为 null。不要用本机主干头，也不要用失败结果的 head
const landed = await sync.pull({
  ref: 'main',
  afterCommitId: landedTrunkHead,
  landing: { trunkBranch: 'main', branches: [{ branchId: 'tasks-42', ref: 'tasks/42', remoteHead }] }
});
if (landed.ok) {
  landedTrunkHead = landed.head;
  console.log(landed.landing?.merged); // [{ branchId: 'tasks-42', pullId, unpushed: false, returned: true, … }]
}
```

`push()` 按 100 个与 4 MiB 分批，操作 ID 由（分区、引用、预期头、这批提交）决定：超时重推就是同一个 ID，服务端返回原回执；服务端的头恰好是自己这一批里的某个提交（传上去了但回执丢了）时，从它之后接着传。`pull()` 每页导入之前读一次 `status()` 取三个捕获位，本机拒绝导入时停在那一页、带回 `importCommits()` 的结果。推送与拉取排队执行，状态流 `sync.state$` 交出进行中的操作、上一次的结果与错误；Angular / React / Vue 用各自绑定包的 `useTeamCommitSync(sync)` 订阅，三端字段同名同义。

带 `landing` 的拉取（US-336）按页里的 `squashes` 认出本机被合并的分支（来源引用对上 `branches` 里的一条）：分支上有未提交的条目、或分支头不是 `remoteHead` 即「还有未推送修改」，修改留在分支上、不切换；没有未推送修改且是当前分支时切回 `trunkBranch`（它已经快进到这次合并）。落地只在拉取结束时做一次，切换分支也只发生在这时：下载期间保存的修改仍在来源分支上。某页被拒或下载抛错时，先落地已经导入的各页，再交回这个失败（落地又抛错时打到控制台，不盖住原来的失败）；没有成功的拉取不交 `landing`。因此 `afterCommitId` 要给应用自己保存的「上一次成功落地的拉取的 `head`」：失败的拉取可能已经把本机主干推进了几页，从本机主干头或失败结果的 `head` 接着拉，就不再报出这几页里的合并。从原来的 `afterCommitId` 再拉一次，已导入的提交不重复写入，结果列出全部已合并的分支。结果的 `landing` 写明拉取之后的当前分支与每条被合并的本机分支（`pullId`、候选引用、主干上的版本、合并时的来源头、`unpushed`、`returned`），三端绑定的 `landing` 是同一份（`teamCommitLandingOf(lastPull)`）。切换分支用历史插件的 `rx.versionManager.switchBranch`：`team.commitSync()` 在本库装了历史插件时给出本机的分支操作，没装时带 `landing` 的拉取直接报错。

只要上传与下载、不经工作树时直接用 `TeamCommitClient`（`team.commits`）：`upload()`、`download()`、读头的 `head()`（只读投影 `rx_team_refs`），以及按操作 ID 查自己上传回执的 `receipt()`（US-342，见下文「只读查询」）。失败抛 `TeamCommitError`，`code` 是固定的错误码：`unauthenticated`、`forbidden`、`invalid`（`details.problem` 指明哪一种，如 `fingerprint_mismatch`）、`limit`、`not_found`、`ancestry`、`conflict`、`idempotency`、`unavailable`（按原请求、同一个操作 ID 重试）、`internal`；`diverged` 不抛，是 `upload()` 的 `{ ok: false, head }`。细节只带枚举、位置与 ID，不带提交内容。

### 部署命令入口

命令入口以专用数据库角色连库（不是 postgres 或 service_role）：

```sql
CREATE ROLE rx_team_api LOGIN PASSWORD '<口令>' IN ROLE rx_team_commands;
```

两个入口读同一组环境变量：`RX_TEAM_JWKS_URL`（生产，ES256 / RS256）与 `RX_TEAM_JWT_SECRET`（本机隔离栈的 HS256）恰好一个，用 JWKS 时 `RX_TEAM_JWT_ISSUER` 必填；`RX_TEAM_ALLOWED_ORIGINS`（浏览器来源，逗号分隔）；`RX_TEAM_DATABASE_URL`（上面那个角色，生产经 Supavisor 的 transaction 模式）；可选的 `RX_TEAM_RELEASE` 与 `RX_TEAM_ERROR_REPORT_URL`（错误收集器，`@aiao/error-reporting`）。不用 `SUPABASE_` 前缀：Supabase 不接受这个前缀的函数密钥。

Supabase Edge Function（`supabase/functions/rx-team-commits/index.ts`）：

```ts
import pg from 'npm:pg';
import { pgCommitDatabase, teamCommitHandlerFromEnv } from 'npm:@aiao/rx-plugin-team/server';

const env = Deno.env.toObject();
const pool = new pg.Pool({ connectionString: env.RX_TEAM_DATABASE_URL, max: 3 });
Deno.serve(
  teamCommitHandlerFromEnv(env, { database: pgCommitDatabase(pool), entry: 'edge', basePath: '/rx-team-commits' })
);
```

Node：

```ts
import { createServer } from 'node:http';
import pg from 'pg';
import {
  pgCommitDatabase,
  teamCommitHandlerFromEnv,
  teamCommitNodeListener,
  teamCommitNodeServerOptions
} from '@aiao/rx-plugin-team/server';

const pool = new pg.Pool({ connectionString: process.env.RX_TEAM_DATABASE_URL, max: 10 });
const handler = teamCommitHandlerFromEnv(process.env, { database: pgCommitDatabase(pool), entry: 'node' });
createServer(teamCommitNodeServerOptions, teamCommitNodeListener(handler)).listen(8088);
```

`teamCommitNodeServerOptions` 把空闲长连接留 65 秒、收齐请求头的期限 66 秒。`node:http` 默认 5 秒（另加 1 秒余量）就关空闲连接；客户端或代理复用一条空闲连接，正赶上服务端关它时，请求会在半路断掉，客户端只看到连不上（`unavailable`）。代理的空闲期常见 60 秒；Node 的 fetch 在事件循环被长任务卡住时，也可能复用空闲超过 5 秒的连接。

提交交换的接口是 `POST <入口>/teams/:teamId/apps/:appId/commits`，数据 PR 的接口见下文「仅经 PR 写入」；`./server` 另交出领域引擎（`parseTeamCommitUpload`、`uploadTeamCommits` 与数据 PR 的命令）与存储接口，换别的数据库驱动时实现 `TeamPullDatabase` 即可。

## 仅经 PR 写入

规则取自 Admin 协作契约 C04～C06（epic-017 决策 1、3）：领域引擎是 TypeScript，与提交交换同一个命令入口（Edge Function 与 Node 共用）；合并规则平台给默认、应用按工作台配置，任何配置都不放宽候选绑定、审核聚合与唯一写入口。

### 工作台

一个分区（团队 × 应用）一个工作台：主干名（默认 `main`）、schema 清单与合并规则。清单列出「仅经 PR」的实体与它们的字段规则（`required`、`unique`、`references`、`values`，以及 US-340 的取值规则 `type`、`format`、`min`、`max`、`step`；系统字段默认 `id` 与审计字段），可以用 `teamSchemaOf([Price, Category], 版本)` 由实体声明生成（它只生成前四种规则）。登记与改规则只有 `manage` 成员能做（schema 也可以只由部署登记，见下文「schema 由部署登记」）：

- **登记 schema 版本**（`registerSchema`）：版本号只增不减；现有共享数据（主干内容）必须全部通过新版本的检查，否则以 `invalid`（`schema_violations`）拒绝并列出不合法的记录（至多 100 条，带总数）。第一次登记即建工作台，那时主干还不能有不经合并写下的提交。
- **取值规则**（US-340）：`type` 是 `string`、`number`、`integer`、`boolean` 或 `date`（`boolean` 也收 SQLite 系后端落库的 `0` / `1`，`date` 是以 `YYYY-MM-DD` 开头、日历上存在的日期文本），不是即 `type` 发现；`format` 只配 `string`，是 `email`、`url`、`phone` 或 `uuid`，不符合即 `format` 发现；`min`、`max`、`step` 只配 `number` / `integer`，越界或不在以 `min`（缺省 0）为起点的步长刻度上即 `range` 发现。判定与 `@aiao/rx` 的字段取值校验相同，声明了 `type` 时 `values` 与唯一同一套规范化比较（见下一条）；一个字段至多一条发现（按类型、`values`、格式、范围取第一条）；空值（不存在、`null`、空串）只归 `required` 管。只含空白的文本（`trim()` 之后为空串）缺省当作取值；清单带 `blankText: 'empty'` 时同样算空，必填报 `required`、其余规则都不查（US-340 的后续）。配错的规则（格式配在非文本上、上下界配在非数值上、`min` 大于 `max`、`step` 不大于 0、`blankText` 不是 `'value'` / `'empty'`）以 `invalid_schema` 拒绝整份清单。
- **规范化的唯一值**（US-340）：声明了 `type` 的唯一字段按规范化之后的取值比较。`boolean` 的 `1` 与 `true`、`0` 与 `false` 相同；`date` 的有确定时刻的文本（只有日期按 UTC 零点，或带 `Z` / `±HH:mm`）按时刻比较，`2026-12-18T08:00:00+08:00` 与 `2026-12-18T00:00:00.000Z` 重复；不带时区的日期时间原样比较。不带 `type` 的唯一字段照旧按原值比较。PostgreSQL 上布尔照旧走 `fields` 的索引；唯一的日期字段另按前后一天的日期前缀取候选，只扫这个实体的行。

```ts
const schema = {
  version: 2,
  entities: [
    {
      namespace: 'public',
      entity: 'Price',
      fields: [
        { name: 'sku', required: true, unique: true },
        { name: 'stock', type: 'integer', min: 1, max: 100 },
        { name: 'contact', type: 'string', format: 'email' },
        { name: 'launch', type: 'date', unique: true }
      ]
    }
  ]
};
```

- **合并规则**（`setPolicy`，带预期的规则版本）：`stages` 是审批阶段（至多 20 个；名字、所需人数 1～100、可选的指定审核人，以及标识 `id` 与前置 `after`），`keepApprovals` 是「保留已有批准」的开关（默认关，零个阶段时不能开）。主干保护档位由阶段推出：零个阶段是 `direct`（合并仍要候选、检查与无阻塞意见，只是不要批准）、一个阶段一人不指定是 `review`（平台默认）、其余是 `staged`。每次修改规则版本加一、写审计，进行中的候选与批准随之过期。应用也可以在命令入口上给 `defaultPolicy`，作为工作台第一次登记时的规则。
  - **合并的形状**（US-336）：`mergeMethod` 不带即 `merge`（双父合并提交，与之前相同）；设为 `squash` 即压缩合并，见下文「数据 PR 的生命周期」第 5 步。改它与改阶段一样走 `setPolicy`（要 `manage`、规则版本加一、写审计）；已经写下的合并提交不改写，两种形状可以混存在同一条主干上。
  - **阶段前置**（US-337）：`after` 列出前置阶段的 `id`，只能引用排在它前面的阶段（不成环、不引用自身、不重复），`id` 在规则里不重复；不合格时以 `invalid` 拒绝，`details.field` 指到出问题的项（如 `policy.stages[2].after[0]`）、`details.stage` 是那个阶段的标识。没有前置的阶段同时入座：业务与财务可以同时审，法务写 `after: ['business', 'finance']` 等两者都凑齐。
  - **指定审核人**：设规则时必须都是持有 `review` 的有效成员（命令在事务里以 `FOR SHARE` 读他们的成员行），否则以 `invalid`（`invalid_reviewers`）拒绝，`details.reviewers` 按在规则里第一次出现的顺序逐个列出（`not_member`：不在团队里、已停用、邮箱未验证或没有 `read`；`needs_review`：没有 `review`）。之后审核人失去 `review`，他的批准随权限代次不再计数，规则本身照样有效。
  - **旧形状**：`id` 与 `after` 要么每个阶段都带、要么都不带。都不带的规则（本故事之前登记的，平台默认规则也是）原样存下，命令也原样交回；读工作台与读 PR 时按先后推出（`teamApprovalStagesOf()`：标识取阶段名、前置是前一个阶段），行为与之前相同，`stage_waiting` 照旧列出阶段名。
  - **名字与长度**（Admin D-44，ADMIN-US-290 阶段 C 的平台后续 P4）：阶段名不是空白、至多 10000 个字符；旧形状的阶段以名字为标识，名字不能重复，每个阶段都带 `id` 时阶段之间允许同名（按标识区分）。PR 的标题（建 PR、一步送审、一键合并与改标题）同样至多 10000 个字符，审核、撤销与批准并合并的理由与 PR 的描述也是至多 10000 个字符。

```ts
await pulls.setPolicy(partition, {
  expectedRevision: workbench.policyRevision,
  policy: {
    stages: [
      { id: 'business', name: '业务', minimum: 1, reviewers: [], after: [] },
      { id: 'finance', name: '财务', minimum: 1, reviewers: [financeLead], after: [] },
      { id: 'legal', name: '法务', minimum: 1, reviewers: [counsel], after: ['business', 'finance'] }
    ],
    keepApprovals: false
  }
});
```

### 数据 PR 的生命周期

1. **任务分支**：设备在本地任务分支上提交，经提交交换推到 `tasks/...` 之类的引用（推到主干在本机与服务端都被拒，`forbidden` / `protected_ref`；只有主干还不存在时能以一个空的根建出它）。
2. **建 PR**（`create`，要 `edit`）：同一条来源引用同时至多一个打开着的 PR（草稿也算）；之后往来源引用追加提交即追加到 PR。可带描述、建为草稿（US-339，见下文「预览生命周期」）。PR 标识默认由服务端生成 UUID；`create` 与 `submit` 也可以带客户端选定的 `pullId`（1～128 位字母、数字、下划线与连字符，与 `pulls/:pullId` 路径、列表游标同一口径，Admin ADMIN-US-290 阶段 C 的平台后续 P1）：这个分区里已有同标识的 PR（打开、关闭或已合并）即 `state`（`pull_id_taken`，在团队行的锁下核对、排在 `pull_exists` 之后），`mergeBranch` 带它是 `invalid`（`field: pullId`）；不带时请求指纹与之前相同。
3. **生成候选**（`generateCandidate`，PR 作者带 `edit` 或带 `merge` 的成员，带预期的 PR 修订号；只有 `review` 的成员只能刷新已过期的候选，US-339）：服务端从来源头往回找共同起点 B（主干第一父链上的提交）、推出三方内容、三方字段级合并（与 Admin `mergeRecords()` 同一规则，系统字段从不冲突），按冲突选择（`source` / `target` / `custom`）裁决，再按清单检查合并结果。结果相对主干头改动的记录超过 `teamCandidateRecordLimit`（10000）条时当场以 `limit`（`too_many_records`，`details.count` 与 `details.limit`）拒绝、不写候选（US-339）。候选不可变，记下 B / S / T、冲突选择、剩下的冲突、结果摘要与摘要指纹、检查发现、schema 版本与规则版本。在已经合并过的任务分支上继续提交找不到可信的共同起点（`ancestry` / `already_merged`），要从主干头开新分支。
4. **审核**（`review`）：`approve` 只对当前、没有冲突、检查通过的候选接受；`request_changes` 阻塞合并，直到他本人批准或有 `manage` 与 `review` 的成员 `dismiss`（写理由、留审计；关闭而未合并的 PR 上同样可以撤销，US-339）。草稿上批准与要求修改都以 `state`（`draft`）拒绝。PR 作者、来源提交的作者与当前候选上手动填写取值的人不能批准（`self_review`）。批准按服务端接受的先后归入阶段（只能进前置都已凑齐的阶段，没有前置的阶段同时入座；一人只计一个阶段，名单指定本人的阶段优先），批准人的权限代次变了即不再计数。审核人合格的阶段里没有一个前置都已凑齐时，批准以 `blocked`（`stage_waiting`）拒绝，`details.waiting` 是他合格的第一个阶段直接或间接的前置里还没凑齐的阶段标识。读 PR 的 `stages` 每项带 `id`、`after` 与 `waiting`（这个阶段在等的阶段）。要求修改过的审核者失去审核权（被移除或收回了 `review`）之后，他的要求修改默认照样阻塞，等有 `manage` 与 `review` 的成员撤销；应用要让它随之失效时打开命令入口的 `onlyActiveReviewersBlock`，见下文「审核者失去审核权之后」。
5. **合并**（`merge`，要 `merge`，带候选、预期的来源头与主干头和幂等键）：一个事务里锁团队行 → 成员行 → PR 行 → 引用（与成员命令、上传同一组锁），重算候选并与摘要指纹比对（结果相对主干没有改动时以 `empty` 拒绝、不写空版本，US-339；草稿以 `state`、`draft` 拒绝），聚合审核；然后写合并提交（第一父原主干头、第二父来源头、单元是相对原主干头的增量、作者是合并人）、改主干内容、推进主干、改 PR、写审计与回执、向团队频道发 `changed`（`refs`、`pulls`）。任何一步失败整笔回滚；同一幂等键重试返回原回执。幂等键按调用者区分：别的成员用过同一个键不影响你（会话合并的键由 PR 与候选决定，团队里谁都推得出），同一个人以同一个键换了请求才是 `idempotency`。
   - **压缩合并**（US-336，`mergeMethod: 'squash'`）：合并提交只有一个父（事务内读到的主干头），种类是 `normal`，作者是合并人，单元是候选结果相对主干头的增量；主干上的这个版本带候选引用，分支上的提交不进主干的祖先链、不随主干下发，PR 的候选与合并审计记下合并时的来源头，分支上的版本与作者经它追溯。回执多一项 `squash`（主干上的版本、PR、候选引用、来源引用与来源头），审计细节多一项 `mergeMethod: 'squash'`。候选相对主干没有改动时没有可写的内容，与双父合并一样以 `empty`（`empty_result`，US-339）拒绝。批准、候选绑定、原子性与回避名单（按分支上的版本计）都不变。
   - **来源分支终态**：压缩合并过的来源引用不再收上传、不能再作 PR 的来源，以 `state`（`source_merged`，`details.pullId` 是合并它的 PR）拒绝；继续改就从主干开新分支。从它的提交另开引用照样能上传，但生成候选时找不到可信的共同起点（`already_merged`）。
6. **回到各端**：其他设备 `commitSync(...).pull({ ref: 'main', ... })` 把合并提交连同它带进来的侧枝导入本地主干（US-321）；压缩合并的工作台带 `landing` 拉取（上文「提交图的远端交换 · 客户端」）。

### 组合命令

五个常用的连续动作各是一条服务端命令（US-338），在一个事务里全有或全无，一条回执（按调用者区分）、一次团队频道通知；锁顺序不变（团队行 → 成员行 → PR 行 → 引用），候选绑定、审核聚合、回避名单与唯一写入口一条不放宽，规则与分开的单条命令相同：

- **一步送审**（`submit`，`POST pulls/submit`）：建 PR 并生成候选（没有冲突选择），带预期的来源头 `expectedSourceHead`：建 PR 时读到的来源头与候选绑定的来源头都必须是它，否则 `stale`（`source_moved`，`details.source` 是现在的来源头），PR、候选与回执都不写。有冲突也成功，候选带着冲突等作者裁决。交回 `{ pull, candidate }`。
- **一键合并**（`mergeBranch`，`POST pulls/merge-branch`）：只在 `direct` 档（别的档位 `forbidden`：`review_required`）；调用者同时持有 `edit` 与 `merge`，且是来源分支的作者，即新 PR 的掌舵人（平台默认是建 PR 的调用者，应用可经扩展的 `pullSteward` 收紧，比如只有分支的所有者，不是时 `forbidden`：`not_source_author`）。建 PR、生成候选、检查、合并一个事务：有冲突或检查有发现即 `blocked`（`details.reasons` 为 `conflicts` / `checks_failed`，`details.conflicts` 与 `details.findings` 列出它们），整笔回滚，不留打开的 PR 与候选。交回 `{ pull, candidate, merge }`，合并审计的 `details.trigger` 是 `merge_branch`。
- **批准并合并**（`approveAndMerge`，`POST pulls/:pullId/approve-merge`）：先核对调用者此刻持有 `merge`，再依次走批准（当前候选、回避名单、阶段名单与前置、审核修订号）与合并（预期的来源头与主干头、重算、聚合）；合并条件不全即 `blocked`，批准也不落。交回 `{ review, merge }`，合并审计的 `trigger` 是 `approve_merge`。
- **自动合并**（`autoMerge`，`POST pulls/:pullId/auto-merge`，带 `enabled` 与预期的 PR 修订号）：持有 `merge` 的成员对打开着的 PR 开启或关闭，PR 修订号加一。开启时 PR 的 `autoMerge` 记下开启者、他此刻的权限代次与来源头（`direct` 档没有批准可等、已开启再开、没开启就关都是 `state`）。之后某次**批准**写入时，审核事务的末尾复核：开启者仍是有效成员、持有 `read` 与 `merge`、权限代次未变（改过一次再改回也算变）、来源头未变。都满足且合并条件全部满足（与合并同一份推导，含扩展的阻塞）就在同一个事务里以开启者的身份合并（主干提交的作者与合并人都是开启者，审计的 `trigger` 是 `auto_merge`、`triggeredBy` 是这名审核者），审核结果带 `autoMerged`（合并的回执，回执是审核者的）；复核不过只记批准、清掉开启状态，结果带 `autoMergeLapsed`（`permission` / `source_updated`）；条件不全时开启状态保留：自动合并只在批准时触发，之后撤销要求修改、修好检查、重新生成候选都不触发。合并（含批准并合并）与关闭 PR 都清掉开启状态，重开不恢复。
- **一步转到目标状态**（`transition`，`POST pulls/:pullId/transition`，Admin ADMIN-US-290 E2 的平台后续 P-E5）：掌舵人（PR 作者带 `edit`，或扩展给的）或持有 `merge` 的成员把打开着或已关闭的 PR 转为 `to`——`review` 待审核、`draft` 草稿、`closed` 关闭，带预期的 PR 修订号，可顺带 `title` 与 `description`。依次执行用得上的单步：重开（已关闭的）→ 改标题与描述（带了的）→ 转草稿或待审核（与此刻不同的）→ 生成候选（`review`，可带 `resolutions` 与预期的来源头 `expectedSourceHead`，这两项只能随 `review` 带，否则 `invalid`）；`closed` 是改标题与描述 → 关闭。PR 修订号按单步逐次加一，任何一步不成整笔回滚。交回 `{ pull, candidate }`，没有生成候选时 `candidate` 是 `null`。目标就是此刻的状态时平台什么都不改（PR、候选与团队行都不写、不发通知），仍留一条回执、仍调扩展的 `afterCommand`；此时还带着标题、描述、冲突选择或来源头即 `state`（`invalid_transition`），不悄悄丢掉。已合并的 PR 不能转（`state`：`not_open`）。

```ts
// 一步送审：送审时来源被另一台设备推进了就是 stale，审核者不会看到作者没见过的内容
await team.pulls?.submit(partition, { sourceRef: 'tasks/42', title: '调价', expectedSourceHead: head });

// direct 档的「合并到主干」
await team.pulls?.mergeBranch(partition, { sourceRef: 'tasks/43', title: '改错字', expectedSourceHead: head43 });

// 会话：还没有 PR 时传 null，submit / mergeBranch 建出 PR 之后会话就跟着它
const session = team.pull(partition, null);
await session.submit({ sourceRef: 'tasks/42', title: '调价', expectedSourceHead: head });
if (session.snapshot.can.enableAutoMerge) await session.setAutoMerge(true);
if (session.snapshot.can.approveAndMerge) await session.approveAndMerge('看过了');

// 草稿写好了一步送审：改标题、转待审核、生成候选，要么都成要么都不成
const drafted = team.pull(partition, draftId);
await drafted.refresh();
await drafted.transition({ to: 'review', title: '春季调价', expectedSourceHead: head });
```

读 PR 的 `viewer.can` 多了三个入口：`approveAndMerge`（能批准、有 `merge`，且记下这份批准之后没有任何阻塞）、`enableAutoMerge`、`disableAutoMerge`。装了扩展时，组合命令是一条命令、一次 `afterCommand`：事件的 `command` 是 `submit`、`merge_branch` 或 `approve_merge`，`steps` 依次带着单步的事件（`create`、`candidate`、`review`、`merge`，形状与单条命令相同）；一步转到目标状态是 `transition`，`steps` 里是 `reopen`、`edit`、`draft`、`candidate`、`close` 中执行了的几步，PR 已经是目标状态时为空，另带转之前的 PR `before`；开关是 `auto_merge`；触发了自动合并或复核不过的审核事件另带 `autoMerge`（`{ outcome: 'merged', merge }` 或 `{ outcome: 'lapsed', lapse }`）。

### 审核者失去审核权之后

US-322 的后续（Admin ADMIN-US-290 阶段 E2）：批准人失去审核权之后，他的批准随即不计数；他留下的要求修改默认不同——照样阻塞，仍待有 `manage` 与 `review` 的成员写理由撤销（Admin 协作契约 C05）。应用的规则是两者对称时，打开命令入口的 `onlyActiveReviewersBlock`（默认关；`teamCommitHandler`、`teamCommitHandlerFromEnv` 与内存命令入口 `memoryTeamServer` 都有，直接调领域引擎时写在 `TeamPullContext` 上）：

- 审核者不再是带 `review` 的有效成员期间，他的要求修改不阻塞：读 PR（`blockers`、`changesRequestedBy`、`viewer.can`）、PR 列表与审核收件箱、批准、合并、批准并合并、最后一个批准触发的自动合并，以及交给扩展的 `mergeBlockers` 与审核事件的聚合，都是同一口径。
- 只是权限代次变了（例如多给了一项权限）照样阻塞；他恢复审核权之后重新阻塞。审核记录一条不改，推导每次按此刻的成员行判定。
- 不阻塞期间也没有可撤销的：撤销以 `state`（`nothing_to_dismiss`）拒绝，`can.dismiss` 是 `false`。
- 收回审核权不会当场触发自动合并：它照旧只在批准写入时触发。

```ts
const handler = teamCommitHandler({ database, verifier, origins, onlyActiveReviewersBlock: true });
```

### 预览生命周期

US-339：候选过期、审核中推送、草稿、接替分支与大改动的规则都在平台的事务里成立（Admin 协作契约 C04 修订、C10、C12）：

- **审核者刷新**（`generateCandidate`，`POST pulls/:pullId/candidates`）：只有 `review` 的成员可以刷新已过期的候选——PR 已有候选、不是草稿、不带冲突选择（带了 `forbidden`：`refresh_only`），候选仍是当前的时 `state`（`candidate_current`），以免随手重算让别人的批准失效；还没有候选时照旧 `forbidden`（`needs_steer`）。修订号先于「仍是当前的」核对：两人同时刷新时后到的得到 `conflict`，候选只生成一次。作者与持有 `merge` 的成员照旧随时可以生成、可以带选择。读 PR 的 `can.refreshCandidate` 照同一份条件。刷新一律不带冲突选择：过期的候选上作者做过的冲突选择不会带到刷新出的候选上，冲突在新候选上重新成为阻塞，需要作者重新选择。
- **审核中推送**（命令入口的 `regenerateOnPush`，默认关；`uploadTeamCommits()` 同名选项）：打开后，上传推进一个打开着、不是草稿的 PR 的来源引用时，在上传的同一个事务里不带冲突选择重算候选（有冲突也生成，冲突留给作者）、旧批准随新候选不再计数、关掉开启着的自动合并、PR 修订号加一；扩展的 `afterCommand` 在上传事件的 `regenerated` 里拿到前后的 PR 与候选、被关掉的自动合并和已批准的审核者（`approvedBy`），据它写「有新版本」之类的通知；上传失败（含扩展拒绝、重算超限）时这些都不发生。上传照旧不锁团队行，按「成员行 → PR 行 → 来源与主干引用（按名字排序）」加锁，与合并同一个次序，两者并发时先拿到 PR 行的一方做完（合并在先：PR 已合并、不再重算；上传在先：合并 `stale`）。草稿与已关闭的 PR 只让候选过期；不打开时与之前相同。重算在上传的事务里，候选计算的任一拒绝——改动超过记录数上限（`limit`：`too_many_records`）、来源离主干太远（`limit`：`task_too_long`）、历史不一致（`ancestry`）——都让整笔上传以同一个错误失败：这条分支长到超限之后，作者向它的推送一直失败，出路是先把 PR 转为草稿（`setDraft(true)`）或关闭（之后向这条分支的推送只让候选过期），或把 PR 改指别的来源。`TeamCommitSync` 一次推送按 100 个提交与请求体上限分成几批上传时，每批各在自己的事务里重算一次、PR 修订号各加一：中间批次的候选是过渡状态，上限也可能在中间某一批先碰到。上传先不加锁地按来源找正在审核的 PR，找的那一刻之后才建出、或才从草稿转为待审核的 PR 这一次不重算，候选照旧随推送过期。
- **关闭后撤销**：已关闭、未合并的 PR 上，持有 `manage` 与 `review` 的成员可以写理由撤销要求修改（`dismiss`，写审计）；按分支延续的要求修改由扩展的 `mergeBlockers` 计算时，撤销之后同一分支上新 PR 的阻塞随之消失。`can.dismiss` 对已关闭的 PR 照同一份条件。
- **描述与草稿**：`create` / `submit` 可带 `description`（至多 10000 字），`create` 可带 `draft: true`。草稿不能审核、不能合并、不能开启自动合并（都是 `state`：`draft`），审核中推送不为它重算；读 PR 的阻塞以 `draft` 开头。`edit`（`POST pulls/:pullId/edit`，带 `title` / `description` 至少一项，描述改成空串即去掉）与 `setDraft`（`POST pulls/:pullId/draft`，带 `draft`；转为草稿清掉开启着的自动合并）是掌舵人（PR 作者带 `edit`，或扩展给的）或持有 `merge` 的成员的命令，带预期的 PR 修订号、各加一。`TeamPull` 上的 `description` 与 `draft` 只在有描述、是草稿时出现。
- **改指来源**（`retarget`，`POST pulls/:pullId/retarget`，带 `sourceRef` 与预期的 PR 修订号）：掌舵人（带 `edit`）或持有 `manage` 的成员把打开着的 PR 改指另一条来源引用（接替分支）。新引用必须存在、不是主干、不是原来的来源，不能已是另一个打开着的 PR 的来源（`state`：`pull_exists`）。PR 标识与审核历史保留；当前候选清空（阻塞回到 `no_candidate`，批准随之不计数）、开启着的自动合并清掉，审计 `retarget` 记下新旧来源与新来源的头。接替的登记与校验是应用的扩展（`afterCommand` 抛错即整笔回滚）。
- **上限与空合并**：候选结果改动超过 `teamCandidateRecordLimit`（10000）条记录时，生成候选、一步送审、一键合并与合并的重算都以 `limit`（`too_many_records`）拒绝；候选结果没有改动（没有冲突、增删改都是零）时读 PR 的阻塞带 `empty`，合并以新错误码 `empty`（409，`empty_result`）拒绝，PR 可以关闭。

```ts
// 主干前进之后，只有 review 的审核者也能刷新过期的预览
if (session.snapshot.can.refreshCandidate) await session.refreshCandidate();

// 草稿：写好描述再送审
await team.pulls?.create(partition, { sourceRef: 'tasks/42', title: '调价', description: '春季价目', draft: true });
const editing = team.pull(partition, pullId); // 这个草稿 PR 的会话
await editing.refresh();
await editing.edit({ description: '春季价目（含华东）' });
await editing.setDraft(false);

// 接替分支：PR 改指新的来源，讨论与审核历史都在
await editing.retarget('tasks/42-v2');
```

```ts
// 服务端：打开审核中推送
const handler = teamCommitHandler({ database, verifier, origins, regenerateOnPush: true });
```

装了扩展时，新命令的事件是 `edit`、`draft` 与 `retarget`（`before`、`input`、`result`）。

### 客户端

```ts
import { aiaoRxPluginTeam, teamSchemaOf, type AiaoRxPluginTeam } from '@aiao/rx-plugin-team';

rx.use(aiaoRxPluginTeam, {
  supabase,
  commands: { url: `${supabaseUrl}/functions/v1/rx-team` },
  // 仅经 PR 的实体：必须只在本机（本库上的生效同步不能有远端，继承的数据库默认与 syncOverrides 都算），推送到主干在发出之前就被拒
  prOnly: { entities: [Price, Category] }
});
const [team] = rx.getPlugins('team') as AiaoRxPluginTeam[];
const partition = { teamId: 'acme', appId: 'prices' };

await team.pulls?.registerSchema(partition, { schema: teamSchemaOf([Price, Category], 1) });
const pull = await team.pulls?.create(partition, { sourceRef: 'tasks/42', title: '调价' });

// 一个 PR 的会话：命令取读到的状态里的预期值，执行之后重新读；入口（can）是服务端按同一份规则判定的
const session = team.pull(partition, pull.pullId);
await session.refresh();
if (session.snapshot.can.merge) await session.merge();
```

Angular / React / Vue 用各自绑定包的 `useTeamPull(session)` 订阅（`status`、`view`、`can`、`blockers`、`lastMerge`、`error`，三端同名同义；`lastMerge` 也是一键合并、批准并合并与触发自动合并的批准交回的合并回执）。错误码在提交交换的基础上多了四个：`stale`（候选不是当前的，或头已经变了，要重新生成）、`state`（`details.problem` 指明哪一种，如 `not_open`、`pull_exists`、`not_approvable`、`source_merged`、`draft`、`candidate_current`）、`blocked`（`details.reasons` 列出 `conflicts`、`checks_failed`、`changes_requested`、`approvals_missing` 或 `stage_waiting`）、`empty`（候选相对主干没有改动，US-339）。

`@aiao/rx-plugin-team/testing` 交出内存里的命令入口（`memoryTeamServer()`：真的领域引擎与处理函数，存储在内存里、令牌是 `memory:<用户>`）与造提交的 `teamTestCommit()`，应用与三端绑定的用例不起 Supabase 也能跑通成员矩阵与服务端结果。

### 只读查询

US-342：几种只读查询，都经同一个命令入口的 `GET` 接口，在一个只读事务里按成员表裁决（不是有效成员即 `forbidden`），不锁团队行、不写回执、不发通知，查询前后各表行数不变。参考 SQL 不为它们新增任何函数与授权，客户端角色照旧碰不到 `rx_team` 的表。

- **按操作 ID 查回执**（`GET receipts/commits/:operationId`、`GET receipts/pulls/:operationId`；客户端 `team.commits.receipt()`、`team.pulls.receipt()`）：交回调用者自己那条请求成功时的原回执（逐字段相同，装了扩展时带当时的 `extension`），或 `null`。别的成员的操作 ID、过了 30 天保留期的都是 `null`；不执行任何东西，所以确认一条不知道结果的请求不必重发。`null` 只说明查询那一刻服务端没有这条回执：客户端超时之后，那条请求可能仍在服务端执行、稍后才落库，据 `null` 判定它没有生效之前要确认请求已经结束（例如隔一会儿再查一次）。只要 read：失去 edit 的成员照样确认得了自己之前的上传，失去 read 即 `forbidden`。
- **分页筛选的 PR 列表**（`GET pull-page?state=&authorId=&sourceRef=&cursor=&limit=`；`team.pulls.listPage()`）：按更新时间新的在前、同一时刻按 PR 标识的字节序倒序，`limit` 1～100（缺省 100），游标翻页；每条是 `{ pull, can }`，`can` 与读 PR 的 `viewer.can` 同一推导（装了扩展时掌舵人、回避名单与合并阻塞一并计入）。游标记下一页最后一个 PR 的更新时间与标识，翻页过程中新建或改动的 PR 排到最前面，后面的页不重不漏。旧的 `GET pulls`（`list()`，至多 100 个、新的在前）不变。
- **审核收件箱**（`GET inbox`；`team.pulls.inbox()`，给三端订阅的 `team.inbox(partition)`）：调用者此刻能批准（即读 PR 时的 `can.approve`）、尚未批准（他没有一份还算数的批准：针对当前候选、或保留已有批准时批准归属相同的旧候选，代次未变）的打开着的 PR，一次请求交回、按列表的顺序。批准过旧候选、候选重新生成之后 PR 回到收件箱（含 US-339 的审核中推送当场重算）；草稿与候选已过期的 PR 不在其中（`can.approve` 为假），转为待审核、刷新候选之后回来；要求修改过的审核者仍看得到它（他可以批准来解除）。收件箱是读模型，能不能批准仍由服务端在批准时裁决。
- **候选的结果增量与旧候选**（`GET pulls/:pullId/candidates/:candidateId?cursor=&limit=`；`team.pulls.candidate()`）：按标识读一个 PR 的候选（当前的或旧的），交回候选本身与结果相对目标头的改动（每条记录的位置、`insert` / `update` / `delete` 与字段的新旧值 `before` / `after`），按记录位置排序，`limit` 1～1000（缺省 1000）。结果增量不存储，读时由候选绑定的 B / S / T、冲突选择与生成时的 schema 版本重算：主干之后前进、PR 合并或关闭都不影响旧候选的内容，重算的摘要指纹必须与生成时相同，不同即 `ancestry`（`candidate_inconsistent`），不交回别的内容。成本与两侧的改动、以及目标头之后主干改到的记录有关。
- **审计页**（`GET audit?kind=&kind=&pullId=&from=&to=&cursor=&limit=`；`team.pulls.audit()`）：只有持有 `manage` 的成员能读（否则 `forbidden`，`needs_manage`）；平台审计（`merge`、`policy`、`schema`、`dismiss`，以及 US-339 改指来源的 `retarget`）按类别（`kind` 可以出现多次）、PR 与时间范围（ISO 8601，`from` 含、`to` 不含）筛，按序号新的在前，`limit` 1～100。应用自己的审计（成员、邀请、分支、讨论等）在应用的表里，不在这里。

查询串只认上面列出的参数，别的参数、重复的参数（`kind` 除外）与不合规的取值都是 `invalid`（`details.field` 指明哪一个）。服务端的函数在 `./server`：`readTeamCommitReceipt`、`readTeamPullReceipt`、`pageTeamPulls`、`readTeamReviewInbox`、`readTeamCandidate`、`pageTeamAudit`，命令入口解析查询串用 `parseTeamPullPageQuery`、`parseTeamAuditQuery`、`parseTeamCandidateChangeQuery`。存储接口 `TeamPullStore` 因此多了 `pagePulls`、`pageAudit`、`readChainTo` 与 `readSchemaVersion`，换别的数据库驱动时一并实现。

```ts
// 断网恢复：确认一条待确认的合并，不重发（null 只说明此刻还没有这条回执，请求可能仍在路上：隔一会儿再查）
const receipt = await team.pulls?.receipt(partition, pendingOperationId);
if (receipt === null) recheckLater(pendingOperationId);

// 打开着的、作者是我的 PR，每页 50 条
let page = await team.pulls?.listPage(partition, { state: 'open', authorId: me, limit: 50 });
while (page?.nextCursor)
  page = await team.pulls?.listPage(partition, { state: 'open', authorId: me, limit: 50, cursor: page.nextCursor });

// 审核收件箱：三端用 useTeamReviewInbox(inbox) 订阅
const inbox = team.inbox(partition);
await inbox.refresh();
```

Angular / React / Vue 用各自绑定包的 `useTeamReviewInbox(inbox)` 订阅收件箱（`status`、`items`、`error`，三端同名同义）；什么时候重读由应用决定（比如团队频道的 `changed` 带 `pulls` 时调 `inbox.refresh()`）。回执查询、分页列表、候选与审计是一次性的读取，三端直接调客户端，不进绑定。

### schema 由部署登记

US-340：schema 可以只由部署脚本登记，成员会话（持有 `manage` 的管理员也一样）一律不能登记。

- **部署登记**（`deployTeamSchema()`，`./server`）：部署脚本在服务端连接上调用（存储与命令入口同一种，连接以 `rx_team_commands` 的成员登录），不经命令入口、不要任何成员资格；`deployId` 是部署身份 `deploy:<发布号>`，记进审计、schema 历史与工作台的修改者。锁团队行，第一次登记时再锁主干引用，并照旧要求主干还不存在或只有一个空的根。**同编号同内容的重跑无变化**（清单按规范化的 JSON 比较、键序无关）：不写工作台、schema 历史与审计，团队修订号不变、不发通知，结果的 `changed` 为假。同编号不同内容以 `state`（`schema_content_differs`）拒绝，编号更低以 `state`（`schema_version_not_newer`）拒绝；新版本让现有共享数据不合规时以 `invalid`（`schema_violations`）拒绝、什么都不写。团队不存在是 `not_found`（`no_team`），`deployId` 不是 `deploy:` 开头是 `invalid`。不经扩展钩子、不记回执。
- **预演**（`previewTeamSchema()`）：与部署登记同一套判定，对主干现有数据按新清单跑全部检查，交回 `{ unchanged, total, violations }`（`violations` 至多 100 条，与登记被拒的 `details` 同形）；不写、不加锁。
- **关掉成员会话登记**：命令入口的 `deployOnlySchema: true`（`teamCommitHandler`、`teamCommitHandlerFromEnv` 与内存命令入口 `memoryTeamServer` 都有）打开后，`POST workbench/schema` 在验签之后一律以 `forbidden`（`schema_deploy_only`）拒绝；不打开时与之前相同。

```ts
import { deployTeamSchema, pgCommitDatabase, previewTeamSchema } from '@aiao/rx-plugin-team/server';

const target = { database: pgCommitDatabase(pool), partition: { teamId: 'acme', appId: 'prices' }, schema };
const preview = await previewTeamSchema(target);
if (preview.total > 0) throw new Error(`${preview.total} 条共享数据不满足新清单`);
const { changed } = await deployTeamSchema({ ...target, deployId: `deploy:${release}` });
// 命令入口那一侧：teamCommitHandlerFromEnv(env, { database, entry: 'edge', deployOnlySchema: true })
```

### 部署

参考 SQL `sql/07-pulls.sql` 在 `06` 之后执行：工作台、schema 历史、主干内容、主干上的提交、PR、候选、审核、审计与 PR 回执九张表（`rx_team`，客户端没有任何权限；命令入口的角色对候选、审核与审计只能读与追加），以及命令入口锁团队行、读成员与发通知用的三个定义者函数，和 `rx_team_commit_page()` 在主干上转给的 `rx_team.trunk_page()`（US-336，客户端不能直接调用；早先装的库重跑 `07` 时补记侧枝的主干序号，重跑不改任何东西）。PR 行上的自动合并四列（`auto_merge_by`、`auto_merge_generation`、`auto_merge_source`、`auto_merge_at`，同在同缺、只在打开着的 PR 上，US-338）、描述与草稿两列（`description`、`draft`，已合并的 PR 不是草稿）与审计类别 `retarget`（US-339）对早先装的库照样补上，重跑不改任何东西；US-339 没有新增函数。命令入口与提交交换是同一个（上文「部署命令入口」），接口都在 `<入口>/teams/:teamId/apps/:appId` 之下：`GET workbench`、`POST workbench/schema`、`POST workbench/policy`、`GET pulls`、`POST pulls`、`POST pulls/submit`、`POST pulls/merge-branch`、`GET pulls/:pullId`、`POST pulls/:pullId/{candidates,reviews,merge,close,reopen,approve-merge,auto-merge,edit,draft,retarget,transition}`，以及只读查询的 `GET receipts/{commits,pulls}/:operationId`、`GET pull-page`、`GET inbox`、`GET pulls/:pullId/candidates/:candidateId`、`GET audit`（US-342；`07` 为它们加了 PR 列表与审计的索引 `pulls_updated`、`pulls_state_updated`、`audit_kind_seq`、`audit_time`，没有新函数与授权，重跑不改任何东西）。

## 服务端扩展点

在平台之上做产品的应用（如 Admin 协作包）把自己的规则挂在命令入口的事务里（US-334）：检查、推导、合并阻塞与副作用与平台在同一个事务、同一把锁之下裁决，钩子抛错即整笔回滚。不装扩展时行为与之前相同（唯一可见的变化是读 PR 多了 `extensionBlockers: []`）。

```ts
import {
  pgTeamDatabase,
  teamCommitHandlerFromEnv,
  teamExtensionError,
  type TeamServerExtension
} from '@aiao/rx-plugin-team/server';

// 应用的存储与平台共用一条连接：写模式拿到事务的连接，读模式拿到只读的执行器（写入或加锁的语句被拒）
const database = pgTeamDatabase(pool, {}, (sql, mode) => new AppTx(sql, mode));
const extension: TeamServerExtension<AppTx> = {
  beforeUpload: async ({ app, userId, command, trunk }) => {
    if (command.ref === trunk) return;
    const task = await app.task(command.ref);
    if (task && task.owner !== userId)
      throw teamExtensionError('forbidden', 'ext:not_branch_owner', '只有分支的所有者能推送', { ref: command.ref });
  },
  mergeBlockers: async ({ app }, pull) =>
    (await app.openThreads(pull.pullId)) > 0 ? [{ reason: 'ext:required_threads', details: {} }] : [],
  afterCommand: async ({ app, operationId }, event) => {
    await app.audit(event.command, operationId);
    if (event.command === 'create')
      return { output: { prId: event.result.pullId }, announce: { kinds: ['notices'], ids: [] } };
  },
  mapError: error =>
    Reflect.get(error as object, 'code') === 'ZA282' ?
      teamExtensionError('invalid', 'ext:catalog', '目录检查没通过')
    : null
};
Deno.serve(teamCommitHandlerFromEnv(Deno.env.toObject(), { database, extension, entry: 'edge', basePath: '/rx-team' }));
```

- **钩子**：`beforeUpload`（引用锁、回执与主干种子检查之后，来源终态 `source_merged` 与 `diverged` 之前：扩展的拒绝先于这两项）、`beforePullCommand`（Admin ADMIN-US-290 E2 的平台后续 P-E2：每条 PR 与工作台命令一次，组合命令以外层的命令名；在团队行、成员行、目标 PR 行的锁与回执查找之后，平台的任何校验与写入之前；拿到命令名、带 `meta` 的请求与目标 PR 此刻的行，扩展的拒绝先于平台的权限、状态与修订号检查）、`beforeOpenPull`（建与重开，`pull_exists` 之前）、`pullSteward`（谁掌舵：代替 PR 作者生成候选、关闭与重开，仍要 `edit`，掌舵人也不能审核）、`excludedReviewers`（另外的回避名单，回 `excluded_reviewer`；平台自己的回避仍是 `self_review`）、`mergeBlockers`（视图的 `blockers` 以 `extension` 结尾、细节在 `extensionBlockers`，合并回 `blocked` 并带 `details.extension`）、`beforeReplay`（重放之前再确认授权）、`afterCommand`（唯一写的钩子，平台写完之后、通知与回执之前；`output` 进结果的 `extension` 并随回执保存，`announce` 并进这条命令唯一的一次通知，上传不收）、`mapError`，以及 `mergeMessage`（Admin ADMIN-US-290 阶段 C 的平台后续 P3：同步的纯函数，拿到合并之前的 PR、交回合并提交的说明，合并、一键合并、批准并合并与自动合并，双父与压缩合并都用它；交回的不是 1～10000 个字符的非空白文本、含 NUL 或抛错即 `TeamExtensionFault`；不给时说明是 `合并数据 PR：<标题>`）。
- **读法**：钩子的 `reads` 是同一个事务里的平台读法，不加锁、交回副本。`readCandidateDelta(partition, pullId, candidateId)`（Admin ADMIN-US-290 E2 的平台后续 P-E3）交回一个候选的结果增量，与只读查询读候选是同一个重算，不分页：一键合并的 `mergeBlockers` 与 `afterCommand` 由此读到同一个事务里刚生成的候选。
- **幂等**：钩子只在新请求上运行，重发同一操作 ID 只调 `beforeReplay`、原样交回回执（含 `extension`）。上传与每条 PR、工作台命令的请求体都可带不透明的 `meta`（JSON 对象，至多 16 KiB），计入请求指纹（键序不影响；同一操作 ID 换了 `meta` 即 `idempotency`），经 `beforePullCommand` 的 `input.meta` 与 `afterCommand` 事件的 `input.meta` 交给扩展（组合命令读外层事件的）；不装扩展时带它回 `invalid`（`field: meta`）。客户端上传经 `TeamCommitClient.upload()` 的 `meta` 带（用同一个操作 ID 重试时要带同一个），结果的 `receipt` 带扩展输出 `extension`；`TeamPullClient` 的每条命令经选项的 `meta` 带。不带 `meta` 时请求体与之前逐字节相同。
- **错误**：扩展的拒绝用 `teamExtensionError()`，错误码不能是 `unauthenticated`、`idempotency`、`internal`、`diverged`、`unavailable`，`details.problem` 要带 `ext:` 前缀；不合规的错误与交回值、在只读存储上写入都是 `TeamExtensionFault`（500，交给 `onError`）。平台可重试的错误一律 `unavailable`，扩展改不了：序列化失败与死锁、语句等锁与事务的各种超时、会话空闲超时、连接数耗尽、数据库关闭与启动中、连接异常，以及 Supavisor 自己的暂时性错误（`XX000` 加括号码）；`pgTeamTransaction` 途中断开的连接同样如此。磁盘、内存与权限的错误按 500 上报；应用表上的唯一约束不再算可重试，交给 `mapError`（给拒绝、`transient` 或 `null`）。
- **锁顺序**：团队行 → 成员行 → PR 行（`FOR NO KEY UPDATE`：扩展插入外键指向 PR 的行不会与合并死锁）→ 引用 → 根 → 应用的行。上传的钩子不能发通知（上传之后的 `refs` 通知由平台自己发，US-343）、不能锁团队行、成员行与 PR 行，应用的表不要设外键到 `rx_team.members`。应用自己的命令用 `pgTeamTransaction(pool, {}, client => …)` 与 `pgTeamStore(client)` 按同一顺序加锁：改了阻塞或回避输入的命令先锁团队行，改了上传检查输入的命令另锁那条分支的引用。
- **应用自己持有事务**（Admin ADMIN-US-290 阶段 C 的平台后续 P2）：应用的命令要在自己的事务里先按平台的锁顺序加锁、做自己的检查，再调平台的命令（几步之间还夹着自己的读写）时，把 `pgTeamBoundDatabase(client, (sql, mode) => new AppTx(sql, mode))` 当平台命令的 `database`。每次平台的 `transaction` 是一个保存点（`SAVEPOINT rx_team_step_<n>`，正常即 `RELEASE`，抛错即 `ROLLBACK TO SAVEPOINT` 再抛回，平台的可重试错误照样换成 `unavailable`）：失败的一步什么都不留（平台的与应用的行都不留），一条出错的 SQL 也不会让外层事务失效；它不发 `BEGIN`、`COMMIT` 与 `SET LOCAL`，时限、重试与锁顺序归持有事务的应用。内存库对应的是 `MemoryTeamDatabase#boundTransaction((database, store, app) => …)`：整个是一个事务，每一步开始时拍快照、失败即还原，写模式拿到的应用存储在还原之后照样写进这个事务。
- **测试**：`memoryTeamServer({ database: new MemoryTeamDatabase<AppTx, AppState>({ extension: { state, attach } }), extension })` 用同一个处理函数跑钩子；应用状态随事务提交与回滚，读模式拿冻结的副本，`lockLog` 给出钩子相对平台锁的位置，`serialize: true` 让并发的同一操作 ID 只执行一次。

## 网络中断

关掉页面或离开频道，其他成员立即收到离开；网络中断（没有 FIN）时，在线状态由 Realtime 的空闲超时移除（约一分钟）。被撤销（失去 read）的成员不等这个超时：其他成员的 `TeamChannel` 收到撤权事件就把他的会话从在线列表去掉（US-343）。

## 自定义存储要实现的接口

自己实现 `@aiao/rx-plugin-team/server` 存储接口（不用随包的 `pgTeamDatabase`、`MemoryTeamDatabase`）的应用，要实现接口上的全部方法，随包的两个存储可作参照。其中压缩合并、组合命令、上传之后广播与只读查询用到的下面几项另有约定，缺了编译不过：

- `TeamPullStore.readRefState(partition, ref)`（US-336）：读引用的状态（不加锁），连同把它压缩合并进主干的 PR（`squashedBy`）；压缩合并的工作台据它拒绝以终态的引用作 PR 的来源。
- `TeamCommitStore.announceRef(teamId, ref)`（US-343）：上传成功时在上传的事务里向团队频道发 `changed`（`kinds: ['refs']`、`ids: [引用名]`，不带团队修订号），回滚不发。
- `TeamPull.autoMerge`（US-338）：存储读出的 PR 要带开启着的自动合并（`TeamAutoMerge`，没开启为 `null`）；合并与关闭 PR 时由引擎经 `updatePull` 传 `autoMerge: null`，存储照存即可。
- `TeamPullStore.pagePulls()` 与 `pageAudit()`（US-342）：按筛选分页读 PR（更新时间新的在前、同一时刻按 PR 标识倒序）与审计（序号新的在前），都不加锁；`TeamAuditKind` 收窄成固定的几类（含 US-339 的 `retarget`），存储读出的审计 `kind` 要在其中。
- `TeamPullStore.readChainTo()` 与 `readSchemaVersion()`（US-342，读旧候选）：从候选的来源头沿第一父走回基准的提交链，与登记过的某个版本的 schema 清单。

另有两个可选参数，不影响编译，但自定义存储不处理就会静默出错：`recordMerge()` 的 `squash`（US-336，压缩合并时记下候选引用、把来源引用标为终态）与 `findRecords()` 的 `type`（US-340，唯一检查按字段类型规范化之后比较）。

## 验收

`pnpm nx run rx-plugin-team:test-stack` 起一个一次性 Supabase 栈（不碰本 checkout 的共享测试栈）、只装本包的参考 SQL，分三组跑：先在回滚的事务里比较拆分授权文件前后装出来的目录（US-335）；再只装 `01`～`07`、加一个测试用的应用授权函数，跑平台读取、频道与应用自己的 RLS 都可读、重跑 `02` 不碰应用函数的用例（US-335）；最后全部照装，经 PostgREST 与 Realtime 跑成员、邀请、撤权、在线成员与频道授权的用例（含 US-343 的上传之后广播、可扩展的在线信息、命令入口的角色发应用事件与撤权写明是否失去 read，两个入口各跑一遍），把命令入口以 Node 与 Edge Function 两种形态部署进栈的网络，用真实的 AiaoRx 设备跑上传、下载、分叉与授权的用例，以及数据 PR 的候选、审核、合并、回滚、幂等、schema 登记（含部署登记、预演与关掉成员会话登记，US-340）、压缩合并（US-336：单父版本、按主干序号下载与执行计划、设备落地、来源终态、两种形状混存）的用例、组合命令（一步送审、一键合并、批准并合并与自动合并，US-338）与预览生命周期（审核者刷新、审核中推送与合并并发、关闭后撤销、草稿、改指来源、记录数上限与空合并，US-339）的用例、只读查询（按操作 ID 查回执、250 个 PR 的分页筛选、审核收件箱、旧候选的结果增量与审计页，US-342，`reads.stack.spec.ts`）的用例，跑完删掉入口容器、整栈删除。`pnpm nx run rx-plugin-team:test-runtimes` 把命令入口的用例（提交交换、数据 PR、扩展点与只读查询）打包之后在 Node 与 Supabase Edge Runtime 里各跑一遍。`pnpm nx run rx-plugin-team:generate-sql` 从模板重新生成 `02`、`03`、`08` 三份（参数在 `scripts/team-sql.mjs`）。
