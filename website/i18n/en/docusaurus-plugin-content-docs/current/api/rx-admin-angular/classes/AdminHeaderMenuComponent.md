# AdminHeaderMenuComponent

Defined in: [rx-admin-angular/src/layout/header-menu.component.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header-menu.component.ts#L20)

顶部导航的水平菜单：分组悬停展开子项，当前页高亮。

## Constructors

### Constructor

```ts
new AdminHeaderMenuComponent(): AdminHeaderMenuComponent;
```

#### Returns

`AdminHeaderMenuComponent`

## Properties

### activeId \{#activeid\}

```ts
protected readonly activeId: Signal<string | undefined>;
```

Defined in: [rx-admin-angular/src/layout/header-menu.component.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header-menu.component.ts#L26)

---

### ChevronDown \{#chevrondown\}

```ts
protected readonly ChevronDown: typeof LucideChevronDown = LucideChevronDown;
```

Defined in: [rx-admin-angular/src/layout/header-menu.component.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header-menu.component.ts#L25)

---

### nodes \{#nodes\}

```ts
readonly nodes: InputSignal<readonly Node[]>;
```

Defined in: [rx-admin-angular/src/layout/header-menu.component.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header-menu.component.ts#L29)

菜单树。

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string;
```

Defined in: [rx-admin-angular/src/layout/header-menu.component.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header-menu.component.ts#L23)

翻译外壳文案。

#### Parameters

| Parameter | Type                                | Description |
| --------- | ----------------------------------- | ----------- |
| `key`     | `string`                            | 文案键。    |
| `params?` | `Record`&lt;`string`, `unknown`&gt; | ICU 参数。  |

#### Returns

`string`

---

### url \{#url\}

```ts
protected readonly url: Signal<string>;
```

Defined in: [rx-admin-angular/src/layout/header-menu.component.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header-menu.component.ts#L24)

## Methods

### go() \{#go\}

```ts
protected go(event, node): void;
```

Defined in: [rx-admin-angular/src/layout/header-menu.component.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header-menu.component.ts#L31)

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `event`   | `MouseEvent` |
| `node`    | `Node`       |

#### Returns

`void`
