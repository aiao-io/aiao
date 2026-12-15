# 支付宝小程序探针（US-211 阶段 C 验证实验）

一个打开即跑的支付宝小程序，用实验核对 [可行性矩阵](../../requirements/stories/adapter/miniprogram-platform-feasibility.md) 支付宝一节依赖的三处未文档化能力（逻辑层的 `WebAssembly`、Worker 里的 `crypto`、找回全局对象），并且像 [抖音 spike](../dev-rx-miniprogram-douyin-spike/README.md) 一样把 adapter 真正跑一遍：建库、写入、重开、写到撞配额。产出一份 JSON 报告，作为可行性矩阵改判的证据。

v7 起探针走 adapter 包里的**正式支付宝 host**（`packages/rx-adapter-miniprogram/src/hosts/alipay.ts`）。支付宝 2026-10-04 凭开发者工具与 iOS 真机的 v7 报告改判 `supported`（实验性，依赖未文档化能力；Android 由维护者书面豁免，待补真机报告），`alipay` 已登记，host 从包入口导出、原样交给 adapter。[official-host.ts](src/official-host.ts) 的公开 API 走包入口，帧头、指纹这些内部常量按源码路径引用、供探针核对。v7 报告的前两份（开发者工具、iOS）是在登记前用 `{ ...host, platform: 'wechat' }` 只覆盖平台 id 跑出的，host 实现与现在相同。正式 host 补上的平台缺口：

- **FS 包装 + 分帧**：平台失败时返回错误对象、不抛，host 把它转成抛错，错误码归一成 adapter VFS 正则认得的文案，平台原文挂在 `cause` 上；写入一律走「base64 串 + `'base64'`」；每个用户文件垫 1 字节帧头，避开模拟器拒收空写入
- **Worker 随机源**：逻辑层没有任何随机源，随机数从 adapter 包里预编译的 ES5 Worker（`alipay-random-worker.js`）的 `crypto.getRandomValues` 桥过来
- **连接前补全局**：`prepareRuntime` 钩子在真实全局对象上补 `BigInt`（从 wasm i64 返回值取回原生构造器）与 `queueMicrotask`
- **wasm 选源**：按锁定版本的指纹在 `.wasm` 原文件与 `.base64.txt` 文本副本之间选对得上的那份

探针自己的 [alipay-fs.ts](src/alipay-fs.ts) 只是不分帧的辅助 FS，给清理实验目录、列库文件、测配额计费用，不交给 adapter。逻辑层 `WebAssembly`、Worker 里的 `crypto`、找回全局对象都是未文档化的行为，所以矩阵要三端（模拟器、iOS 预览、Android 预览）各一份 v7 报告；缺的那一端只能由维护者书面豁免，并记 caveat。

## 跑一次

1. 构建：`pnpm nx build dev-rx-miniprogram-alipay-probe`，产物在本目录的 `dist/`
2. 打开 `dist/`（**不是**本目录，本目录是源码，打开会报 ENOENT），两种方式任选：
   - 小程序开发者工具 →「打开项目」→ 选 `dist/`
   - 命令行：`open "antdevtool-tiny://open?path=$(python3 -c 'import urllib.parse,os;print(urllib.parse.quote(os.path.abspath("apps/dev-rx-miniprogram-alipay-probe/dist")))')"`，工具弹出预填好的「打开项目」，点「完 成」
3. 首次打开会问是否信任该文件夹，选「我信任该文件夹」
4. 页面打开就自动跑，配额实验要写几十 MiB，等状态变成「完成（aiao.us-211.alipay-probe/v7），用时 …」。括号里不是下文「报告怎么读」的版本，说明 IDE 打开的是旧产物（例如另一个 clone 的 `dist/`）：真机调试与预览上传的都是 IDE 当前打开的目录，重新打开本目录的 `dist/` 再传
5. 点「复制报告」，或在控制台搜 `[alipay-probe] 报告`
6. 真机调试、预览都要关联真实 AppID（在工具里改，别提交进 `static/`），模拟器不需要
7. 模拟器、iOS 预览、Android 预览**各跑一份**（真机调试接着调试器，不算改判证据），单份只代表那一台设备的那一次运行

