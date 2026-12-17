# rxdb → rx 重命名迁移方案

> 2026-12-04 立项 · 当前分支 `rx-version` · 2026-12-13 复核 · 2026-12-14 合入 main（v0.0.29 已用旧名发布，改名顺延到 0.0.30）· 本地验收与发布切换进行中
>
> 对外品牌为 AiaoRX，包名、Nx 项目名和域名采用 `rx` 前缀，公开 API 的 `RxDB` 前缀改为 `AiaoRx`。已落盘数据的兼容要求见 §3；落盘与跨进程标识符的改名与迁移单独成文，见 [落盘与跨进程标识符改名迁移方案](2026-12-13-rx-persisted-identifier-migration-plan.md)。

## 当前分支执行记录

- `rx-version` 对应 PR #267。包、应用、仓库配置和站点代码的改名已落地。合入 `origin/main` 的 `d66570586c` 后，BOM 四包和下游工作区也使用了新的 `@aiao/rx-plugin-bom*` 包名（BOM 现已移出本仓库，见下方 2026-12-14 合入记录）。
- 2026-12-13 补改名：原列为阶段 B/E 豁免的 `rxdb-admin-template` 产品根（Nx 项目 `rx-admin-template`、`-angular`、`-react`、`-vue`、`-fullstack-e2e`，包名 `@aiao/rx-admin-template-*` 与 `@rx-admin-template/collaboration`）、`apps/rx-devtools-extension`（含 e2e）和 `modules/rx-devtools-panel`（含 tsconfig 别名）已改名，不再豁免。
- 2026-12-13 第二轮（owner 拍板「全部改掉」）：公开 API 与类型的 `RxDB` 前缀改为 `AiaoRx`（`provideRxDB`→`provideAiaoRx`、`RxDBError`→`AiaoRxError`、`rxDBPluginHistory`→`aiaoRxPluginHistory`），实例属性与局部变量 `rxdb`→`rx`，文档正文的品牌词写 `AiaoRX`；Angular 选择器、`data-testid` 与 CSS 类的 `rxdb` 前缀改为 `rx`（`rx-angular` 等包的 ESLint 前缀规则同步，原 §8.1-5 待拍板项已落地）；aiao-media、aiao-desktop 产品内部带 `rxdb` 的文件名与局部变量（原 §8.5-26、27）已改；需求文档里的能力键 `rxdb:US-*` 改为 `rx:US-*`。公开名对照见站点迁移页「公开标识符改名」一节。
- 仍保留旧名的只有落盘或跨进程的标识符，以及上游 RxDB 引用和历史证据，按 §8.6 核查：系统表 `rxdb_*`、实体名 `RxDBChange` 等与命名空间 `rxdb`、`rxdb:` 与 `rxdb$` 键、备份清单键 `rxdb`、哈希域与变更编码魔数、DevTools 线标记 `$rxdb`、`__rxdb*` 全局、桌面 IPC 与注入键、`rxdb-admin.my-changes.*`、`rxdb-devtools-theme`、`rxdb-admin-schema-version` 等浏览器键、磁盘目录名、`rxdb_caller_grants` 迁移文件名。owner 已决定这些也要改名并写迁移，方案见 [落盘与跨进程标识符改名迁移方案](2026-12-13-rx-persisted-identifier-migration-plan.md)，评审通过前保持原值。
- `v0.0.28` 的系统 schema 和 change codec 为 7 和 1，候选源码为 10 和 1。迁移发布门禁按 Git 标签自己的包目录读取历史常量和协议文件，覆盖从 `@aiao/rxdb` 到 `@aiao/rx` 的桥接。
- npm registry 的 63 个候选新包都返回 404。`v0.0.28` 中有 46 个旧包对应新包，46 个指定旧版本的元数据均有 tarball shasum。GitHub 的仓库仍为 `aiao-io/aiao`。新旧站点首页均返回 200，线上迁移页和 301 仍待部署验收。
- `packages/` 的 69 份包清单里已无 `@aiao/rxdb` 前缀。BOM 打包报告按改名后的产物重生成，五个入口均通过体积预算。Admin 模板和 DevTools 的补改名见上一组记录。
- 本机通过 49 条迁移发布门禁测试、680 条脚本测试和 43 条 Tauri DevTools 原生冒烟。API 面与包组合审计通过。与 `origin/main` 对照的 11 组三框架、33 份公开 API 基线在常量名归一后相同。
- `website:build` 生成了中英文迁移页。英文 API 快照更新 228 页、新增 292 个文件，含 BOM 四包。`rx-plugin-bom:test` 单独复跑通过 1565 条。React 旧选择器断言修正后复验通过。中英文源码定位以对应 Git 树校验，站点脚本测试通过 108 条。全量门禁仍需完成。
- 2026-12-14 补上落盘迁移 P0：`requirements/persisted-identifiers.json` 登记 26 条高风险值，`pnpm audit:persisted-identifiers` 可审计全仓命中；备份写入改为 `rx`，恢复兼容旧 `rxdb` manifest 键和 `rxdb-backup` 格式名。2026-12-14 P1 落地：物理系统表（SQLite 家族、PGlite）、迁移表行名、密钥环、桌面与小程序目录与临时后缀、Tauri 命令、Supabase 参考 SQL 与升级脚本、产品库迁移都已改名并写了迁移，账本里 A / C 条目均为 `migrated`；冻结值与遗留见[迁移方案](2026-12-13-rx-persisted-identifier-migration-plan.md) §8。旧名闸门 `pnpm audit:legacy-names` 并入 CI setup。
- Graphify 已重建本地代码图 `graphify-out/graph.json`，含 141,825 个节点和 294,065 条边。本次生成未做社区聚类。
- 看板磁盘库升级用例同步 #269 的 30 秒超时配置后，通过 181 条核心测试。Angular 和 React 的外壳用例按实测收敛时间调整各自等待上限，三端看板测试串行通过。VS Code 按锁文件补齐 Chromium 后通过 48 条浏览器测试，Aiao Desktop 通过 82 组 Chromium 冒烟。
- PR #267 与主干 #269 的合并预演保存在本地 `codex/rx-version-main-sync`。预演已解决 8 个冲突，冻结锁文件安装通过。Angular、React、Vue demo 分别通过 555、412、349 条测试，Model Design 浏览器冒烟通过，Aiao Media 通过 97 条脚本测试和 997 条应用测试。
- 用 npm 旧版 `0.0.28` 产物建 PGlite 磁盘库，当前分支构建产物成功将水位从 7 升到 9。旧数据、升级后写入和新版本重开均已核对，旧版重开时报版本错误。预演条件与正式验收见 [发布计划](release-plan.md)。
- 发布按 [发布计划](release-plan.md) 执行。旧 bundle 隔离策略由 owner 确定并实际落地后，再随发版提交填写迁移声明，校验产物并发布 `0.0.30`。随后验收新包、打标签并废弃对应的旧包。
- 2026-12-14 合入 `origin/main`（#273、#289、#290 等）：
  - **版本顺延**：main 已用旧名发布 `v0.0.29`（`@aiao/rxdb*`，系统 schema 7→9，change codec 1，`oldBundlePolicy` 为 `force-update`、最低 `0.0.29`）。改名不再进 0.0.29，改名发布为 **0.0.30**：系统 schema 9→10（编号 10 不变，墓碑水位仍为 10），迁移声明的桥接改为 `v0.0.29`（schema 9）。0.0.28、0.0.29 客户端（只认到 7、9）都被墓碑按版本号拒绝。包清单版本号仍为已发布的 `0.0.29`，`RX_VERSION` 为 `'0.0.29'`；`rx_server_protocol()` 的 `release` 与对应断言改为 `'0.0.30'`。CHANGELOG 的 `Unreleased` 只记改名，`0.0.29` 一节为 main 已发布的内容。
  - **产品移出**：main 删除了 aiao-desktop、aiao-media、aiao-model-design、aiao-vscode、aiao-bom（含 `rxdb-plugin-bom` 四包与 `modules/bom-workspace`），它们迁到 aiao-io 下的独立仓库。本方案里这些产品的条目（§2 aiao-vscode 行、§4 阶段 B/E、§7 下游验收、§8.1-2、§8.2-8(a)、§8.3-19(c)、§8.5、§8.6-32 的 aiao-desktop 同步点）标为「已移出」，改名在各自仓库里做；上面几条执行记录里的 BOM、VS Code、Aiao Desktop、Model Design、Aiao Media 数字是当时的历史结果。
  - main 的新增内容（Admin 安装集、读策略、混合写、订单与用户端 `rx-admin-template/apps/storefront`、迁移 `202612130280`～`286`、PGlite 唯一约束错误归一）按 §2、§3 换成新名。新迁移里的分区列仍是 `rxdb_bucket`（平台两名都认），是否改用 `rx_bucket` 待定，见落盘方案 §8.6。
  - **仍开放**：0.0.30 的 `oldBundlePolicy` 声明（发版提交填写）；用真实 0.0.29 产物的升级演练（0.0.29 已打标签，2026-12-14 尚未发到 npm）；新旧包映射与待废弃旧包清单按 `v0.0.29` 重核（0.0.29 首发了 `@aiao/rxdb-admin*`、`-i18n*`、`-plugin-board*`、`-plugin-p2p` 等，§9 的 46 个是按 v0.0.28 数的）。

