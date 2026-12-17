# TreeItemDirective

Defined in: [rx-model-vue/src/query-builder/tree-select/tree-item-directive.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/tree-select/tree-item-directive.ts#L9)

树节点高亮指令（Angular 侧 CDK `TreeItemDirective` / React 侧同名类的 Vue 等价物）。

## Remarks

Vue 树形选择的激活态由组件内部索引管理（TreeKeyManager 由
`ActiveDescendantKeyManager` 替代而来），本类保留公开 API 面的对称性；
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

Defined in: [rx-model-vue/src/query-builder/tree-select/tree-item-directive.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/tree-select/tree-item-directive.ts#L13)

当前节点是否处于激活（高亮）状态。

##### Returns

`boolean`

## Methods

### setActiveStyles() \{#setactivestyles\}

```ts
setActiveStyles(): void;
```

Defined in: [rx-model-vue/src/query-builder/tree-select/tree-item-directive.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/tree-select/tree-item-directive.ts#L18)

设置激活样式（键盘导航命中时）。

#### Returns

`void`

---

### setInactiveStyles() \{#setinactivestyles\}

```ts
setInactiveStyles(): void;
```

Defined in: [rx-model-vue/src/query-builder/tree-select/tree-item-directive.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/tree-select/tree-item-directive.ts#L23)

清除激活样式。

#### Returns

`void`
