---
id: ADMIN-US-277
title: 变更请求照 GitHub 的拉取请求：列表 /pulls、详情 /pull/:id 分三个页签，分支页可以新建变更请求
status: Done
priority: High
epic: ADMIN-EPIC-009
created: 2026-12-08
updated: 2027-01-02
tags: [admin, change-request, review, branches, github, collaboration]
dependsOn: [ADMIN-US-253, ADMIN-US-262, ADMIN-US-263, ADMIN-US-265, ADMIN-US-276]
capabilities: []
---

# 用户故事：变更请求照 GitHub 的拉取请求：列表 /pulls、详情 /pull/:id 分三个页签，分支页可以新建变更请求

## 作为/我想要/以便

**作为** 发起、审核与合并变更请求的成员
**我想要** 变更请求像 GitHub 的拉取请求那样有一个列表页和一个分页签的详情页，地址也是 `/pulls` 与 `/pull/:id`，并且在分支页上就能为一条分支新建变更请求
**以便** 用熟悉的方式先扫一眼哪些还开着、再进到一条里按对话、版本、改动分开看，不用离开分支页去找送审入口

## 背景

- 依据 [D-33](../../decisions.md#d-33变更请求照-github-的拉取请求改版列表-pulls-与详情-pullid-分三个页签分支页可以新建变更请求)（2026-12-08 产品负责人提出并拍板）。参照物：GitHub 的拉取请求列表（https://github.com/aiao-io/aiao/pulls）、详情（https://github.com/aiao-io/aiao/pull/267）与 branches 页（https://github.com/aiao-io/aiao/branches）。
- 规则、权限、命令与数据不变，只改呈现、地址与入口位置。协作界面是协作包里写一份的原生 DOM，三端同时生效；按 [D-30](../../decisions.md#d-30本轮收口只以-react-端验收angular-与-vue-不作为放行条件) 只在 React 上验收。
- 本故事接替 [ADMIN-US-263](ADMIN-US-263-single-screen-review-merge-checklist.md) AC#1 里「一屏、没有页签」（清单、批准、合并、离线与改动上评论的规则不变，只是分在三个页签里），原 AC 旁写明接替关系。[ADMIN-US-265](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md) AC#2 的三组与口径不变，只是从列表上方挪到框的表头右边；ADMIN-US-237、240、247、265 的 AC 与证据里写到的变更请求地址随之换成新地址。
- 旧地址：产品没上线，`/changes` 与 `/changes/:id` 不留重定向（[D-31](../../decisions.md#d-31首发无需旧版本升级)）。

## 范围边界

### In Scope

- 地址：列表 `/pulls`（状态与分组写在查询里），详情 `/pull/:id`（页签写在查询里）；侧栏、面包屑与外壳页签在详情页上仍认「变更请求」；站内所有指向变更请求的链接（通知、概览、审计、主动作、我的修改、分支页）改用新地址
- 列表页照 GitHub 的 Pull requests：标题与「新建变更请求」、搜索框、状态切换（打开 / 已关闭）、三组、每行的图标、标题链接与说明
- 详情页照 GitHub 的拉取请求页：页头、三个页签（对话、版本、改动）、对话页签的时间线（讨论与审核结论）、合并框、评论框与右侧栏
- 分支页「变更请求」一列的「新建变更请求」，列表页头的「新建变更请求」（先选分支）

### Out of Scope

- GitHub 的检查页签（Checks）：工作台没有 CI，检查结果在合并框与改动里
- 变更请求的编号（`#267`）与发起时间：变更请求的行里没有这两样，要另改服务端的读取
- 列表的标签、里程碑、指派人与排序：工作台没有这些概念
- 旧地址 `/changes` 的重定向（产品没上线）

## 验收标准

| #   | 前置条件                                                                                                     | 操作                                                                                                                     | 预期结果                                                                                                                                                                                                                                                                                                                                                            | 状态 |
| --- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 工作台里有一条审核中、一条已合并的变更请求；视口宽 1280 像素                                                 | 点侧栏「变更请求」；在表头点「已关闭」；在搜索框输入一条的标题                                                           | 地址是 `/pulls`；顶栏左边是标题「变更请求」，右边依次是搜索框、状态切换「打开 1」「已关闭 1」（缺省打开的）、待我审核、我发起的、全部三组（缺省全部，各写条数）与「新建变更请求」；下面的框里每行是按状态着色的图标、标题链接与一行说明（状态、谁发起、哪条分支合并进主干）。点「已关闭」后地址是 `/pulls?state=closed`，只列已合并的那一条；搜索只留标题对得上的行 | ✅   |
| 2   | 同 AC#1                                                                                                      | 点审核中那一条的标题                                                                                                     | 地址是 `/pull/<标识>`；侧栏仍高亮「变更请求」，外壳页签与面包屑写「变更请求」；页头是标题与状态操作，下面一行是「待审核」胶囊与「〈发起人〉请求把〈分支〉合并进主干 · 修订 N」；有对话、版本、改动三个页签，停在对话：说明、讨论与审核结论的时间线、合并条件清单（批准、退回修改与合并在这里）、评论框，右侧栏是审核者、分支、通知订阅与参与者                      | ✅   |
| 3   | 同 AC#2，合并预览有 1 项检查不通过                                                                           | 切到改动页签；切到版本页签；浏览器后退；刷新；回到对话页签点合并条件清单上那项检查的「在改动里查看」                     | 改动页签的地址是 `/pull/<标识>?tab=files`，是差异表（检查结果就地标出、行上可以评论），版本页签是 `?tab=commits`，列出来源分支上的版本；后退回到上一个页签，刷新停在同一个页签；外壳的页签栏没有因为换页签多出页签；「在改动里查看」切到改动页签并高亮那一处                                                                                                        | ✅   |
| 4   | 主干保护为无需审核；编辑者名下有一条已推送、没有变更请求的分支 B，一条仅在此设备的分支 A；同事有已推送的分支 | 打开分支页；对 B 点「变更请求」一列里的「新建变更请求」并确认；离线时再看                                                | B 的「变更请求」一列有「新建变更请求」，A 与同事的分支没有；点开是送审对话框，写作请求合并、标题预填分支名；确认之后进入新的 `/pull/<标识>`，回到分支页时那一列是这条变更请求的状态；离线时按钮保留、停用并读出需要联网                                                                                                                                             | ✅   |
| 5   | 编辑者名下有一条已推送、没有进行中变更请求的分支                                                             | 在列表页点「新建变更请求」，选那条分支并确认；送审之后再点一次                                                           | 对话框只列出那条分支，选它后是送审对话框、标题预填分支名，确认后进入新的 `/pull/<标识>`；再点时没有可选的分支，写明原因，「打开分支页」进入分支页                                                                                                                                                                                                                   | ✅   |
| 6   | 有一条被提及的通知、概览有待我审核、审计里有一次合并                                                         | 点通知；点概览的「待我审核」；点审计合并追溯里的「打开变更请求」；打开 `/changes`、`/changes/<标识>` 与 `/notifications` | 通知进入 `/pull/<标识>?thread=<讨论>` 并定位到那条讨论；概览进入 `/pulls?group=review`；审计进入 `/pull/<标识>`；两个旧地址不再是工作台页面、回到概览，`/notifications` 转到 `/pulls`                                                                                                                                                                               | ✅   |
| 7   | 视口宽 390 与 760 像素（外壳的移动端判定）                                                                   | 打开列表页与详情页的三个页签                                                                                             | 列表行折行显示，详情的右侧栏排在对话之后，页签放不下时可横向滚动；页面都不出现横向滚动                                                                                                                                                                                                                                                                              | ✅   |
| 8   | 三端（Angular / React / Vue），中文与英文                                                                    | 运行上述用例                                                                                                             | 文案都经词条表翻译、没有停用说法（ADMIN-US-228），testid 与结果一致；按 D-30 只在 React 上验收                                                                                                                                                                                                                                                                      | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（按 D-30 只在 React 上验收：全栈入口 `rx-admin-template-fullstack-e2e` 的 `react`、`react-en` 两个项目，一次性 Supabase 栈）：

- AC#1：浏览器用例 `e2e/shell/pulls.spec.ts`「列表照 GitHub 的 Pull requests……（ADMIN-US-277 AC#1）」（1280 像素：地址 `/pulls`，顶栏里是标题、搜索框、「打开」「已关闭」、三组与「新建变更请求」，「打开」「已关闭」各写这一组的条数、缺省只列审核中的那一条，标题链接的可访问名称是「标题 · 状态」、说明写谁发起；点「已关闭」后地址是 `/pulls?state=closed`、只列已合并的那一条，刷新停在已关闭；搜索按标题筛选），`react`、`react-en` 通过。单测 `src/client/pr-view.spec.ts`「变更请求列表页（D-33，照 GitHub 的 /pulls）」一组、`src/client/change-request-path.spec.ts`「变更请求列表的地址……」与 `src/client/mount.spec.ts`「按地址上的状态与分组打开变更请求列表……」。
- AC#2、AC#3：浏览器用例「详情照 GitHub 的拉取请求页……（ADMIN-US-277 AC#2、AC#3）」（侧栏仍高亮「变更请求」、外壳只有这一个页签；页头的状态胶囊与「谁请求把哪条分支合并进主干」；三个页签、停在对话，对话里是说明、讨论、合并框与右侧栏；改动 `?tab=files` 是差异表，版本 `?tab=commits`；后退回到上一个页签，刷新停在同一个页签，外壳的页签栏不多出页签）、`e2e/shell/review-checklist.spec.ts`「审核分三个页签（D-33 起，接替一屏）……」（检查未通过的那条在改动页签里就地标出，1280 与 375 像素下没有横向滚动）与 `e2e/shell/diff-table.spec.ts`「检查不通过的定位（AC#7）……」（「在改动里查看」切到改动页签并高亮那一处），`react`、`react-en` 通过。单测 `pr-view.spec.ts`「详情页（D-33 起照 GitHub 分三个页签）……」一组（三个页签与键盘切换、右侧栏、时间线、版本页签打开时才读取、从历史打开落在版本页签）；平台 `packages/rx-admin/src/__tests__/layout/menu.spec.ts`「别名：……」「别名是根路径时不吞掉其他地址」，三端 `apps/*/src/app/shell/workbench-menu.spec.*` 断言「变更请求」带 `/pull` 别名。
- AC#3 的后退只按一次：三端 `space-page.spec` 同名用例「路由到了新地址、还没告诉协作界面时又请求一次同一个地址：历史只多一条……」，走 `window.history`（happy-dom 模拟的）而不是内存路由；协作包 `space-route.spec.ts`「要去的就是浏览器现在的地址：替换当前这一条历史……」。修之前只有 React 端会多记一条，页签要后退两次。真浏览器里由上一条的浏览器用例守着。
- AC#4：浏览器用例 `e2e/shell/branches.spec.ts`「分支页「变更请求」一列新建变更请求（ADMIN-US-277 AC#4……）」，`react`、`react-en` 通过。单测 `src/client/new-request.spec.ts` 两组、`branch-list.spec.ts`「新建变更请求的入口（D-33……）」与「变更请求一列跟上团队页……」、`branch-management.spec.ts`「新建变更请求（D-33……）」与「概览：这些分支名下的变更请求有变化……」、`branch-cells.spec.ts` 与 `branches-view.spec.ts`「新建变更请求（变更请求一列……）」。这条用例在全栈首跑时发现：在分支页新建之后回到分支页，那一列是空的——分支概览只在分支头或主干头变了才重读，新建变更请求不改这两样；改为那一列以团队页里的变更请求为准（`branch-list.ts` 的 `requestOf()`），概览的缓存键加上这些分支名下变更请求的状态（`branch-management.ts` 的 `refreshOverview()`）。
- AC#5：浏览器用例 `pulls.spec.ts`「列表页头的「新建变更请求」……（ADMIN-US-277 AC#5）」，`react`、`react-en` 通过；单测 `pr-view.spec.ts`「「新建变更请求」：先选我名下能新建的分支……」。
- AC#6：浏览器用例 `pulls.spec.ts`「旧地址与站内链接……（ADMIN-US-277 AC#6）」（`/changes` 与 `/changes/<标识>` 回到概览，`/notifications` 转到 `/pulls`，概览的待我审核进入 `/pulls?group=review`）、`e2e/shell/notification-bell.spec.ts`「铃铛：……（ADMIN-US-265 AC#1……）」（被提及的通知进入 `/pull/<标识>?thread=<讨论>` 并定位到那条讨论）与 `e2e/shell/audit-log.spec.ts`「合并追溯（AC#5）……」（「打开变更请求」链到 `/pull/<标识>`），`react`、`react-en` 通过。单测 `src/client/space-directory.spec.ts`、`space-route.spec.ts`、`collaboration-sw.spec.ts` 与三端 `legacy-redirect.spec.*`。
- AC#7：浏览器用例 `pulls.spec.ts`「窄屏（外壳的移动端判定）……（ADMIN-US-277 AC#7）」（390 与 760 像素：列表与详情三个页签都没有横向滚动，右侧栏排在合并框之后），`react`、`react-en` 通过。
- AC#8：新增文案都登记在 `src/messages.ts`（`src/messages.spec.ts` 的目录与停用词门禁通过）；英文一遍见上面各条的 `react-en`；testid 登记进 [ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 的契约表。协作界面是三端共用的一份原生 DOM，三端应用单测（`apps/{react,vue,angular}` 的 vitest）通过；按 D-30 不跑 Angular 与 Vue 的全栈。
- 回归：协作包单测（`pnpm nx run rx-collaboration:test`）、lint 与 `tsc -p tsconfig.lib.json` 通过，平台 `@aiao/rx-admin` 的单测通过。React 全栈跑了碰到变更请求页的全部用例文件（两批，`react` 与 `react-en`），再复跑其中修过的用例文件；失败的逐条与改版前一个提交上 GitHub Actions「Admin React e2e」运行 47958662314 对照，都在那次运行里同样失败（`sync-group.spec.ts` 的三条、`multi-tab.spec.ts`、`offline-browse.spec.ts`、`search-dashboard.spec.ts`、`permission-change.spec.ts`、`space-routes.spec.ts` 的「推送在途时继续留在工作台」与 `submit.spec.ts` 的「审核中再推送」「推送完成、送审发出之前断网」，停在推送成功不再出 `sync-result` 之后没跟上的旧断言，或与本故事无关的同步、离线与搜索流程上），没有新增失败。全栈运行另外发现并修掉：几个用例文件还按一屏的旧版在详情页上找列表里的按钮（`submit.spec.ts`、`squash-merge.spec.ts`、`leave-workbench.spec.ts`），外壳页签的地址过滤仍认 `/changes`（`space-session.spec.ts`），`preview-refresh.spec.ts` 在详情页上看列表的「预览待刷新」（改为只读成员先看列表页）；时间线上的退回修改与合并框里「退回修改：……」写成了同一句，时间线改为照 GitHub 一行写谁做了什么，理由另起一块（`pr-timeline-reason`）；`openPr()` 在「打开」里还没出现刚建的变更请求时去了「已关闭」，改为名称写明待审核、未送审的就在「打开」里等它出现。列表页随后（同日用户拍板）改为照实体页工具条的顶栏之后，`pulls.spec.ts`、`branches.spec.ts`、`review-checklist.spec.ts` 在 `react`、`react-en` 上复跑通过。

## 技术笔记

- 地址：`client/change-request-path.ts`（`changeRequestsPath()`、`changeRequestPath()` 与读查询的三个函数），路由清单 `client/space-directory.ts` 的 `pulls` 与 `pull/:id` 两段（分区 `pulls`，菜单项带 `aliases: ['pull']`）；三端的 `workbench-menu` 把别名交给外壳（平台 `@aiao/rx-admin` 的 `MenuNode.aliases`，`findMenuPath()` 按路由与别名里最长的前缀匹配）。协作界面的 `mount.ts` 按地址给出列表的状态与分组、详情的页签，界面里换了它们由 `reconcileRoute()` 把地址带过去。离线外壳 `public/collaboration-sw.js` 的工作台段换成 `pulls`、`pull`。
- 列表与详情：`client/pr-view.ts`（列表页、详情页头、三个页签、右侧栏与时间线）；「新建变更请求」的判定与执行在 `client/new-request.ts`（`newRequestOf()` 用 `submission.ts` 的 `mainActionOf()`，执行是送审对话框加 `sendSubmit()`，变更请求页上升级前未送审那一条的「送审」也走它）。
- 分支页：`client/branch-list.ts` 的行多 `newRequest`，`branch-cells.ts` 的 `requestCell()` 画「新建变更请求」，`branches-view.ts` 接上，数据来源 `branch-management.ts` 的 `newRequest()`。

## 实现文件

- `packages/rx-collaboration/src/client/pr-view.ts`、`new-request.ts`、`change-request-path.ts`、`space-directory.ts`、`mount.ts`
- `packages/rx-collaboration/src/client/branch-list.ts`、`branch-cells.ts`、`branches-view.ts`、`branch-management.ts`
- `packages/rx-collaboration/src/client/main-action.ts`、`my-changes.ts`、`notification-bell.ts`、`audit-view.ts`、`workbench-dashboard.ts`（链接改用新地址）
- `packages/rx-collaboration/public/collaboration-sw.js`、`src/space-features.ts`（`create-change-request` 登记 `branch-row-new-request`、`pulls-new`）、`src/messages.ts`、`src/client/icons.ts`
- `packages/rx-admin/src/layout/menu.ts`（`MenuNode.aliases`），三端 `rx-admin-template/apps/*/src/app/shell/workbench-menu.*`

## References

- [D-33](../../decisions.md#d-33变更请求照-github-的拉取请求改版列表-pulls-与详情-pullid-分三个页签分支页可以新建变更请求)
