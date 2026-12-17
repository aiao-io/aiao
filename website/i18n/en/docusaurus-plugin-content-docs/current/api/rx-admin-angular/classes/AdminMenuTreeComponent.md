# AdminMenuTreeComponent

Defined in: [rx-admin-angular/src/layout/menu-tree.component.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/menu-tree.component.ts#L46)

侧栏菜单树：分组可折叠，当前页高亮，折叠为图标轨时压平。

## Remarks

分组展开状态只在组件内保存：初始展开当前页所在分组与 `expanded` 分组；之后地址变化时补开当前页所在分组，
菜单更新时补开新出现的 `expanded` 分组（用户收起过的老分组不会被重新打开）。
菜单项右侧的附加内容通过 `extra` 模板输入提供，模板上下文是菜单节点。

## Constructors

### Constructor

```ts
new AdminMenuTreeComponent(): AdminMenuTreeComponent;
```

#### Returns

`AdminMenuTreeComponent`

## Properties

### activeId \{#activeid\}

```ts
protected readonly activeId: Signal<string | undefined>;
```

Defined in: [rx-admin-angular/src/layout/menu-tree.component.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/menu-tree.component.ts#L51)

---

### extra \{#extra\}

```ts
readonly extra: InputSignal<MenuExtraTemplate | undefined>;
```

Defined in: [rx-admin-angular/src/layout/menu-tree.component.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/menu-tree.component.ts#L73)

菜单项右侧附加内容的模板。

---

### nodes \{#nodes\}

```ts
readonly nodes: InputSignal<readonly Node[]>;
```

Defined in: [rx-admin-angular/src/layout/menu-tree.component.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/menu-tree.component.ts#L67)

菜单树。

---

### open \{#open\}

```ts
protected readonly open: WritableSignal<ReadonlySet<string>>;
```

Defined in: [rx-admin-angular/src/layout/menu-tree.component.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/menu-tree.component.ts#L53)

---

### prefs \{#prefs\}

```ts
protected readonly prefs: Signal<AdminPreferences>;
```

Defined in: [rx-admin-angular/src/layout/menu-tree.component.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/menu-tree.component.ts#L50)

---

### rail \{#rail\}

```ts
readonly rail: InputSignal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/menu-tree.component.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/menu-tree.component.ts#L70)

折叠为图标轨（只渲染叶子的图标）。

---

### rails \{#rails\}

```ts
protected readonly rails: Signal<(Node | null)[]>;
```

Defined in: [rx-admin-angular/src/layout/menu-tree.component.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/menu-tree.component.ts#L52)

---

### url \{#url\}

```ts
protected readonly url: Signal<string>;
```

Defined in: [rx-admin-angular/src/layout/menu-tree.component.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/menu-tree.component.ts#L49)

## Methods

### go() \{#go\}

```ts
protected go(event, node): void;
```

Defined in: [rx-admin-angular/src/layout/menu-tree.component.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/menu-tree.component.ts#L75)

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `event`   | `MouseEvent` |
| `node`    | `Node`       |

#### Returns

`void`

---

### toggle() \{#toggle\}

```ts
protected toggle(event, id): void;
```

Defined in: [rx-admin-angular/src/layout/menu-tree.component.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/menu-tree.component.ts#L79)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `event`   | `Event`  |
| `id`      | `string` |

#### Returns

`void`
