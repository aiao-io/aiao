# 模型设计器验收台账

结构门禁只检查文档契约；Node 侧测试、应用单测、构建与真实环境分别验收。平台故事的完成状态不作为本应用 AC 的证据。下表的离线结论来自 2026-11-12 在本分支执行的命令（Node 26，命令见[实施清单](plans/agent-harness-tasks.md#验证命令)）。

## 离线与本地运行时

| 故事与 AC                  | 验证层级                             | 入口                                                                                                                                                                                                                                            | 当前结论                                                                                                    |
| -------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| MODEL-US-001 #1～4         | 文档 / 夹具                          | `requirements-test`、`requirements-check`；Admin 同名目标                                                                                                                                                                                       | 通过；Admin 原有 42 条门禁用例不变，当前目录仍通过                                                          |
| MODEL-US-002 #1～8         | 模拟 fetch                           | [agent-session.spec.ts](../apps/api/src/agent-session.spec.ts)、[router.spec.ts](../apps/api/src/edge/router.spec.ts)                                                                                                                           | 通过：配置、未登录、本人与他人的 `chatId`、实例故障、跨站写入、旧接口 404                                   |
| MODEL-US-002 #4、#5、#8    | 真实 Worker 运行时                   | [test-worker.mjs](../apps/api/scripts/test-worker.mjs)：wrangler 本地运行时，经出站代理访问模拟的 Supabase 与 Trigger.dev，Chromium 走登录流程                                                                                                  | 通过                                                                                                        |
| MODEL-US-002 #9            | 类型检查 / 测试 / 打包               | `aiao-model-design-api` 的 `typecheck`、`test`、`build`                                                                                                                                                                                         | 通过；api 2 个文件 59 例（语句 100%、分支 97.94%），Worker 打包 11.48 KiB                                   |
| MODEL-US-002 #12、#13      | 模拟 fetch                           | [agent-session.spec.ts](../apps/api/src/agent-session.spec.ts)「开发环境密钥」、[router.spec.ts](../apps/api/src/edge/router.spec.ts)：公网地址拒绝开发环境密钥并返回 503，本机回环地址与 `tr_prod_` / `tr_stg_` / `tr_preview_` 密钥不受影响   | 通过；api 2 个文件 80 例；AI 面板显示网关原因见 web 的会话服务与面板单测                                    |
| MODEL-US-101 #1～10        | 纯函数 / 离线智能体                  | `aiao-model-design-agent:test` 与 `aiao-model-design-model-ops:test`：[chat.spec.ts](../apps/agent/src/chat.spec.ts)（`mockChatAgent` + `MockLanguageModelV4`）、工具、模型解析、私有包测试；各自的 `typecheck`                                 | 通过；agent 6 个文件 52 例（语句 93.07%、分支 82.95%）、model-ops 5 个文件 21 例（语句 98.05%、分支 88.2%） |
| MODEL-US-101 #12           | 离线智能体                           | [client-data.spec.ts](../apps/agent/src/client-data.spec.ts)；[chat.spec.ts](../apps/agent/src/chat.spec.ts) 的「会话预热」：不带 clientData 启动                                                                                               | 通过                                                                                                        |
| MODEL-US-102 #1、#2、#4～7 | 假传输 + 真实 SQLite                 | [agent-conversation.service.spec.ts](../apps/web/src/app/model-designer/__tests__/services/agent-conversation.service.spec.ts)、[agent-model-store.spec.ts](../apps/web/src/app/model-designer/__tests__/integration/agent-model-store.spec.ts) | 通过                                                                                                        |
| MODEL-US-102 #3            | 假传输                               | 同上：重开时用保存的游标续流、补写漏掉的输出                                                                                                                                                                                                    | 通过；实例侧见下方真实环境                                                                                  |
| MODEL-US-102 #8、#9        | 检索 / lint / 类型检查 / 单测 / 构建 | 旧模块无残留引用；`lint --max-warnings=0`、`typecheck`、`test`、`build`                                                                                                                                                                         | 通过；生产构建无警告，初始包 806.78 kB；Angular 侧 68 个测试文件 647 例                                     |
| MODEL-US-102 #11～13       | 假传输 + 真实 SQLite                 | 会话服务测试（fork 记录、刷新后恢复、缺记录时报错、各类失败显示原因、连按只发一条）；[agent-branch-repository.spec.ts](../apps/web/src/app/model-designer/__tests__/integration/agent-branch-repository.spec.ts)                                | 通过                                                                                                        |
| MODEL-US-103 #1～5         | 假传输 / 离线智能体                  | 会话服务测试（基线、改名、丢弃分支）；[readback.spec.ts](../apps/agent/src/readback.spec.ts) 与智能体测试（注入位置、前缀不变）                                                                                                                 | 通过                                                                                                        |
| MODEL-US-104 #2、#3        | 假传输                               | 会话服务测试：回填后续轮、刷新后仍可作答                                                                                                                                                                                                        | 通过                                                                                                        |
| MODEL-US-104 #1、#4        | 离线智能体 / 映射 / 服务             | 提问让本轮以待回答的工具调用结束；问题映射；准备期间与生成中拒绝重复提交                                                                                                                                                                        | 通过；浏览器侧见下方真实环境                                                                                |
| MODEL-US-003 #1、#2、#9    | 结构 / Nx 项目发现                   | `requirements-check`；`pnpm nx show project` 读出六个项目的 root、sourceRoot、tags 与 targets；`git check-ignore`                                                                                                                               | 通过                                                                                                        |
| MODEL-US-003 #3、#4、#5    | 依赖图 / lint / affected             | `nx graph`：只有 web→model-ops、agent→model-ops 两条产品内依赖；在 model-ops 导入 `@angular/core` 被 `layer:domain` 约束拦下；改 model-ops 时 affected 列出 model-ops、web、agent，改 api 时只列 api                                            | 通过                                                                                                        |
| MODEL-US-003 #6、#7        | 安全门禁 / 聚合门禁                  | [check-web-secrets.spec.mjs](../scripts/check-web-secrets.spec.mjs)；`aiao-model-design:security-check`（含本机 `.dev.vars` 取值比对）；`aiao-model-design:verify`                                                                              | 通过                                                                                                        |

## 真实环境验收（2026-11-12 历史记录）

2026-11-12 在本机执行。实例是按官方 Docker 文档搭的自建 Trigger.dev v4.8.3（webapp 与 worker 同机，端口只绑 127.0.0.1），智能体经 `aiao-model-design-agent:deploy` 部署（产品根目录拆分后从新位置重新部署为 `20261112.2`，下表场景在新结构下全部重跑），生产环境变量配 `AGENT_MODEL=deepseek:deepseek-flash` 与 `.dev.vars` 里的 DeepSeek 中转（新版走 `/chat/completions`，可用）。浏览器是 Chromium，打开验收用的 Worker：真实 Worker 代码、真实实例与模型，只有 Supabase 由模拟服务应答一个验收账号（经出站代理，与 `test-worker` 同一做法）。

| AC                  | 场景                                                   | 当前结论                                                                                                                                                     |
| ------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| MODEL-US-002 #10    | 真实浏览器登录后创建会话并收到回复                     | 会话签发 200，回复从实例的 `/realtime/v1/sessions/<chatId>/out` 到达；当日登录走模拟 Supabase 身份；真实本地账号复核见文末 2026-11-15 记录                   |
| MODEL-US-002 #11    | 按 README 部署智能体                                   | 通过；部署出 1 个任务，run 容器能加载配置并执行                                                                                                              |
| MODEL-US-101 #11    | 真实 DeepSeek 建电商订单模型，关系成对、校验无问题     | 通过；26 s，工具 `add_entities` → `link_entities` → `add_index`×3 → `validate_model`，4 个实体、3 对关系，回放 ops 后独立检查成对与校验均无问题              |
| MODEL-US-102 #3     | 生成中刷新页面，实例从保存的游标重放、ops 不重复不遗漏 | 通过；出流中刷新（已完成 2 个工具），重开后从游标续流补完其余工具；刷新后才到达的索引出现在合并后 main 的 SQL 里；实体不重复，再刷新一次也没有残留的 AI 分支 |
| MODEL-US-102 #10    | 真实浏览器生成模型并合并 AI 分支                       | 通过；第一个写入工具完成时画布即出现实体，其余工具逐个完成；合并前后画布上的实体卡片（字段、关系）与连线逐项一致                                             |
| MODEL-US-102 #11    | AI 分支未合并就刷新                                    | 通过；刷新后恢复合并入口，后续写入接着原分支，合并后回到 main                                                                                                |
| MODEL-US-104 #1、#4 | 浏览器里显示问题与选项，作答后与生成中选项禁用         | 通过；智能体给出 3 个选项，作答前没有实体也没有 AI 分支；点选后 46 ms 内禁用，强制再点一次，实例只收到一次回答                                               |
| MODEL-US-003 #8     | 拆分后从新位置部署并重跑上述场景                       | 通过；`20261112.2` 部署成功，电商订单建模、生成并合并、中途刷新续流与提问作答在新结构下全部通过                                                              |

验收过程中修掉的问题（离线测试覆盖不到，均已补测试）：

1. `trigger.config.ts` 读不到 `TRIGGER_PROJECT_REF` 就抛错，而部署镜像里的索引进程只拿到实例上配置的环境变量，部署必然失败。改为放占位值，项目 ref 交给 CLI 覆盖（MODEL-US-002 #11）。
2. SDK 在 Worker 建会话触发的预热 run 上也按 schema 解析 clientData，必填的 schema 让预热直接失败。改为整体可缺省，每一轮仍要求有快照（MODEL-US-101 #12）。
3. 数据库的检出分支会持久化，刷新后仍停在 AI 分支上，但会话服务的分支状态只在内存里：合并入口消失，续流写入还会在 AI 分支上再 fork 一层。改为 fork 时写 `AgentBranch` 记录、启动时恢复（MODEL-US-102 #11）。
4. 点下选项到真正发出请求之间不算忙，连点会重复回填。改为发送、回答、重试从调用起就算忙（MODEL-US-102 #13、MODEL-US-104 #4）。

本机搭实例时的几处绕法只因为实例跑在本机 Docker Desktop 上，部署到有公网域名的服务器时不需要：`API_ORIGIN` 设为 `http://host.docker.internal:8030`，让 run 容器与宿主机上的 CLI 用同一个地址（CLI 进程靠一个只改 DNS 解析的预加载模块）；本地构建时让 CLI 把 `host.docker.internal` 指向 127.0.0.1，并加 `--local-build --network host`；buildx 构建器经 Docker Desktop 的代理拉镜像。

## 本地开发环境

2026-11-12 在本机执行（Node 26、Docker Desktop）。离线部分是 `aiao-model-design:dev-test`（8 个文件 30 例）；真实运行用 `pnpm nx dev aiao-model-design --output-style=stream`，浏览器是 Chromium。三种 AI 接入方式各跑一轮：临时往 `apps/api/.dev.vars` 写入本机自建实例的生产或开发环境密钥，验证后原样还原。

| 故事与 AC        | 验证层级             | 入口                                                                                                                             | 当前结论                                                                                                                                                                                                                                                                   |
| ---------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MODEL-US-004 #1  | Node 测试            | [check-ports.spec.mjs](../scripts/dev/check-ports.spec.mjs)                                                                      | 通过：占用端口时报出服务名与地址，占用者仍在监听                                                                                                                                                                                                                           |
| MODEL-US-004 #2  | Node 测试 / 真实运行 | [supabase-local.spec.mjs](../scripts/supabase/supabase-local.spec.mjs)；`supabase-up`                                            | 通过：凭据权限 600、JWT 签名可验、端口只认 `ports.env`、Kong 配置折成一行；首次 34 s 拉起三个容器；Kong 对缺 apikey 与错误 apikey 返回 401，带 apikey 转到 GoTrue；注册返回 `signup_disabled`                                                                              |
| MODEL-US-004 #3  | Node 测试 / 真实运行 | [seed-accounts.spec.mjs](../scripts/dev/seed-accounts.spec.mjs)                                                                  | 通过：两个账号经 GoTrue 密码登录成功且邮箱已确认，错误密码返回 `invalid_credentials`                                                                                                                                                                                       |
| MODEL-US-004 #4  | Node 测试 / 真实运行 | [prepare-dev.spec.mjs](../scripts/dev/prepare-dev.spec.mjs)；浏览器读导航页                                                      | 通过：生成的密钥与导航页权限 600、被 git 忽略；导航页不含 JWT secret、service role key、anon key 与 Trigger.dev 密钥                                                                                                                                                       |
| MODEL-US-004 #5  | Node 测试 / 真实运行 | [agent-environment.spec.mjs](../scripts/dev/agent-environment.spec.mjs)、[agent-dev.spec.mjs](../scripts/dev/agent-dev.spec.mjs) | 通过；开发环境密钥缺 `TRIGGER_PROJECT_REF` 时 `nx dev` 在 `dev-config` 报错，2.5 s 退出，Worker、Web 与智能体都没启动                                                                                                                                                      |
| MODEL-US-004 #6  | Node 测试            | [open-dashboard.spec.mjs](../scripts/dev/open-dashboard.spec.mjs)                                                                | 通过；真实运行时设了 `AIAO_DEV_OPEN=false`，没有打开浏览器                                                                                                                                                                                                                 |
| MODEL-US-004 #7  | 真实运行 + Chromium  | `nx dev`：Supabase 已在运行时 15 s 全部就绪                                                                                      | 通过：五个入口可达（Supabase 根路径 404 与说明一致），复制写入剪贴板，390 px 无横向滚动；设计器渲染，新建模型后出现 AI 入口；`designer@aiao.test` 登录后 `/bff/auth/session` 返回本地 GoTrue 的用户，错误密码提示无效；改 `app.routes.ts` 后页面自动重新加载、仍是登录状态 |
| MODEL-US-004 #8  | 真实运行 + 本机实例  | 生产环境密钥                                                                                                                     | 通过：导航页显示「已部署版本 · 生产环境」与实例地址，Worker 为本人的 `md-<用户 ID>-…` 签发会话令牌                                                                                                                                                                         |
| MODEL-US-004 #9  | 真实运行 + 本机实例  | 开发环境密钥，CLI 用 `TRIGGER_ACCESS_TOKEN` 认证                                                                                 | 通过：`dev-agent` 里的 `trigger dev` 报 Local worker ready（任务 `model-designer`）；签发会话后实例触发的预热 run 由这个开发会话执行                                                                                                                                       |
| MODEL-US-004 #10 | 真实运行             | 停止 `nx dev`                                                                                                                    | 通过：Web、Worker、`trigger dev` 与日志进程全部退出，4400、8788 端口释放，Supabase 三个容器保留                                                                                                                                                                            |

验证中修掉的问题：

1. Kong 的声明式配置原本写成多行的环境变量，Kong 落到按行读取的 `.kong_env` 时只剩第一行，启动后没有任何路由。改成折叠为一行的 JSON，并加了回归测试。
2. web 开发服务器（包括原来的 `serve`）一打开设计器就报 `Failed to resolve import "@trigger.dev/sdk/chat"`：Vite 预打包从仓库根解析依赖，而这个包只装在 web 自己的 `node_modules` 里。改为关闭预打包，依赖由 Angular 的 esbuild 从源码位置解析，与生产构建一致。之前的验收用的是 Worker 托管的生产构建，所以没暴露。
3. 停止时日志跟随任务被 SIGINT 结束，报出「docker compose 退出：130」。改为把信号结束与 130、143 退出码当作正常结束。

本机这套实例的 `API_ORIGIN` 是 `http://host.docker.internal:8030`，宿主机解析不了，开发会话那一轮在环境里预加载了只改 DNS 解析的模块，与历史真实环境验收记录里的绕法相同；实例有可直接访问的地址时不需要。

## AI 对话面板

2026-12-14 在本分支执行（Node 26）。浏览器层跑在 web 的 `build-agent-fixture` 构建上：网关与会话传输换成脚本化智能体，工具产出照常写进本地 RxDB 的 AI 分支（[D-07](decisions.md#d-07验收分层)）。这一层证明界面与会话服务、AI 分支的接线，不涉及智能体与模型。

| 故事与 AC               | 验证层级                  | 入口                                                                                                                                                                                                                                                                                             | 当前结论                                                                            |
| ----------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| MODEL-US-105 #1、#2、#6 | 假传输 / 映射             | [agent-conversation.service.spec.ts](../apps/web/src/app/model-designer/__tests__/services/agent-conversation.service.spec.ts)、[agent-messages.spec.ts](../apps/web/src/app/model-designer/services/agent-messages.spec.ts)：首条消息建会话并命名、不可用时不建、新对话不建空记录、自由回答回填 | 通过                                                                                |
| MODEL-US-105 #3～#11    | 组件（真实渲染）          | [components/ai/](../apps/web/src/app/model-designer/__tests__/components/ai/ai-chat-panel.component.spec.ts) 下 10 个组件用例、[ai-drawer.component.spec.ts](../apps/web/src/app/adapters/ai-drawer.component.spec.ts)、工具栏与快捷键用例、翻译键一致性                                         | 通过                                                                                |
| MODEL-US-105 #1～#12    | Chromium + 脚本化智能体   | [ai-panel.spec.ts](../apps/web-e2e/src/ai-panel.spec.ts)：新对话与建议、按顺序的回复与操作组、自由回答、失败重试、丢弃确认与合并结果、对话记录与删除确认、未登录                                                                                                                                 | 与生产构建冒烟一起 7 例通过；`--repeat-each=2` 14 例通过                            |
| MODEL-US-105 #13        | lint / 类型 / 单测 / 构建 | web 的 `lint`、`typecheck`、`test`、生产构建与 `build-agent-fixture`；生产产物检索脚本化智能体标识                                                                                                                                                                                               | 通过；0 警告；72 个文件 713 例；生产产物里没有 `md-agent-fixture`，fixture 产物里有 |

走查与验证中修掉的问题（改版前同样存在）：

1. 存在 AI 分支时一轮失败没有任何提示：重试按钮只在 `idle` 时出现，而有 AI 分支时状态是 `previewing`；失败原因（`chat.error`）从来不显示。
2. Markdown 正文的列表、段落样式从未生效：正文经 `innerHTML` 插入，不带组件的样式作用域属性，仿真封装下选择器匹配不上。
3. 在 AI 输入框里按 ⌘/Ctrl+Z 会撤销模型：设计器在 document 上监听撤销快捷键，没有排除输入框。
4. 「滚动到底部」的平滑滚动被紧随其后的一次瞬时滚动盖掉：自动滚动的 effect 追踪了跟随状态。
5. 一条助手消息的正文合并后放在工具卡片之前，提问作答后的续轮内容排在问题卡片之前，本轮总结要往上翻。

## 尚未证明

- `nx dev` 在交互终端默认的 Nx TUI 下的窗格显示与 Ctrl-C：本机验证用的是 `--output-style=stream`，TUI 需要人工看一遍。
- 自建实例没有 checkpoint 时的空闲占用与续跑恢复耗时（`turnTimeout` 15 分钟）。
- 真实模型对自由回答的理解：MODEL-US-105 把输入框里的文字作为 `ask_user` 的结果回填（`optionId` 为 `custom`，输出 schema 接受），智能体与提示词未改，但还没在真实 DeepSeek 上走过一轮。
- Web 覆盖率：2026-12-14 的结果为语句 90.34%、分支 83.66%、函数 87.31%、行 92.03%，已高于仓库 80% 门槛（2026-11-21 时分支 64.33%、函数 77.90%）；`designer.component.ts`、AI 抽屉等容器仍主要靠浏览器用例覆盖。

## 2026-11-15 复核

- 执行 `pnpm nx run aiao-model-design:verify --output-style=stream` 通过：产品门禁及 66 个依赖任务全部通过，包含需求门禁、model-ops / agent / web / api 的 lint、typecheck、test、构建、Worker 运行时测试与 web 构建产物密钥扫描。
- 通过 `pnpm nx dev aiao-model-design --output-style=stream` 启动本地环境；使用本地 GoTrue 中已确认邮箱的 `designer@aiao.test` 在真实 Chromium 页面登录，`POST /bff/auth/signin` 返回 200，随后设计器加载成功并完成 `GET /bff/auth/session` 与 `GET /api/agent/config`。
- 当时的复核使用了未接入本地自托管实例的 Worker 配置，因此只确认了真实本地账号登录链路和本地 worker 启动链路；该次记录不覆盖后续的本地自托管验收。
- 同日修复本地 Trigger 开发会话启动参数：移除当前 `trigger.dev` CLI 4.8.x 不支持的安装向导参数，并显式传入 `--project-ref`；`aiao-model-design:dev-test` 30/30 通过。真实 `trigger dev` 进程仍需 `.dev.vars` 中的有效 `tr_dev_*` 密钥和实例地址才能启动。
- 使用临时合法格式的开发 key、已有 Trigger CLI profile 和项目 ref 做本地探测，`nx dev aiao-model-design` 同时达到 Trigger `Local worker ready`、Web `http://localhost:4400/` 与 Worker 开发导航 `http://127.0.0.1:8788/`；未发送 AI 消息，探测结束后恢复原 `.dev.vars`。

## 2026-11-15 本地自托管 Trigger 复核

- `pnpm nx run aiao-model-design:trigger-up --output-style=stream` 已真实启动官方 Docker 自托管栈；`trigger-status` 显示 webapp、supervisor、Postgres、Redis、Electric、ClickHouse、MinIO、registry、s2-lite 与 Docker socket proxy 均运行，webapp 健康检查返回 HTTP 200。
- 本地控制台已创建组织、`model-design` 项目和 Development API key；`aiao-model-design:dev-agent` 通过本地 `self-hosted` profile 启动，日志显示 `Local worker ready`，注册任务为 `model-designer`。
- 本地 API 真实运行验证：`GET /api/agent/config` 返回 `enabled: true`、本地 API 地址与 `model-designer`；用本地 Supabase 的 `designer@aiao.test` 登录后，`POST /api/agent/session` 返回 200 和真实 `publicAccessToken`。这条验证经过真实 GoTrue、Worker 与本地 Trigger.dev `/api/v1/sessions`，不是模拟 fetch。
- `s2-lite` 已发布到 `0.0.0.0:8050`，webapp 使用宿主机可达的 `REALTIME_STREAMS_S2_ENDPOINT`；宿主机和 webapp 容器访问该 endpoint 均得到 HTTP 404，证明网络连通。旧的 `http://s2/v1` 与 `http://minio:9000` 本地配置会在启动时迁移；用户自定义 S2 endpoint 会保留。
- `pnpm nx run aiao-model-design:dev-test --output-style=stream` 通过，当前 **37/37**；覆盖 Trigger 凭据初始化、endpoint 迁移、自定义 endpoint 保留、新版 `tr_dev_sk_` 密钥格式和本地项目 ref 自动读取。
- 使用真实本地账号在真实 Chromium 中发送“创建一个 Customer 实体，包含 email 属性，然后校验模型。”：Trigger 会话创建成功，回复经本地自托管实例的 S2 会话流到达；画布新增 `Customer`，包含 `email` 属性，AI 同时执行模型校验并报告原有 5 个占位实体的问题。对应 run 为 `run_cmwhgavcg00013go1hiuam3u3`，它在回复后继续等待下一轮会话消息，符合持久会话设计；日志中没有 S2 DNS、MinIO provider 或 snapshot 上传错误。
- 上述真实浏览器证据补齐 MODEL-US-002 #10，并解除 MODEL-US-102、MODEL-US-103、MODEL-US-104 的硬依赖阻塞；四条 story 的所有 AC 均有证据，状态更新为 `Done`。未提交任何本地密钥。

## 2026-11-21 Web smoke 复核

- 执行 `pnpm nx run aiao-model-design-web-e2e:e2e --output-style=stream` 通过。测试使用 Web 生产构建产物和 Chromium，验证设计器入口、创建实体、刷新后从 IndexedDB 恢复实体，以及切换到表格视图。
- `aiao-model-design:verify` 已接入 `aiao-model-design-web-e2e:e2e`，后续产品聚合门禁会自动执行这条浏览器 smoke test。
- 当前 Web 单元测试为 66 个测试文件、627 个测试；覆盖率为语句 80.03%、分支 64.33%、函数 77.90%、行 82.93%。本轮补充了表格记录构建、单元格变更、表格列定义、画布同步、表格 Shell 与设计器状态服务测试，产品门禁已通过，分支与函数覆盖率债务仍待继续收敛。

## 2026-12-13 线上 AI 无法执行：复盘与修复

线上设计器（`aiao-model-design.aiao.io`）的画布、表格与登录都正常，登录后 AI 建模却没有任何回应。排查在 Trigger.dev Cloud（项目 `test`，`proj_ileswxbjqspiwsjvtqor`）与 Cloudflare 上做：

- `GET /api/agent/config` 返回 `enabled: true`、`apiUrl: https://api.trigger.dev`，Worker 的 `TRIGGER_SECRET_KEY` 等 secret 都在，所以界面上看不出任何异常。
- Development 环境有 3 条 `model-designer` run，标签是设计器的会话，全部 `EXPIRED`（`Run expired because the TTL (10m) was reached`），没有版本也没有开始时间；Production 没有任何 run，项目的 Production 一栏是 `Not deployed`。
- Production 环境变量里 `AGENT_MODEL=deepseek-v4-flash`：缺少 `provider:` 前缀，`resolveModel` 会抛「模型规格应写成 provider:model」。

三处叠在一起：Worker 配的是 **Development** 环境密钥，会话创建的 run 只在开发环境排队，等不到本机的 `trigger dev`；Production 从没部署过智能体；就算换成 Production 密钥，第一轮也会因为模型规格错误而失败。

处理（线上，2026-12-13 12:31～12:35（UTC+8），本机 `default` profile 与 wrangler 登录态）：

| 步骤                                                                                                   | 结果                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trigger env set AGENT_MODEL deepseek:deepseek-flash --env prod`                                       | 旧值 `deepseek-v4-flash` 已换掉                                                                                                                            |
| `pnpm nx run aiao-model-design-agent:deploy -- --profile default`                                      | 部署 `20261213.1`（node-24），Production 不再是 `Not deployed`                                                                                             |
| Worker 的 `TRIGGER_SECRET_KEY` 换成该项目 Production 环境密钥（`wrangler secret put`，值不落盘不回显） | 新 Worker 版本 `212564ff-…` 已 100% 发布；`/api/agent/config` 仍返回 `enabled: true`                                                                       |
| 冒烟：用 Production 密钥按 Worker 的方式建会话，再用 `TriggerChatTransport` 发一轮建模请求             | 会话 201、`pendingVersion=false`；run 在 Production 以 `20261213.1` 执行，`add_entities`、`validate_model` 输出与助手回复到达，一轮 6.8 s；冒烟 run 已取消 |

没有覆盖的：用线上真实账号登录后在设计器里发消息的浏览器复核。这需要生产 Supabase 账号，按 README 的「部署后的 AI 冒烟」由维护者做一次，并确认 Production 里出现该会话的 run 且不是 `EXPIRED`。

代码侧同步补了两处，防止同类问题再无声出现（MODEL-US-002 #12、#13）：公网上的 Worker 配了 `tr_dev_` 开发环境密钥时，`/api/agent/config` 与 `/api/agent/session` 返回 503 并说明原因，只有本机回环地址允许开发环境密钥；README 补了 Trigger.dev Cloud 的部署步骤，并注明：经 Nx 部署时不能在 `--` 后写 `--env`（与 `run-commands` 自己的 `env` 选项重名，报 `Property 'env' does not match the schema`），`trigger deploy` 默认就是 Production。守卫随 PR 合并后需要重新部署 Worker 才在线上生效。
