# Admin 应用模板孵化

`rx-admin-template-react` 在当前 Nx 仓库内孵化为可复用的 Admin 应用模板。它同时承担后台框架的贯穿验证：默认资产样例提供分类、资产和维护记录，保留录入、编辑、筛选、搜索与持久化闭环；数据在共享工作台的工作台副本里，可在账号菜单的「此设备上的数据」中导出未推送修改，副本移除后可从云端重新载入（ADMIN-US-268）。

当前交付范围以[产品需求](../../requirements/README.md)为准。模板正在拆到自己的仓库（[D-60](../../requirements/decisions.md#d-60模板拆到自己的仓库-aiao-admin-template)）；搬走之前，启动和验证都在本仓库里做。

产品根目录见 [rx-admin-template](../../README.md)。同功能版本：[Angular](../angular/README.md)（端口 4207）与 [Vue](../vue/README.md)（端口 4208）。三端共用浏览器验收场景，默认数据库与偏好存储分别隔离。

工作台占用站点根下的业务路由（ADMIN-US-237），站点根落到概览 `/dashboard`（ADMIN-US-247）：统计卡按注册的实体自动派生，快捷操作里本应用的入口在 [workbench-page-settings.ts](src/app/shell/workbench-page-settings.ts)。本机工作台库已下线（ADMIN-US-267）：没有 `/local/…` 子树、本机数据的概览、搜索与备份恢复页；旧地址 `/local` 落到站点根，`/local/<段>` 落到工作台的同名页面。

三端优化进度与剩余事项见 [实施清单](../../requirements/plans/nexus-template-optimization-tasks.md)，已执行结果见 [Dashboard 验收记录](../../requirements/plans/nexus-dashboard-verification.md)。

## 启动与验证

在仓库根目录执行，环境要求沿用根 [package.json](../../../package.json) 的 `engines` 与 `packageManager`。

```bash
pnpm install
pnpm nx serve rx-admin-template-react
pnpm nx run rx-admin-template:requirements-check
pnpm nx run rx-admin-template:requirements-test
pnpm nx run rx-admin-template-react:lint --max-warnings=0
pnpm nx run rx-admin-template-react:typecheck
pnpm nx run rx-admin-template-react:test
pnpm nx run rx-admin-template-react:build
pnpm nx run rx-admin-template-fullstack-e2e:e2e:react
```

开发服务地址为 `http://127.0.0.1:4206`，配置见 [Vite 配置](vite.config.mts)。登录与工作台都需要协作后端：本地开发用 `pnpm nx dev rx-admin-template`（见[产品 README](../../README.md#本地整套开发环境)）。工作台副本按账号与工作台派生库名，每个账号一份（ADMIN-US-221、ADMIN-US-222）。

`serve` / `dev` 自动构建 HTML 配置使用的后台公共包，首次启动无需手工准备其产物。三端应用 `test` 共用产品需求结构门禁及门禁测试。

Dashboard 的页面、懒加载路由、菜单、页签、面包屑、命令面板与搜索分页偏好扩展步骤见 [三端页面扩展指南](../../requirements/plans/custom-pages-navigation.md)。

## 定制入口

| 要改什么                                               | 入口                                                                                                        | 约束                                                                                                          |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 页面标题、描述、品牌、数据库名、偏好前缀、可见命名空间 | [app.config.json](app.config.json)                                                                          | 现有应用的数据库名和存储前缀承载用户数据，变更须另定迁移方案                                                  |
| 样例实体与注册列表                                     | [workbench-entities.ts](src/app/entities/workbench-entities.ts) 的 `ENTITIES`                               | 资产样例在 `asset-entities.ts`、planning 夹具在 `planning-entities.ts`；新业务按产品 README「接入一组新业务」 |
| 可见实体与实体查找                                     | [entity-registry.ts](src/app/entities/entity-registry.ts) 的 `visibleEntityEntries` / `findWorkbenchEntity` | 同一份元数据驱动导航与实体页                                                                                  |
| 自定义页面与路由                                       | [router.tsx](src/app/router.tsx) 的 `routes`                                                                | 页面置于 `src/app/pages/`，沿用懒加载入口                                                                     |
| 菜单及样例图标                                         | [workbench-menu.tsx](src/app/shell/workbench-menu.tsx) 的 `buildSpaceMenu`                                  | 实体列表仍从注册表派生                                                                                        |
| 偏好扩展、主题与旧键迁移                               | [workbench-shell.ts](src/app/shell/workbench-shell.ts) 的 `workbenchShell` / `readLegacyPreferences`        | 主题列表与 [styles.css](src/styles.css) 中 daisyUI 主题保持一致                                               |
| 工作台副本的数据库与插件                               | [team-database.ts](src/app/rx/team-database.ts)                                                             | sqlite-wasm 主线程 + IndexedDB（FTS5 全文搜索）；history 与搜索插件，working-tree 由协作包装上                |

接入新业务的完整路径见[产品 README](../../README.md#接入一组新业务)，验收见 [ADMIN-US-101](../../requirements/stories/domain/ADMIN-US-101-replace-sample-domain.md)；Dashboard 页面扩展验收见 [ADMIN-US-102](../../requirements/stories/domain/ADMIN-US-102-custom-pages-navigation.md)。只改 `ENTITIES` 不够：可见命名空间、中英文显示名、图标与工作台的数据模式都要跟着补；概览的统计卡随注册的实体自动派生。

## 工作台里的自定义页面与所需权限

工作台的侧栏、路由、顶栏与页面内的入口都按协作包的功能权限表显隐（ADMIN-US-242）：没有成员管理权的成员看不到「设置」组，直达这些地址时内容区是无权访问页，写明需要的角色与当前角色。二次开发者另有两步可做：

1. **把自定义页面登记进工作台**：在 [space-pages.ts](src/app/space-pages.ts) 的 `SPACE_PAGES` 里加一项——段名、菜单标识、显示名、所在分组（「协作」或「设置」），页面以懒加载函数给出。页面出现在站点根下的 `/<段名>`，侧栏把它接在分组末尾；段名或菜单标识与工作台已有的重名时应用启动即报错。没有登记的自定义页面不在工作台里出现。
2. **声明所需权限**：在 [app.config.json](app.config.json) 里加 `spaceAccess`，键是「`<命名空间>/<实体名>`」（工作台「数据」组里的实体）或登记进工作台的自定义页面的菜单标识，值是对象，目前只有 `requires`（所需权限的数组，六项之内）：

```json
"spaceAccess": {
  "assets/AssetCategory": { "requires": ["merge"] },
  "space-report": { "requires": ["merge"] }
}
```

有该权限的角色看到菜单、能打开页面；其余角色看不到菜单，直达地址时显示无权访问页并写明需要的角色。键指向不存在的实体或页面、权限名不在六项之内时，应用在派生工作台实体清单处（任何库建库之前）启动即报错并指出是哪一项。三端的 `spaceAccess` 必须逐项相同，协作包的契约测试会指出哪一端的哪一项不同。

全栈用例服务的是用例构建（`pnpm nx run rx-admin-template-react:build-e2e`，`vite build --mode e2e`）：它把 `space-pages.ts` 与 `app-config.ts` 换成 [src/e2e-fixture/](src/e2e-fixture/) 下的同名夹具，由用例按需打开一个登记的页面与一份声明来验收上面两步；正式构建（`build`）不含这份夹具。改了登记口或声明的读法时，夹具跟着改。

**这不是数据隔离。** 声明只作用于工作台的菜单与路由，既不隔离读取，也不阻止写入：这个实体的数据仍会随拉取进入本机，并在其他实体的关联选择里列出；有编辑权的成员仍可经关联选择与「我的修改」页的推送改动它的记录；声明不在服务端生效。工作台内没有读隔离，需要隔离数据的组织各自部署一套。

## 国际化

应用通过一个 `@aiao/rx-i18n` 运行时与 `@aiao/rx-i18n-react` provider 共享中英文状态。目录包含 `rx-admin` 外壳、`rx-model` 模型组件及应用的 `workbench` 命名空间；自有目录集中在 `src/app/i18n/`。偏好里的语言设置（语言按钮默认不在顶栏，可在偏好里打开，D-26）更新外壳 `app.locale`，既有偏好存储负责刷新恢复与同源跨 Tab 通知。

标题、描述、品牌、导航、已打开页签、搜索、无障碍文案和实体显示名随语言更新。模型组件默认中文目录来自 `modelMessages`，英文显式注册 `modelEnMessages`；扩展实体时，应一并补齐实体、属性及关系的中英文显示名。用户输入与已存记录保持原值，包括资产默认状态「在用」。

应用标识的英文版本配置在 `app.config.json` 的 `locales.en`。实体显示目录位于 `domain-messages.ts`，使用 `rx-model` 命名空间：实体名为 `entity.<namespace>.<entity>.displayName`，字段为 `entity.<namespace>.<entity>.property.<field>`，关系为 `entity.<namespace>.<entity>.relation.<relation>`。这些 key 只控制显示，原始 schema 仍声明默认显示名。

这里使用静态目录运行时，语言偏好不写入业务数据库，也不调用持久化 i18n 的 `init()`。远端目录与业务内容多语言翻译不属于当前接入范围。

验收范围见 [ADMIN-US-003](../../requirements/stories/platform/ADMIN-US-003-client-i18n.md)，真实浏览器用例见 [i18n.spec.ts](../fullstack-e2e/e2e/app/i18n.spec.ts)（全栈基座）。

## 能力边界

这是本地优先、经共享工作台协作的 Web 应用：一个部署一个工作台（D-25），数据在每个账号自己的工作台副本里离线可用，经推送、变更请求与合并进入主干。本机工作台库已下线（ADMIN-US-267），模板必须部署协作迁移与命令入口才能使用（最小部署面见[部署手册](../../deploy/README.md)）；工作台使用 [ADMIN-US-201](../../requirements/stories/collaboration/ADMIN-US-201-supabase-email-otp-session.md) 的真实会话身份；锁屏属于本机交互。公共包继续遵守 Angular / React / Vue API 对称要求，本需求目录以 React 为孵化源，Angular / React / Vue 三端使用共享浏览器契约分别验收。

平台后台能力由根 [epic-010](../../../requirements/epics/epic-010-model-driven-admin-framework.md) 管理；应用产品范围、定制体验与验收在本应用独立管理。
