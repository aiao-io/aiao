# 桌面图标来源

- 应用彩色图标使用无损 WebP，基础图标来自本地 `macOS-26-Icons`，保留透明边距，缩放到 256 × 256。启动台使用 `Apps.png`，几猫3A大作使用 `Games.png`。
- `app-local-chat.webp` 是本项目绘制的珊瑚色双气泡图标。
- `app-remote-files.webp` 是本项目绘制的「远程文件」图标：蓝色渐变底上的白色文件夹与三节点网络标记，SVG 经 `rsvg-convert` 渲染、`cwebp -lossless` 编码，256 × 256。
- `app-cladue.webp` 是本项目按本机 `Claude.app` 应用图标复刻的：橙红渐变底（`#D47758`→`#DB6944`）配暖白星芒（`#FEFBFA`），星芒路径取自 Simple Icons 的 Claude 图标（CC0 1.0），256 × 256。
- `app-github.webp` 来自本机 GitHub Desktop 的 `electron.icns`，保留系统图标的透明边距。
- `app-trash.webp` 和 `app-trash-full.webp` 来自本机 macOS 15.7.9 的 `Dock.app`，分别对应 `trashempty@2x.png` 和 `trashfull@2x.png`。
- `f-*.webp` 来自本机 macOS 15.7.9 Finder 使用的系统文件类型图标。`g-apple.svg` 来自本机 Helvetica 字体中的 Apple 标志。
- `app-aiao-code.webp` 是从本机 `/Applications/Visual Studio Code.app/Contents/Resources/Code.icns` 提取的 256 × 256 原生图层，保留透明边距。
- `app-diskutil.webp` 来自本机 `/System/Applications/Utilities/Disk Utility.app/Contents/Resources/AppIcon.icns` 的 256 × 256 原生图层。
- 其余 `g-*.svg` 来自 Lucide 1.70.0；`g-trash.svg` 是 Lucide 1.77.0（随 `@lucide/angular` 安装）的 `trash`。许可见 [LUCIDE-LICENSE.txt](LUCIDE-LICENSE.txt)。
