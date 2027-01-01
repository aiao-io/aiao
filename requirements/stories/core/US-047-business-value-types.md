---
id: US-047
title: 金额与日期有自己的类型，大整数与二进制能同步
status: Backlog
priority: Medium
epic: epic-005-type-system-evolution
created: 2026-12-31
updated: 2026-12-31
tags: [core, property-type, decimal, date-only, bigint, binary, sync]
admission: pending
---

# 用户故事：金额与日期有自己的类型

## 作为/我想要/以便

**作为** 做订单、库存、考勤这类业务应用的开发者
**我想要** 金额不丢小数、日期不因时区差一天，大整数与二进制字段也能同步
**以便** 不用自己把金额存成分、把日期存成字符串，再在每个地方转换

## 价值待证

[`PropertyType`](../../../packages/rx/src/entity/property-types.interface.ts) 有 `number`、`integer`、`bigint`、`date`、`binary`，没有十进制小数，也没有只有年月日的类型：

- 金额用 `number` 会有二进制小数的误差，应用只能自己换成整数或字符串。
- 只有年月日的值用 `date` 存，换时区会差一天。界面输入那一层修过一次（[US-548](../domain/US-548-model-inputs-ui-sdk.md)），类型层没有。
- `bigint` 与 `binary` 只能留在本机，配了 [Supabase](../../../website/docs/adapters/supabase.md) 或 HTTP 远端的实体在连接时就被拒绝。

都有绕开的办法，还没有应用因此受阻，按 [CONVENTIONS「价值待证」](../../CONVENTIONS.md#价值待证)留在立项池。

**解锁条件**：有应用要存金额或只有年月日的值并且要同步，或因为自己转换出过错。三部分可以分开立项，先出现哪个症状就先做哪个。

## 范围边界

### In Scope

- 十进制小数类型：精度与小数位可声明，本地与远端都不丢精度
- 只有年月日的类型：不带时区，任何时区读出来是同一天
- `bigint` 与 `binary` 的远端读写、拉取与推送

### Out of Scope

- 币种换算、金额运算的函数库
- 只有时分秒的类型、任意精度整数
- 自动把已有的 `number`、`string` 字段转成新类型
- 大文件：归存储插件，`binary` 只适合小内容

## 验收标准

| #   | 前置条件                                | 操作                                       | 预期结果                                                               | 状态 |
| --- | --------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------- | ---- |
| 1   | 声明了精度与小数位的十进制字段          | 存取 `0.1`、`-0.01`、上限、超出精度的值    | 原样读回，不经过二进制小数；超出的报错，不悄悄取整                     | ⬜   |
| 2   | 同上                                    | 比较、排序、范围查询、求和                 | 按数值而不是按文字；SQLite 系与 PGlite 结论一致                        | ⬜   |
| 3   | 只有年月日的字段，设备在东八区与西五区  | 写入、读出、按日期筛选                     | 同一天                                                                 | ⬜   |
| 4   | 含新类型的实体                          | 撤销、切换分支、提交、跨标签页、加密、备份 | 值不变                                                                 | ⬜   |
| 5   | 含新类型、`bigint`、`binary` 的同步实体 | 两台设备推拉，含最大值与空值               | 两端与数据库里的值一致；旧版本客户端遇到不认识的类型时报错，不写坏数据 | ⬜   |
| 6   | 三端表单与列表                          | 输入、校验、显示新类型                     | 三端一致，错误提示写明精度或日期格式                                   | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待立项。

## 技术笔记

- [路线图排期约束](../../roadmap.md#排期约束) 1：不得在 DTO 里另定 `bigint` / `binary` 的传输写法，沿用变更日志的编码。
- SQLite 没有十进制类型，要先定存成什么才能保住排序与求和；这一项决定工作量。
- 变更日志的编码版本要抬，旧客户端要能拒绝。

## 实现文件

- `packages/rx/src/entity/`、`packages/rx/src/system/change-codec.ts`
- `packages/rx-adapter-sqlite-core/`、`packages/rx-adapter-pglite/`、`packages/rx-adapter-supabase/`、`packages/rx-adapter-http/`
- `packages/rx-model*/`

## References

- [US-011 PropertyType 支持 bigint 与 binary](./US-011-property-type-bigint-binary.md)
- [US-012 字段语义元数据](./US-012-field-semantic-metadata.md)