## 1. 实测结论（第 0 步已完成）

| 项                            | 实测结果                                                        | 结论                                     |
| ----------------------------- | --------------------------------------------------------------- | ---------------------------------------- |
| npm `rx`（非 scoped）         | 已被占：Reactive-Extensions `rx@4.1.0`                          | 非 scoped 名不可用，必须走 `@aiao/rx`    |
| npm `rxdb`（非 scoped）       | 已被占：上游 `rxdb@17.6.0`                                      | 同上                                     |
| npm `rx-angular`（非 scoped） | 已被占（1.1.3）                                                 | 与 RxAngular 社区项目邻接，scoped 下无碍 |
| npm `@aiao/rx`                | **空闲**                                                        | 核心包新名可用                           |
| npm `@aiao/rxdb`              | 现有发布 `0.0.28`                                               | 旧名，发版后打 deprecated                |
| GitHub `github.com/rx`        | 被占（另有账号）                                                | 不影响（仓库在 aiao-io org 下）          |
| GitHub `aiao-io/aiao`           | **404，空闲**                                                   | 仓库改名目标可用（见待拍板 #1）          |
| GitHub 现状                   | monorepo = `aiao-io/aiao`（git remote 确认）；`aiao-io/aiao` 空闲 | 已拍板：一并改名为 `aiao-io/aiao`          |

**规模**：`packages/` 65 个目录中 59 个带 `rxdb` 前缀；`apps/` 34 个项目中 32 个带 `rxdb` 前缀。**合计 91 个包/Nx 项目待评估**，另有 `aiao-vscode`、`aiao-vscode-e2e` 只改内部 imports。

文件级统计（git 索引，2026-12-04）：路径含 `rxdb` 的已跟踪文件 **10,163** 个（website 4,133 / packages 3,697 / apps 2,006 / requirements 192 / modules 96 / 其余约 40）——这些由目录 `git mv` 一次覆盖；路径不含但内容引用 `rxdb` 的另有 **1,407** 个（aiao-desktop 496 / website 444 / requirements 233 / scripts 70 / modules 42 / benchmarks 42 / .github 15 / 其余约 65）——这些需按白名单逐个替换 imports 与文案。内容含 `rxdb` 的已跟踪文件合计 9,600 个。

**口径修正（§8 审计）**：上述「目录 git mv 一次覆盖」对四类不成立——requirements/reviews/（133 个文件，34 个子目录需单独改名）、docker/sql（5 个文件名）、website/i18n/en/api 树（4,120 个路径文件，无再生成机制）、packages 内 rxdb 基名文件（约 41 个）；处置分别见 §8 条目 6/10/20/22。

## 2. 映射规则

发布包的 `rxdb` 前缀改为 `rx`，应用与内部模块的豁免列于下表。

| 家族       | 旧                                                                                                                                                          | 新                                     | 数量 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ---- |
| 核心       | `@aiao/rxdb`                                                                                                                                                | `@aiao/rx`                             | 1    |
| 适配器     | `@aiao/rxdb-adapter-*`（electron / encrypted / http / miniprogram / pglite / sqlite / sqlite-core / sqlite-wasm / sqliteai / supabase / tauri / wa-sqlite） | `@aiao/rx-adapter-*`                   | 12   |
| Admin      | `@aiao/rxdb-admin`（-angular / -react / -vue）                                                                                                              | `@aiao/rx-admin*`                      | 4    |
| 三框架绑定 | `@aiao/rxdb-angular` / `-react` / `-vue`                                                                                                                    | `@aiao/rx-angular` / `-react` / `-vue` | 3    |
| 工具       | `@aiao/rxdb-client-generator` / `-devtools` / `-taro` / `-test`                                                                                             | `@aiao/rx-*`                           | 4    |
| i18n       | `@aiao/rxdb-i18n`（-angular / -react / -vue）                                                                                                               | `@aiao/rx-i18n*`                       | 4    |
| Model      | `@aiao/rxdb-model`（-angular / -react / -vue）                                                                                                              | `@aiao/rx-model*`                      | 4    |
| 插件       | `@aiao/rxdb-plugin-*`（board×4 / graph / history / p2p / querycache / replay×4 / search×4 / storage / sync / tree×4 / working-tree×4 / workspace）          | `@aiao/rx-plugin-*`                    | 27   |

**不动**：`@aiao/code-editor*`（4）、`@aiao/orbit`（1）、`@aiao/utils`（1）。

apps/（nx 项目名与目录）：

| 家族          | 旧                                                                                                                                   | 新                                            | 数量 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- | ---- |
| 演示 app      | `dev-rxdb-*`（angular / board / electron / http / http-server / miniprogram 系 / p2p / react / supabase / tauri / vue，含全部 -e2e） | `dev-rx-*`                                    | 24   |
| Admin 模板    | `rxdb-admin-template*`（产品根、三框架、fullstack-e2e）                                                                              | `rx-admin-template*`（2026-12-13 补改名）     | 5    |
| DevTools 扩展 | `rxdb-devtools-extension`（-e2e）                                                                                                    | `rx-devtools-extension*`（2026-12-13 补改名） | 2    |
| 不动          | `aiao-vscode`、`aiao-vscode-e2e`（2026-12-14 已移出本仓库）                                                                          | 仅改内部 imports                              | 2    |

**内部模块**：`modules/rxdb-devtools-panel` 随扩展改为 `modules/rx-devtools-panel`，项目名和 tsconfig 别名同步为 `rx-devtools-panel`、`@modules/rx-devtools-panel`。

**API 不动**：Rx 前缀的类名、方法、导出保持原样——这是选 rx 的最大收益，否则换成任何其他名字都要面对"产品改名 + 全 API 改名"双重成本。

## 3. 替换方法（关键防坑）

