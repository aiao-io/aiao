---
sidebar_label: 'AdminShellOptions⟨TIcon⟩'
---

# AdminShellOptions`<TIcon>`

Defined in: [rx-admin/src/shell/types.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L28)

创建外壳的选项。

## Type Parameters

| Type Parameter                            | Default type |
| ----------------------------------------- | ------------ |
| <a id="type-parameter-ticon"></a> `TIcon` | `unknown`    |

## Properties

### brand? \{#brand\}

```ts
readonly brand?: object;
```

Defined in: [rx-admin/src/shell/types.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L44)

品牌：用于侧栏 / 顶栏的应用名、动态标题与水印默认文案。

#### documentTitleKey?

```ts
readonly documentTitleKey?: string;
```

应用运行时默认命名空间中的文档标题翻译键。

#### title

```ts
readonly title: string;
```

#### titleKey?

```ts
readonly titleKey?: string;
```

应用运行时默认命名空间中的品牌翻译键。

---

### defaults? \{#defaults\}

```ts
readonly defaults?: DeepPartial<AdminPreferences>;
```

Defined in: [rx-admin/src/shell/types.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L56)

应用级默认偏好，覆盖包内默认值。

---

### extensions? \{#extensions\}

```ts
readonly extensions?: readonly PreferenceExtension[];
```

Defined in: [rx-admin/src/shell/types.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L58)

业务扩展偏好，显示在「拓展」页签。

---

### homeUrl? \{#homeurl\}

```ts
readonly homeUrl?: string;
```

Defined in: [rx-admin/src/shell/types.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L36)

首页地址：关闭最后一个页签后回到这里，缺省 `/`。

---

### host? \{#host\}

```ts
readonly host?: ShellHost;
```

Defined in: [rx-admin/src/shell/types.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L75)

宿主对象，缺省取全局。

---

### i18n? \{#i18n\}

```ts
readonly i18n?: I18n;
```

Defined in: [rx-admin/src/shell/types.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L52)

应用自己的国际化运行时；需要把 `adminMessages` 加入它的 `catalogs`。缺省使用跟随宿主语言的静态运行时。

---

### initialUrl? \{#initialurl\}

```ts
readonly initialUrl?: string;
```

Defined in: [rx-admin/src/shell/types.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L34)

初始地址，缺省取 `window.location.pathname`。

---

### lockHasher? \{#lockhasher\}

```ts
readonly lockHasher?: PasswordHasher;
```

Defined in: [rx-admin/src/shell/types.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L73)

锁屏密码哈希，缺省 PBKDF2-SHA256（Web Crypto）。

---

### menu? \{#menu\}

```ts
readonly menu?: readonly MenuNode<TIcon>[];
```

Defined in: [rx-admin/src/shell/types.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L32)

初始导航菜单，之后用 [AdminShell.setMenu](/api/rx-admin/interfaces/AdminShell.md#setmenu) 更新。

---

### migrateLegacy? \{#migratelegacy\}

```ts
readonly migrateLegacy?: (storage) =>
  | DeepPartial<AdminPreferences>
  | null;
```

Defined in: [rx-admin/src/shell/types.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L65)

首次使用时从旧版本存储键迁移偏好。

#### Parameters

| Parameter | Type                                                     |
| --------- | -------------------------------------------------------- |
| `storage` | [`StorageLike`](/api/rx-admin/interfaces/StorageLike.md) |

#### Returns

\| [`DeepPartial`](/api/rx-admin/type-aliases/DeepPartial.md)&lt;[`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md)&gt;
\| `null`

---

### mobileBreakpoint? \{#mobilebreakpoint\}

```ts
readonly mobileBreakpoint?: number;
```

Defined in: [rx-admin/src/shell/types.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L71)

移动端断点（px），缺省 768。

---

### navigate \{#navigate\}

```ts
readonly navigate: (url) => void;
```

Defined in: [rx-admin/src/shell/types.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L30)

路由跳转，外壳本身与路由库无关。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `url`     | `string` |

#### Returns

`void`

---

### storage? \{#storage\}

```ts
readonly storage?: object;
```

Defined in: [rx-admin/src/shell/types.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L67)

持久化介质，缺省取 `localStorage` / `sessionStorage`。

#### local?

```ts
readonly local?: StorageLike;
```

#### session?

```ts
readonly session?: StorageLike;
```

---

### storagePrefix? \{#storageprefix\}

```ts
readonly storagePrefix?: string;
```

Defined in: [rx-admin/src/shell/types.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L69)

存储键前缀，同源多应用时用于隔离，缺省 `aiao.admin`。

---

### tabKey? \{#tabkey\}

```ts
readonly tabKey?: (url) => string;
```

Defined in: [rx-admin/src/shell/types.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L42)

页签键：把地址映射成页签的身份，映射到同一个键的地址共用页签栏里的一个页签（页签记着最近一次访问的地址与标题，点它回到那里）。
缺省取去掉查询串、哈希与末尾斜杠的路径，即每个路径一个页签；一个页面有子路径（例如「我的修改」的 `/my-changes/history`）又不想分出第二个
页签时，把子路径映射到主路径。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `url`     | `string` |

#### Returns

`string`

---

### themes? \{#themes\}

```ts
readonly themes?: readonly ThemeOption[];
```

Defined in: [rx-admin/src/shell/types.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L54)

可选主题，必须与样式里启用的 daisyUI 主题一致，缺省 `light` / `dark`。

---

### widgets? \{#widgets\}

```ts
readonly widgets?: readonly WidgetDefinition[];
```

Defined in: [rx-admin/src/shell/types.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L63)

业务自定义的顶栏部件：与内置部件一起出现在偏好「顶栏部件」的顺序与显隐列表里，按登记顺序排在内置部件之后；
内容由布局的渲染入口按部件键提供。
