# Code Scanning 告警跟踪

> 数据源：GitHub CodeQL（[aiao-io/aiao → Security → Code scanning](https://github.com/aiao-io/aiao/security/code-scanning)）。
>
> 分析配置：CodeQL `2.27.1`，语言 `javascript-typescript` 与 `actions`（`.github/workflows/codeql.yml`，`build-mode: none`，`queries: security-extended`），默认分支 `main`。
>
> 本文件只写查询方法与处置理由，不写实时的告警数与最近一次分析的提交，这两项随时会变，用下面的命令查：

```bash
# main 上还开着的告警
gh api --paginate "repos/aiao-io/aiao/code-scanning/alerts?state=open&per_page=100" \
  --jq '.[] | "\(.number)\t\(.rule.id)\t\(.most_recent_instance.location.path)"'

# 最近一次分析的提交与时间
gh api "repos/aiao-io/aiao/code-scanning/analyses?per_page=1" --jq '.[0] | "\(.commit_sha)\t\(.created_at)"'
```

## 生命周期（2026-08-28 定）

本目录是**工作集，不是档案库**：只有 GitHub 上还 `open`、或本地处置尚未落地的告警才保留文件，
一条告警一个文件。GitHub 上显示 `fixed` / `dismissed` 之后，**在下一次同步时删除对应文件**，
处置结论写进下方「归档」表。

- 本地文件存在的唯一理由：这条告警还需要动作（修 / dismiss / 等 GitHub 状态翻转）。
- GitHub 已关闭的告警不留本地镜像 —— 历史看归档表，细节看 GitHub 页面。
- 第一批的教训：21 条处置完还留着 21 个文件，README 又维护一张和文件重复的全量清单。
  删文件 + 归档表之后，目录大小 == 当前待办大小，README 一屏看完历史。
- 状态取值见 [../CONVENTIONS.md](../CONVENTIONS.md#状态定义)，本地 frontmatter 是跟踪状态，GitHub 是真相源。

## 增量同步流程

每次同步只处理与上次的差异，按 GitHub 告警 `number` 对齐，不重建全量：

1. **拉当前清单**（open + closed，靠 `state` 区分）。必须 `--paginate` 收齐全部页：单次请求最多 100 条，
   后续页上仍 open 的告警不在结果里，第 2 步会把它们的本地文件当「清单里没有」删掉。命令非零退出
   （某一页失败）就停在这一步，不拿部分结果做第 2 步：

   ```bash
   gh api --paginate "repos/aiao-io/aiao/code-scanning/alerts?per_page=100&tool_name=CodeQL" \
     --jq '.[] | "\(.number)\t\(.state)\t\(.rule.id)\t\(.created_at)"'
   ```

2. **按 `number` 与本地文件对齐**：
   - GitHub `open` 且本地无文件 → 按[模板](./code-scanning.template.md)建文件，取位置和文案用单条 API：

     ```bash
     gh api "repos/aiao-io/aiao/code-scanning/alerts/<number>" \
       --jq '{path: .most_recent_instance.location.path, line: .most_recent_instance.location.start_line, message: .most_recent_instance.message.text}'
     ```

   - GitHub `open` 且本地有文件 → 无需动作；路径 / 行号变了就更新 frontmatter。
   - GitHub `fixed` / `dismissed` 且本地有文件 → 在下方归档表补一行，然后**删除文件**。
   - 本地有文件但 GitHub 清单里没有该编号 → 直接删除（编号滚动后 GitHub 只保留新编号）。只认第 1 步完整拉完的清单。

**编号滚动**：同一规则 / 同一路径 / 同一行重新报出时 GitHub 会分配新 `number`
（第一批里 alert 16 → alert 23 就是这样）。按第 2 步处理即可：旧编号已关闭就归档删除，
新编号正常跟踪；**不为旧编号保留历史文件**。

**同步时机**：修复 PR 合入 `main`、GitHub 重新分析完成之后；或收到 code scanning 通知时。不用定时跑。

## 判定规则（2026-08-20 定）

一条告警值不值得改，先看它落在哪一侧的信任边界：

| 位置                    | 默认处置                                                          |
| :---------------------- | :---------------------------------------------------------------- |
| `packages/`（对外发布） | **修**。入参由下游使用者提供，我们控制不了，也没资格假设它温和    |
| 仓库内脚本 / 测试夹具   | **仅当同时消掉一个真缺陷时才修**，否则 Dismiss 并写清信任边界理由 |

「污染源需要仓库写权限才能构造」的，一律不算真实攻击面 —— 拿到写权限的人直接改脚本更省事，
真正的防线是分支保护与 CI 权限，不是某一行的转义。

## 归档

下面的编号来自迁仓之前的仓库，与现仓库的编号对不上。同一位置在现仓库重新报出时，按规则与位置找到这里的处置理由，照同样的理由处置。

### 第一批（2026-08-16 ~ 08-19 报出，08-19 全部关闭，21 条）

| 编号   | 规则                                          | 位置                                                                    | 处置      | 备注                                                                             |
| :----- | :-------------------------------------------- | :---------------------------------------------------------------------- | :-------- | :------------------------------------------------------------------------------- |
| CS-023 | `js/incomplete-multi-character-sanitization`  | `apps/dev-rx-electron/src-electron/renderer-shell.spec.ts:22`           | Dismissed | 测试断言辅助，非 sanitizer；dismiss reason `used in tests`；由 alert 16 编号滚动 |
| CS-022 | `js/file-access-to-http`                      | `scripts/ci/probe-nx-cloud.mjs:86`                                      | Dismissed | 「读 nx.json 再发请求」正是脚本设计意图                                          |
| CS-021 | `js/log-injection`                            | `scripts/e2e-static-server.mjs:220`                                     | Fixed     |                                                                                  |
| CS-020 | `js/missing-origin-check`                     | `benchmarks/src/hooks/useTheme.ts:36`                                   | Fixed     | 早前提交已修                                                                     |
| CS-019 | `js/file-system-race`                         | `website/scripts/preview-with-redirects.mjs:105`                        | Dismissed | 误报：读取本来就在 `try/catch` 内                                                |
| CS-018 | `js/file-system-race`                         | `website/scripts/flatten-api-docs.mjs:82`                               | Dismissed | 构建期串行脚本，不存在并发写入方                                                 |
| CS-017 | `js/file-system-race`                         | `scripts/coverage-serve.mjs:729`                                        | Fixed     | 顺带修掉真缺陷：`readFileSync` 不在 try 里，异常即进程猝死                       |
| CS-016 | `js/incomplete-multi-character-sanitization`  | `apps/dev-rx-electron/src-electron/renderer-shell.spec.ts:22`           | Fixed     | 同一处随 alert 23 滚动重报，处置见 CS-023                                        |
| CS-015 | `js/double-escaping`                          | `website/scripts/flatten-api-docs.mjs:196`                              | Fixed     | 真 bug：`&amp;quot;` 被错解成 `"`                                                |
| CS-014 | `js/overly-large-range`                       | `packages/rx-adapter-pglite/src/__tests__/encrypted-test-fixture.ts:31` | Fixed     | 与 CS-013 同一行                                                                 |
| CS-013 | `js/overly-large-range`                       | `packages/rx-adapter-pglite/src/__tests__/encrypted-test-fixture.ts:31` | Fixed     |                                                                                  |
| CS-012 | `js/shell-command-injection-from-environment` | `website/scripts/build-website.mjs:113`                                 | Dismissed | 输入是 `packages/` 下的目录名，污染前提是仓库写权限                              |
| CS-011 | `js/polynomial-redos`                         | `packages/utils/src/string/urlJoin.ts:106`                              | Fixed     |                                                                                  |
| CS-010 | `js/polynomial-redos`                         | `packages/utils/src/string/urlJoin.ts:19`                               | Fixed     |                                                                                  |
| CS-009 | `js/polynomial-redos`                         | `packages/utils/src/string/stringTemplate.ts:11`                        | Fixed     |                                                                                  |
| CS-008 | `js/polynomial-redos`                         | `packages/utils/src/object/isEqual.ts:105`                              | Dismissed | 误报：告警范围落在 `b.has(key)` 上，文件里没有正则执行                           |
| CS-007 | `js/polynomial-redos`                         | `packages/utils/src/date/msTimeToMilliseconds.ts:37`                    | Fixed     |                                                                                  |
| CS-006 | `js/polynomial-redos`                         | `packages/utils/src/date/isMSTime.ts:25`                                | Fixed     |                                                                                  |
| CS-005 | `js/polynomial-redos`                         | `packages/rx-adapter-sqlite-core/src/sqlite-oo1-load.utils.ts:106`      | Fixed     |                                                                                  |
| CS-004 | `js/polynomial-redos`                         | `packages/rx-adapter-sqlite-core/src/execute-sql.utils.ts:11`           | Fixed     |                                                                                  |
| CS-003 | `js/polynomial-redos`                         | `packages/rx/src/rx-utils.ts:169`                                       | Fixed     |                                                                                  |

### 第一批处置要点（工程笔记，供后续批次参考）

**ReDoS 8 处，全部先写红测试实测退化耗时，修完必须线性**：

| 告警            | 恶意输入                                    | 修前    | 修后    |
| :-------------- | :------------------------------------------ | :------ | :------ |
| CS-005          | `'sqlite3-opfs-async-proxy-'.repeat(20000)` | 14751ms | < 200ms |
| CS-006 / CS-007 | `'0'.repeat(50000) + 'x'`                   | 10189ms | < 200ms |
| CS-003          | `'adapter'.repeat(20000)`                   | 4286ms  | < 200ms |
| CS-004          | `'a' + ';'.repeat(30000) + 'b'`             | 3268ms  | < 200ms |
| CS-010 / CS-011 | `'a' + '/'.repeat(30000) + 'b'`             | 1330ms  | < 200ms |
| CS-009          | `'${'.repeat(20000)`                        | 1184ms  | < 200ms |

- 手法是**消除歧义而不是加长度上限**：改写正则让 `r*` / `r+` 的 `r` 不再有多种切分，
  或把只需要线性扫描的活（剥末尾的 `/` 与 `;`）从正则手里拿走。加 `str.length > 1000` 抛错也能过检查，
  但那是改掉库的行为换告警变绿，等于把问题推给调用方。
- **踩过的坑**：`/\/+$/` 的恶意输入必须让 `/` 串处在**中间**。串在末尾时首次尝试就命中 `$`，
  根本不回溯，第一版用例因此 0ms 通过、看上去像「本来就没问题」。已写进 `urlJoin.ts` 的注释里。

### 第二批（2026-08-30 ~ 09-04 报出，09-09 全部关闭，4 条）

| 编号   | 规则                      | 位置                                                                      | 处置      | 备注                                         |
| :----- | :------------------------ | :------------------------------------------------------------------------ | :-------- | :------------------------------------------- |
| CS-031 | `js/file-system-race`     | `apps/dev-rx-electron-e2e/src/devtools-native-files-mutation.spec.ts:310` | Dismissed | 同 CS-029，见下方处置要点                    |
| CS-030 | `js/file-system-race`     | `apps/dev-rx-electron-e2e/src/devtools-restart-persistence.spec.ts:288`   | Dismissed | 同 CS-029                                    |
| CS-029 | `js/file-system-race`     | `apps/dev-rx-electron-e2e/src/devtools-native-files-mutation.spec.ts:291` | Dismissed | 写方 rename 原子提交，检查与读之间无竞争窗口 |
| CS-028 | `js/missing-origin-check` | `apps/rx-devtools-extension-e2e/src/relay.spec.ts:39`                     | Dismissed | 中继用例自建的 postMessage 桩，非产品代码    |

> 编号空缺（CS-001～002、CS-024～027、CS-032～038）不是编号滚动：用 `gh api repos/aiao-io/aiao/code-scanning/alerts/<n>/instances` 核对，
> 它们只出现在 PR merge ref 上（如 PR #10 / #31 / #47 / #55 / #58 / #62 / #71），在 PR 内就被修掉，从未进入 `main`，所以没有归档条目。
> 默认分支清单（`alerts?per_page=100`）不返回它们；要核对其状态按上面的 `alerts/<n>` 单条查询。

### 第二批处置要点

**CS-029 / CS-030 / CS-031 三条 `js/file-system-race` 全是误报**，dismiss reason 取 `used in tests`：

- 报点形态一致：`existsSync` / `waitForPath` / `statSync` 检查在前，`readFileSync` 在后，
  CodeQL 判「检查之后文件可能已变」。
- **写方是原子的**。被测桌面 host 的 `commitWrite` 顺序是
  `sync → close → rename(临时路径, 目标路径) → 目录 sync`（`packages/rx-adapter-electron/src/electron-file-host.ts`）——
  目标路径由 `rename` 一次性出现，`existsSync` 为真就意味着字节已完整，**读不到半写状态**。
- 目录是用例自己 `mkdtempSync` 出来的临时目录，测试进程单线程，除被测应用外没有第二个写方。
- 与第一批的 CS-018 / CS-019 同规则、同性质（构建期/测试期串行，无并发写入方），处置保持一致。

**没有改代码**。按判定规则，测试夹具侧的告警只在「同时消掉一个真缺陷」时才动手；
这三处不存在真缺陷，为过检查把 `exists → read` 改写成单次读只会削弱失败时的诊断信息。

### 第三批（2026-10-03 报出，10-04 关闭，1 条）

| 编号   | 规则                     | 位置                                                     | 处置      | 备注                                                                                                          |
| :----- | :----------------------- | :------------------------------------------------------- | :-------- | :------------------------------------------------------------------------------------------------------------ |
| CS-039 | `js/file-access-to-http` | `apps/dev-rx-miniprogram-alipay-probe-e2e/src/cdp.ts:38` | Dismissed | dismiss reason `used in tests`：e2e 夹具里 `CdpConnection.open` 连开发者工具的 CDP WebSocket 端点，非产品代码 |

### 第四批（2026-12-17 报出，12-25 关闭，17 条）

这一批起是现仓库的编号，直接写 GitHub 上的 `number`。

| 编号 | 规则                                          | 位置                                                                      | 处置      | 备注                                                                                                                                |
| :--- | :-------------------------------------------- | :------------------------------------------------------------------------ | :-------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| 20   | `js/missing-origin-check`                     | `benchmarks/src/git-demo/worker.ts:185`                                   | Dismissed | dismiss reason `false positive`：专用 Worker，只有创建它的页面能发消息，消息上没有可核对的来源。                                    |
| 19   | `js/missing-origin-check`                     | `benchmarks/scripts/git-benchmark-worker.mjs:315`                         | Dismissed | dismiss reason `false positive`：专用 Worker，只有创建它的页面能发消息，消息上没有可核对的来源。                                    |
| 18   | `js/missing-origin-check`                     | `apps/rx-devtools-extension-e2e/src/relay.spec.ts:41`                     | Dismissed | dismiss reason `used in tests`：中继用例自建的消息录制器，只记录、不执行；过滤来源会漏录。同 CS-028。                               |
| 17   | `js/http-to-file-access`                      | `website/scripts/cloudflare-pages.mjs:202`                                | Dismissed | dismiss reason `false positive`：subdomain 写入 GITHUB_OUTPUT 之前已过严格正则，只能是 `<名字>.pages.dev`，带换行的值进不来。       |
| 15   | `js/http-to-file-access`                      | `rx-admin-template/deploy/scripts/local-stack.mjs:146`                    | Dismissed | dismiss reason `won't fix`：本机预演栈的状态写进私有目录，权限 600，路径固定；来自接口的只有管理员 id，按 JSON 编码写入。           |
| 14   | `js/http-to-file-access`                      | `rx-admin-template/deploy/scripts/lib/releases.mjs:128`                   | Dismissed | dismiss reason `won't fix`：发布记录追加到本机私有状态目录，权限 600，路径由部署脚本给出，按 JSON 编码写入。                        |
| 13   | `js/http-to-file-access`                      | `rx-admin-template/deploy/scripts/env-check.mjs:220`                      | Dismissed | dismiss reason `won't fix`：验收报告写进本机私有状态目录，权限 600，文件名由时间生成，只记密钥的名称、不记值。                      |
| 12   | `js/file-access-to-http`                      | `scripts/ci/probe-nx-cloud.mjs:86`                                        | Dismissed | dismiss reason `won't fix`：读 nx.json 里的 ID 去查 Nx Cloud 就是这个脚本的用途，该 ID 不是密钥。同 CS-022。                        |
| 10   | `js/file-access-to-http`                      | `apps/dev-rx-p2p/scripts/e2e-admin-user.mjs:30`                           | Dismissed | dismiss reason `used in tests`：e2e 用脚本：目标限定为 localhost 或 127.0.0.1，否则直接报错，并禁止重定向，密钥出不了本机。         |
| 9    | `js/file-access-to-http`                      | `apps/dev-rx-miniprogram-alipay-probe-e2e/src/cdp.ts:38`                  | Dismissed | dismiss reason `used in tests`：e2e 夹具连开发者工具的 CDP 端点，端口与路径有校验，地址固定为 127.0.0.1。同 CS-039。                |
| 8    | `js/file-system-race`                         | `website/scripts/preview-with-redirects.mjs:86`                           | Dismissed | dismiss reason `won't fix`：只在本机预览构建产物；查类型与读取都在 try/catch 里，文件中途消失就按重定向规则或 404 处理。同 CS-019。 |
| 7    | `js/file-system-race`                         | `website/scripts/flatten-api-docs.mjs:274`                                | Dismissed | dismiss reason `won't fix`：构建期串行脚本，处理自己刚生成的文档，没有并发写入方。同 CS-018。                                       |
| 6    | `js/file-system-race`                         | `apps/dev-rx-electron-e2e/src/devtools-restart-persistence.spec.ts:288`   | Dismissed | dismiss reason `used in tests`：用例自建的临时目录；写入方先写临时文件再 rename 一次提交，检查与读之间没有竞争。同 CS-030。         |
| 5    | `js/file-system-race`                         | `apps/dev-rx-electron-e2e/src/devtools-native-files-mutation.spec.ts:362` | Dismissed | dismiss reason `used in tests`：用例自建的临时目录；写入方先写临时文件再 rename 一次提交，检查与读之间没有竞争。同 CS-031。         |
| 4    | `js/file-system-race`                         | `apps/dev-rx-electron-e2e/src/devtools-native-files-mutation.spec.ts:343` | Dismissed | dismiss reason `used in tests`：用例自建的临时目录；写入方先写临时文件再 rename 一次提交，检查与读之间没有竞争。同 CS-029。         |
| 3    | `js/incomplete-multi-character-sanitization`  | `apps/dev-rx-electron/src-electron/renderer-shell.spec.ts:22`             | Dismissed | dismiss reason `used in tests`：测试里剥掉仓库自己的 HTML 注释再断言，不是清洗函数，结果不输出到页面。同 CS-023。                   |
| 2    | `js/shell-command-injection-from-environment` | `website/scripts/build-website.mjs:122`                                   | Dismissed | dismiss reason `won't fix`：构建期脚本，拼进命令的是仓库 packages/ 下的目录名；要构造恶意输入先得有仓库写权限。同 CS-012。          |

### 第四批处置要点

17 条都在脚本、测试、演示与部署工具里，逐条看过，没有真缺陷，按判定规则关闭，**没有改代码**。
2、7、8 试改过（改用参数数组、直接读再按错误码处理），没有合入：没有真缺陷可消，却要动整站构建。

## 当前工作集

本目录里除本文件与模板以外的文件就是当前工作集，这里不另列清单与数量。新告警出现时按「增量同步流程」建文件。
