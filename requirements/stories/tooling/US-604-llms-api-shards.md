---
id: US-604
title: 站点全文按包分片
status: Done
priority: Medium
epic: epic-007-public-api-gates
created: 2026-12-17
updated: 2026-12-17
tags: [tooling, llms-txt, website]
---

<!--
INVEST 检查清单:
- [x] Independent: 只动 `website/scripts/generate-llms.mjs`、`website/public/_headers` 与生成器测试，不改 API 文档的生成方式和站点页面
- [x] Negotiable: 分片粒度、目录名与上限在技术笔记里定案
- [x] Valuable: 全文已顶到 12 MiB 上限，再加文档站点就发布不了；按包取 API 也更容易放进助手的上下文
- [x] Estimable: 生成器里按路径分组、多写几个文件，外加一条响应头规则
- [x] Small: 一个 PR 内完成
- [x] Testable: fixtures 单测覆盖分组、索引链接、上限与落盘；真实语料看 website-build；线上看部署后的响应
-->

# 用户故事：站点全文按包分片

## 作为/我想要/以便

**作为** 用 AI 助手查 AiaoRX 文档的开发者
**我想要** 手册全文与各包的 API 全文分开取，索引里能找到每个包的地址
**以便** 文档继续增长时站点照常发布，助手也只需加载用得到的那个包

## 病灶

[US-602](US-602-ai-comprehensible-artifacts.md) 阶段 B 把手册与全部 API 页拼成一份 `llms-full.txt`，
上限 12 MiB，超限构建失败，并约定「超限按模块分片 + 索引链接，不静默截断」。

