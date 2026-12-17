# AdminFooterComponent

Defined in: [rx-admin-angular/src/layout/footer.component.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/footer.component.ts#L13)

页脚：版权信息与备案号。布局不显示页脚时不渲染。

## Constructors

### Constructor

```ts
new AdminFooterComponent(): AdminFooterComponent;
```

#### Returns

`AdminFooterComponent`

## Properties

### copyright \{#copyright\}

```ts
protected readonly copyright: Signal<{
  companyName: string;
  companySiteLink: string;
  date: string;
  enable: boolean;
  icp: string;
  icpLink: string;
}>;
```

Defined in: [rx-admin-angular/src/layout/footer.component.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/footer.component.ts#L19)

---

### copyrightText \{#copyrighttext\}

```ts
protected readonly copyrightText: Signal<string>;
```

Defined in: [rx-admin-angular/src/layout/footer.component.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/footer.component.ts#L20)

---

### icpHref \{#icphref\}

```ts
protected readonly icpHref: Signal<string | undefined>;
```

Defined in: [rx-admin-angular/src/layout/footer.component.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/footer.component.ts#L24)

---

### layout \{#layout\}

```ts
protected readonly layout: Signal<LayoutState>;
```

Defined in: [rx-admin-angular/src/layout/footer.component.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/footer.component.ts#L17)

---

### prefs \{#prefs\}

```ts
protected readonly prefs: Signal<AdminPreferences>;
```

Defined in: [rx-admin-angular/src/layout/footer.component.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/footer.component.ts#L18)

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string;
```

Defined in: [rx-admin-angular/src/layout/footer.component.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/footer.component.ts#L16)

翻译外壳文案。

#### Parameters

| Parameter | Type                                | Description |
| --------- | ----------------------------------- | ----------- |
| `key`     | `string`                            | 文案键。    |
| `params?` | `Record`&lt;`string`, `unknown`&gt; | ICU 参数。  |

#### Returns

`string`
