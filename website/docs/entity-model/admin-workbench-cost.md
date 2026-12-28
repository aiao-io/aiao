---
id: admin-workbench-cost
title: 接入成本记录：Angular Admin 应用模板
sidebar_label: 接入成本（admin-workbench-cost）
description: 用一项真实业务实测接入 Angular Admin 应用模板新增的代码、依赖与样式要求（US-528）
---

# 接入成本记录：Angular Admin 应用模板

用 Admin 应用模板接一项真实业务，要新增多少代码、加哪些依赖、样式怎么接？换一个业务，哪些还要再写一遍？本文用一次实际接入回答。

数据取自公开仓库 [aiao-media](https://github.com/aiao-io/aiao-media)。它的后台在 2026-12-24 换成
[Angular 模板](https://github.com/aiao-io/aiao/tree/main/rx-admin-template/apps/angular)，接入的第一项业务是「模板目录」：
编辑在后台的工作台里修改提示词模板，经过推送、审核与合并，用户端才看到新内容。
工作台是协作包提供的编辑环境，改动先存在自己的分支里，合并后才生效。三端模板的功能相同，React 与 Vue 没有做过这样的实测。

本文对应需求故事 [US-528](https://github.com/aiao-io/aiao/blob/main/requirements/stories/domain/US-528-admin-consumer-example.md) 的第 2 条验收标准（AC#2）。

## 结论

| 新增行数       | 每个业务都要写 | 只做一次  | 合计      |
| -------------- | -------------- | --------- | --------- |
| 实体定义       | 669            | 310       | 979       |
| 页面与表单配置 | 87             | 1,155     | 1,242     |
| 外壳与登录接线 | 0              | 2,759     | 2,759     |
| 后端           | 526            | 3,000     | 3,526     |
| **代码合计**   | **1,282**      | **7,224** | **8,506** |
| 测试           | 2,044          | 13,771    | 15,815    |

- **换一个业务**，要重写的是左边一列那一类代码。模板目录写了 1,282 行，其中 433 行是初始数据，以及把初始数据和线上旧数据写进库的两个程序。
- **只做一次的接线**有 7,224 行，其中 1,358 行与模板的同名文件相同，照搬即可。后端占了 3,000 行，是最大的一块。
- **依赖里有一个私有包**：协作包 `@aiao/rx-collaboration` 没有发布到 npm，外部项目不能直接安装。见[私有包](#私有包)。
- **样式**选的是 Tailwind CSS 加 daisyUI，不是无样式管线。
- **接入用时没有记录**。提交时间不能代替用时，当时还有别的工作在同时进行。

这些数字说明写了多少，不说明少写了多少：没有人用别的办法把同一项业务再做一遍，所以没有可比的对照。

## 统计口径

- 区间是 `dabfb88`（换模板前的最后一个提交）到 `a4edccc7`（2026-12-25 的主分支），两个提交都在 aiao-media 的主分支上。
- 数的是 `git diff --numstat` 的新增行，包含空行和注释，不扣除删掉的旧代码。
- 每个文件整个归入一类。有的共用文件还含有别的改动或另一项业务的内容，少的几行，多的上百行
  （如 `workbench-entities.spec.ts`、`95-assertions.sql`），没有拆开，所以合计偏高。
- 起点不是空项目：换模板前，aiao-media 已经有 Supabase、API，以及用 `@aiao/rx-admin-angular` 做外壳的旧后台。从零开始的项目还要加上这些。

复算命令见[复算](#复算)，逐文件的行数见[逐文件清单](#逐文件清单)。

## 每个业务都要写的

| 文件                                                | 行数 | 内容                                 | 什么时候需要                 |
| --------------------------------------------------- | ---- | ------------------------------------ | ---------------------------- |
| `packages/domain/…/prompt-template.ts`              | 107  | 实体声明，16 个字段                  | 每个实体都要                 |
| `packages/domain/…/template-fields.ts`              | 37   | 取值范围与字段显示名                 | 声明和检查要共用这些取值时   |
| `packages/domain/…/record-checks.ts`                | 224  | 填写、送审与合并时的检查             | 有实体声明表达不了的规则时   |
| `packages/domain/…/public-template.ts`              | 95   | 工作台记录与公开目录格式的互转       | 合并后要发布给用户端时       |
| `infra/supabase/workbench/40-publish-templates.sql` | 299  | 合并时在同一个事务里写公开目录       | 同上                         |
| `apps/admin/…/template-form.ts`                     | 87   | 字段的填写说明与封面选项             | 要专门的表单时               |
| `packages/api-contracts/…/starter-templates.ts`     | 206  | 初始数据，11 条模板                  | 有初始数据时                 |
| `scripts/supabase/build-template-seed.mjs`          | 85   | 把初始数据写进还没有启用工作台的库   | 有这样的库要先用上初始数据时 |
| `apps/workbench/src/import-templates.ts`            | 142  | 把线上已有的模板和初始数据导入工作台 | 有旧数据要带进来时           |

没有写专门表单的实体，用实体声明生成的表单。所以一个不用发布、没有特殊规则、也没有旧数据的业务，只要写实体声明并登记。

登记一个新实体要改这些共用文件，除第 5 项外每处几行：

1. `workbench-entities.ts` 的 `ENTITIES`：加上实体，把同一个文件里的 `WORKBENCH_SCHEMA_VERSION` 加一，再运行 `pnpm nx run domain:schema-manifest`，
   重新生成 `schema/collaboration-schema.json`。这是数据模式清单，命令服务按它登记实体的结构。
2. `record-checks.ts` 末尾的检查表：加一行。aiao-media 的用例要求每个实体都有。
3. `entity-forms.ts`：有专门表单时加一行。
4. `workbench-menu.ts`：图标与菜单分组，不加就用通用图标。
5. 要发布的内容：在 `40-publish-templates.sql` 末尾的发布入口加一个分支；写一个迁移，放宽 `034-workbench-foundation.sql` 里限定内容种类的两处检查约束
   （和模板一样写进 `media_public_content` 时，还有 `005-product-content.sql` 里 `media_content_drafts.kind` 的一处）；
   再把新种类登记进 `media_private.workbench` 的 `kinds`。旧后台也能写这份内容时，`50-stop-write.sql` 与 `95-assertions.sql` 也要改。
6. 已有的用例：`workbench-entities.spec.ts`、`record-checks.spec.ts`、`entity-registry.spec.ts` 与 `schema-upgrade.test.ts` 里写着实体清单或数据模式编号，
   `workbench-menu.spec.ts` 与 `workbench-shell.spec.mts` 里写着菜单项，要一起改。

### 第二项业务的实测

同一个区间里，aiao-media 又接了第二项业务「能力目录」，有 5 个实体。它自己的文件如下，不含测试，没有计入上面的合计：

| 部分                           | 文件数 | 新增行数  |
| ------------------------------ | ------ | --------- |
| 实体、取值范围、检查与存储格式 | 8      | 1,645     |
| 表单与列表说明                 | 4      | 414       |
| 发布 SQL 与启停命令            | 4      | 848       |
| **合计**                       | **16** | **2,907** |

它还要用供应商密钥，密钥的表、SQL 与页面另有 4 个文件、593 行，表里没有算。

外壳和登录（`shell/`、`console/`）没有为它新增文件，改动是菜单登记，以及从旧配置页转到新页面的几十行。
但「只做一次」的代码也不是一次写成的：只有模板目录时，表单对话框是 48 行的 `template-form-dialog.ts`；
第二项业务要按类型显示字段，才改写成现在通用的 `entity-form-dialog.ts`（266 行）。

## 只做一次的接线

| 部分           | 主要内容                                                                                                       |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| 实体定义       | 实体登记、记录取值的读法、数据模式清单的生成脚本                                                               |
| 页面与表单配置 | 实体列表页、表单对话框、工作台布局、团队库工厂、界面词条                                                       |
| 外壳与登录接线 | 菜单、门禁、同步部件、后台自己的登录页与会话、成员添加、子路径 `/admin/` 与离线支持                            |
| 后端           | 安装与核对用的 SQL、成员同步、关掉旧后台的写入口与回退，Node 命令服务，部署文件（compose、反向代理、打包脚本） |

前端有 27 个新文件与模板 `src/app` 下的文件同路径，共 1,779 行：1,358 行与模板相同，9 个文件一字未改，自己改写的是 421 行。
改得最多的是登录页（模板用邮箱验证码登录，aiao-media 用自己的登录方式）与菜单。

另有 1,820 行是脚本生成的数据模式清单，不用手写，单独列出。其中 1,443 行来自第二项业务，只有模板目录时是 377 行。

## 没有计入的改动

整个区间一共新增 66,741 行，上面计入代码、测试与生成的清单共 26,141 行。其余没有计入：

| 没有计入                                                            | 原因                                                                                                                                       |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 能力目录与供应商密钥，及其测试                                      | 另一项业务                                                                                                                                 |
| 用户、积分、任务等运营页面，旧的模型与供应商配置页                  | 产品自己的页面，不经过工作台                                                                                                               |
| 迁移 `032`、`035`、`036`，652 行                                    | 产品后台的账号、积分与任务函数。成员同步、启停 SQL、安装核对、命令服务的初始化命令与登录门禁都用到其中的账号函数，照搬后端时要有对应的函数 |
| 迁移 `031`，71 行                                                   | 用户数据同步的变更历史与通知权限，不在后台里；安装核对会检查它的两个函数                                                                   |
| `product-client*.ts`                                                | 产品后台接口的客户端，运营页面在用，登录与成员页也用                                                                                       |
| 首次安装页、账号与资料页                                            | 产品自己的页面                                                                                                                             |
| 另一种部署方式的统一登录，含登录回调页与登录预发页                  | 与模板目录无关                                                                                                                             |
| 用户端、API、桌面端与共用的接口契约，及其测试                       | 不在后台里                                                                                                                                 |
| 旧后台的 Edge Function `admin-api`，API 的配置同步                  | 工作台不使用                                                                                                                               |
| `@aiao/*` 从 0.0.30 升到 0.0.31 的数据库迁移与平台参考 SQL          | 依赖升级                                                                                                                                   |
| `@aiao/rx-model` 0.0.31 的补丁，13 行                               | 修正已发布版本的问题，见[依赖清单](#依赖清单)                                                                                              |
| 说明文档、CI 与仓库配置、锁文件，通用的开发、发布与升级脚本及其测试 | 不是为这项业务写的                                                                                                                         |

## 依赖清单

以 aiao-media `a4edccc7` 的 `package.json` 为准。「新增」指换模板时加进来的，「原有」指旧后台已经在用，其中 `@aiao/*` 同时从 0.0.30 升到 0.0.31。

### 后台

| 包                                             | 版本            | 用途                                                                                                | 换模板时 |
| ---------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------- | -------- |
| `@rx-admin-template/collaboration`             | 0.0.31 的文件包 | 工作台与协作界面，**私有包**，现名 `@aiao/rx-collaboration`                                         | 新增     |
| `@aiao/rx`                                     | 0.0.31          | 实体、元数据与数据库                                                                                | 原有     |
| `@aiao/rx-angular`                             | 0.0.31          | Angular 绑定与响应式查询                                                                            | 原有     |
| `@aiao/rx-model`、`@aiao/rx-model-angular`     | 0.0.31          | 由实体生成的列表、详情与表单。`@aiao/rx-model` 0.0.31 的不分组列表行号全是 0，aiao-media 用补丁修正 | 原有     |
| `@aiao/rx-admin`、`@aiao/rx-admin-angular`     | 0.0.31          | 后台外壳、布局与偏好                                                                                | 原有     |
| `@aiao/rx-i18n`、`@aiao/rx-i18n-angular`       | 0.0.31          | 界面词条                                                                                            | 原有     |
| `@aiao/rx-adapter-sqlite-wasm`                 | 0.0.31          | 浏览器里的工作台副本                                                                                | 原有     |
| `@subframe7536/sqlite-wasm`                    | 1.3.1           | 上一项用的 WASM 文件，声明在仓库根                                                                  | 原有     |
| `@aiao/rx-adapter-supabase`                    | 0.0.31          | 核对身份与读取授权，协作包要求                                                                      | 原有     |
| `@aiao/rx-plugin-history`                      | 0.0.31          | 撤销与重做                                                                                          | 原有     |
| `@aiao/rx-plugin-search`                       | 0.0.31          | 全文搜索                                                                                            | 新增     |
| `@aiao/rx-plugin-team`                         | 0.0.31          | 成员、变更请求与合并，协作包要求                                                                    | 新增     |
| `@aiao/rx-plugin-working-tree`                 | 0.0.31          | 本机分支与提交，协作包要求                                                                          | 原有     |
| `@aiao/rx-plugin-sync`                         | 0.0.31          | 同步，协作包要求                                                                                    | 原有     |
| `@aiao/rx-plugin-graph`                        | 0.0.31          | `@aiao/rx-angular` 要求                                                                             | 原有     |
| `@aiao/rx-plugin-querycache`                   | 0.0.31          | 旧后台留下的声明，现在的源码没有导入                                                                | 原有     |
| `@aiao/utils`                                  | 0.0.31          | `@aiao/rx-angular` 与 `@aiao/rx-plugin-team` 要求，原来只声明在仓库根                               | 原有     |
| `@aiao/error-reporting`                        | 0.0.31          | 错误上报，协作包要求                                                                                | 新增     |
| `@aiao/supabase-dev`                           | 0.0.31          | 本地 Supabase 工具，协作包要求                                                                      | 新增     |
| `@aiao/supabase-jwt`                           | 0.0.31          | 令牌校验，协作包要求                                                                                | 新增     |
| `@aiao/supabase-sql`                           | 0.0.31          | Supabase SQL 模板，协作包要求                                                                       | 新增     |
| `@visactor/vtable`、`@visactor/vtable-editors` | ~1.26.9         | 列表的表格引擎，协作包要求，原来只声明在仓库根                                                      | 原有     |
| `@supabase/supabase-js`                        | ^2.120.1        | 登录与后端连接                                                                                      | 原有     |
| `@angular/*`（7 个包）                         | 22.3.4          | 框架，含 `@angular/cdk`、`forms` 与 `router`                                                        | 原有     |
| `@lucide/angular`                              | 1.94.0          | 图标                                                                                                | 原有     |
| `ngxtension`                                   | ^7.3.1          | `@aiao/rx-angular` 要求                                                                             | 原有     |
| `intl-messageformat`                           | ^12.2.1         | `@aiao/rx-i18n` 自带的依赖，源码没有直接导入                                                        | 原有     |
| `rxjs`                                         | ^7.8.2          | 响应式运行时                                                                                        | 原有     |
| `zone.js`                                      | 0.16.4          | 只有单元测试加载，应用运行时不用                                                                    | 原有     |
| `tailwindcss`、`@tailwindcss/postcss`          | ^4.3.5          | 样式（开发依赖）                                                                                    | 原有     |
| `daisyui`                                      | ^5.8.3          | 样式（开发依赖）                                                                                    | 原有     |
| `@aiao/rx-adapter-pglite`                      | 0.0.31          | 测试用的内存数据库（开发依赖）                                                                      | 原有     |
| `vitest`                                       | 5.1.2           | 测试（开发依赖）                                                                                    | 原有     |

`package.json` 里还有三个包没有列出。`@aiao-media/domain` 与 `@aiao-media/api-contracts` 是工作区内部包，实体声明、检查与初始数据就在里面，
这几部分的行数已经计入；它们不是外部依赖。另一个是只供统一登录部署使用的私有包，与模板目录无关。

### 命令服务

命令服务是新增的 Node 26 程序，负责推送、审核与合并。它的直接依赖是协作包与 `pg`（^8.23.1，开发时加 `@types/pg`），
以及 `@aiao/rx-plugin-working-tree`、`@aiao/rx-plugin-team`（只用类型）和上面两个工作区内部包。
其余 `@aiao/*`、`@supabase/supabase-js`、`rxjs` 与 `@visactor/*` 是协作包要求的，版本同上表。
构建时由仓库根的 `esbuild`（^0.28.2，原有）打成两个单文件：长期运行的命令服务，和安装、初始化等部署命令。

运行还需要一套 Supabase：Auth、PostgREST、Realtime 与 PostgreSQL。

### 私有包

协作包提供工作台、变更请求、审核、合并与命令服务，模板离不开它。它的源码在本仓库的
[`packages/rx-collaboration`](https://github.com/aiao-io/aiao/blob/main/packages/rx-collaboration/README.md)，但**没有发布到 npm**，
`npm install` 装不到。现在只能从源码打成文件再安装，步骤见它的 README「装进别的仓库」；这条路没有在仓外由外部读者验证过。

aiao-media 用的是改名前的版本，包名还是 `@rx-admin-template/collaboration`。上表其余的 `@aiao/*` 包都能从 npm 安装 0.0.31。

## 样式要求

用 **Tailwind CSS 4 加 daisyUI 5**，经 PostCSS 接入。没有测过无样式管线时的效果。

`.postcssrc.json` 登记插件：

```json
{ "plugins": { "@tailwindcss/postcss": {} } }
```

`src/styles.css` 按顺序导入各包的样式入口，再启用 daisyUI 主题：

```css
@import 'tailwindcss';
@import '@aiao/rx-model-angular/tailwind.css';
@import '@aiao/rx-admin-angular/tailwind.css';
@import '@aiao/rx-admin/admin.css';
@import '@rx-admin-template/collaboration/tailwind.css';

@plugin 'daisyui/index.js' {
  themes:
    light --default,
    dark --prefersdark;
  root: ':is(:host, :root)';
}

@utility page-host {
  @apply bg-base-100 flex h-full flex-col;
}

html,
body,
app-root {
  height: 100%;
}
```

各包的 `tailwind.css` 让 Tailwind 扫描包内组件用到的工具类，少导入一个，那个包的组件就缺样式。`page-host` 是模板页面用的布局类，
它和外壳按百分比取高度，所以最后一条规则也要有。
旧后台已经有这条管线，这次接入新增的入口是协作包那一行与 `page-host`。aiao-media 另外启用了 5 个主题，并写了几条自己的样式修正。

## 复算

需要 Git、awk 与 bash 或 zsh。克隆 aiao-media 后，在仓库里运行；每组先列出文件，最后一行是合计：

```bash
git clone https://github.com/aiao-io/aiao-media.git
cd aiao-media
```

```bash
added() {
  echo "== $1"; shift
  git diff --numstat --no-renames dabfb88 a4edccc7 -- "$@" | awk '{ print $1, $3; sum += $1 } END { print sum, "total" }'
}

added '实体定义（每个业务）' \
  packages/domain/src/workbench/{prompt-template,template-fields,public-template,record-checks}.ts \
  packages/api-contracts/src/starter-templates.ts

added '实体定义（只做一次）' \
  packages/domain/src/workbench/{workbench-entities,record-values,index}.ts \
  packages/domain/{package,project,tsconfig,tsconfig.lib}.json \
  scripts/schema-manifest.mjs

added '页面与表单（每个业务）' \
  apps/admin/src/app/entities/template-form.ts

added '页面与表单（只做一次）' \
  apps/admin/src/app/entities/{entity-form,entity-forms,entity-registry,workbench-entities,collaboration-labels}.ts \
  apps/admin/src/app/pages/{entity-list-page,entity-form-dialog,entity-shell,space-page,space-database,space-empty-state}.ts \
  apps/admin/src/app/rx/team-database.ts \
  apps/admin/src/app/i18n/{domain-messages,page-messages,workbench-i18n}.ts \
  apps/admin/src/app/{space-pages,space-pages.types}.ts

added '外壳与登录（只做一次）' \
  apps/admin/{app.config,package,project,tsconfig.app}.json \
  apps/admin/proxy.conf.mjs \
  apps/admin/src/index.html \
  apps/admin/src/{main,wasm.d}.ts \
  apps/admin/src/styles.css \
  apps/admin/scripts/build-offline-worker.mjs \
  apps/admin/scripts/offline-worker.js \
  apps/admin/src/app/{app,app.routes,app-config,app-config.types}.ts \
  apps/admin/src/app/shell/{account-menu,auth-gate,base-path-links,offline-shell,package-setup,page-address,pushable-badge,space-access-gate,sync-slot,sync-workbench,workbench-menu,workbench-page-settings,workbench-shell,workbench-unreachable}.ts \
  apps/admin/src/app/console/{add-member,console-account,console-gate,console-pages,console-session,console-tabs,installation,public-page,reconnect,return-address,workbench-gate}.ts \
  apps/admin/src/app/pages/{login-page,no-access-page,add-member-page}.ts \
  apps/admin/src/app/ops/console-access.ts

added '后端（每个业务）' \
  infra/supabase/workbench/40-publish-templates.sql \
  apps/workbench/src/import-templates.ts \
  scripts/supabase/build-template-seed.mjs

added '后端（只做一次）' \
  infra/supabase/workbench/{10-host-admission,20-member-guards,30-members,50-stop-write,60-lifecycle,90-apply,95-assertions,name-guard,rollback}.sql \
  infra/supabase/migrations/034-workbench-foundation.sql \
  apps/workbench/src/{acting-admin,cli,commands,editor-client,identity-verifier,install-files,install,main,owner,refusal,service,settings,workspace}.ts \
  apps/workbench/{package,project,tsconfig}.json \
  apps/workbench/scripts/build.mjs \
  deploy/self-hosted/compose.yaml \
  deploy/self-hosted/Caddyfile \
  scripts/release/{prepare-self-hosted,package-admin}.mjs \
  scripts/dev/prepare-workbench.mjs \
  scripts/supabase/supabase-local.mjs

added '测试（每个业务）' \
  packages/domain/src/workbench/{public-template.spec,record-checks.spec,template-samples}.ts \
  packages/api-contracts/src/starter-templates.spec.ts \
  apps/admin/src/app/entities/template-form.spec.ts \
  apps/workbench/test/stack/{template,templates}.mjs \
  scripts/supabase/{workbench-publish.test,build-template-seed.test}.mjs \
  apps/web-e2e/src/{workbench-templates.spec,workbench-user.spec}.mts

added '测试（只做一次）' \
  packages/domain/src/workbench/{workbench-entities.spec,record-sample,samples}.ts \
  packages/domain/tsconfig.spec.json \
  scripts/schema-manifest.spec.mjs \
  apps/admin/src/app/{app.spec,app.routes.spec,first-load.spec}.ts \
  apps/admin/src/app/entities/{entity-registry.spec,row-numbers.spec}.ts \
  apps/admin/src/app/i18n/workbench-i18n.spec.ts \
  apps/admin/src/app/pages/{entity-form-dialog.spec,entity-form.integration.spec,entity-list-page.spec,entity-shell.spec,memory-database.testing,space-database.spec,space-page.spec,public-pages.spec,add-member-page.spec}.ts \
  apps/admin/src/app/rx/team-database.spec.ts \
  apps/admin/src/app/shell/{account-menu.spec,auth-gate.spec,base-path-links.spec,offline-shell.spec,page-address.spec,pushable-badge.spec,space-access-gate.spec,workbench-menu.spec,workbench-page-settings.spec,workbench-shell.spec,workbench-unreachable.spec}.ts \
  apps/admin/src/app/console/{add-member.spec,console-account.spec,console-gate.spec,console-session.spec,console-tabs.spec,console.testing,installation.spec,revoked-role.spec}.ts \
  apps/admin/src/test-setup.ts \
  apps/admin/tsconfig.spec.json \
  apps/admin/vitest.config.mts \
  apps/admin/scripts/{build-offline-worker.test,offline-worker.test,offline-worker.testing}.mjs \
  apps/workbench/src/{bundle.test,commands.test,editor-client.test,identity-verifier.test,install.test,service.test,settings.test}.ts \
  apps/workbench/test/{database,rest,stack}.ts \
  apps/workbench/test/stack/{acceptance.test,access,environment,install,lifecycle,members,stack,sync}.mjs \
  apps/workbench/test/stack/desk.ts \
  scripts/supabase/{workbench-fixture,workbench-install.test,workbench-members.test,workbench-name-guard.test,supabase-local.test}.mjs \
  scripts/dev/prepare-workbench.test.mjs \
  scripts/release/{self-hosted-install.test,self-hosted-caddy.test,self-hosted-config.test,package-admin.test}.mjs \
  apps/web-e2e/{workbench.config,admin-offline.config}.ts \
  apps/web-e2e/scripts/{workbench-acceptance,workbench-origin,admin-offline-server}.mjs \
  apps/web-e2e/src/{workbench-fixture,workbench-members.spec,workbench-shell.spec,workbench-a11y.spec}.mts \
  apps/web-e2e/src/admin-offline.spec.ts

added '生成的清单' \
  schema/{collaboration-schema,collaboration-schema.lock}.json
```

第二项业务，接着上面的终端运行：

```bash
added '能力目录' \
  packages/domain/src/workbench/{provider-connection,image-model,media-capability,capability-fields,capability-checks,platform-catalog,platform-records}.ts \
  packages/api-contracts/src/platform-configuration.ts \
  apps/admin/src/app/entities/{connection-form,image-model-form,media-capability-form}.ts \
  apps/admin/src/app/pages/capability-notice.ts \
  infra/supabase/workbench/{42-capability-checks,44-publish-capabilities,65-capability-lifecycle}.sql \
  apps/workbench/src/capabilities.ts
```

与模板比对，在一个空目录里运行，里面放好 `aiao` 与 `aiao-media` 两个仓库的克隆。`cb43766a` 是 aiao-media 所用协作包的来源提交。
每行依次是总行数、与模板不同的行数和文件：

```bash
mkdir template media
git -C aiao archive cb43766a rx-admin-template/apps/angular/src/app | tar -x -C template --strip-components 4
git -C aiao-media archive a4edccc7 apps/admin/src/app | tar -x -C media --strip-components 3
(cd media && find app -name '*.ts' ! -name '*.spec.ts' ! -name app.ts ! -name app.routes.ts) | sort | while read -r file; do
  [ -f "template/$file" ] || continue
  changed=$(git diff --no-index --numstat "template/$file" "media/$file" | cut -f1)
  echo "$(wc -l < "media/$file") ${changed:-0} $file"
done | awk '{ print; lines += $1; own += $2; if ($2 == 0) same++ } END { print NR " files, " lines " lines, " lines - own " identical, " own " own, " same + 0 " files unchanged" }'
```

依赖与样式直接看文件，回到 `aiao-media` 目录里运行；换掉包名，就能逐个确认 npm 上有没有这个版本：

```bash
cd aiao-media
git show a4edccc7:apps/admin/package.json
git show a4edccc7:apps/workbench/package.json
git show a4edccc7:apps/admin/src/styles.css
npm view @aiao/rx-plugin-team@0.0.31 version
```

表单对话框原来的行数，和只有模板目录时清单的行数，要看公开的 `next-1121` 分支：这些提交合入主分支时并成了一个。

```bash
git show 0651891^:apps/admin/src/app/pages/template-form-dialog.ts | wc -l
git show 4f09d17^:schema/collaboration-schema.json | wc -l
git show 4f09d17^:schema/collaboration-schema.lock.json | wc -l
```

应用能不能运行，由 aiao-media 的浏览器验收核对，需要 Docker：

```bash
pnpm nx run aiao-media-e2e:workbench-e2e
```

## 还没有验证的

- **仓外安装**（AC#1）：在仓库外只用发布产物搭起来并跑通。协作包没有公开发布，现在做不了。
- **试用者独立重搭**（AC#3）：由没有参与开发的人按文档重搭，记录步骤、问题与用时。

两项在 US-528 里是候选：还没有承诺要做，等协作包能公开安装、也有独立试用者时再评审。本文的实测不算完成它们。

## 逐文件清单

路径从 aiao-media 仓库根算起，行数是新增行。

### 实体定义（每个业务）

5 个文件，669 行。

| 文件                                               | 新增行数 |
| -------------------------------------------------- | -------- |
| `packages/api-contracts/src/starter-templates.ts`  | 206      |
| `packages/domain/src/workbench/prompt-template.ts` | 107      |
| `packages/domain/src/workbench/public-template.ts` | 95       |
| `packages/domain/src/workbench/record-checks.ts`   | 224      |
| `packages/domain/src/workbench/template-fields.ts` | 37       |

### 实体定义（只做一次）

8 个文件，310 行。

| 文件                                                  | 新增行数 |
| ----------------------------------------------------- | -------- |
| `packages/domain/package.json`                        | 17       |
| `packages/domain/project.json`                        | 23       |
| `packages/domain/src/workbench/index.ts`              | 14       |
| `packages/domain/src/workbench/record-values.ts`      | 56       |
| `packages/domain/src/workbench/workbench-entities.ts` | 31       |
| `packages/domain/tsconfig.json`                       | 3        |
| `packages/domain/tsconfig.lib.json`                   | 5        |
| `scripts/schema-manifest.mjs`                         | 161      |

### 页面与表单（每个业务）

1 个文件，87 行。

| 文件                                           | 新增行数 |
| ---------------------------------------------- | -------- |
| `apps/admin/src/app/entities/template-form.ts` | 87       |

### 页面与表单（只做一次）

17 个文件，1,155 行。

| 文件                                                  | 新增行数 |
| ----------------------------------------------------- | -------- |
| `apps/admin/src/app/entities/collaboration-labels.ts` | 14       |
| `apps/admin/src/app/entities/entity-form.ts`          | 73       |
| `apps/admin/src/app/entities/entity-forms.ts`         | 25       |
| `apps/admin/src/app/entities/entity-registry.ts`      | 53       |
| `apps/admin/src/app/entities/workbench-entities.ts`   | 26       |
| `apps/admin/src/app/i18n/domain-messages.ts`          | 8        |
| `apps/admin/src/app/i18n/page-messages.ts`            | 15       |
| `apps/admin/src/app/i18n/workbench-i18n.ts`           | 80       |
| `apps/admin/src/app/pages/entity-form-dialog.ts`      | 266      |
| `apps/admin/src/app/pages/entity-list-page.ts`        | 167      |
| `apps/admin/src/app/pages/entity-shell.ts`            | 52       |
| `apps/admin/src/app/pages/space-database.ts`          | 79       |
| `apps/admin/src/app/pages/space-empty-state.ts`       | 58       |
| `apps/admin/src/app/pages/space-page.ts`              | 167      |
| `apps/admin/src/app/rx/team-database.ts`              | 55       |
| `apps/admin/src/app/space-pages.ts`                   | 10       |
| `apps/admin/src/app/space-pages.types.ts`             | 7        |

### 外壳与登录（只做一次）

44 个文件，2,759 行。

| 文件                                                  | 新增行数 |
| ----------------------------------------------------- | -------- |
| `apps/admin/app.config.json`                          | 9        |
| `apps/admin/package.json`                             | 27       |
| `apps/admin/project.json`                             | 31       |
| `apps/admin/proxy.conf.mjs`                           | 10       |
| `apps/admin/scripts/build-offline-worker.mjs`         | 44       |
| `apps/admin/scripts/offline-worker.js`                | 153      |
| `apps/admin/src/app/app-config.ts`                    | 7        |
| `apps/admin/src/app/app-config.types.ts`              | 26       |
| `apps/admin/src/app/app.routes.ts`                    | 69       |
| `apps/admin/src/app/app.ts`                           | 245      |
| `apps/admin/src/app/console/add-member.ts`            | 50       |
| `apps/admin/src/app/console/console-account.ts`       | 100      |
| `apps/admin/src/app/console/console-gate.ts`          | 75       |
| `apps/admin/src/app/console/console-pages.ts`         | 59       |
| `apps/admin/src/app/console/console-session.ts`       | 273      |
| `apps/admin/src/app/console/console-tabs.ts`          | 16       |
| `apps/admin/src/app/console/installation.ts`          | 96       |
| `apps/admin/src/app/console/public-page.ts`           | 52       |
| `apps/admin/src/app/console/reconnect.ts`             | 17       |
| `apps/admin/src/app/console/return-address.ts`        | 29       |
| `apps/admin/src/app/console/workbench-gate.ts`        | 34       |
| `apps/admin/src/app/ops/console-access.ts`            | 22       |
| `apps/admin/src/app/pages/add-member-page.ts`         | 146      |
| `apps/admin/src/app/pages/login-page.ts`              | 137      |
| `apps/admin/src/app/pages/no-access-page.ts`          | 61       |
| `apps/admin/src/app/shell/account-menu.ts`            | 70       |
| `apps/admin/src/app/shell/auth-gate.ts`               | 52       |
| `apps/admin/src/app/shell/base-path-links.ts`         | 38       |
| `apps/admin/src/app/shell/offline-shell.ts`           | 16       |
| `apps/admin/src/app/shell/package-setup.ts`           | 10       |
| `apps/admin/src/app/shell/page-address.ts`            | 13       |
| `apps/admin/src/app/shell/pushable-badge.ts`          | 36       |
| `apps/admin/src/app/shell/space-access-gate.ts`       | 87       |
| `apps/admin/src/app/shell/sync-slot.ts`               | 52       |
| `apps/admin/src/app/shell/sync-workbench.ts`          | 67       |
| `apps/admin/src/app/shell/workbench-menu.ts`          | 220      |
| `apps/admin/src/app/shell/workbench-page-settings.ts` | 18       |
| `apps/admin/src/app/shell/workbench-shell.ts`         | 157      |
| `apps/admin/src/app/shell/workbench-unreachable.ts`   | 59       |
| `apps/admin/src/index.html`                           | 5        |
| `apps/admin/src/main.ts`                              | 34       |
| `apps/admin/src/styles.css`                           | 30       |
| `apps/admin/src/wasm.d.ts`                            | 5        |
| `apps/admin/tsconfig.app.json`                        | 2        |

### 后端（每个业务）

3 个文件，526 行。

| 文件                                                | 新增行数 |
| --------------------------------------------------- | -------- |
| `apps/workbench/src/import-templates.ts`            | 142      |
| `infra/supabase/workbench/40-publish-templates.sql` | 299      |
| `scripts/supabase/build-template-seed.mjs`          | 85       |

### 后端（只做一次）

33 个文件，3,000 行。

| 文件                                                     | 新增行数 |
| -------------------------------------------------------- | -------- |
| `apps/workbench/package.json`                            | 31       |
| `apps/workbench/project.json`                            | 87       |
| `apps/workbench/scripts/build.mjs`                       | 39       |
| `apps/workbench/src/acting-admin.ts`                     | 73       |
| `apps/workbench/src/cli.ts`                              | 9        |
| `apps/workbench/src/commands.ts`                         | 138      |
| `apps/workbench/src/editor-client.ts`                    | 423      |
| `apps/workbench/src/identity-verifier.ts`                | 66       |
| `apps/workbench/src/install-files.ts`                    | 47       |
| `apps/workbench/src/install.ts`                          | 109      |
| `apps/workbench/src/main.ts`                             | 19       |
| `apps/workbench/src/owner.ts`                            | 58       |
| `apps/workbench/src/refusal.ts`                          | 38       |
| `apps/workbench/src/service.ts`                          | 76       |
| `apps/workbench/src/settings.ts`                         | 49       |
| `apps/workbench/src/workspace.ts`                        | 162      |
| `apps/workbench/tsconfig.json`                           | 27       |
| `deploy/self-hosted/Caddyfile`                           | 45       |
| `deploy/self-hosted/compose.yaml`                        | 69       |
| `infra/supabase/migrations/034-workbench-foundation.sql` | 85       |
| `infra/supabase/workbench/10-host-admission.sql`         | 13       |
| `infra/supabase/workbench/20-member-guards.sql`          | 46       |
| `infra/supabase/workbench/30-members.sql`                | 196      |
| `infra/supabase/workbench/50-stop-write.sql`             | 56       |
| `infra/supabase/workbench/60-lifecycle.sql`              | 162      |
| `infra/supabase/workbench/90-apply.sql`                  | 7        |
| `infra/supabase/workbench/95-assertions.sql`             | 419      |
| `infra/supabase/workbench/name-guard.sql`                | 144      |
| `infra/supabase/workbench/rollback.sql`                  | 18       |
| `scripts/dev/prepare-workbench.mjs`                      | 152      |
| `scripts/release/package-admin.mjs`                      | 30       |
| `scripts/release/prepare-self-hosted.mjs`                | 47       |
| `scripts/supabase/supabase-local.mjs`                    | 60       |

### 测试（每个业务）

11 个文件，2,044 行。

| 文件                                                    | 新增行数 |
| ------------------------------------------------------- | -------- |
| `apps/admin/src/app/entities/template-form.spec.ts`     | 118      |
| `apps/web-e2e/src/workbench-templates.spec.mts`         | 331      |
| `apps/web-e2e/src/workbench-user.spec.mts`              | 350      |
| `apps/workbench/test/stack/template.mjs`                | 14       |
| `apps/workbench/test/stack/templates.mjs`               | 293      |
| `packages/api-contracts/src/starter-templates.spec.ts`  | 42       |
| `packages/domain/src/workbench/public-template.spec.ts` | 85       |
| `packages/domain/src/workbench/record-checks.spec.ts`   | 132      |
| `packages/domain/src/workbench/template-samples.ts`     | 147      |
| `scripts/supabase/build-template-seed.test.mjs`         | 180      |
| `scripts/supabase/workbench-publish.test.mjs`           | 352      |

### 测试（只做一次）

85 个文件，13,771 行。

| 文件                                                       | 新增行数 |
| ---------------------------------------------------------- | -------- |
| `apps/admin/scripts/build-offline-worker.test.mjs`         | 76       |
| `apps/admin/scripts/offline-worker.test.mjs`               | 255      |
| `apps/admin/scripts/offline-worker.testing.mjs`            | 152      |
| `apps/admin/src/app/app.routes.spec.ts`                    | 221      |
| `apps/admin/src/app/app.spec.ts`                           | 471      |
| `apps/admin/src/app/console/add-member.spec.ts`            | 62       |
| `apps/admin/src/app/console/console-account.spec.ts`       | 122      |
| `apps/admin/src/app/console/console-gate.spec.ts`          | 102      |
| `apps/admin/src/app/console/console-session.spec.ts`       | 462      |
| `apps/admin/src/app/console/console-tabs.spec.ts`          | 45       |
| `apps/admin/src/app/console/console.testing.ts`            | 135      |
| `apps/admin/src/app/console/installation.spec.ts`          | 118      |
| `apps/admin/src/app/console/revoked-role.spec.ts`          | 180      |
| `apps/admin/src/app/entities/entity-registry.spec.ts`      | 50       |
| `apps/admin/src/app/entities/row-numbers.spec.ts`          | 51       |
| `apps/admin/src/app/first-load.spec.ts`                    | 67       |
| `apps/admin/src/app/i18n/workbench-i18n.spec.ts`           | 29       |
| `apps/admin/src/app/pages/add-member-page.spec.ts`         | 132      |
| `apps/admin/src/app/pages/entity-form-dialog.spec.ts`      | 202      |
| `apps/admin/src/app/pages/entity-form.integration.spec.ts` | 95       |
| `apps/admin/src/app/pages/entity-list-page.spec.ts`        | 226      |
| `apps/admin/src/app/pages/entity-shell.spec.ts`            | 69       |
| `apps/admin/src/app/pages/memory-database.testing.ts`      | 21       |
| `apps/admin/src/app/pages/public-pages.spec.ts`            | 511      |
| `apps/admin/src/app/pages/space-database.spec.ts`          | 86       |
| `apps/admin/src/app/pages/space-page.spec.ts`              | 429      |
| `apps/admin/src/app/rx/team-database.spec.ts`              | 155      |
| `apps/admin/src/app/shell/account-menu.spec.ts`            | 141      |
| `apps/admin/src/app/shell/auth-gate.spec.ts`               | 119      |
| `apps/admin/src/app/shell/base-path-links.spec.ts`         | 50       |
| `apps/admin/src/app/shell/offline-shell.spec.ts`           | 32       |
| `apps/admin/src/app/shell/page-address.spec.ts`            | 13       |
| `apps/admin/src/app/shell/pushable-badge.spec.ts`          | 48       |
| `apps/admin/src/app/shell/space-access-gate.spec.ts`       | 138      |
| `apps/admin/src/app/shell/workbench-menu.spec.ts`          | 125      |
| `apps/admin/src/app/shell/workbench-page-settings.spec.ts` | 35       |
| `apps/admin/src/app/shell/workbench-shell.spec.ts`         | 205      |
| `apps/admin/src/app/shell/workbench-unreachable.spec.ts`   | 84       |
| `apps/admin/src/test-setup.ts`                             | 6        |
| `apps/admin/tsconfig.spec.json`                            | 8        |
| `apps/admin/vitest.config.mts`                             | 6        |
| `apps/web-e2e/admin-offline.config.ts`                     | 18       |
| `apps/web-e2e/scripts/admin-offline-server.mjs`            | 183      |
| `apps/web-e2e/scripts/workbench-acceptance.mjs`            | 216      |
| `apps/web-e2e/scripts/workbench-origin.mjs`                | 200      |
| `apps/web-e2e/src/admin-offline.spec.ts`                   | 316      |
| `apps/web-e2e/src/workbench-a11y.spec.mts`                 | 124      |
| `apps/web-e2e/src/workbench-fixture.mts`                   | 323      |
| `apps/web-e2e/src/workbench-members.spec.mts`              | 253      |
| `apps/web-e2e/src/workbench-shell.spec.mts`                | 523      |
| `apps/web-e2e/workbench.config.ts`                         | 26       |
| `apps/workbench/src/bundle.test.ts`                        | 99       |
| `apps/workbench/src/commands.test.ts`                      | 563      |
| `apps/workbench/src/editor-client.test.ts`                 | 269      |
| `apps/workbench/src/identity-verifier.test.ts`             | 91       |
| `apps/workbench/src/install.test.ts`                       | 28       |
| `apps/workbench/src/service.test.ts`                       | 193      |
| `apps/workbench/src/settings.test.ts`                      | 50       |
| `apps/workbench/test/database.ts`                          | 162      |
| `apps/workbench/test/rest.ts`                              | 82       |
| `apps/workbench/test/stack.ts`                             | 66       |
| `apps/workbench/test/stack/acceptance.test.mjs`            | 9        |
| `apps/workbench/test/stack/access.mjs`                     | 55       |
| `apps/workbench/test/stack/desk.ts`                        | 58       |
| `apps/workbench/test/stack/environment.mjs`                | 296      |
| `apps/workbench/test/stack/install.mjs`                    | 192      |
| `apps/workbench/test/stack/lifecycle.mjs`                  | 207      |
| `apps/workbench/test/stack/members.mjs`                    | 259      |
| `apps/workbench/test/stack/stack.mjs`                      | 20       |
| `apps/workbench/test/stack/sync.mjs`                       | 58       |
| `packages/domain/src/workbench/record-sample.ts`           | 34       |
| `packages/domain/src/workbench/samples.ts`                 | 6        |
| `packages/domain/src/workbench/workbench-entities.spec.ts` | 279      |
| `packages/domain/tsconfig.spec.json`                       | 12       |
| `scripts/dev/prepare-workbench.test.mjs`                   | 164      |
| `scripts/release/package-admin.test.mjs`                   | 77       |
| `scripts/release/self-hosted-caddy.test.mjs`               | 171      |
| `scripts/release/self-hosted-config.test.mjs`              | 211      |
| `scripts/release/self-hosted-install.test.mjs`             | 315      |
| `scripts/schema-manifest.spec.mjs`                         | 158      |
| `scripts/supabase/supabase-local.test.mjs`                 | 32       |
| `scripts/supabase/workbench-fixture.mjs`                   | 391      |
| `scripts/supabase/workbench-install.test.mjs`              | 711      |
| `scripts/supabase/workbench-members.test.mjs`              | 446      |
| `scripts/supabase/workbench-name-guard.test.mjs`           | 291      |

### 生成的清单

2 个文件，1,820 行。

| 文件                                    | 新增行数 |
| --------------------------------------- | -------- |
| `schema/collaboration-schema.json`      | 1,711    |
| `schema/collaboration-schema.lock.json` | 109      |
