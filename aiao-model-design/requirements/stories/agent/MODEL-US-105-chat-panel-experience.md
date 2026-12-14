---
id: MODEL-US-105
title: AI 对话面板体验
status: Done
priority: High
epic: MODEL-EPIC-001
created: 2026-12-14
updated: 2026-12-14
tags: [agent, designer, angular, ux]
dependsOn: [MODEL-US-102, MODEL-US-104]
capabilities: []
---

# 用户故事：AI 对话面板体验

## 作为/我想要/以便

**作为** 用 AI 建模的设计器用户
**我想要** 打开 AI 面板就能直接说需求，按发生顺序看到 AI 做了什么，并在面板里清楚地审阅、合并或丢弃它的修改
**以便** 不再先点「新建会话」才能输入、不必往上翻找本轮总结，也不会在出错或待合并时不知道下一步该做什么。

现状（2026-12-14 用脚本化智能体在 Chromium 里走查，源码可复验）：

- 打开面板先进会话列表，必须点「新建会话」才能输入，每点一次就多一条空的「新会话」记录；抽屉标题栏与面板标题栏叠了两层，「建模智能体」与「Enter 发送」提示在头部和输入框里各重复一次，抽屉的「AI 助手」「账号」等文案写死在模板里。
- 一条助手消息的全部正文合并后放在最上面，工具卡片排在后面：本轮结束时末尾是工具列表，总结要往上翻；作答提问后，续轮的工具与总结都出现在问题卡片之前，卡片停在最后，选中项与未选项一起变灰，看不出选了什么。
- 生成中输入框被禁用、焦点丢失；进度同时显示在消息气泡、列表底部和输入框三处。
- 存在 AI 分支时（`operationState` 为 `previewing`）一轮失败不显示任何东西：重试按钮只在 `idle` 时出现，失败原因（`chat.error`）从来不显示。
- 分支栏显示内部分支 ID（`ai-xxxx → main`），合并与丢弃是只有 `title` 的图标按钮，丢弃不确认；差异列表的类型是英文（`entity`、`property`），被 `max-h-64 overflow-hidden` 截断。
- 提问待回答时输入框整个锁住，选项都不合适时无法作答；会话删除不确认，删除按钮只在悬停时可见。

## 范围边界

### In Scope

- 面板结构：单一头部（标题、对话记录、新对话、账号、关闭），对话记录是面板内的一个视图；无活跃会话时直接是可输入的新对话，发送第一条消息时才建会话。
- 空状态：按模型状态给建议，列出最近的对话；AI 入口不可用时说明原因并给出对应操作。
- 消息：按发生顺序呈现正文、工具操作组与提问；工具调用折叠成一行摘要，可展开；单一的进度提示写明当前动作；复制常驻。
- 输入框：生成中可编辑、发送前保留焦点；提问待回答时输入的文字作为回答回填。
- 审阅条：待合并修改的计数、按实体分组的中文变更列表、文字的合并与丢弃按钮；丢弃与删除对话先确认；合并、丢弃后的结果提示；工具栏 AI 按钮的待合并标记；⌘/Ctrl+J 开关面板。
- 失败与可用性：一轮失败的原因与重试在任何分支状态下都显示。
- 浏览器验收：新增 `build-agent-fixture` 构建，用脚本化智能体替换网关与会话传输，Chromium 用例覆盖上述流程。

### Out of Scope

- 把画布上选中的实体作为上下文发给智能体：需要改智能体的 clientData 与提示词并重新部署，另立故事；本故事去掉输入框里暗示「AI 知道当前实体」的标签，建议文案也不再引用「当前实体」。
- 重新生成已完成的一轮：上一轮的操作已写进 AI 分支，重跑会重复建模，需要先设计回滚语义。
- 会话改名、置顶与跨设计的会话搜索。

## 验收标准

