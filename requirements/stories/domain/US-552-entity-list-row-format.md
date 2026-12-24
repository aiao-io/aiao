---
id: US-552
title: 三端 EntityList 的数据源按整行格式化、指定列对齐，没有可筛字段时收起筛选
status: In Review
priority: Medium
epic: epic-010-model-driven-admin-framework
created: 2026-12-24
updated: 2026-12-24
tags: [domain, rx-model, entity-list, tri-framework]
---

# 用户故事：三端 EntityList 的数据源按整行格式化、指定列对齐，没有可筛字段时收起筛选

## 作为/我想要/以便

**作为** 用标准列表展示多币种金额的后台应用开发者
**我想要** 格式化单元格时拿得到整行、金额列能靠右，服务端没有查询参数的清单不出筛选
**以便** 金额按各行自己的币种显示、上下比得出大小，界面上也没有点开是空的入口

## 使用方踩到的症状

aiao-enterprise 的支付后台把订单、退款、到账和审计清单接进标准列表时有三处做不到：

1. **格式化只有单元格的值。** `formatters` 收到的是最小货币单位的整数，币种在同一行的另一个字段里。日元没有小数位、人民币有两位，只看金额算不出该怎么显示。
   使用方只能在取数后给每行补一个拼好的文本字段，原值就不在单元格里了。
2. **金额靠左。** 位数不同的金额左对齐，大小要逐个读。
3. **筛选点开是空的。** 有几份审计清单的接口只收游标，没有任何查询参数。`filterFields` 给空数组时，筛选按钮照样在，点开没有字段可选。

## 范围边界

### In Scope

- `EntityListDataSource.formatters` 的第二个参数是整行记录。
- `EntityListDataSource.align`：按字段给 `left` / `center` / `right`，列头与单元格一起对齐。
- `EntityListDataSource.filterFields` 为空数组时不出筛选入口；不给时照旧用 `fields`。
- Angular / React / Vue 同名同语义，同一组用例。

### Out of Scope

- 单元格颜色、图标与自定义渲染：没有使用方提出。
- 列宽与千分位的缺省规则：由使用方的格式化函数决定。
- 仓库数据源（不带 `dataSource`）的列：实体元数据里没有对齐信息，现状不变。

## 验收标准

| #   | Given                                | When             | Then                                                                 | 状态 |
| --- | ------------------------------------ | ---------------- | -------------------------------------------------------------------- | ---- |
| 1   | 两行金额的币种不同                   | 列表显示         | 各按自己的币种格式化；单元格仍存原值；空值显示为空，格式化函数不调用 | ✅   |
| 2   | 数据源给了 `align`                   | 列表显示         | 指定的列表头与单元格一起对齐，其余列不变                             | ✅   |
| 3   | 只改了 `align`                       | 宿主发布新快照   | 列定义重建；没改时沿用原来的                                         | ✅   |
| 4   | 只收一个参数的旧格式化函数           | 升级到新版本     | 不改代码即可通过类型检查，显示不变                                   | ✅   |
| 5   | `filterFields` 是空数组              | 列表显示         | 不出筛选入口，其余工具照常；没给 `filterFields` 时照旧用 `fields`    | ✅   |
| 6   | aiao-enterprise 的支付后台换用这两项 | 用发布的包走一遍 | 订单与退款的金额按币种显示并靠右                                     | ⚠️   |

AC#6 目前用本仓库构建的包以 `file:` 方式安装验证，发版后换成正式版本复验。

验收证据：

- AC#1～3、5：`packages/rx-model/src/__tests__/entity-list/data-source.spec.ts`；三端 `src/__tests__/entity-list/entity-list-remote.real.spec.*`，`pnpm nx run-many -t test -p rx-model rx-model-angular rx-model-react rx-model-vue`。
- AC#4：同一文件「独立模型数据源 US-550」里的格式化函数仍只收一个参数，`pnpm nx run rx-model:typecheck`。

## 技术笔记

- `align` 写进 VTable 列的 `style.textAlign` 与 `headerStyle.textAlign`；没给的字段不写这两项，表格主题的缺省值照常生效。
- `formatters` 与 `align` 这两个对象本身要沿用同一个引用：`sameSourceColumns()` 按引用比较，每次发布都新建对象会让表格反复重建列。手动调过的列宽和滚动位置不受影响。
- 按带格式化的字段分组时，标题取组内各行共同的显示文字；格式化能看整行之后，同额不同币种的行会并成一组，这时标题用原值，不拿其中一行代表全组。
- 只剩一列又分组时，VTable 会把标题文字写进分组行的这个字段；格式化函数不接收分组行。

## 实现文件

- `packages/rx-model/src/entity-list/data-source.ts`
- `packages/rx-model-{angular,react,vue}/src/entity-list/`

## References

- [US-550 独立数据库的模型数据源](US-550-entity-list-data-source.md)
- [US-551 服务端查询与分页](US-551-entity-list-remote-source.md)