## 模拟器自动化

`pnpm nx run dev-rx-miniprogram-alipay-probe-e2e:e2e-devtools`：经 CDP 驱动 GUI 版开发者工具，用工具栏的编译开关先「停止编译」再「启动编译」，从磁盘重读 `dist/`，等新一轮报告，逐条断言模拟器上的事实（[simulator-probe.spec.ts](../dev-rx-miniprogram-alipay-probe-e2e/src/simulator-probe.spec.ts)）。前提是开发者工具已经打开 `dist/`。不进 CI。

- CDP 端点：IDE 把端口写在 `~/Library/Application Support/小程序开发者工具/DevToolsActivePort`，也可以用 `ALIPAY_DEVTOOLS_WS_ENDPOINT` 直接给 ws 地址。`--remote-debugging-port` 被 IDE 忽略，`/json/*` HTTP 发现被 Host 头校验拦
- 编译开关是 `[data-toolbar-action-id="simulator-toolbar-start"]`，要用 `Input.dispatchMouseEvent` 点；「普通编译」只是编译模式下拉里的选项，点了不编译
- 模拟器是 `webview` target（标题 `Lyra Simulator`），Playwright 不把它当 page 暴露，所以用的是自带的极简 CDP 客户端
- 一轮约 2 分钟（核心实验跑通后，两个配额实验各写几十 MiB）。有断言红了，Playwright 会换 worker 重跑 `beforeAll`，等于再跑一轮
- 跑之前别在 IDE 里调试：模拟器调试器停在断点上时 `Runtime.evaluate` 永远不回，客户端每条命令 30 秒超时，报错会提示这一点
- 每轮报告原样落盘到 `dev-rx-miniprogram-alipay-probe-e2e/test-output/simulator-report.json`
- 真机没有自动化通道：支付宝没有公开的真机自动化 SDK，真机报告只能手动复制

## 报告怎么读（`schema: 'aiao.us-211.alipay-probe/v7'`）

`findings` 是按矩阵行给出的本次判定（pass / fail / unknown），证据在它引用的字段里：

| 矩阵行   | 看哪些字段                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| WASM     | `wasm`：`standardAvailable` 是逻辑层有没有标准 `WebAssembly`，`sources` 是正式 host 按锁定版本指纹给 wa-sqlite.wasm 选到的字节来源（`binary` 原文件 / `textCopy` base64 文本副本），`codePackageBinary` 对比代码包二进制读与锁定版本指纹。只有核心实验经 adapter 实例化 wa-sqlite 成功才判 pass                                                                                                                                                                                                                                                                                                              |
| 同步 FS  | `fileSystem.probes`：交给 adapter 的那层 FS（正式 host 的 `getFileSystemManager()`，包装 + 分帧）上的同步调用与 adapter VFS 预期逐条对照（`asExpected`），矩阵按它判；抛错时 `vfsSaysMissing` / `vfsSaysExists` / `vfsSaysQuota` 是 adapter 各条正则的判定，超限写入 `writeFileSync(11 MiB)` 整块落盘（`statSync` 核对后即删）或抛错且 VFS 认成撞配额都算符合（v5 起；文档说会拦，iOS 实测不拦）；`rawFs`：不经包装层，四种写入方式（`arrayBuffer`、带 `'binary'`、base64 串配 `'base64'`、`typedArray`）的写入 / 读回字节，外加空写入（`emptyWrite`）与写到不存在的父目录（`missingParentWrite`）的原始返回 |
| 随机源   | `worker`：经正式 host 的 `requestRandomValues` 取 16 字节的摘要；`random`：逻辑层 `my.getRandomValues`、`crypto` 与 Worker 随机源的分块结果；`prepare`：adapter 引导随机池是否成功                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 用户目录 | `core.quota`：经 SQLite 写到撞配额，失败错误、重开后行数与 `integrity_check`；`quotaAccounting`：不经 SQLite 用裸文件测文档的 10028「单个超过 10M 或者文件夹超过 50M」——单文件能写多大（`largestSingleWriteBytes`），文件夹上限算在哪一级（`fill.scope`）。经 SQLite 写满 30 MiB 仍没撞配额也判 pass，带 `caveat: 'quota-unobserved'`（v6 起，按可行性矩阵改判标准门 2；v5 及以前判 unknown）                                                                                                                                                                                                                |
| 持久化   | `core.persistence`：建库、写入、关闭、重开、读回、`integrity_check`、列出库文件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

