---
id: US-548
title: 实体表单、查询构造器与表格编辑器的输入控件换成 ui-sdk：日期、时间、数字、颜色
status: Done
priority: Medium
epic: epic-010-model-driven-admin-framework
created: 2026-12-10
updated: 2026-12-10
tags: [domain, admin-framework, rxdb-model, ui-sdk, date-picker, tri-framework]
---

# 用户故事：输入控件换成 ui-sdk

## 作为/我想要/以便

**作为** 在后台里录入和筛选记录的成员
**我想要** 日期既能从日历里选，也能按本地格式直接输入；时间按段输入；数字有步进和上下限；颜色有取色面板；在表格单元格里改值也用同一套控件；Angular / React / Vue 三端行为一致
**以便** 不再受各浏览器原生日期框、数字框的外观与键盘行为差异影响，日期在任何时区都不会错一天

## 现状

1. **日期、时间、数字仍是原生控件。** 三端已经依赖 `@ui-sdk/{angular,react,vue}`（按钮、文本框、复选、开关、下拉、弹层、对话框等），但 `EntityForm` 的日期与数字字段是 `Input type=date|datetime-local|time|number`，`ValueInput` 是 `type=date|number` 和原生 `<select>`，颜色字段是原生取色器。
2. **表格单元格编辑器直接写 DOM。** 核心包的 `DateEditor`、`KeyValueEditor` 用 `datetime-local`，`NumberEditor`、`ColorEditor` 也是原生控件；只显示日期的列也弹出带时间的输入框。
3. **纯日期在 UTC 以西差一天。** 表单把 `2026-12-10` 交给 `new Date()`，得到 UTC 零点并存入；回显与列表显示却按本地时区取日。在 UTC-5 显示成 12 月 9 日，再保存一次又前移一天。
4. **纯时间字段存不进去。** `type=time` 给出 `09:30`，`new Date('09:30')` 无效，解析失败。

## 决定

- 表格单元格编辑器一起换，用 `@ui-sdk/web` 自定义元素。
- 视觉按 daisyUI：沿用现有写法，在模板里用 daisyUI 与 Tailwind `data-[…]` 类，不引入 ui-sdk 的 `web.css`。
- 日期时间字段用「日期选择器 + 时间输入」并排。
- 修正纯日期的时区语义，约定见下节。

## 日期值约定

存储仍是 ISO 时刻字符串，字段类型 `date` 不变。

| 显示方式           | 写入                                                    | 读取（回显、列表、单元格）                                                 |
| ------------------ | ------------------------------------------------------- | -------------------------------------------------------------------------- |
| `date`             | 所选日历日的 UTC 零点 `YYYY-MM-DDT00:00:00.000Z`        | 恰为 UTC 零点时按 UTC 取日；否则按本地取日（旧版表格编辑器写入的本地时刻） |
| `time`             | 原值的本地日期（没有原值时用 1970-01-01）加所选本地时刻 | 本地 `HH:mm`                                                               |
| `datetime`（缺省） | 本地日期加本地时刻                                      | 本地日期与时刻                                                             |

- 不迁移存量数据：表单过去写入的纯日期本来就是 UTC 零点。
- 查询构造器的日期值仍是 `YYYY-MM-DD`，与原生日期框的输出相同；按日期筛选时的比较语义不在本故事。

## 范围边界

### In Scope

- ui-sdk 升到 `0.1.0-beta.25`，五个依赖它的包同步锁定。
- 核心包：日期值约定的转换函数与显示格式化，三端共用这一份。
- 三端 `EntityForm`：日期用 DatePicker；时间用 TimeInput；日期时间用 DatePicker 加 TimeInput；number / integer 用 NumberInput（bigint 保持文本框，避免精度丢失）；颜色用 ColorPicker。
- 三端 `ValueInput`：日期用 DatePicker；between 日期用 DatePicker 区间模式；数字用 NumberInput；原生 `<select>` 换成 Select。
- 剩余未包装的原生按钮（列表视图设置的拖拽手柄）换成 Button。
- 核心包表格编辑器：Date、KeyValue 的日期项、Number、Color 改用 `@ui-sdk/web`。
- DatePicker / TimeInput 的语言跟随模型 i18n 的当前语言。

### Out of Scope