1. **白名单脚本化替换，禁止裸全局 `s/rxdb/rx/`**。`rx` 是高频子串（`rxjs`、残留 `rxdb`、regex），裸替换误伤面大。做法：从目录列举生成 old→new 映射 → `git mv` 目录 → 对每个包按**最长名优先**（`rxdb-plugin-working-tree-angular` 先于 `rxdb`）逐条替换。
2. **替换边界**：只替换包名 / 导入路径 / nx 项目名 / 文档链接中的 `rxdb` 字面量；`RxDatabase` 等 API 标识符不替换（它们本来就是 Rx 开头）。**持久化标识符一律不改**（2026-12-13 起 owner 改为「也改，并写迁移」，方案见 [落盘与跨进程标识符改名迁移方案](2026-12-13-rx-persisted-identifier-migration-plan.md)，评审通过前仍保持原值）：`rxdb_migration` 系统表名、数据库名、storage 命名空间等写入磁盘的常量保持原值，否则存量库数据不可达、迁移记录被隐藏；它们列入验收 grep 的豁免清单（§7）。**全大写常量已拍板随品牌改**：`RXDB_*` → `RX_*`（词边界替换；env 契约名如 `RXDB_BACKUP_EXPORT_DIR` / `RXDB_BACKUP_IMPORT_DIR` 与 workflow↔spec 双侧同提交，见 §8-29a/32）；改前 grep 确认目标名无冲突。
3. **package.json 注意双 name 字段**：实测 `packages/rx-adapter-electron/package.json` 顶层是 `"name": "@aiao/…"`，第 66 行还有一个嵌套的 `"name": "rxdb-adapter-electron"`。替换脚本对 package.json 按"文件内所有 rxdb 字面量统一替换"处理，不要只改顶层。
4. **其余需覆盖的字段**：`homepage`（rxdb.aiao.io）、`bugs.url` / `repository.url`（aiao-io/aiao → aiao-io/aiao，已拍板）、`keywords`、`peerDependencies`、tsconfig `paths`、nx `project.json` 的 name 与 targets、根 `nx.json`（插件 exclude 的 `apps/dev-rxdb-*/**` 路径）、`.github/dependabot.yml` 目录、`scripts/commit-lint.mjs` / `scripts/commitizen.mjs` 的允许 scope 白名单、Electron appId（`com.aiao.dev-rxdb-electron`，electron-builder.json 与 .dir.json 两处）与 productName、Tauri identifier（`io.aiao.dev-rxdb-tauri`）与 productName、CI workflow 名、README 徽章。
5. **每步小提交 + 验证门禁**（见 §4），不做一次大提交。**改名全程单 PR（当前为 #267）**：族内小提交 + 门禁，不按分期拆 PR。
6. **A-1/A-2 实战补的规则类别**（阶段 A 门禁红逐类暴露，A-3～A-5 直接套用，见 §8.8 明细）：
   - **转义斜杠正则**：`git grep 'aiao/rxdb'` 匹配不到 `@aiao\/rxdb`（regex 字面量里的转义 `/`），族脚本须另跑 `s{\@aiao\\/$old(?![-\w])}{\@aiao\\/$new}g`；
   - **裸路径段**：`rxdb/src`、`rxdb/dist`、`../rxdb/` 相对引用（无 `packages/` 前缀）单独替换，`new URL('../../rxdb/src/...')` 这类多段相对路径也含 `../rxdb/` 子串；
   - **裸项目名**：workflow/脚本里的 `--projects=utils,rxdb,...`、`'rxdb',` 目录清单、`WEIGHTS`/`EXCLUDED`/`CORE` 集合键、`coverage-baseline.json` 嵌套键、`auditNaming({ pkg: 'rxdb' })` spec fixture、fixture 树目录名（`__fixtures__/package-graph/pass/packages/rxdb`）；
   - **spec 与 fixture 同步**：审计脚本自身的 spec（api-surface / package-skill / model-package-exports / package-graph / typecheck-task-order / english-examples / tree-adapter-dependencies / working-tree-suite-callsites / plan-test-lanes）与 requirements 文档里的 `api-baseline/rxdb*.json` 链接同提交更新；
   - **审计脚本模板串**：`release-consumers.mjs` 等用模板字符串生成 probe 的，`path.join(nodeModules, '@aiao', 'rxdb')` 这类分参 join 会被改名规则连坐（scope 变 `''`），改完 grep `'', 'rx` 复核；
   - **构建产物名内嵌旧名**：ng-packagr 声明文件名随 manifest 名变（`types/aiao-rxdb-model-angular.d.ts` → `aiao-rx-model-angular.d.ts`），typecheck paths 里要连文件名一起改；llms/知识生成测试的断言正则同理；
   - **包 README 兄弟链接**：`](../rx-xxx)` 目标包若已改名，typedoc 复制失败后链接原样进生成页 → zh-Hans 构建坏链；改名族 README 里对已改名目标的链接要同族改，未改名目标留到其族阶段；
   - **语义键豁免**：i18n `namespace: 'rxdb-model'`、`rxdb.entitySync` 门面标识符等运行时字符串不动（§8-27 待拍板）。

## 4. 分阶段执行

### 阶段 0：预备

- [x] 独立分支推进：`rx-rename` 分支与 worktree（基于 origin/main 21fb4dff4），走 PR 合并（main 受保护，必过 ci/gate）
- [x] 拍板收尾（2026-12-04）：#2 改名+迁移合并发布、#8 main 线推进、#9 按处置表执行；审计 29a 已拍：全大写 RXDB_* 随品牌改 RX_*
- [x] 基线（2026-12-04 完成，失败清单见下方基线失败清单）：`test-all` 是 affected 型（`--base=main`），改名前基线须用 `nx run-many -t lint typecheck test test-memory test-browser build audit-lazy-backend --all` 全量跑；e2e 留给 CI；已知旧失败单独留档，验收时对比
- [x] 上游已拍板冻结 merge、正式分线：阶段 0 做最后一次 origin/main 大同步，之后上游只按需 cherry-pick
- [x] 已实测盘点 7 支未合并 remote 分支（下方分支处置表）；执行窗口与 merge 顺序待拍板 #9 拍定
- [x] 已打基线 tag `rx-rename-base`（指向 21fb4dff4）并推送 origin，任何阶段可整体回退
- [x] 全仓盘点审计完成（2026-12-04，7 区并行 + 逐条裁定）：73 项裁定为真，31 条修正与 8 个盲区见 §8

**分支处置（实测清单 2026-12-04）**：改名合并进 main 后，所有未合并分支再合 main 都会撞上目录改名冲突，处置须提前定。squash-merge 已合 PR 的残留分支不在列（git 视角「未合并」，但内容已在 main 历史里）。实测 origin 未合并分支：

| 分支                               | behind\|ahead | 性质                                                    | 处置建议                                                                                                                                |
| ---------------------------------- | ------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `rx-rename-plan`                   | 0\|4          | 本方案 PR #254                                          | 改名开工前先合入 main                                                                                                                   |
| `012-web-desktop-product`          | 1\|325        | 产品线 PR #202（本机 worktree 另有 overlay 未提交工作） | 窗口期冻结；改名合 main 后 `git merge main` 一次解决冲突（aiao-desktop 自身不改名，冲突集中在共享 manifest / pnpm-lock / requirements） |
| `admin-template`                   | 1\|243        | 统一工作台实现（另一会话推进中）                        | 改名完成后 merge main（用户拍：先完成 main 的工作；admin-template 目录整体改名，后合冲突面最大）                                        |
| `claude/bom-related-work-77235b`   | 1\|200        | BOM 相关（疑似 PR #129 合并后遗留）                     | 先核实是否已被 PR #129 取代；是则归档删除，否则按 admin 同窗口处置                                                                      |
| `codex/aiao-media-incubation`      | 1\|339        | aiao-media 孵化                                         | 窗口期冻结；改名后 merge main（aiao-media 自身不改名，冲突集中在共享 manifest 与 pnpm-lock）                                            |
| `peng/003-media-capability-editor` | 3\|355        | media 能力编辑器                                        | 随 incubation 同窗口收敛；需与分支作者协调                                                                                              |
| `peng/media-admin-style-hotfix`    | 12\|266       | admin 样式热修                                          | 热修小步快合（先于改名合 main）；或随 admin-template 窗口处置                                                                           |

本地未推送分支（`chore/graphify-skill`、`claude/remote-coding-ui-3f5c38`、`docs/rxdb-package-name-notice`、`push-tmp`）只影响本机，改名后各自 rebase 即可，不列入处置表。

**基线失败清单（2026-12-04，`nx run-many --all`，416 任务 / 59 分钟，无 --nxBail）**：main 线固有失败 12 个任务，验收时以此为对照、不新增即通过：`rxdb-client-generator:test`、`rxdb-adapter-sqlite-wasm:test`、`rxdb-plugin-search:test`、`rxdb-model-react:test`、`rxdb-plugin-board:coverage`、`rxdb-plugin-replay:test-browser`、`rxdb-adapter-electron:test`、`rxdb-plugin-board-angular:test`、`rxdb-plugin-board-react:test`、`rxdb-plugin-board-vue:test`、`rxdb-plugin-board:test`、`rxdb-admin-angular:test`。

### 阶段 A：packages/ 重命名（依赖顺序，每族一提交一门禁）

1. 核心 `rxdb` → `rx`
2. 基础包：`rxdb-test`、`rxdb-model*`、`rxdb-client-generator`
3. 三框架绑定：`rxdb-angular` / `rxdb-react` / `rxdb-vue`
4. 适配器全族（12 个）
5. 插件全族（27 个）、`rxdb-admin*`、`rxdb-i18n*`、`rxdb-devtools`、`rxdb-taro`

每族门禁：

- **manifest 与 workspace 引用同提交更新**：核心包改名时，依赖方的 `workspace:^` 引用与 manifest 必须在同一提交里改完，否则 pnpm 解析不到 `@aiao/rx`，装依赖和各验证门禁直接失败
- **pnpm-lock.yaml 同步重生成**并随提交（CI 用 `--frozen-lockfile`，锁文件滞后会直接拦 PR）
- `nx lint + test`（worktree 内先 `export NX_WORKSPACE_ROOT_PATH="$PWD" NX_DAEMON=false`）
- **api-baseline 不变式**：导出集不变是硬约束——基线只允许包名映射类变化；若 diff 里出现实际导出增删，必须显式 review 并补迁移说明，不得默认更新基线吞掉（防「改名顺手删了导出还全绿」）
- **dist 依赖链**：rxdb-model-vue 单测吃 model 的 dist、board 绑定吃核心 dist、后端测试从 dist 取共享套件——改完核心先 `build` 再用 `--skip-nx-cache` 带依赖跑下游
- 三框架族完成后跑 `tri-framework-check`

