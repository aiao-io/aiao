---
id: RV-01a2355815957495acce9fc833226e2d
title: '账号菜单的「登录」把含邀请片段的当前地址编码进 redirect 查询参数'
project: 'admin-collaboration'
status: Resolved
severity: 'P3'
anchors: ['rxdb-admin-template/packages/collaboration/src/client/account-menu.ts#mountAccount']
affected_projects: ['rxdb-admin-template-react', 'rxdb-admin-template-angular', 'rxdb-admin-template-vue']
related_findings: []
found_on_branch: 'refs/heads/admin-template'
found_view: worktree
found_snapshot: '22612170a8cab6a65b5e1777b6066c9037176b63'
found_range: project
found_base: null
created: 2026-12-02
updated: 2026-12-03
pr: null
---

# RV-01a2355815957495acce9fc833226e2d：账号菜单的「登录」把含邀请片段的当前地址编码进 redirect 查询参数

## 问题与影响

ADMIN-US-245 把三端门禁的 `loginUrl()` 改成「`redirect` 只带路径与查询，邀请片段原样留在登录页自己地址的片段里」，保证明文邀请令牌不进任何请求地址。协作包的账号菜单另有一份登录地址的拼法：未登录时的「登录」按钮把 `currentUrl()` 整个 `encodeURIComponent` 进 `redirect`，而三端传入的 `currentUrl()` 都是「路径 + 查询 + 片段」。地址带着 `#join=…` 时点它，明文令牌就进了登录页地址的查询串：留在会话历史里，刷新登录页即进入请求行与静态站点的访问日志，登录页之后的同源请求的 `Referer` 也带着整条地址。

触发条件：账号菜单只在外壳里，外壳要先登录；三端在身份丢失（退出、会话失效）时由根组件立即导航到 `loginUrl(...)`。所以在当前三端里，「登录」按钮只在「会话变为空、菜单已按会话变化重绘」与「根组件的导航完成」之间出现，要恰好在这段时间里点到它（例如在落地卡片上点「换用其他账号」之后）。但组件的公开约定（`AccountMenuOptions.currentUrl` 的 TSDoc 写明「未登录时点「登录」，登录后回到这里」）与它的单测都把片段编码进查询参数，宿主只要在未登录时显示外壳就会直接暴露。

级别依据：当前三端几乎不可达，记 P3（同一条安全规则的两份实现已经分歧，后果具体：令牌进入请求地址），不是更高一级。

## 证据与根因

证据快照：工作区树 `22612170a8cab6a65b5e1777b6066c9037176b63`，基于 HEAD `6c3eda31694eb304f985ecb647de1222858c1385` 加未提交改动。工作区 blob（`git hash-object`，未写入对象库）：`account-menu.ts` `9156fdc40eb3c465b7e45d3b74aa5b470a0e5b4b`、`account-menu.spec.ts` `fa10493ec5cb05b3a2046a260181af93b7e8bce5`。

- `rxdb-admin-template/packages/collaboration/src/client/account-menu.ts:57`：``options.navigate(`/login?redirect=${encodeURIComponent(options.currentUrl())}`)``。
- `rxdb-admin-template/packages/collaboration/src/client/account-menu.ts:18-19`：`currentUrl` 的约定是「路径 + 查询 + 片段」。
- 三端都按这个约定传入片段：`rxdb-admin-template/apps/react/src/app/shell/account-menu.tsx:17`、`rxdb-admin-template/apps/angular/src/app/shell/account-menu.ts:23`、`rxdb-admin-template/apps/vue/src/app/shell/account-menu.vue:18`（都是 `${pathname}${search}${hash}`）。
- 单测钉住了这个拼法：`rxdb-admin-template/packages/collaboration/src/client/account-menu.spec.ts:54` 断言导航到 `'/login?redirect=%2Fdashboard%3Ftab%3D1%23top'`，片段 `#top` 被编码进了查询参数。
- 菜单在会话变化时重绘（`account-menu.ts:151` 监听 `change`），会话变为空即显示「登录」。
- 对照：三端门禁的 `loginUrl()`（`rxdb-admin-template/apps/react/src/app/shell/auth-gate.ts:9`，Angular 与 Vue 的 `auth-gate.ts` 同名函数）只把 `#` 之前的部分编码进 `redirect`，片段接在登录页地址自己的片段上，并有「邀请片段不进查询参数」的单测；账号菜单这条路径没有随之修改。