- 查询构造器按日期筛选的比较语义（`YYYY-MM-DD` 与 ISO 时刻怎么比较）。
- 存量数据迁移。
- 其他字段类型（关系、标签、JSON 等）编辑器的控件替换。

## 交付阶段

| 阶段 | 交付内容                                                 | 独立验收价值                           | 前置 | 状态 |
| ---- | -------------------------------------------------------- | -------------------------------------- | ---- | ---- |
| A    | 升级 beta.25、Enter/Space 双触发排查、happy-dom 下 spike | 后续阶段在最新版本上开发，测试环境可用 | 无   | ✅   |
| B    | 核心包日期值约定与显示格式化                             | 纯日期不再错一天，纯时间能存           | A    | ✅   |
| C    | `EntityForm` 日期 / 时间 / 日期时间                      | 表单里用日历选日期、按段输入时间       | B    | ✅   |
| D    | `ValueInput` 日期、区间、数字、Select                    | 筛选条件用日历与区间日历               | A    | ✅   |
| E    | `EntityForm` 数字 / 颜色，剩余原生按钮                   | 数字步进与上下限、取色面板             | A    | ✅   |
| F    | 表格单元格编辑器                                         | 表格里改日期、数字、颜色与表单一致     | B    | ✅   |
| G    | 三端对称、e2e、a11y                                      | 三端同一套断言，读屏与键盘可用         | C～F | ✅   |

## 验收标准

| #   | 前置条件                                                                               | 操作                                                                               | 预期结果                                                                                                                                   | 状态 |
| --- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 五个包的 ui-sdk 锁定为 `0.1.0-beta.25`                                                 | 跑 rxdb-model、rxdb-model-{angular,react,vue}、rxdb-admin-react 的 lint/test/build | 全部通过；没有自行处理 Enter/Space 的非 button 按压部件                                                                                    | ✅   |
| 2   | 时区 America/New_York 与 Asia/Shanghai 各一遍，显示方式 `date`                         | 写入日历日 2026-12-10，再读回并格式化                                              | 存为 `2026-12-10T00:00:00.000Z`；读回 2026-12-10，显示为 12 月 10 日；反复读写不漂移                                                       | ✅   |
| 3   | 存量值是本地零点时刻（旧表格编辑器在 Asia/Shanghai 写入的 `2026-12-09T16:00:00.000Z`） | 在 Asia/Shanghai 读回                                                              | 读回 2026-12-10                                                                                                                            | ✅   |
| 4   | 显示方式 `time`，原值为空与原值 `2026-01-02T03:04:00.000Z` 各一遍                      | 写入 09:30                                                                         | 解析成功；原值为空时落在 1970-01-01 本地 09:30，有原值时保留原值的本地日期；读回 09:30                                                     | ✅   |
| 5   | 三端 `EntityForm` 编辑模式，显示方式分别为 date / time / datetime                      | 渲染                                                                               | date 渲染 DatePicker（输入框加日历按钮）；time 渲染 TimeInput；datetime 两者并排；不再出现 `type=date`、`type=time`、`type=datetime-local` | ✅   |
| 6   | 接 AC#5                                                                                | 打开日历选一天；直接输入本地格式的日期按 Enter；按段输入时间；清空                 | fieldChanged 的值符合日期值约定；清空得到 null；中文界面日期按 `2026/12/10` 显示，时间为 24 小时制                                         | ✅   |
| 7   | 三端 `ValueInput`，日期字段，运算符「等于」与 between 各一遍                           | 选日期；选区间                                                                     | 等于输出 `YYYY-MM-DD`；between 用一个区间日历输出 `[start, end]`，与原先两个日期框的输出相同                                               | ✅   |
| 8   | 三端 `ValueInput`，数字字段与枚举字段                                                  | 步进、输入；选枚举                                                                 | 数字用 NumberInput，输出的数值与原先一致；枚举用 Select，不再有原生 `<select>`                                                             | ✅   |
| 9   | 三端 `EntityForm`，number / integer（带 min / max / step）与 bigint                    | 键盘上下步进、输入                                                                 | NumberInput 遵守 min / max / step，integer 步进为 1；bigint 仍是文本框                                                                     | ✅   |
| 10  | 三端 `EntityForm` 颜色字段；列表视图设置                                               | 用取色面板选色；拖拽排序手柄                                                       | 输出 `#rrggbb`；不再有原生 `<input type=color>` 与未包装的 `<button>`                                                                      | ✅   |
| 11  | 实体表格的日期列（date / time / datetime）                                             | 编辑单元格：在日历里选日期、Enter 确认、Esc 取消、点外部                           | 弹出 ui-sdk 日期控件；在日历弹层里点击不算「点外部」；Enter 写入符合日期值约定的值；Esc 恢复原值；焦点回到表格                             | ✅   |
| 12  | 实体表格的数字列、颜色列、键值列的日期项                                               | 编辑                                                                               | 改用 ui-sdk 控件，确认、取消与焦点行为与原编辑器一致                                                                                       | ✅   |
| 13  | Angular / React / Vue                                                                  | 跑同名同断言的组件用例；运行三端对称检查                                           | 三端结构、testid 与输出一致；日期转换只在 `packages/rxdb-model` 一份                                                                       | ✅   |
| 14  | 三端演示应用                                                                           | e2e：用日历选日期保存后读回；axe 扫表单与打开的日历                                | 读回的日期一致；axe 零违规                                                                                                                 | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1：`pnpm nx run-many -t lint test build --projects=rxdb-model,rxdb-model-angular,rxdb-model-react,rxdb-model-vue,rxdb-admin-react`。Enter/Space 排查：三端按压部件（Popover / Dialog / Menu 等的 trigger）都挂在原生 `button` 上；仓库里三处 `role="button"`（`rxdb-admin-{angular,react,vue}` 顶栏分组）是 daisyUI 下拉，不是 ui-sdk 部件。

