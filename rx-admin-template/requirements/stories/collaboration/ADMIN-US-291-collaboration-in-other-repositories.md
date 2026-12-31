---
id: ADMIN-US-291
title: 协作包以文件装进别的仓库，与已有业务共用一个数据库
status: Done
priority: High
epic: ADMIN-EPIC-004
created: 2026-12-23
updated: 2026-12-31
tags: [admin, collaboration, packaging, install]
dependsOn: [ADMIN-US-290]
capabilities: []
---

# 用户故事：协作包以文件装进别的仓库，与已有业务共用一个数据库

## 作为/我想要/以便

**作为** 已有自己的用户端、登录方式与数据库的产品的开发者
**我想要** 把协作包装进自己的仓库，管理端挂在子路径下，协作数据与业务数据放在同一个库里
**以便** 后台直接用模板的工作台、分支与审核，不复制也不改写协作包的源码。

## 范围边界

### In Scope

- 不发布 npm，以 `file:` 安装的 tgz 交付：编译产物、类型声明、安装数据库用的 SQL 与基线
- 应用在子路径下；登录方式、令牌校验可换；离线外壳可关或换成宿主的脚本；不用邀请的部署；账号菜单里的显示名与链接；使用方验收发现的无障碍与显示问题
- 装进已有业务的库：宿主模式的安装与核对、准入函数、合并事务里宿主检查的报错、把已有账号直接加为成员
- 首个使用方是 aiao-media 的管理端

### Out of Scope

- 发布到 npm（协作包保持 `private: true`）
- 使用方自己的模型、发布触发器与数据迁移
- 给已登记的实体加字段：服务端登记得了，已有的本机副本不会补上新列。aiao-media 上线后会用到，由 [ADMIN-US-292](ADMIN-US-292-nullable-field-on-existing-entity.md) 交付
- 中英文词条拆成两个模块、订单页拆出主入口：有使用方需要时另立故事

## 验收标准

