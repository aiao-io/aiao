---
id: admin-workbench-cost
title: 接入成本记录：React Admin 应用模板
sidebar_label: 接入成本（admin-workbench-cost）
description: React Admin 应用模板（US-528）的源码基线、依赖、样式入口与待验证的实际接入成本
---

# 接入成本记录：React Admin 应用模板

接入载体为 [rx-admin-template-react](https://github.com/aiao-io/aiao/tree/main/rx-admin-template/apps/react)。
模板当前在 Nx 工作区内孵化，提供默认资产场景、模型驱动页面、搜索、后台外壳和团队协作。模板没有备份与恢复页：未推送的修改可以导出成清单，已推送的内容从云端重建。
应用范围与验收入口见其 [README](https://github.com/aiao-io/aiao/blob/main/rx-admin-template/apps/react/README.md)。

本文列出现有模板的代码与工程基线。实际业务新增代码、开发者接入用时、仓外安装发布产物和试用者独立重搭均待验证，
对应 [US-528](https://github.com/aiao-io/aiao/blob/main/requirements/stories/domain/US-528-admin-consumer-example.md) 的 AC#1～#3。

## 闭环范围与证据

[`ENTITIES`](https://github.com/aiao-io/aiao/blob/main/rx-admin-template/apps/react/src/app/entities/asset-entities.ts)
注册资产分类、资产与维护记录。模型 UI 提供列表、详情、表单、校验和查询筛选，应用另外接线导航、登录、全文搜索与协作。
[`createTeamDatabase`](https://github.com/aiao-io/aiao/blob/main/rx-admin-template/apps/react/src/app/rx/team-database.ts)
使用 sqlite-wasm 主线程 IndexedDB，以支持全文搜索。

仓库内浏览器闭环由全栈用例项目 `rx-admin-template-fullstack-e2e` 覆盖（一次性 Supabase 栈，需要 Docker）：

```bash
pnpm nx run rx-admin-template-fullstack-e2e:e2e:react
```

这些命令通过 workspace 源码与本仓库依赖验证模板接线，不证明发布 tarball 能在仓库外安装运行。
当前应用批次不实施独立复制，也不以浏览器测试代替公开包消费验收。

## 当前依赖入口

直接依赖以模板 [package.json](https://github.com/aiao-io/aiao/blob/main/rx-admin-template/apps/react/package.json) 为准：

| 包                                                        | 模板中的用途                             |
| --------------------------------------------------------- | ---------------------------------------- |
| `@aiao/rx`                                                | 实体、元数据与数据库                     |
| `@aiao/rx-adapter-sqlite-wasm`                            | 当前本地持久化与搜索使用的适配器         |
| `@aiao/rx-react`                                          | Provider 与响应式查询                    |
| `@aiao/rx-model-react`                                    | 模型驱动实体 UI                          |
| `@aiao/rx-admin` / `@aiao/rx-admin-react`                 | 后台外壳、布局与偏好                     |
| `@aiao/rx-plugin-history`                                 | 表单历史与撤销 / 重做                    |
| `@aiao/rx-plugin-search` / `@aiao/rx-plugin-search-react` | 全文搜索                                 |
| `@aiao/rx-collaboration`                                  | 三端共用的工作台与协作实现，仓库内私有包 |
| `@aiao/rx-plugin-sync`                                    | 同步                                     |
| `@aiao/rx-i18n` / `@aiao/rx-i18n-react`                   | 中英文文案                               |
| `@aiao/rx-devtools`                                       | 开发模式的调试入口                       |
| `@aiao/rx-test`                                           | 当前仓库的 E2E 数据库隔离命名辅助        |
| `lucide-react` / `rxjs`                                   | 图标与响应式运行时                       |

样式开发依赖为 Tailwind、daisyUI 与 `@tailwindcss/vite`。React、React DOM、React Router、Vite、TypeScript
以及相关类型与工具由当前工作区配置提供。此清单记录仓内接线，不是经过仓外安装验证的完整独立工程依赖表。

## 源码基线

测量对象为模板现有 `src/`，排除 `*.spec.*` / `*.test.*`；包含空行和注释。2026-12-24 的基线为 **2,798 行**，
这不是新增业务代码量，也不能与一个最小 CRUD 页面直接相减推导收益。

| 文件                                            | 行数 |
| ----------------------------------------------- | ---- |
| `src/app/app-config.ts`                         | 40   |
| `src/app/app.tsx`                               | 157  |
| `src/app/entities/asset-entities.ts`            | 126  |
| `src/app/entities/catalog-entities.ts`          | 52   |
| `src/app/entities/collaboration-labels.ts`      | 23   |
| `src/app/entities/entity-labels.ts`             | 23   |
| `src/app/entities/entity-registry.ts`           | 47   |
| `src/app/entities/planning-entities.ts`         | 79   |
| `src/app/entities/workbench-entities.ts`        | 44   |
| `src/app/i18n/domain-messages.ts`               | 107  |
| `src/app/i18n/page-messages.ts`                 | 35   |
| `src/app/i18n/workbench-i18n.ts`                | 123  |
| `src/app/pages/asset-category-create.tsx`       | 38   |
| `src/app/pages/entity-list-page.tsx`            | 137  |
| `src/app/pages/entity-shell.tsx`                | 42   |
| `src/app/pages/legacy-redirect.tsx`             | 13   |
| `src/app/pages/login-page.tsx`                  | 30   |
| `src/app/pages/orders-page.tsx`                 | 51   |
| `src/app/pages/space-page.tsx`                  | 147  |
| `src/app/router.tsx`                            | 83   |
| `src/app/rx/order-database.ts`                  | 35   |
| `src/app/rx/team-database.ts`                   | 49   |
| `src/app/shell/account-menu.tsx`                | 31   |
| `src/app/shell/auth-gate.ts`                    | 30   |
| `src/app/shell/examples/sync-group-example.tsx` | 125  |
| `src/app/shell/pushable-badge.tsx`              | 33   |
| `src/app/shell/space-access-gate.tsx`           | 60   |
| `src/app/shell/sync-slot.tsx`                   | 49   |
| `src/app/shell/sync-workbench.ts`               | 39   |
| `src/app/shell/workbench-menu.tsx`              | 184  |
| `src/app/shell/workbench-page-settings.ts`      | 18   |
| `src/app/shell/workbench-shell.ts`              | 196  |
| `src/app/shell/workbench-unreachable.tsx`       | 53   |
| `src/app/space-pages.ts`                        | 24   |
| `src/app/validation/fake-vtable-editors.ts`     | 21   |
| `src/app/validation/fake-vtable.ts`             | 246  |
| `src/e2e-fixture/app-config.ts`                 | 24   |
| `src/e2e-fixture/fixture-mode.ts`               | 48   |
| `src/e2e-fixture/fixture-page.tsx`              | 12   |
| `src/e2e-fixture/space-access.json`             | 8    |
| `src/e2e-fixture/space-pages.ts`                | 23   |
| `src/main-root.ts`                              | 7    |
| `src/main.tsx`                                  | 34   |
| `src/styles.css`                                | 45   |
| `src/test-setup.ts`                             | 7    |

在仓库根目录复验当前源码计数：

```bash
python3 - <<'PY'
from pathlib import Path

root = Path('rx-admin-template/apps/react')
total = 0
for source in sorted((root / 'src').rglob('*')):
    if not source.is_file() or '.spec.' in source.name or '.test.' in source.name:
        continue
    count = len(source.read_text().splitlines())
    total += count
    print(source.relative_to(root), count)
print('total', total)
PY
```

`app.config.json`、HTML、Vite 配置、测试、需求门禁和文档不在该 `src/` 口径内。
实际业务接入成本仍须在同一任务下记录修改文件、增量行数、依赖、配置步骤和耗时，才能关闭 AC#2。

## 样式入口

模板 [styles.css](https://github.com/aiao-io/aiao/blob/main/rx-admin-template/apps/react/src/styles.css)
使用以下入口，再通过 daisyUI 插件声明可用主题：

```css
@import 'tailwindcss';
@import '@aiao/rx-model-react/tailwind.css';
@import '@aiao/rx-admin-react/tailwind.css';
@import '@aiao/rx-admin/admin.css';
```

Tailwind 必须扫描包内组件使用的工具类。模型组件的发布构建样式要求见
[`@aiao/rx-model-react` README](https://github.com/aiao-io/aiao/blob/main/packages/rx-model-react/README.md)；
包内样式源和发布产物样式都需要在实际消费工程复验，不能仅凭当前 workspace 构建认定仓外资源完整。

## 未关闭的验收

- AC#1：隔离安装实际发布 tarball，确认依赖、样式与 WASM，并跑通录入、编辑、筛选与刷新重开。
- AC#2：为同一实际业务任务记录新增代码和接入工作；模板总代码清单只提供基线。
- AC#3：由试用者按文档独立重搭，记录步骤、问题、用时和减少的手工接线。

这些验收保留在 US-528，不随应用重命名或模板的本地回归通过而标记完成。