其余字段：

- `environment`：`systemInfo`、基础库版本、`USER_DATA_PATH`、`freeGlobals`（自由变量读到的全局 `typeof`）、`canIUse`
- `realmProbe`：页面包与核心包构建 banner 找真实全局对象的记录，四条候选路 `sloppyThis` / `Function` / `global` / `objectPrototypeGetter` 的结果都在 `candidates` 里，`chosen` 是选中的那条，只作环境对照，交给 adapter 的全局对象由正式 host 自己找。判据与抖音 spike 相同。`objectPrototypeGetter` 在 `Object.prototype` 上临时挂一个返回 `this` 的 getter、以自由变量读它，读完即删——自由变量查到全局对象的原型链上，getter 的 `this` 就是真实全局对象
- `runtimeSnapshot`：引导前后对照真实全局对象，`before` 是引导前 `BigInt` / `queueMicrotask` 的 `typeof`，`installed` 是正式 host 的 `prepareRuntime` 补上的全局（v7 起，取代 v6 的 `runtimeRepairs`）
- `coreLoad` / `core`：核心包由页面在 `prepare` 之后懒 `require`。`skipped` 时原因写在字符串里，其余实验照常出结果
- `environment.residue` 为 `true` 说明同一 JS 上下文里之前跑过引导，快照不是平台原生状态；要重新编译（真机要把支付宝从后台划掉）再跑

## 构建细节

- esbuild 从源码打两个包：页面包 `pages/index/index.js`、核心包 `probe-core.js`。直接打源码，不依赖上游 build
- Worker 包 `workers/index.js` 是 adapter 包导出的 `@aiao/rx-adapter-miniprogram/alipay-random-worker.js` 原样拷贝；wa-sqlite.wasm 旁边写一份 `.base64.txt` 副本
- **IDE 编译器只认到 es2018**：更新的语法会编译失败，症状是模拟器里没有逻辑层 frame
- **Worker 包必须已经是 ES5**：IDE 对 Worker 走 babel + core-js 转译，注入的 polyfill 依赖 `Function('return this')()`，在 Worker 里拿不到全局对象，Worker 一启动就崩。adapter 包里的 Worker 是手写 ES5，`mini.project.json` 用 `compileOptions.transpile.script.ignore: ["workers/**"]` 让 IDE 跳过它

## 已知会卡住的地方

已实测（2026-10-03 至 04）：小程序开发者工具 3.10.15 模拟器（基础库 2.10.15），v2、v3 与加了三处绕行之后的 v3 报告；iOS 真机调试（iOS 26.6.2 / 支付宝 12.12.30 / 基础库 2.10.42），v2、v3、v4 与 v5 报告。

