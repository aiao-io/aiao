---
id: US-606
title: 发版前所有使用方升级到候选版并测试通过
status: In Progress
priority: High
epic: epic-007-public-api-gates
created: 2026-12-31
updated: 2026-12-31
tags: [tooling, release, preflight, downstream]
---

# 用户故事：发版前所有使用方升级到候选版并测试通过

## 作为/我想要/以便

**作为** 发布平台包的维护者
**我想要** 发版命令自己确认 aiao-io 里每一个使用方都已经升级到候选版、测试全绿
**以便** 问题在发版之前暴露，而不是等某个产品升级时才发现

## 背景

产品负责人 2026-12-31 定：发版前，aiao-io 里所有在维护、用到平台包的库和应用都要先升级完成、测试通过，有一个没过就不发（[D-60](../../../rx-admin-template/requirements/decisions.md#d-60模板拆到自己的仓库-aiao-admin-template) 第 3 项）。

以前是先发版、再逐个升级。有的使用方因此落下了：扫描时 aiao-bom 停在 0.0.31，三个 todo 示例停在 0.0.30。[US-603](US-603-manual-release-preflight.md) 的前置检查只看本仓库。

## 范围边界

### In Scope

- 使用方清单，和每次发版时对 aiao-io 全部未归档仓库的扫描：用到平台包却没登记的，同样挡住发版
- 候选版 `x.y.z-rc.N`：发到 npm 的 `next`，使用方开升级 PR，跑自己平时的 CI
- `release:preflight` 读每个使用方升级 PR 的结果，不齐就停下；用流水线发布时，同一道检查在本机跑，结论写成提交状态（[US-607](US-607-publish-from-github-actions.md)）
- 使用方那边的准备：版本检查认得候选版；没有测试的示例补一条浏览器用例；落后的先升到当前版本

### Out of Scope

- 自动发版（见 US-607），或替使用方自动开 PR、合并 PR
- 阻止有人绕过仓库入口直接执行 `npm publish`（与 US-603 相同）
- 个人账号下的仓库、只存在于某条分支上的使用方：扫描只看 aiao-io 各仓库的默认分支

## 验收标准

| #   | 前置条件                                                                      | 操作               | 预期结果                                                                                                             | 状态 |
| --- | ----------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 某个使用方没有升级 PR；或 PR 上有任务失败、被跳过、被取消、还没跑完           | 发正式版           | 任何写入 registry 的动作之前停下，点名是哪个仓库、哪个任务                                                           | ✅   |
| 2   | aiao-io 里出现一个用到平台包、却没登记的仓库                                  | 发正式版或候选版   | 停下并点名；登记之后才继续。只有两种理由可以排除：已停止维护，或只是名字匹配、并不使用平台包；在维护的使用方不能排除 | ✅   |
| 3   | 扫描读不全：没有登录、权限不够、文件列表被截断、接口报错                      | 发版               | 重试之后仍不全就停下，不当作通过                                                                                     | ✅   |
| 4   | 使用方的锁文件里混着别的平台版本，或装着带「未发布」标记的协作包              | 发正式版           | 停下，写明是哪个仓库的哪个包                                                                                         | ✅   |
| 5   | 候选版发出之后又改了代码                                                      | 发正式版           | 停下，要求再出一个候选版；只差版本号、生成的包知识与文档时放行                                                       | ✅   |
| 6   | 候选版没有指定 `next`、正式版指定了 `next`，或当前提交不是远端标签指向的提交  | 发布               | 拒绝，写明原因                                                                                                       | ✅   |
| 7   | 一个使用方依赖另一个使用方的提交，例如 aiao-desktop 用 aiao-vscode 的固定提交 | 发正式版           | 两边的提交对不上时停下                                                                                               | ✅   |
| 8   | 三个 todo 示例                                                                | 在各自的 CI 上运行 | 有一条浏览器用例：新增、完成、删除、刷新后数据还在                                                                   | ✅   |
| 9   | 全部使用方通过；本仓库在候选标签上的 `main` 全量、部署验收与协作包基准也绿    | 发布 0.1.0         | 打印每个使用方的提交、运行地址与重跑次数，然后发布                                                                   | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

没有跳过这道检查的开关。

AC#1～AC#7 是本仓库这一侧，AC#8 在三个示例仓库里，都已完成。AC#9 在发布 0.1.0 时做。先发的 `0.1.0-rc.1` 只为走通自动发布，正式版之前另出候选版，AC#9 按那一个算（[发布计划](../../release-plan.md#先发-010-rc1)）。

## 使用方

2026-12-31 扫描 aiao-io 各仓库的 `package.json` 得到（aiao-bom 与示例两行按 2027-01-01 的默认分支更新）：

| 使用方                                    | 现在的版本 | 靠什么证明                                     | 出候选版之前还差什么                                                                   |
| ----------------------------------------- | ---------- | ---------------------------------------------- | -------------------------------------------------------------------------------------- |
| aiao（含 Admin 模板，搬走前）             | —          | 候选标签上的 `main` 全量、部署验收与协作包基准 | 手动触发的全量没有先例，先在 `main` 上试一次                                           |
| aiao-media                                | 0.0.33     | CI 的 `gate`                                   | 版本检查认得 `-rc.N`；0.1.0 的数据库升级（新迁移、升级包、对象名清单），这是最大的一项 |
| aiao-vscode                               | 0.0.33     | CI 的 `gate`                                   | 有一条 300 毫秒的耗时用例会偶发变红，先写明重跑规则                                    |
| aiao-desktop                              | 0.0.33     | 两个工作流的九个任务，没有汇总任务             | 排在 aiao-vscode 之后，用它升级 PR 的提交                                              |
| aiao-model-design                         | 0.0.33     | CI 的 `gate`                                   | —                                                                                      |
| aiao-bom                                  | 0.0.33     | CI 的 `gate`                                   | 发布清单检查认得 `-rc.N`，随候选版的升级 PR 一起合入                                   |
| aiao-enterprise（闭源）                   | —          | 它自己仓库的 CI                                | 记在该仓库                                                                             |
| 三个 todo 在线示例（React、Vue、Angular） | ^0.0.33    | CI 的 `gate`，带一条浏览器用例                 | 正式版上 npm 之后才能合并，StackBlitz 直接打开它们的主分支                             |

改名前的平台仓库 aiao-io/rxdb 会被扫到，但不是使用方：归档，或写明理由排除。模板搬走之后，aiao-admin-template 会被扫描发现并要求登记。

## 技术笔记

选候选版上 npm、由使用方跑自己的 CI，而不是把打好的文件发给每个仓库：

- 使用方测的就是用户会装的东西：npm 上的包、正常的锁文件、Rust 包要用的 git 标签。用文件替换要逐个覆盖依赖闭包里的每个包，aiao-media 的锁文件检查也会拒绝。
- 不需要跨仓库的令牌。发版本来就是维护者在本机执行的命令，用本机的 `gh` 登录就读得到各仓库的结果。
- 不把正式版先发到 `next` 再转正：npm 不允许重用版本号，一旦不通过，这个版本号就废了。

SQL 里的版本字符串在候选版里就写正式版本号，候选版到正式版之间 SQL 不变。

发版当天的次序：本仓库自己的运行先跑完；再是 aiao-vscode、aiao-model-design、aiao-bom 与示例；然后是 aiao-media 与 aiao-desktop；最后是 aiao-enterprise。各仓库共用 20 个并发，修红的几轮在复刻仓库里跑，只认 aiao-io 里的结果。平台有修复就出新的候选版，所有使用方重跑。

## 当前实现

操作步骤见 [CONTRIBUTING「使用方先升级并测试通过」](../../../CONTRIBUTING.zh-CN.md#使用方先升级并测试通过)。下面是选择与理由：

- **排在构建之前。** `scripts/release-preflight.mjs` 在两道清单门禁之后执行 `scripts/release-downstream-gate.mjs`，`publish` 与 `release:preflight` 都会跑到。发到别的 registry 也一样。
- **扫描按文字找平台包名。** 读每个没归档的仓库默认分支上的 `package.json` 与 `Cargo.toml`，依赖、别名、覆盖项与改名前的包名都算。宁可多认，由登记或排除来答复。
- **排除是不是属实，脚本判断不了。** 它只核对理由是两种之一、写了说明，并在每次运行时把排除了谁列出来；是不是真的停止维护，由评审和发布的人把关。
- **PR 上每一项检查都要成功，不只看清单点名的。** 清单写的是必须跑过的工作流与任务。同一个提交上别的工作流也逐个任务核对，例如 `dependency-review.yml`，以后新加的不用改清单；同一个工作流跑过几次时只看最新一次。
  aiao-media、aiao-vscode、aiao-model-design、aiao-bom 的 `gate` 都把「被跳过」当作通过，只看 `gate` 会漏。
- **别的应用报在 PR 上的检查也算。** CodeQL 发现告警时，扫描任务自己仍是成功，只有 GitHub 另报的那条检查是红的。旧式的提交状态（commit status）不读，现在没有使用方在用。
- **平台自己只看清单点名的两个工作流。** 也只有它能写明哪些任务可以跳过：手动全量按设计不跑基准，也不发布站点。
- **升级 PR 按分支名找。** 分支固定叫 `chore/aiao-rx-<正式版本号>`，目标是默认分支，来自复刻仓库的不算。PR 有冲突会停下；只是落后主分支时提示，不停。
- **没有锁文件的仓库要写死候选版。** 三个 todo 示例没有锁文件，写范围就说不清 CI 装的是哪个版本。别名与覆盖项会换掉实际装的版本，所以这类仓库只能把平台包写成直接依赖。
- **Rust 依赖看锁定的提交。** `Cargo.lock` 里平台 crate 的提交必须就是候选标签指向的提交。
- **候选版之后能改什么。** Markdown、`requirements/generated/` 与使用方清单随便改；其余文件把候选版本号换成正式版本号之后，内容必须一字不差，权限也不能变。
- **标签只认远端。** 地址取自清单里的平台仓库，不用 `origin`，也不看本地标签。
- **闭源仓库只在终端出现。** 名单放在仓库外，由 `AIAO_PRIVATE_DOWNSTREAM_LIST` 指定，读不到就停下，放进本仓库也停下。检查不经 Nx 执行，因为 Nx 会把输出存进缓存；发布记录里只写「使用方检查失败」。

三个示例的工作流按清单要叫 `ci.yml`，里面要有名为 `gate` 的任务；AC#8 换别的名字时，一起改 `requirements/downstream-repositories.json`。

## 验收证据

规则的用例不联网：`node --test "scripts/release-downstream*.spec.mjs" "scripts/release-downstream/*.spec.mjs" scripts/release-preflight.spec.mjs scripts/publish-sequential.spec.mjs`。`publish-sequential.spec.mjs` 跑的是真实的发布脚本，`pnpm`、`gh` 与 registry 用替身，远端标签放在本地裸仓库里。

- **AC#1**：`release-downstream-gate.spec.mjs`「AC#1 每个使用方的升级 PR 与 CI 都要齐」逐个覆盖没有 PR、失败、被跳过、被取消、超时、没跑完、任务没出现，以及红的是清单没点名的工作流或别的应用的检查。
  真实提交上也核对过：0.0.33 那一轮的四个升级 PR 全部通过；aiao-bom 的 `fc201026`、aiao-media 的 `cfad9951` 上 `ci.yml` 全绿，红的是依赖检查、PR 标题与 CodeQL，都被点名。
  拿 0.0.33 那一轮已经合并的升级 PR 回放，任务名与运行结果都能从 GitHub 读到，没开过升级 PR 的 aiao-bom 与三个示例被点名。停在写 registry 之前见 `publish-sequential.spec.mjs`「使用方没有全部通过：停在构建之前，闭源仓库的名字只出现在终端」。
- **AC#2**：同一文件「AC#2 没登记的使用方」，正式版与候选版都停；排除理由与说明见 `downstream-list.spec.mjs`「排除只认两种理由，且要写说明」。对 aiao-io 实际扫描，只登记公开仓库时停下，点名的都是还没写进本机清单的闭源仓库，没有漏登记的公开仓库。登记的使用方改了名或被删掉时停下，见「登记的使用方改了名或被删掉：点名停下」。
- **AC#3**：同一文件「AC#3 扫描读不全」与 `github.spec.mjs`。实际扫描时遇到过连接中断，重试后读全。空仓库与暂时读不到的仓库 GitHub 都回 409，只有写明是空仓库的才当作没有文件。
- **AC#4**：`platform.spec.mjs`。真实的锁文件也核对过：aiao-media、aiao-vscode、aiao-desktop、aiao-model-design 的 0.0.33 升级 PR 全部认作 0.0.33，aiao-bom 的主分支被点名 9 个 0.0.31 的包。
- **AC#5**：`candidate.spec.mjs` 在真实的 git 仓库里比较。用本仓库的历史复核：0.0.33 改版本号的那个提交判为只差版本号，`v0.0.32` 到 `v0.0.33` 判为改了代码。
- **AC#6**：`publish-sequential.spec.mjs`「候选版：指定 next 才发，前置里只扫描登记」「正式版指定了 next：拒绝，不查登录也不跑前置」「当前提交不是远端标签指向的提交：在前置之前拒绝」。
- **AC#7**：`release-downstream-gate.spec.mjs`「AC#7 使用方之间的固定提交」；上面的回放读到了 aiao-desktop 写死的 aiao-vscode 提交，并报出它不是升级 PR 的提交。
- **AC#8**：三个示例的 `ci.yml` 都有「新增、完成、删除，刷新后数据还在」的浏览器用例，主分支上已通过：[react](https://github.com/aiao-io/rxdb-todo-react/actions/runs/52988412516)、[vue](https://github.com/aiao-io/rxdb-todo-vue/actions/runs/52938887955)、[angular](https://github.com/aiao-io/rxdb-todo-angular/actions/runs/52938844633)。

还没有用真的候选版走过完整流程，那是 AC#9。

## 实现文件

- `scripts/release-downstream-gate.mjs` — 入口；各条规则在 `scripts/release-downstream/`
- `requirements/downstream-repositories.json` — 公开的使用方清单与排除理由
- `scripts/release-preflight.mjs`、`scripts/publish-sequential.mjs`
- `scripts/check-migration-release-gate.mjs` — 找上一个发布标签时跳过候选标签
- `requirements/release-plan.md` — 执行顺序

## References

- [epic-007](../../epics/epic-007-public-api-gates.md)
- [US-603 手工发布入口的提交与校验结果一致性](US-603-manual-release-preflight.md)
- [发布计划](../../release-plan.md#执行顺序)
