# aiao-model-design 产品约定

遵循仓库根 [AGENTS.md](../AGENTS.md) 的角色、代码哲学与铁律；本文件只补充本产品的目录边界与依赖规则。治理依据是[应用级需求与项目治理办法](../requirements/application-governance.md)。

## 产品组成

本目录是产品根：三个运行时 Nx 应用、一个浏览器 E2E 测试项目与一个产品私有包服务同一个产品目标，共用需求前缀 `MODEL` 与 [requirements/](requirements/README.md)（产品级需求唯一真相源）。

| 目录                 | Nx 项目                       | tags                                           | 说明                                                                                           |
| -------------------- | ----------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `.`                  | `aiao-model-design`           | `scope:model-design`                           | 需求门禁、安全门禁、聚合验证 `verify`、本地开发环境 `dev`（`scripts/dev/`、`infra/supabase/`） |
| `apps/web`           | `aiao-model-design-web`       | `scope:model-design` `type:app` `layer:ui`     | Angular 设计器（浏览器）                                                                       |
| `apps/web-e2e`       | `aiao-model-design-web-e2e`   | `scope:model-design` `type:e2e`                | Web 构建产物的 Chromium 用例：生产构建冒烟，脚本化智能体构建上的 AI 面板                       |
| `apps/api`           | `aiao-model-design-api`       | `scope:model-design` `type:app` `layer:server` | Cloudflare Worker：登录与会话签发                                                              |
| `apps/agent`         | `aiao-model-design-agent`     | `scope:model-design` `type:app` `layer:server` | Trigger.dev 建模智能体                                                                         |
| `packages/model-ops` | `aiao-model-design-model-ops` | `scope:model-design` `type:lib` `layer:domain` | `@aiao-model-design/model-ops` 纯函数                                                          |

## 依赖方向

```text
apps/web ───────┐
                ├──> packages/model-ops（@aiao-model-design/model-ops）
apps/agent ─────┘
apps/web-e2e ───> apps/web 构建产物
apps/* ──────> 根平台公共包（@aiao/*）
```

- 应用之间不互相 import 源码。web 与 agent 共用的类型、操作与校验放进 `packages/model-ops`；api 部署时只读取 web 的构建产物（wrangler 的 `assets.directory`），不 import web 的代码。
- `packages/model-ops` 只放纯函数，不依赖浏览器、Angular / React / Vue、Trigger.dev、AI SDK 或 Worker 入口。根 `eslint.config.mjs` 对 `layer:domain` 的约束会拦下这些导入。
- 私有包按源码消费：`tsconfig.base.json` 的 paths 映射到 `src/`，`private: true`，不进公开 API 基线与发布流程。测试夹具从 `@aiao-model-design/model-ops/testing` 导入，产品代码只用包入口。
- 服务端密钥只在 api（`.dev.vars` / Cloudflare secret）与 agent（`.env.agent` / 实例环境变量）。web 不读任何服务端密钥，`security-check` 会扫描 web 的构建产物。
- 改 `packages/model-ops` 时，同时验证 web 与 agent（`pnpm nx affected` 会列出两者）。

## 需求

- 故事编号 `MODEL-US-XXX`、史诗 `MODEL-EPIC-XXX`，约定见 [requirements/CONVENTIONS.md](requirements/CONVENTIONS.md)。
- 跨应用的登录、会话、数据契约与部署写在产品级故事里；只属于一个子应用的行为在故事的范围或实现文件里标明归属。
- 平台能力用 `capabilities: [rxdb:US-XXX]` 引用，不复制根故事。

## 常用命令

在仓库根执行，先切 Node 26：

```bash
pnpm nx dev aiao-model-design                   # 本地开发环境：本地 Supabase + Worker + 热更新 Web + 开发导航（需要 Docker）
pnpm nx run aiao-model-design:verify            # 全部门禁：需求、lint、dev-test、typecheck、test、build、test-worker、security-check
pnpm nx run aiao-model-design:supabase-down     # 停止本地 Supabase，保留数据卷
pnpm nx run aiao-model-design-agent:dev         # 只跑智能体开发会话（需要自建实例，见 README）
pnpm nx run aiao-model-design-web:generate-models  # 改实体后重新生成模型
pnpm nx run aiao-model-design-web-e2e:e2e        # 运行 Web Chromium 用例（冒烟 + AI 面板）
pnpm nx run aiao-model-design-web:serve:agent-fixture  # 脚本化智能体预览 AI 面板（4430，不需要 Worker 与 Trigger.dev）
```

本地开发环境的端口固定（Web 4400、Worker 8788、Supabase 54421/54422）。改 Web 或 Worker 端口要同时改 `scripts/dev/services.mjs`、各 `dev` 目标与 compose 里的 `GOTRUE_SITE_URL`，`services.spec.mjs` 校验这三处一致；Supabase 端口只在 `infra/supabase/ports.env`。开发导航与本地 Worker 的密钥只生成在忽略的 `apps/api/.wrangler/local-dev/`，不进 web 构建产物。
