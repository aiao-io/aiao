# rx-admin-template 产品说明

本产品目录位于仓库根 `rx-admin-template/`，与仓库的 `apps/`、`packages/`、`requirements/` 同级。它是一个产品边界，由以下 Nx 应用共同组成：

- `rx-admin-template-react`
- `rx-admin-template-angular`
- `rx-admin-template-vue`
- `rx-admin-template-storefront`：用户端（ADMIN-US-283、ADMIN-US-285、ADMIN-US-286），Angular 一个页面：访客看公开商品，登录的普通用户有购物车与订单；数据自动进出本机，没有推送、拉取入口。它不是管理端的第四个实现，三端对称不适用
- 对应的三端 E2E 应用
- `rx-admin-template-fullstack-e2e`：三端全栈用例入口（ADMIN-US-225），用例在它自己的 `e2e/`，在按安装清单先装平台日志同步 SQL、再装产品迁移的一次性 Supabase 栈上（ADMIN-US-281）三端各跑一遍；隐式依赖三端应用与协作包，改动任一端都会被 affected 选中

三端应用的源码位于本产品 `apps/{angular,react,vue}/`，用户端在 `apps/storefront/`（用例在 `apps/fullstack-e2e/e2e/storefront/`，Playwright 项目 `storefront`、`storefront-en`，不参与三端比对；管理端三端各配用户端的全流程用例在 `e2e/fullflow/`，Playwright 项目 `fullflow-react`、`fullflow-angular`、`fullflow-vue`，三端逐步比对，本机只跑一部分时设 `ADMIN_E2E_PARITY_FULLFLOW=optional`）；三端浏览器用例都跑全栈基座，用例在 `apps/fullstack-e2e/e2e/`（应用既有用例在 `e2e/app/`，ADMIN-US-267），Nx 入口与配置在 `apps/fullstack-e2e/`。产品根只使用仓库现有 Nx workspace，不创建独立 workspace 或锁文件。产品根的 `package.json` 只声明 `scripts/` 与 `deploy/` 直接引用的包；测试、构建工具与框架本身仍由仓库根提供。

产品级需求唯一真相源是本目录的 `requirements/`。三端不能各自复制产品故事、状态总览或路线图；三端独有的实现入口写在同一条产品故事的“实现文件”中。

产品故事使用 `ADMIN-*` 前缀。认证、团队、权限、数据契约、同步、业务流程和三端一致性写在产品级需求；AiaoRX 核心、适配器和插件能力继续写在仓库根 `requirements/`。

需求门禁统一运行：

```bash
pnpm nx run rx-admin-template:requirements-check
pnpm nx run rx-admin-template:requirements-test
```

三个应用保留同名兼容目标，目标内容必须继续调用本产品根目录的同一套脚本。涉及三端行为或公共 `packages/*` 能力的变更，必须在同一 PR 中统一评审、验证和合入。

应用 UI 可以依赖产品 domain/contracts 和根平台公共包，不得导入另一个应用的 `src/*`。新增产品私有包应位于本产品 `packages/`，设置 `private: true` 并使用产品作用域（协作包 `@aiao/rx-collaboration` 是例外，在仓库根的 `packages/rx-collaboration/`，原因见[治理办法](../requirements/application-governance.md)）；真实复用出现前不提前抽包。前端不得包含服务端 secret，服务端授权不得依赖前端隐藏入口。
