# Admin 产品级约定（Conventions）

沿用根 [CONVENTIONS](../../requirements/CONVENTIONS.md) 与[需求管理说明](../../requirements/README.md)，本文件只定义 Admin 产品增量。通用治理规则见[应用级需求与项目治理办法](../../requirements/application-governance.md)，目录结构来自[应用级需求模板](../../requirements/app-template/README.md)。

## 文档类型与编号段

| 类型          | ID 与文件名                            | 目录                                                               |
| ------------- | -------------------------------------- | ------------------------------------------------------------------ |
| 用户故事      | `ADMIN-US-XXX-description.md`          | `stories/<domain>/`                                                |
| 史诗          | `ADMIN-EPIC-XXX.md`                    | `epics/`                                                           |
| Review        | `RV-<uuid>.md`，沿用根规范             | 仓库根 `requirements/reviews/<projectKey>/`；`reviews/` 只放旧记录 |
| Code scanning | `CS-XXX-描述.md`，编号对应 GitHub 告警 | `code-scanning/`                                                   |

| 领域             | 编号段            | 范围                                 |
| ---------------- | ----------------- | ------------------------------------ |
| `platform/`      | ADMIN-US-001～099 | 应用治理、配置与工程基线             |
| `domain/`        | ADMIN-US-101～199 | 样例业务、页面与导航扩展             |
| `collaboration/` | ADMIN-US-201～299 | 认证、团队工作区、数据 PR 与协作治理 |

新增领域再分配编号段，不预建无故事的目录；复制与发行未进入当前范围。

## 命名规范

文件名与上表的 ID 保持一致，不使用字母后缀子故事。大故事在正文内分交付阶段，计划与验收记录放 `plans/`，辅助文件不带 story frontmatter、不计入状态统计。

经产品决策撤回的故事移入 `archive/<domain>/`，保留编号与历史验收记录。状态总览统计 `stories/` 中的在册故事。归档故事保留原有 frontmatter（编号与文件名一致、必填字段齐全、状态仍是五态之一，不另造「已撤回」之类的状态），标题下用引用块写归档说明，引用 [decisions.md](decisions.md) 里点名这条故事的决策（`> … 归档。… 见 [D-31](../../decisions.md#d-31首发无需旧版本升级)。`）；`check-requirements.mjs` 核对这些，同一个编号不得同时留在 `stories/`。

## 状态定义

故事五态 `Backlog` / `In Progress` / `In Review` / `Done` / `Blocked` 与根相同，YAML 是唯一真相源。`Done` 表示当前承诺 AC 均有同层证据、硬依赖均已 `Done`，在实现 PR 内直接标，合并即生效。`In Review` 只有两种理由：自己仍有未 ✅ 的 AC，或硬依赖尚未 `Done`；两者都没有时门禁要求改成 `Done`。

Epic 使用 `Backlog` / `In Progress` / `Done`。Epic 为 `Backlog` 时，其下故事只能是 `Backlog` 或 `Blocked`：开工前就被平台缺口或技术验证结论挡住的故事直接标 `Blocked`、在正文写明等什么，史诗不必为此改成 `In Progress`；有故事进入 `In Progress`、`In Review` 或 `Done` 时，史诗同批改为 `In Progress`。Review 使用 `Open` / `Resolved`；Code scanning 使用 `Open` / `Resolved` / `Dismissed`，其真相源为 GitHub。

## 工作流

