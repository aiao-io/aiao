---
id: US-607
title: 用 GitHub Actions 发布 npm 包
status: In Progress
priority: High
epic: epic-007-public-api-gates
created: 2026-12-31
updated: 2026-12-31
tags: [tooling, release, ci, npm]
---

# 用户故事：用 GitHub Actions 发布 npm 包

## 作为/我想要/以便

**作为** 发布平台包的维护者
**我想要** 在版本标签上点一次运行、审批一次，就由 GitHub Actions 把全部公开包发到 npm
**以便** 发布不占用本机，也不用守着终端反复确认 2FA，发出去的一定是校验过的那一份

## 背景

[US-603](US-603-manual-release-preflight.md) 的手工入口在维护者的电脑上重建、校验、发布，73 个包逐个发，登录约 2 小时失效，2FA 每 5 分钟要一次。
npm 的 trusted publishing 让 GitHub Actions 用自己的身份换取一次性凭据，仓库里不用存 npm 令牌。

产品负责人 2026-12-31 定：第一次真实发布用候选版 `0.1.0-rc.1`，发到 `next`，不等正式的 `0.1.0`（[发布计划](../../release-plan.md#先发-010-rc1)）。

## 范围边界

### In Scope

- `publish.yml`：只在 `v*` 标签上手动运行，默认演练；校验、打包、发布分在不同任务里，只有发布任务换得到 npm 凭据
- 使用方检查（[US-606](US-606-downstream-verified-before-release.md)）在本机跑，结论写成提交状态，流水线核对
- 给全部公开包登记 trusted publisher 的脚本
- 保留 `pnpm run publish`，用于本地 Verdaccio、含新包的版本与紧急情况

### Out of Scope

- 推标签就自动发布、自动决定版本号
- 在公开的 Actions 里读闭源仓库
- 发布 `private` 的包、Rust crate 与桌面安装包

## 验收标准

| #   | 前置条件                                                                     | 操作                 | 预期结果                                                        | 状态 |
| --- | ---------------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------- | ---- |
| 1   | 在分支上运行；标签与包版本不一致；标签被移走；提交不在 `main` 上             | 运行 `publish.yml`   | 装依赖之前停下，写明原因                                        | ✅   |
| 2   | 这个提交没有使用方检查通过的状态，或状态查的是别的版本                       | 正式发布             | 停下，写明在本机跑哪条命令；状态与日志里没有闭源仓库的名字      | ✅   |
| 3   | `npm` 环境不存在、没有审批人、不限定只有 `v*` 标签能部署，或管理员能跳过审批 | 正式发布             | 停下，不会因为 GitHub 自动建了空环境而直接发布                  | ✅   |
| 4   | 查看工作流                                                                   | 对照各任务的权限     | 只有发布任务进入 `npm` 环境；它不安装依赖，不执行包里的脚本     | ✅   |
| 5   | 打包之后清单或文件被换过、目录里多了文件                                     | 发布                 | 核对摘要时停下                                                  | ✅   |
| 6   | 有的包已经发布；有的包 npm 上还没有                                          | 续发                 | 内容相同的跳过；有一个内容不同，或有一个是新包，就一个也不发    | ✅   |
| 7   | 登记到一半断了；已有别的登记，包括与正确的那条并存；登记失效                 | 运行 `release:trust` | 重跑跳过已登记的；别的登记不动，停下说明；`--recreate` 删掉重建 | ✅   |
| 8   | 环境与登记都做好                                                             | 在标签上演练         | GitHub 上每个任务都绿，计划列出全部公开包，没有写 registry      | ⬜   |
| 9   | 同上，owner 审批                                                             | 正式发布一个版本     | 全部公开包以同一版本上线，标签正确，npm 页面有来源证明          | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

AC#8、AC#9 要在 GitHub 与 npm 上真实运行，本机验不了。

## 当前实现

操作步骤见 [CONTRIBUTING「正式发布入口」](../../../CONTRIBUTING.zh-CN.md#正式发布入口)与[「首次设置自动发布」](../../../CONTRIBUTING.zh-CN.md#首次设置自动发布)。下面是选择与理由：

- **全量校验直接用 `ci-template.yml` 的全量模式。** 它的 lint、typecheck、test、test-memory、test-browser、build、e2e 都包含 `pnpm test-packages` 要跑的全部项目，没有缺口。
- **`verify` 也写着 `id-token: write`，但换不到 npm 凭据。** `ci-template.yml` 的 `coverage` 要用它向 Codecov 证明身份，调用方不给，GitHub 就不启动整个工作流。挡住它的是登记里的环境名：npm 只认在 `npm` 环境里运行的任务，而只有发布任务进入那个环境。所以登记脚本不提供省略环境名的参数。
- **发布任务不相信下载到的文件。** 同一次运行里的任务都能覆盖产物，所以清单的 sha256 走打包任务的输出，不放在产物里。
- **续发只用同一批文件。** 重新构建不保证逐字节相同，所以失败后用 Re-run failed jobs。打包任务在上传之前先对一遍线上内容，内容不同就停在这里。误点 Re-run all jobs 之后就续发不了：再点 Re-run failed jobs 会先重新打包，又停在同一处，只能换新版本号。打包任务不去取上一次尝试留下的文件：同一次运行里跑测试的任务也能覆盖产物，照取回的文件重算摘要，上一条的核对就失去意义。
- **使用方检查没通过也写状态。** 否则同一个提交上早先那次「通过」还在，流水线会照它放行。检查没跑完（例如网络中断）则不写。
- **这条状态不是防篡改的边界。** 有写权限的人都能写，它防的是忘了跑。防未授权发布靠 `npm` 环境的审批人、标签规则与「管理员不能跳过审批」。GitHub 默认允许管理员跳过，所以流水线也查这一项。仓库管理员仍能改这些规则，这一层防不住。
- **先查环境规则。** 引用不存在的环境时，GitHub 会自动建一个没有规则的，那样一运行就直接发布。
- **每一条登记都要一致。** 一个包最多可以同时有 10 条登记，每条都能换到发布凭据；多出一条没写环境的，挡住 `verify` 的那道环境名就没用了。文件名、仓库、环境、发布权限有一项不同就停下，不自动删，列出删掉它的命令。
- **有新包就整批手工发。** 新包登记不了，流水线发到它一定失败，前面的包却已经发出去了。所以打包任务先查，npm 上没有的包有一个就停；`pnpm run publish` 不能只发一部分包，这个版本整批用它发。
- **失效的登记查不出来。** 登记后 2 天内没有发布成功就失效，`npm trust list` 不显示这一点，只有发布时换不到凭据才知道。报错里写明重建的命令。

## 验收证据

规则的用例不联网，随 `pnpm test-scripts` 跑：

- **AC#1～3**：`scripts/release-check.spec.mjs`、`scripts/release-downstream/status.spec.mjs`；标签之外的运行由 `scripts/ci/publish-workflow.spec.mjs` 核对第一步。
  另在 `v0.0.33` 的检出上对真实仓库只读跑过：标签一项通过；使用方状态与 `npm` 环境都还没有，按预期停下。
- **AC#4**：`scripts/ci/publish-workflow.spec.mjs`。
- **AC#5、AC#6**：`scripts/release-manifest.spec.mjs`、`scripts/publish-tarballs.spec.mjs` 用替身 npm 跑真实脚本。
  另用真实的 npm 与本地 Verdaccio 走过发布、重跑、续发、内容不同与文件被换，记录见 [US-607-evidence.md](US-607-evidence.md)。
- **AC#7**：`scripts/npm-trust.spec.mjs` 用替身 npm。登记命令的参数用真实的 `npm trust github … --dry-run` 核对过，没有真的登记。

全部 73 个包的重建与打包、`npm trust` 的真实登记、GitHub 上的运行都还没有做过。

## 实现文件

- `.github/workflows/publish.yml`
- `scripts/release-check.mjs`、`scripts/release-pack.mjs`、`scripts/publish-tarballs.mjs`、`scripts/release-manifest.mjs`
- `scripts/release-downstream/status.mjs`、`scripts/release-downstream-gate.mjs` — `--report`
- `scripts/npm-trust.mjs`、`scripts/npm-version.mjs`
- `scripts/publish-diagnosis.mjs` — `explainPipelineFailure`

## References

- [epic-007](../../epics/epic-007-public-api-gates.md)
- [US-603 手工发布入口的提交与校验结果一致性](US-603-manual-release-preflight.md)
- [US-606 发版前所有使用方升级到候选版并测试通过](US-606-downstream-verified-before-release.md)
- [发布计划](../../release-plan.md#执行顺序)
- [npm trusted publishing](https://docs.npmjs.com/trusted-publishers)