### 阶段 B：apps/ 与 nx 项目名

- 24 个 `dev-rxdb-*` 项目迁至 `dev-rx-*`，同步目录、Nx 项目名、e2e 目标和 imports。Admin 模板（5 个 Nx 项目）、DevTools 扩展（2 个）和 DevTools 面板模块于 2026-12-13 补改名，见 §2。
- `aiao-vscode` / `aiao-vscode-e2e` 只改 imports（2026-12-14 已移出本仓库）
- 门禁：`nx affected lint test build`

### 阶段 C：仓库级收尾

- requirements/ 需求文档（含历史文档术语全量替换，纯措辞不改语义）、CHANGELOG.md（历史条目术语替换）、scripts/ 全量（62 个 .mjs 含引用：audit、commit-lint 与 commitizen 的 scope 白名单、check-externals、check-doc-code、release 脚本等）、.github/ 全量（workflows、actions、prompts、skills、ISSUE_TEMPLATE、copilot-instructions、dependabot）、docker/、benchmarks/、README、CLAUDE.md / AGENTS.md
- **release 脚本硬编码路径**：`scripts/release-preflight.mjs` 的 `RXDB_PACKAGE`（`packages/rx/package.json`）与 `scripts/check-migration-release-gate.mjs` 的 `SYSTEM_SCHEMA_VERSION_SOURCE` / `CHANGE_CODEC_VERSION_SOURCE` / RxDB.ts 路径同步更新，否则 release 校验在改名后读不到文件
- **api-baseline 文件名级改名**：`requirements/api-baseline/rxdb*.json` 这类文件名含 rxdb 的文件一并纳入改名清单，旧文件删除/改名后再跑基线计数审计
- 数字生成物重算：`requirements --update`、`package-graph --update`（三份生成物一起提交）。package-graph 注意：v0.0.28 的旧名发布条目先保留为 retired 注册，等 release 字段切到含新名的 tag 后再退役，否则 `--update` 会因已发布旧包未注册而失败
- `graphify update .`

### 阶段 D：文档站点与域名

- website/ 引用与 api-docs 生成物（先跑 website:api-docs；check-doc-code 扫的是生成物；i18n 语言树按 Docusaurus 规则重建，注意 relink/flatten 坑）
- **Cloudflare Pages 项目**：部署脚本 `--project-name=rxdb`（website.yml / website-preview-cleanup.yml，pr-*.rxdb.pages.dev）→ 新建 `rx` 项目并在面板绑定域名，旧项目保留至切换稳定后归档
- 域名 `rxdb.aiao.io` → `rx.aiao.io`（DNS + 部署 + 旧域名 301 长期保留）
- 所有包 `homepage` / `bugs` / `repository` 字段更新

### 阶段 E：发布切换

- `@aiao/rx` 全系首发（npm 发布需浏览器 2FA，走用户终端的可重跑脚本；核对完整 packument shasum）
- 核对 `v0.0.28` 的已发布包与新包映射。对应的新包在 npm 验证后，再将已发布的 `@aiao/rxdb` 旧包标记为 deprecated，提示新包名。
- 发版后必须打 `v<版本>` tag（规范）
- 下游产品（aiao-desktop、aiao-model-design、aiao-pool、admin 等）升级到 `@aiao/rx` 并各自验证（aiao-desktop、aiao-media、aiao-model-design、aiao-vscode、aiao-bom 已移到独立仓库，在各自仓库升级）

### 阶段 F：验收（§7）

## 5. 风险与已知坑

1. **上游同步**：已拍板冻结 merge、正式分线——阶段 0 做最后一次 origin/main 大同步，此后上游只按需 cherry-pick 关键修复，重命名冲突成本不再存在。
2. **rx 子串噪声**：全局 grep "rx" 永远淹没在 rxjs 里，替换必须走白名单脚本。
3. **dist 依赖链**：改核心/套件后必须 `--skip-nx-cache` 带依赖跑，model → 绑定 → 后端测试逐层先 build。
4. **api-baseline 自更新**：首跑红是正常现象，基线 diff 随提交。
5. **版本号策略与 release 门禁**：已发布 `@aiao/rxdb@0.0.28`（schema 7）；源码 schema 已到 **9**（8→9 来自 livestore 加列）。`check-migration-release-gate` 的 `collectPreviousReleaseErrors` 会拒绝非迁移发布在 schema 常量变化时的候选——**已拍（拍板 #2，2026-12-04）：改名首发与 7→9 迁移合并发布**，声明 `kind=migration` 并带 `bridge.tag`，按标签对应的源码布局校验。2026-12-14 起不再成立：main 已单独发布 0.0.29（7→9，旧名），改名发布为 0.0.30（9→10），桥接 `v0.0.29`。
6. **nx 缓存键含 env**：worktree 内 nx 命令记得设 `NX_WORKSPACE_ROOT_PATH`、`NX_DAEMON=false`。
7. **npm 发布 2FA** 与发布核对流程照旧。
8. **旧包废弃与下游锁定**：下游产品锁在 `@aiao/rxdb` 的依赖需要显式迁移，需逐一升级（阶段 E 末尾）。
9. **文档生成物**：api-docs / package-graph 是生成物，直接手改会被重算覆盖，必须走 `--update` 流程。
10. **未合并分支撞改名冲突**：改名合 main 后，任何未合并分支再合 main 都要处理目录改名冲突；7 支已实测盘点（§4 分支处置表），执行前按表冻结与排序，遗漏一支就是一次大规模手工合并。

## 6. 拍板记录（2026-12-04，北京时间；review 时间戳为 UTC，相差 8 小时）

1. **GitHub 仓库名**：一并改名为 `aiao-io/aiao`（已实测空闲；GitHub 自动 301 旧链接；`bugs` / `repository` 字段同步更新）
2. **首发版本号（已拍，2026-12-04）**：`@aiao/rx@0.0.29` 为「改名 + 迁移合并发布」——声明 kind=migration 并带 bridge.tag，改名与 7→10 迁移一并走 release 门禁。2026-12-14 顺延：0.0.29 已用旧名发布，`@aiao/rx` 首发为 0.0.30（9→10，桥接 `v0.0.29`）
3. **旧包 deprecation**：新包发布验证后立即打，文案指向 `@aiao/rx`
4. **旧域名**：rxdb.aiao.io → rx.aiao.io，301 **长期保留**
5. **历史文档**：requirements/ 历史 rxdb 措辞**全部替换**（纯术语替换不改语义；git 历史保留原始措辞）
6. **品牌写法**：产品展示用 AiaoRX（`4e3d43ad02`），包名和项目名前缀用 `rx`
7. **上游同步**：冻结 merge、正式分线；最后一次大同步在阶段 0 完成
8. **改名分支基线（已拍，2026-12-04）**：在 **main 线推进**——`rx-rename` 分支基于 origin/main 21fb4dff4；改名合 main 后，产品分支（012-web-desktop-product）一次性 `git merge main` 解决改名冲突。
9. **未合并分支处置（已拍，2026-12-04）**：**按处置表执行**——`rx-rename-plan` 先合入 main；`admin-template` 改名完成后再 merge main（用户拍：先完成 main 的工作）；`peng/*` 两支与作者协调执行窗口；其余（012-web-desktop-product、claude/bom-related-work-77235b、codex/aiao-media-incubation）冻结到改名完成后逐一 `git merge main` 收敛。

## 7. 验收标准

- [ ] `pnpm test-all` 全绿（与基线对比，无新增失败）
- [x] 核对三框架公开 API（tri-framework-check）。11 组与 `origin/main` 对照一致。
- [ ] 按 §8.6 复核旧名命中。豁免包括迁移文档与旧包映射、公开 API 名、已落盘标识符、运行时协议和历史证据。
- [ ] `@aiao/rx` 全系发布成功；`@aiao/rxdb` 全系 deprecated 且提示指向新名；打了 v 标签
- [ ] 文档站 rx.aiao.io 可访问，旧域名 301
- [ ] 下游产品（desktop / model-design 等）升级后 e2e 通过（这些产品已移到独立仓库，在各自仓库验收）
- [x] Graphify 本地代码图已重建。

## 8. 盘点审计修正（2026-12-04，7 区并行 + 逐条裁定）

7 个区域并行扫描全仓后逐条对照方案裁定：**73 项裁定为真**，生成 31 条修正与 8 个盲区。修正按目标小节分组，执行到对应阶段前并入该阶段清单；标注「拍板」的须在执行前拍定。

### 8.1 改名族与映射补充（§2）