| #   | 前置条件                       | 操作                                     | 预期结果                                                                                                                                                        | 状态 |
| --- | ------------------------------ | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | AI 可用，没有活跃会话          | 打开 AI 面板                             | 直接显示新对话：输入框可用并获得焦点；空模型给建模示例、已有实体时给解释与检查类建议，点建议填入输入框；列出最近 3 条对话可一键打开；不新建会话记录             | ✅   |
| 2   | 新对话                         | 发送第一条消息                           | 自动建会话并以消息开头命名，消息与回复出现在面板里；「对话记录」视图可搜索、切换、删除会话，「新对话」回到空状态                                                | ✅   |
| 3   | 打开面板                       | 查看头部                                 | 只有一层头部：会话名或「新对话」、对话记录、新对话、账号、关闭；抽屉不再叠标题栏，面板文案全部来自翻译表（中英文键一致）                                        | ✅   |
| 4   | 一轮进行中                     | 观察消息与输入框                         | 输入框保持可编辑但不能发送，焦点不丢；消息里只在本轮末尾显示一处进度，写明当前动作（思考中 / 正在新建实体…）；可停止                                            | ✅   |
| 5   | 一轮包含正文与多次工具调用     | 本轮结束后查看                           | 正文与操作按发生顺序排列，本轮总结在最下方；连续的工具调用折叠成「已完成 N 项操作」，被校验拒绝的单独计数，展开可看每项结果；用户消息为右侧气泡，助手消息无头像 | ✅   |
| 6   | 智能体提问，问题待回答         | 选一个选项，或在输入框直接输入回答并发送 | 输入的文字作为回答回填（`optionId` 为 `custom`）并续轮；回答后卡片标出所选答案，续轮内容出现在卡片之后                                                          | ✅   |
| 7   | AI 分支有写入                  | 查看输入框上方                           | 审阅条显示「AI 修改待合并」与新增 / 修改 / 删除计数，展开为按实体分组的中文变更；生成中合并与丢弃禁用；丢弃先确认；合并或丢弃后显示结果提示                     | ✅   |
| 8   | AI 分支有写入，面板关闭        | 查看工具栏                               | AI 按钮带待合并标记；⌘/Ctrl+J 打开面板并聚焦输入框，再按一次关闭                                                                                                | ✅   |
| 9   | 一轮失败（含 AI 分支存在时）   | 查看面板                                 | 显示失败原因与重试，重试后正常续轮；会话服务自身的错误同样显示                                                                                                  | ✅   |
| 10  | 未登录、未配置、不可用或连接中 | 打开 AI 面板                             | 空状态说明原因：未登录给出登录入口，不可用给出原因与重试，连接中显示为进行中；输入框禁用                                                                        | ✅   |
| 11  | 对话记录里有会话               | 删除一条                                 | 先确认，取消则保留；触屏设备上删除按钮常驻可见                                                                                                                  | ✅   |
| 12  | `build-agent-fixture` 构建     | 运行 `aiao-model-design-web-e2e:e2e`     | Chromium 用例覆盖 1～11 的主要流程并通过；生产构建的冒烟用例不变                                                                                                | ✅   |
| 13  | 本地                           | 运行 web 的 lint、类型检查、单测与构建   | 全部通过，生产构建不含脚本化智能体                                                                                                                              | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 映射与服务：`services/agent-messages.spec.ts`（按顺序的块、提问位置、当前动作）、`__tests__/services/agent-conversation.service.spec.ts`（首条消息建会话并命名、不可用时不建、新对话不建空记录、自由回答回填 `custom`、AI 分支存在时失败可重试、合并与丢弃的结果提示）——#1、#2、#4、#6、#7、#9。
- 组件（happy-dom 真实渲染）：`__tests__/components/ai/` 下的面板、输入框、消息、消息列表、操作组、空状态、审阅条、变更列表、对话记录，`adapters/ai-drawer.component.spec.ts`，`__tests__/components/designer-toolbar.component.spec.ts`，`__tests__/designer-keyboard.spec.ts`，`__tests__/i18n/translations-sync.spec.ts`——#1～#11。
- 浏览器：`apps/web-e2e/src/ai-panel.spec.ts` 跑在 `build-agent-fixture` 构建上，与生产构建的冒烟用例同一个目标；复验 `pnpm nx run aiao-model-design-web-e2e:e2e`，加 `--repeat-each=2` 查不稳定——#1～#12。
- 门禁：`pnpm nx run-many -t lint typecheck test build -p aiao-model-design-web`（lint 0 警告）；`grep -rl md-agent-fixture dist/aiao-model-design/apps/web/browser` 为空，`build-agent-fixture` 的产物里能检索到——#13。汇总见[验收台账](../../verification-report.md#ai-对话面板)。

