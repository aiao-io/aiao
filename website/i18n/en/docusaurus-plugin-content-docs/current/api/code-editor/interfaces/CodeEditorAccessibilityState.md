# CodeEditorAccessibilityState

Defined in: [code-editor/src/accessibility.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/accessibility.ts#L25)

计算内部 textbox 无障碍属性的输入。

字段刻意都可选：三端的 input / prop 默认值不同（Angular 的 `input<string>('')`、
React / Vue 的 `undefined`），在这里统一按「空即未设置」处理。

## Properties

### describedBy? \{#describedby\}

```ts
readonly describedBy?: string;
```

Defined in: [code-editor/src/accessibility.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/accessibility.ts#L27)

描述性文本元素的 id，映射到 `aria-describedby`。

---

### disabled? \{#disabled\}

```ts
readonly disabled?: boolean;
```

Defined in: [code-editor/src/accessibility.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/accessibility.ts#L29)

编辑器当前是否处于**有效禁用**状态（`disabled` 与表单禁用汇合后的结果）。

---

### label? \{#label\}

```ts
readonly label?: string;
```

Defined in: [code-editor/src/accessibility.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/accessibility.ts#L31)

可访问名称，映射到 `aria-label`。

---

### labelledBy? \{#labelledby\}

```ts
readonly labelledBy?: string;
```

Defined in: [code-editor/src/accessibility.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor/src/accessibility.ts#L33)

承担标签的元素 id，映射到 `aria-labelledby`。
