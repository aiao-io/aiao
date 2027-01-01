# 贡献指南

[English](CONTRIBUTING.md)

欢迎来到 Aiao 项目! 👋

我们非常感谢您对本项目的关注和贡献。本指南将帮助您了解如何参与项目开发。

## 📚 开始之前

请先阅读以下文档了解项目：

- **[AI 代理指南](AGENTS.md)** - 代理铁律与行为规范
- **[需求管理](requirements/README.md)** - 用户故事和功能规划

## 开发原则

遵循项目开发的四大核心原则：

1. ✅ **TDD 强制** - 先写测试，再写实现
2. ✅ **跨框架一致** - Angular/React/Vue 功能和 API 必须一致
3. ✅ **代码质量** - TypeScript strict + 禁止 `any` + 零警告
4. ✅ **性能预算** - 查询 <16ms, DB <100ms, Bundle <50KB

规范性定义以 .specify/memory/constitution.md 为准，补充说明请参考 AGENTS.md 和 README.md。

## 环境安装

### 必需工具

- **Node.js** ≥ 26 (最低要求，见 `package.json` engines；`.nvmrc` 固定为 26，可用 nvm 管理版本)
- **pnpm** 使用根 `package.json` 的 `packageManager` 指定版本
- **Git** (版本控制；仓库根 `.gitattributes` 把文本钉为 LF。Windows 上不要开 `core.autocrlf=true` 覆盖它，否则 `pnpm install` 的 wa-sqlite SHA 校验会红)

### 可选工具

- **nvm** - Node 版本管理器
- **VS Code** - 推荐的 IDE

### 安装步骤

```sh
pnpm i
```

### VS Code 插件安装

项目推荐的插件配置在 [.vscode/extensions.json](.vscode/extensions.json) 中,打开项目后 VS Code 会自动提示安装。

## 项目开发

### 断点调试

`vscode` **运行和调试** 界面直接可以启动断点调试，可以修改 [launch.json](.vscode/launch.json) 中的配置

### 集成测试

