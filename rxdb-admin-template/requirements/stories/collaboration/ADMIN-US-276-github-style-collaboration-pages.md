---
id: ADMIN-US-276
title: 协作三页照 GitHub Desktop 与 GitHub：我的修改与历史合成一页、审计与分支页改版
status: Done
priority: High
epic: ADMIN-EPIC-008
created: 2026-12-08
updated: 2026-12-15
tags: [admin, my-changes, history, audit, branches, github-desktop, collaboration]
dependsOn: [ADMIN-US-231, ADMIN-US-253, ADMIN-US-254, ADMIN-US-258, ADMIN-US-259]
capabilities: []
---

# 用户故事：协作三页照 GitHub Desktop 与 GitHub：我的修改与历史合成一页、审计与分支页改版

## 作为/我想要/以便

**作为** 每天在工作台里改数据、推拉、审核与整理分支的成员
**我想要** 「我的修改」与历史像 GitHub Desktop 那样合在一页、左栏切换，审计像 GitHub 的拉取请求那样按时间线读，分支页像 GitHub 的 branches 页那样一张表看全
**以便** 用熟悉的方式随手核对修改与版本，扫一眼就知道谁在何时做了什么、每条分支落后领先多少

## 背景

- 依据 [D-32](../../decisions.md#d-32协作三页照-github-desktop-与-github-改版我的修改与历史合成一页审计照拉取请求分支页照-branches)（2026-12-08 产品负责人提出）。参照物：[aiao-desktop](https://github.com/aiao-io/aiao-desktop) 仓库 `apps/web/src/app/apps/github/` 模拟的 GitHub Desktop（左栏 Changes / History 两个页签、右栏详情）、GitHub 的拉取请求列表与详情页、GitHub 的 branches 页。
- 规则、权限、命令与数据不变，只改呈现与入口位置。协作界面是协作包里写一份的原生 DOM，三端同时生效；按 [D-30](../../decisions.md#d-30本轮收口只以-react-端验收angular-与-vue-不作为放行条件) 只在 React 上验收。
- 本故事接替：[ADMIN-US-258](ADMIN-US-258-version-history-compare-restore.md) AC#1 里「从侧栏进入历史」、AC#2「按位置查看别的分支」与 AC#12 里「在历史页查看、页签里没有恢复入口」；[ADMIN-US-231](ADMIN-US-231-sync-center.md) AC#6 里「在历史页签聚焦页底的按钮」（推送框只在修改页签）；[ADMIN-US-253](ADMIN-US-253-branch-management.md) AC#1 里「我的分支去历史页查看改动」。各处已在原 AC 旁写明接替。

## 范围边界

### In Scope

- 「我的修改」页（`/my-changes`）照 GitHub Desktop 改成两栏；历史并进它的历史页签（`/my-changes/history`，2026-12-11 起页签用路径、与修改页签共用页签栏里的一个页签），侧栏去掉「历史」，旧地址 `/history` 换成历史页签
- 历史页签按从新到旧的顺序列出当前分支已同步的版本，接上分支起点及更早的主干版本。停在主干时从此设备的主干头开始。云端待拉取的版本单列在上方，同步完成后隐藏空组。
- 审计页（`/audit`）照 GitHub 拉取请求的列表与对话时间线改版
- 分支页（`/branches`）照 GitHub 的 branches 页改版

### Out of Scope

- GitHub Desktop 的选择性提交、单独的「提交」动词与按文件比差异（D-26 已裁决）
- 审计的全文搜索与排序（服务端只按类别与操作者筛）
- 分支页的检查状态（Check status）：工作台没有 CI 检查
- 变更请求页（`/changes`）的改版（随后由 [ADMIN-US-277](ADMIN-US-277-github-style-change-requests.md) 照 GitHub 的拉取请求改版，见 D-33）

## 验收标准

补充 AC#2～AC#4：桌面端打开历史页签默认选中第一条，地址指定版本时优先定位该版本。点击历史行查看对应版本的改动记录和字段差异，列表可加载更早的版本。窗口缩短时，滚动右侧字段差异或完整数据，滚到底继续滚动，左侧历史的位置和选中版本均保持不变。`e2e/shell/version-history.spec.ts` 的「当前分支的历史按新到旧显示」和「短窗口里向下滚动右侧详情和完整数据」已在 Angular、React、Vue 上通过。

| #   | 前置条件                                                                           | 操作                                                                                                                     | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 状态 |
| --- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 视口宽 1280 像素；编辑者在分支上有 2 条修改                                        | 看侧栏；打开「我的修改」                                                                                                 | 侧栏没有「历史」。页面上方是工具栏（当前分支及其状态、上次检查）与需要处理，下面左右两栏；左栏上方是「修改」「历史」两个页签，修改页签依次是筛选栏（筛选框，右边是「放弃修改」与树形 / 列表切换，切换排在最后一个）、按实体分组的列表（状态方块读出新增、修改或删除，清单上面没有「N 项修改」表头）与底部的推送框，按钮写「推送到 〈分支〉」；右栏是默认选中的第一行的字段改前与改后，顶部最右边是「隐藏相同项」开关（2026-12-11 用户拍板）                                                                        | ✅   |
| 2   | 同 AC#1                                                                            | 在筛选框输入一条记录的显示名；切到历史页签；推送之后看右栏                                                               | 只留匹配的行；历史页签的左栏是版本列表，没有推送框；推送之后右栏是「没有未推送的修改」与建议的下一步（有待拉取时拉取、打开概览、打开分支页），点「打开分支页」进入分支页                                                                                                                                                                                                                                                                                                                                           | ✅   |
| 3   | 只读成员停在主干上，云端主干有 3 个此设备尚未拉取的合并版本；另有一条同事的分支    | 打开历史页签，点每个待拉取的版本；拉取后在主干一组里勾两个版本对比；打开带同事分支标识的旧地址 `/history?branch=…`       | 待拉取一组在上、新的在前，各行写「合并：〈标题〉」与合并人、标明尚未拉取；点一行右栏是版本详情：来自哪条分支、改了几条记录、尚未拉取到此设备，下面是改动的记录（按实体分类的树形或列表，与修改页签是同一份清单）与选中记录的字段差异（与修改页签是同一份详情），可查看只读的完整数据；没有恢复入口；对比结果在右栏，写明较早与较晚；历史页签的地址是路径 `/my-changes/history`（要定位的版本写在查询里），旧地址落到它，只列当前位置的版本，没有位置选择器；外壳页签栏里历史页签与修改页签是同一个「我的修改」页签 | ✅   |
| 4   | 编辑者停在分支 X 上（已推送 3 个版本）；同事另有分支 P                             | 打开历史页签；点 X 的一个版本；勾 X 的第一与第三个版本对比                                                               | 本分支一组只列 X 的 3 个版本，新的在上、标作者，不混入 P；版本详情的恢复入口停用并写明只能恢复到主干上的版本；对比里被改回的字段不出现                                                                                                                                                                                                                                                                                                                                                                             | ✅   |
| 5   | 编辑者在仅在此设备的分支 A 上，主干有 3 个已拉取的版本                             | 只用键盘勾两个主干版本对比；对最新版本与最早版本分别打开恢复；主干再前进 1 个版本后再看                                  | 键盘可勾选与对比；最新版本的恢复入口停用并读出原因；对最早版本恢复的确认框与 ADMIN-US-258 AC#4 相同，确认后切到新分支；主干前进之后那个版本在待拉取一组里，详情写明尚未拉取到此设备，恢复入口提示先拉取并给出拉取入口                                                                                                                                                                                                                                                                                              | ✅   |
| 6   | 审计里有送审、评论、批准、合并与分支、成员的事件，其中一次合并                     | 打开审计；点类别快捷切换「分支」，再选一名操作者后点「全部」；展开合并条目的「合并追溯」并点「在历史里查看这个主干版本」 | 表头左边是类别快捷切换、右边是类别与操作者两个下拉；条目按天分组，每条有按动作着色的徽章（合并紫、批准绿、分支蓝等）与类别名；点「分支」后地址、下拉与当前项都跟上，只剩分支的条目；点「全部」只去掉类别、操作者保留；合并追溯是带「已合并」胶囊的卡片，链接进入 `/my-changes/history?version=…`，那个版本在左栏标出、右栏是它的详情；ADMIN-US-259 AC#1～AC#10 的结果不变                                                                                                                                          | ✅   |
| 7   | 编辑者名下有仅在此设备、已推送与审核中的分支；同事有已推送的分支；另有已归档的分支 | 打开分支页；切换页签并搜索分支名；对我的已推送分支点「查看改动」                                                         | 页头右侧是「新建分支」；页签有概览、我的、团队分支、已归档、全部，概览依次是主干、我的分支、团队分支、已归档几个框；表格列是分支、更新、未推送、落后与领先、变更请求与操作，操作是带名称的图标按钮；搜索只留匹配的行；我的已推送分支的「查看改动」打开只读面板，地址不变；ADMIN-US-253、ADMIN-US-254 的结果不变                                                                                                                                                                                                    | ✅   |
| 8   | 视口宽 390 与 760 像素（外壳的移动端判定）                                         | 打开三页                                                                                                                 | 「我的修改」只有一栏，列表与详情上下切换，详情上有返回列表；分支页每行退成卡片；审计的类别切换可横向滚动；页面都不出现横向滚动                                                                                                                                                                                                                                                                                                                                                                                     | ✅   |
| 9   | 三端（Angular / React / Vue），中文与英文                                          | 运行上述用例                                                                                                             | 文案都经词条表翻译、没有停用说法（ADMIN-US-228），testid 与结果一致；按 D-30 只在 React 上验收                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（按 D-30 只在 React 上验收：全栈入口 `rxdb-admin-template-fullstack-e2e` 的 `react`、`react-en` 两个项目，一次性 Supabase 栈）：

- AC#1：浏览器用例 `e2e/shell/my-changes.spec.ts`「照 GitHub Desktop 的一页（ADMIN-US-276 AC#1、AC#2）……」（1280 像素：侧栏没有 `space-history`；左栏页签、筛选栏（筛选框、放弃修改、树形 / 列表切换）、带状态方块的列表与推送框「推送到 〈分支〉」，没有「N 项修改」表头，右栏默认是第一行的字段差异、顶部最右边是「隐藏相同项」开关，两栏左右并排）与「侧栏点「我的修改」进入 /my-changes……（AC#1）」（工具栏写明分支、状态与上次检查，需要处理在页签之上）。单测 `src/client/my-changes.spec.ts` 的「照 GitHub Desktop 的一页」一组；三端 `apps/*/src/app/shell/workbench-menu.spec.*` 断言侧栏没有「历史」。
- AC#2：同一浏览器用例的后半（筛选只留匹配的行；历史页签没有推送框；推送之后右栏是「没有未推送的修改」与建议的下一步，「打开分支页」进入 `/branches`）；单测「没有未推送的修改：右栏是大标题与建议的下一步……」覆盖有待拉取时的拉取建议。
- AC#3：浏览器用例 `e2e/shell/version-history.spec.ts`「只读成员看主干历史（AC#1、AC#8）……」（3 个待拉取的合并版本逐个点开，右栏写明尚未拉取、没有恢复入口；拉取后在主干一组勾两个版本对比；旧地址 `/history?branch=…` 落到 `/my-changes/history`，没有 `history-position`），`react`、`react-en` 通过。地址替换的单测：`src/client/space-directory.spec.ts`、`space-route.spec.ts` 与三端 `apps/*/src/app/pages/space-page.spec.*`（`/history?version=v1` 落到 `/my-changes/history?version=v1`）；页签路径与页签栏里合并成一个页签：浏览器用例 `e2e/shell/my-changes.spec.ts`「历史页签用路径……」，单测 `src/client/space-directory.spec.ts` 的「外壳页签栏里的页签键」一组、`src/client/mount.spec.ts` 的「历史页签的地址 /my-changes/history……」与三端 `apps/*/src/app/shell/workbench-shell.spec.ts`；历史页签与修改页签共用的清单与详情：单测 `src/client/my-changes-history.spec.ts` 的「改动的记录按实体分类……」「改动清单的键盘与修改页签一样……」与 `src/client/my-changes-list.spec.ts`、`my-changes-detail.spec.ts`。
- AC#4：浏览器用例「分支的版本（AC#2、AC#3，……起只看当前分支）……」，`react` 通过；单测 `src/client/my-changes-history.spec.ts`「历史页签的列表（照 GitHub Desktop，git log 口径）」「对比（ADMIN-US-258 AC#3）」。
- AC#5：浏览器用例「对比与恢复（AC#3、AC#4、AC#5）……」（只用键盘勾选与对比、最新版本停用并读出原因、对最早版本恢复的确认框与 258 AC#4 相同、主干前进之后该版本在待拉取一组并提示先拉取），`react`、`react-en` 通过；单测「恢复（ADMIN-US-258 AC#4～AC#6）」。
- AC#6：浏览器用例 `e2e/shell/audit-log.spec.ts`「照 GitHub 拉取请求的列表与时间线……」（按天分组、按动作着色的徽章与类别名，类别快捷切换与下拉同一个跳转，「全部」保留操作者）与「合并追溯（AC#5）……」（带「已合并」胶囊的卡片，链接进入 `/my-changes/history?version=…`，那一行带 `data-located`、右栏是它的详情），`react`、`react-en` 通过；单测 `src/client/audit-view.spec.ts`「审计页的呈现：照 GitHub 拉取请求的列表与对话时间线」、`audit-text.spec.ts`「事件徽章……」。ADMIN-US-259 的其余用例：改版时同一文件里其余用例停在顶栏同步按钮空闲文字「同步 / Sync」的停用词扫描上，两种语言下与改版之前（提交 5902afe1f 上 GitHub Actions「Admin React e2e」运行 47864196926）同样失败；按 D-32 第 5 项把这几个字改为「检查更新」之后，整个 `audit-log.spec.ts` 与停用词走查 `terms-walkthrough.spec.ts` 在 `react`、`react-en` 上全部通过。
- AC#7：浏览器用例 `e2e/shell/branches.spec.ts`「照 GitHub 的 branches 页（ADMIN-US-276 AC#7）……」（页头「新建分支」在标题右边；五个页签与概览四个框的顺序；宽屏表头的列名；行内操作是带名称的图标按钮；切页签与搜索；我的已推送分支「查看改动」打开只读面板、地址不变），连同同一文件的其余用例与 `team-branches.spec.ts`（ADMIN-US-253、254 的结果不变），`react`、`react-en` 通过；单测 `src/client/branches-view.spec.ts`「页签与搜索（照 GitHub 的 branches 页）」「主干一行」「新建分支」与 `branch-cells.spec.ts`。
- AC#8：浏览器用例 `e2e/shell/collab-pages-narrow.spec.ts`「窄屏（AC#8）……」（390 与 760 像素下「我的修改」两个页签都是一栏、列表与详情上下切换、详情上有返回列表；分支页列标题不显示、每行是卡片；审计的类别切换 `overflow-x: auto`、390 像素时可横向滚动；三页都没有横向滚动）与 `my-changes.spec.ts`「窄屏（外壳的移动端判定）……（AC#16）」，`react`、`react-en` 通过。
- AC#9：新增文案都登记在 `src/messages.ts`（`src/messages.spec.ts` 的目录与停用词门禁通过，`src/retired-term-exemptions.ts` 的豁免清单为空：顶栏同步按钮空闲时的文字按 D-32 第 5 项定为「检查更新」）；英文一遍见上面各条的 `react-en`，停用词与未翻译文字的扫描见 `terms-walkthrough.spec.ts` 与 AC#6 的 `audit-log.spec.ts`（`react`、`react-en` 通过）；testid 登记进 [ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 的契约表。三端代码同一份原生 DOM，三端应用单测（`apps/{react,vue,angular}` 的 vitest）通过，按 D-30 不跑 Angular 与 Vue 的全栈。
- 回归：协作包单测全部通过，lint 与 `tsc -p tsconfig.lib.json` 无错；React 全栈跑了碰到这三页的全部用例文件（两批，`react` 与 `react-en`），失败的都在上面那次基线运行里同样失败（顶栏「同步」停用词、推送成功不再出 `sync-result` 之后没跟上的旧断言等，不是本故事引入），没有新增失败；随后按 D-32 第 5 项改词，并把 `my-changes.spec.ts` 的 AC#4、AC#12、AC#17 与 `collaboration.spec.ts`「语言切换……」里等旧提示、旧标题的断言改掉，复跑这几个文件与 `sync-group.spec.ts`、`audit-log.spec.ts`、`terms-walkthrough.spec.ts`，失败的只剩 `sync-group.spec.ts` 里「拉取一轮……」「同步发现主干多了 1 个版本……」「换账号……」，与基线失败在同一处；之后把 `sync-group.spec.ts`、`pull-landing.spec.ts`、`submit.spec.ts` 里还在等推送与检查成功时的结果提示、等同步按钮悬停提示里上次检查时间的断言改看同步组与底部状态栏（ADMIN-US-230 AC#6 随之改写），复跑这三个文件，失败的只剩「换账号……」，与基线失败在同一处；改版中途由全栈用例发现并修掉两处：在历史页签上点侧栏「我的修改」只换了地址、页签不跟（`my-changes.ts` 改为跟随路由桥，单测「站内跳转只换了查询……」）；「在历史里查看」标出的那一行在下一次重绘之后丢了 `data-located`（`my-changes-history.ts` 的 `locate()` 改为每次重绘都标、滚动只做一次，地址指向的版本与选中的版本分开记，单测「地址指向的版本……」）。

## 技术笔记

- 「我的修改」页：`client/my-changes.ts`（两栏骨架、修改页签、推送框、建议的下一步），历史页签 `client/my-changes-history.ts`（版本列表、版本详情、对比与恢复，取代 `history-view.ts` 的整页；`history-view.ts` 只留变更请求页等处共用的 `versionRow()` 与地址 `historyPath()`，地址改为历史页签）。版本详情里改动的记录与字段差异沿用 `branch-changes.ts` 的 `commitChangesRecords()`。
- 地址：`client/space-directory.ts` 的 `history` 段去掉菜单项，`spaceRouteOf()` 按查询把旧地址换成历史页签（`movedHistoryPath()`），三端的路由桥 `SpaceRouteBridge` 据此替换；带 `view=changes` 的也换（Angular 宿主独有的分支改动页 2026-12-10 下线，见 D-32 第 2 项）。外壳让「我的修改」占满内容区高度（`mount.ts` 的 `fillHeight()`）。
- 审计页：`client/audit-view.ts`，动作徽章的图标与色调在 `client/audit-text.ts`（`auditBadges`，键与文案登记表相同）。
- 分支页：`client/branches-view.ts`（页签、搜索、表格与图标按钮），单元格在 `client/branch-cells.ts`。

## 实现文件

- `rxdb-admin-template/packages/collaboration/src/client/my-changes.ts`、`my-changes-history.ts`、`history-view.ts`、`space-directory.ts`、`space-route.ts`、`mount.ts`
- `rxdb-admin-template/packages/collaboration/src/client/audit-view.ts`、`audit-text.ts`
- `rxdb-admin-template/packages/collaboration/src/client/branches-view.ts`、`branch-cells.ts`、`branch-list.ts`、`branch-management.ts`
- `rxdb-admin-template/packages/collaboration/src/space-features.ts`（功能权限表去掉 `space-history`）、`src/messages.ts`、`src/client/icons.ts`

## References

- [D-32](../../decisions.md#d-32协作三页照-github-desktop-与-github-改版我的修改与历史合成一页审计照拉取请求分支页照-branches)
