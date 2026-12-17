# 应用模板孵化实施清单

范围见 [ADMIN-EPIC-001](../epics/ADMIN-EPIC-001.md)，故事状态以 YAML 为准。

## 当前批次

- [x] ADMIN-US-001：建立应用目录、模板与独立编号，登记初始应用故事。
- [x] ADMIN-US-001：通过错误夹具验证结构门禁，再执行真实文档检查。
- [x] ADMIN-US-002：集中应用标识、数据库名、偏好前缀和实体命名空间配置。
- [x] ADMIN-US-002：统一首屏主题与运行时配置，保留默认兼容。
- [x] 验证应用 lint、typecheck、test、build 与受影响浏览器路径。
- [x] 同步验收台账和派生视图，当前实现完成的故事进入评审。

## 后续工作

本轮完成 [ADMIN-US-003 完整客户端国际化](../stories/platform/ADMIN-US-003-client-i18n.md)：

- [x] 统一运行时、外壳偏好与应用中英文目录。
- [x] 接线页面、导航、搜索、备份错误与实体显示名。
- [x] 验证刷新、跨 Tab、表单草稿及空库恢复路径。
- [x] 运行静态检查、单测、构建和原有浏览器回归，更新国际化验收记录。

ADMIN-US-003 / ADMIN-US-102 的三端本地验收证据见 [国际化记录](client-i18n-verification.md) 与 [Dashboard 记录](nexus-dashboard-verification.md)；ADMIN-US-101 按 [D-13](../decisions.md#d-13示例实体替换用-planning-夹具验收) 用 planning 夹具验收。独立复制不在本清单中。
