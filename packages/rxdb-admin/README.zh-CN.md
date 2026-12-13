# @aiao/rxdb-admin

后台外壳的无头核心：**偏好中心**（声明式 schema）、主题、布局推导、页签、快捷键、命令面板、扩展偏好项、锁屏、水印、时区。与路由库和 UI 框架无关，三端壳 `@aiao/rxdb-admin-react` / `-vue` / `-angular` 只负责渲染。

```bash
npm install @aiao/rxdb @aiao/rxdb-admin
```

外壳文案目录依赖 `@aiao/rxdb-i18n`（随本包安装），后者以 `@aiao/rxdb` 为 peer，所以需要一并安装 `@aiao/rxdb`。

```ts
import { createAdminShell, pickThemes } from '@aiao/rxdb-admin';

export const shell = createAdminShell({
  brand: { title: '工作台' },
  navigate: url => router.navigate(url), // 外壳不依赖路由库，跳转由应用提供
  storagePrefix: 'aiao.workbench', // 同源多应用时隔离存储键
  themes: pickThemes(['light', 'dark', 'material', 'material-dark', 'cupcake', 'dracula'])
});
```

`material` / `material-dark` 由共享的 `@aiao/rxdb-admin/admin.css` 提供，沿用参考项目的配色、20px 圆角与浮动面板留白，三框架通用；其他 daisyUI 主题需在应用样式中启用。`ADMIN_THEMES` 是完整目录，`DAISYUI_THEMES` 只含 daisyUI 内置主题。

路由变化后调用 `shell.syncRoute(url)`（绑定组件会代劳），外壳据此同步页签、标题、面包屑并收起移动端抽屉。菜单用 `MenuNode` 树描述，图标类型由绑定决定（React 的 `ReactNode`、Vue 的 `Component`、Angular 的 lucide 图标数据）。

## 偏好与持久化

偏好是一棵类型化的状态树（`AdminPreferences`：外观、布局、侧栏、导航、顶栏、面包屑、页签、页脚、版权、Logo、切换动画、快捷键、部件、扩展），每一项都由 `PreferenceItem` 声明，偏好抽屉按 schema 通用渲染，没有手写表单。

- 存储只落**相对默认值的差异**（`{ version: 1, values }`，键 `<storagePrefix>.preferences`），应用升级后调整默认值，未改动过的用户自动跟随。
- 同源多标签通过 `storage` 事件同步，页面隐藏（`pagehide`）时落盘；`exportJson()` 导出差异，`importJson()` 整体替换。
- 所有写入（界面、导入、其他标签）都经过同一套约束清洗，状态树始终合法。
- `defaults` 覆盖包内默认值，`migrateLegacy` 在首次使用时把旧存储键迁移进来（结果立即写入新键，之后以新键为准）：

```ts
createAdminShell({
  // ...
  defaults: { sidebar: { collapsed: true } },
  migrateLegacy: storage => (storage.getItem('theme') === 'dark' ? { theme: { name: 'dark' } } : null)
});
```

## 扩展偏好项

业务自己的设置项注册为扩展，出现在偏好抽屉的「拓展」页签，值存放在 `extension.<key>`：

```ts
createAdminShell({
  // ...
  extensions: [
    {
      key: 'searchPageSize',
      type: 'number', // 'switch' | 'text' | 'select' | 'number'
      label: '全文搜索每页条数',
      section: '全文搜索',
      defaultValue: 20,
      min: 5,
      max: 50,
      step: 5
    }
  ]
});

shell.preferences.value.extension['searchPageSize']; // 读取
shell.preferences.setPath('extension.searchPageSize', 10); // 写入（同样被清洗、持久化、跨标签同步）
```

## 自定义顶栏部件

内置的八个顶栏部件之外，应用可以登记自己的部件：它们与内置部件一起出现在偏好「布局」页签的「顶栏部件」列表里，拖动（与页签栏同样的占位和让位动画）或用上下方向键调整顺序，把一行拖到「已隐藏」列表上放下即隐藏、拖回可见列表放下即显示；登记时标记 `pinned` 的部件不可隐藏——和偏好入口一样，隐藏按钮禁用、拖到「已隐藏」列表上不接收，已保存的隐藏记录也会被忽略。部件的内容由布局的渲染入口按部件键提供（React 的 `renderHeaderWidget`、Vue 的 `header-widget` 作用域插槽、Angular 的 `headerWidget` 模板），位置与显隐由偏好里的顺序决定：

```ts
createAdminShell({
  // ...
  widgets: [
    { key: 'sync', labelKey: 'app.widget.sync', pinned: true }, // 名称词条放在 `rxdb-admin` 命名空间的目录里
    { key: 'presence', label: '在线成员' } // 没有 labelKey 时取字面量 label
  ]
});
```

部件键唯一、不得与内置部件重名，默认顺序排在内置部件之后、偏好入口最后。「已隐藏」列表常驻显示，没有隐藏项时是一行「拖到这里隐藏」的占位行。`shell.widgetCatalog` 给出默认顺序与不可隐藏集合，`shell.widgetInfo(key)` 给出偏好里显示的名称。页签栏与这个列表共用 `bindSortableList`：被拖项在原位留下虚线占位，相邻项滑动让位，放下时才写入偏好（`prefers-reduced-motion` 下没有动画）；应用自己的列表想要同样的排序效果，直接用它即可。

