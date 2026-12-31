---
id: epic-018-server-public-packages
status: Done
startDate: 2026-12-18
targetDate: TBD
owner: jimmy
---

# 服务端公共包（open-core 上游）

## 愿景

把产品 app 中已验证的服务端通用能力抽成可独立发布的 `@aiao` 公共包——信令、Supabase JWT 本地验签、脱敏错误上报、Supabase SQL 模板与开发配套——开源产品与闭源企业平台按「上游优先」共同消费：通用能力只在开源侧实现一次，代码流向始终开源 → 闭源，闭源侧不维护分叉。

## 为什么单列一个 Epic

分组判据是横切实现约束：本史诗交付的是可发布的服务端包层（`packages/` 下新增包），不新增产品能力，也不属于现有 adapter / plugin / domain / tooling 史诗的叙事。US-912～US-916 五条抽包故事各自独立可交付，共享同一套抽包守则——零框架依赖（fetch handler / DO 类导出）、按接缝注入（认证校验器、范围裁决、限流存储由使用方提供）、不按 client/server 拆包——与发布口径（npm `@aiao` 作用域、TSDoc、仓内铁律）。

## 立项

2026-12-18 owner 拍板 US-913～US-916：四个包开源发布到 npm `@aiao` 作用域，来源的 Admin 协作包与产品脚本在同一个 PR 里改用、删掉原实现，仓库里不留两份。四条已全部交付（US-913、US-914 也是 [epic-017](epic-017-pr-only-team-data.md) 服务端形态的地基），包随 `0.0.31` 首发到 npm，见[发布计划](../release-plan.md#已发布0031-新包首发)。US-912（信令）不在这次决定之内，在立项池等开源化与发布的拍板；它未获准，不算本 Epic 的在办范围，准入时本 Epic 重新打开。US-917（行级写策略模板与核对）扩展已有的 SQL 模板包与开发配套包，不新增包，同样在立项池。

## 目标

- [ ] 信令服务抽包（[US-912](../stories/future/US-912-rx-signaling-package.md)，立项池）
- [x] Supabase JWT 本地验签包（[US-913](../stories/future/US-913-supabase-jwt-package.md)）
- [x] 脱敏错误上报包（[US-914](../stories/future/US-914-error-reporting-package.md)）
- [x] Supabase SQL 模板包（[US-915](../stories/future/US-915-supabase-sql-templates-package.md)）
- [x] Supabase 开发配套包（[US-916](../stories/future/US-916-supabase-dev-package.md)）
- [ ] 行级写策略模板与行为核对（[US-917](../stories/future/US-917-row-write-policy-template.md)，立项池）

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-912 信令服务抽包：@aiao/rx-signaling](../stories/future/US-912-rx-signaling-package.md) (High)
- [US-913 Supabase JWT 本地验签包](../stories/future/US-913-supabase-jwt-package.md) (High)
- [US-914 脱敏错误上报包](../stories/future/US-914-error-reporting-package.md) (High)
- [US-915 Supabase SQL 模板包](../stories/future/US-915-supabase-sql-templates-package.md) (High)
- [US-916 Supabase 开发配套包](../stories/future/US-916-supabase-dev-package.md) (High)
- [US-917 行级写策略模板与行为核对](../stories/future/US-917-row-write-policy-template.md) (Low)

## 非目标

- 池产品（aiao-pool）业务件 files / invites / reports / admin 的搬家——留在 `dev-rx-p2p`
- Admin 协作领域引擎、命令入口与迁移的平台化：归 [epic-017](epic-017-pr-only-team-data.md)
- `dev-rx-http-server` 的产品化（形态未定）
- 闭源企业平台（aiao-enterprise）的接入验收——其 US-291 等故事在闭源仓库交付