1. 从 [story.template.md](stories/story.template.md) 创建故事，填写 frontmatter、范围、连续编号的 AC 与实现入口。
2. 应用硬依赖写 `dependsOn: [ADMIN-US-001]`，平台能力写 `capabilities: [rx:US-526]`。没有依赖使用空数组。平台状态不能代替应用验收。平台故事的编号对着 [external/rx-platform-stories.json](external/rx-platform-stories.json) 核对，它固定在平台仓库 `main` 的一个提交上；引用清单里还没有的故事时，先等它合入 `main`，再重新生成清单：`node scripts/mirror-rx-platform-stories.mjs <aiao 检出目录> <提交>`（在产品根执行）。
3. 修改故事后同步 Epic、状态总览、路线图、能力矩阵和验收台账，更新 `updated`。涉及协作跨故事规则时，同时维护 [协作包的契约](../../packages/rx-collaboration/docs/contract.md)；商品、订单、购物车与用户端的规则维护在 [原契约 C14](collaboration-contract.md#c14写入模式直写实体与公开投影)。不得只在计划中改变授权、版本或状态语义。后续故事改写已 `Done` 故事的 AC 时（含同一批次里先交付的故事），在交付它的同一个 PR 里于原 AC 旁写明接替故事与契约入口，并在本故事里写明改写了哪条 AC，沿用根约定[「验收证据与替代关系」](../../requirements/CONVENTIONS.md#验收证据与替代关系)。
4. 运行应用结构门禁与相关代码验证。AC 全部 ✅ 且硬依赖均已 `Done` 时，在实现 PR 内直接标 `Done`，PR 开出后把链接补进故事的验收证据；验证层级与故事 AC 不同的另记进[验收台账](verification-report.md)；仍有 AC 等待外部证据时保持 `In Review`，那条 AC 保持 ⚠️ 并写明还差什么。

门禁支持当前使用的扁平 YAML 值与行内数组。新增候选 AC 或继承 AC 等格式时，先补齐门禁支持与回归夹具，再登记，避免文档约定超出实际校验。

## 提交与 PR 关联方式

```text
feat(rx-admin-template-react): implement application template configuration

Refs: ADMIN-US-002
```

PR 描述使用 `## Related Stories` 列出故事；story ID 不是 GitHub issue 编号，不写 `Closes #ADMIN-US-001`。涉及公共包的改动与应用功能同一 PR 评审和合入，沿用根合并治理。

## 需求门禁

在仓库根目录运行：

```bash
pnpm nx run rx-admin-template:requirements-test
pnpm nx run rx-admin-template:requirements-check
```

脚本入口为 [check-requirements.mjs](../scripts/check-requirements.mjs)，校验故事字段、ID 与文件名、AC、依赖环与关闭条件、平台引用、派生视图和本地链接；指向 aiao 仓库文件的网址要写完整的提交号，不写分支名、标签或缩写的提交号，模板文件里也一样。它与 [check-ac-continuity.mjs](../scripts/check-ac-continuity.mjs) 都不读平台仓库的文件：平台故事看提交进来的清单，平台包的用例与 Nx 目标看随协作包交付的清单（写法见[旧 AC 连续性对照表](ac-continuity.md#写法)）。代码校验命令见 [应用 README](../README.md#启动与验证)。

Angular / React / Vue 三端 `test` 目标均以前置任务执行这两道产品门禁；兼容目标依赖同一产品任务，一次任务图内共享执行。三端显式依赖产品项目，使产品文档变化进入 affected。

## 模板位置

| 类型          | 模板                                                                       |
| ------------- | -------------------------------------------------------------------------- |
| Story         | [story.template.md](stories/story.template.md)                             |
| Epic          | [epic.template.md](epics/epic.template.md)                                 |
| Review        | 仓库根 [review.template.md](../../requirements/reviews/review.template.md) |
| Code scanning | [code-scanning.template.md](code-scanning/code-scanning.template.md)       |

## 多应用产品归属

`rx-admin-template/requirements/` 是 `ADMIN-*` 需求唯一真相源。管理端的三个应用、用户端（`rx-admin-template-storefront`，ADMIN-US-283）、对应 E2E 与三端全栈用例项目（`rx-admin-template-fullstack-e2e`）共用故事、Epic 和派生视图；各框架的实现入口和独立验收证据写在同一故事中。门禁脚本统一位于产品根目录的 `scripts/`，禁止在任一子应用恢复独立 `requirements/` 副本。

用户端是产品的另一个应用（Angular 一端、一个页面），不是管理端的第四个实现，三端对称不适用（契约 C14「用户端」）。它只依赖平台公共包，不导入管理端应用的 `src/*`，管理端三端的产物里也没有用户端的代码；它的用例在全栈基座的 `apps/fullstack-e2e/e2e/storefront/`，由 Playwright 项目 `storefront` 与 `storefront-en` 运行，不参与三端比对。管理端三端各配同一个用户端的全流程用例（ADMIN-US-286 AC#18）在 `apps/fullstack-e2e/e2e/fullflow/`，由 `fullflow-react`、`fullflow-angular`、`fullflow-vue` 三个项目运行，三端的结果逐步比对（`rx-admin-template/scripts/framework-parity.mjs` 的全流程一组，缺步、跳过或结果不同都算失败）。完整入口（`rx-admin-template-fullstack-e2e:e2e` 不带 `--project`）与 PR CI 的比对步骤要求这一组有用例；本机用 `--grep` 只跑一部分时设 `ADMIN_E2E_PARITY_FULLFLOW=optional` 明示，与英文一组的 `ADMIN_E2E_PARITY_ENGLISH=optional` 同理。已部署目标没有用户端与全流程项目。

产品项目 `rx-admin-template` 只承载需求治理任务，业务运行时和 Nx 应用名继续由各应用项目管理。新增框架或运行时应先更新产品归属、Nx 依赖、校验入口和同一故事的验收边界。