## 修复方向

账号菜单的「登录」与门禁用同一条规则：`redirect` 只带路径与查询，片段接在登录页地址自己的片段上（可以把这条拼法收进协作包的 `auth` 入口，三端门禁与账号菜单共用；或让 `mountAccount` 接收宿主的 `loginUrl`）。同时改 `account-menu.spec.ts:54` 的期望，并补「`currentUrl` 带 `#join=…` 时，导航地址 `#` 之前不含 `join` 与令牌」的用例。三端宿主的调用方式不用改。

## 处理记录

### EV-01a235582f8d7ca49a4a322b1aa00d6b：发现

- 时间：2026-12-02T14:01:41+08:00
- 操作：review/independent（ADMIN-US-245 AC#18 的独立安全评审）
- 执行者：ai；anthropic/claude-opus-5-5；会话 1f51d789-ad79-4033-9dc6-215709f418dc（Claude Code 子 agent）
- 输入快照：工作区树 `22612170a8cab6a65b5e1777b6066c9037176b63`（基于 `6c3eda31694eb304f985ecb647de1222858c1385`）
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：未登记 → Open
- 结论：成立，见「问题与影响」与「证据与根因」；可达性在当前三端很低，已在级别依据里写明。
- 验证：读代码与单测得出；`account-menu.spec.ts` 的现有断言本身就是复现（片段被编码进 `redirect`）。未改代码、未另跑浏览器。
- 剩余事项：按修复方向修并补用例，再复核。

### EV-01a23a6c93d675dfb90cd547e3b99eaf：修复

- 时间：2026-12-03T06:42:04+01:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 ea98fc2c-7e69-40ac-a7db-930b70b2bbd8（Claude Code 主会话，不是本记录的评审者）
- 输入快照：HEAD `86f9f67b5a97f3a6ac9aead0f6a17425189885be` 加本会话的未提交改动（修复前）
- 输出快照：工作区树 `247fbddb751c0e210882dadfb4611d09b47a88e8`（基于 `86f9f67b5a97f3a6ac9aead0f6a17425189885be`，含未提交改动）
- 状态：Open → Fixed
- 结论：按修复方向的第一种做法修：拼法收进协作包的 `auth` 入口，三端门禁与账号菜单共用。新增 `rxdb-admin-template/packages/collaboration/src/client/login-url.ts` 的 `loginUrl()`（`redirect` 只带 `#` 之前的路径与查询，片段原样接在登录页地址自己的片段上），由 `src/auth.ts` 导出；`src/client/account-menu.ts` 的「登录」改为 `options.navigate(loginUrl(options.currentUrl()))`。三端 `apps/{react,angular,vue}/src/app/shell/auth-gate.ts` 删掉各自的同名实现，改为从 `@rxdb-admin-template/collaboration/auth` 导入并原样导出，宿主调用方式不变。
- 验证：
  - `src/client/account-menu.spec.ts`：原断言改为 `'/login?redirect=%2Fdashboard%3Ftab%3D1#top'`；新增「当前地址带邀请片段时点「登录」：令牌只在登录页地址的片段里，不进查询参数」，修复前红、修复后绿。
  - `src/auth.spec.ts` 新增 `loginUrl` 用例（含多个 `#` 的地址）。
  - 三端 `auth-gate.spec.ts`（各 6 条）改为部分模拟 `auth` 入口、保留真实的 `loginUrl`，全部通过；改动文件 ESLint 零警告。没跑全栈 e2e。
- 剩余事项：verify。

### EV-01a23a7453b77b8e91c3f26bb2de5005：复核

