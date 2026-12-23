# rx-plugin-replay

`@aiao/rx` 的会话录制回放插件，**默认不录**，由应用显式开始。它用 rrweb 录下页面 DOM，事件写进一个**独立的录制库**，被录的应用库里不多一行数据。回放时间轴上会标出工作树的 commit，点一下标记，就能把工作树恢复到那次提交。

rrweb 钉在精确版本 `2.2.2`。回放组件按需 `import('rrweb')`，所以不打开回放视图，rrweb 回放端就不会被加载。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-plugin-replay rxjs
# 需要 commit 标记与恢复时再装（可选 peer）
pnpm add @aiao/rx-plugin-working-tree
```

## 用法

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { aiaoRxPluginReplay } from '@aiao/rx-plugin-replay';

// 录制库工厂：返回另一个 AiaoRx，不要返回被录的应用库
const createRecordingDb = entities =>
  new AiaoRx({
    dbName: 'my-app-replay',
    entities: [...entities],
    multiInstance: false,
    sync: `{ local: { adapter: 'sqlite-wasm' }, type: SyncType.None }`
  }).adapter('sqlite-wasm', async db => new AiaoRxAdapterSqlite(db, sqliteOptions));

db.use(aiaoRxPluginReplay, {
  createRecordingDb,
  limits: { sessionBytes: 16 * 1024 * 1024, storeBytes: 128 * 1024 * 1024 },
  record: `{ maskTextSelector: '.secret' }`
});
await db.connect('sqlite-wasm');

const sessionId = await db.replay.start();
// …用户操作…
await db.replay.stop();

const sessions = await db.replay.listSessions(); // 状态 / 事件数 / 体积
const events = await db.replay.readEvents(sessionId);
```

录制库工厂在每个连接纪元里只调用一次，时机是第一次需要存储时。返回的库如果还没 `init()`，插件会先替它 `init()`，再 `connect()`，作用域释放时一并 `destroy()`。工厂抛错或返回的库连不上时，插件抛 `AiaoRxReplayError('recording_db_unavailable')`，下一次调用会重新调用工厂。

`db.replay` 是 `ReplayManager`，成员如下：

- 录制：`state$`、`start()`、`stop()`
- 读取：`listSessions()`、`readEvents(id, range?)`、`listCommitMarkers(id)`、`exportSession(id)`
- 空间：`deleteSession(id)`、`usage()`
- 恢复：`restoreToCommit(commitId)`

页面刷新时，录制会话会通过 `sessionStorage` 暂存续上同一个 id：还没冲刷的事件不会丢，暂存不完整时写一条 `gap` 标记。

## 体积上限

上限按事件 `JSON.stringify` 后的 UTF-8 字节计，两项都可配置：

| 选项                  | 默认    | 超出时                                                                           |
| --------------------- | ------- | -------------------------------------------------------------------------------- |
| `limits.sessionBytes` | 16 MiB  | 该会话停录，写一条 `truncated` 标记（`session_limit`），会话状态变为 `truncated` |
| `limits.storeBytes`   | 128 MiB | `start()` 抛 `AiaoRxReplayError('store_limit')`                                  |

插件**绝不自动删除**旧录像，释放空间只能调用 `deleteSession()`。

## 脱敏

- `maskAllInputs` 默认为 `true`，输入框里的值只录成同样长度的 `*`。
- 给元素加上 `data-rx-replay-block` 属性（`REPLAY_BLOCK_SELECTOR`），它在录像里就只剩一个同尺寸的占位块。这个选择器总会并入你传的 `record.blockSelector`。
- `record` 透传 rrweb 的 `maskInputOptions` / `maskTextSelector` / `maskTextClass` / `blockSelector` / `blockClass` / `ignoreSelector`，含义以 rrweb 文档为准。

## commit 标记与恢复

被录的库装了 `@aiao/rx-plugin-working-tree` 时，录制中的每次提交都会写一条 `commit` 标记（rrweb Custom 事件，`tag` 为 `rx-replay:commit`）。标记来自工作树门面的 `commits$`。

