# scripts/ 工具索引

本目录是仓库的 **运维 / 工具层**，所有 `.mjs` 都是用 Node ESM 写的一次性脚本，
通常被 `package.json` 的 npm scripts、husky 钩子、CI 流程或开发者本人在终端手动调用。
它们不在 Nx 图谱里，也不会被打进任何包产物。

阅读顺序建议：先看 [§1 一览表](#1-一览表) 找到目标脚本，再跳到对应小节看使用细节。

本目录下的 `*.spec.mjs` 由 `pnpm test-scripts`（= `node --test "scripts/**/*.spec.mjs"`）统一跑，
CI 的 `lint + typecheck` job 每轮都会执行。表格里各 spec 那一行写的 `node --test <单个文件>` 是本地调试用的窄入口。
新增 spec 只要放在 `scripts/` 下并以 `.spec.mjs` 结尾就会被自动纳入，不需要改 workflow。

---

## 1. 一览表

| 脚本                                                                        | 触发场景                                     | 一句话用途                                                                                                    | npm script / 调用方式                                                                   |
| --------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [audit/wa-sqlite-integrity.mjs](#auditwa-sqlite-integritymjs)               | `pnpm install` 钩子 / `pnpm audit:wa-sqlite` | 校验 `wa-sqlite` 不可变 tarball + SHA-512 完整性                                                              | `preinstall` 首段 + `audit:wa-sqlite`                                                   |
| [preinstall.mjs](#preinstallmjs)                                            | `pnpm install` 钩子                          | 检查 Node ≥ 26 / pnpm ≥ 10，清理冲突子包                                                                      | `preinstall` 末段                                                                       |
| [check-workspace.mjs](#check-workspacemjs)                                  | `pnpm install` 后                            | 复制 `.env.example` → `.env`，预构建依赖库                                                                    | `postinstall` → `check-workspace`                                                       |
| [clean.mjs](#cleanmjs)                                                      | 想彻底清盘                                   | 递归删除 `dist` / `tmp` / `coverage` / 构建产物                                                               | `pnpm clean`                                                                            |
| [commitizen.mjs](#commitizenmjs)                                            | 交互式写 commit                              | 定义 czg 的 scope/type 选项                                                                                   | `pnpm commit`（czg）                                                                    |
| [commit-lint.mjs](#commit-lintmjs)                                          | `commit-msg` / `pre-push`，仅配置列出的分支  | 校验最新 commit 是否符合 `<type>(<scope>): subject`                                                           | `pre-commit` / `pre-push` / `pnpm check-commit`                                         |
| [check-doc-code.mjs](#check-doc-codemjs)                                    | 改 `website/docs/**` 后                      | 抽取文档代码块里的 `@aiao/*` import，验证指向真实包                                                           | `node scripts/check-doc-code.mjs [--strict]`                                            |
| [check-externals.mjs](#check-externalsmjs)                                  | 新增/删除包依赖后                            | 检查 `vite.config.mts` 的 `external` 是否覆盖 `dependencies + peerDependencies`                               | `node scripts/check-externals.mjs`                                                      |
| [check-migration-release-gate.mjs](#check-migration-release-gatemjs)        | 发 bridge / migration release 前             | 校验 `requirements/migration-release.json` 字段语义                                                           | `pnpm check-migration-release-gate` / `check-migration-release-gate.spec.mjs`           |
| [publish-sequential.mjs](#publish-sequentialmjs)                            | 手工发布                                     | 查登录与终端、跑发布前置、逐包发布并等 registry 显示；失败时说明原因与下一步                                  | `pnpm run publish [--dry-run]`                                                          |
| [publish-tarballs.mjs](#publish-tarballsmjs)                                | `publish.yml` 的发布任务                     | 核对打包任务交来的 tgz，逐个 `npm publish`，等 registry 显示并核对内容                                        | `node scripts/publish-tarballs.mjs --dir=<目录> --manifest-sha256=<sha256> [--dry-run]` |
| [release-check.mjs](#release-checkmjs)                                      | `publish.yml` 打头的任务                     | 核对标签、使用方检查的状态与 `npm` 环境的规则                                                                 | `node scripts/release-check.mjs <tag\|downstream\|environment>`                         |
| [release-pack.mjs](#release-packmjs)                                        | `publish.yml` 的打包任务                     | 跑清单门禁，不用缓存重建，按依赖顺序打成 tgz，写发布清单                                                      | `node scripts/release-pack.mjs --out=<目录>`                                            |
| [npm-trust.mjs](#npm-trustmjs)                                              | 第一次用流水线发布的前一刻；加了新包之后也是 | 在 npm 上给公开包登记 trusted publisher                                                                       | `pnpm release:trust [--dry-run] [--recreate] [包名…]`                                   |
| [release-preflight.mjs](#release-preflightmjs)                              | 手工发布前                                   | 在当前干净提交上跑全量校验、迁移清单和包图门禁，并校验输入未漂移                                              | `pnpm run release:preflight`；发布入口自动调用                                          |
| [release-downstream-gate.mjs](#release-downstream-gatemjs)                  | 手工发布前；候选版发出之后看还差谁           | 核对 aiao-io 里的使用方都登记了、都升级到候选版并且 CI 全绿                                                   | `node scripts/release-downstream-gate.mjs`；发布前置自动调用                            |
| [pack-platform.mjs](#pack-platformmjs)                                      | 发布之前要按打包产物验证时                   | 构建并打包全部发布包与协作包，放进一个目录，附提交号、平台版本与 sha256                                       | `pnpm pack:platform --out=<目录>`                                                       |
| [git-stats.mjs](#git-statsmjs)                                              | 统计代码归属                                 | 跑 `git blame` 汇总各项目 / 作者的代码 / 测试 / 注释 / 文档行数                                               | `node scripts/git-stats.mjs`                                                            |
| [git-stats-worker.mjs](#git-stats-workermjs)                                | 同上                                         | 真正的 worker：解析 `git blame --line-porcelain` 并累加统计                                                   | 由 `git-stats.mjs` 通过 `worker_threads` 拉起                                           |
| [git-stats-worker.test.mjs](#git-stats-worker-testmjs)                      | 改 worker 后                                 | Node test runner，覆盖 blame 解析逻辑                                                                         | `node --test scripts/git-stats-worker.test.mjs`                                         |
| [git-stats-rs/](#git-stats-rs)                                              | 大仓库统计太慢                               | Rust 版 git-stats，Rayon 并发 `git blame`                                                                     | `cargo run --release --manifest-path scripts/git-stats-rs/Cargo.toml`                   |
| [coverage-serve.mjs](#coverage-servemjs)                                    | 本地查覆盖率                                 | 起一个静态 HTTP 服务，把 Istanbul HTML 报告渲染出来                                                           | `pnpm coverage:serve`                                                                   |
| [e2e-static-server.mjs](#e2e-static-servermjs)                              | Playwright webServer                         | 直接 `node` 起 SPA 静态服务，避免 nx file-server 残留孤儿进程占端口                                           | `node scripts/e2e-static-server.mjs --root <dir> --port <n>`                            |
| `e2e-static-server.spec.mjs`                                                | 改静态服务后                                 | Node test runner，覆盖缺 root / 端口占用 / SPA fallback / 路径穿越                                            | `node --test scripts/e2e-static-server.spec.mjs`                                        |
| [merge-vitest-reports.mjs](#merge-vitest-reportsmjs)                        | browser 覆盖跑完                             | 把 Node 与 browser（或 N 个分片）的 Istanbul JSON + JUnit testsuite 合并到唯一门禁目录                        | `rx-plugin-search:test-browser`                                                         |
| [merge-vitest-reports.spec.mjs](#merge-vitest-reports-specmjs)              | 改 merger 后                                 | Node test runner，覆盖 coverage union + JUnit 计数累加                                                        | `node --test scripts/merge-vitest-reports.spec.mjs`                                     |
| [test-all-log.mjs](#test-all-logmjs)                                        | 跑 `test-all` 想留档                         | 包一层 Nx affected，跑后写结构化报告（耗时/缓存/失败/跳过）到日志                                             | `pnpm test-all:log`                                                                     |
| [test-all-log.spec.mjs](#test-all-log-specmjs)                              | 改 test-all-log 后                           | Node test runner，覆盖 `formatNxLog` / `parseNxLog` / `renderReport`                                          | `node --test scripts/test-all-log.spec.mjs`                                             |
| [ci/plan-test-lanes.mjs](#ciplan-test-lanesmjs)                             | CI `setup` job                               | 按实测耗时把 test 项目 LPT 装箱成并行 lane，输出 `strategy.matrix` JSON                                       | `node scripts/ci/plan-test-lanes.mjs --projects=a,b,c`                                  |
| [ci/plan-test-lanes.spec.mjs](#ciplan-test-lanesspecmjs)                    | 改分桶算法后                                 | Node test runner，覆盖不丢不重 / 可复现 / Supabase 独立 lane / 新包告警                                       | `node --test scripts/ci/plan-test-lanes.spec.mjs`                                       |
| [ci/plan-e2e-jobs.mjs](#ciplan-e2e-jobsmjs)                                 | CI `setup` job                               | 把 e2e / e2e-remote 任务分到 job：短任务按 `E2E_GROUPS` 合并，重任务独占，输出 `strategy.matrix` JSON         | `node scripts/ci/plan-e2e-jobs.mjs --local=a --remote=b --desktop=false`                |
| [ci/plan-e2e-jobs.spec.mjs](#ciplan-e2e-jobsspecmjs)                        | 改 e2e 分组后                                | Node test runner，覆盖不丢不重 / 分组退化 / Electron 独占与桌面过滤 / CLI 参数校验                            | `node --test scripts/ci/plan-e2e-jobs.spec.mjs`                                         |
| [ci/flaky-tests.mjs](#ciflaky-testsmjs-与-ciflaky-reportermjs)              | CI `e2e` 与 `gate` job                       | 在运行摘要里列出靠重试才通过的 e2e 用例，不影响红绿                                                           | 见脚本头注释                                                                            |
| [ci/flaky-reporter.mjs](#ciflaky-testsmjs-与-ciflaky-reportermjs)           | CI `e2e` job                                 | Playwright 报告器，记下每条用例的每次尝试，失败只留脱敏后的第一行                                             | 由 `PW_TEST_REPORTER` 附加                                                              |
| [ci/flaky-*.spec.mjs](#ciflaky-testsmjs-与-ciflaky-reportermjs)             | 改上面两个脚本、升级 Playwright 后           | Node test runner，真跑 Playwright（不开浏览器）/ 脱敏 / 跨遍累计次数 / 工作流接线                             | `node --test "scripts/ci/flaky-*.spec.mjs"`                                             |
| [ci/template-root-files.mjs](#citemplate-root-filesmjs)                     | 在仓库根、`scripts/`、`.github/` 等处加文件  | 管理台模板搬到自己的仓库时，模板目录之外的每个文件去哪里；没登记的由 `pnpm test-scripts` 报出来               | 往 `notCarried` 加一行，见下文                                                          |
| [ci/probe-nx-cloud.mjs](#ciprobe-nx-cloudmjs)                               | 手动（CI 已下线，云关停中）                  | 探测 Nx Cloud `/nx-cloud/ping`，fail-closed 输出 `NX_NO_CLOUD`                                                | `node scripts/ci/probe-nx-cloud.mjs`                                                    |
| [ci/probe-nx-cloud.spec.mjs](#ciprobe-nx-cloudspecmjs)                      | 改 Cloud 探测分类后                          | Node test runner，覆盖 2xx / FREE plan / 401 / 超时 / 缺 id                                                   | `node --test scripts/ci/probe-nx-cloud.spec.mjs`                                        |
| [runner.mjs](#runnermjs)                                                    | 内部依赖                                     | `spawn` 封装：彩色错误打印、参数透传                                                                          | `import { run } from './runner.mjs'`                                                    |
| [workspace.mjs](#workspacemjs)                                              | 内部依赖                                     | 共享常量：NPM scope、需预构建的库名、需校验的分支                                                             | `import { NPM_SCOPE, NEED_BUILDS } from './workspace.mjs'`                              |
| [audit/api-surface.mjs](#auditapi-surfacemjs)                               | PR 改动公共 API                              | 对比基线，捕捉每个公开入口（主入口 + 子路径）导出符号的增删/种类变化                                          | `pnpm audit:api-surface` / `:update`                                                    |
| [audit/package-api-docs.mjs](#auditpackage-apidocsmjs)                      | 受保护包的 build                             | TS 编译器检查根 export；`--members` 递归检查公开成员                                                          | storage / encrypted / sqlite / sqliteai `:build`                                        |
| `audit/package-api-docs.spec.mjs`                                           | 改公开 API 文档门禁后                        | pass/fail fixture 验证成员路径、非零退出及排除规则                                                            | `node --test scripts/audit/package-api-docs.spec.mjs`                                   |
| [audit/package-runtime-conditions.mjs](#auditpackage-runtime-conditionsmjs) | 改包 `exports` 后                            | 静态扫 `packages/*/package.json`，揪出指向源码的非可执行 export condition                                     | `pnpm audit:conditions`                                                                 |
| [audit/wa-sqlite-integrity.mjs](#auditwa-sqlite-integritymjs)               | 同上 / `preinstall`                          | 锁仓库 `wa-sqlite` 到固定 commit + SHA-512，并核对小程序适配器的 `sqlite-wasm` 版本                           | `preinstall` / `audit:wa-sqlite`                                                        |
| [audit/requirements-consistency.mjs](#auditrequirements-consistencymjs)     | PR 改动 `requirements/` / README             | story YAML 是真相源，校验并回写派生视图（计数、生成段落、epic status、N/M、死链、表格、证据区存量）           | `audit:requirements` / `audit:requirements:update`                                      |
| `audit/requirements-consistency.spec.mjs`                                   | 改该门禁后                                   | 临时目录搭最小仓库，覆盖计数 / 符号 / epic 规则 / 死链 / --update                                             | `node --test scripts/audit/requirements-consistency.spec.mjs`                           |
| [audit/coverage-check.mjs](#auditcoverage-checkmjs)                         | CI 门禁                                      | 聚合 `coverage-summary.json`，按核心 90% / 其余 80% 卡线                                                      | `pnpm audit:coverage` / `:update`                                                       |
| [audit/coverage-baseline.json](#auditcoverage-baselinejson)                 | 上次 `:update` 写入                          | 覆盖率历史趋势快照                                                                                            | 由 `coverage-check.mjs --update` 维护                                                   |
| `audit/subpath-build-entries.mjs`                                           | 全量 build 后 / 改 `exports` 后              | 查 `exports` 声明了但构建不产出的死链，以及打进 `dist/` 的测试工具（vitest 等）                               | `pnpm audit:build-entries`（CI build job 阻塞门禁）                                     |
| `audit/desktop-lazy-backend.mjs`                                            | 改桌面 demo 后                               | 校验 electron/tauri 两个 demo 的本地后端两条分支各自成 chunk，且不在首屏加载图里（US-207 E11 / US-505 AC#10） | `pnpm audit:lazy-backend`（CI 桌面链路 nx target）                                      |
| `audit/working-tree-suite-callsites.mjs`                                    | 改工作树适配器后                             | 校验 6 个 v1 适配器包都在顶层调用三套工作树一致性套件（SC-006）                                               | `pnpm audit:suite-callsites`（CI 经 test-scripts 的真实仓库用例）                       |
| `audit/working-tree-callsite-drift.mjs`                                     | 改批量写调用点后                             | 仓库里每一处批量重写要么带登记在案的意图，要么报未知入口（R5 / SC-010）                                       | `pnpm audit:callsite-drift`                                                             |
| `audit/core-plugin-boundary.mjs`                                            | 改 `packages/rx/src` 或框架绑定包后          | 核心对 `commit/`、`working-tree/` 的依赖须登记；`rx-{angular,react,vue}` 不许依赖 `@aiao/rx-plugin-*`         | `pnpm audit:core-boundary`                                                              |
| `audit/docs-plugin-surface.mjs`                                             | 改 `website/docs` 后                         | 文档与插件运行期面一致性：移走的方法不得再挂 `versionManager`、示例装包要装齐                                 | `pnpm audit:docs-plugins`（CI setup job）                                               |
| `audit/wa-sqlite-bundle.mjs`                                                | 改 wa-sqlite 或小程序适配器的构建后          | 产物里的 wa-sqlite 文件齐全、哈希对得上、没有包名引用与内联 wasm，两份许可证都在                              | 两个包的 `build` 自带；`release-consumers.mjs` 查 tgz                                   |
| `audit/sqliteai-bundle.mjs`                                                 | 改 SQLiteAI 适配器的构建或升级上游后         | 产物里没有 `@sqliteai/sqlite-wasm` 的代码与 wasm（它有单独的许可证），它只写成必装 peer                       | 包的 `build` 自带；`release-consumers.mjs` 查 tgz                                       |
| `audit/sqliteai-worker-consumer.mjs`                                        | 改 SQLiteAI 适配器后                         | 工作区外的 Vite 应用用自己装的上游，开发与生产两种模式下在 Chromium 里真能打开库                              | `headless-consumer` target（CI extras）                                                 |
| `audit/registry-dependencies.mjs`                                           | 改包的依赖后                                 | 使用方要装的依赖只能来自 registry：npm 12、pnpm 11 起默认拒装网址与 git 依赖                                  | `pnpm audit:registry-dependencies`；包组合门禁与打包也查                                |
| `audit/workspace-patches.mjs`                                               | 改 `pnpm-workspace.yaml` 的补丁后            | `patchedDependencies` 不得覆盖可发布包的运行时依赖（补丁不随包发出，npm 用户拿到的是原包）                    | `pnpm audit:workspace-patches`（CI setup job 阻塞门禁）                                 |
| `vitest-mock-interception.spec.mjs`                                         | 升级 vitest / Playwright 后                  | Node test runner，看住 vitest 的补丁：浏览器模式的 `vi.mock` 等测试页换上拦截通道才算注册完                   | `node --test scripts/vitest-mock-interception.spec.mjs`                                 |
| `audit/workflow-action-pins.mjs`                                            | 改 workflow 后                               | 第三方 action 钉 40 位 commit SHA，拒绝任何可变引用（tag / 分支 / 短 SHA）                                    | `pnpm audit:action-pins`（CI setup job 阻塞门禁）                                       |
| `audit/token-expiry.mjs`                                                    | 改 compose / 网关 / workflow 里的令牌后      | 写在仓库里的 JWT 剩余有效期不足 60 天就报错，避免演示密钥到期那天真实 Supabase 的测试全红                     | `pnpm audit:token-expiry`                                                               |
| `audit/e2e-spec-copies.mjs`                                                 | 改三端 e2e 共用 spec 后                      | 登记的三端同内容副本只许 Angular 从 `./fixtures.js` 取 test / expect，其余导入与正文必须一致                  | `pnpm audit:e2e-spec-copies`（CI setup job 阻塞门禁）                                   |
| `audit/desktop-adapter-consumer.mjs`                                        | 发布桌面 adapter 前                          | 在临时 ESM 消费者项目里验证 electron/tauri 发布 tarball 可解析、可类型检查、可运行                            | `node scripts/audit/desktop-adapter-consumer.mjs`（release-desktop workflow）           |
| `audit/release-desktop-gate.mjs`                                            | 改 release-desktop workflow 后               | 按缩进切分 workflow YAML 的纯函数，供 spec 断言发布链路门禁接线（US-905 AC#17）                               | 由 `release-desktop-gate.spec.mjs` 调用（`pnpm test-scripts`）                          |
| `audit/subpath-inventory.mjs`                                               | 改 `exports` 子路径后                        | `audit/api-surface` 的入口清单解析模块（`@aiao/source` 条件 → 源入口）                                        | 由 `api-surface.mjs` import                                                             |
| `audit/package-graph.mjs`                                                   | 改事实源 / manifest / 插件 / 样例后          | 包组合事实源门禁，核对 `requirements/generated/package-knowledge.*` 逐字节一致（US-602）                      | `pnpm audit:package-graph`（CI setup job）/ `--update`                                  |
| `audit/lib/package-*.mjs`                                                   | 内部依赖                                     | package-graph 的包扫描与发布发现、门禁规则、插件 `inject` 闭包、知识生成                                      | 由 `package-graph.mjs` / `api-surface.mjs` import                                       |
| `audit/ai-entry-docs.mjs`                                                   | 改核心入口 TSDoc 后                          | 入口 TSDoc 按符号与重载检查；适配器 `transaction` 覆写不得自带 TSDoc                                          | 由 `ai-example.mjs` import（`ai-entry-docs.spec.mjs`）                                  |
| `audit/ai-example.mjs`                                                      | 改核心 / PGlite / history / 样例后           | 真实 pack 核心查入口说明，再严格编译并执行 `examples/ai-local` 离线样例                                       | `pnpm verify:ai-example`（CI extras job）                                               |
| `audit/collaboration-consumer.mjs`                                          | 改协作包的入口、依赖或打包规则后             | 协作包打成 tgz，装进两个空项目（应用、应用的测试），逐个入口载入，起两个命令，核对样式与 peer 冲突            | `pnpm nx run rx-collaboration:pack-consumer`（CI extras job）                           |
| `audit/lib/release-tarballs.mjs`                                            | 内部依赖                                     | 解析发布项目、打 tgz、装进工作区外的消费者                                                                    | 由三个打包与试装的脚本 import                                                           |
| `examples/ai-local/`                                                        | 改样例后                                     | 离线 AI 样例源、安装清单与编译选项：知识生成物与 `llms.txt` 样例的唯一输入                                    | 由 `package-graph.mjs` / `ai-example.mjs` 读取                                          |
| [ai-review/ai-review.mjs](#ai-reviewai-reviewmjs)                           | 执行 ai-code-review skill 时                 | 评审快照、项目归属、必审清单与覆盖登记（按内容寻址），问题 ID 与记录查找                                      | `node scripts/ai-review/ai-review.mjs <命令>`                                           |
| `ai-review/ai-review.spec.mjs`                                              | 改评审记账后                                 | Node test runner，临时仓库覆盖快照、归属、覆盖失效规则、range=branch 与 CLI                                   | `pnpm nx run @aiao/source:test-scripts`                                                 |

---

## 2. 安装与启动阶段

`pnpm install` 时会按顺序跑三道关：

```text
audit/wa-sqlite-integrity.mjs    →  锁文件 + 多仓库 manifest 的供应链一致性（硬失败）
preinstall.mjs                   →  包管理器 / 运行时版本 + Angular 子包清理
check-workspace.mjs              →  .env 初始化 + rx-test 预构建（postinstall 钩子）
```

### `audit/wa-sqlite-integrity.mjs`

- **触发**：`package.json#preinstall` 第一段（包管理器解析前硬失败）；也可手动 `pnpm audit:wa-sqlite`。CI 上同样会跑（无 CI 跳过逻辑）。
- **做什么**：
  1. 读 `package.json / benchmarks/package.json / packages/rx-adapter-wa-sqlite/package.json / packages/rx-adapter-miniprogram/package.json`，断言各自的 `wa-sqlite`（两个适配器写在 `devDependencies`，根与基准写在 `dependencies`）都锁定到 `https://codeload.github.com/rhashimoto/wa-sqlite/tar.gz/2bf1c59d89eb6497535a4217bc62fec68a0bb994`；
  2. 解析 `pnpm-lock.yaml` 中 `wa-sqlite@<url>` 段，断言 `tarball / integrity` 字段与上面的固定值一致，并扫掉任何 `codeload.github.com/.../refs/tags/`（即可变 tag URL）形态的残留；
  3. 断言 `packages/rx-adapter-miniprogram` 的 `dependencies['@subframe7536/sqlite-wasm']`（编入 FTS5 的 glue + wasm）是**精确版本**而非 `^`/`~`，在 `pnpm-lock.yaml` 里核对该版本的 SHA-512 integrity，并检查 [`subframe-glue.ts`](../packages/rx-adapter-miniprogram/src/subframe-glue.ts) import 的 glue 文件名与该版本配对。glue 只在 `./dist/*` 暴露且文件名带内容哈希，一次小版本升级就会让 import 指向不存在的文件——所以版本号与文件名必须成对更新，否则只能到运行时才炸；
  4. 传 `--archive <path-to-tgz>` 时，对下载的本地 tarball 再算一次 `sha512-<base64>`，与上面硬编码的完整性指纹对齐。
- **何时手动跑**：升级 `wa-sqlite` 后想确认全仓 manifest 与 lockfile 一致；怀疑本地 tarball 被中间人替换；CI 上 `wa-sqlite supply-chain pin OK` 失败时定位。

### `preinstall.mjs`

- **触发**：`package.json#preinstall` 末段，跑完上面 wa-sqlite integrity 之后；CI 上 `process.env.CI === 'true'` 时立即整体退出。
- **做什么**：
  1. 校验 `npm_config_user_agent` / `npm_execpath`：必须是 `pnpm`（npm/yarn/bun 一律拒绝）；
  2. 校验 `process.version` ≥ `26.0.0`，`pnpm --version` ≥ `10.0.0`；
  3. 强制清理 `packages/code-editor-angular` 和 `packages/rx-angular` 的 `node_modules`，避免这些 Angular 包在不同运行时间之间形成陈旧的 link。
- **何时手动跑**：本地装错包管理器 / 装了旧 pnpm 想看具体报错；或 angular 子包的 node_modules 出现幽灵依赖想重置。

### `check-workspace.mjs`

- **触发**：`postinstall`，CI 模式下跳过。
- **做什么**：
  1. 如果 `.env` 不存在但 `.env.example` 存在，自动复制一份；`docker/.env` 同理；
  2. 调用 `nx run-many --target=build --projects=rx-test --no-cloud` 预构建 `workspace.mjs#NEED_BUILDS` 列出的库（默认只有 `rx-test`）。
     子进程强制 `NX_DAEMON=false` / `NX_NO_CLOUD=true`。图损坏（陈旧 daemon / 隔离 worker 提前退出）时先 `nx reset` 再试一次。
- **何时手动跑**：clone 完仓库第一次 `pnpm install` 后；或 `.env` 文件被误删想恢复默认模板。

### `clean.mjs`

- **触发**：`pnpm clean`。
- **做什么**：`Promise.all` 并发删除 `dist / tmp / coverage / website/build / website/.docusaurus / benchmarks/dist / node_modules/.cache`。
- **何时手动跑**：CI 出诡异错误怀疑是陈旧产物；或磁盘爆了想回收。**会清空覆盖率结果**，先确认无未保存报告。

---

## 3. 提交流程

### `commitizen.mjs`

- **触发**：`pnpm commit` → 调起 `czg`。
- **做什么**：导出 commitizen 的 scope 列表（仓库里所有 `@aiao/*` 子包）、中文 prompt 文案、别名 `f` / `b`、自动从 `git status` 推断默认 scope。
- **何时手动跑**：改完后想交互式生成合规 commit。

### `commit-lint.mjs`

- **触发**：`husky#pre-commit` / `husky#pre-push` / `pnpm check-commit`。
- **做什么**：
  1. 本地路径（`commit-msg` 文件 / 无参）只在 `NEED_CHECK_BRANCHES`（= `workspace.mjs#NEED_CHECK_COMMIT_BRANCH_NAMES`，按分支名精确匹配、不支持通配符，见 §10）列出的分支上执行；当前为空，本地钩子不校验任何分支，落 main 的文案由 CI 校验 PR 标题；
  2. 读最新 commit（或 commit msg 文件）正则匹配 `type(scope)!?: subject`，类型来自 `commitizen.types`，scope 来自 `commitizen.scopes`，同时放行 `Revert` / `Release` / `wip`；
  3. 失败时把首行的不可见空白（空格/Tab/换行）用 `·` `→` `↵` 可视化输出，便于排查 CJK 输入法的隐形空格。
- **何时手动跑**：想在 push 前手动确认 commit 文案合规。

---

## 4. 文档与代码同步

### `check-doc-code.mjs`

- **触发**：改 `website/docs/**` 之后，PR CI 或本地预检。
- **做什么**：
  1. 扫描 `website/docs/**` 的 markdown/mdx 文件，抽出 `ts/tsx/js/jsx` 代码块；
  2. 在代码块里抓 `import ... from '@aiao/<x>'` / `from '@aiao/<x>'`，校验 `<x>` 必须存在于 `packages/<x>/package.json`；
  3. `--strict` 时多跑一步：对非 `@Component template` / `<script setup>` / 省略号片段的代码块，喂给 `ts.transpileModule` 试解析，能抓出文档里贴错的语法。
- **何时手动跑**：新增文档、写示例代码、怀疑文档里某个 import 指向已删除的包。

### `check-externals.mjs`

- **触发**：包依赖调整之后（例如新增 `peerDependencies`、删除一个 adapter）。
- **做什么**：遍历 `packages/`，对每个有 `dependencies` 或 `peerDependencies` 的包解析 `vite.config.mts` 的 `external` 数组（支持字符串 + `/^@aiao\//` 形式的正则），断言覆盖到所有依赖；ng-packagr 产物跳过。漏配则打印 issue 列表。
- **何时手动跑**：新加/移除包、升级依赖后想确认打包不会把第三方打进产物。

---

## 5. 同步与发布

### `publish-sequential.mjs`

- **触发**：`pnpm run publish`，`pnpm publish:sequential` 是同一条命令。
- **做什么**：核对分发标签（候选版只能是 `next`，正式版只能是 `latest`）→ 确认 npm 登录与交互终端 → 查 registry 列出要发的包 → 确认当前提交就是远端标签 `v<版本>` 指向的提交 → 发布前置 → 按依赖顺序逐包 `pnpm publish` → 等 registry 能查到每个包（最多 15 分钟）。全部已发布时跳过前置，只确认上线。
- **失败时**：打印 pnpm 的原始报错、原因、下一步与没发的包，退出码非 0；过程与发布提交记在 `tmp/publish/<时间>.log`。原因由 `publish-diagnosis.mjs` 按 pnpm 的错误输出判断，遇到新的报错就在那里加一条规则和对应用例。
- **边界**：发到 npm 必须在交互终端里跑，2FA 由发布人在浏览器里确认；登录与终端只对 npm 官方 registry 检查。

### `release-check.mjs`

- **触发**：`.github/workflows/publish.yml` 的第一个任务，在装依赖与全量校验之前。
- **做什么**：`tag` 核对标签名与包版本一致、远端标签指向当前提交、提交在 `main` 上，并把版本与分发标签写进任务输出；`downstream` 读提交上的 `release / downstream` 状态，要是通过、且查的就是这个版本；`environment` 确认 `npm` 环境有审批人、只有 `v*` 标签能部署、管理员不能跳过审批。
- **边界**：只读，不安装依赖。后两项演练时只提示，发布时才拦。

### `release-pack.mjs`

- **触发**：`publish.yml` 的打包任务。目录要是空的或还不存在。
- **做什么**：跑迁移发布清单与包组合两道门禁，禁用 Nx 缓存重建全部发布包，再按依赖顺序打成 tgz，写 `release-manifest.json`：版本、分发标签、提交，以及每个包的文件名与 sha512，排列顺序就是发布顺序。产物里还有 `workspace:`，或者有不能从 registry 装的依赖，就停下。重建与打包期间源码、版本或产物变了也停下。
- **与 `pack-platform.mjs` 的区别**：那个给使用方提前试用，连协作包一起打，允许没提交的改动；这个只打要发到 npm 的包。
- **边界**：不需要凭据，不发布。

### `publish-tarballs.mjs`

- **触发**：`publish.yml` 的发布任务；打包任务也用 `--dry-run` 跑一遍，列出要发与已发的包。
- **做什么**：核对清单与每个文件的摘要，目录里多一个文件也不收 → 查 registry，已发布的版本内容相同才跳过，有一个不同就停下、一个也不发 → 按清单的顺序逐个 `npm publish`，不执行包里的脚本 → 等 registry 能查到每个包，再核对一遍线上的摘要。
- **失败时**：打印 npm 的原始报错、原因、下一步与没发的包。原因由 `publish-diagnosis.mjs` 的 `explainPipelineFailure` 判断。
- **边界**：只用 Node 自带模块，发布任务不安装依赖。没有令牌：npm 用 GitHub 的身份按登记换取凭据，换不到时 npm 只在 `--loglevel=verbose` 里说原因，所以固定带着它。

### `npm-trust.mjs`

- **触发**：`pnpm release:trust`，由有发布权限的人在交互终端里跑。
- **做什么**：核对 npm 版本、终端与登录，再逐个包查登记（`npm trust list`）：都一致就跳过，没有就新建，有一条不一致就停下，列出删掉它的命令。每次改动隔 2 秒。登记写死 `publish.yml`、`npm` 环境与发布权限。
- **失败时**：停下，写明原因与下一步；重跑从没登记的包继续。失效的登记用 `--recreate <包名…>` 删掉重建。
- **边界**：登记后 2 天内要发布成功一次，否则失效。

### `release-preflight.mjs`

- **触发**：`pnpm run release:preflight`，以及 `pnpm run publish`（dry-run 除外）。
- **做什么**：要求工作区干净，依次运行迁移发布清单门禁、包组合门禁、[使用方检查](#release-downstream-gatemjs)，再禁用 Nx 构建缓存重建全部发布包并运行全包校验；校验期间提交、版本、清单、发布项目配置或生成产物发生变化会直接停止。校验完成后从同一工作树继续发布，并在真正发布前再次复核输入和产物摘要。门禁命令一律带 `CI=true`，用例上限与 CI 同一口径；随后的发布命令不带，网页 2FA 照常交互。
- **边界**：只约束仓库提供的手工发布入口；直接调用 `npm publish`、`pnpm publish` 或 `publish-local` 不在本故事范围内。不会自动决定版本、推 tag 或写 registry。
- **何时手动跑**：最终发布提交准备好、工作区干净且产物已由当前提交构建后，运行 `pnpm run release:preflight` 查看门禁结果；发布入口会在真正发布前再次执行同一组门禁。

### `release-downstream-gate.mjs`

- **触发**：`release-preflight.mjs` 在构建之前执行；用流水线发布之前加 `--report` 跑一遍，结论写成当前提交上的状态 `release / downstream`；候选版发出之后也可以单独运行 `node scripts/release-downstream-gate.mjs`，看还差哪个使用方。
- **做什么**：扫描 aiao-io 每个没归档的仓库的 `package.json` 与 `Cargo.toml`，用到平台包却没登记就停下。候选版到此为止；正式版再核对远端最新的候选标签与当前提交只差版本号和文档，每个使用方的升级 PR 装的是候选版、PR 上每一项检查都成功、写死的提交对得上，以及平台自己在候选提交上的全量与部署验收。
- **清单**：公开仓库在 `requirements/downstream-repositories.json`；闭源仓库在仓库外的一份 JSON，由 `AIAO_PRIVATE_DOWNSTREAM_LIST` 指定，读不到就停下。每个使用方写明哪个工作流必须跑过（`workflow`）、哪些任务必须在（`jobs`），以及写死的提交指向谁（`pins`）；清单没点名的任务、工作流与别的应用报的检查（例如 CodeQL），失败或被跳过同样会停下。
- **边界**：检查只读，用本机 `gh` 的登录，`--report` 只多写一条状态，里面只有版本号与通过与否；没通过也写，盖掉早先的通过。读取出错重试三次，仍不行就算没通过，没有跳过的参数。不经 Nx 运行，发布记录里也只写「使用方检查失败」，闭源仓库的名字只出现在终端。
- **代码**：各条规则在 `scripts/release-downstream/`，用例不联网。

### `pack-platform.mjs`

- **触发**：`pnpm pack:platform --out=<目录>`。目录要是空的或还不存在。
- **做什么**：构建 `nx.json` 登记的全部发布包，连同协作包逐个打成 tgz，再写 `manifest.json`：打包所在的提交、平台版本，以及每个包的版本、文件名和 sha256。只打包，不发布。
- **协作包**：一律带 `--allow-unreleased`，用到了没发布的平台能力时文件名里有 `-unreleased`。它要拿发布标签比对，本地没有标签就停下，先 `git fetch --tags`。
- **边界**：工作区里有没提交的改动时照样打，`manifest.json` 的 `dirty` 为 `true`，这时只凭提交号重现不了同一批文件。任何一个包里还有 `workspace:` 就停下。

### `check-migration-release-gate.mjs`

- **触发**：
  - CI 的 `setup` job（`ci-template.yml` 的 “Migration release manifest gate”，PR 与 main 都跑），**不带** `--release-tag`；
  - `pnpm check-migration-release-gate`（手工发布前自行执行，发布时带 `--release-tag=v<版本>`）；
  - `pnpm test-scripts` → 连同其它脚本 spec 一起跑 `check-migration-release-gate.spec.mjs`，用 Node 自带 test runner 覆盖 `validateManifest` 的所有分支。
- **做什么**：纯函数 `validateManifest(manifest, options)` 校验 `requirements/migration-release.json`：
  - `$schemaVersion`、`release.kind`（normal / bridge / migration）、`release.version`（semver）、`protocolVersion`、schema/codec upgrade 布尔位；
  - `release.version` 必须同时等于发布 tag（去掉 `v`）与 `packages/rx/package.json` 的 `version`——两处任一漂移即 fail；
  - `normal` 与 `bridge` 都禁止升级系统 schema / change codec；`normal` 额外要求 `bridge.tag` / `bridge.version` 为 null（不进入 bridge 链）；
  - migration 必须有 `bridge.tag`、bridge 与 release 的协议兼容性、bridge tag 必须存在且完整发布树出现在 release 的历史中、bridge tag 上的 `RX_SYSTEM_SCHEMA_VERSION` / `RX_CHANGE_CODEC_VERSION` 与 upgrade 布尔位吻合（声明升级则 bridge 严格更旧，未声明则必须相等）；
  - migration 还要求 `bridge.version` **严格大于** `LAST_INELIGIBLE_BRIDGE_VERSION`（当前 `0.0.25`）——`v0.0.24` 这类「是祖先但早于桥接改造」的空桥只有这条下限挡得住，上面的版本常量判据对它恒真；
  - normal / bridge 的**候选发布**（`v<release.version>` 还没有 tag，即发版 PR）上的两个版本常量必须与上一个已发布 tag（完整发布树出现在 HEAD 历史中、严格更旧的最高 `v<主>.<次>.<修订>`，不含候选标签）完全相等，任一轴不等即要求改走 migration——0.0.28 声明 normal 却把系统 schema 3→7 发了出去，就是因为此前只核升级位；已打 tag 且完整发布树出现在 HEAD 历史中的清单是历史记录，不再比对。历史重写后，只有完整树相同的提交能证明发布快照仍在历史中；
  - migration 的 `oldBundlePolicy.strategy` 必须取自 `force-update / cache-invalidation / server-version / database-namespace` 白名单，且 `enforced=true`、`minimumVersion` 不低于 `bridge.version`；
  - 通过注入 `bridgeTagExists / bridgeTagIsInHistory / bridgeTagSupportsProtocol / bridgeTagVersionConstants`、`releaseTagExists / releaseTagIsInHistory / previousReleaseTag / previousReleaseVersionConstants` 等钩子和 `packageVersion`，纯函数可在测试里无网络跑通。
- **发版后必须打 `v<版本>` tag**：否则后续每个 PR 都会把这份清单当成未发布的候选，去和更早的 tag 比版本常量。
- **三种 kind 怎么选**：日常发布一律 `normal`；只有真正发布 writer lease/upgrade guard 协议的那一次写 `bridge`（它才能被后续 migration 引用为 `bridge.tag`）；带系统 schema 或 change codec 升级的写 `migration`。
- **清单何时改**：`release.version` 跟着 `packages/rx/package.json` 走，**在版本 bump 的同一个提交里更新**；`nx release` 不会替你改清单，漏改会被门禁拦下。
- **何时手动跑**：改了 `requirements/migration-release.json` 想确认字段没写歪；写 release 流程前 dry-run。

---

## 6. 代码统计

### `git-stats.mjs`

- **触发**：`node scripts/git-stats.mjs`，需要完整 git 历史。
- **做什么**：
  1. 扫描 `apps/ packages/ modules/ website/ benchmarks/ scripts/` 下被 Git 跟踪的文件；
  2. 按扩展名（`.js .mjs .jsx .ts .mts .tsx .rs .md .mdx .css .scss .html .sh Dockerfile .json .yml`）分类；
  3. 对每个文件并行 spawn 一个 `git-stats-worker.mjs`，跑 `git blame --line-porcelain`；
  4. 汇总两类结果：**项目维度**（apps/packages/modules/website/benchmarks/scripts）与 **作者维度**，每类拆出代码行 / 测试行（`.spec.*` / `.test.*`）/ 注释行 / 文档行 / 占比。
- **何时手动跑**：月度回顾、新成员 onboarding、对外宣传材料、年度报告。

### `git-stats-worker.mjs`

- **触发**：被 `git-stats.mjs` 通过 `node:worker_threads` 拉起（每个文件一个 worker）。
- **做什么**：解析 `git blame --line-porcelain` 输出，把 commit 作者归一化（`Jimmy Liu` → `Jimmy`），按文件类型 + 行内容累加到传入的 `stats` 对象。
- **何时手动跑**：永远不直接调用。改它的解析逻辑后跑 `git-stats-worker.test.mjs` 验证。

### `git-stats-worker.test.mjs`

- **触发**：`node --test scripts/git-stats-worker.test.mjs`。
- **做什么**：Node test runner，覆盖重复 commit 作者合并、`.spec.ts` 计入测试行、`.md` 计入 Markdown 行等行为。
- **何时手动跑**：改了 `git-stats-worker.mjs` 的解析规则。

### `git-stats-rs/`

- **触发**：`cargo run --release --manifest-path scripts/git-stats-rs/Cargo.toml`。需要最新稳定版 Rust（`rustup update stable`，`rustc` ≥ 1.88）。
- **做什么**：JS 版的 Rust 改写（`rayon` 并发 + `colored` 终端着色），保留**完全一致**的统计口径。详见 [`scripts/git-stats-rs/README.md`](./git-stats-rs/README.md)。支持 `GIT_STATS_CONCURRENCY` 环境变量控制 worker 数。
- **何时手动跑**：JS 版跑大仓库太慢，或想对比两侧结果保证语义没漂移。

---

## 7. E2E 静态服务

### `e2e-static-server.mjs`

- **触发**：`apps/dev-rx-angular-e2e` 的 Playwright `webServer.command`；也可手动
  `node scripts/e2e-static-server.mjs --root dist/apps/dev-rx-angular/browser --port 8200`。
- **做什么**：
  1. 用原生 `http` 服务指定目录，缺文件回退 `index.html`（SPA），不往 dist 里 copy `404.html`；
  2. 端口被占立刻 `EADDRINUSE`，**不** `detectPort` 换端口；
  3. 启动前拒绝 `<base href>` 不是 `/` / `./` / 空的产物。`website:build` 若把 `/demo/angular/` 写进 e2e dist，整套 Playwright 会变成「goto 200 + element not found」；
  4. 必须作为 Playwright 的直接 `node` 子进程启动。再套 `nx run …:serve-e2e` 会把真正监听端口的进程变成孙子，teardown 杀不掉，下次就报 “port already used”。
- **何时手动跑**：改了静态服务本身、或想在不启动 Playwright 的情况下确认某份 `dist/` 能被 SPA fallback 打开。

## 8. 覆盖率

### `coverage-serve.mjs`

- **触发**：`pnpm coverage:serve [pkg] [--port N]`。
- **做什么**：
  1. 起一个原生 `http` 服务，根目录指向仓库根的 `coverage/`；
  2. 默认监听 `:8765`，`/` 重定向到指定包或根目录 index；
  3. 主页展示一张按 packages/* 排序的指标表 + 全局聚合 statements / branches / functions / lines；
  4. 带正确 MIME 的静态文件服务（Istanbul 的多页报告在 `file://` 下渲染会坏，所以强制 localhost）。
- **何时手动跑**：本地跑完 `nx run-many -t test --coverage` 想在浏览器里点开结果。

### `audit/coverage-check.mjs`

- **触发**：
  - `pnpm audit:coverage`（默认 `--check`，CI 门禁）；
  - `pnpm audit:coverage:update`（把当前 summary 写入 baseline）；
  - 可叠加 `--projects=a,b,c`（Nx affected 模式，只评估指定包）。
- **做什么**：
  1. 探测各包候选路径下的 `coverage-summary.json`；
  2. 应用硬门槛：`rx` / `rx-angular` / `rx-react` / `rx-vue` 四个核心包 ≥ 90%，其余公开包 ≥ 80%（statements / branches / functions / lines 四指标），不达标直接 `process.exit(1)`；
  3. 达标的包若低于 `scripts/audit/coverage-baseline.json` 历史值，发 WARN（不阻塞），用于趋势告警；
  4. `--update` 模式：现值覆写 baseline（含下降），无 summary 或不在 `--projects` 内的包**保留旧记录**。
- **何时手动跑**：提 PR 前想确认没有新拖低覆盖率；每个 sprint 末更新 baseline 留档。

### `audit/coverage-baseline.json`

- **触发**：由 `coverage-check.mjs --update` 维护。
- **做什么**：每个包一段 `{ statements, branches, functions, lines }`，记录「上一次 CI 跑出的覆盖率」。
- **何时手动跑**：别手改。需要重新生成就跑 `pnpm audit:coverage:update`。

### `merge-vitest-reports.mjs`

- **触发**：`packages/rx-plugin-search:test-browser` target（`dependsOn: ['coverage']`），跑完浏览器 Chromium 套件之后调用。**也可作为 CLI**：`node scripts/merge-vitest-reports.mjs --node=path --browser=path --output=path`。
- **做什么**：
  1. `mergeCoverageDirectories(nodeDir, browserDir, outputDir)`：
     - 读两份 `coverage-final.json`（Istanbul v6 raw 形式），按文件路径取**并集** —— 同一文件两边都覆盖时 `s/f/b` 计数器累加；
     - 重算每文件的 `lines / statements / functions / branches` 百分比（`total === 0` 时按 100%）；
     - 输出合并后的 `coverage-final.json` + `coverage-summary.json` 到 `outputDir`，供 `audit/coverage-check` 当成单一门禁读；
  2. `mergeJunitFiles(nodeFile, browserFile, outputFile)`：
     - 解析两份 JUnit XML，按 `<testsuites>` 根属性累加 `tests / failures / errors / time`；
     - 两边的 `<testsuite>` 块原文追加到合并文件，避免 Nx 端 CI 报告只看到某一份。
  3. `mergeCoverageDirectoryList(dirs, outputDir)` / `mergeJunitFileList(files, outputFile)`：上面两个的 N 份版本，
     少于两份输入直接抛错。CLI 形式 `--inputs=<dir>,<dir>,… --output=<dir>`，由 CI coverage job 的
     「Merge shard coverage」把 vitest `--shard` 拆开的几片合并回一份（见 `ci/plan-test-lanes.mjs` 的 `SHARD_PROJECTS`）。
- **何时手动跑**：CI 上 `coverage-summary.json` 显示覆盖率被另一份跑的产物覆写时；想离线把 Node + browser 的报告合并成一份。

### `merge-vitest-reports.spec.mjs`

- **触发**：`node --test scripts/merge-vitest-reports.spec.mjs`。
- **做什么**：Node 自带 test runner：在 `tmpdir/` 下铺两份 fake `coverage-final.json` + JUnit，跑 `mergeCoverageDirectories` / `mergeJunitFiles`，断言并集保留、`s`/`f`/`b` 累加、JUnit 属性累加 + testsuite 拼接。
- **何时手动跑**：改了 `merge-vitest-reports.mjs` 的合并语义。

### `test-all-log.mjs`

- **触发**：`pnpm test-all:log`（也是单独的 `node scripts/test-all-log.mjs`）。`test-all` 走的是 `nx affected -t ...` 的裸跑；`-log` 版只是包了一层，让结果**写盘 + 结构化总结**。
- **做什么**：
  1. `parseArgs(argv)` 解析一组开关：
     - `--targets=<a,b,...>` 限定 Nx target（默认 `lint,typecheck,test,test-browser,build,e2e`）；
     - `--style=stream|static|buffer`（Nx 输出样式，默认 `stream`）；
     - `--log=<path>` 自定义日志路径（默认 `./logs/test-all/YYYY-MM-DD/HHMMSS.log`）；
     - `--parallel=<n>`、`--max-line=<n>`（日志单行字节上限）、`--no-bail`、`--all`、`--dry-run`、`-v`、`--` 后透传额外 nx 参数（如 `-- --base=develop`）。
  2. `buildNxArgs` 拼出 `pnpm exec nx affected -t <targets> --output-style=<style> --skipRemoteCache --parallel=<n> [--nxBail] --base=main`；默认范围固定为 `--base=main`，与 `pnpm test-all` 同口径：Nx 只在单给 `--base` 时合并分支上已提交的改动、未提交修改与未跟踪文件，`--untracked` / `--uncommitted` 各只看其中一类，按 `git status` 挑一个会漏测（`--` 后可显式覆盖）。
  3. `runNx`：
     - 同时 `stdout` 透传到终端 + 写到 `logPath` 流；
     - 收尾后 `formatNxLog` 清掉 ANSI / `\r`、压缩连续空行、超过 `--max-line` 截成 `前 75% ... 省略 N 字符 ... 后 20%`；
     - `parseNxLog` 抽 `Cache: N/M (P%)` / `Run duration` / `Failed tasks:` / `Tasks not run` / `NX Nx detected K flaky tasks` / Playwright 的 `Error Context:` / `trace.zip`；失败任务再 `findFailureDetails` 反查首个错误行 + 测试名 + 源码位置；
     - `renderReport` 输出 `测试结果 / 任务统计 / 失败任务 / 不稳定任务 / Nx 详细输出` 四段结构化报告，**直接写回** `logPath`，覆盖原始 Nx 输出。
  4. `renderConsoleSummary` 在终端打印一行彩色的 `通过/失败 + 失败列表`，便于一眼判断。
- **何时手动跑**：长跑 `test-all` 时需要事后回溯失败栈；CI 上 `pnpm test-all` 失败或输出被截断时，重跑 `-log` 版拿到结构化报告。

### `test-all-log.spec.mjs`

- **触发**：`node --test scripts/test-all-log.spec.mjs`。
- **做什么**：Node 自带 test runner，覆盖 `parseArgs`（参数校验 / 边界）、`formatNxLog`（ANSI 剥离 + `\r` 合并 + 空行压缩 + 超长截断）、`parseNxLog`（scheduled / succeeded / cached / failed / skipped / flaky / 缓存百分比 / Nx 时长 / Playwright trace）、`renderReport`（失败任务 / 不稳定任务两段的字段排版）。
- **何时手动跑**：改了 `test-all-log.mjs` 的解析或报告样式。

### `ci/select-run-mode.mjs` 与 `ci/projects-by-target.mjs`

- `main` 推送用最近一次成功的 `main` 推送作基线，累计中间失败、取消和排队提交的变更。手动运行、没有可信成功祖先、检出版本不符，以及 `main` 上修改工作区配置、CI、Docker 或未知路径时走全量。
- `setup` 一次导出 Nx 项目图。全量从图中按目标取项目，增量只调用一次 `nx affected --explain`，按目标拆分直接受影响的任务。依赖由各 job 的 Nx 任务图补齐。
- Admin E2E 范围（`admin`）有三档：`all` 全量；`storefront` 只改了用户端源码与独立用例时只跑用户端与三端全流程；`no-en` 增量里没有管理端产品源码（文档除外）、翻译资源或 `rx-model` / `rx-i18n` 的改动时，跳过全部英文（`-en`）项目，中文三端与全流程照跑，`framework-parity.mjs` 同步不再要求英文一组。全量运行始终是 `all`。
- 工作流摘要列出实际模式、基线、Admin E2E 范围与任务矩阵。怀疑依赖漏报时，可在 Actions 手动运行 `main` 做全量校验。

### `ci/plan-test-lanes.mjs`

- **触发**：`.github/workflows/ci-template.yml` 的 `setup` job；本地调试用
  `node scripts/ci/plan-test-lanes.mjs --projects=a,b,c [--lanes=4]`。
- **做什么**：把「本次要跑 `test` 的项目」按实测耗时做 LPT 装箱，分到若干条 CI lane
  （一条 lane = 一个并行 GitHub job），输出可直接喂给 `strategy.matrix` 的 JSON。
  需要本地 Supabase 栈的项目（`SUPABASE_PROJECTS`）钉在独立 lane —— 起一次 Supabase 约 60s，
  散在多条 lane 上就要交多次这笔税。
- **`lane` 与 `label` 是两个字段，别合并**：`lane`（`t1`…/`supabase`）是机器用的稳定 id，
  进 artifact 名 `coverage-lane-<lane>`，必须文件名安全；`label`（`rx-adapter-pglite +8`）
  只进 job 名 `test (<label>)`，报出这条 lane 最重的项目 + 还有几个 —— `test (t1)` 在 PR 的
  checks 列表里等于没说，红了得点进去才知道是哪个包。两者的映射打进 `setup` 的 job summary。
- **为什么不在 workflow 里写死项目名**：写死的清单会在新增包时静默漏测。这里从
  Nx 项目图或增量任务列表分桶，权重表里没有的新包按 60s 估算并**打印告警**。
- **改它要同步改什么**：`WEIGHTS` 只取 CI `Test` step 内未命中缓存的测试任务实测秒数，剔除
  build / typecheck 等前置任务，同项目的 `test-node` / `test-env` 合并计算。它只影响分桶是否均衡，
  不影响正确性；跑一轮 CI 后把偏差大的值补回来即可，**别拿本地耗时填**。
  `LANE_COUNT` 受 GitHub 免费额度的 20 并发 job 约束。
- **分片（`SHARD_PROJECTS`）**：登记的项目不进常规装箱，按 vitest `--shard=<i>/<n>` 拆成 n 条独占 lane
  （`lane` 为 `<项目>-<i>`，`shard` 字段非空）。它们的覆盖率 artifact 叫 `coverage-shard-<lane>`，
  coverage job 用 `merge-vitest-reports.mjs --inputs=…` 合并回 `coverage/packages/<pkg>/` 再交给门禁。
  新增分片项目时这条链路不用改；但项目的 vitest 配置必须带 `scripts/coverage-atomic-reporter.mjs`（写 final / summary）与 junit 输出。
- **当前瓶颈**（main run `47496181842` / 全量 run `47485484393` 均值）：PGlite 约 996s（6 轮 main 在 714~1200s 之间波动），
  单独决定 test 阶段墙钟，因此拆成两片（各约 500s）。其余项目合计约 2800s，四条常规 lane 各约 700s。
  `website` / `benchmarks` 等轻项目同样必须登记：缺项会按 60s 估成重任务，挤歪装箱。

### `ci/plan-test-lanes.spec.mjs`

- **触发**：`node --test scripts/ci/plan-test-lanes.spec.mjs`。
- **做什么**：Node 自带 test runner，覆盖「不丢不重」「Supabase 项目独立成 lane」
  「重任务被拆散」「同输入同输出（matrix 必须可复现）」「输入顺序无关」「lane 名唯一」
  「未登记权重的新包照常调度且必须告警」「`label` 报出最重项目 +N 且唯一」「分片项目拆成独占 lane、带 `shard`」。
- **何时手动跑**：改了装箱算法、lane 数、Supabase 项目清单或 lane 展示名。

### `ci/plan-e2e-jobs.mjs`

- **触发**：`.github/workflows/ci-template.yml` 的 `setup` job；本地调试用
  `node scripts/ci/plan-e2e-jobs.mjs --local=a-e2e,b-e2e --remote=c-e2e --desktop=true|false`。
- **做什么**：把本次 affected 的 `e2e` / `e2e-remote` 任务分到 CI job。`E2E_GROUPS` 里登记的短任务合进
  同一个 job、`--parallel=1` 串行跑；没登记的任务（angular / react / vue 这类重任务、新增的 e2e 应用）各自独占。
  `dev-rx-electron-e2e` 永远独占（workflow 里的 SUID 沙箱步骤按单项目写死），`--desktop=false` 时跳过。
- 仅修改用户端 `apps/storefront/src/` 或 `e2e/{storefront,fullflow}/` 中的 `.spec.ts` 时，若 Nx 选中了 Admin 全栈任务，`--admin-scope=storefront` 保留用户端中英文 5 片和三端全流程 3 片。三端仍逐步比对。共享辅助文件、夹具、SQL 及混合变更保留全部 29 片。
- **为什么要分组**：GitHub 免费计划同时最多 20 个 Linux job。一个任务一个 job 时一轮 CI 有 30 多个 job，
  单个 PR 就会自己排队；一半 e2e 只跑 1~4 分钟，却各付约 1 分钟的 checkout + install。
- **改它要同步改什么**：分组依据是脚本头注释里的实测耗时；某组合计超过最慢 test lane（约 20 分钟）时拆开，
  否则会拉长关键路径。
- **自有 Mac**：`--mac-pools` 取仓库变量 `MAC_E2E_POOLS`，例如
  `[{"runner":["self-hosted","macOS","X64"],"docker":true,"jobs":1},{"runner":["self-hosted","macOS","ARM64"],"docker":false,"jobs":3}]`。
  有 Docker 的池领最长的管理台分片，没有 Docker 的池领 angular / vue / react 的 e2e，每个池最多领 `jobs` 个；其余照旧用 GitHub 托管机器。
  - 只有本仓库自己的 PR 会用，fork、Dependabot 与 main 都不用。
  - Mac 拉代码失败时，自己隔 2 分钟再试一次；再失败才判红。
  - 一台 Mac 可以装几个 runner：管理台分片按 runner 名字末尾的编号各用一组端口（`mac-2` 从 8346 起，没有编号的从 8306 起），
    所以同一台上的编号不能重复；演示应用的端口写死，同一个应用排队跑，最多等一小时。
  - Mac 离线或出错时：取消这一轮，再点 **Re-run failed jobs**，第二次运行全部用托管机器。
  - 停用：删掉变量 `MAC_E2E_POOLS`，不用改代码。

### 自有 Mac 跑桌面检查

托管的 macOS 机器常常分不到，`release-desktop.yml` 里 macOS 的三项（`electron-smoke`、`tauri-smoke`、`backup-cross-os`）
可以派给自有 Mac。仓库变量 `MAC_DESKTOP_RUNNER` 写要匹配的标签，例如 `["self-hosted","macOS","ARM64","desktop"]`。

- 只有本仓库自己的 PR 会用。fork、Dependabot、发布和手动触发都用托管机器，**Re-run failed jobs** 也是。
- 机器要满足：Apple 芯片；装了 Xcode 命令行工具（`xcode-select -p` 有输出）；测试服务在登录后的桌面会话里运行，因为用例要打开真实窗口。
  Rust 和 Electron 由检查自己下载，放在 runner 的工具目录里，不动机器上已有的。
- 满足条件的机器，在 GitHub 的 runner 设置里加上 `desktop` 标签。一台机器装了几个 runner 时只给其中一个加，窗口就不会互相挡住。
- 跑的时候会弹出应用窗口。机器上正开着 `dev-rx-tauri` 的开发服务器（1420 端口）时，调试窗口那一项会失败。
- 没有带这个标签的机器在线时，任务会一直等：取消这一轮，再点 **Re-run failed jobs**。
- 停用：删掉变量 `MAC_DESKTOP_RUNNER`，不用改代码。

### `ci/plan-e2e-jobs.spec.mjs`

- **触发**：`node --test scripts/ci/plan-e2e-jobs.spec.mjs`。
- **做什么**：覆盖「每个 (项目, target) 恰好一个 job」「组内只剩一个时退化成单独 job」「Electron 独占与桌面过滤」
  「同输入同输出」「key 文件名安全」「`--desktop` 只收 true / false」「自有 Mac 只改派机器、不增减 job」。
- **何时手动跑**：改了分组表、label 规则或 CLI 参数。

### `ci/flaky-tests.mjs` 与 `ci/flaky-reporter.mjs`

- **触发**：`.github/workflows/ci-template.yml` 的 `e2e` job（每个任务一份）与 `gate` job（整轮一处）。
- **做什么**：在运行摘要里列出靠重试才通过的 e2e 用例：文件与行号、哪一端、第几次通过、前几次失败的第一行。
  只是列出来，不改重试次数，也不影响红绿；脚本自己出错或报告没上传时写明「没有报告」。
- **看哪里**：运行页面的 `gate` 摘要，每轮都有一句；单个任务只在有内容时才写（一轮 30 多个 e2e 任务，全写会把汇总淹没）。
- **重试只有一层**：Playwright 的 `retries: 2`。`Run E2E` 只跑一遍，失败就判红，不再整组重跑。
  报告仍放在 `round-1/` 下；脚本认得多遍，有多遍时次数跨遍累计。
- **为什么不写进 `playwright.config.ts`**：`@nx/playwright/plugin` 会把配置里报告的输出路径记进任务的 outputs，
  而这里的路径由 CI 在运行时给出，不该影响任务的缓存。`PW_TEST_REPORTER` 没有写进 Playwright 的文档，
  由 `flaky-reporter.spec.mjs` 真跑一遍钉住，升级后失效会红在那里。
- **脱敏**：仓库是公开的。报告器落盘之前就只留第一行、盖住口令、令牌、连接串与网址查询串，再截到 160 字。

### `ci/template-root-files.mjs`

管理台模板（`rx-admin-template/`）要搬到自己的仓库，模板目录之外的每个文件到时去哪里，都登记在这里。
报错里写着要加哪一行：多半和模板无关，加到 `notCarried`；模板用得到的另有两处，照报错里的说明选。

- 新增了会报的：仓库根、`scripts/`、`scripts/ci/`、`.github/`、`patches/`、`tools/`。
- 新增了不会报的：登记成一整个目录、或者结尾是 `*` 的。`scripts/audit/`、`.github/workflows/`、`.github/actions/` 都是整个登记的，
  给模板的 CI 加在这三处的文件，要自己登记到 `writtenLater`。

### `ci/probe-nx-cloud.mjs`

- **触发**：**当前 CI 不调用**（2026-09-03 起 Nx Cloud 全线关停，见下）。本地调试用
  `node scripts/ci/probe-nx-cloud.mjs [--nx-cloud-id=<id>] [--api-url=<url>]`。
- **做什么**：`GET {apiUrl}/nx-cloud/ping`，带 `Nx-Cloud-Id` 头，超时 8s。stdout 只写 `true`/`false`
  （即 `NX_NO_CLOUD`），理由走 stderr。默认从 cwd 的 `nx.json` 读 `nxCloudId`。
- **分类（fail-closed）**：2xx → 开云（stdout `false`）；正文含 `exceeding the FREE plan` /
  `organization has been disabled`、401 无凭据 / 无效 id、超时 / 5xx / 网络 / 缺 id / 意外响应 → 关云（stdout `true`）。
- **为什么下线**：探测只发 `Nx-Cloud-Id`、不带 access token，而实跑时
  `process.env.NX_CLOUD_ACCESS_TOKEN` 优先级高于 `nxCloudId`。组织级 secret
  `NX_CLOUD_ACCESS_TOKEN` 指向已不存在的 workspace 时，ping 照样 200 → 探测判「可用」→
  下游 job 开云 → 握手 401「Workspace is unable to be authorized」，全线红
  （run 33596248787）。**探测用的凭据和实跑用的凭据不是同一个**，这是这套 fail-closed 的洞。
- **workflow 怎么吃**：setup 的 `Probe Nx Cloud` 步骤把 `outputs.nx_no_cloud` 钉死成 `true`；
  lint / build / test / test-browser / acceptance / e2e / rust / extras / benchmark 九个 job
  用 job 级 `env.NX_NO_CLOUD` 读它。workflow 默认也是 `true`，忘加覆盖的新 job 继续关云。
- **复开前置**：① 换掉坏 token（新 CI token 设成仓库级 secret 以覆盖组织级）；
  ② 让本脚本连 token 一起验，而不是只 ping id；③ setup 换回调用本脚本。
- **何时手动跑**：准备复开云，想先看 ping 侧是否可用。

### `ci/probe-nx-cloud.spec.mjs`

- **触发**：`node --test scripts/ci/probe-nx-cloud.spec.mjs`；`pnpm test-scripts` 会自动捡到。
- **做什么**：Node 自带 test runner，覆盖 2xx 开云、FREE plan / 无凭据 / 无效 id 关云、
  超时 / 5xx / 网络 fail-closed、缺 `nxCloudId` 不发请求、CLI stdout 契约、不可达 apiUrl 进程仍退出 0。
- **何时手动跑**：改了分类规则、CLI flag 或 stdout/stderr 约定。

---

## 9. API 表面

### `audit/api-surface.mjs`

- **触发**：
  - `pnpm audit:api-surface`（默认 `--check`，PR 必跑）；
  - `pnpm audit:api-surface:update`（更新 `requirements/api-baseline/*.json`）。
- **做什么**：
  1. 遍历 `packages/`，跳过 `private === true` 或没有 `src/index.ts` 的包（默认排除 `rx-test`）；
  2. 对每个包展开**入口清单**：主入口固定取 `src/index.ts`，每个 `exports` 子路径从
     `package.json` › `exports` › `@aiao/source` 读源入口（见下方「子路径入口」）；
  3. 用 TypeScript 编译器解析每个入口的真实可见导出（展开 `export *` / re-export），得到 `{ name, kind: 'type' | 'value' | 'both' }[]`；
  4. 对比 `requirements/api-baseline/<pkg>.json`，格式为
     `{ entries: { ".": [...], "./testing": [...] } }` —— 每个入口一条：
     - **入口消失 / symbol removed / kind changed** → 退出码非 0，PR 必须附带迁移说明；
     - **仅新增入口或新增 symbol** → **退出码同样非 0**（🟡 基线漂移），提示跑 `:update` 落基线。
       与上一条的区别只在于「要不要写迁移说明」，不在于「拦不拦」——新导出一旦合进去就是公开
       承诺，让它无声通过等于把 API 表面的变更记录交给记性；
     - **完全一致** → 通过。
  5. 跨包 import 用 `tsconfig.base.json` 的 `paths` 解析，不依赖 `node_modules`，本地与 CI 结果一致。
- **子路径入口**（US-601）：入口 → 源文件的**唯一真相源**是 `@aiao/source` 条件，扫描器不读 tsconfig paths 来猜。
  - 子路径缺该条件、或条件指向的文件不存在 → `--check` 与 `--update` **两种模式都硬失败**，
    不降级为「零导出」。原因是：静默跳过会让「整个入口被删」显示成「表面无变化」，
    而 `--update` 带着解析不了的入口写基线，等于把一个公开入口从快照里悄悄抹掉。
  - 唯一豁免是 `ASSET_SUBPATHS`：二进制 / CJS 文件没有导出表面可扫，内容交由供应链审计守护。
    白名单**双向核对**——登记了包里已不存在的入口、或登记的包已退出扫描范围，同样红。
    **当前为空**：原先唯一的使用者 `rx-adapter-miniprogram` 的两个 `./assets/*` 已随 glue + wasm
    改用 `@subframe7536/sqlite-wasm` 而撤销，机制保留给将来真需要发二进制子路径的包。
  - 入口清单的解析逻辑在 `audit/subpath-inventory.mjs`，由 `subpath-inventory.spec.mjs` 固定。
- **何时手动跑**：新增/删除/重命名一个公开导出、调整类型/值性质（type-only ↔ value）、
  给包加一个子路径 `exports`（记得同时补 `@aiao/source`）、合并 PR 前最后一次本地校验。

### `audit/package-api-docs.mjs`

- **触发**：被 `rx-plugin-storage` / `rx-adapter-electron` / `rx-adapter-tauri` / `rx-adapter-encrypted` / `rx-adapter-sqlite` / `rx-adapter-sqliteai` 的 `build` target 串在 `vite build` 之后（共 6 个包；electron 与 tauri 是 US-207 E2/E3 从原 `rxdb-adapter-desktop` 拆出来的，各自独立跑一遍）。adapter 侧保持根导出检查；storage 使用 `node ../../scripts/audit/package-api-docs.mjs . --members` 开启成员门禁。
- **做什么**：
  1. 取目标包根目录作为 CLI 第一个参数（默认 `.`），从 `src/index.ts` 起 TypeScript program；
  2. 用 `checker.getExportsOfModule()` 拿到入口的全部可见 symbol，过滤出**声明就在本包源码里**的那些（避免将 `Type` 节点归到 `@types/*`/`node_modules/*` 而误判）；
  3. 默认继续检查根 symbol 的 TSDoc；传 `--members` 后，额外递归检查本包公开 class / interface / type alias 的直接公开成员和内联 object type；
  4. 成员必须有自己的 TSDoc，不能借用容器注释；输出使用 `Root.member.nestedMember` 完整路径；
  5. 只读声明 AST，不展开 `extends`，并跳过 `private` / `protected` / `#private`，因此不会把外部依赖的继承成员算进本包；
  6. 任一缺失都以非零状态退出。`package-api-docs.spec.mjs` 的故意缺成员 fixture 固定验证失败路径，pass fixture 固定验证私有成员和外部基类不会误报。
- **何时手动跑**：新增 / 重命名 export 后忘了写 TSDoc；storage 新增公开 option / method / field 后运行 `node scripts/audit/package-api-docs.mjs packages/rx-plugin-storage --members`；改扫描规则后运行 `node --test scripts/audit/package-api-docs.spec.mjs`。

### `audit/package-runtime-conditions.mjs`

- **触发**：`pnpm audit:conditions`；CI 在 `ci-template.yml` 的 `setup` job 里作为**阻塞门禁**跑。
  （脚本名不能占用 `audit` —— `pnpm audit` 是 pnpm 的内置漏洞扫描命令，会把同名 npm script 遮蔽掉。）
- **做什么**：遍历 `packages/*/package.json` 的 `exports`，找出指向 `.ts` 等**非可执行**文件的
  condition。这类 condition 在 workspace 里靠 tsconfig paths 能解析，装进用户项目后就是死链。
- **白名单**：`BUILD_TIME_CONDITIONS = { types, @aiao/source }`。
  `@aiao/source` 从来不由 Node 在运行时解析——它只被三处构建期消费方读取：
  `tsconfig.base.json` 的 `customConditions`、`audit/api-surface.mjs`、各 vite config 的
  `resolve.conditions`。所以它指向 `.ts` 是**设计如此**，与 `types` 指向 `.d.ts` 同性质。
  US-601 之后它还是**必填**的：子路径入口少了它，`audit/api-surface` 直接红（那边解释了为什么不能静默跳过）。
  豁免按 **condition 名**判定，不是按包或路径：同一个 `exports` 里若有
  `default: './src/x.ts'`，照样报错。`package-runtime-conditions.spec.mjs` 固定住了这条边界。
- **何时手动跑**：给某个包加/改 `exports`（尤其是新增自定义 condition）之后。

### `audit/requirements-consistency.mjs`

- **触发**：`pnpm audit:requirements`（默认 `--check`，CI `setup` job 每个 PR 跑）；`pnpm audit:requirements:update`
  改完 story 后回写派生数字与生成段落。
- **做什么**：以 `requirements/stories/*/US-*.md` 的 YAML `status` 为唯一真相源，校验
  1. story frontmatter 齐全、`status` 在五态内、`epic` 指向存在的 epic；
  2. `status-overview.md` 的汇总表、「进行中 / 待评审（N 条）」标题、按 Epic 索引里每条 story 的状态符号；
  3. epic `status` 与归属故事一致（Done 不持有 In Progress / Backlog；Backlog 不持有已开工）；
  4. `README.md` 的「N/M 已交付」；
  5. `requirements/**/*.md` 相对链接可解析、`#L<n>` 锚点不超过文件行数。
     CONVENTIONS 禁止进正文的过程叙述词（`已于 X 日`、删除线、`落地偏差`……）只告警；
  6. 生成段落没有过期：`status-overview.md` 的进行中 / 待评审 / 阻塞三节与按 Epic 索引、`requirements/README.md` 的 Epic 清单；
  7. AC 表的状态格都以 ✅ / ⚠️ / ⬜ 开头；全部需求根（根目录与各应用、各产品的 `requirements/`）下的表格行
     都长在表格里（行前多一个空行就会掉出表格）；
  8. 全部需求根（根目录与各应用、各产品的 `requirements/`）下，故事验收证据区里的日期与裸测试计数只减不增，
     存量按故事编号记在 `audit/requirements-evidence-baseline.json`，新故事必须为零。
     第 6 条只生成根 `requirements/` 的视图，应用与产品目录的派生视图仍由各自的门禁核对。
- **`--update` 回写派生内容**：数字、上面第 6 条的生成段落，并把第 8 条的基线收紧到现状（只降不升）。
  epic status、死链、表格与证据区的新增是判断不是派生，必须手改。
- **`--rebaseline-evidence`**：按现状重建证据区基线，是唯一能上调基线的入口；只在引入门禁或批量导入存量故事时用。

## 10. AI 代码评审

### `ai-review/ai-review.mjs`

- **触发**：执行 [ai-code-review skill](../.agents/skills/ai-code-review/SKILL.md) 时由 AI 会话调用，人也可以直接跑来看进度；不在 CI 里跑。
- **做什么**：评审的确定性部分，输出都是 JSON：
  - `snapshot [--rev <ref>] [--worktree]`：冻结快照，工作区视图用临时 index 捕获树，真实 index 不动；
  - `projects` / `affected`：按快照里的 `project.json` 列出项目与记录目录名，以及相对默认分支改到的项目；
  - `status` / `cover`：必审单元与覆盖登记。覆盖按内容寻址（评审标准摘要 + range + 路径 + 两侧 blob），上下文变了或引用的记录不见了就失效；
  - `new-id` / `find-issue`：生成 `RV-` / `EV-` 加 UUIDv7 的 ID，按完整 ID 或前缀找记录。
- **状态**：只追加写进 `<git common dir>/ai-review/v1/coverage.jsonl`，同一仓库的所有 worktree 共享，不提交。
- **测试**：`ai-review.spec.mjs` 在临时仓库里覆盖快照、归属、失效规则、range=branch（含整个删掉与改名的项目）、日志半行封存与并发登记、`--since` 时刻比较与 CLI。

## 11. 内部依赖（不可直接执行）

这些不是工具脚本，而是被其他脚本 `import` 的小工具。

### `runner.mjs`

- **做什么**：`run(command, args, collect?, extra?)` 包装 `child_process.spawn`，统一 `stdio: 'inherit'`、非零退出码打印红字并 `reject(Error)`。`collect=true` 时把 stdout 拼成字符串 resolve 出去。`extra.env` 与 `process.env` 合并。
- **调用方**：`check-workspace.mjs` 等需要跨进程串行的脚本。

### `workspace.mjs`

- **做什么**：导出 3 个共享常量：
  - `NPM_SCOPE = 'aiao'`；
  - `NEED_BUILDS = ['rx-test']`（`check-workspace` 在 install 后预构建哪些库）；
  - `NEED_CHECK_COMMIT_BRANCH_NAMES = []`（`commit-lint` 本地钩子在哪些分支强制校验，按分支名精确匹配、不支持通配符；当前为空）。
- **调用方**：`check-workspace.mjs`、`commit-lint.mjs` 等需要跨文件共享配置的脚本。

---

## 12. 通用调用约定

- 所有脚本统一用 **Node ESM**（`import ... from`，无构建产物），最低 Node 26（由 `preinstall.mjs` 强制）；
- 工作目录默认是仓库根（用 `process.cwd()` 或 `import.meta.dirname` 解析相对路径），所以从根目录直接 `node scripts/<x>.mjs` 即可；
- 错误约定：
  - **硬失败（阻断 PR）**：`audit/wa-sqlite-integrity` 锁漂移、`check-doc-code` import 无效、`check-externals` 漏配、`check-migration-release-gate` 字段错、`audit/coverage-check` 低于阈值、`audit/api-surface` 入口消失 / removed / kind changed / **仅新增（基线漂移）** / 子路径缺 `@aiao/source`、`audit/package-api-docs` 缺 TSDoc；
  - **软警告**（仅打印）：`audit/coverage-check` 低于历史 baseline；
  - **覆盖率基线更新**总是覆写（含下降），无需显式 `--force`，防止漏声明的「基线外降」被悄悄吞掉；
- 没在 `package.json` 注册为 npm script 的脚本（`check-doc-code`、`check-externals`、`git-stats*`）通常是临时排查用，懒得加命令。

---

## 13. 给新成员的一段话

如果你只是想 **跑起来**仓库，路径只有一条：

```sh
pnpm install          # 触发 preinstall（wa-sqlite integrity + 版本校验）+ check-workspace
pnpm test-packages    # 跑 packages/* 的 lint/typecheck/test/test-memory/test-browser/build/e2e，不含不发布的 rx-collaboration（CI 单独分配）
```

如果你想 **提交**，按 `pnpm commit` 走 czg 交互式流程，husky 的 `commit-msg` / `pre-push` 会调 `commit-lint.mjs`，但只在 `NEED_CHECK_COMMIT_BRANCH_NAMES` 列出的分支上校验（当前为空）；落 main 的文案由 CI 校验 PR 标题。

如果你要 **发版**，按顺序跑：

```sh
pnpm audit:coverage         # 先看 90/80 硬门槛过没过
pnpm audit:api-surface      # 再看导出表面有没有未声明变化
pnpm check-migration-release-gate   # 若动的是 bridge / migration manifest
pnpm audit:conditions       # packages/ 的 exports conditions 静态审计
pnpm audit:wa-sqlite        # 怀疑 wa-sqlite 供应链完整性时定位
```

如果你想 **留档或排查** 一次失败的全量跑：

```sh
pnpm test-all:log           # 写一份结构化报告到 ./logs/test-all/<时间戳>.log
pnpm coverage:serve         # 跑完覆盖率后浏览器开 :8765 看 Istanbul 报告
node scripts/git-stats.mjs  # 月度统计 / 年度对外材料
```

剩下的脚本按需翻本文件，不要凭印象 grep。
