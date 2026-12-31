---
id: US-603
title: 手工发布入口的提交与校验结果一致性
status: Done
priority: Medium
epic: epic-007-public-api-gates
created: 2026-10-28
updated: 2026-12-31
tags: [tooling, release, preflight]
---

# 用户故事：手工发布入口的提交与校验结果一致性

## 作为/我想要/以便

**作为** 手工执行发布的维护者
**我想要** 仓库支持的发布入口确认校验结果属于当前待发布提交和产物
**以便** 不把未经校验的改动或与清单不符的系统迁移发布出去

## 症状

`0.0.28` 的产物将系统 schema 从 3 抬到 7，发布清单仍声明 `normal` 且升级位为 false；
当前清单门禁已阻止新候选重复这一错误，但手工发布入口尚未绑定 `pnpm test-all` 的通过结果。
依据与下一次发布基线见 [release-plan](../../release-plan.md)。

## 范围边界

### In Scope

- 仓库支持的发布入口：根 `package.json` 的 `publish` 与 `publish:sequential`
- 发布前检查当前提交、工作区状态、版本和清单，以及全包校验和发布产物的通过结果
- 约束已构建/打包产物与通过校验的提交一致；选择运行校验还是读取证据由实现计划决定
- 保留手工发布和 owner 决定发布时间的流程，不引入自动发布 workflow（之后由 [US-607](US-607-publish-from-github-actions.md) 引入，这个入口留给本地 Verdaccio、含新包的版本与紧急情况）

### Out of Scope

- 阻止维护者绕过仓库入口直接调用 npm registry API 或 `npm publish`
- 重新实现现有迁移清单、API 基线、包组合门禁或改变它们的规则
- 自动选择发布版本、推 tag、发布 npm 包或修改分支保护

## 验收标准

| #   | 前置条件                                    | 操作                                   | 预期结果                                               | 状态 |
| --- | ------------------------------------------- | -------------------------------------- | ------------------------------------------------------ | ---- |
| 1   | 当前提交没有通过全量校验                    | 使用任一受支持发布入口                 | 发出任何 registry 写入之前拒绝发布，指出缺失/失败校验  | ✅   |
| 2   | 提交 A 通过校验，之后改动工作区或切到提交 B | 使用受支持发布入口                     | 不复用 A 的证据，要求验证当前待发布内容                | ✅   |
| 3   | 当前提交通过校验，但版本/迁移清单不符       | 使用受支持发布入口                     | 现有对应门禁失败即停止，不能继续发包                   | ✅   |
| 4   | 产物构建或打包之后又修改源码                | 使用受支持发布入口                     | 拒绝过期产物，或从已验证内容重新构建打包               | ✅   |
| 5   | 当前提交、校验、版本清单与产物全部一致      | 使用受支持发布入口的可控 registry 替身 | 允许执行发布步骤，两条入口遵守同一前置规则             | ✅   |
| 6   | 阅读发布文档                                | 对照支持范围                           | 明确手工入口及绕过路径边界，不宣称能约束仓库外发布命令 | ✅   |

## 实现文件

- `package.json` — `publish` 与 `publish:sequential`，指向同一个脚本
- `scripts/publish-sequential.mjs` — 发布流程；`scripts/publish-diagnosis.mjs` — 失败原因判断
- `scripts/` — 前置校验与回归用例，具体落点由计划确定

## 当前实现

- `scripts/release-preflight.mjs` 要求工作区干净，依次跑迁移发布清单门禁、包组合门禁、跳过 Nx 缓存的全量包构建与 `pnpm test-packages`，任一步失败即停；
  两道清单门禁不读构建产物，排在最前，Nx 命令一律内联失败输出。门禁命令一律带 `CI=true`，用例上限与 CI 同一口径；发布命令不带，网页 2FA 照常交互。门禁跑完后复核提交、工作区、版本、发布项目配置与产物摘要都没有变化。
- 两道清单门禁之后、构建之前还有一道使用方检查，归 [US-606](US-606-downstream-verified-before-release.md)。
- 根 `publish` 与 `publish:sequential` 是同一个脚本，发布前先过前置，每个包发布前再比对一次。dry-run 只列出要发与已发的包、不写 registry，跳过耗时门禁；真实发布入口没有绕过开关。
  2026-12-28 起 `publish` 不再走 `nx release publish`：它非交互地发包，账号开了 2FA 就一定失败（0.0.32 发布时实际遇到）。
- 失败时说明原因、下一步与没发的包，并记在 `tmp/publish/`；发完等 registry 能查到每个包才报完成。查 registry 出错会停下，不当成没发布过。
- `publish:sequential` 发到 npm 官方 registry 时，在前置之前先用 `pnpm whoami` 确认登录，再确认是交互终端（2FA 要用），不满足即停；别的 registry 不查，本地 Verdaccio 允许匿名发布但 `whoami` 回 401。回归见 `scripts/publish-sequential.spec.mjs`。
- 本地 registry（`.verdaccio/config.yml`）的 `@aiao/*` 只从本地存储提供、不代理到 npm：代理时 npm 上已有的版本会被两条入口判为已发布而跳过，退出码为 0 却一个包没发。
- `scripts/release-preflight.spec.mjs` 覆盖门禁顺序、门禁带 `CI=true`、失败短路、脏工作区、输入漂移、入口接线与本地 registry 的作用域配置；`scripts/publish-sequential.spec.mjs` 用替身 pnpm 与模拟 registry 跑完整发布流程，`scripts/publish-diagnosis.spec.mjs` 覆盖原因判断。