1. **Rust/Cargo 改名族（拍板）**：方案全文零提及 Cargo/crate。决策项一：`packages/rx-adapter-tauri/rust/Cargo.toml` 的 `[package] name` `aiao-rxdb-tauri` → `aiao-rx-tauri`、`[lib] name` `aiao_rxdb_tauri` → `aiao_rx_tauri`（同步 Cargo.lock 条目），目录 git mv 后所有 path 引用同拍更新：`apps/dev-rxdb-tauri/src-tauri/Cargo.toml:33` `aiao-rxdb-tauri = { path = "../../../packages/rx-adapter-tauri/rust" }`、`aiao-desktop/apps/tauri/src-tauri/Cargo.toml:11` 及两侧 Cargo.lock、两侧 `use aiao_rxdb_tauri::`（apps 侧 lib.rs/selfcheck.rs、aiao-desktop 侧 main.rs:9/backup.rs:1）。决策项二：`apps/dev-rxdb-tauri/src-tauri/Cargo.toml` 的 `[package] name` `dev-rxdb-tauri`（:2）与 `[lib] name` `dev_rxdb_tauri_lib`（:18，下划线形式无法从目录列举推导）。决策项三：bin 基名 `rust/src/bin/rxdb_host_stdio.rs` 改或不改（改则同步 `packages/rx-adapter-tauri/project.json:69/70` 产物路径 rxdb_host_stdio(.exe) 与 :74 `cargo build --locked --bin rxdb_host_stdio`，漏一处 cargo 找不到目标）。不改则 crate 名行、Cargo.lock、bin 基名整体列入 §7 豁免（现有三类豁免均不含 Cargo 内容）。

2. **Tauri IPC 权限族**（aiao-desktop 部分已移出，2026-12-14）：`aiao-desktop/apps/tauri/src-tauri/src/main.rs:180` `commands::rxdb_desktop_request`、build.rs:4、`capabilities/workspace.json:7` `allow-rxdb-desktop-request`、`permissions/autogenerated/rxdb_desktop_request.toml`（文件名含 rxdb 且不在 92 目录清单内）、`package.spec.mjs:130`、`desktop-native-storage.spec.ts:64/199`。Tauri 编译要求 build.rs 权限名、capability 标识、权限文件名三者一致：改名须五处同提交锁步；不改则整族列入 §7 豁免（跨进程运行时协议契约，须显式点名）。

3. **平台能力命名空间 `rxdb:US-XXX`（拍板）**：`requirements/application-governance.md:76-77` frontmatter 示例、`aiao-desktop/requirements/stories/platform/ADESK-US-011/012` 实际使用 `capabilities: [rxdb:US-210]`、`scripts/audit/app-requirements.mjs:203` 校验正则 `/^rxdb:US-\d+$/`。统一改 `rx:`（三处同提交）或整体豁免；§3-2 替换边界不含它，阶段 C 对 scripts 的替换会触及正则但不会自动同步故事键。

4. **skill 名 `aiao-rxdb`（拍板）**：`packages/rx/skills/aiao-rxdb/SKILL.md` 是已发布产物契约——US-602 验收「安装后 `.claude/skills/aiao-rxdb` → `node_modules/@aiao/rx/skills/aiao-rxdb`，lock 记录 skillPath」，由 `scripts/audit/generate-skill.mjs` + 模板 `scripts/audit/templates/skill-aiao-rxdb.md` 生成，package-graph 门禁防漂移。改名是消费者可见破坏性变更，须拍板并连带生成器脚本、模板文件名（改则同步 package-graph.mjs:73 与 package-skill.spec.mjs:274 的按名读取）、project.json inputs、US-602 与 requirements/livestore-research.md:84、release-plan.md:69 引用锁步；不改则模板文件名与内容列入 §7 豁免。

5. **组件选择器与 CSS 类（拍板）**：`<rxdb-entity-table>`（modules/rxdb-devtools-panel/src/components/database/entity-data-table.component.ts:118）、`<rxdb-admin-layout>`（apps/rxdb-admin-template-angular/src/app/app.ts:70）、CSS 类 `rxdb-menu-item`（apps/dev-rxdb-supabase/src/app/app-menu.ts:35/41/59/70）——跨包模板契约，「API 不动」不含这些；改名需定义/使用双侧同步（漏一处 Angular 编译错），不改则 §7 grep 命中。

6. **packages 内约 41 个小写 rxdb 基名文件（拍板）**：`packages/rx/src/rxdb.interface.ts`、`rxdb-adapter.ts`、`rxdb-plugin-system.ts`、`rxdb-plugin.ts`、`rxdb-utils.ts`、`rxdb-events.ts`、`rxdb.plugin-lifecycle.ts`、`rxdb.private.ts`、`rxdb.transaction.ts`、`rxdb.types.ts` 及其 **tests** spec、`rxdb-plugin-storage/src/rxdb-storage.ts`、`rxdb-adapter-pglite/src/handle_rxdb_change.ts`、`rxdb_adapter_mutations.ts` 等——目录 git mv 后路径仍含 rxdb（`packages/rx/src/rxdb.interface.ts`），§1「10,163 路径文件由目录 git mv 一次覆盖」对基名匹配不成立。基名文件间有相对导入互引（index.ts:224 `export * from './rxdb.interface.js'` 等），改基名须连带全部相对导入与 re-export。连带裁决 reviews/ 证据中的 basename 行号快照（36 处 rxdb_adapter_mutations.ts 等）处置口径——改 basename 则证据快照与旧提交对不上。

7. **用户向配置文件名 `rxdb.config.ts`（拍板）**：`packages/rx-test/rxdb.config.ts` 被 `vite.config.mts:25` execFileSync 按名执行、`tsconfig.check.json:16` include、`rxdb-client-generator/README.md:21` 示例命令引用；文档侧 website/docs/client-generator.md 等 8 处展示该约定。改则三处引用 + 8 处文档示例同提交；不改则文件名列入 §7 豁免。§2 目录改名后路径呈 `packages/rx-test/rxdb.config.ts`（基名残留 rxdb）。

### 8.2 阶段 A 锁步清单

8. （(a) 的 aiao-vscode 已移出，2026-12-14）门禁措辞扩为「manifest、workspace 引用与**所有 nx 图/构建图外部引用**同提交更新」，并枚举：(a) `apps/aiao-vscode/project.json:3-8` implicitDependencies [rxdb, rxdb-adapter-sqlite-wasm, rxdb-angular, rxdb-devtools, …]（指向不存在项目 = nx 图解析硬错误）；(b) 根 project.json（@aiao/source）implicitDependencies [rxdb-model, -angular, -react, -vue]（:4）、dependsOn 26 个 rxdb 项目名（:55/79-103/118）、ai-example inputs `packages/rxdb-adapter-*/src/**`（:49）、audit-i18n inputs 6 条 rxdb 路径 glob（:139-144，inputs 失配 = 缓存键与重触发判定静默失效）；(c) 根 package.json:134-138 的 5 处 @aiao/rx* workspace 依赖（@aiao/source 自身 manifest）；(d) 根 tsconfig.json references 91 处 rxdb 路径（漏改 = TS6305 全仓 typecheck 红）；(e) modules/* 的 tsconfig references（引用 ../../packages/rxdb*/tsconfig.lib.json）与 37 个源文件 @aiao/rx* import、4 个 package.json workspace 依赖——modules/ 内容替换并入阶段 A 同提交；(f) `pnpm-workspace.yaml:97-98` overrides 选择器键 `dev-rxdb-miniprogram>react: ^18.3.1`、`>react-dom`（app 改名后选择器静默失配，React 钉版悄悄丢失，比硬失败更危险）。

9. 不动包 keywords：5 个不动包（code-editor×4、utils）package.json keywords 各含 "rxdb"——白名单「对每个包」不触及不动包；拍板同步改 rx 或显式加入 §7 豁免。

### 8.3 阶段 B/C 清单补充

10. **reviews/ 目录改名**：requirements/reviews/ 下 34 个 rxdb 命名评审子目录（133 个路径带 rxdb 的文件）须与阶段 A/B nx 项目名锁步 git mv（reviews/README.md:20-21 规定目录名 projectKey 镜像 nx 项目名），同步 reviews/README.md 的 git show 取回示例与 ai-review.mjs 引用；不锁步则 ai-review.mjs 新评审目录与旧目录分叉。

11. **US-216 文件名**：`requirements/stories/adapter/US-216-server-side-rxdb.md` → `US-216-server-side-rx.md`，6 处相对链接同提交锁步（requirements/README.md、status-overview.md:132、US-026、US-214、US-712、epic-004）——只改文件名不改链接会断链。

