# 邀请预览与拒绝命令的独立安全评审

[ADMIN-US-245](../stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md) AC#18 要求的独立安全评审：邀请预览读取函数 `public.admin_invitation_preview()` 与拒绝邀请命令 `decline_invite`，连同它们依赖的接受邀请、身份确认与客户端令牌去向。评审者不是实现者，结论只依据代码、测试与文档，没有参考实现方的自评。故事状态与 AC 勾选以故事为准，本文只陈述评审当时的事实。

## 评审对象与依据

- 评审日期：2026-12-02。
- 所评快照：分支 `admin-template` 的 HEAD `6c3eda31694eb304f985ecb647de1222858c1385` 加评审时工作区的未提交改动，工作区树 `22612170a8cab6a65b5e1777b6066c9037176b63`（与 `ai-review snapshot --worktree` 同一算法；新对象写进临时对象目录，没有写入仓库）。下文行号都指这个快照，只作辅助定位，以符号名为准。
- 评审规则：仓库根 [CONVENTIONS](../../../requirements/CONVENTIONS.md) 的 review 状态与转移表、[评审规则](../../../requirements/reviews/README.md)、[记录模板](../../../requirements/reviews/review.template.md)、[严重程度标准](../../../.agents/skills/ai-code-review/references/rubric.md)。
- 产品口径：故事 AC#4～AC#7、AC#12、AC#16～AC#18 与技术笔记；[协作共享契约](../collaboration-contract.md) C01「邀请消费」与修订第 ③ 项。

## 评审范围

服务端：

- 迁移里的 [`admin_invitation_preview`](../../../packages/rx-collaboration/supabase/migrations/202612020245_invitation_preview_decline.sql)：邀请状态约束、通知表的类别与详情两列、通知投影、预览函数及其授权；写法对照 [`rx_caller_grants`](../../../packages/rx-collaboration/supabase/migrations/202611290001_team_grants.sql)。
- [`decline()`](../../../packages/rx-collaboration/src/server/membership.ts) 所在的成员命令：`invite()`、`invitationOf()`、`demandUsable()`、`accept()`。
- [`fromInvitee`](../../../packages/rx-collaboration/src/server/engine.ts)、`plan()`、`execute()`、`receipt()`、`auditExcluded`；[`route()`](../../../packages/rx-collaboration/src/server/handler.ts) 与 `respond()`；[`confirm()`](../../../packages/rx-collaboration/src/server/identity.ts)；[`parseCommand()`](../../../packages/rx-collaboration/src/server/input.ts)；[`exclusive`](../../../packages/rx-collaboration/src/server/scope.ts) 与 `gather()`；[`authorize()`](../../../packages/rx-collaboration/src/server/access.ts)；[`PgWorkspaceWriter`](../../../packages/rx-collaboration/src/server/pg-workspace.ts) 的加载与写回；[`errorReport()`](../../../packages/error-reporting/src/report.ts) 的脱敏。

客户端：

- [`mountInvitationCard()`](../../../packages/rx-collaboration/src/client/invitation-card.ts) 与 `invitationPasteBox()`；[`createInvitationLink()`](../../../packages/rx-collaboration/src/client/invitation-link.ts) 与 `tokenDigest()`；[`tokenCommands`](../../../packages/rx-collaboration/src/client/controller.ts) 与 `executeCommand()`；[`declareUnrecorded()`](../../../packages/rx-collaboration/src/client/pending-requests.ts)；[`supabaseReadSource()`](../../../packages/rx-collaboration/src/read-source.ts) 的 `call()`；[`invitationEntry()`](../../../packages/rx-collaboration/src/client/team-picker.ts)；`mount.ts` 的落地卡片部分；[`createInvitation()`](../../../packages/rx-collaboration/src/client/invite-view.ts) 的令牌生成；[`mountAccount()`](../../../packages/rx-collaboration/src/client/account-menu.ts)；[`FormDrafts`](../../../packages/rx-collaboration/src/client/form-drafts.ts)。
- 三端门禁 [`loginUrl()`](../../apps/react/src/app/shell/auth-gate.ts)（Angular、Vue 的 `auth-gate.ts` 同名）与三端登录页对邀请片段的处理。

不在范围：真栈（Supabase、Edge Function）与浏览器端到端运行，本次没有起容器；部署环境的数据库日志配置；接受与拒绝之外的成员命令。

