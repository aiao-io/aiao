# 候选领域：外勤 / 现场作业采集（巡检、工单、盘点、问卷）

> 本文是候选领域分析，不是用户故事，不参与状态统计。状态与维护规则见
> [本目录 README](README.md)。

**一句话结论**：引擎能力使用面最广的品类——表单、离线、小程序、加密、树层级全对口；
但唯一硬缺口恰好落在现场刚需上（拍照留证），另有小程序端搜索未放行。

**对标产品**：简道云（低代码现场表单）；外勤 365 / 纷享销客外勤；今日水印相机（巡检留证）；
草料二维码（巡检）。

## 契合点：现有能力逐项映射

| 产品功能                         | 引擎现有能力                                                                                                            | 出处                                                                                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 采集表单                         | 表单密集业务的主场：`@aiao/rx-model` 模型直接驱动三端表单 / 详情 / 表格                                                 | [vision](../vision.md) 阶段 4                                                                                                                                                        |
| 无网现场                         | Local-first：断网录入、回网经 QueryCache outbox 排队重放 REST 写入（HTTP 适配器 v1；不是 Full / Filter changelog 同步） | [US-212](../stories/adapter/US-212-http-adapter.md)                                                                                                                                  |
| 回传失效通知                     | HTTP 适配器 changeFeed（SSE 只做失效通知并触发重查）                                                                    | [US-023](../stories/core/US-023-querycache-remote-invalidation.md)                                                                                                                   |
| 小程序端（微信 / 抖音 / 支付宝） | 小程序适配器（实验性）+ Taro 插件一行接入                                                                               | [US-209](../stories/adapter/US-209-miniprogram-adapter.md) · [US-211](../stories/adapter/US-211-multi-miniprogram-platforms.md) · [US-219](../stories/adapter/US-219-taro-plugin.md) |
| 敏感采集数据                     | 加密 keyring 内建                                                                                                       | [US-803](../stories/future/US-803-local-encryption.md)                                                                                                                               |
| 设备 / 资产层级                  | 树插件（单父邻接表）                                                                                                    | [capability-matrix](../capability-matrix.md)                                                                                                                                         |
| 数据安全                         | 一致性备份与恢复                                                                                                        | [US-217](../stories/adapter/US-217-local-database-backup-restore.md)                                                                                                                 |

## 引擎缺口

- **照片附件**：现场采集大量拍照留证，分片上传、缩略图、对象存储同步是 vision 阶段 5 的方向，
  今天未交付——这是本候选最硬的缺口
- **小程序端搜索**：`wa-sqlite-miniprogram` 的 FTS 未放行（registry `unverified`），
  采集记录在小程序端搜不了；web / 桌面端 FTS5 无此问题
- **小程序存储配额**：约 10 MiB 量级（抖音实测见
  [可行性矩阵](../stories/adapter/miniprogram-platform-feasibility.md)），大批量离线数据
  必须远端权威 + 本地窗口，全量本地留存在小程序端不成立

## 引擎外成本

- 服务端汇总 / 报表 / 工单流转引擎（采集数据的消费方）
- 账号体系与组织层级

## 立项前置

照片附件前置 vision 阶段 5（或外接对象存储）；小程序端搜索前置
[US-211](../stories/adapter/US-211-multi-miniprogram-platforms.md) 后续的 FTS 真机放行。

## 入场条件（什么信号才值得立项）

出现具名现场场景的「今天踩得到」的具体症状，例如：

- 已有团队在用纸表 / Excel 巡检，且明确报告「现场无网录不了、回网手工补录出错」的真实案例
- 或小程序端 FTS 真机放行（US-211 后续），把照片缺口之外的能力补齐