12. **应用内文件级改名**：全仓 29 个 `setup_rxdb*.ts`——目录 git mv 不改基名；26 个 spec 引用中 renderer-shell.spec.ts:179/189 read('src/app/setup_rxdb.ts') 且 :190 断言内容匹配 `/await import\('\.\/setup_rxdb_desktop'\)/`：内容替换与文件名改名必须同拍（内容改成 setup_rx_desktop 而文件未改则断言直接红）。

13. **e2e-parity golden**：`modules/e2e-parity/board-parity.golden.json` 与 `entity-model-parity.golden.json` 的格式 ID `aiao-rxdb-e2e-board-parity`（golden:2 + spec:33/54/119/136）等、golden 内 boardTitle 'rxdb 1.0 发布计划'——改名格式串与重生成全部 golden 必须同提交，否则对拍断言红。

14. **扩展 manifest**：`apps/rxdb-devtools-extension/manifest.config.ts:41` name: 'RxDB DevTools' 与 :42 description——用户可见产品名与商店上架名按 §6-6 显示 AiaoRX 品牌。清点时同时检查大小写。

15. **commit-lint upstream 探测**：`scripts/commit-lint.mjs:236-239` 的 `remote.includes('aiao-io/aiao.git')` 与错误文案改新旧双匹配过渡（aiao-io/aiao.git 与 aiao-io/aiao.git 均认可），否则仓库改名后探测静默失败、退化为本地最新 commit——门禁的「与 upstream/main 差集」比较静默丢失。

16. **codecov.yml + workflow slug**：(a) `.github/codecov.yml` 24 个 component 定义（:94-227）的 component paths 须阶段 A 后同步（否则覆盖率分组静默失效），component_id 变更需在 Codecov 侧确认旧组件历史处置；(b) `.github/workflows/ci-template.yml` 约 :1331/1340/1350 三处 Codecov slug `aiao-io/aiao`（use_oidc: true，最后一步 fail_ci_if_error: true）——仓库改名后 OIDC 校验对不上会让 fail-hard 步骤直接挂 job。三处上传从 GitHub 运行上下文读取仓库名。合入 workflow 后切换仓库，再核对 Codecov 的 OIDC 上传和组件历史。另注：现有枚举里的 prompts/skills 实际零命中，照单勾选会漏 codecov.yml。

17. **根卫生配置与开发工具**：(a) `.gitignore` 15 处（apps/dev-rxdb-_/dist/、packages/rx-model-angular/styles.css、apps/dev-rxdb-http-server/.data/、!apps/dev-rxdb-tauri/.env 反忽略、!packages/rx-adapter-miniprogram/assets/wa-sqlite.wasm、benchmarks/reports/rxdb-plugin-search-_.json/.md 等）——失配后果：构建产物重现 git status、.env 反忽略保护失效；(b) `.prettierignore:53` `packages/rx/skills/`（失配后 format:check 可能开始检查生成物并挂格式门禁）；(c) `.claude/`：launch.json 15+ 处 nx serve 启动项（改名后 preview_start 断链；:122 的检出目录绝对路径是 worktree 目录名、无需动）、skills/affected-ci/SKILL.md:47 示例项目名、skills/coverage-gate/SKILL.md 核心包集合判定清单（改名后照本执行会扫错包名集合）、skills/tri-framework-check/SKILL.md:26-27 三端组前缀清单（改名前缀后扫不到 rx* 新包名，三框架对称校验静默失效）。

18. **scripts 数据文件与文档**：「62 个 .mjs」扩为「62 个 .mjs + README.md + 数据文件」：(a) `scripts/audit/coverage-baseline.json` 44 个包名键（coverage-check.mjs:57 按包名查此基线，键失配不会硬失败但趋势对比静默失效——改名后翻键或跑 --update 重生成）；(b) `scripts/audit/__fixtures__/package-graph/pass/` 23 个 fixture 路径 + 111 处内容；(c) `scripts/audit/templates/skill-aiao-rxdb.md`（与条目 4 联动）；(d) `scripts/README.md` 19 处。

19. **文档清单补三组**：(a) CONTRIBUTING.md 14 处 + CONTRIBUTING.zh-CN.md 11 处（注意 rxdb-todo-react/vue/angular 是独立外部仓库不随本次改名，正文措辞处置需明确）；(b) 根目录游离评审文档 `pr-226-review.md`（/private/tmp/rxdb-pr-226、docker/sql/02-rxdb-sync-functions.sql、packages/rxdb-adapter-supabase 路径——更新/归档删除/豁免三者择一；其中 rxdb:changes 频道名、rxdb_bucket 列名等持久化标识符按 §3-2 豁免）；(c)（aiao-vscode 已移出，2026-12-14）apps/aiao-vscode/requirements/stories/*.md 的文档链接（../../../../packages/rx-plugin-storage/… 等）与 benchmarks/browser-workbench-docking-vscode.json:50 的机器绝对路径（指向搬迁前旧检出，需单独清理）——§2 对 aiao-vscode 的「仅改内部 imports」不含文档与数据文件。

20. **docker/sql 5 个 rxdb 文件名（拍板）**：(a) 逐个 git mv 并同步跨阶段引用清单（.github/actions/supabase/action.yml 5 处、apps/dev-rxdb-p2p/scripts/supabase-setup-sql.mjs:12-16、packages/rxdb-adapter-supabase 的 README/注释/run-supabase-sql-security-regressions.sh:95/138-142/supabase-sql-security-regressions.sql:12-15/test-utils.ts:96、apps/dev-rxdb-supabase/README.md:130、website/docs/adapters/supabase.md 与 migration/*.md 数十处含 en 镜像、requirements 数十个文件、CHANGELOG.md——需回头动阶段 A/B 已提交的包，须给排序指引）；或 (b) 文件名豁免保留（这些文件名同时是用户生产升级 runbook 的部署契约）。§1「其余约 40 个路径文件由目录 git mv 覆盖」对 docker/ 不成立。

21. **benchmarks artifact 名**：`benchmarks/scripts/search-ci.mjs:13` reportPath 'reports/rxdb-plugin-search-latest.json' ↔ `.github/workflows/ci-template.yml`（约 :1228 upload-artifact path）↔ benchmarks/README.md:75 ↔ 根 .gitignore:135-136 ↔ requirements/stories/future/US-702-full-text-search.md:39——五处同拍，漏一处 CI 上传找不到文件。

### 8.4 阶段 D 补充

22. **website en api 树**：`website/i18n/en/docusaurus-plugin-content-docs/current/api/` 是 4,341 个已跟踪文件（4,120 个路径含 rxdb），全仓无任何脚本生成它（flatten-api-docs.mjs 只写 zh docs/api；content-copy.test.mjs:98 明确把 api/ 排除在校验外）。git mv 只改路径不改内容——改名后 4,120 个文件内容（旧包名、相对链接）全部陈旧且无再生成机制、CI 不报警。必须补 en 树同步/再生成步骤，或把 en api/ 纳入 content-copy.test.mjs 校验以暴露陈旧。

23. **app 级 Cloudflare 资源**：`apps/dev-rxdb-p2p/wrangler.jsonc:4` "name": "aiao-rxdb-p2p"（一改会在 Cloudflare 新建项目、旧线上 URL 与数据弃置）、:21 R2 bucket_name "aiao-rxdb-p2p-files"（R2 桶名不可改名，需新桶 + 迁移数据）、AGENTS.md:10 线上地址 aiao-rxdb-p2p.aiao.workers.dev；且 dev-rxdb-p2p 另有更名 aiao-pool 路线（D-02），两套改名须协调一次到位。

24. **website 脚本与站点细项**：(a) `website/scripts/flatten-api-docs.mjs:28-60` apiPackageDescriptions 硬编码键映射（约 33 个旧包目录名为键，键失配静默不替换不报错——API 首页包描述标签静默全部丢失）——与 api-docs 重生成同提交更新；(b) `website/scripts/preview-comment.mjs:3` marker '<!-- rxdb-website-preview -->'（持久化在 GitHub 各 PR 的预览评论里，属外部持久化标识符）——登记豁免或明确迁移策略，否则已有预览评论的 PR 产生重复评论；(c) `website/docusaurus.config.ts:52` projectName: 'rxdb'（Docusaurus 的 GitHub 仓库名字段，驱动 Edit this page 链接）随 §6-1 改 'rx'；(d) `website/blog/tags.yml:6-9` 标签键/label/permalink（/blog/tags/rxdb 是公开 URL，Docusaurus 不自动 301）与 blog/2025-08-12-init.md:5 及 en 副本 frontmatter tags: [rxdb] 同批联动；(e) website/src/pages 的 name='rxdb-benchmarks' 注册 prop（benchmarks.tsx:8-12）——随改或豁免需显式处置；(f) website/docs/migration/README.md 索引（29 条）新增「@aiao/rx → @aiao/rx 包改名迁移」指南。

### 8.5 阶段 E 补充

> 2026-12-14：aiao-desktop 已移到独立仓库，本节 25～27 与 26(c)(d)(e) 标为已移出，改名在 aiao-desktop 仓库里做；26(a)(b) 的 orbit 与 demo-i18n 仍在本仓库。

25. **aiao-desktop 298 个含 rxdb 文件的归属裁决**：(a) evidence/ 下捕获日志（2026-11-17/*.txt、2026-12-02/native-workspace-roundtrip.json 等）按类别整体豁免——机械替换 = 篡改证据记录；(b) stories/plans/decisions/README/CONVENTIONS/roadmap 的 @aiao/rx 措辞与示例代码归入阶段 C 同轮或阶段 E 显式点名；(c) aiao-desktop 根 README.md:47 相对链接 ../apps/rxdb-devtools-extension/README.md（阶段 B 改名后即 404）与 AGENTS.md 的包名清单/packages/rx-adapter-tauri/rust 路径同步更新。

26. **下游尾巴项**：(a) modules/orbit/src/**tests**/host-route.spec.ts 测试夹具 app id 'rxdb-demo-vue/react/angular'（33 处，纯夹具字符串——改夹具名或豁免）；(b) modules/demo-i18n/remote-cache.ts 文案 '点击按钮触发 `rxdb.storage.fetch(opfsPath, options)`'（rxdb.storage 是演示 app 的真实运行时对象，文案与运行时对象改名须同决策）；(c) aiao-desktop/apps/web/src/app/data/desktop-data.spec.ts:147/232/907 测试标签 'rxdb.connect'；(d) `aiao-desktop/apps/web/src/app/disk/rxdb-disk-store.ts` 与 spec 文件名（aiao-desktop 自身不改名，改名并同步 2 处相对引用，或豁免）；(e) aiao-desktop 根文档（README.md:47、AGENTS.md 包名清单）归入阶段 E。

