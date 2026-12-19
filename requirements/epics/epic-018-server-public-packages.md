---
id: epic-018-server-public-packages
status: In Progress
startDate: TBD
targetDate: TBD
owner: jimmy
---

# 服务端公共包（open-core 上游）

## 愿景

把产品 app 中已验证的服务端通用能力抽成可独立发布的 `@aiao` 公共包——信令、Supabase JWT 本地验签、脱敏错误上报、Supabase SQL 模板与开发配套——开源产品与闭源企业平台按「上游优先」共同消费：通用能力只在开源侧实现一次，代码流向始终开源 → 闭源，闭源侧不维护分叉。

## 为什么单列一个 Epic

分组判据是横切实现约束：本史诗交付的是可发布的服务端包层（`packages/` 下新增包），不新增产品能力，也不属于现有 adapter / plugin / domain / tooling 史诗的叙事。五条故事各自独立可交付，共享同一套抽包守则——零框架依赖（fetch handler / DO 类导出）、按接缝注入（认证校验器、范围裁决、限流存储由使用方提供）、不按 client/server 拆包——与发布口径（npm `@aiao` 作用域、TSDoc、仓内铁律）。

## 立项

2026-12-18 owner 拍板 US-913～US-916：四个包开源发布到 npm `@aiao` 作用域，来源的 Admin 协作包与产品脚本在同一个 PR 里改用、删掉原实现，仓库里不留两份。四条的来源代码都已在 main，排在 [roadmap 批次 23](../roadmap.md#批次-23supabase-适配器与-admin-协作包) 主线第 2 步：US-913、US-914 先行（它们也是 [epic-017](epic-017-pr-only-team-data.md) 服务端形态的地基），US-916、US-915 随后。US-912（信令）不在这次决定之内，仍在立项池等开源化与发布的拍板。

## 目标

- [ ] 信令服务抽包（[US-912](../stories/future/US-912-rx-signaling-package.md)）
- [ ] Supabase JWT 本地验签包（[US-913](../stories/future/US-913-supabase-jwt-package.md)）
- [ ] 脱敏错误上报包（[US-914](../stories/future/US-914-error-reporting-package.md)）
- [x] Supabase SQL 模板包（[US-915](../stories/future/US-915-supabase-sql-templates-package.md)）
- [ ] Supabase 开发配套包（[US-916](../stories/future/US-916-supabase-dev-package.md)）

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-912 信令服务抽包：@aiao/rx-signaling](../stories/future/US-912-rx-signaling-package.md) (High)
- [US-913 Supabase JWT 本地验签包](../stories/future/US-913-supabase-jwt-package.md) (High)
- [US-914 脱敏错误上报包](../stories/future/US-914-error-reporting-package.md) (High)
- [US-915 Supabase SQL 模板包](../stories/future/US-915-supabase-sql-templates-package.md) (High)
- [US-916 Supabase 开发配套包](../stories/future/US-916-supabase-dev-package.md) (High)

## 非目标

- 池产品（aiao-pool）业务件 files / invites / reports / admin 的搬家——留在 `dev-rx-p2p`
- Admin 协作领域引擎、命令入口与迁移的平台化：归 [epic-017](epic-017-pr-only-team-data.md)，在批次 23 里排在本 Epic 之后
- `dev-rx-http-server` 的产品化（形态未定）
- 闭源企业平台（aiao-enterprise）的接入验收——其 US-291 等故事在闭源仓库交付
