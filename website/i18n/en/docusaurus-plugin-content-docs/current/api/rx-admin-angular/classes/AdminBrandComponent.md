# AdminBrandComponent

Defined in: [rx-admin-angular/src/layout/brand.component.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/brand.component.ts#L30)

品牌区：Logo 图片、图标与应用名，点击回首页。偏好关闭 Logo 时不渲染。
没有 Logo 图片时显示 `icon` 模板（`AdminLayoutComponent` 把 `[brandIcon]` 插槽转交到这里）。

## Constructors

### Constructor

```ts
new AdminBrandComponent(): AdminBrandComponent;
```

#### Returns

`AdminBrandComponent`

## Properties

### brandTitle \{#brandtitle\}

```ts
protected readonly brandTitle: Signal<string>;
```

Defined in: [rx-admin-angular/src/layout/brand.component.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/brand.component.ts#L35)

---

### icon \{#icon\}

```ts
readonly icon: InputSignal<TemplateRef<unknown> | undefined>;
```

Defined in: [rx-admin-angular/src/layout/brand.component.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/brand.component.ts#L41)

没有 Logo 图片时显示的图标模板。

---

### logo \{#logo\}

```ts
protected readonly logo: Signal<{
  enable: boolean;
  showText: boolean;
  source: string;
}>;
```

Defined in: [rx-admin-angular/src/layout/brand.component.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/brand.component.ts#L33)

---

### prefs \{#prefs\}

```ts
protected readonly prefs: Signal<AdminPreferences>;
```

Defined in: [rx-admin-angular/src/layout/brand.component.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/brand.component.ts#L32)

---

### revision \{#revision\}

```ts
protected readonly revision: Signal<number>;
```

Defined in: [rx-admin-angular/src/layout/brand.component.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/brand.component.ts#L34)

---

### shell \{#shell\}

```ts
protected readonly shell: AdminShell<LucideIconInput>;
```

Defined in: [rx-admin-angular/src/layout/brand.component.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/brand.component.ts#L31)

## Methods

### go() \{#go\}

```ts
protected go(event): void;
```

Defined in: [rx-admin-angular/src/layout/brand.component.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/brand.component.ts#L43)

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `event`   | `MouseEvent` |

#### Returns

`void`