## 结论一览

| 评审项                                       | 结论                                                                                             | 登记的 review                         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------- |
| ① 免去「先有 read」检查的命令范围            | 通过：只有接受与拒绝两条；二者都先经认证服务确认邮箱，再在命令里核对令牌摘要与邮箱               | —                                     |
| ② 身份与令牌核对                             | 通过                                                                                             | —                                     |
| ③ 重放语义                                   | 有一条发现：已拒绝的邀请换新操作号再拒绝，每次都写审计与回执、推进修订号                         | `RV-01a23558153a7b788b7716c64697eb6b` |
| ④ 预览返回内容与错误消息                     | 通过                                                                                             | —                                     |
| ⑤ 定义者函数的 search_path、授权与日志       | 通过                                                                                             | —                                     |
| ⑥ 令牌是否落进本机存储、请求地址、审计与日志 | 有一条发现：账号菜单的「登录」把含邀请片段的地址编码进 `redirect` 查询参数（当前三端几乎不可达） | `RV-01a2355815957495acce9fc833226e2d` |

## 逐项结论与证据

### ① 免去「先有 read」检查的命令范围

结论：通过，范围最小，身份核对没有因免检而变弱。免检之后非成员能做的只有三件事：接受（成为成员）、首次拒绝（邀请作废并通知管理员）、对已拒绝的邀请重复拒绝（不改业务状态，但见 ③ 的发现）。

- `fromInvitee` 只含 `accept_invite` 与 `decline_invite`（`engine.ts:112`），`plan()` 与 `execute()` 只对这两条跳过 `authorize(read)`（`engine.ts:130`、`engine.ts:156`）。回执重放只有拒绝不要求 read（`receipt()`，`engine.ts:190`）；接受的回执仍要求 read，被移出的前成员拿不到它。
- 身份：`route()` 先把请求体里的明文令牌换成 SHA-256 摘要，再对这两条调 `identities.confirm()`（`handler.ts:148-150`）；`confirm()` 向认证服务取用户，要求用户标识与令牌的 `sub` 一致、有邮箱且 `email_confirmed_at` 非空，并以认证服务的邮箱为准（`identity.ts:281-290`）。命令里 `invitationOf()` 再要求已验证、令牌摘要相同、邮箱相同，任一不满足都是同一句「邀请无效或登录邮箱不匹配，请切换账号」（`membership.ts:191-202`）。
- 输入：两条命令只收 `id` 与 `tokenHash`，多余字段整条拒绝；标识只允许 `[a-zA-Z0-9_-]{1,128}` 且排除 `__proto__`、`constructor`、`prototype`（`input.ts:28-31`、`input.ts:91-92`），`state.invitations[command.id]` 取不到原型上的成员。
- 测试：`invitations.spec.ts` 的「拒绝的人还不是成员：不要求先有查看权；同一操作 ID 重放返回原结果，别人用它被拒；再次拒绝按邀请状态返回原结果且不再通知」「身份不满足的拒绝一律被拒、说法相同、邀请不作废也不通知：邮箱不匹配、令牌不对、邀请不存在、邮箱未验证」；`handler.spec.ts` 的「接受与拒绝邀请都先向认证服务确认邮箱并取令牌摘要；创建邀请只取摘要、不确认；其余命令都不确认（ADMIN-US-245）」。

### ② 身份与令牌核对

结论：通过。

