# US-603 受控 registry 替身验收记录

对应故事见 [US-603 手工发布入口的提交与校验结果一致性](US-603-manual-release-preflight.md)，搭法与复验步骤见故事的「验收证据」。

2026-12-18，基线提交 `8d76d743c`（发布前置先跑清单门禁并内联失败输出），在独立 worktree 上执行，Node 26.12.0、pnpm 12.16.1，
Verdaccio 用仓库的 `.verdaccio/config.yml` 起在 4874 端口，npm 用户配置只含替身令牌。每轮之后用存储目录核对，下列各轮存储里都没有任何 `@aiao/*` 包。

| AC  | 临时提交                                                | 入口                            | 结果                                                                                    |
| --- | ------------------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------- |
| 2   | 基线 + 未跟踪文件                                       | `publish`、`publish:sequential` | 两条入口都在零秒内报「发布前工作区必须干净」并列出该文件                                |
| 3   | 迁移清单 `release.version` 改成 `0.0.31`                | `publish`、`publish:sequential` | 约 1 秒停在迁移发布清单，内联 `release.version 0.0.31 does not match … 0.0.30`          |
| 1   | `utils` 的 `canBeNumber.spec.ts` 故意失败               | `publish`、`publish:sequential` | 跳过缓存重建 65 个包后，`pnpm test-packages` 在 `utils:test` 失败，入口报全量包校验失败 |
| 4   | 先构建；65 个产物根目录各放一个多余文件；源码注释加标记 | `release:preflight`             | 通过；多余文件剩 0 个，`rx-adapter-http` 重建的 `config.d.ts` 带新标记                  |
| 2   | 在上一行的提交之上再加一条故意失败的单测（提交 B）      | `release:preflight`             | 重新构建与校验，停在 `utils:test`，不沿用上一行的通过结果                               |

验收中发现并修正：两道清单门禁原先没有 `--output-style=static`，失败时终端只剩一行日志路径，看不到是哪条清单规则拦下了发布
（第一轮 AC#3 即如此），修正见提交 `8d76d743c`。

另核对 pnpm 12 的参数转发：`pnpm run publish -- --registry=<url>` 会把字面的 `--` 一起传给脚本，发布命令变成
`nx release publish -- --registry=<url>`；Nx 仍把 `--` 之后的 `--registry`、`--dry-run` 交给发布执行器
（在不可达的 registry 上以 dry-run 验证：目标地址与 dry-run 都生效），所以文档里的两种写法都对。
`pnpm publish:sequential -- --registry=<url>` 则报「未知参数：--」退出，不发包；该入口的参数直接写在脚本名后面。

## AC#5 两条入口的真实发包

2026-12-19，独立 worktree，Node 26、pnpm 12.16.1，Verdaccio 用仓库的 `.verdaccio/config.yml` 起在 4874（`@aiao/rx` 查询回 404，没有代理到 npm），
npm 用户配置只含替身令牌、去掉 `NODE_AUTH_TOKEN` / `NPM_TOKEN`；每轮在工作分支的提交上再加一条只改 `rx-adapter-http/src/config.ts` 注释的临时提交作源码标记。

| 入口                                           | 结果                                                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `CI=true pnpm run publish -- --registry=…`     | 前置全绿后 `nx release publish` 对 73 个项目全部成功；存储里 73 个公开包、版本都是 0.0.30、标记在重建的 `config.d.ts` 里 |
| `CI=true pnpm publish:sequential --registry=…` | 重启替身、清空存储后再跑：前置全绿，逐包发布「发布 73，跳过 0」；核对结果同上                                            |

达到这一步之前，前置几轮都停在全量包校验，各是一处负载下的假红（见对应提交）：看板三端绑定与 Electron 备份用例的固定上限、
42 个包没设上限沿用 Vitest 默认 5 秒、生成器 Vite 插件用例拆夹具与依赖预构建相撞、wa-sqlite 跨上下文挂起用例的前提不稳；
还有一处真问题：三端看板绑定在记下的板晚于首个快照出现时不再恢复它。发包阶段 Verdaccio 默认 10mb 的请求体上限以 413 挡住约 50mb 的
`@aiao/rx-adapter-pglite`，配置放到 100mb；核对 tarball 时发现两个包带着没被引用的测试夹具声明，库构建改为排除 `__tests__`。