27. **局部标识符 rxdb 变量（拍板）**：aiao-desktop apps/web/src/app 下 183 个 .ts 含词边界 rxdb（`const rxdb = new RxDB(...)`、this.rxdb 等 47+ 行，desktop-database.ts:140-163、desktop-data.ts:95）——(a) 阶段 E 增加局部标识符改名步骤；或 (b) §7 豁免清单增加一类「镜像 Rx* API 的局部标识符/小写变量名 rxdb」（RxDB 类名本就不动，局部变量改名安全但量大）。同时明确验收 grep 口径：词边界 + 白名单脚本 diff 判定，而非裸 grep——全仓 3,162 个 .ts 文件有 19,058 处小写词边界命中，不写口径阶段 F 每处临场判断、复核量失控。

### 8.6 §7 验收标准重写

28. **豁免清单扩充**（现三类 → 分类条目）：持久化标识符（含实体命名空间前缀 rxdb:RxDBBranch、rxdb_migration 等逐条枚举）、上游第三方引用、git 历史路径引用、运行时协议标识符、证据区捕获日志、旧包名清单、已拍板不改的基名/文件名清单、代码局部标识符类。

29. **验收 grep 三层口径**：小写 `git grep rxdb` + 大小写不敏感 `git grep -i rxdb`（实测 238 个文件只含大写 RxDB 无小写 rxdb，313 个文件含大写 RXDB_ 标识符——大小写敏感 grep 完全看不到）+ 白名单脚本 diff 判定。补两条裁决：(a) 全大写常量/环境变量（RXDB_SYSTEM_SCHEMA_VERSION、RXDB_EVENT_TYPES、RXDB_PGLITE_NODE_TEST、RXDB_CHANGE_CODEC_VERSION、RXDB_VERSION 等，requirements 内 78+ 处 + 代码 313 个文件）——**已拍板（2026-12-04）：随品牌改 RX\_\***，代码与文档同拍，env 契约名与 workflow↔spec 双侧同提交（联动条目 32）；(b) requirements/client-i18n-demo-inventory.json 的 3 处 "value": "rxdb-demo"（历史文案快照，非生成物）随 demo 文案重捕获更新或作为历史快照豁免。另补证据区 token 分类：reviews/ 与 evidence 中的验证命令（pnpm nx run rxdb:test 等）随包名替换；真栈错误消息原文（'rxdb: branch sql-owner-legacy-logged has no owner'）与代码标识符（rxdb.schemaManager.getEntityMetadata）保留原文。

30. **「上游第三方 RxDB 引用」豁免类**：website/docs/getting-started/compare.md（:1 标题「# 与 rxdb.info 的区别」、:3「npm 上的 rxdb…没有任何关系」、:6 表格列 `rxdb`（rxdb.info）必须保留原文——词边界替换会把对比文档改成语义错误）、requirements/domain-research/task-board.md:10「RxDB 上游经典 demo 原型」（本仓 rx 不是该 demo 上游，替换违反拍板 5）、requirements/data-i18n-research.md:182 与 livestore-research.md:276 的 rxdb.info 外部域名链接（§3-2 的「文档链接中的 rxdb」未区分本仓链接与上游链接）。

31. **「已移除旧包名 @aiao/rxdb-adapter-desktop」豁免类**：desktop-split.md 等 15+ 处 + website/scripts/generate-llms.test.mjs:45/118 测试 fixture——该包已拆分、packages/ 无此目录，§3-1 从目录列举生成映射必然漏掉；补显式映射或豁免。

32. **运行时协议标识符族（审计补漏；aiao-desktop 一侧的同步点 2026-12-14 起移出本仓库）**：跨进程/跨文件契约，改名须双侧同拍或整体豁免，逐项列出同步点：(a) devtools 全局标记 `__AIAO_RXDB_DEVTOOLS__`（devtools 包源码定义 ↔ aiao-desktop smoke.mjs:45 正则与 shell.mjs:46 断言——随 29a 改 `__AIAO_RX_DEVTOOLS__`，三处同拍，否则防「生产包混入 devtools」检查静默假绿）；(b) Web Locks 前缀 'rxdb-sqlite-storage:'（packages/rx-adapter-sqlite-core/src/backup/sqlite-backup.interface.ts:80 ↔ aiao-desktop apps/e2e/src/groups/storage-faults.mjs:201，改名同一提交同步否则测试红）；(c) tauri/electron devtools 窗口标签 "rxdb-devtools"（devtools_config.rs:252/398/400、capabilities/devtools.json:6 windows: ["rxdb-devtools"]、electron argv --rxdb-devtools-capability=）；(d) env 契约 `RXDB_BACKUP_EXPORT_DIR` / `RXDB_BACKUP_IMPORT_DIR`（.github/workflows/release-desktop.yml:185/317/392 ↔ apps/dev-rxdb-electron-e2e/src/backup-restore.spec.ts:28/31、apps/dev-rxdb-tauri-e2e/src/desktop-backup-restore.spec.ts:50/53）——随 29a 改 RX_* 时四侧同提交。

### 8.7 盲区（执行前置检查）

- [x] **大写残留清单**：RXDB_* 常量/env 已拍板随品牌改 RX_*（条目 29a/32，含 env 契约同拍）；238 个只含大写 RxDB 的文件按条目 14/29 三层口径处理
- [ ] **二进制/静态资产**：51 个已跟踪 png/ico/svg/jpg 路径含 rxdb（全在 apps/dev-rxdb-*/public 下，目录 mv 可覆盖路径），但 git grep 不扫二进制内容——图标/图片内部含 rxdb 字样的需人工/图像层盘点
- [ ] **外部仓库**：aiao-model-design、aiao-pool、rxdb-todo-react/vue/angular，以及 2026-12-14 移出的 aiao-desktop、aiao-media、aiao-vscode、aiao-bom 等外部仓库锁 @aiao/rx 的依赖与文案（阶段 E 只「各自验证」，其引用规模本仓扫描看不到）
- [ ] **改名后新合入内容**：012-web-desktop-product、admin-template 等分支 merge main 时带进的旧名内容需要二次验收——§5-10 只排了合并冲突顺序，没排「改名后新合入内容的验收时机」
- [ ] **未跟踪文件**：§1 统计基于 git 索引；改名提交前 git status 确认执行检出位无未跟踪 rxdb 文件（本机 overlay 工作大量未提交）
- [ ] **动态构造名**：'rx'+'db' 拼接实测零命中，但模板字符串/变量化路径（vite 插件、worker 脚本、Comlink 通道名）未系统排查——阶段 F 以全量构建 + e2e 冒烟作为运行时兜底
- [ ] **gitignored 生成物残留**：graphify-out、dist、coverage、zh docs/api 等旧名生成物会残留并被消费方读到——阶段 C/D「先重生成再校验」顺序需覆盖全部生成物类型
- [x] **远端系统配置清单**见 §9。