- 已验证邮箱：命令在请求时问认证服务（见 ①）；预览在查询时读 `auth.users.email_confirmed_at IS NOT NULL`，与 `rx_caller_grants()` 同一做法（迁移第 75～76 行）。
- 令牌摘要：浏览器 `tokenDigest()` 与服务端 `sha256Hex()` 都是 SHA-256 的十六进制小写，`invitation-link.spec.ts` 的「摘要是明文令牌的 SHA-256 十六进制小写，与服务端的 sha256Hex 逐字相同；明文不出现在摘要里」核对二者逐字相同。加入与拒绝由服务端对明文求摘要，只有摘要的人做不了这两件事；预览收摘要，但还要求调用者的已验证邮箱与受邀邮箱一致，摘要对别人没有用。
- 比较方式：命令里是 JS 的 `===`，预览里是 SQL 的 `=`，都不是常量时间。判为不可利用：要从时间差逐位推出库里的摘要，得隔着网络、PostgREST 与数据库计时，代价远超收益；即使推出摘要，也只换来邮箱本人才能看到的预览，加入与拒绝仍要明文原像。令牌由两个 `crypto.randomUUID()` 拼成（`createInvitation()`，`invite-view.ts:98`），约 244 位随机。
- 时序：预览的身份核对是一条语句（主键定位、比摘要、`EXISTS` 查邮箱），工作区不存在、邀请不存在、令牌不对、邮箱不匹配、邮箱未验证都得到同一个空值；命令的核对排在一次认证服务往返之后，内存里的比较不构成可测的时间差。
- 大小写与规范化：创建时存 `trim().toLowerCase()`（`membership.ts:170`），命令比 `user.email.trim().toLowerCase()`（`membership.ts:197`），预览比 `lower(btrim(u.email)) = i.email`（迁移第 76 行）。`invitation-preview.spec.ts` 用 `' Invitee@Example.TEST '` 验证大小写与空白。JS 与 PostgreSQL 对部分非 ASCII 字符的小写映射不同，见「待核实线索」第 2 条，只会造成拒绝，不会让别的账号匹配上。
- 测试：`invitation-preview.spec.ts` 的「未登录、令牌摘要不对、邮箱不匹配、邮箱未验证、邀请不存在、工作区不存在」；`invitations.spec.ts` 的身份不满足一组（见 ①）。

### ③ 重放语义

结论：同一操作号、不同操作号的返回值与并发裁决都成立；有一条发现，已登记为 `RV-01a23558153a7b788b7716c64697eb6b`（P2）。

- 同一操作号：同一人同一参数返回原回执（拒绝不要求 read），别人或换了参数得到 `idempotency`（`receipt()`，`engine.ts:188-198`）；指纹在令牌已换成摘要之后计算。
- 不同操作号：同一成员重复接受已接受的邀请返回原结果（`membership.ts:228-229`）；对已拒绝的邀请再拒绝按状态返回原结果（`membership.ts:256`），不再通知。发现：这次空操作仍追加 `decline_invite` 审计与回执、修订号加一并广播 `audit` 类失效，邀请过期之后照样如此，非成员可以无限追加；两个标签页先后拒绝时审计有两条。证据与复现见该记录。
- 并发：拒绝在 `exclusive` 里（`scope.ts:19-27`），`gather()` 先对工作区行 `FOR UPDATE`，之后才读回执与邀请行（`scope.ts:159-165`），与接受、撤销、重发、成员命令按提交顺序裁决；重发换掉令牌摘要，旧链接的拒绝按身份不符被拒。内存引擎上的先后顺序由 `invitations.spec.ts` 的「拒绝先完成：接受被拒，不建立成员关系；接受先完成：拒绝被拒，成员关系保留」「撤销先完成：拒绝与接受都被拒；拒绝先完成：撤销仍可作废它，不会重新变成待接受」「重发撤销旧版本：拒绝旧令牌被当作身份不符，邀请不受影响」覆盖。PostgreSQL 层只有接受对撤销与重发的并发用例（`repository.integration.spec.ts` 的「serializes invitation acceptance against revocation and replacement without reviving membership」，本次未运行），拒绝没有，见「待核实线索」第 5 条。
- 客户端：卡片重试沿用内存里的原操作号（`invitation-card.ts` 的 `run()`），结果不确定时加入重读成员投影、拒绝重读预览；受邀人的命令不预读回执（`controller.ts:1783`）。`invitation-card.spec.ts` 的「拒绝：重读预览，状态为已拒绝即已生效；核对不出时给出「重试」，重试沿用原幂等键」。

### ④ 预览返回内容与错误消息

结论：通过，非成员与错误账号看不到工作台名、邀请人、角色、受邀邮箱，也推知不了邀请人被降权或移出。

