---
id: US-251
title: 小程序只支持微信：移除抖音与支付宝宿主
status: Backlog
priority: High
epic: epic-004-future-features
created: 2026-12-31
updated: 2026-12-31
tags: [adapter, miniprogram, taro, wechat, douyin, alipay, breaking]
---

# 用户故事：小程序只支持微信

## 作为/我想要/以便

**作为** 在小程序里用 AiaoRX 的开发者
**我想要** 小程序适配器与 Taro 插件只登记微信，其他平台在构建或打开数据库时直接报错
**以便** 文档写支持的就是持续验证过的，不会照着「实验性支持」选了抖音或支付宝，上线才发现没有人在维护

## 决定

owner 2026-12-31 决定小程序只保留微信。[US-211](../../archive/adapter/US-211-multi-miniprogram-platforms.md) 随之撤回并归档，依据与重新立项的条件见 [epic-004](../../epics/epic-004-future-features.md#撤回的故事)。

## 现状

1. **登记了三个平台。** [`MINI_PROGRAM_PLATFORM_IDS`](../../../packages/rx-adapter-miniprogram/src/mini-program.interface.ts) 是 `wechat`、`douyin`、`alipay`。后两个只在开发者工具与 iOS 真机上走查过，Android 都没有验证；支付宝还依赖未写进官方文档的能力（[`AlipayUndocumentedCapabilityError`](../../../packages/rx-adapter-miniprogram/src/hosts/alipay-capability.ts)）。
2. **已经公开发布。** 包入口导出 [`createDouyinMiniProgramHost`](../../../packages/rx-adapter-miniprogram/src/hosts/douyin.ts)、[`createAlipayMiniProgramHost`](../../../packages/rx-adapter-miniprogram/src/hosts/alipay.ts)、[`createAlipayWasmRuntime`](../../../packages/rx-adapter-miniprogram/src/hosts/alipay-wasm.ts) 等，另有子路径 `./alipay-random-worker.js`。移除是破坏性改动。
3. **构建侧也分了平台。** `@aiao/rx-taro` 的插件支持 `weapp` / `tt`，`./vite` 另支持 `alipay`，见 [`realmVitePlugin()`](../../../packages/rx-taro/src/realm-plugin.ts) 与 [`miniProgramAssetsVitePlugin()`](../../../packages/rx-taro/src/assets-plugin.ts)。
4. **还有专用的应用。** `apps/` 下有支付宝探针及其 e2e、抖音 spike 三个项目，demo 另有 `build-tt`、`build-alipay` 等目标。

## 范围边界

### In Scope

- 适配器只登记 `wechat`；删掉抖音、支付宝的宿主、类型、错误类、随机数 Worker 与对应子路径
- `@aiao/rx-taro` 的插件、`./vite`、`./runtime` 只认 `weapp`，删掉只为 `tt` / `alipay` 存在的构建插件与分支
- 删掉三个专用应用，demo 去掉抖音与支付宝的脚本、目标与平台分支；Taro 补丁里只为支付宝加的部分、CI 分片权重一起清掉
- 其他包里只为这两个平台写的兼容分支：微信也用得到的留下，只有它们用的删掉
- 迁移说明、变更记录与全部公开文档的口径

### Out of Scope

- 微信宿主的行为、能力上限与错误文案：不变
- 新增百度、QQ、京东或其他小程序平台
- 宿主契约 `MiniProgramHost` 本身：微信在用，留下；不为了「只剩一个平台」把它拆掉重写
- 微信开发者工具与真机上的人工走查：归 [US-219](./US-219-taro-plugin.md)

## 验收标准

| #   | 前置条件                                               | 操作                                                  | 预期结果                                                                                      | 状态 |
| --- | ------------------------------------------------------ | ----------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---- |
| 1   | 平台 id 为 `douyin` 或 `alipay` 的宿主                 | 打开数据库                                            | 抛 `MiniProgramUnknownPlatformError`，信息写明只支持微信；不会当成微信继续跑                  | ⬜   |
| 2   | 构建后的 `@aiao/rx-adapter-miniprogram`                | 读公开 API 基线与包导出                               | 没有抖音、支付宝的符号，没有 `./alipay-random-worker.js`；微信的导出一个不少                  | ⬜   |
| 3   | Taro 项目装了 `@aiao/rx-taro`                          | 以 `tt`、`alipay` 构建；给 `./vite` 传 `tt`、`alipay` | 构建期报错，信息写明只支持 `weapp`；不产出能跑一半的包                                        | ⬜   |
| 4   | 同一份 demo 源码                                       | 改前、改后各构建一次 weapp，跑 `verify-dist`          | 断言全绿；产物的差异只来自删掉的平台分支，逐个文件说明                                        | ⬜   |
| 5   | 仓库                                                   | 按 `douyin`、`alipay`、`抖音`、`支付宝` 全文搜索      | 只剩归档的需求、可行性矩阵、评审记录、历史变更记录与迁移说明；代码、测试、CI 与现行文档里没有 | ⬜   |
| 6   | 用着抖音或支付宝的应用                                 | 读变更记录与迁移说明                                  | 标为破坏性改动，列出移除的包入口、子路径与 Taro 平台；写明没有替代、可以停在哪个版本          | ⬜   |
| 7   | 适配器文档、Taro 文档、兼容矩阵、能力矩阵、两份 README | 阅读中文与英文                                        | 小程序一律写「仅微信，实验性」，不再写「微信 / 抖音 / 支付宝」                                | ⬜   |
| 8   | 三个专用应用与各处配置                                 | `pnpm nx graph`、`pnpm test-all`、CI 分片脚本的用例   | 项目图里没有这三个应用，没有悬空的目标、路径与锁文件条目；门禁全绿                            | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 技术笔记

- 随 0.1.0 发：破坏性改动放在次版本。赶不上就顺延到下一个次版本，不放进补丁版本。
- [可行性矩阵](./miniprogram-platform-feasibility.md)留在原处：适配器的用例与文档都读它，里面的判定过程以后重新立项时还用得上。改成「只有微信在支持，其余为历史调研」。
- 平台判断要改成「登记的只有微信」，不要改成「凡是给了宿主就当微信」：后者会让形状相近的 `tt` 悄悄跑进微信路径。
- `@aiao/rx-taro` 的 realm 绑定是为抖音、支付宝写的；删之前先确认微信产物没有用到它。
- US-219 AC#2、#5、#12、#15 是抖音、支付宝构建的验收，随本故事失效，做完时在 US-219 里注明。

## 实现文件

- `packages/rx-adapter-miniprogram/` — 平台登记、宿主、导出、README
- `packages/rx-taro/` — 构建插件、运行时入口、README
- `apps/dev-rx-miniprogram/`、`apps/dev-rx-miniprogram-e2e/` — demo 与用例
- `apps/dev-rx-miniprogram-alipay-probe/`、`apps/dev-rx-miniprogram-alipay-probe-e2e/`、`apps/dev-rx-miniprogram-douyin-spike/` — 删除
- `patches/`、`scripts/ci/` — Taro 补丁与 CI 分片
- `website/docs/adapters/miniprogram.md`、`website/docs/frameworks/taro.md`、`website/docs/compatibility.md`、`website/docs/migration/`、`requirements/capability-matrix.md`、`requirements/versioning-policy.md`

## References

- [US-209 微信小程序 wa-sqlite 适配器](./US-209-miniprogram-adapter.md)
- [US-211 多端小程序宿主（已归档）](../../archive/adapter/US-211-multi-miniprogram-platforms.md)
- [US-219 Taro 插件](./US-219-taro-plugin.md)