- AC#2～AC#4：[`entity-date.utils.spec.ts`](../../../packages/rxdb-model/src/__tests__/entity-date.utils.spec.ts)，每条断言在 America/New_York 与 Asia/Shanghai 各跑一遍（用例内切 `TZ` 并先断言偏移生效）。复验：`pnpm nx test rxdb-model`。

- AC#5、AC#6：三端同名同断言的组件用例 `rxdb-model-{react,vue,angular}/src/__tests__/entity-form/form-date-field.spec.*`（渲染、Enter 提交、日历点选、清空、24 小时制步进、日期时间改日期保留时刻、外部值回显、错误态），以及三端 `entity-form.real.spec.*` 的「渲染日期选择器 / 输入日期后 fieldChanged 为 UTC 零点 / 时间与日期时间并排」。复验：`pnpm nx test rxdb-model-react`、`pnpm nx test rxdb-model-vue`、`pnpm nx test rxdb-model-angular`。演示应用 `dev-rxdb-react` 的 `TypeDemo` 新建表单里用日历选日期、按段输入时间、保存后重新打开读回一致。

- AC#7、AC#8：三端 `query-builder/value-input/value-input.real.spec.*`。React 全部经 DOM 交互；Vue、Angular 原有按方法断言的用例改用新签名，另加一组与 React 同断言的 DOM 用例（不再有原生日期框 / 数字框 / select、小数提交不吸附、一个区间日历两端齐全才 emit、多选经 Select 勾选、日期与区间回显）。吸附判定 [`number-input.utils.spec.ts`](../../../packages/rxdb-model/src/__tests__/number-input.utils.spec.ts)。演示应用 `dev-rxdb-react` 的 `TypeDemo` 筛选里：日期字段「在范围内」用一个日历选出 `2026/12/08 – 2026/12/17`；货币字段输入 4.25 按 Enter 保留 4.25。

- AC#9、AC#10：三端 `entity-form.real.spec.*` 的「数字与颜色不再用原生控件」「rating 遵守 min / max / step（上键 3.5→4，输入 9 提交钳到 5）」「颜色回显补 #，输入任意 CSS 颜色提交为 `#rrggbb`」；三端 `entity-detail` 用例改按 `[data-slot=number-input-control]` 取数字框。列表视图设置的拖拽手柄三端都是 ui-sdk Button，三端源码里再无未包装的 `<button>` / `<input>` / `<select>`。演示应用 `dev-rxdb-react` 的 `TypeDemo` 新建表单里：货币、百分比、时长带步进按钮与单位；颜色输入 `#3b82f6` 后色块、面板与色相条同步。