| #   | 前置条件                                                         | 操作                                                                                 | 预期结果                                                                                                                    | 状态 |
| --- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 仓库外的空项目，npm 上的 `@aiao/*`                               | 以 `file:` 安装 tgz，导入各入口并打包                                                | 安装没有 peer 冲突，Node 能导入服务端入口，协作包与 `@aiao/*` 的声明没有类型错误                                            | ✅   |
| 2   | 内容不变或有变                                                   | 重新打包                                                                             | 内容不变文件名不变，有变时是新版本，旧文件保留；缺文件或混进测试时打包失败（混进测试的部分由平台 US-345 AC#3 接替）         | ✅   |
| 3   | 应用在 `/admin/`，站点根是别的应用                               | 打开链接、刷新、复制链接、注册离线外壳                                               | 地址都带子路径；离线外壳可以不注册，也可以注册使用方自己的脚本                                                              | ✅   |
| 4   | 使用方有自己的登录方式                                           | 登记自己的会话再登录                                                                 | 身份确认之后才进入，登录失败的原因原样交回                                                                                  | ✅   |
| 5   | 服务不持有签名密钥                                               | 用宿主的令牌校验起服务                                                               | 不读签名密钥的变量；令牌无效、账号不可用、暂时无法判定分别是 401、403、503，其他错误是 500                                  | ✅   |
| 6   | 库里已有业务的表、同步登记与改过的平台函数                       | 以宿主模式安装、重复安装、核对                                                       | 宿主的数据、权限与函数不变，示例业务一样都不装，只核对协作包自己的对象，被动过的照样报出                                    | ✅   |
| 7   | 平台 SQL 没装齐，或库是用另一种方式装的                          | 安装                                                                                 | 停止并写明怎么办，库里没有任何变化                                                                                          | ✅   |
| 8   | 宿主换掉准入函数，某个成员或受邀人不被放行                       | 读工作台、改成员、发邀请、预览发给他的邀请                                           | 读不到工作台，成员与邀请命令以 forbidden 拒绝，协作包与平台的两个邀请预览都为空，个人分区不受影响；重装保留宿主的版本       | ✅   |
| 9   | 宿主的触发器在合并事务里拒绝                                     | 合并                                                                                 | 整笔回滚，宿主写的说明与原因到界面                                                                                          | ✅   |
| 10  | 部署不用邀请                                                     | 打开侧栏、缺审核者的页面、还不是成员的页面                                           | 没有邀请的入口与文案，直接打开邀请页的地址回到第一段                                                                        | ✅   |
| 11  | 认证服务里已有账号                                               | 以部署身份加为成员                                                                   | 写审计，重复执行什么都不做，已是别的角色、没有账号或邮箱未确认时拒绝                                                        | ✅   |
| 12  | 宿主模式，账号的邮箱没确认，或是访客                             | 查询宿主自己按授权函数判定的表                                                       | 登录就读得到自己的个人分区，访客得到空、不报错；团队的作用域一个都没有                                                      | ✅   |
| 13  | 部署环境没有认证服务的密钥                                       | 初始化工作台                                                                         | 只凭迁移所有者的连接核对首名管理员；没有账号或邮箱没确认时拒绝，什么都不建；重复执行不改变什么                              | ✅   |
| 14  | 合并只被使用方注入的检查拦下                                     | 合并到主干，或合并变更请求                                                           | 写明前 20 处的记录、字段与说明，条数是全部的；说明再长，变更请求也打得开                                                    | ✅   |
| 15  | 主干上已有浏览器推送的记录（带创建与修改的时间、创建人、修改人） | 登记下一版数据模式，多一个实体                                                       | 演练与登记都通过，之后新实体的记录与旧记录的修改照常合并；清单里没有的字段照样报出                                          | ✅   |
| 16  | 使用方给出显示名                                                 | 看账号菜单，再改名或清空                                                             | 名字在前、邮箱在下，头像与可访问名称也带上；改名即重绘，没有名字时与不给一样                                                | ✅   |
| 17  | 使用方给出自己的链接                                             | 展开账号菜单，点链接                                                                 | 排在「此设备上的数据」之上，文字原样显示，点它收起菜单并应用内跳转，按着修饰键时由浏览器打开                                | ✅   |
| 18  | 账号菜单已展开                                                   | Tab 从最后一项移出、Shift+Tab 从开关移出；打开「退出账号」的确认框再取消；退出被拦下 | 移出即收起，焦点留在新的位置；确认框打开时菜单保持展开，取消、按 Esc 或关闭之后收起，焦点回到开关；被拦下时菜单展开写明原因 | ✅   |
| 19  | 使用方的页面要按角色加成员                                       | 从 `./auth` 导入 `rolePresets`                                                       | 与根入口是同一份预设，不必加载根入口                                                                                        | ✅   |
| 20  | 审计、历史、「我的修改」与变更请求里的链接                       | 按着 Ctrl、⌘ 或 Shift 点                                                             | 由浏览器在新标签页或新窗口打开同一处内容，当前页不跳转；「查看讨论」在新标签页里定位到那条讨论                              | ✅   |
| 21  | 未推送的修改里有枚举字段                                         | 看推送弹窗、「我的修改」或导出清单                                                   | 显示选项文字，与变更请求的差异一致                                                                                          | ✅   |
| 22  | 在评论框里输入 @                                                 | 用读屏或 axe 检查                                                                    | 没有文本框不支持的属性；没有匹配的成员时列表里也有一个停用的选项                                                            | ✅   |
| 23  | 差异、字段与记录的表比页面宽                                     | 只用键盘；停在表上时页面重绘                                                         | 能停在表上用方向键左右滚动，读屏读得出是哪张表；重绘之后焦点回到同一张表，页面不滚动                                        | ✅   |
| 24  | 打开推送弹窗，或变更请求、审计、分支、搜索页                     | 看按钮与标题                                                                         | 弹窗的标题栏只有一个「关闭」；页内标题是二级，一级标题只有外壳给出的一个                                                    | ✅   |
| 25  | 宿主自己的 SQL 先插一条停用的成员行（代次为默认的 0）再授权      | 看审计                                                                               | 从没当过成员的写「加为成员」并带角色，当过的写「重新启用」；以前写下的记录也按此显示                                        | ✅   |
| 26  | 宿主的 `public` 里有同名的表、视图或函数                         | 以宿主模式首次安装                                                                   | 协作包要用的名字被占着就停止并列出它们，库里没有任何变化；协作包已经不用的名字不碰，宿主的数据不丢                          | ✅   |
| 27  | 宿主的 `public` 里有自己的 `admin_*` 视图                        | 以宿主模式安装；在早先版本装过的库上重装                                             | 宿主的视图照旧能写，早先误挂的拒写触发器摘掉，宿主自己的触发器不动；协作包自己的投影仍拒绝写入                              | ✅   |
| 28  | 宿主的函数、视图或策略直接读 `rx_team`，或放在 `admin_private`   | 以宿主模式安装、重装                                                                 | 不挡安装；协作包自己的读取路径漏了邮箱核对照样报出，宿主换掉的准入函数也在其中                                              | ✅   |
| 29  | `rx_team` 里有宿主自己的团队（没有工作台）                       | 邀请、拒绝、调权限、退出                                                             | 照平台的规则走，不改写权限、不问准入、不写审计；有工作台的团队规则不变，独占一个库时没有工作台照旧报错                      | ✅   |
| 30  | 服务端打成单个文件，包里的目录不在旁边                           | 给出迁移、平台 SQL、团队 SQL 与基线，以宿主模式首次安装                              | 装得完；没有给基线时照旧报错                                                                                                | ✅   |
| 31  | `public` 里已有宿主自己的表与序列，还没装平台 SQL                | 照 README 记下授权，跑四个平台脚本，再恢复与核对                                     | 访客与登录账号的授权与之前逐项相同，没有授权的与列上的授权都在内                                                            | ✅   |