| 现象                                 | 模拟器                                                                                                     | iOS 真机调试                                               |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 逻辑层 `MYWebAssembly`               | 没有                                                                                                       | 没有                                                       |
| 逻辑层标准 `WebAssembly`（未文档化） | 能用，`add(2, 3) === 5`                                                                                    | **也能用**，`add(2, 3) === 5`                              |
| Worker 里的 `my` / FS                | 没有                                                                                                       | 没有（JSC 报 `Can't find variable: my`）                   |
| Worker 里的 `crypto.getRandomValues` | 有（未文档化）                                                                                             | 有（未文档化）                                             |
| 逻辑层 `globalThis` / `BigInt`       | 都没有；非严格函数的 `this` 也是 `undefined`，`Function('return this')()` 是别的 realm                     | 都有                                                       |
| 写 `ArrayBuffer`                     | 落盘成 base64 文本，9 字节变 12 字节                                                                       | 原样 9 字节                                                |
| 写 `Uint8Array`                      | 报 90000                                                                                                   | **返回 `success`，落盘 0 字节**                            |
| `renameSync` 到已存在的目标          | 报 10025                                                                                                   | 直接覆盖                                                   |
| 写空文件（v3）                       | **报 error 2「接口参数无效」**，adapter 建库第一步就失败                                                   | v3：成功                                                   |
| 写到父目录不存在的路径（v3）         | 照样写成，不报 10022                                                                                       | v3：照样写成                                               |
| 读代码包里的二进制文件               | **当 UTF-8 文本读**，非法序列变成 `EF BF BD`：wa-sqlite.wasm 727646 字节读回 814795 字节，传什么编码都一样 | v4：与构建指纹逐字节一致（727646 字节），wasm 直接读原文件 |
| 代码包路径写法                       | 只认相对路径；`/wasm/add.wasm`、`./…` 报 error 2「无效参数」，`copyFileSync` / `statSync` 也一样           | v2：相对路径可读                                           |
| 代码包里的 `.base64.txt`             | 在，读回原样                                                                                               | **不在**，读报 10022（v3），**推断**代码包按文件类型过滤   |
| 单文件 / 文件夹配额（v3）            | 单文件 8 MiB 报 10028，文件夹 77 MiB 没撞上限                                                              | v3、v4 一样：单文件 12 MiB、文件夹 72 MiB 都没撞上限       |

两端共同的：

- **FS 失败返回错误对象，不抛**：`{ error: 10022, errorMessage }` 这类对象要自己判断。iOS 多一个 `message` 字段，文案与模拟器不同
- **没有 `openSync` / `readSync` / `writeSync` / `truncateSync`**：只有整文件读写
- **逻辑层拿不到任何随机源**：`my.getRandomValues` 不存在，`canIUse` 为 `false`，也没有 `crypto`
- **逻辑层没有 `queueMicrotask`**：adapter 的能力预检把它列为硬依赖。按 v2 的 iOS 形态推演（`dist-smoke.spec.ts`），即使全局对象和 `BigInt` 都在，adapter 也会在打开库之前拒绝，报「缺少 AiaoRX 必需能力: queueMicrotask」；对照组补上它之后全部实验跑通
- **读回的 `ArrayBuffer` 可能来自别的 realm**：`instanceof ArrayBuffer` 不可靠，探针改用 `Object.prototype.toString` 判断

模拟器 v3 最初的结果（四轮逐字段一致）：`prepare` 拿不到真实全局对象，核心包模块顶层撞上 `BigInt is not defined`，adapter 一步都没跑。

实验 host 加了三处绕行之后，**adapter 在模拟器上跑通了**（e2e 实测，约 122 秒一轮）：

1. **全局对象**：banner 的 `objectPrototypeGetter` 拿到真实全局对象；`runtimeRepairs` 在它上面补了 `BigInt` 与 `queueMicrotask`
2. **空写入**：用户文件经分帧层（`frameUserFiles`）写，每个文件前垫 1 字节头，读与 stat 时剥掉，adapter 建库要写的空文件也有 1 字节可写
3. **代码包二进制被改写**：构建在每个 `.wasm` 旁边放一份 `.base64.txt` 文本副本，base64 只含 ASCII，读回原样。v3 押的是 `.txt` 能进真机代码包，iOS 真机调试实测**押错了**（见下文 iOS v3），所以 v4 改成按构建指纹选源：构建给每个 wasm 记字节数 + FNV-1a 内嵌进页面包，实验 host 的 wasm 运行时先读 `.wasm` 原文件、与指纹对得上就用，对不上再读副本，两者都对不上就抛错。v7 起这套逻辑在 adapter 的 `readAlipayCodePackageWasm`，指纹改为锁定版本的常量。指纹只防平台改写、不防篡改