- 返回集合（迁移第 83～109 行）：已是成员返回 `status`、`workbench`、`currentPermissions`、`permissions`；可加入返回 `status`、`workbench`、`inviter`、`permissions`、`expiresAt`；其余只有 `status`；身份不满足与未登录为空。没有归档状态。已是成员时带邀请的权限集合，是故事技术笔记明定的口径。
- 失效统一：已撤销、邀请人失权、已接受而调用者已不是成员都是 `voided`；判断顺序先状态、再有效期、最后邀请人，过期的邀请不会因邀请人失权而改变状态（`invitation-preview.spec.ts` 的「已过期时不看邀请人（不透露邀请人失权）」一例）。
- 命令的消息：`demandUsable()` 对已撤销、已被使用、邀请人失权用同一个错误码 `voided` 与同一句「邀请已失效，请管理员重新邀请」，已拒绝与已过期各一句（`membership.ts:208-218`），HTTP 状态同为 409；错误详情为空对象，500 只回通用消息（`errorResponse()`）。`invitations.spec.ts` 的「已撤销、邀请人被降权、邀请人被移出、邀请人失去所邀角色里的某一项：同一个错误码与同一句消息」「已被使用的邀请：接受后被移出的前成员拿着旧链接，与已撤销是同一句」；`invitation-preview.spec.ts` 的「预览的状态与加入的结果逐个场景一致：可加入的加入成功，其余的错误码就是预览的状态」。
- 通知与审计：拒绝通知只发给持有成员管理权的有效成员，详情只有邀请标识；审计详情去掉 `tokenHash` 与 `email`（`auditExcluded`，`engine.ts:220`）。
- 卡片：只按预览状态呈现，命令被拒时重读预览，不按错误消息拼文案；工作台名与邀请人以 `textContent` 写入（`userElement()`）。`invitation-card.spec.ts` 的「已撤销与邀请人失权都是 voided：卡片逐字相同，看不出邀请人被降权或移出」。

### ⑤ 定义者函数的 search_path、授权与日志

结论：通过。

- 函数声明 `LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''`，引用的表与函数全部带模式名（`admin_private.*`、`auth.users`、`auth.uid()`），内置函数来自总是先被搜索的 `pg_catalog`；只读，不写任何表。
- 授权：`REVOKE ALL … FROM PUBLIC, anon` 后只 `GRANT EXECUTE … TO authenticated`（迁移第 112～113 行），与 `rx_caller_grants()` 相同；`auth.uid()` 为空时另返回空值。`invitation-preview.spec.ts` 的「只授给登录用户：匿名角色与公共角色没有执行权」。
- 日志：函数体没有 `RAISE`，没有动态 SQL，入参只作绑定值；浏览器经 supabase-js 的 `rpc()` 以 POST 调用，摘要在请求体里（`call()`，`read-source.ts:74`）。
- 迁移其余部分：邀请状态约束只在不含已拒绝时替换，已有行都满足新约束；通知投影 `CREATE OR REPLACE VIEW` 保留原有授权，可见范围仍是本人且可读成员；变更请求类通知仍必须带变更请求（条件检查约束）；全部语句可重复执行（PGlite 上连跑两遍）。
- 拒绝命令的未处理错误：处理函数只把方法与路径交给上报器（`handler.ts:197-198`），`errorReport()` 对消息、详情与堆栈脱敏（邮箱、32 位以上十六进制串、键值形式的令牌），不带请求体与绑定参数；`monitor.spec.ts`（上报器抽成 `@aiao/error-reporting` 后为 `packages/error-reporting/src/reporting.spec.ts`）的脱敏用例含拒绝命令的请求体样例。`deploy/scripts/monitor-drill.mjs` 加了一次拒绝命令的 500 演练（本次未运行）。

### ⑥ 令牌是否落进本机存储、请求地址、审计与日志

结论：本机存储、审计、服务端日志与门禁回跳都通过；有一条发现，已登记为 `RV-01a2355815957495acce9fc833226e2d`（P3）。

