---
id: epic-005-type-system-evolution
status: Done
startDate: 2026-07-30
targetDate: 2026-09-05
owner: jimmy
---

# 类型系统演进

## 愿景

扩展 Aiao 的原生值类型和字段语义，同时保证模型声明、前端通信、生成客户端、本地持久化、查询、变更历史、加密和 DevTools 使用同一份无损契约。

## 目标

- [x] `PropertyType` 支持有符号 64 位 bigint 与 Uint8Array binary
- [x] 公共 ID、查询规则、关系和生成客户端完整支持新类型
- [x] SQLite family 与 PGlite CRUD、索引、查询和关系行为一致
- [x] patch / inversePatch、undo / redo、branch 与跨 Tab 无损
- [x] 旧 change 数据通过原子、可重试的内建迁移升级，并由后端排他锁排除活跃写事务
- [x] 加密与 DevTools 不退化、不泄露、不放宽既有限制
- [x] Supabase 对实际绑定远端的新类型实体 fail-fast
- [x] 字段元数据区分底层值类型、业务格式、单值/多值和字段来源，并提供版本化前端通信 DTO
- [x] 生成器把 `default` 确定性还原成源码字面量，不支持的值显式失败，杜绝静默丢失
- [ ] 十进制小数与只有年月日的类型，`bigint` / `binary` 能远端同步（[US-047](../stories/core/US-047-business-value-types.md)，立项池）

## 支持边界

| 能力                        | bigint | binary | 说明                                |
| --------------------------- | ------ | ------ | ----------------------------------- |
| SQLite family / PGlite 本地 | 支持   | 支持   | CRUD、查询、索引、关系和本地 change |
| 本地历史、branch、跨 Tab    | 支持   | 支持   | 统一版本化 codec                    |
| encrypted adapter           | 支持   | 支持   | 保持既有限制                        |
| DevTools                    | 支持   | 支持   | 使用版本化只读展示 envelope         |
| Supabase CRUD / push / pull | 不支持 | 不支持 | 远端绑定实体 connect 时拒绝         |

local-only 新类型实体可以与其他 Supabase 实体共存。任何含 bigint/binary 且配置 Supabase remote 的实体都必须在网络操作前 fail-fast；本 Epic 不承诺新类型的多设备远程同步。

## 依赖顺序

1. US-011 建立类型、ID、查询和生成器契约
2. US-206 落地五个本地 adapter 的持久化、查询和关系
3. US-303 在前两者上实现 change codec、系统迁移和本地协作
4. US-804 与 US-903 分别接入加密和 DevTools，可在 US-303 后并行完成

字段语义（US-012）是独立于 bigint/binary 的第二条轨道，内部依赖顺序为 **阶段 A → 阶段 B → 阶段 C**：
阶段 B 的 DTO 需要阶段 A 已冻结的 `FieldFormat` 判别联合，阶段 C 的值校验与生成器透传需要阶段 B 的 DTO 形状。
两条轨道之间无强依赖，可并行推进。

US-018（生成器 `default` 序列化）是第三条轨道，处理的是生成器对 `default` 的有损转换（bigint 直接抛原生
`TypeError`、`Uint8Array` 塌缩成 `{"0":1,...}`、函数工厂被静默丢弃），与字段语义无因果关系。
它与 US-012 各阶段之间**无依赖**：US-012 阶段 C 只透传 `format` / `enum` / `options` 三项 JSON-safe
纯数据，现有管线即可承载。三条轨道可完全并行。

## 发布门禁

以下门禁只覆盖 bigint/binary 发布轨道。五个 bigint/binary story（US-011 / US-206 / US-303 / US-804 / US-903）分别跟踪、按依赖顺序实施并单独验收；US-012、US-018、US-019 都不新增物理 PropertyType，也不扩大 bigint/binary 的发布门禁。发布检查必须同时满足：

1. US-011 / US-206 / US-303 / US-804 / US-903 全部 Done
2. SQLite 四个具体 adapter 与 PGlite 的共享 gate 全绿
3. 旧 SQLite/PGlite 数据库升级、迁移锁、失败回滚和重试 fixture 全绿
4. public type compatibility、client generator 编译 fixture 与 API surface baseline 全绿
5. encrypted 与 DevTools 回归 gate 全绿
6. 公开文档说明类型值域、binary 可变性、adapter 矩阵、单向迁移和 Supabase 限制

任一条件未满足时，Epic 保持未完成；禁止只发布枚举或依赖未知类型的 TEXT/JSON fallback。

六条门禁的留证（Epic 据此置 `Done`）：

| #    | 证据                                                                                                                                                                                                                                                                                                                                      |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 五条故事 YAML 均 `Done`（[status-overview](../status-overview.md)）                                                                                                                                                                                                                                                                       |
| 2～5 | `main` @ `780c1ab` 的 [Main CI run 33705764019](https://github.com/aiao-io/aiao/actions/runs/33705764019) 全绿：含四个 SQLite adapter 与 PGlite 的共享 conformance、迁移 fixture、`public-type-compatibility.spec.ts` / `bigint-binary.spec.ts` 契约、`generator_bigint_binary.spec.ts`、API surface gate、encrypted 与 devtools 包的回归 |
| 6    | [properties.md](../../website/docs/model-definition/properties.md) 的类型值域与 `bigint` / `binary` 一节、[adapters/README.md](../../website/docs/adapters/README.md) 的适配器矩阵与 Supabase 限制、[migration/README.md](../../website/docs/migration/README.md) 的单向迁移说明                                                          |

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-011 定义 bigint 与 binary 类型及公共 API 契约](../stories/core/US-011-property-type-bigint-binary.md) (High)
- [US-012 扩展字段语义与前端通信契约](../stories/core/US-012-field-semantic-metadata.md) (High) — 单文件三阶段：
  - 阶段 A 字段 format 声明与注册期校验
  - 阶段 B 实体字段描述 DTO
  - 阶段 C 字段值校验、format/enum/options 透传与三框架契约
- [US-018 生成器元数据序列化管线与 default 语义](../stories/core/US-018-generator-default-serialization.md) (High) — 从 US-012 拆出，含 `BREAKING CHANGE`
- [US-019 拒绝重复声明的 URL scheme](../stories/core/US-019-url-scheme-duplicate-rejection.md) (Medium) — US-012 阶段 A 的收尾，消解其阶段 A 的 schemes 归一化表述与 AC#11 `invalidFormatConfig` 去重口径的矛盾；不新增 `MetadataValidationRule` 成员
- [US-206 本地适配器持久化与查询 bigint/binary](../stories/adapter/US-206-bigint-binary-adapter.md) (High)
- [US-303 bigint/binary change codec 与系统迁移](../stories/collaboration/US-303-bigint-binary-change-codec.md) (High)
- [US-804 加密字段支持 bigint/binary](../stories/future/US-804-bigint-binary-encryption.md) (High)
- [US-903 DevTools 展示 bigint/binary](../stories/future/US-903-bigint-binary-devtools.md) (Medium)
- [US-047 金额与日期有自己的类型，大整数与二进制能同步](../stories/core/US-047-business-value-types.md) (Medium) — 立项池，不影响本 Epic 已关闭

## 非目标

- bigint[] / binary[]、任意精度 bigint、decimal
- Blob / ArrayBuffer / Stream 文件 API
- Supabase 存储和远程同步支持
- 自动 down migration 或旧客户端写入已升级数据库
- 新的框架专属 API 或单端 demo