## 技术笔记

- **消息块**：`toChatItems` 把助手消息的片段按出现顺序收成块：相邻正文合成一段，相邻工具调用合成一组，`ask_user` 是独立的提问块；`step-start`、推理与空正文不打断分组。流式消息另给出当前动作：最后一个有内容的片段是进行中的工具时是该工具，正文正在输出时为空，其余为思考中。旧会话没有块，按 `content` 显示。
- **新对话**：`startNewChat()` 只清活跃会话，不建记录；`send()` 没有活跃会话时先建一个以消息开头命名的会话（空白折成一个空格，超过 30 个字符截断），AI 入口不可用时不建。`createSession()` 走同一段逻辑。
- **自由回答**：提问待回答时 `send(text)` 改为 `answer(toolCallId, { optionId: 'custom', label: text })`，与点选项同一条回填与续轮路径，不产生新的用户消息；`ask_user` 的输出 schema 接受任意 `optionId`，智能体与提示词不用改。
- **失败与结果**：`turnError` 取当前会话 `chat.error` 的说明，面板在不处于生成中时给出重试（与是否存在 AI 分支无关）；会话服务自身的失败仍走 `error`。合并或丢弃后 `reviewOutcome` 记下处理的变更条数，下一轮开始、切换会话或用户关闭时清掉。丢弃与删除对话由设计器经 `ConfirmDialogService` 确认后才调用服务。
- **抽屉**：抽屉只是容器，第一次打开后面板常驻、关上只隐藏，草稿与滚动位置都保留；面板经 `visible` 输入在变为可见时聚焦输入框。设计器在 document 上监听 ⌘/Ctrl+Z 做模型撤销，面板拦下输入框里的撤销、重做，让它们留给文字编辑；⌘/Ctrl+J 在输入框里也能开关面板。
- **正文样式**：Markdown 正文经 `innerHTML` 插入，元素不带组件的样式作用域属性，仿真封装下 `.ai-message-content` 的列表、段落样式一条也没生效；消息组件改为不封装，选择器都以 `.ai-message-content` 开头。
- **浏览器验收层**：见 [D-07](../../decisions.md#d-07验收分层)。脚本化智能体在草稿上用 `applyOps` 校验自己的操作，与真实工具一样失败时输出原因（「博客」脚本故意有一次关系名冲突），所以「未通过校验」的计数与展开内容是真实路径。

## 实现文件

- `aiao-model-design/apps/web/src/app/model-designer/components/ai/` — 面板（`ai-chat-panel`）、输入框（`ai-composer`）、消息（`ai-message`、`ai-message-list`）、操作组（`ai-tool-group`）、空状态（`ai-empty-state`）、审阅条（`ai-review-bar`、`branch-diff-view`）、对话记录（`ai-session-list`）与类型（`ai-chat.types`）；原 `branch-manager` 删除。
- `aiao-model-design/apps/web/src/app/model-designer/services/agent-messages.ts` — 消息映射为按顺序的正文、操作组与提问块，以及当前动作。
- `aiao-model-design/apps/web/src/app/model-designer/services/agent-conversation.service.ts` — 新对话、首条消息建会话、自由回答、失败原因与审阅结果。
- `aiao-model-design/apps/web/src/app/model-designer/designer.component.ts`、`designer-keyboard.ts`、`components/toolbar/` — 确认、关闭、⌘/Ctrl+J 与工具栏待合并标记。
- `aiao-model-design/apps/web/src/app/adapters/ai-drawer.component.ts` — 抽屉只保留容器与宽度调整，关上只隐藏。
- `aiao-model-design/apps/web/src/app/agent-providers.ts`、`src/e2e-fixture/` — 智能体接入的提供者与脚本化智能体（仅 `build-agent-fixture` 构建）。
- `aiao-model-design/apps/web-e2e/src/ai-panel.spec.ts` — AI 面板的 Chromium 用例。

## References

- [MODEL-US-102](MODEL-US-102-designer-durable-session.md)
- [MODEL-US-104](MODEL-US-104-clarifying-questions.md)
- [D-07](../../decisions.md#d-07验收分层)