### 8.8 A-1/A-2 门禁实战补的规则与修复清单（2026-12-04 执行中追加）

A-1 提交 be86ee134 上 CI 4 个 job 红、A-2 门禁两轮红，逐类定位后补齐以下规则（§3-6 已并入，此处留修复清单备查）：

| #   | 类别                 | 根因                                                                                                                                                                                                                                            | 修复                                                                                                                                                                                                                                |
| --- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 33  | api-surface 键       | `NAMING.corePackage` / `grandfathered` 键仍为 rxdb                                                                                                                                                                                              | 改 `rx`（ci/setup、ci/gate 同源）                                                                                                                                                                                                   |
| 34  | 转义斜杠正则         | regex 字面量 `@aiao\/rxdb*` 逃过规则①                                                                                                                                                                                                           | 裸/rxdb-test/rxdb-model 三族转义形式全量替换；依赖方向 spec 的 `rx-model-` 前缀正则同步                                                                                                                                             |
| 35  | 相对路径             | `../../../../rxdb/src/index.ts`、`../rxdb/src/plugin.ts` 等                                                                                                                                                                                     | rx-client-generator vite spec、package-graph.spec、subpath-inventory、working-tree vites 配置                                                                                                                                       |
| 36  | 裸路径段             | `'rxdb/src/sortable'`、`REGISTRY_SOURCE_FILE`                                                                                                                                                                                                   | plugin-tree spec、working-tree-callsite-drift.mjs（真实仓库 14/14 登记复验通过）                                                                                                                                                    |
| 37  | 裸项目名             | release-desktop `--projects=...,rxdb,...`、consumer 脚本目录清单                                                                                                                                                                                | 改 `rx`（adapter-consumer job 的 Build 步骤容错通过、Audit 脚本 pack 旧目录失败）                                                                                                                                                   |
| 38  | lane 权重键          | plan-test-lanes WEIGHTS 5 个键                                                                                                                                                                                                                  | rx / rx-model\* / rx-test / rx-client-generator                                                                                                                                                                                     |
| 39  | coverage 键          | CORE 集合、EXCLUDED 集合、coverage-baseline.json 嵌套键 6 个                                                                                                                                                                                    | 同步改名（键失配不硬失败但趋势静默失效）                                                                                                                                                                                            |
| 40  | audit spec fixture   | api-surface.spec `pkg: 'rxdb'`×8、package-skill 内存名单、model-package-exports 路径、typecheck-task-order 任务名、english-examples README 路径、requirements 文档 10 处基线链接                                                                | 全部改 rx；`@aiao/source:test-scripts` 650/650 绿                                                                                                                                                                                   |
| 41  | fixture 树           | `__fixtures__/package-graph/pass/packages/{rxdb,rxdb-test}` 目录名                                                                                                                                                                              | git mv 改 rx / rx-test（内容已被规则①改过）                                                                                                                                                                                         |
| 42  | 包内残留             | vite `bundleName`/lib `name`、README nx 命令示例、console 前缀、out-tsc 路径                                                                                                                                                                    | 改名族内逐项改（i18n namespace 等语义键豁免不动）                                                                                                                                                                                   |
| 43  | package-graph 基线   | ci/setup 的 `audit:package-graph` 拿 v0.0.28 旧名树与现名逐字对比，误报「optional peer 被删 / 发布包未登记」                                                                                                                                    | `package-discovery.mjs` 加 `RENAMED_PACKAGE_NAMES` + `normalizeReleaseRecord`（发布树包名与 manifest 依赖键统一映射现名），每族追加；生成物随改名 `--update` 重生成                                                                 |
| 44  | codecov 组件 id      | `.github/codecov.yml` 的 `component_id` 仍为旧名（name/paths 已被规则改名）                                                                                                                                                                     | 改名族 component_id 同步；历史迁移属远端清单（§8.7）                                                                                                                                                                                |
| 45  | website 生成链路     | api 文档为构建期生成物：README 相对链接目标 `](../rx-model)` / `](../rxdb)` 随生成进入文档、zh-Hans 构建判坏链；flatten 描述表键、`sidebars.ts` 的 `dirName: 'api/rxdb*'`、`build-website.test` 断言均未随改名                                  | README 链接目标改 rx\*；描述表改名族键 + 补 model 族；sidebars 改名族条目；断言 `includes('rx')`；`website:test` 101/101                                                                                                            |
| 46  | 发布消费者探针       | `release-consumers.mjs` 模板串里 `path.join(nodeModules, '@aiao', 'rxdb')` 被规则①连带改成 `'', 'rx'`（期望路径丢了 scope），probe 断言「核心不止一份」；ci/extras 红                                                                           | 恢复为 `'@aiao', 'rx'`；同一模板串里的 `require.resolve` / walk 收集路径核对无误                                                                                                                                                    |
| 47  | 审计 spec 包名       | A-4 改名后 spec fixture 仍用旧名：tree-adapter-dependencies（`rxdb-adapter-${adapter}/`）、working-tree-suite-callsites `V1_ADAPTER_PACKAGES`、plan-test-lanes spec 的 supabase 项目名、package-skill fixture 与 `\|rxdb-adapter-pglite\|` 断言 | 全改 rx-adapter-\*；`test-scripts` 650/650 绿                                                                                                                                                                                       |
| 48  | requirements 死链    | 5 个 story 的证据表基线链接指向 `api-baseline/rxdb-adapter-*.json`（US-022/023/024/211/215），另 4 个 story（US-209/210/212/703）同型链接未进 reqcons 告警                                                                                      | 链接随基线文件名改 rx-adapter-\*；`audit:requirements --check` 绿                                                                                                                                                                   |
| 49  | 生成物内嵌旧名       | `generate-llms.test.mjs` 断言正则 `rxdb-adapter-pglite`；`rxdb-devtools-panel/tsconfig.typecheck.json` 的 ng-packagr 声明文件路径 `types/aiao-rxdb-model-angular.d.ts`（manifest 改名后产物名同步变）                                           | 正则改 rx-adapter-pglite；typecheck 路径改 `aiao-rx-model-angular.d.ts`（panel typecheck 本地复验绿）                                                                                                                               |
| 50  | 包 README 兄弟链接   | `rxdb-plugin-tree-*` README 的 `](../rxdb-{angular,react,vue})`、`rx-adapter-{sqlite,sqliteai}` 的 `](../rx-adapter-sqlite-core)`：目标包已改名，typedoc 复制失败后链接原样进生成页，zh-Hans 构建判坏链（A-3 的 website-preview 红）            | 链接目标改现名；未改名家族（rxdb-plugin-\*）链接保持不动，留到 A-5 随族改                                                                                                                                                           |
| 51  | en 语言树（i18n/en） | `website/i18n/en/.../current/api/` 是 committed 的英文快照（PR #239 批量入仓，无自动同步）：目录名、`/api/rxdb*/README.md` 绝对链接、包内相对链接全部指向旧名；zh 构建坏链此前挡住 en 构建，en 的错误被掩盖                                     | 已改名族目录 git mv、链接按族扫改；**豁免**：`#` 后锚点（成员名如 `#getrxdb`）、含 `://` 的外部 URL（github.com/aiao-io/aiao 仓库名）、`rxdb.aiao.io` 域名、API 名（`rxdb_adapter_mutations` 函数页）；未改名家族目录与链接留到 A-5 |

## 9. 远端切换验收

- [ ] PR #267 合入 `main` 并通过要求的 CI。仓库切换到 `aiao-io/aiao` 后，复验旧地址转发、分支保护、Dependabot 路径和 Codecov OIDC 上传。核对 Codecov 组件对应的历史数据。
- [ ] 将新站点构建部署到 Pages `rx` 项目，核对 DNS、TLS、两种语言的迁移页和 API 链接。为旧域名配置长期 301，抽查首页和带查询参数的深层文档路径。
- [ ] 验证旧 bundle 隔离策略，按 [发布计划](release-plan.md) 准备 `0.0.30` 并执行 release preflight。完成 npm 验证并核对产物 shasum 后，对应废弃 46 个已发布旧包，核对发布标签。
- [ ] 部署 P2P 前核对线上 Worker、R2 桶和 Supabase 存储对象。涉及切换的资源先验收存量数据可读写，再启用新绑定。