- AC#11：[`date-editor.spec.ts`](../../../packages/rxdb-model/src/__tests__/entity-table/editors/date-editor.spec.ts)（三种显示方式、回显、Enter / 点外部提交、未改动提交原值、Esc 恢复、清除、在日历弹层里点击不算点外部、焦点回表格、读屏名称），`column-utils.spec.ts` 的纯日期 / 纯时间列用对应显示方式的编辑器。演示应用 `dev-rxdb-react` 的 `TypeDemo` 表格里：日期列双击弹出编辑器，日历在单元格下方展开，Esc 只关日历不取消编辑，选 12 月 18 日按 Enter 后单元格为 `2026/12/18 00:00:00`。

- AC#12：[`color-editor.spec.ts`](../../../packages/rxdb-model/src/__tests__/entity-table/editors/color-editor.spec.ts)、[`number-editor.spec.ts`](../../../packages/rxdb-model/src/__tests__/entity-table/editors/number-editor.spec.ts)（小数 / 整数走 ui-sdk，bigint 原有用例原样保留）、`key-value-editor.spec.ts` 的日期项用例。演示应用 `dev-rxdb-react` 的 `TypeDemo` 表格里：颜色列在取色面板选色后 Enter 提交为 `#ab3737`；数字列输入 12.75 按 Enter 保留 12.75。

- AC#13：三端对称检查（`tri-framework-check`，按 `requirements/api-baseline/rxdb-model-{angular,react,vue}.json` 比对）——本故事只在核心包新增日期 / 数字工具函数，三端经 headless 入口透传同一组；新增的内部控件 `DatePickerField` / `NumberField` / `ColorField` / `FormDateField` 三端齐全，三端组件用例断言相同。命名上 Angular `XComponent` + `injectX`、React / Vue `X` + `useX` 属既定约定；`*Props` 只有 React 导出等差异在本故事之前就有，不在本范围。
- AC#14：三端同内容副本 `apps/dev-rxdb-{angular,react,vue}-e2e/src/entity-form-ui-sdk-controls.a11y.spec.ts`（登记在 `scripts/audit/e2e-spec-copies.mjs`）：`TypeDemo` 新建记录，日历打开时对日期、时间、数字、颜色字段与日历跑 axe 零违规，日历选日期、分段输入时间、数字输入 9.99，保存后重新打开读回一致。首轮 Angular 端 axe 报本月外日期对比度 2.84（`opacity-40`），三端与表格编辑器样式表改为 60% 前景色后三端通过。复验：`pnpm nx e2e dev-rxdb-{angular,react,vue}-e2e -- --grep US-548`。

## 技术笔记

