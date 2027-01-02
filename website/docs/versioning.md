# 版本与 API 稳定性策略

本页定义 Aiao 各包的版本约定、公开 API 范围、废弃周期与破坏性变更审查流程。它同时是仓库内 [`requirements/versioning-policy.md`](https://github.com/aiao-io/aiao/blob/main/requirements/versioning-policy.md) 的对外呈现。

## semver 约定

Aiao 遵循 [semver 2.0](https://semver.org/lang/zh-CN/)：`主版本.次版本.补丁`。

### 0.0.x 阶段（当前）

**`0.0.x` 每一版都可能不兼容，请锁定精确版本。** 公开 API、类型和落盘数据都可能变，`0.0.30` 与 `0.0.31` 就都带有破坏性变更。

```bash npm2yarn
npm install --save-exact @aiao/rx
```

依赖写成 `"0.0.31"` 这样的精确版本，不要写 `~0.0.31` 或 `latest`，重新安装时它们可能换成后面的版本。升级前先读 [CHANGELOG](https://github.com/aiao-io/aiao/blob/main/CHANGELOG.md) 里对应版本的破坏性变更与已知问题，再按[迁移指南](/migration/README.md)修改。

当前发布到哪一版、有哪些包，见[兼容矩阵](/compatibility.md#发布状态)。

### 1.0 之前与之后

整个 `0.x` 期间公开 API 都没有冻结，次版本同样可以包含破坏性变更。1.0 发布即代表进入稳定维护，此后：

- **补丁**（`x.y.z` 的 `z`）：向后兼容的缺陷修复。
- **次版本**（`y`）：向后兼容的新功能。
- **主版本**（`x`）：破坏性变更，只能随主版本发布。

### 统一版本

所有 `@aiao/*` 发布包采用 **fixed release group**，同步同一版本号。升级时应整体升级，不混用不同版本。

### 包之间的依赖

核心 `@aiao/rx` 在别的包里一律是 peer，由你的项目安装，全项目只有一份。其余 `@aiao/*` 有的是 peer，有的是普通依赖，装包时自动带上。

**从 `0.1.0` 起，这些依赖都写精确版本。** 例如 `@aiao/rx-plugin-history@0.1.0` 声明的是 `"@aiao/rx": "0.1.0"`（peer）与 `"@aiao/utils": "0.1.0"`（普通依赖）。每个包只认同一版的其他包，没有锁文件的项目也不会新旧混装。更早的版本写的是 `^<版本>`：`^0.0.33` 本来就只放行 `0.0.33`；候选版 `0.1.0-rc.1` 写的是 `^0.1.0-rc.1`，会收下后面的候选版与 `0.1.x`，混用了不一定有提示。

**把用到的 `@aiao/*` 全部写成同一个精确版本，升级时一条命令一起改：**

```bash npm2yarn
npm install --save-exact @aiao/rx@0.1.0 @aiao/rx-adapter-wa-sqlite@0.1.0 @aiao/rx-plugin-history@0.1.0
```

要带上 `--save-exact`：不带的话，`package.json` 里存的是 `^0.1.0`，下次安装可能换成别的版本。

核心与插件的版本不同时，包管理器会提示，但不一定停下：

| 包管理器 | 什么时候                       | 结果                                                                                                                                                               |
| -------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| npm      | 第一次安装，或只升级了插件     | 报 `ERESOLVE`，装不上                                                                                                                                              |
| npm      | 已经装好的项目里，只升级了核心 | 只有一行警告 `ERESOLVE overriding peer dependency`，照样装完。之后运行 `npm ls @aiao/rx` 会标出 `invalid`                                                          |
| pnpm     | 任何时候                       | 默认只警告 `Issues with peer dependencies found`，照样装完。在 `pnpm-workspace.yaml` 写 `strictPeerDependencies: true` 之后，报 `ERR_PNPM_PEER_DEP_ISSUES`，装不上 |

这是 npm 11、npm 12 与 pnpm 12 的表现。用 pnpm 的，CI 里可以加一步 `pnpm peers check`，版本不一致时以非零状态退出。看到上面任何一种提示，把 `@aiao/*` 全部改成同一个版本。

用 `overrides` 固定过某个 `@aiao/*` 的，升级时一起改，或者删掉：带进来的包现在也是同一个精确版本，不用再固定。

## 公开 API 的范围

「公开 API」= 各包 `src/index.ts`（及其声明的子路径入口）导出的、未标注 `@internal` 的符号。

**不属于**公开 API、可随时变更且不视为破坏性变更：

- 未从包入口导出的内部实现
- 标注 `@internal` / `@alpha` / `@experimental` 的符号
- `dist` 内部文件结构、打包产物布局
- 测试夹具包（如 `@aiao/rx-test`）

框架相关的公开 API 要求 **Angular / React / Vue 三端对称**：单端缺失视为未完成，而非「该端不提供」。

## 废弃周期

1. 计划移除的符号先标注 `@deprecated`，并在 TSDoc 中给出替代方案。
2. 废弃符号至少保留 **一个次版本**（1.0 后为一个主版本周期）再移除。
3. 移除在破坏性版本中进行，并在[迁移指南](/migration/v1.md)记录。

`0.0.x` 期间也有不经过废弃周期的改名与改动，例如 `0.0.30` 的整体改名，以 CHANGELOG 为准。

示例（取自 `@aiao/rx` 的真实导出）：

```typescript
/**
 * @deprecated 保留仅为不破坏导出面：它既不在 {@link AiaoRxEventMap} 里，全仓也没有任何派发点，
 * 订阅它永远收不到东西。要感知远端变化请用 {@link REMOTE_ENTITY_INVALIDATED_EVENT}。
 */
export const REMOTE_CHANGES_PENDING_EVENT = 'REMOTE_CHANGES_PENDING' as const;
```

## 破坏性变更审查流程

公开 API 表面由 **API 基线快照**守护，**主入口与子路径入口同等对待**：

1. 每个公开包在 `requirements/api-baseline/<pkg>.json` 记录导出符号表面，主入口
   （`@aiao/rx-plugin-graph`）与每个子路径入口（`@aiao/rx-plugin-graph/sqlite`）各占一条。
2. CI 在每次变更时用 `scripts/audit/api-surface.mjs --check` 对比基线。
3. 出现未声明的表面变化 → **检查失败**。子路径上少一个导出、或整个子路径入口消失，
   都按破坏性处理，与主入口用同一套分级。
4. 确属预期的变更需：更新基线快照、在 PR 标注是否 breaking、必要时补迁移说明。

:::note `exports` 里的每个子路径入口都在基线里

唯一的例外是无导出表面的资产入口，见下一段。

`api-surface.mjs` 另有一份资产入口白名单（`ASSET_SUBPATHS`）：这类入口（wasm / CSS / worker 脚本）没有导出表面可扫，
只能显式跳过、内容交由供应链审计守护。白名单里有三类：各包的样式文件、
`@aiao/rx-adapter-miniprogram` 的 `./alipay-random-worker.js`、`@aiao/rx-adapter-wa-sqlite` 的 `./wa-sqlite-async.wasm`
与 `./wa-sqlite.wasm`。它双向核对：
登记了包里已不存在的入口，或登记的包已退出扫描范围，同样门禁红。

:::

此外，公开类型另有编译期契约测试（如 `@aiao/rx` 的 `public-type-compatibility` 测试与各包 `public-contract` 消费者），从类型与运行时两个维度防止意外破坏。

## 版本级别如何决定

- 提交遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)：`fix:` → 补丁，`feat:` → 次版本，`feat!:` / `BREAKING CHANGE:` → 主版本。
- 发布由维护者在版本标签上手动触发，审批后由 GitHub Actions 执行；版本号在 0.x 阶段显式指定（Nx 在 major 为 0 时会把 `feat:` 降为补丁）。
- API 基线出现破坏性 diff 时 PR 检查失败；破坏性改动须在 changelog 如实声明并附迁移页，不依赖提交是否标注 breaking。

涉及系统 schema 或 change codec 的版本还要通过迁移发布清单和门禁：
`pnpm nx run @aiao/source:migration-release-gate`（PR CI 每次都会运行）。迁移版本缺少已发布的桥接 tag 或旧 bundle 隔离策略时，门禁失败。

## 实验性层级

下列能力不在 1.0 的兼容承诺内，破坏性变更只需在 changelog 与迁移指南注明：

- `@aiao/rx-adapter-miniprogram` 整包（微信 / 抖音 / 支付宝逻辑层，抖音与支付宝 Android 真机未验证，不保证崩溃恢复）
- `@aiao/rx-taro` 整包（Taro 4.3 vite 构建插件，只承诺 Taro 4.3.x；`./vite` 的支付宝组装只覆盖一部分构建前提）
- `@aiao/rx-adapter-http` 的 `changeFeed` SSE 变更通知（缺省关闭）
- `@aiao/rx-plugin-search` 在 `wa-sqlite` 与小程序上的全文搜索（`unverified`，当前直接抛 `SearchUnsupportedAdapterError`）
- `@aiao/rx-plugin-querycache` 的 `QueryCacheEngine` 直接实例化（`@experimental`）

其余公开入口进入 1.0 冻结范围。维护者视角的完整清单见仓库 `requirements/versioning-policy.md`。

## 参考

- [迁移指南](/migration/README.md)
- [兼容矩阵](/compatibility.md)
