# 计划与验收记录

产品立项、实施验收记录和历史归档。当前范围与状态以[需求索引](../README.md)、[状态概览](../status-overview.md)、[路线图](../roadmap.md)和各 story 为准；这里的记录带日期，不作为当前状态的派生视图。

| 记录                                               | 回答的问题                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------ |
| [p2p-product-proposal.md](p2p-product-proposal.md) | 产品立项方案：定位、MVP 范围、差异化、里程碑与 D-01～D-08 决策记录 |
| [p2p-market-analysis.md](p2p-market-analysis.md)   | 市场调研与 29 个竞品的对比分析（立项依据）                         |

产品决策的当前结论已转录进 [decisions.md](../decisions.md)，里程碑转录进 [roadmap.md](../roadmap.md)；上述两份文件是立项过程档案，冲突时以决策与路线图为准。

产品增量（POOL-US-101/102）的实施计划与验收记录开工后追加到本目录：记录研究结论、依赖与实施切片，不能替代实现证据。

## 发布与上线

| 文件                                                     | 什么时候用                                                                             |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [launch-checklist.md](launch-checklist.md)               | M1 上线时按顺序执行：每一步的命令、检查与回退                                          |
| [worker-rename-checklist.md](worker-rename-checklist.md) | 要给线上 Worker 换名字时：三种选法、影响与切换步骤                                     |
| [releases.json](../evidence/releases.json)               | 每次发布的回滚点，由发布脚本写入；格式见[验收记录](../verification-report.md#发布配方) |

以后每次发布的常规配方与线上验收证据见[验收记录](../verification-report.md)。