findings：WASM pass、同步 FS pass（包装层 + 分帧层 9 条探测全部符合 VFS 预期；裸 FS 照实记着空写入 error 2、写到不存在的父目录照样成功、裸写只有 base64 串字节一致——adapter VFS 打开时先建根目录、库文件平铺其下，不会写进不存在的目录）、随机源 pass（经 Worker 桥接）、用户目录 unknown（写 120 × 512 KiB 没撞配额）、持久化 pass（关闭重开 3 行逐字一致，integrity ok）。这三处绕行 v7 起都搬进了 adapter 的正式支付宝 host。

配额（模拟器 v3）：

- **单文件 7 MiB 写得进，8 MiB 报 10028「单个文件超限」**。文档写的是 10M，**推断**平台按 base64 串长计费：7 MiB 编码后约 9.3 MiB，8 MiB 约 10.7 MiB，正好卡在 10 MiB 两侧
- **文件夹没撞到 50M 上限**：写了 11 个 7 MiB 文件共 77 MiB 都成功（`fill.scope: null`）。真机上是否有这条限制未验证

`globalObjectMode`（IDE schema 里有、文档没有的 `mini.project.json` 字段）试过三个值，都不改变逻辑层没有 `globalThis` / `BigInt` 的事实：`enable` 没效果，`fake` 让模拟器崩了一次（没复现），`legacy` 没测完。IDE 会提示「globalObjectMode 可能是不支持的属性」。探针不用它。

模拟器的全局能力与 FS 字节语义都和真机不一样，凡是涉及这两类的结论都以真机为准。

iOS 真机调试 v3（2026-10-03，iPhone18,2 / iOS 26.6.2 / 支付宝 12.12.30.6000 / 基础库 2.10.42）：

- **代码包里没有 `.base64.txt`**：读两个副本都报 10022「文件/目录不存在」，核心实验停在「打开 persistence」，WASM 与持久化 fail、用户目录 unknown（`core.quota` 同样停在打开库）。**推断**真机代码包按文件类型白名单过滤，`.txt` 不在里面
- **代码包二进制读字节数正确**：`wa-sqlite/wa-sqlite.wasm` 读回 727646 字节，与原文件一致（是否逐字节原样 v3 没法回答，v4 用构建指纹回答）。`dist/` 连副本 2.07 MB、不含 `.txt` 1.10 MB，真机调试照样装上了，主包 2 MB 上限按过滤前还是过滤后算未确认
- **配额没按文档执行**：单文件写到计划上限 12 MiB 都成功，文件夹写 8 × 9 MiB 共 72 MiB 也没撞上限（`fill.scope: null`）。因此 `fileSystem` 里「writeFileSync(11 MiB) 期望抛错」记成 `asExpected: false`，同步 FS 判了 fail——这条期望是按文档写的，iOS 上不成立，不是 FS 包装层的问题。v5 改按 adapter VFS 的视角判：不拦就得整块落盘，拦下就得让 VFS 认成撞配额（报 `SQLITE_FULL`）
- **裸写**：`arrayBuffer`、带 `'binary'`、base64 串都字节一致，`typedArray` 读回不一致；空写入与写到不存在的父目录都成功
- 随机源经 Worker 桥接 pass；`runtimeRepairs` 只补了 `queueMicrotask`；`realmProbe.before` 为 `'object'`（iOS 有 `globalThis`）

iOS 真机调试 v4（同日、同一台设备，约 125 秒一轮）：**adapter 在 iOS 真机调试里跑通了**。

- **wasm 按指纹选源**：代码包二进制读与构建指纹逐字节一致（`wasm.codePackageBinary.bytesMatch: true`，727646 字节），两个 wasm 的 `sources` 都是 `binary`，adapter 经逻辑层标准 `WebAssembly` 实例化 wa-sqlite
- **持久化**：建库、写入、关闭重开后 3 行逐字一致，`integrity_check` ok；库文件 `/rx-persistence.sqlite.0` 8192 字节、`.rx-reserve` 131072 字节（逻辑字节）
- **配额仍没撞上**：经 SQLite 写满 120 × 512 KiB，裸文件单文件 12 MiB、文件夹 8 × 9 MiB 都成功，用户目录还是 unknown
- findings：WASM / 随机源 / 持久化 pass，用户目录 unknown；同步 FS 判 fail 只因超限写入那条（实写 11 MiB 成功，v4 还按文档期望抛错），其余 8 条探测都符合 VFS 预期。v5 改了这条的判法

