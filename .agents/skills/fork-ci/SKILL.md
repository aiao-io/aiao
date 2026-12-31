---
name: 'fork-ci'
description: '在 fork 里跑 GitHub Actions，不占 aiao-io 的 20 个并发。改动还要来回修、跑 CI 时，先推到 fork 跑绿，再推到 aiao-io。触发场景：准备推分支跑 CI、修红的 CI、开草稿 PR 验证、aiao-io 的任务在排队、用户说「用 fork 跑」「CI 太慢」「并发不够」。'
argument-hint: 'Jimmysh | aiao-fans | aiao-family | onemoon | hero63418（不写就选空闲的）'
user-invocable: true
disable-model-invocation: false
---

## User Input

```text
$ARGUMENTS
```

## 为什么

`aiao-io` 所有仓库共用 20 个并发，几个 PR 同时跑就要排队。每个 fork 的 CI 算在 fork 主人的账号上，不占这 20 个。
所以：**来回修的那几轮在 fork 里跑，`aiao-io` 只跑合并前的最后一轮。**

## 步骤

1. 提交，然后在要跑的分支上执行脚本。它会选 fork、同步 main、补发布标签、推分支、开草稿 PR，最后给出 PR 地址：

   ```bash
   .agents/skills/fork-ci/fork-ci.sh
   ```

   脚本只在 aiao 仓库里。在其他仓库的工作树里，用 aiao 检出目录下这个脚本的完整路径。

2. 看结果，只重跑因为网络或机器失败的任务：

   ```bash
   gh pr checks <编号> -R <fork>
   gh run rerun <run 编号> --failed -R <fork>
   ```

3. 真红了就改，几处一起改完再执行一次脚本，不要每改一处推一次。

4. fork 全绿后，把**同一个提交**推到 `aiao-io` 的同名分支，在那里开 PR 或更新 PR。能不能合并只看 `aiao-io` 那一轮。

5. 上游合并后，关掉 fork 里的 PR：`gh pr close <编号> -R <fork> --delete-branch`。

## 用哪个 fork

- `aiao-fans`、`aiao-family`、`onemoon`、`hero63418`：六个仓库都有，名字和上游相同。
- 官方上限都是 20 个并发，实测 `Jimmysh` 和 `onemoon` 能跑满 20 个，`aiao-fans` 约 8 个，`hero63418` 7 个，`aiao-family` 5 个。跑 aiao 全套优先用前两个。
- `Jimmysh`：只有 `aiao`、`aiao-desktop` 和 `aiao-media-ci`。`Jimmysh/aiao-media` 不是 fork，是私有仓库，不要推。

## 不能做的

- fork 里的 PR 不合并，也不要改 fork 的 main，只用脚本同步。
- 不要从 fork 直接向 `aiao-io` 开 PR：CI 仍然占 `aiao-io` 的并发，还用不上自有 Mac。
- fork 是公开的：不能公开的内容（没修的安全问题、密钥、`.env`）同样不能推。
- 不要给仓库加 fork 的 remote：几个工作树共用一份配置。脚本直接用地址推。

## 和 aiao-io 的差别

- 没有密钥和自有 Mac，不发网站预览。只在自有 Mac 上才会走到的改动，要在 `aiao-io` 验证。
- CodeQL 和依赖审查可能不跑或者直接报红，以 `aiao-io` 的为准。
- 没有 main 写好的构建缓存，每个任务要多花几分钟构建。
