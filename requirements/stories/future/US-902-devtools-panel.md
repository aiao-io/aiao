---
id: US-902
title: DevTools 面板
status: Done
priority: Low
epic: epic-003-ui-developer-tools
created: 2025-12-08
updated: 2026-10-06
tags: [tooling, devtools]
---

# 用户故事：DevTools 面板

## 作为/我想要/以便

**作为** 开发者
**我想要** 在浏览器 DevTools 中检查 AiaoRX 状态
**以便** 调试实时应用中的数据流

## 验收标准

| #   | 前置条件          | 操作          | 预期结果                                     | 状态 |
| --- | ----------------- | ------------- | -------------------------------------------- | ---- |
| 1   | Chrome 扩展安装   | 打开 DevTools | 显示 AiaoRX 面板                             | ✅   |
| 2   | AiaoRX 实例运行中 | 查看面板      | 展示所有实体和当前查询                       | ✅   |
| 3   | 实时查询监控      | 数据变更      | DevTools 面板实时更新                        | ✅   |
| 4   | 事件流追踪        | 查看事件面板  | 展示以 `RX_EVENT_TYPES` 为真相源的完整事件流 | ✅   |

## 技术笔记

- 核心包 `@aiao/rx-devtools`（版本见 `packages/rx-devtools/package.json`）在本仓库 `packages/rx-devtools/`，提供 `connector` / `sequence` / `serializer` 等运行时基础设施
- 浏览器扩展工程在 `apps/rx-devtools-extension/`，技术栈：Chrome Extensions API（MV3）+ Angular + Tailwind / daisyUI；面板本体在私有源码库 `modules/rx-devtools-panel/`（见 [US-904](./US-904-devtools-native-storage-contract.md)）
- 集成方式：宿主应用在建库后调用 `getDevToolsConnector().init(rx, getEntityMetadata)`（参考 `apps/dev-rx-react/src/app/rx/setup_rx_sqlite-wasm.ts`）

## 实现文件

- `packages/rx-devtools/` — DevTools 运行时连接器与序列化层
- `apps/rx-devtools-extension/` — Chrome DevTools 扩展工程
- `modules/rx-devtools-panel/` — 共享面板（Angular，源码嵌入）
- `apps/dev-rx-react/src/app/rx/setup_rx_sqlite-wasm.ts` — React 应用集成示例

## 参考

- [Epic: UI 组件与开发者工具](../../epics/epic-003-ui-developer-tools.md)