验收证据（[PR #26](https://github.com/aiao-io/aiao/pull/26)）：

- AC#1：仓库外空目录里的试装（npm 上的 `@aiao/*` 0.0.31、Node 26、TypeScript 6、vite 8），记录在 [PR #26](https://github.com/aiao-io/aiao/pull/26) 的描述里。没有在浏览器里接着后端运行，也没有在 Linux、Windows 上试装。
- AC#2：`packages/rx-collaboration/tests/package-manifest.spec.ts`。「混进测试」由平台 [US-345](../../../../requirements/stories/collaboration/US-345-collaboration-package-test-and-deploy-delivery.md) AC#3 接替：四个 `./testing*` 入口现在随包交付，混进用例、或正式入口与命令引用到测试文件时打包失败；规则见[协作包 README「测试支持」](../../../../packages/rx-collaboration/README.md#测试支持)。
- AC#3：`base-path.spec.ts`、`offline-shell.spec.ts`（README 的示例脚本与自带的脚本跑同一组用例：发布前后交错、脚本答成页面文档、两个版本的页面同时交来、`<base href>`）。
- AC#4：`session.spec.ts`。
- AC#5：`runtime.spec.ts`。
- AC#8 的两个邀请预览：放行与不放行的受邀人、成员与宿主自己的团队在 `install-host.integration.spec.ts`，独占一个库时在 `read-policy.integration.spec.ts`，平台那一个除了准入与团队 SQL 03 逐字相同在 `sql-templates.spec.ts`。
- AC#6～9、AC#11、AC#26：`install-host.integration.spec.ts`（真实 PostgreSQL），起点判定另有 `install.spec.ts`，迁移只删自己建过的对象另有 `tests/host-objects-migrations.spec.ts`，报错的转换另有 `team-extension.spec.ts`。
- AC#27～AC#29、AC#31：`install-host.integration.spec.ts`（真实 PostgreSQL），AC#31 执行的就是 README 里的 SQL。两份名单与迁移建出的对象逐个比对、宿主的视图归别的角色所有而摘不掉触发器时停下，在 `tests/host-objects-migrations.spec.ts`；独占一个库时没有工作台照旧报错在 `team-members.integration.spec.ts`。AC#30：`install-bundled.spec.ts`。
- AC#12：`install-host.integration.spec.ts`（真实 PostgreSQL）；独占一个库时的规则不变，用例没有改。
- AC#13：`confirmed-account.spec.ts`，命令本身另有 `install-host.integration.spec.ts`。
- AC#14：`team-entry.spec.ts`、`team-commands/errors.spec.ts`、`sync-workbench.spec.ts`、`pr-view.spec.ts`。
- AC#15：`repository.integration.spec.ts`（真实 PostgreSQL）、`schema-deploy.spec.ts`。修正之前，独占一个库的 Admin 同样登记不了。
- AC#16～AC#18：`account-menu.spec.ts`。
- AC#19：`src/auth.spec.ts`。
- AC#20、AC#24：`audit-view.spec.ts`、`my-changes.spec.ts`、`push-dialog.spec.ts`、`pr-view.spec.ts`、`branches-view.spec.ts`、`workbench-search.spec.ts`，浏览器用例 `pulls.spec.ts`、`branches.spec.ts`、`push.spec.ts`。
- AC#21：`records-view.spec.ts`。AC#25：`audit-text.spec.ts`。AC#22：`pr-view.spec.ts`。AC#23：`elements.spec.ts`、`diff-table.spec.ts`、`my-changes-detail.spec.ts`，成员、邀请与冲突的表在各自的 `*-view.spec.ts`；重绘后焦点回到同一张表：`my-changes.spec.ts`、`branch-update-view.spec.ts`。
- AC#10：`invitations-switch.spec.ts`、`space-unavailable.spec.ts`、`leave-workbench.spec.ts`、`protection-view.spec.ts`、`mount.spec.ts`。

## 技术笔记

用法见[协作包 README「装进别的仓库」](../../../../packages/rx-collaboration/README.md#装进别的仓库)。

宿主模式不执行任何平台脚本：重放会把宿主改过的授权函数、分区函数换回平台默认。所以宿主的平台 SQL 没装齐或是旧版时，安装都停下来，旧版的（误跑过 01、行级安全关着的也算）另写出要按什么次序执行哪几份脚本；重做日志与退回旧版要用的脚本随包带上。安装方式记在 `admin_private` 模式的注释里，忘了带 `ADMIN_INSTALL_MODE=host` 时安装会停止，而不是走另一条路径。宿主模式的核对基线是协作包装上之后多出来或改掉的对象，由安装前后两份快照相减得到，与独占一个库时的基线逐项相同。

个人分区与访客的执行权按安装方式分（[D-58](../../decisions.md#d-58宿主模式下邮箱没确认的账号仍有自己的个人分区)），检查逐处写明的上限见 [D-59](../../decisions.md#d-59只被-admin-的检查拦下时逐处写明)，两项 2026-12-24 由产品负责人确认（选择题，推荐项）。

宿主模式下，对象是谁的按名单认，不按名字的样子或所在的模式认：宿主也会有 `admin_*` 视图，也会把自己的函数放进 `admin_private`。名单在 SQL 里各只有一份（`own_projections()`、`own_read_paths()`），用例逐个比对迁移建出的对象，漏登记就不通过。团队按有没有工作台认：没有工作台的是宿主自己的，五个触发器都放过，两个邀请预览也不问准入。工作台的行客户端写不了；部署方删掉最后一个工作台时，团队里没有别的工作台就一起删，宿主另有直接建在平台上的工作台时留下，从此算宿主自己的，团队行上的成员规则保持最后写下的样子。

平台的邀请预览由团队 SQL 03 建，每次安装都重建，平台默认没有准入。`202612020245` 随后以平台的参数再写它一次，加上准入函数 `admin_private.invitation_preview_admitted()`；先核对调用者再看团队，不放行的人从用时看不出团队在不在。重装时，安装在 03 自己的事务里把带准入的那一个换回来，没有一段时间是放开的；宿主自己重放 03 而没有再装一次时，安装集核对指出它不是产品的版本。准入函数本身与它依靠的 `caller_verified()` 也记在基线里：预览只按名字调用它们，只核对预览的正文看不出准入被换掉。从没有准入的版本第一次升级时，要到 `202612020245` 提交才加上。

平台的 01 对 `public` 整库授权，这里不改它：宿主先记下自己的授权，装完四个脚本再恢复。恢复只收回 01 加上的：整个收回再授会被转授出去的权限挡住（转授的是列权限时仍会挡住，README 写明先收回转授的那些）；对表收回一项权限会把列上的同一项也收走，所以收完再按记录补回。平台自己的表与序列按名字排除在记录之外：01 已经跑过的库记下的是放开之后的样子，照它恢复会把日志重新放开给访客。

协作包自己的对象不靠库的默认权限：README 让宿主收掉 Supabase 给新表与新序列的默认授权，靠它的对象在两种库里权限就不同，核对会一直报偏差。两份安装基线分别在这两种库里生成，`install-host.integration.spec.ts` 核对它们记的权限逐个相同。

准入只管读取、授权与平台的成员命令。命令服务以专用角色连库、没有 `auth.uid()`，同一个判断要由宿主的令牌校验再做一次。

## 实现文件

- `packages/rx-collaboration/scripts/pack.mjs`、`package-manifest.mjs`
- `packages/rx-collaboration/src/server/install.ts`、`install-check.ts`、`identity.ts`、`runtime.ts`、`team-extension.ts`、`repository.ts`、`bootstrap.ts`、`team-hook-facts.ts`、`schemas.ts`
- `packages/rx-collaboration/src/team-commands/errors.ts`
- `packages/rx-collaboration/src/invitations-switch.ts`、`src/client/base-path.ts`、`src/client/session.ts`、`src/client/offline-shell.ts`、`src/client/account-menu.ts`、`src/client/sign-out-confirm.ts`、`src/auth.ts`、`src/client/elements.ts`、`src/client/labels.ts`、`src/client/push-dialog.ts`、`src/client/audit-text.ts`、`src/client/branch-update-view.ts`
- `supabase/migrations/202611160001_collaboration.sql`、`202611290001_team_grants.sql`、`202612120279_read_only_projections.sql`、`202612130280_read_policy_verified.sql`、`202612190290_team_member_events.sql`
- `supabase/install-baseline-host.json`
