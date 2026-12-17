# TreeItemDirective

Defined in: [rx-model-react/src/query-builder/tree-select/tree-select.tsx:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/tree-select/tree-select.tsx#L36)

树节点高亮指令（Angular 侧 `TreeItemDirective` 的 React 等价物）。

## Remarks

树组件使用独立的焦点管理，本类保留供自定义主题使用；
自定义主题需要按 `Highlightable` 约定与树节点交互时使用。

## Constructors

### Constructor

```ts
new TreeItemDirective(): TreeItemDirective;
```

#### Returns

`TreeItemDirective`

## Accessors

### isActive \{#isactive\}

#### Get Signature

```ts
get isActive(): boolean;
```

Defined in: [rx-model-react/src/query-builder/tree-select/tree-select.tsx:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/tree-select/tree-select.tsx#L40)

当前节点是否处于激活（高亮）状态。

##### Returns

`boolean`

## Methods

### setActiveStyles() \{#setactivestyles\}

```ts
setActiveStyles(): void;
```

Defined in: [rx-model-react/src/query-builder/tree-select/tree-select.tsx:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/tree-select/tree-select.tsx#L45)

设置激活样式（键盘导航命中时）。

#### Returns

`void`

---

### setInactiveStyles() \{#setinactivestyles\}

```ts
setInactiveStyles(): void;
```

Defined in: [rx-model-react/src/query-builder/tree-select/tree-select.tsx:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/tree-select/tree-select.tsx#L50)

清除激活样式。

#### Returns

`void`
