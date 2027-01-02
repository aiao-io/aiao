# 版本与 API 稳定性策略

> 本文是维护者视角的**真相源**。面向用户的对外呈现见 [website/docs/versioning.md](../website/docs/versioning.md)，两者内容应保持一致。

## 1. semver 约定

遵循 [semver 2.0](https://semver.org/)。当前处于 `0.x`，公开 API 尚未冻结。已发布版本与下一次迁移基线统一见 [release-plan](release-plan.md)，不在策略文档重复维护。1.0 发布即进入稳定维护。

所有 `@aiao/*` 采用 Nx **fixed release group**，工作区内同号（`nx.json` › `release.projects: ["packages/*"]`）。
包之间的依赖写 `workspace:*`，`pnpm pack` / `pnpm publish` 时改写成精确版本（owner 2027-01-01 定，此前是 `workspace:^`；理由见 [US-602 依赖写法](stories/tooling/US-602-ai-comprehensible-artifacts.md#技术笔记)）；核心 `@aiao/rx` 一律放 peer。源码写法由 `pnpm audit:package-graph` 守，产物由 `release-pack` 与 `release-consumers` 守。第三方依赖不受这条约束。使用方怎么装和升级，见[对外页「包之间的依赖」](../website/docs/versioning.md#包之间的依赖)。
同号不等于所有包的每个历史版本都已发布；产物与登记偏差见 [release-plan 开项：版本漂移](release-plan.md#开项版本漂移)。

## 2. 公开 API 范围

「公开 API」= 各包 `src/index.ts`（及声明的子路径入口）导出的、未标注 `@internal` 的符号。

**排除**（可随时变更，不算破坏性）：

- 未从入口导出的内部实现
- `@internal` / `@alpha` / `@experimental` 符号
- `dist` 内部文件布局与打包产物
- 测试夹具包 `@aiao/rx-test`（非产品 API，故也不纳入 TypeDoc 与 API 基线）

框架公开 API 要求 **Angular / React / Vue 三端对称**（AGENTS.md 铁律）。

## 3. 废弃周期

1. 计划移除的符号先标 `@deprecated`，TSDoc 给出替代方案。
2. 至少保留一个次版本（1.0 后为一个主版本周期）。
3. 移除只在破坏性版本进行，并在 `website/docs/migration/v1.md` 记录。

## 4. API 表面守护机制

分三层，从弱到强：

| 层             | 机制                                                                                                               | 位置                                                      |
| :------------- | :----------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------- |
| 编译期类型契约 | `public-type-compatibility` 类型测试                                                                               | `packages/rx/src/__tests__/contracts/`                    |
| 发布产物契约   | `public-contract` 消费者 + `verify-public-contract.mjs`（检测 `.d.ts` 工作区路径泄漏、`.ts` 源码引用、导出名清单） | 各包 `public-contract/` + `scripts/`，接入 `build` target |
| 导出表面基线   | `scripts/audit/api-surface.mjs` 对比 `requirements/api-baseline/<pkg>.json`                                        | CI `--check`                                              |

### 基线工作流

- 每个公开包在 `requirements/api-baseline/<pkg>.json` 记录排序后的导出符号表面，
  格式为 `{ entries: { ".": [...], "./testing": [...] } }` —— **主入口与每个子路径入口各占一条**。
- CI 运行 `node scripts/audit/api-surface.mjs --check`；出现未声明的表面变化即失败。
- 预期内的变更：`node scripts/audit/api-surface.mjs --update` 重新生成基线，PR 标注是否 breaking，必要时补迁移说明。
- 分级对子路径与主入口一致：**入口整体消失**或符号 removed / kind changed = 破坏性（需迁移说明）；
  仅新增入口或新增符号 = 基线漂移（跑 `--update` 即可）。

### 子路径入口的源入口声明

入口 → 源文件的**唯一真相源**是 `package.json` › `exports` › `@aiao/source`（[US-601](stories/tooling/US-601-subpath-api-surface-baseline.md)）。
它是构建期条件——Node 的运行时解析器不认识这个条件名，指向 `.ts` 不影响 `types` / `import` / `default`
仍落在可执行的 dist 产物上（由 [package-runtime-conditions.mjs](../scripts/audit/package-runtime-conditions.mjs) 的白名单守护）。

新增子路径入口时必须同时补上该条件，否则 `--check` 与 `--update` **两种模式都硬失败**：
`--update` 若带着解析不了的入口继续写基线，等于把一个公开入口静默从快照里删掉。
源入口写错路径同样硬失败，不降级为「零导出」——否则整个入口被删会被记成「表面无变化」。

> **唯一的例外：无导出表面的资产入口。** 二进制 / CJS 子路径没有 TS 源可解析，只能登记在
> [api-surface.mjs](../scripts/audit/api-surface.mjs) 的 `ASSET_SUBPATHS` 白名单里显式跳过，
> 内容交由供应链审计守护。白名单双向核对：登记了包里已不存在的入口、或登记的包已退出扫描范围，同样门禁红。
>
> 登记的有三类：各包的样式文件、`rx-adapter-miniprogram` 的 `./alipay-random-worker.js`、
> `rx-adapter-wa-sqlite` 的 `./wa-sqlite-async.wasm` 与 `./wa-sqlite.wasm`。完整清单以 `ASSET_SUBPATHS` 为准，这里不另抄。
> 两个 wasm 的来源由 [wa-sqlite-integrity.mjs](../scripts/audit/wa-sqlite-integrity.mjs) 钉死，
> 产物里的文件由 [wa-sqlite-bundle.mjs](../scripts/audit/wa-sqlite-bundle.mjs) 核对哈希。
>
> `@aiao/rx-test` 的子路径不在此列——整包已排除，非产品 API。
> 对外呈现见 [website/docs/versioning.md](../website/docs/versioning.md)。

## 5. 版本级别决策

- 提交遵循 [Conventional Commits](https://www.conventionalcommits.org/)：`fix:`→补丁，`feat:`→次版本，`feat!:` / `BREAKING CHANGE:`→主版本。
- 版本号由 Nx Release 推算（`nx.json` › `release.version.conventionalCommits`），**什么时候发由 owner 决定**：
  在发布标签上手动运行 `publish.yml`，审批之后才发布（见 [release-plan](release-plan.md)）。
  **0.x 例外**：nx 的 `adjustSemverBumpsForZeroMajorVersion` 默认为 `true`，major 为 0 时 `feat:` 实际落 patch，
  推算结果可能撞上已发布版本，所以 0.0.x 阶段版本号由 owner 显式指定（0.0.26 即如此）；
  改该开关是全仓库版本策略决定，不随发布顺手做。
- API 基线出现破坏性 diff → PR CI 的 `--check` 失败。提交是否标注 breaking 不影响 nx 之外的任何检查，
  所以破坏性改动须在 changelog 如实声明并附迁移页（见 [release-plan 约束 12 修订](release-plan.md#约束-12-修订破坏性改动如实声明)）。

涉及系统 schema 或 change codec 的发布还必须通过 `requirements/migration-release.json`
清单和 `pnpm nx run @aiao/source:migration-release-gate`（PR CI 每次都会运行）。`kind=migration` 的清单需要已发布、
在 HEAD 祖先链上的桥接 tag，以及已启用的旧 bundle 隔离策略，缺失时门禁失败；`kind=bridge` / `normal` 不校验这些。
本仓库历史从 0.0.30 的根提交开始，之前的桥接版本（v0.0.29）不在仓库里，由门禁冻结的发布常量作证，
见 [release-plan 桥接锚点定案](release-plan.md#桥接锚点定案)。

## 6. 实验性层级（1.0 冻结范围之外）

全部公开包同号（清单见 `packages/`，除 `rx-test` 外都受 API 基线保护），但**不是每个入口都进 1.0 的兼容承诺**。下列能力标为实验性：破坏性变更不受第 3 节废弃周期约束，
只需在 changelog 与迁移指南注明。1.0 发布前必须把这份清单与 TSDoc `@experimental` 标注、各包 README 对齐。

| 能力                                                          | 为什么是实验性                                                                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `@aiao/rx-adapter-miniprogram` 整包                           | 微信 / 抖音 / 支付宝逻辑层（抖音与支付宝 Android 真机未验证，将由 US-251 移除）、强制单连接、不保证崩溃恢复（US-209）    |
| `@aiao/rx-taro` 整包                                          | 依赖 Taro 未文档化的 `modifyRunnerOpts` 配置形状，只承诺 Taro 4.3.x；`./vite` 的支付宝组装只覆盖一部分构建前提（US-219） |
| `@aiao/rx-adapter-http` 的 `changeFeed`（SSE 变更通知）       | 缺省关闭；协议只有参考后端一个实现                                                                                       |
| `@aiao/rx-plugin-search` 在 `wa-sqlite` / 小程序上的 FTS      | backend-registry 登记为 `unverified`，抛 `SearchUnsupportedAdapterError`，转正要重编 wasm 或真机实测                     |
| `@aiao/rx-plugin-querycache` 的 `QueryCacheEngine` 直接实例化 | `@experimental`，只有 `SyncType.QueryCache` 经 `getRepository` 的间接路径是稳定面                                        |

不在表内的公开入口默认进入 1.0 冻结范围。新增实验性入口必须同时改本表、对外呈现（[website/docs/versioning.md](../website/docs/versioning.md)）与 TSDoc。

## 7. 覆盖率与质量门禁（关联）

见 [.agents/skills/coverage-gate](../.agents/skills/coverage-gate/SKILL.md) 与 `scripts/audit/coverage-check.mjs`：硬门槛是固定阈值（核心包四指标 ≥90%、其余 ≥80%），`coverage-baseline.json` 记录每包上次实测值，仅用于「比上次低了」的非阻塞提示。