`restoreToCommit(commitId)` 每次调用时都现取工作树凭据，再调 `workingTree.restore()`。语义与它相同：业务表变成那次提交的数据，与 HEAD 的差异记作未提交改动，之后 `commit()` 留下、`discard()` 退回 HEAD。0.0.28 及更早只写工作树条目、业务表不动，升级说明见[迁移指南](https://docs.aiao.io/docs/migration/working-tree-discard-restore)。被拒绝时用 `replayRestoreHint(reason)` 取提示文案，可能的 `reason`：

- `conflict`
- `dirty_working_tree`
- `incompatible_schema`
- `unreachable_target`
- `side_branch_target`（提交只在合并进来的侧枝上，沿第一父链退不到）

没装工作树插件时抛 `working_tree_unavailable`。

## 回放

`mountReplayer(host, { replay, sessionId, initialTime, onTimeChange, onCommitRestore })` 会在 `host` 里挂出以下内容：

- rrweb 回放 iframe
- 播放 / 暂停按钮
- 时间轴
- commit 标记列表

它返回 `play` / `pause` / `seek` / `update` / `destroy` 句柄。三个框架的封装 API 对称：

- Angular：[`@aiao/rx-plugin-replay-angular`](/api/rx-plugin-replay-angular/README.md)
- React：[`@aiao/rx-plugin-replay-react`](/api/rx-plugin-replay-react/README.md)
- Vue：[`@aiao/rx-plugin-replay-vue`](/api/rx-plugin-replay-vue/README.md)

## 错误

插件的业务错误统一抛 `AiaoRxReplayError`，请按 `code` 分支处理，不要匹配 `message`。可能的 `code`：

- `no_dom`
- `already_recording`
- `store_limit`
- `recording_db_unavailable`
- `session_not_found`
- `session_recording`
- `working_tree_unavailable`
- `invalid_marker`
- `not_installed`

## 测试

以下命令在仓库根目录执行；pnpm 的 preinstall 门禁要求 Node 26。

### 包内测试

```bash
pnpm  nx test rx-plugin-replay                                 # node 环境：上限、续录、commit 标记、恢复、选项校验、三框架 parity 契约
pnpm  nx run rx-plugin-replay:test-browser                     # 真实 chromium：*.browser.spec.ts（rrweb 录制 / 回放、脱敏）
REPLAY_BENCH=1 pnpm  nx test rx-plugin-replay -- store.bench   # 写入基准，中位数 < 100 ms；默认不跑
```

`test` 只跑 node 环境，`*.browser.spec.ts` 只有 `test-browser` 会跑：改了录制、回放或脱敏，记得跑后者。

### 在 demo 里手动验证

1. `pnpm nx serve dev-rx-angular`，打开 `http://localhost:4200/replay`，打开录制开关（页面会重新加载）。
2. 在 `/todo` 建两条 Todo，各提交一次，回到 `/replay` 停止录制。
3. 在会话列表里点「回放」：时间轴可以拖动，两个 commit 标记按提交顺序排列。
4. 点第一个标记：回放跳到第一次提交那一刻，状态区显示 `Restored …`，`/working-tree` 上工作树变脏。
5. 在「脱敏演示」的输入框里打字再回放：输入只剩同样长度的 `*`，`data-rx-replay-block` 区块只剩占位块。
6. 关掉开关后重新加载：DevTools Network 里不出现 `rrweb` 与 `rx-plugin-replay` 的 chunk，IndexedDB 里不新建 `*-replay` 库。

### demo e2e

```bash
pnpm nx e2e dev-rx-angular-e2e -- replay.spec
```

`apps/dev-rx-angular-e2e/src/replay.spec.ts` 覆盖：刷新后续录同一会话、录制不进应用库、commit 标记与恢复、输入遮蔽与 block 占位。

### 与 e2e 失败现场的关系

Angular e2e 默认不打开录制，e2e 失败时留下的现场里**没有** rrweb 录像：

| 产物                                  | 何时产生                                               | 怎么看                                                            |
| ------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------- |
| Playwright trace（`trace.zip`）       | 用例失败时保留，通过的用例不留                         | `npx playwright show-trace <trace.zip>`，或在 HTML 报告里点 Trace |
| 数据归档（附件 `rx-failure-archive`） | 用例失败时自动导出；`failure-archive.spec.ts` 主动导出 | demo 的 `/failure-archive` 页导入                                 |

两者都在 `apps/dev-rx-angular-e2e/test-output/playwright/` 下：trace 在 `output/<用例>/`，附件在 `report/data/*.bin`（以 `RXDBBAK` 开头）。用
`npx playwright show-report apps/dev-rx-angular-e2e/test-output/playwright/report` 打开报告，能看出每个附件属于哪个用例。每次跑 e2e 都会覆盖这个目录。

导入页的验证（`http://localhost:4200/failure-archive`，页面根节点的 `data-phase` 反映状态）：

| 场景       | 操作                             | 预期                                             |
| ---------- | -------------------------------- | ------------------------------------------------ |
| 解析       | 选择归档文件                     | `idle` → `parsed`，显示库名、创建时间、格式版本  |
| 导入       | 点「导入并打开」                 | `importing` 后整页重载，顶部出现导入库提示条     |
| 非法文件   | 选一个非归档文件                 | `error`，显示错误码，没有「打开该库」            |
| 重复导入   | 「回到默认库」后再导入同一份归档 | `target_not_empty`，「打开该库」打开之前导入的库 |
| 目标被占用 | 导入库还在别的标签页开着时再导入 | `target_busy`，同样提供「打开该库」              |

- 归档恢复到**原库名**：在生成归档的同一个浏览器 profile 里导入会直接 `target_not_empty`，手动测请用无痕窗口或另一个 profile。
- 导入后应用一直打开导入库（localStorage 键 `rx-demo-imported-db-name`），点提示条上的「回到默认库」恢复。
- 在导入库上同样可以打开 `/replay` 的录制开关，录下自己复现的过程；commit 标记照常和工作树联动。

想看一个完整的失败现场，临时让某条 Angular e2e 用例失败（例如断言一个不存在的 test id），跑完后同一个用例下会同时有
trace、`rx-failure-archive` 与 `rx-failure-summary`：先看 trace 了解「做了什么」，再导入归档查看「数据当时的状态」。

## 文档

- 仓库主页：[https://github.com/aiao-io/aiao](https://github.com/aiao-io/aiao)
- 插件指南见项目文档站

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)

## Classes

| Class                                                                       | Description                                                                                     |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [AiaoRxPluginReplay](/api/rx-plugin-replay/classes/AiaoRxPluginReplay.md)   | `@aiao/rx-plugin-replay` 主类：每个连接纪元建一个 ReplayRuntime，纪元释放时停录制并销毁录制库。 |
| [AiaoRxReplayError](/api/rx-plugin-replay/classes/AiaoRxReplayError.md)     | `@aiao/rx-plugin-replay` 抛出的全部业务错误。                                                   |
| [ReplayEventRecord](/api/rx-plugin-replay/classes/ReplayEventRecord.md)     | 一条 rrweb 事件（表 `replay_event`），只存在于录制库。                                          |
| [ReplaySessionRecord](/api/rx-plugin-replay/classes/ReplaySessionRecord.md) | 录制会话（表 `replay_session`），只存在于录制库。                                               |

## Interfaces

| Interface                                                                                    | Description                                                                                                                                                 |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [AiaoRxReplayOptions](/api/rx-plugin-replay/interfaces/AiaoRxReplayOptions.md)               | `rx.use(aiaoRxPluginReplay, options)` 的选项。                                                                                                              |
| [ReplayCommitMarker](/api/rx-plugin-replay/interfaces/ReplayCommitMarker.md)                 | 录像里的一个 commit 标记（`listCommitMarkers()`）。                                                                                                         |
| [ReplayerCommitRestoreEvent](/api/rx-plugin-replay/interfaces/ReplayerCommitRestoreEvent.md) | 点 commit 标记恢复的结果；`restoreToCommit()` 抛错时 `reason` 为 `'error'`。                                                                                |
| [ReplayerHandle](/api/rx-plugin-replay/interfaces/ReplayerHandle.md)                         | [mountReplayer](/api/rx-plugin-replay/functions/mountReplayer.md) 返回的句柄。非就绪态 `play` / `pause` / `seek` 是空操作，`destroy()` 之后一切都是空操作。 |
| [ReplayerOptions](/api/rx-plugin-replay/interfaces/ReplayerOptions.md)                       | 回放器的输入（`git show 2e820521:specs/005-us-909-session-replay/contracts/replayer-component.md` §1）。                                                    |
| [ReplayEventRange](/api/rx-plugin-replay/interfaces/ReplayEventRange.md)                     | `readEvents()` 的时间区间（闭区间，epoch ms）。                                                                                                             |
| [ReplayManager](/api/rx-plugin-replay/interfaces/ReplayManager.md)                           | 录制回放入口（`rx.replay`）。                                                                                                                               |
| [ReplayMarkerPayloads](/api/rx-plugin-replay/interfaces/ReplayMarkerPayloads.md)             | 各标记 tag 对应的 payload 形状。                                                                                                                            |
| [ReplaySessionExport](/api/rx-plugin-replay/interfaces/ReplaySessionExport.md)               | `exportSession()` 的结果：会话概要 + 按 `seq` 排好的全部事件。                                                                                              |
| [ReplaySessionInfo](/api/rx-plugin-replay/interfaces/ReplaySessionInfo.md)                   | 一个录制会话的概要（`listSessions()` / `exportSession()`）。                                                                                                |
| [ReplayUsage](/api/rx-plugin-replay/interfaces/ReplayUsage.md)                               | 录制库用量（`usage()`）。                                                                                                                                   |
| [ResolvedReplayOptions](/api/rx-plugin-replay/interfaces/ResolvedReplayOptions.md)           | 补齐默认值、校验过的选项。                                                                                                                                  |

## Type Aliases

| Type Alias                                                                                   | Description                                                                            |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [AiaoRxReplayErrorCode](/api/rx-plugin-replay/type-aliases/AiaoRxReplayErrorCode.md)         | [AiaoRxReplayError](/api/rx-plugin-replay/classes/AiaoRxReplayError.md) 的可判别原因。 |
| [AiaoRxReplayRecordOptions](/api/rx-plugin-replay/type-aliases/AiaoRxReplayRecordOptions.md) | 透传给 rrweb `record()` 的脱敏 / 屏蔽选项子集；含义照 rrweb 文档。                     |
| [ReplayMarker](/api/rx-plugin-replay/type-aliases/ReplayMarker.md)                           | [parseReplayMarker](/api/rx-plugin-replay/functions/parseReplayMarker.md) 的结果。     |
| [ReplayMarkerTag](/api/rx-plugin-replay/type-aliases/ReplayMarkerTag.md)                     | 本插件的标记 tag。                                                                     |
| [ReplayRecordingDbFactory](/api/rx-plugin-replay/type-aliases/ReplayRecordingDbFactory.md)   | 录制库工厂：收到本插件的实体清单，返回一个**独立**的 `AiaoRx`（不要是被录的应用库）。  |
| [ReplayRestoreRejection](/api/rx-plugin-replay/type-aliases/ReplayRestoreRejection.md)       | `restoreToCommit()` 被拒的五种原因（与工作树 `restore()` 的 `reason` 同值）。          |
| [ReplayRestoreResult](/api/rx-plugin-replay/type-aliases/ReplayRestoreResult.md)             | `restoreToCommit()` 的结果：工作树 `restore()` 结果里回放用得上的那部分。              |
| [ReplaySessionStatus](/api/rx-plugin-replay/type-aliases/ReplaySessionStatus.md)             | 会话行的状态：录制中 → 已停止 / 已截断（终态）。                                       |
| [ReplayState](/api/rx-plugin-replay/type-aliases/ReplayState.md)                             | `rx.replay.state$` 的值。                                                              |
| [ReplayTruncatedCode](/api/rx-plugin-replay/type-aliases/ReplayTruncatedCode.md)             | 会话被截断的原因：单会话超限或录制库总量超限。                                         |

## Variables

| Variable                                                                            | Description                                                                                                                                                  |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [aiaoRxPluginReplay](/api/rx-plugin-replay/variables/aiaoRxPluginReplay.md)         | 录制回放插件工厂：`rx.use(aiaoRxPluginReplay, { createRecordingDb })`。                                                                                      |
| [REPLAY\_BLOCK\_SELECTOR](/api/rx-plugin-replay/variables/REPLAY_BLOCK_SELECTOR.md) | 永远并入 `record.blockSelector` 的选择器：给元素加上 `data-rx-replay-block` 属性， 它在录像里就只剩一个同尺寸的占位块。应用不需要懂 rrweb 也能标出敏感区块。 |
| [REPLAY\_ENTITIES](/api/rx-plugin-replay/variables/REPLAY_ENTITIES.md)              | 录制库需要的全部实体；`createRecordingDb` 工厂收到的就是这一组，原样交给 `new AiaoRx({ entities })`。                                                        |
| [REPLAY\_MARKER\_TAGS](/api/rx-plugin-replay/variables/REPLAY_MARKER_TAGS.md)       | 本插件写进录像的三种标记 tag。                                                                                                                               |

## Functions

| Function                                                                  | Description                                                                                                              |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [mountReplayer](/api/rx-plugin-replay/functions/mountReplayer.md)         | 在 `host` 里渲染一个会话的回放器：rrweb 回放、播放 / 暂停、时间轴、commit 标记（点了恢复工作树）与恢复结果。             |
| [parseReplayMarker](/api/rx-plugin-replay/functions/parseReplayMarker.md) | 把一条 rrweb 事件解析成本插件的标记。                                                                                    |
| [replayRestoreHint](/api/rx-plugin-replay/functions/replayRestoreHint.md) | `restoreToCommit()` 被拒时给用户看的一句英文提示（`git show 2e820521:specs/005-us-909-session-replay/research.md` D8）。 |
