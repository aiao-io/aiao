---
id: US-517
title: 可配置销售 BOM：特征、选项与选择条件
status: Done
priority: Low
epic: epic-009-bom-domain-model
created: 2026-09-22
updated: 2026-11-06
tags: [domain, bom, configuration]
---

# 用户故事：可配置销售 BOM：特征、选项与选择条件

## 作为/我想要/以便

**作为** 销售配置员
**我想要** 特征、选项值、选择条件与依赖约束作为独立实体，BOM 行引用选择条件
**以便** 一张 BOM 支撑整个变体族，而不是给每个变体维护一张

## 范围边界

### In Scope

- `config_char`（特征，带必选标记 `required`，AC#3）、`config_char_value`（选项值）、`config_condition`（选择条件表达式）、`config_constraint`（依赖约束）
- 行发生项（[US-507](US-507-bom-graph-skeleton.md)）的 `selection_condition_id` 引用选择条件
- 配置输入是 `ResolutionContext`（[US-508](US-508-bom-view-resolution.md)）的扩展字段，不另开第二套入参；
  给定上下文解析出入选行集，manifest 记录所用配置
- 环约束不因配置放宽：US-509 的并集无环把所有发生项都算进去，不论它在哪种配置下入选
- 配置不完整或冲突时的明确报错
- **选择条件的最小语法**：原子谓词 `特征 = 值`、`特征 != 值`、`特征 in (值, …)`，以 `AND` / `OR` / `NOT` 与括号组合；
  特征与值必须引用已存在的 `config_char` / `config_char_value`。持久化时同时记 `condition_grammar_version`，语法升级不改旧条件的含义
  （同 [US-511](US-511-bom-quantity-semantics.md) 的公式语法版本）
- **依赖约束的最小形态**（`config_constraint`，与选择条件同一语法版本）：
  - 种类两种：`exclude`（互斥：两侧条件同时满足即冲突）与 `require`（蕴含：左侧条件满足而右侧不满足即冲突）；
  - 两侧各是一条选择条件（同一条最小语法），引用已存在的 `config_char` / `config_char_value`，保存期校验（同 AC#5）；
  - 求值：对给定配置输入分别求两侧条件，按种类判冲突；冲突报告点名约束与两侧条件（AC#2）；
  - 只支持「条件 → 条件」一级，约束之间不做推理。**求解契约**：给定配置输入，返回入选行集与冲突清单；
    外挂求解器在这份契约上做约束传播，不在本故事内

### Out of Scope

- **约束求解器实现**——本故事只定数据模型与求解契约，求解可外挂
- 变式定价与报价
- 产品级配置界面——本 Epic 不做（需要时另立故事，写明阶段、前置、三端范围与选择 / 冲突 / 缺参的验收）。
  演示级选择 / 冲突 / 缺参面板随驱动场景（完整功能演示）落在 [US-525](US-525-bom-end-to-end-demo.md) 阶段 E，单端、不含求解器

## 验收标准

| #   | 前置条件                                      | 操作                            | 预期结果                                             | 状态 |
| --- | --------------------------------------------- | ------------------------------- | ---------------------------------------------------- | ---- |
| 1   | 行挂选择条件「颜色=红」                       | 选红 / 选蓝                     | 该行分别入选 / 落选                                  | ✅   |
| 2   | 约束「A 与 B 互斥」                           | 同时选 A 与 B                   | 配置被拒，错误里给出冲突项                           | ✅   |
| 3   | `required = true` 的特征未赋值                | 展开                            | 明确报「配置不完整」，**不静默产出部分结构**         | ✅   |
| 4   | 同一 BOM 两组配置输入                         | 分别展开                        | 得到两份不同的有效行集，共享同一份 `bom_line`        | ✅   |
| 5   | 选择条件不合最小语法，或引用不存在的特征 / 值 | 保存                            | 保存期拒绝，错误点名位置与未知标识；不留到展开期才炸 | ✅   |
| 6   | 配置「红」下 A→B、配置「蓝」下 B→A            | 保存第二条                      | 按 US-509 拒绝：两种配置互斥也不放行                 | ✅   |
| 7   | 同一配置输入                                  | 经 `ResolutionContext` 两次解析 | 结果与 manifest 相同；manifest 含配置输入            | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

## 技术笔记

**销售 BOM 不是一张图，是「结构 + 配置模型」。** 选择条件可以作为边属性挂在 `bom_line` 上，
但特征、选项值与依赖约束是独立实体集——图属性承载不了「A 与 B 互斥」这种**跨行约束**（AC#2），
它不属于任何一条边。

这是本 Epic 里唯一需要外部求解能力的故事。范围切法是：模型与契约在本故事内闭合，
求解器作为可替换实现（朴素求值足以覆盖 AC#1～#5 的场景；真实变体族的组合爆炸再谈约束传播）。

AC#6 沿用 US-509 的保守政策：要证明「红、蓝两种配置永不同时成立」就得把约束求解器搬进写入路径，
而无环的价值恰在于卷算与可达性表对**任何**解析上下文都成立。互斥配置下的反向结构是可以表达的——用不同物料——但不能共用一对物料互为父子。

**语法刻意只有比较与布尔组合。** AC#5 的「语法错误」需要一份语法才能判定；不给语法，它就退化成「解析器抛了就算错」，
测试无从穷举。比较与布尔组合覆盖「颜色 = 红 AND 电池 in (10Ah, 15Ah)」这类典型选择条件；数值区间、算术与函数调用
等真实变体族提出需求再升语法版本。

AC#3 遵守「无 fallback 兜底」：配置不完整时返回部分结构，会让下游 MRP 跑出一份看起来正常的错误需求。

## 价值待证

已随 [epic-009 解锁记录](../../epics/epic-009-bom-domain-model.md#价值待证整个-epic) 解锁（2026-10-12，owner 决定）。

## 实现文件

- `packages/rxdb-plugin-bom/src/entities.ts` — 配置四实体与引用约束
- `packages/rxdb-plugin-bom/src/resolve/config-condition.ts` / `config-validate.ts` — 语法、引用、完整性、冲突与共享解析过滤
- `packages/rxdb-plugin-bom/src/repository.ts` — 保存期校验
- `packages/rxdb-plugin-bom/src/__tests__/bom-config.spec.ts` — 双后端解析、保存与保守并集环回归

## 第 8 步关闭记录

当前结果见[BOM最终验收](../../../specs/021-bom-closure/closure-map.md)，本切片的阶段证据见[验收留档](../../../specs/021-bom-closure/story-validation-history.md#us-517)。

## References

- [epic-009 BOM 领域模型](../../epics/epic-009-bom-domain-model.md)
- [US-507 BOM 图骨架](US-507-bom-graph-skeleton.md) — 前置；行发生项
- [US-508 BOM 视图解析](US-508-bom-view-resolution.md) — 前置；配置扩入 `ResolutionContext`
- [US-509 DAG 约束与环路检测](US-509-bom-dag-cycle-detection.md) — 前置（AC#6 的存储层拒绝）；并集无环政策
- [US-511 展开数量正确性](US-511-bom-quantity-semantics.md) — 非前置；`condition_grammar_version` 沿用其 `formula_grammar_version` 的语法版本化做法