- 链接：令牌只在 `#join=…` 片段里（`createInvitationLink()`）；`invitation-link.spec.ts` 的「把令牌放进 fragment，不进入查询参数，并丢弃当前页面原有的查询与 fragment」。
- 登录回跳：三端 `loginUrl()` 只把 `#` 之前的部分编码进 `redirect`，片段留在登录页自己地址的片段里；登录页对自身 `window.location.href` 调 `carriesInvitation()`，登录成功后以 `returnTo(target, window.location.hash)` 整页载入。三端 `auth-gate.spec.ts` 的「邀请片段不进查询参数（ADMIN-US-245）」一组。
- 本机存储：创建、加入、拒绝三类命令声明为不写待确认记录（`tokenCommands`，`controller.ts:93-94`；`declareUnrecorded()` / `recordsPending()`），受邀人的命令不预读回执；卡片只在内存里持有链接字段，收起即丢弃；粘贴框不带表单草稿的键，解析成功即清空输入（`invitation-card.ts:426`）；表单草稿只有带 `persistentDraft` 的控件才进 `sessionStorage`，邀请相关控件都没有。`controller.spec.ts` 的「带明文令牌的命令不落盘（ADMIN-US-245）」一组，`invitation-card.spec.ts` 的「从打开、拒绝到不确定重试的全程，本机存储里没有明文令牌，卡片上也没有」「「查看邀请」按钮同样打开；输入框不带表单草稿的键，链接不会进表单草稿」。
- 地址清理：加入成功（`mount.ts` 的 `afterJoin`）、拒绝生效与关闭卡片之后都调 `leaveInvitationInAddress()` 去掉片段。
- 请求地址：预览只带摘要且在 POST 请求体里；三条命令的明文令牌只在 POST 请求体里（`api.ts` 的 `command()`）。
- 审计与通知：见 ④；`invitations.spec.ts` 的「审计有一条拒绝邀请，不含邮箱与令牌摘要」。
- 服务端：处理函数在进入引擎之前换成摘要，命令入口没有打印命令的日志；请求指纹含摘要，存在 `admin_private.operations`，只读投影不暴露它。
- 发现：账号菜单未登录时的「登录」按钮把 `pathname + search + hash` 整个编码进 `redirect`，与 `loginUrl()` 的规则分歧，单测还钉住了这个拼法（`account-menu.spec.ts` 的「未登录时是「登录」：带着当前地址去登录页」）。当前三端在身份丢失时立即导航到 `loginUrl(...)`，按钮几乎点不到，因此记 P3。

## 登记的 review

| 编号                                                                                                                                                        | 级别 | 问题                                                                 | 评审时状态 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------------------- | ---------- |
| [RV-01a23558153a7b788b7716c64697eb6b](../../../requirements/reviews/admin-collaboration/RV-01a23558153a7b788b7716c64697eb6b-redecline-writes-audit.md)      | P2   | 已拒绝邀请的重复拒绝每次都写审计与回执并推进修订号，非成员可无限追加 | Open       |
| [RV-01a2355815957495acce9fc833226e2d](../../../requirements/reviews/admin-collaboration/RV-01a2355815957495acce9fc833226e2d-account-menu-login-fragment.md) | P3   | 账号菜单的「登录」把含邀请片段的当前地址编码进 `redirect` 查询参数   | Open       |

按 AC#18，两条都关闭（`Resolved`，以记录里的复核事件为准）之前，预览函数与拒绝命令不合入。

### 关闭情况（2026-12-03 补记）

上表的「评审时状态」保留评审当时的事实。两条此后都已修复并经未参与修复的复核者复核为 `Resolved`，依据是各记录末尾的修复与复核事件：

- RV-01a23558153a7b788b7716c64697eb6b：成员命令把「已拒绝的邀请再拒绝」「同一人再接受已接受的邀请」标为状态重放，引擎对状态重放不写通知、审计与回执、不推进修订号（`src/server/membership.ts` 的 `stateReplay()`、`src/server/engine.ts` 的 `execute()`）。回归在内存引擎（`src/server/invitations.spec.ts`）与真实 PostgreSQL（`src/server/repository.integration.spec.ts` 的 re-declining 用例：版本行、审计、操作记录与 Realtime 消息都不变）上各一条，修复前红、修复后绿。修复事件 `EV-01a23a6c933377e58db5a013b0ea8fd3`，复核事件 `EV-01a23a7453807e5a9eb4a8c705b35d83`。
- RV-01a2355815957495acce9fc833226e2d：登录页地址的拼法收进协作包 `auth` 入口的 `loginUrl()`（`src/client/login-url.ts`），账号菜单的「登录」与三端门禁共用；新增「当前地址带邀请片段时点「登录」，令牌只在登录页地址的片段里」的单测。修复事件 `EV-01a23a6c93d675dfb90cd547e3b99eaf`，复核事件 `EV-01a23a7453b77b8e91c3f26bb2de5005`。

## 待核实线索与残余风险

