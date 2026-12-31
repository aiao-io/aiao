---
id: US-345
title: 协作包交付测试入口、全栈环境命令与 Edge 函数
status: Backlog
priority: High
epic: epic-019-collaboration-package-delivery
created: 2026-12-31
updated: 2026-12-31
tags: [collaboration, packaging, testing, deploy]
---

# 用户故事：协作包交付测试入口、全栈环境命令与 Edge 函数

## 作为/我想要/以便

**作为** 在别的仓库里用协作包的应用开发者
**我想要** 从协作包的 tgz 里拿到测试助手、起全栈测试环境的命令和可以直接部署的 Edge 函数
**以便** 不检出 aiao 仓库，也能给自己的应用写测试、跑全栈用例、部署上线

## 背景

打包时会去掉 `./testing*` 入口；起测试环境的脚本、Edge 函数与回滚说明都不在包里。aiao-media 因此手工抄了一份测试助手，Admin 模板则直接引用协作包的源码目录、编译产物和 Nx 任务。模板搬走之后，后一种做法行不通。

## 范围边界

### In Scope

- 包的入口按其他平台包的约定声明，普通 Node 脚本可以直接加载
- 四个 `./testing*` 入口随包交付，正式入口引用到它们就打包失败
- 起停一次性 Supabase 栈、命令服务与夹具的命令，带上它用到的 docker 文件；应用可以传入自己的安装目录、夹具与服务
- 预先构建好的协作函数、本机运行它的主服务、迁移的回滚说明
- 部署核对里只查协作包自己安装过程的部分，移到协作包的集成用例

### Out of Scope

- 把协作包发布到 npm
- 把测试入口当成稳定接口：不兼容的改动写进 README 的升级表，不保证兼容
- 应用自己的 Edge 函数怎么构建

## 验收标准

| #   | 前置条件                             | 操作                                 | 预期结果                                                                    | 状态 |
| --- | ------------------------------------ | ------------------------------------ | --------------------------------------------------------------------------- | ---- |
| 1   | 本仓库里构建过协作包                 | 用普通 Node 脚本加载 `./server`      | 加载成功；三端开发、单测与 e2e 照旧用源码                                   | ⬜   |
| 2   | 仓库外的空项目，装了 tgz 与可选 peer | 导入四个测试入口                     | 都能用；没装这些 peer 的应用照常安装和构建                                  | ⬜   |
| 3   | 正式入口引用了测试文件               | 打包                                 | 失败并点名                                                                  | ⬜   |
| 4   | 应用换用带测试入口的包               | 构建应用                             | 产物里没有测试代码，样式体积不变                                            | ⬜   |
| 5   | 仓库外的应用，机器上有 Docker        | 用包里的命令起全栈环境并跑浏览器用例 | Node 与 Edge 两种模式都通过；状态文件不写进 `node_modules`                  | ⬜   |
| 6   | 部署演练                             | 部署协作函数                         | 只复制包里构建好的文件，不调用本仓库的 Nx 任务，不挂载 `packages/` 下的目录 | ⬜   |
| 7   | 部署核对原有的 31 项检查             | 逐项对照                             | 每一项都有归属：留在应用的只用公开入口，移走的写明新位置且仍在运行          | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

## 技术笔记

做法与先后见[拆分计划](../../../rx-admin-template/requirements/plans/standalone-repository-tasks.md)的 T05、T13、T15～T17。测试入口与正式代码放在同一个 tgz，是因为测试助手要改应用正在读的模块状态，分成两个包会各有一份。

## 实现文件

- `packages/rx-collaboration/package.json`、`project.json`、`scripts/package-manifest.mjs`、`scripts/pack.mjs`
- `packages/rx-collaboration/scripts/`：`e2e-own-stack.mjs`、`browser-server.mjs`、`e2e-fixtures.mjs`、`edge-runtime/`
- `docker/supabase-ci-*.sh`、`docker/docker-compose.ci.yml`、`docker/ci/`

## References

- [epic-019](../../epics/epic-019-collaboration-package-delivery.md)
- [ADMIN-US-291](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-291-collaboration-in-other-repositories.md) — 协作包以文件交付的由来
