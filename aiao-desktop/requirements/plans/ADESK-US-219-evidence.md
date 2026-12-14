# ADESK-US-219 远程文件管理验收记录

[用户故事](../stories/application/ADESK-US-219-remote-files.md)

## 2026-12-14 阶段 A（本机档）

`pnpm nx run aiao-desktop:gateway-files-browser-test` 在本机 macOS 27.2.1（Node 26.12.0，Playwright 1.66.0，Chromium 160）上对正式构建连跑 3 轮全部通过。用例在「设置」登记只授 Files 的回环网关目标后打开「远程文件」，逐条对应 AC#1～AC#9 的观察见[证据](../evidence/2026-12-14/remote-files-local-browser.json)。同批 `aiao-desktop-web:test` 与 `aiao-desktop:gateway-test` 全部通过。

- AC#4 的取消：回环上几百 KB 的拉取在能点到「取消」之前就结束，「下一块之前生效的取消」与进度上报由传输单测覆盖，浏览器回归没有单独点取消。
- AC#9 的读屏：键盘路径、焦点落点、Chromium 无障碍树里的名称与说明、axe 扫描（0 违规）属于自动化检查，不替代人工 VoiceOver 验收。
- 实现中查出网关推送的一处缺口：去抖到期时按「这次重扫有没有变化」决定推送，别的客户端先拉增量就会吞掉其他客户端的推送；改为按游标是否前进推送，回归用例在旧实现上收不到通知。

## 2026-12-14 阶段 B（本机档先行）

同一条浏览器回归新增第三个用例，覆盖未授权目标的不可选项与登记入口、新建 / 改名 / 移动 / 删除的确认卡（删除写明条目数与不可撤销，藏着受保护内容的文件夹在发卡前被网关拒绝）、上传与同内容免传、带版本的覆盖、断线时进行中的请求失败且不重放、重连后按游标补齐（经 Playwright 转发网关 WebSocket 再掐断）。3 个用例连跑 3 轮通过，[证据](../evidence/2026-12-14/remote-files-stage-b-local-browser.json)。回归里查出整理面板的输出与原生 `select` 事件同名（输入框选中文字时冒泡到宿主），已改名，并让回归在页面出现未捕获异常时失败。

AC#14 的确认卡延迟段已加进 [LAN 验收套件](lan-acceptance-kit.md#第-4-步延迟采样us-213-ac1416us-215-ac7us-214-ac12us-219-ac14-局域网档)：网关发卡前一刻经诊断通道记 B 机时间，A 机记卡上「Allow」完全可见。本机回环演练 30 个样本 P95 30.74 ms，校时偏差上界 2 ms，[演练记录](../evidence/2026-12-14/remote-files-lan-loopback-rehearsal.json)。这是本机演练，**不是异机局域网验收**；AC#10～AC#14 的两机结果仍待按套件取证。