- ui-sdk（vercel-labs/ui，Apache-2.0）是无样式的行为库，文档随包发布在 `node_modules/@ui-sdk/<framework>/docs/`。Angular 用 signal input / output（`[value]`、`(valueChange)`，没有 ControlValueAccessor，本仓库表单不走 `@angular/forms`，不受影响）；Vue 支持 `v-model`；React 用 `value` / `onValueChange`。
- DatePicker 的值是不带时区的 ISO 日期 `YYYY-MM-DD`，区间为 `[start, end]`；没有日期时间一体的组件。不传 `locale` 时挂载后才读页面 `lang`，首帧是英文，所以显式传入当前语言。TimeInput 不传 `locale` 时默认 12 小时制。
- beta.25 让 DatePicker 触发器响应 Enter / Space，并给渲染成非 button 的按压部件补上 Enter / Space；自己处理过的会按两次。
- happy-dom 下 DatePicker 可测：输入框按 Enter 提交；日历单元格是 `td[data-slot=calendar-day][data-value=YYYY-MM-DD]`，可直接点击。
- 三端各有一个内部组件 `FormDateField`（Angular `rxdb-form-date-field`），与 `FormSelect` 一样不对外导出；样式是模板里的 daisyUI 与 Tailwind `data-[…]` 类。`dev-rxdb-react` 原先没有把 `rxdb-model-react` 源码登记为 Tailwind 来源，组件里的工具类在演示里都不生效，本故事补上 `@source`，与 Vue、Angular 演示对称。
- ui-sdk NumberInput 提交时总把值吸附到步长格上（缺省 1），没有 `step="any"`：小数字段输入 4.5 会被存成 5。三端共用内部控件 `NumberField`，字段没有显式步长时在提交那一次按 `isNumberStepSnap` 撤销吸附（相差不到一个步长才算吸附，超出上下限的钳制照常生效），以控件内记住的最近输入值为准，不依赖父组件回传。上下键与步进按钮仍走到下一个整格（9.99 按上键到 10）。
- 日期输入在三端共用内部控件 `DatePickerField`（单选与区间），表单的 `FormDateField` 与查询构造器都用它。
- 颜色字段用三端共用的内部控件 `ColorField`：拖动时只更新本地显示，交互结束才提交，避免拖动中连续写表单；色相滑条用固定的彩虹渐变（ui-sdk 的 `--color-slider-background` 随当前亮度变化，黑色时整条全黑）。
- Admin 全栈 e2e 跟着改了两处：`app/workbench.spec.ts` 新建维护记录时改为往日期选择器的输入框填值再按 Enter；`support/editor.ts` 的 `fillField` / `editRecord` / `recordValue` 改用排除 hidden input 的 `fieldInput`（ui-sdk 数字控件另带提交表单用的 hidden input，原来的 `locator('input')` 会匹配两个）。在一次性 Supabase 栈上三端复跑：「维护记录：日期选择器与必填关联校验」三端通过；`collaboration.spec.ts` 里「购入价」的新建、读回、改值三步三端通过，该用例后面「推送跳到『我的修改』页」一步三端失败——那是同日另一处对外壳推送流程的在建改动，不涉及本故事的控件。
- 表格编辑器在核心包里直接写 DOM，用 `@ui-sdk/web` 的自定义元素（核心包新增依赖，构建时与 `@ui-sdk/core` 一起外置）。弹层默认会移到 `document.body`，编辑器给日期选择器设 `container` 指向自己的浮层，弹层渲染在浮层里，「点外部即提交」与 `isEditorElement` 都把日历算作内部。确认前先让浮层里的焦点离开，ui-sdk 按键入的文字提交，再读值（浏览器里鼠标按下先于失焦）。
- 核心包的编辑器不经过 Tailwind：`ui-editor-styles.ts` 向页面注入一份只对 `[data-rxdb-ui-editor]` 生效的样式表，颜色取 daisyUI 的 CSS 变量。
- happy-dom 没有 ElementInternals，`@ui-sdk/web` 的可参与表单的元素构造时要用；核心包测试 setup 补了 ui-sdk 用到的成员。
- 表格数字编辑器从「校验并拒绝」改为 NumberInput 的语义：超出上下限拉回边界，整数与有显式步长的列对齐步长，不是数字的文字退回当前值，不再弹错误提示；bigint 列的值放不进 JS number，仍用原来的文本输入（内部类 `TextNumberEditor`），对外的 `NumberEditor` 按模式分派，签名不变。
- 颜色编辑器：取色器表示不了「没有颜色」，清空改用「清除」按钮；原值为空且没有改动时仍提交 null。
- 三个编辑器的 Esc 按事件来源判断：发生在弹层里或弹层还开着时交给 ui-sdk 关弹层，否则取消编辑。
- 编辑器的语言跟随页面 `lang`（ui-sdk 缺省行为）；模型 i18n 运行时不带语言，编辑器不另传。

## 实现文件

以下是预计涉及范围，表示待实现职责，不表示功能已经交付。

| 阶段 | 路径                                                                                                                                                        | 预计职责               |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| A    | `packages/rxdb-model-{angular,react,vue}/package.json`、`packages/rxdb-admin-react/package.json`、`rxdb-admin-template/packages/collaboration/package.json` | ui-sdk 版本锁定        |
| B    | `packages/rxdb-model/src/entity-date.utils.ts`（新）、`packages/rxdb-model/src/entity-value.utils.ts`                                                       | 日期值约定与显示格式化 |
| C、E | `packages/rxdb-model-{angular,react,vue}/src/entity-form/`                                                                                                  | 表单控件               |
| D    | `packages/rxdb-model-{angular,react,vue}/src/query-builder/value-input/`                                                                                    | 筛选值控件             |
| E    | `packages/rxdb-model-{angular,vue}/src/entity-list/`                                                                                                        | 列表视图设置的拖拽手柄 |
| F    | `packages/rxdb-model/src/entity-table/editors/`                                                                                                             | 表格单元格编辑器       |