顶栏的宽度会被侧栏与停靠在右侧的偏好面板挤窄，所以部件按**顶栏自己的宽度**（而不是视口宽度）收紧：顶栏把疏密档同步到 `.admin-header[data-density]`（`full` / `compact` / `minimal`，阈值 64rem 与 40rem，见 `headerDensityOf`），内置部件的样式据此收成图标；自定义部件用 `shell.compactHeader`（移动端宽度，或疏密档不是 `full` 时为真）决定要不要只显示图标，文字部分可以加 `admin-widget-text` 类，紧凑档下由样式收起。极简档还会收起面包屑与次要的内置部件（主题、语言、时区、全屏、刷新、锁屏），它们仍可在偏好面板与命令面板里使用。

## 首屏无闪烁

主题与布局变量要在框架渲染之前就位。把生成的脚本内联进 `index.html` 的 `<head>`，并在入口里先调用 `shell.attach()` 再渲染：

```ts
import { createBootstrapScript } from '@aiao/rxdb-admin';

createBootstrapScript({ storageKey: 'aiao.workbench.preferences' }); // 返回要内联的脚本文本
```

建议在应用的单测里断言 `index.html` 含有这段脚本，防止存储键或逻辑漂移。

## 命令面板、快捷键、命令

```ts
// 异步来源：例如对接全文搜索，命中后跳转
shell.palette.registerSource({
  id: 'records',
  groupLabelKey: 'palette.group.records',
  minQueryLength: 1,
  search: async (query, signal) => [{ id: 'r1', label: '命中的记录', run: () => shell.navigate('/records/1') }]
});

shell.registerCommand({ id: 'sync', label: '立即同步', keywords: ['sync'], run: () => sync() });
shell.shortcuts.register({ id: 'sync', combo: 'Mod+Shift+S', label: '立即同步', handler: () => sync() });
```

`Mod` 在 macOS 是 ⌘，其他平台是 Ctrl；含 Alt 的组合按物理键位（`event.code`）匹配，避免 macOS 上 ⌥L 变成 `¬`。内置：`Mod+K` 命令面板、`Mod+,` 偏好设置、`Alt+L` 锁屏、`Mod+B` 折叠侧栏、`Alt+W` 关闭页签。

## 布局与样式契约

三种布局模式（`sidebar-nav`、`header-sidebar-nav`、`header-nav`）由 `shell.layout` 推导：侧栏折叠为图标轨、悬停展开、拖拽调宽、移动端抽屉、内容最大化等状态都已算好，绑定只按它渲染。

底部状态栏的显示也由 `shell.layout` 给出：`showStatusBar` 只取决于应用是否提供了状态栏内容，不随页脚、内容最大化、布局模式与窄屏隐藏。「是否提供了内容」由三端的状态栏组件按左右扩展位同步，写进 `shell.ui`（`shell.ui.setHasStatusBar`）；独立搭建外壳时不必自己调用，用绑定的 `StatusBar` 即可。状态栏高度是 CSS 变量 `--admin-status-bar-height`（缺省 `1.75rem`），不提供偏好项。

三端壳共享同一份样式契约 `@aiao/rxdb-admin/admin.css`：绝大部分位于 `@layer components`，只使用 daisyUI 的主题变量，应用可以在更高层覆盖。需要压过 daisyUI 的少数覆盖（偏好抽屉页签、侧栏菜单的宽度 / 圆角 / 图标轨）位于文件末尾的 `@layer utilities`：daisyUI 的规则在 `utilities` 的子层里，`components` 层写多高的特异性都会输。应用需自行启用 Tailwind 与 daisyUI，并在入口引入绑定包的 `tailwind.css`（让 Tailwind 扫描组件里用到的类）和本文件。

## 国际化

外壳文案在命名空间 `rxdb-admin` 下，随包提供 `zh-Hans` 与 `en`。默认使用只含外壳目录的静态运行时；应用已有 `@aiao/rxdb-i18n` 运行时时，把 `adminMessages` 加入它的 `catalogs` 并通过 `i18n` 选项传入，语言切换即全站联动。

`brand.titleKey` 与 `brand.documentTitleKey` 从应用运行时的默认命名空间读取品牌和文档标题，随语言更新；未提供翻译键时沿用 `brand.title` 与宿主原标题。扩展偏好的 `sectionKey`、`labelKey`、`hintKey` 从 `rxdb-admin` 目录读取分组、标题和说明。

## 锁屏的边界

锁屏是「防偷看」而不是安全边界：密码以 PBKDF2-SHA256（Web Crypto）加盐哈希后存放在本机，数据本身并未加密；环境缺少 `crypto.subtle`（非 HTTPS 且非 localhost）时设置密码直接报错，不会退让为弱哈希。

## 测试

`@aiao/rxdb-admin/testing` 提供不依赖浏览器的假窗口 / 假文档与 `createTestShell`，用于单测快捷键、页签、偏好持久化和绑定组件。
