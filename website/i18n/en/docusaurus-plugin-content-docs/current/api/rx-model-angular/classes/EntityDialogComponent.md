# EntityDialogComponent

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L29)

对话框外壳组件（CDK Dialog 内使用）：支持拖拽（CdkDrag）、8 向缩放与全屏切换。

## Implements

- `AfterViewInit`

## Constructors

### Constructor

```ts
new EntityDialogComponent(): EntityDialogComponent;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L56)

#### Returns

`EntityDialogComponent`

## Properties

### closeRequested \{#closerequested\}

```ts
readonly closeRequested: OutputEmitterRef<void>;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L44)

---

### isFullscreen \{#isfullscreen\}

```ts
readonly isFullscreen: WritableSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L46)

---

### isInDialog \{#isindialog\}

```ts
readonly isInDialog: boolean;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L47)

---

### title \{#title\}

```ts
readonly title: InputSignal<string>;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L43)

---

### titleId \{#titleid\}

```ts
protected readonly titleId: string | null;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L41)

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L52)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L49)

##### Returns

(`key`, `params?`) => `string`

## Methods

### close() \{#close\}

```ts
close(): void;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L72)

#### Returns

`void`

---

### ngAfterViewInit() \{#ngafterviewinit\}

```ts
ngAfterViewInit(): void;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L67)

A callback method that is invoked immediately after
Angular has completed initialization of a component's view.
It is invoked only once when the view is instantiated.

#### Returns

`void`

#### Implementation of

`AfterViewInit.ngAfterViewInit`

---

### startResize() \{#startresize\}

```ts
startResize(e, dir): void;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L110)

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `e`       | `MouseEvent` |
| `dir`     | `string`     |

#### Returns

`void`

---

### toggleFullscreen() \{#togglefullscreen\}

```ts
toggleFullscreen(): void;
```

Defined in: [rx-model-angular/src/entity-dialog/entity-dialog.component.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-dialog/entity-dialog.component.ts#L77)

#### Returns

`void`
