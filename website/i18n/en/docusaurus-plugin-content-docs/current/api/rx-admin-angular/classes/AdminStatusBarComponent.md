# AdminStatusBarComponent

Defined in: [rx-admin-angular/src/layout/status-bar.component.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/status-bar.component.ts#L44)

底部状态栏：位于页脚之下、贴住窗口底边，左右各一个扩展位，装必须常驻可见的位置与状态信息。

## Remarks

左右扩展位是模板输入 `start` / `end`；在 [AdminLayoutComponent](/api/rx-admin-angular/classes/AdminLayoutComponent.md) 里它们来自 `[statusBarStart]` /
`[statusBarEnd]` 内容投影。两侧都没有内容时不渲染，不占高度；有内容时在所有布局模式、内容最大化与窄屏下都显示，
不随页脚隐藏。它是带本地化名称的 `region` 地标。窄屏放不下时单行收起：右侧先收缩，不换行、不出现横向滚动条。

**是否有内容怎么判断**：`<ng-content>` 的投影内容无法在模板里直接探测，所以没有渲染状态栏时，扩展位内容先投影到
一个隐藏的暂存容器里；每轮渲染之后检查暂存（或状态栏）容器里有没有元素，把结果同步给外壳（`ui.setHasStatusBar`），
再由布局推导决定渲染状态栏还是继续暂存。扩展位里只要有一个元素就算有内容（与 React 的 `statusBarStart`
是否为空节点同义）；想按条件显示，在投影处用 `@if` 包住元素即可，条件变化时状态栏随之出现或卸载。

## Example

```html
<rx-admin-layout [menu]="menu" [url]="url()">
  <app-branch-chip statusBarStart />
  <app-sync-status statusBarEnd />
  <router-outlet *rxAdminPage />
</rx-admin-layout>
```

## Constructors

### Constructor

```ts
new AdminStatusBarComponent(): AdminStatusBarComponent;
```

Defined in: [rx-admin-angular/src/layout/status-bar.component.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/status-bar.component.ts#L58)

#### Returns

`AdminStatusBarComponent`

## Properties

### end \{#end\}

```ts
readonly end: InputSignal<TemplateRef<unknown> | undefined>;
```

Defined in: [rx-admin-angular/src/layout/status-bar.component.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/status-bar.component.ts#L56)

状态栏右侧扩展内容的模板；放不下时先于左侧收起。

---

### layout \{#layout\}

```ts
protected readonly layout: Signal<LayoutState>;
```

Defined in: [rx-admin-angular/src/layout/status-bar.component.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/status-bar.component.ts#L50)

---

### start \{#start\}

```ts
readonly start: InputSignal<TemplateRef<unknown> | undefined>;
```

Defined in: [rx-admin-angular/src/layout/status-bar.component.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/status-bar.component.ts#L53)

状态栏左侧扩展内容的模板。

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string;
```

Defined in: [rx-admin-angular/src/layout/status-bar.component.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/status-bar.component.ts#L49)

翻译外壳文案。

#### Parameters

| Parameter | Type                                | Description |
| --------- | ----------------------------------- | ----------- |
| `key`     | `string`                            | 文案键。    |
| `params?` | `Record`&lt;`string`, `unknown`&gt; | ICU 参数。  |

#### Returns

`string`