以下各条没有建 review：要么找不到触发路径，要么属于既有设计或部署配置，要么是其他 AC 的证据缺口。

1. **移出之前发出的另一份待接受邀请能让被移出的人重新加入。** `accept()` 只拒绝「已接受而本人已不是有效成员」的那一份（`membership.ts:228-230`）；AC#10 有意让对方加入之前发出的另一份邀请保持待接受。管理员在它过期之前把这名成员移出（例如账号被盗用），对方拿那份链接仍能看到可加入的卡片并重新加入，角色按那份邀请给出，可能比移出前更高。契约 C01「如果成员后来被移除，旧邀请不能恢复关系」的上下文是已接受的那一份，是否延伸到移出之前发出的其他邀请需要产品裁决；可选做法是移出成员时一并作废发给其邮箱的待接受邀请，或在邀请记录里继续标出这类邀请。
2. **非 ASCII 邮箱的大小写映射。** JS 的 `toLowerCase()` 与 PostgreSQL 的 `lower()` 对土耳其语带点 İ、希腊语词尾 Σ 等字符结果不同，管理员按大写输入这类邮箱时，预览与命令可能一边认、一边不认。只会造成误拒，不会让别的账号匹配上；认证服务注册时已把邮箱转成小写，实际触发面很小。
3. **封禁账号。** 两条路径都不看封禁：认证服务在令牌过期之前仍对已封禁账号返回用户信息，预览也不读 `banned_until`。契约只对自助建空间要求核对封禁，`rx_caller_grants()` 同样不看，窗口等于访问令牌有效期。
4. **低价值的推断面。** 受邀人命令发到不存在的工作区时回「当前用户没有操作权限」，发到存在的工作区回身份不符的那一句，可据此判断工作区是否存在；接受命令在本故事之前就是这样，单一工作台部署里工作区标识也不是秘密。拒绝的回执重放不要求 read，操作号被别人用过时回 `idempotency`，但操作号是随机 UUID，猜不到。预览里「已撤销」与「邀请人失权」两种 `voided` 相差一次按主键的查询，隔着网络测不出。
5. **其他 AC 的证据缺口（不影响上面的结论）。** 拒绝命令在 PostgreSQL 层没有并发用例，也没有用例钉住它属于 `exclusive`；即使退回共享锁，它与接受、撤销、重发、成员命令的排他锁仍互斥，受影响的只是两次首次拒绝同时到达时通知与审计各多一份。预览函数只在 PGlite 上以超级用户身份、用桩表执行，真栈上以 `authenticated` 角色经 PostgREST 调用的用例（故事实现文件清单里的 `read-projections.integration.spec.ts`）还没有。监控演练只加了拒绝命令的一次 500，没有触发预览报错后核对数据库日志的步骤（AC#17）。
6. **拒绝不推进邀请的版本号。** 管理员停在旧页面上撤销时带的预期版本仍然有效，已拒绝的邀请会被改成已撤销；对受邀人两者都是终态，没有安全影响。
7. **数据库日志。** 邀请行的写回把受邀邮箱与令牌摘要作为绑定参数传给数据库；数据库开了带参数的语句日志，或写邀请行撞上检查约束（代码先于迁移上线）时，数据库自己的日志会带出它们。这在协作服务的上报器之外，由部署配置决定，创建与接受邀请在本故事之前就是如此。仓库也没有自动检查定义者函数是否都设了 `search_path = ''`。
8. **浏览器历史。** 邀请链接与登录页地址的片段会留在浏览器历史里，这是片段式链接的固有性质；令牌在加入后即失效，拒绝之后只剩第 ③ 项发现所说的写入面。

## 复验命令

```bash
export PATH="$HOME/.nvm/versions/node/v26.12.0/bin:$PATH"
cd packages/rx-collaboration
npx vitest run src/server/invitations.spec.ts src/server/invitation-preview.spec.ts src/server/handler.spec.ts \
  src/server/monitor.spec.ts src/client/invitation-card.spec.ts src/client/invitation-link.spec.ts --coverage.enabled=false
npx vitest run src/client/controller.spec.ts -t "明文令牌" --coverage.enabled=false
```

评审时以上用例全部通过。第 ③ 项发现的复现步骤写在它的 review 记录里（内存工作台上以新操作号重复拒绝，数审计、回执与修订号）。
