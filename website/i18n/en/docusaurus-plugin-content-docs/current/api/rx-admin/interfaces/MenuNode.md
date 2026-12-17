---
sidebar_label: 'MenuNode⟨TIcon⟩'
---

# MenuNode`<TIcon>`

Defined in: [rx-admin/src/layout/menu.ts:4](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L4)

导航菜单节点。

## Type Parameters

| Type Parameter                            | Default type |
| ----------------------------------------- | ------------ |
| <a id="type-parameter-ticon"></a> `TIcon` | `unknown`    |

## Properties

### aliases? \{#aliases\}

```ts
readonly aliases?: readonly string[];
```

Defined in: [rx-admin/src/layout/menu.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L17)

也归属这一项的其他路由前缀：地址落在它们下面时，这一项同样是当前项（侧栏高亮、面包屑、页签的标题与图标都取它），例如列表页
`/pulls` 的详情在 `/pull/:id`，写 `['/pull']`。按路径段前缀匹配，规则同 `route`（根路径 `/` 不参与）；只用于匹配，点它仍去 `route`。

---

### children? \{#children\}

```ts
readonly children?: readonly MenuNode<TIcon>[];
```

Defined in: [rx-admin/src/layout/menu.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L19)

子节点。

---

### expanded? \{#expanded\}

```ts
readonly expanded?: boolean;
```

Defined in: [rx-admin/src/layout/menu.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L21)

分组初始是否展开；当前页所在分组总是展开。

---

### icon? \{#icon\}

```ts
readonly icon?: TIcon;
```

Defined in: [rx-admin/src/layout/menu.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L10)

图标，类型由三端绑定决定（React 节点、Vue 组件、Angular 图标名等）。

---

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-admin/src/layout/menu.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L6)

唯一标识。

---

### label \{#label\}

```ts
readonly label: string;
```

Defined in: [rx-admin/src/layout/menu.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L8)

显示文本。

---

### route? \{#route\}

```ts
readonly route?: string;
```

Defined in: [rx-admin/src/layout/menu.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L12)

路由地址；纯分组节点没有。

---

### testId? \{#testid\}

```ts
readonly testId?: string;
```

Defined in: [rx-admin/src/layout/menu.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/menu.ts#L23)

测试标识，渲染为 `data-testid`。