## 验收证据

替身 registry 的搭法（AC#1～#5 共用）：

- 在独立 worktree（`git worktree add`）里装依赖（Node 26），验收用的临时提交都落在这棵树上，不碰工作分支。
- 用仓库的配置直接起 Verdaccio：`node_modules/.bin/verdaccio --config .verdaccio/config.yml --listen 4874`。不用 `nx local-registry`：它运行期间会改写全局的 npm / pnpm / yarn registry 配置。
  `curl http://localhost:4874/@aiao%2frx` 回 404 说明 `@aiao/*` 没有代理到 npm。
- 入口命令的 npm 用户配置换成只含 `//localhost:4874/:_authToken=<任意值>` 的临时文件（`NPM_CONFIG_USERCONFIG`），并去掉 `NODE_AUTH_TOKEN`：真实 npm 令牌不进进程。
- 结果只认存储目录 `tmp/local-registry/storage/@aiao/` 里的包与 tarball 内容，不认退出码。

逐条：

- **AC#1**：提交一条故意失败的 `utils` 单测，`pnpm run publish -- --registry=http://localhost:4874` 与 `pnpm publish:sequential --registry=http://localhost:4874` 都停在全量包校验，
  报「全量包校验失败（exit 1），已停止发布」并内联失败用例；存储里没有任何 `@aiao/*` 包。
- **AC#2**：工作区有未跟踪文件时两条入口都报「发布前工作区必须干净」并列出该文件；提交 A 跑通 `pnpm run release:preflight` 后切到在 A 上加了失败单测的提交 B，
  前置重新构建、重新校验，停在全量包校验，不沿用 A 的结果。校验期间输入变化的回归见 `scripts/release-preflight.spec.mjs`「发布校验期间提交、清单或版本变化都会失效」「校验完成后输入变化会阻止继续发布」。
- **AC#3**：把 `requirements/migration-release.json` 的 `release.version` 改成与 `packages/rx/package.json` 不符并提交，两条入口都停在迁移发布清单，
  内联 `release.version … does not match packages/rx/package.json version …`，构建与全量校验都不跑。
- **AC#4**：先构建，再往每个包的发布产物根目录（`packages/*/dist`，Angular 包是 `dist/packages/*`）放一个多余文件，并提交一处会进 `.d.ts` 的源码注释改动；
  `pnpm run release:preflight` 跳过 Nx 缓存重建全部发布包后，多余文件全部消失，新注释出现在重建的 `.d.ts` 里，发布前比对的产物摘要按重建后的产物计算。
- **AC#5**：在通过前置的提交上 `CI=true pnpm run publish -- --registry=http://localhost:4874` 与
  `CI=true pnpm publish:sequential --registry=http://localhost:4874` 各发一轮（两轮之间重启替身、清空存储；`CI=true` 让 Nx 用流式输出、各包用 CI 的用例上限，
  与 CI 跑全量包校验同一口径），两条入口都先跑完前置（清单门禁、跳过缓存的全量构建与 `pnpm test-packages`）才发包。
  存储里 73 个公开包都在、版本都是当前版本、没有多出来的包；`rx-adapter-http` 发布包里重建的 `dist/config.d.ts` 带着最新提交加的源码标记；
  逐个列 tarball 内容，除 `rx-plugin-storage` 的 `testing` 入口引用的夹具声明外，没有用例、`__tests__`、构建信息或本机杂项文件。
  替身发包时查到并修正的两处：Verdaccio 默认 10mb 的请求体上限挡住约 50mb 的 `@aiao/rx-adapter-pglite`（`.verdaccio/config.yml` 的 `max_body_size` 放到 100mb）；
  `rx-client-generator` 与 `rx-plugin-working-tree` 的发布包带着没有任何声明引用的测试夹具 `.d.ts`（库构建与其余包一样排除 `__tests__`）。
- **AC#6**：[CONTRIBUTING.zh-CN.md「正式发布入口」](../../../CONTRIBUTING.zh-CN.md#正式发布入口)与 [CONTRIBUTING.md「Releasing」](../../../CONTRIBUTING.md#releasing)：
  发布入口与前置步骤、`--dry-run` 与 `--registry` 的作用、`pnpm publish-local` 不走前置，以及直接执行 `npm publish`、`pnpm -r publish` 或 `nx release publish` 会绕过前置、仓库拦不住。

运行记录见 [US-603-evidence.md](US-603-evidence.md)。

## References

- [epic-007](../../epics/epic-007-public-api-gates.md)
- [发布计划](../../release-plan.md)
