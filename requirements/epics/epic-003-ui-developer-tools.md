---
id: epic-003-ui-developer-tools
status: Done
startDate: 2025-07-01
targetDate: 2026-12-01
owner: jimmy
---

# UI 组件与开发者工具

## 愿景

提供可定制的实体组件、代码编辑器组件和开发者工具，降低使用门槛，提升开发体验

## 目标

- [x] 实体组件 Headless API：三框架共享逻辑、消费方自定义展示，保留默认 UI（[US-403](../stories/ui/US-403-entity-components-headless.md)）
- [x] 代码编辑器组件（跨 3 端）
- [x] 浏览器 DevTools 面板（连接器 + Chrome 扩展）
- [x] Electron 原生本地存储 DevTools 调试
- [x] Tauri 原生本地存储 DevTools 调试

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-402 代码编辑器组件](../stories/ui/US-402-code-editor.md) (Medium)
- [US-403 实体组件 Headless API 与可定制展示层](../stories/ui/US-403-entity-components-headless.md) (Medium) — A 表单与共享契约 → B 已公开查询 service 的消费与绑定 → C 现有列表视图/详情与可选渲染 → D 独立消费验证与文档；以当前 main 的列表设置 API 为兼容基线
- [US-902 DevTools 面板](../stories/future/US-902-devtools-panel.md) (Low)
- [US-904 DevTools 原生本地存储调试](../stories/future/US-904-devtools-native-storage-contract.md) (Medium) — 单文件四阶段：
  - 阶段 A Electron 43 MV3 DevTools 可行性门禁
  - 阶段 B DevTools v2 协议（控制面 + provider 数据面）
  - 阶段 C DevTools 共享面板与 Chrome v2 迁移 — C1 可与阶段 B 并行
  - 阶段 D Electron 原生存储 DevTools 集成 — 仅阶段 A supported 时开工
- [US-905 Tauri DevTools 调试窗口、transport 与原生存储集成](../stories/future/US-905-tauri-native-devtools.md) (Medium) — 不等待 US-904 阶段 D
- [US-906 Electron 桌面端 DevTools 面板的开发者可用路径](../stories/future/US-906-electron-devtools-developer-path.md) (Medium) — 承接 US-904 阶段 D 的实测结论，给桌面开发者一份可用的 dev 扩展产物与流程
- [US-908 DevTools 传输取消与桌面文件会话的两条已知缺陷](../stories/future/US-908-devtools-transfer-session-defects.md) (Medium) — US-905 阶段 2 读出但不在其范围内修的两条缺陷

> Aiao Code 的 US-404～US-413 已随应用迁到 [aiao-io/aiao-vscode](https://github.com/aiao-io/aiao-vscode)，不再属于本 Epic。

> 七条只能由人做的回归（US-904 AC#34/#38/#39/#42 四条真实 Chrome 回归、AC#19 真实断连半边与
> AC#40 OPFS conformance 半边，加 US-906 AC#2 的人工半边）**不在承诺范围**：项目早期暂不做，
> v2 迁移的行为中性由自动化证据承担。