- main 的 `331c95efc` 上全文 12,570,748 B，距上限只剩 12 KB：
  [main run 49785675767](https://github.com/aiao-io/rxdb/actions/runs/49785675767/job/153379961446) 的
  website-build 日志行「✅ LLM 文档生成」。
- PR #307 新增约 45 KB 文档后超限：
  [PR run 49895831194](https://github.com/aiao-io/rxdb/actions/runs/49895831194/job/153899656163) 报
  `llms-full.txt 超出 UTF-8 上限：12615730 > 12582912`。
- 体积主要来自 API 页。在本地生成的 API 树上按 `generateLlms` 的分组统计，手册约 1.3 MB，API 页约 11.8 MB。

## 范围边界

### In Scope

- `api/<包目录>/` 下的页面按包写进 `llms-api/<包目录>.txt`。每个分片带发布版本与事实摘要，并指回索引
- `llms-full.txt` 的地址不变，只收手册、`api/` 根下的落地页与 TypeDoc 的 `_media`
- `llms.txt` 文末「API 全文分片」一节逐个列出分片地址，链接取站点的 `url` + `baseUrl`
- 全文与每个分片各自校验 UTF-8 字节上限，超限构建失败，不截断
- `website/public/_headers` 给 `/llms-api/*` 指定纯文本类型与 1 小时缓存，与全文一致

### Out of Scope

- 单个包的 API 页超过上限时的再拆分。最大的分片是 `rx`，约 1.9 MB
- 英文站 `/en/` 下的响应头：与 `/en/llms.txt`、`/en/llms-full.txt` 一样沿用平台默认
- API 页本身的体积，即 TypeDoc 的输出形态

## 验收标准

| #   | 前置条件                                                        | 操作                                                                             | 预期结果                                                                                                                              | 状态 |
| --- | --------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | fixtures：手册、`api/README.md`、`api/_media` 与两个包的 API 页 | `renderLlms`                                                                     | API 页只进所属包的分片，其余页面只进全文，每页恰好出现一次；分片按包目录名排序，带版本与事实摘要，去掉 front matter，中文与代码块原样 | ✅   |
| 2   | 同上，站点带 `baseUrl`                                          | 读索引与全文                                                                     | 索引文末逐个列出分片地址，前缀是站点 `url` + `baseUrl`；全文开头说明 API 页的去向；没有 API 页时不出这一节                            | ✅   |
| 3   | fixtures                                                        | 把索引、全文、分片的上限分别压到 10 字节                                         | 各自构建失败，报出文件名与字节数，不截断                                                                                              | ✅   |
| 4   | fixtures 写进临时仓库                                           | `generateLlms`                                                                   | 写出 `llms.txt`、`llms-full.txt` 与 `llms-api/<包目录>.txt`                                                                           | ✅   |
| 5   | 真实语料，即 CI 现生成的 API 树                                 | `pnpm nx run website:build`（PR 的 website-build）                               | 构建通过，Pages 产物检查通过；日志里全文与最大分片都在上限内                                                                          | ✅   |
| 6   | 站点已部署（PR 预览或正式站）                                   | 请求 `/llms.txt`、`/llms-full.txt` 与索引里列出的一个分片，如 `/llms-api/rx.txt` | 都是 HTTP 200、零重定向、`Content-Type: text/plain; charset=utf-8`；分片正文是 Markdown 而不是 HTML fallback，带版本标识              | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1～#4：[`generate-llms.test.mjs`](../../../website/scripts/generate-llms.test.mjs)，`pnpm nx run website:test`
- AC#5：PR #307 的 [run 49941338644 第 3 轮 `website-build / build`](https://github.com/aiao-io/rxdb/actions/runs/49941338644/job/154025539294)。
  中文站「✅ LLM 文档生成：llms.txt 27668 B，llms-full.txt 1303631 B，64 个 API 分片（最大 1936613 B），4929 个 Markdown 文件」；
  英文站 28022 B、1303985 B、64 个分片（最大 1936616 B）；「Pages 产物检查通过：12178 个文件，最大文件 11159331 字节」。
- AC#6：请求同一轮发布的 PR 预览 `https://pr-307.rx-bzp.pages.dev`（部署 `6a6a6b52`），
  命令 `curl -sS -o /dev/null -w '%{http_code} %{content_type} %{num_redirects}\n' <站点>/llms-api/rx.txt`。
  `/llms.txt`、`/llms-full.txt`、`/llms-api/rx.txt` 与 `/en/` 下的同名地址都是 200、`text/plain; charset=utf-8`、零重定向，字节数与构建日志一致。
  索引列出的 64 个分片换到预览站逐个请求，全部 200、纯文本，正文以 `# AiaoRX API 全文：` 开头；`rx` 分片带 `发布版本：v0.0.28` 与事实摘要。

## 技术笔记

- **分片粒度**：TypeDoc 的 packages 策略给每个包一个 `api/<包目录>/`，分片按这一层切。
  `api/` 根下的文件和 `_` 开头的目录不属于任何包，留在全文里。
  分组只看路径，见 [`shardOf`](../../../website/scripts/generate-llms.mjs)，不读包清单，新增包自动得到分片。
- **地址**：分片放在站点根的 `llms-api/`。`_headers` 用一条 `/llms-api/*` 规则覆盖全部分片，文件名就是包目录名。
  英文站在 `/en/llms-api/`，与 `/en/llms-full.txt` 同一层。
- **上限**：沿用 12 MiB，作为全文与每个分片各自的上限，不另起数字；索引仍是 128 KiB，见 `LLMS_LIMITS`。
- **顺序**：分片按包目录名排序；分片内的页面沿用全文原来的路径顺序。

## 实现文件

- `website/scripts/generate-llms.mjs` — 按包分组、渲染分片、索引加「API 全文分片」、逐文件校验上限并写出
- `website/scripts/generate-llms.test.mjs` — AC#1～#4 的 fixtures 用例
- `website/public/_headers` — `/llms-api/*` 的纯文本类型与缓存
- `requirements/stories/tooling/US-602-ai-comprehensible-artifacts.md` — B 节与 AC#9 指向本故事

## References

- [US-602 发布产物面向 AI 的可理解性](US-602-ai-comprehensible-artifacts.md)：阶段 B 的固定地址与上限
- [llmstxt.org](https://llmstxt.org/)：llms.txt 约定