- 时间：2026-12-03T06:51:34+01:00
- 操作：verify
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown（Claude Code 子 agent，由修复所在的主会话 ea98fc2c-7e69-40ac-a7db-930b70b2bbd8 派出做独立复核；本记录的复核者，没有参与修复）
- 输入快照：工作区树 `180260946b12b642ce57dddd3ae6606b4153af36`（基于 `a8e5fd8c355e62111289d9d6b5c1408299263f1e`，含未提交改动；复核期间 HEAD 由 `86f9f67b5a97f3a6ac9aead0f6a17425189885be` 前进到 `a8e5fd8c3`，新提交只改三端 `app-config.spec.ts`，与本问题无关）。复核的工作区 blob（测试前与写记录前各核对一次，未变）：`login-url.ts` `ccbdc3730b971695f5d4ed3b1c5762ac92d22f41`、`account-menu.ts` `2339938a9a9a2b0619928cc76809b91409078099`、`account-menu.spec.ts` `1de03b3b12b696b4023e91a90ded312c7176bb96`、`auth.ts` `49f06b9ace81f6cd16c1f8470f6ec8833f3b7885`、`auth.spec.ts` `776224f1bcef4308b3bb7c57603bce064fe10979`；三端 `auth-gate.ts` React `57a70c928c22b05262f07b96b3a7331b6b64051d`、Angular `9468335e3ed9b664a73221b19d2b6280a672112c`、Vue `e65fef843a882a7738ab05981da10acdefebeb09`；三端 `auth-gate.spec.ts` React `35f9fc6a782c4082b41cef7c11b39241af36c820`、Angular `9ef3e513c64e2e8877bcca4055cbcdfaf5238d78`、Vue `1f20a380476bedd5b8fd78398280815dca0ebf4f`。
- 输出快照：同输入（只写复核记录，不改代码与测试）
- 状态：Fixed → Resolved
- 结论：修复有效。
  - 触发路径：`rxdb-admin-template/packages/collaboration/src/client/account-menu.ts` 的「登录」改为 `options.navigate(loginUrl(options.currentUrl()))`；`src/client/login-url.ts` 只把第一个 `#` 之前的部分 `encodeURIComponent` 进 `redirect`，片段原样接在登录页地址后面。与三端原先各自的实现（`split('#')` 再用 `#` 拼回）对任意输入结果相同，含多个 `#` 与以 `#` 结尾的地址。
  - 其他拼登录地址的地方：在 `rxdb-admin-template` 下 grep `/login?`、`redirect=` 与 `encodeURIComponent(…)` 包住 `location`/`href`/`hash`/`fullPath`/`currentUrl` 的写法（排除 `node_modules`、`dist` 与测试），拼法只剩 `login-url.ts` 一处。三端门禁（`requireLogin`）、根组件在身份丢失时的跳转（React `app.tsx`、Angular `app.ts`、Vue `app-layout.vue`）与工作台不可用页的 `signIn`（三端 `space-page`）都经 `shell/auth-gate` 的再导出用同一个 `loginUrl`；会话过期的「重新登录」（`sync-workbench.ts` 的 `relogin()`）只退出会话，由根组件按同一函数跳转。单测与 e2e 里没有遗留把 `%23` 编进 `redirect` 的期望。
  - 消费者：包的 `./auth` 导出指向 `src/auth.ts`，三端不依赖构建产物。三端其他 mock 了 `@rxdb-admin-template/collaboration/auth` 的用例（Angular `account-menu`、`local-layout`，三端 `pushable-badge`，Vue `app-layout`）都用 `importOriginal` 保留真实导出，或直接 mock `./shell/auth-gate`，不会因缺少 `loginUrl` 而失败。三端改法一致，API 对称。
  - 回归测试能区分修复前后：在临时目录复制一份工作区的协作包（不动仓库），只把 `account-menu.ts` 的「登录」改回 ``options.navigate(`/login?redirect=${encodeURIComponent(options.currentUrl())}`)``，`account-menu.spec.ts` 的两条相关用例都红（新用例实得 `/login?redirect=%2Fspace%23join%3D%257B%2522token…`，令牌进了查询参数）；复制件恢复原样后全绿，临时目录已删除。`auth.spec.ts` 的 `loginUrl` 用例在修复前因 `auth.ts` 没有这个导出而无法通过。
- 验证：
  - `rxdb-admin-template/packages/collaboration` 下 `npx vitest run src/server/invitations.spec.ts src/client/account-menu.spec.ts src/auth.spec.ts --coverage.enabled=false`（Node 26.13.1）：3 个文件、40 条通过，其中 `account-menu.spec.ts` 13 条、`auth.spec.ts` 5 条。
  - `rxdb-admin-template/apps/{react,angular,vue}` 下各跑 `npx vitest run src/app/shell/auth-gate.spec.ts`：三端各 1 个文件、6 条通过。
  - 协作包与三端的改动文件 `npx eslint --max-warnings=0` 零问题。
  - 没跑 Playwright / e2e，也没跑三端全量单测。
- 剩余事项：无。状态只对上述快照成立，不表示已合入 main。