iOS 真机调试 v5（2026-10-04，同一台设备，约 144 秒一轮）：超限写入实写 11 MiB、`statSync` 核对后删除，按新判法符合预期，**同步 FS 转 pass**；其余字段与 v4 逐项一致（只差电量、Worker 随机样本与文件时间戳）。findings：WASM / 同步 FS / 随机源 / 持久化 pass，用户目录 unknown

v6（2026-10-04，实验 host 的最后一版）：模拟器约 128 秒、真机约 186 秒一轮，**两端五行全 pass**，用户目录都带 `quota-unobserved`。真机代码包二进制读与指纹逐字节一致（727646 字节），但这次比对耗时约 4.4 秒；真机上 `/wasm/add.wasm` 这种绝对路径也读得到，模拟器仍报 error 2。真机报告没有区分是真机调试还是预览。

v7（2026-10-04，正式 host）：开发者工具与 iOS 真机（iPhone18,2 / iOS 26.6.2 / 支付宝 12.12.30.6000 / 基础库 2.10.42，扫码在真机上跑，非真机调试）**五行全 pass**，用户目录都带 `quota-unobserved`；真机一轮约 326 秒，比 v6 慢约 2.5 倍，主要耗在 wasm 指纹比对（之后已改成按下标循环，待重测）。矩阵据此改判 `supported`，`evidence.devtools` 与 `evidence.ios` 记 v7。

尚待确认的：

- **Android 真机**：还没跑。矩阵用维护者书面豁免（`waived: [android]`，caveat `android-unverified`）先改判；跑一份 v7 Android 预览、五行全 pass 后回填 `evidence.android`、撤掉豁免
- **配额**：iOS 经 SQLite 写满 120 × 512 KiB、裸文件单文件 12 MiB、文件夹 72 MiB 都没撞上，文档的 10M / 50M 没执行；有没有上限、在多大，现在的写入计划探不到，用户目录因此按门 2 判 pass、带 `quota-unobserved`
- **耗时**：指纹循环改动后在 iOS 真机重测一轮

## 本地测试

`pnpm nx test dev-rx-miniprogram-alipay-probe` 用的是 [Node 测试替身](src/__tests__/fake-alipay.ts)，**不是实验证据**。替身按实测建了 iOS 与模拟器两种 FS 形态：

- `run-probe.spec.ts` 跑源码：两种形态都经正式 host 跑通全部实验（Node 自带 `crypto`，这里的引导不会向 Worker 要随机数）；替身按实测，iOS 形态代码包里没有 `.base64.txt`、wasm 读原文件，模拟器形态的代码包二进制读改写成 UTF-8 文本、wasm 读文本副本
- `dist-smoke.spec.ts` 把构建产物放进只有 ECMAScript 内置对象的 vm 上下文里跑，复现两端的全局形态：逻辑层没有 `crypto`，引导经 Worker 随机源完成：iOS 形态正式 host 补上 `queueMicrotask` 后跑通；模拟器形态正式 host 找回全局对象、补上 `BigInt` 与 `queueMicrotask` 后跑通；另外检查 Worker 包就是 adapter 包里的脚本原文、IDE 跳过它的配置在产物里、wasm 文本副本与原文件逐字节一致、两种形态各自选对字节来源、跑完的页面状态带着报告 schema
- `experiments/fs-errors.spec.ts` 经正式 host 的 FS 跑超限写入的四种平台表现：按文档拦下（10028）、不拦（iOS 实测）、拦了但错误 VFS 认不出、报成功却只落一截，核对 v5 的判法
- `vfs-classifiers.spec.ts` 逐字比对 adapter VFS 里的缺失 / 已存在 / 配额正则，免得报告里的判定与 adapter 实际判定脱节
