---
id: ADESK-EPIC-006
status: In Progress
startDate: TBD
targetDate: TBD
owner: jimmy
---

# 远程应用仿真与调度

## 愿景

Aiao Desktop 作为本地控制面和仿真显示面，让用户在当前桌面里操作授权的远程机器。远程机器执行真实应用、文件和网络操作，再把结构化状态、过程和结果返回本地窗口，使用户可以在本地使用远程环境中的 Claude 工具、Finder 和网络能力。

## 为什么单列一个 Epic

[ADESK-EPIC-003](ADESK-EPIC-003.md) 解决集成 Web 应用在当前浏览器桌面中的登记、加载和窗口宿主。远程应用还需要远程目标注册、连接会话、操作调度、结果回传、远程权限、断线恢复和远程数据来源边界，属于跨机器的运行模型，单独管理验收和风险。

## 目标

- [ ] 建立授权远程目标、能力声明和可恢复连接会话（[ADESK-US-210](../stories/application/ADESK-US-210-remote-app-simulation-and-scheduling.md)）。
- [ ] 提供连接远程 Claude Code 的客户端应用：聊天式界面、实时状态（思考/工具调用/token）、权限确认与会话管理（[ADESK-US-213](../stories/application/ADESK-US-213-remote-coding-client.md)）。
- [ ] 仅向本地回显远程工作区未提交变更，git 提交后清理 overlay 数据（[ADESK-US-214](../stories/application/ADESK-US-214-working-tree-overlay-sync.md)）。
- [ ] 在桌面 Terminal 里连接远程目标执行命令，与客户端、编辑器回显共同组成远程控制面（[ADESK-US-215](../stories/application/ADESK-US-215-remote-terminal.md)）。
- [ ] 在桌面浏览、预览、复制与整理授权远程目录里的文件（[ADESK-US-219](../stories/application/ADESK-US-219-remote-files.md)）。

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [ADESK-US-210 远程目标登记、能力声明与连接会话](../stories/application/ADESK-US-210-remote-app-simulation-and-scheduling.md) (High)
- [ADESK-US-213 远程编码客户端](../stories/application/ADESK-US-213-remote-coding-client.md) (High)
- [ADESK-US-214 工作区未提交变更回显与提交清理](../stories/application/ADESK-US-214-working-tree-overlay-sync.md) (High)
- [ADESK-US-215 远程终端](../stories/application/ADESK-US-215-remote-terminal.md) (High)
- [ADESK-US-217 cladue 设置与退出](../stories/application/ADESK-US-217-cladue-settings-and-quit.md) (High)
- [ADESK-US-218 cladue 记住配对](../stories/application/ADESK-US-218-cladue-remember-pairing.md) (Medium)
- [ADESK-US-219 远程文件管理：浏览、操作与复制](../stories/application/ADESK-US-219-remote-files.md) (High)

## 非目标

- 当前浏览器版或 PWA 自动获得远程执行能力。
- 把任意公网地址或未知机器变成无需授权的远程代理。
- 像素级复制整台远程操作系统桌面，以及音频、摄像头、USB 和操作系统级设备转发。
- 把远程应用数据自动写入本地虚拟磁盘、桌面备份或本地应用数据库（[ADESK-US-214](../stories/application/ADESK-US-214-working-tree-overlay-sync.md) 的未提交变更 overlay 同步除外：overlay 集合只同步元数据 + 外置载荷，不进入 Finder 虚拟磁盘投影与桌面备份，提交后清理；经 US-413 通道注入工作台会话的未提交改动按该会话的存储与备份语义处理；[ADESK-US-219](../stories/application/ADESK-US-219-remote-files.md) 的远程文件索引、去重与任务集合存本地 RxDB 但不进 Finder 投影与备份，只有用户显式复制到本地的文件才是普通 Finder 文件）。
- 为远程机器提供 root、管理员或超出应用授权范围的隐式权限。