端到端集成示例已迁入三个独立仓库 [rx-todo-react](https://github.com/aiao-io/rx-todo-react) / [rx-todo-vue](https://github.com/aiao-io/rx-todo-vue) / [rx-todo-angular](https://github.com/aiao-io/rx-todo-angular)，均可在 StackBlitz 一键打开；Taro 微信小程序示例已迁入 [apps/dev-rx-miniprogram](./apps/dev-rx-miniprogram)

### 单元测试

```sh
# 测试 rx 项目
pnpm nx test rx --watch --tui=false

# 测试 rx 项目并生成代码覆盖率报告（含 HTML）
pnpm nx test rx --coverage --tui=false

# 本地查看 HTML 报告（必须用 HTTP，不要直接用 file:// 打开 index.html）
# Istanbul 多页报告在 file:// / VS Code Simple Browser 下点进子目录会失败
pnpm coverage:serve
# 浏览器打开 http://127.0.0.1:8765/  （列出 packages/* / modules/* 全部报告）
# 也可直接定位某个包：pnpm coverage:serve rx
```

### e2e 测试

```sh
# 安装 Playwright 依赖
pnpm exec playwright install --with-deps --only-shell
```

## Git 使用

```sh
# 设置提交信息
git config user.name "你的名字"
git config user.email "你的邮箱"

# 设置 Git 仓库的大小写敏感
git config core.ignorecase false
```

### 分支与合并策略

- 所有更改通过 **Pull Request** 合并到 `main`
- PR 合并使用 **squash merge** 压缩为单次提交
- PR 标题使用 `pnpm commit` 生成的提交信息
- 合并后删除功能分支
- 领域功能与其 `packages/*` 公共包改动在同一 PR 中统一评审、验证，通过后一起合入 `main`，不单独提取公共包改动

详细流程请参考相关规范。

### 候选领域合并治理

候选领域（[`requirements/domain-research`](requirements/domain-research/README.md)）衍生的功能分支受额外约束：

- **候选领域功能不能轻易合并 `main`**：领域功能分支（demo、领域产品、探索代码）不随功能开发直接
  进 `main`，合入前需按毕业路径完成立项 / 范围评审。
- **候选领域同样适用统一 PR 规则**：候选领域分支对 `packages/*` 引擎 / 共享库的修改不单独提取，
  与领域功能在同一 PR 中统一评审、验证。

### 提交信息规范

使用 **Conventional Commits** 格式：

```text
type(scope): subject

body (可选)

Close #issue-number
```

**推荐使用 `pnpm commit` 命令生成规范的提交信息。**

详细说明请参考提交信息规范。

### 提交前检查

```sh
# 运行完整测试套件
pnpm test-all --skip-nx-cache
```

## 常用命令

完整命令列表请参考项目文档。

### 快速索引

| 任务       | 命令                             |
| ---------- | -------------------------------- |
| 安装依赖   | `pnpm install`                   |
| 运行测试   | `pnpm nx test <project> --watch` |
| 完整检查   | `pnpm test-all --skip-nx-cache`  |
| 格式化代码 | `pnpm nx format:write`           |
| 提交代码   | `pnpm commit`                    |
| 查看架构   | `pnpm nx graph`                  |

## 版本发布

### 正式发布入口

平时由 GitHub Actions 发布（`.github/workflows/publish.yml`），用 npm 的 trusted publishing 换取凭据，仓库里没有 npm 令牌。什么时候发、发哪个版本由 owner 决定，见[发布计划](requirements/release-plan.md)。第一次用之前先做[首次设置](#首次设置自动发布)。

版本号改好、合入 `main` 之后：

```sh
git fetch origin main && git tag -a v0.1.0 -m v0.1.0 origin/main
git push origin v0.1.0
git switch --detach v0.1.0
node scripts/release-downstream-gate.mjs --report          # 使用方检查，结论写到这个提交上
gh workflow run publish.yml --ref v0.1.0                   # 演练：检查、全量校验、打包、列出计划，不发布
gh workflow run publish.yml --ref v0.1.0 -f dry-run=false  # 发布，到运行页面点同意才开始发
```

流水线只能在 `v*` 标签上运行，依次做这几步，任一步失败就停下，说明原因与下一步：

1. 核对标签名与包版本一致，远端标签就指向这个提交，提交在 `main` 上；再核对[使用方检查](#使用方先升级并测试通过)已经通过、`npm` 环境的规则齐全（演练时这两项只提示）。
2. 同时跑两件事：全量 CI；不用缓存重建全部发布包，按依赖顺序打成 tgz，列出要发与已发的包。
3. 等 `npm` 环境的审批人同意，再逐个发布上一步打好的文件。候选版发到 `next`，正式版发到 `latest`，由版本号决定，不用自己选。
4. 等 registry 能查到每个包，并核对线上的内容与打好的文件相同。

- **中途失败**：处理好原因，在这次运行的页面点 **Re-run failed jobs**。它用同一批文件续发，已发布的包自动跳过。不要重新触发一次，也不要点 Re-run all jobs：重新打的文件可能和已发布的不同，流水线会停下。误触发了新的一次，回到原来那次续发就行；误点了 Re-run all jobs，原来那批文件就用不上了，只能换一个新版本号发。文件保留 30 天。
- **使用方检查为什么在本机跑**：它要读闭源仓库，而本仓库的 Actions 日志是公开的。`--report` 把结论写成提交上的一条状态（`release / downstream`），里面只有版本号与通过与否。
- **这条状态防不住故意造假**：有写权限的人都能写。它防的是忘了跑检查；谁能发布，由 `npm` 环境的审批人、「只有 `v*` 标签能部署」与「管理员不能跳过审批」这三条规则决定；仓库管理员仍然能改这些规则。

### 首次设置自动发布

由 owner 做一次。

1. 在 GitHub 上建 `npm` 环境，指定审批人，只允许 `v*` 标签部署。可以在仓库的 Settings → Environments 里点，也可以用命令：

   ```sh
   gh api --method PUT repos/aiao-io/aiao/environments/npm --input - <<JSON
   {
     "reviewers": [{ "type": "User", "id": $(gh api user --jq .id) }],
     "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true }
   }
   JSON
   gh api --method POST repos/aiao-io/aiao/environments/npm/deployment-branch-policies -f name='v*' -f type=tag
   ```

   再到 [Settings → Environments → npm](https://github.com/aiao-io/aiao/settings/environments) 取消勾选「Allow administrators to bypass configured protection rules」并保存。GitHub 默认勾选它，任何管理员都能不经审批人同意直接放行。

   不建环境的话，GitHub 会自动建一个没有规则的同名环境，所以流水线会先查这三条规则，不齐就停。

2. 先演练一次，跑绿再往下走。
3. 第一次正式发布的前一刻，在交互终端里给全部公开包登记：

   ```sh
   npm install -g npm@^11.15.0    # npm trust 要这个版本；已经够新就不用装
   npm login                      # 账号要开 2FA
   pnpm release:trust --dry-run   # 只列出命令
   pnpm release:trust             # 逐个登记；第一次弹出 2FA 时勾选「5 分钟内不再验证」
   ```

   **登记之后 2 天内要发布成功一次，否则失效**，所以不要提前做。中途断了重跑同一条命令，已登记的会跳过。失效的登记在列表里看不出来，发布时会报没有凭据，用 `pnpm release:trust --recreate <包名…>` 重建。

   一个包可以同时有几条登记，每一条都能换到发布凭据。脚本发现有一条不是上面这样写的就停下，列出删掉它的命令。

以后新加的包 npm 上还没有，登记不了，流水线遇到它就停下，一个包也不发。含新包的那个版本（一般是候选版）要**整批**用下面的手工发布发；之后的版本再用流水线，发布的前一刻运行 `pnpm release:trust` 给新包登记。改 `publish.yml` 的文件名、`npm` 环境的名字或仓库名，都要重新登记全部包（`pnpm release:trust --recreate --all`）。

### 手工发布

流水线或 GitHub 不可用、这个版本里有 npm 上还没有的新包，或发到本地 Verdaccio 时用。在系统终端或编辑器的集成终端里运行：

```sh
npm login                     # 登录只有约 2 小时有效，发布前先登录
pnpm run publish --dry-run    # 看这次会发哪些包，不发布
pnpm run publish              # 正式发布；pnpm publish:sequential 是同一条命令
pnpm run publish --tag=next   # 发候选版 x.y.z-rc.N
```

手工发布会重新构建，同一个版本用流水线发到一半时不要换成手工续发，反过来也一样。

`pnpm run publish`（`scripts/publish-sequential.mjs`）依次做这几步，任一步失败就停下，说明原因与下一步：

1. 核对分发标签：候选版只能发到 `next`，正式版只能发到 `latest`。再确认 npm 登录有效、当前是交互终端（2FA 要用）。
2. 查 registry，列出要发与已发的包。
3. 确认当前提交就是远端标签 `v<版本>` 指向的提交，再跑发布前置（`scripts/release-preflight.mjs`，可用 `pnpm run release:preflight` 单独跑）。
4. 按依赖顺序逐包发布。第一次弹出 2FA 时按回车，在浏览器里确认并勾选「5 分钟内不再验证」；超过 5 分钟会再要一次。
5. 等 registry 能查到每个包。npm 收下之后还要处理几分钟才显示，这一步通过才算发完。

中途失败按提示处理后重跑，已发布的包会自动跳过。过程记在 `tmp/publish/<时间>.log`。

发布前置要求工作区干净，依次跑迁移发布清单、包组合清单、[使用方检查](#使用方先升级并测试通过)、全量包构建（跳过 Nx 缓存）与 `pnpm test-packages`，再核对校验期间提交、工作区、版本、发布项目配置与发布产物都没有变化。任一步失败或有变化就停下，不写 registry。这几步自动带 `CI=true`，用例上限与 CI 相同，不用自己加；发布命令本身不带，网页 2FA 需要交互。

- 用 `pnpm run publish`，不要用 `pnpm publish`：后者是 pnpm 自带的发布命令，不经过发布前置。
- `--dry-run` 只列出将要发布与跳过的包，不跑前置、不写 registry；发布后也可以用它查哪些包还没上线。
- `--registry=<url>` 把发布指到别的 registry（如下文的本地 Verdaccio），前置规则不变，不查 npm 登录与终端。
- `pnpm publish-local` 只用于本地 Verdaccio 测试，不经过发布前置。
- 发布前置只约束这个入口：直接执行 `npm publish`、`pnpm -r publish` 或 `nx release publish` 都会绕过它，仓库拦不住。`nx release publish` 还过不了 npm 的 2FA，发到 npm 一定失败。

### 使用方先升级并测试通过

发正式版之前，aiao-io 里每个在维护、用到平台包的仓库都要先升级到候选版，自己的 CI 全绿。`scripts/release-downstream-gate.mjs` 核对这件事，没有跳过它的参数：用流水线发布时先在本机加 `--report` 跑一遍，手工发布时发布前置会自己跑。

1. 版本号改成 `x.y.z-rc.N`，把标签 `vx.y.z-rc.N` 推到远端再发布，发到 `next`。候选版只扫描：有仓库用到平台包却没登记，就停下。参考 SQL 里的发布号直接写 `x.y.z`；安装说明里的版本号不改，等改成正式版本号时再改。
2. 用协作包的使用方（aiao-media）要装同一个候选版打出的协作包：检出候选标签，执行 `pnpm nx run rx-collaboration:pack`，把 `dist/tarball/` 里的 tgz 放进它的 `vendor/`。不要加 `--allow-unreleased`。步骤见协作包 README 的[「装进别的仓库」](packages/rx-collaboration/README.md#装进别的仓库)。
3. 每个使用方开一个从 `chore/aiao-rx-x.y.z` 到默认分支的 PR，装上这个候选版，跑绿自己的 CI。没有锁文件的仓库要写死候选版的版本号，不能写范围，也不能用别名或覆盖项。
4. 在候选标签上手动运行 `main.yml`、`admin-deploy-acceptance.yml` 与 `admin-benchmark.yml`（`job` 选 `collaboration`）。
5. 版本号改成 `x.y.z`，把标签 `vx.y.z` 推到远端再发布。下面任何一种情况都会停下：没有升级 PR 或 PR 有冲突；PR 上有任何一项检查失败、被跳过、被取消或还没跑完，清单没点名的工作流与 CodeQL 告警也算；锁文件里混着别的平台版本；写死的提交对不上；候选版之后除了版本号和文档还改了别的。最后一种要再出一个候选版，使用方重跑。

想看还差谁，单独运行 `node scripts/release-downstream-gate.mjs`。检查只读 GitHub，用本机 `gh` 的登录，这个登录要看得到 aiao-io 的全部仓库；读取出错也算没通过。

公开仓库登记在 [`requirements/downstream-repositories.json`](requirements/downstream-repositories.json)。本仓库是公开的，闭源仓库写在仓库外的一份 JSON 里，同样是 `consumers` 与 `excluded` 两个数组，用环境变量 `AIAO_PRIVATE_DOWNSTREAM_LIST` 指到它；没有闭源使用方就写两个空数组。排除一个仓库只有两种理由：已停止维护（`unmaintained`），或只是名字匹配、并不使用平台包（`name-match-only`），都要在 `note` 里写明情况。

### 本地测试

在发布包到 npm 之前，可以先将包发布到本地 Verdaccio 注册表进行测试。

#### 1. 启动本地注册表

```sh
pnpm nx local-registry
```

这将启动 Verdaccio 本地实例于 <http://localhost:4873>，并自动配置 pnpm/npm/yarn 的注册表指向本地。`@aiao/*` 只从本地存储提供、不代理到 npm，要先发布到本地注册表再从它安装。

> **注意**：关闭终端窗口（Ctrl+C）后，注册表会停止，已安装的包会被清理， registries 会恢复到原始状态。

#### 2. 构建并发布包到本地注册表

```sh
# 构建所有包
pnpm nx run-many --targets=build

# 发布到本地注册表（需要先启动 local-registry）
pnpm publish-local
```

#### 3. 测试已发布的包

在其他项目或测试工作区中，可以通过以下方式从本地注册表安装包：

##### pnpm

```sh
# 方式一：命令行指定注册表
pnpm add @aiao/rx --registry http://localhost:4873

# 方式二：项目级配置 (.npmrc)
echo "@aiao:registry=http://localhost:4873" >> .npmrc

# 方式三：全局配置
pnpm config set @aiao:registry http://localhost:4873
```

##### npm

```sh
# 方式一：命令行指定注册表
npm install @aiao/rx --registry http://localhost:4873

# 方式二：项目级配置 (.npmrc)
echo "@aiao:registry=http://localhost:4873" >> .npmrc

# 方式三：全局配置
npm config set @aiao:registry http://localhost:4873
```

##### bun

```sh
# 方式一：命令行指定注册表
bun add @aiao/rx --registry http://localhost:4873

# 方式二：项目级配置 (.npmrc)
echo "@aiao:registry=http://localhost:4873" >> .npmrc

# 方式三：全局配置
bun config set @aiao:registry http://localhost:4873
```

> **提示**：方式二（项目级 .npmrc）是推荐方式，只影响当前项目，不影响全局 npm 环境。

## 常见问题

### 依赖安装失败

```bash
# 清理缓存并重新安装
pnpm store prune
rm -rf node_modules pnpm-lock.yaml
pnpm install
```

### 测试失败

- 确保已安装所有依赖
- 检查是否有未提交的更改影响测试
- 使用 `--skip-nx-cache` 跳过缓存重新运行
- 清理 Nx 缓存：`pnpm nx reset`

### Nx 相关问题

```bash
# 清理缓存
pnpm nx reset

# 查看依赖图
pnpm nx graph

# 查看项目配置
pnpm nx show project <project-name>
```

更多故障排查请参考常见问题部分。

## 获取帮助

- 查看 [项目文档](README.zh-CN.md)
- 浏览 [Issues](https://github.com/aiao-io/aiao/issues) 查找已知问题
- 提交新的 [Issue](https://github.com/aiao-io/aiao/issues/new) 报告 bug 或建议新功能
- 加入社区讨论

## 致谢

感谢所有为项目做出贡献的开发者! 🎉
