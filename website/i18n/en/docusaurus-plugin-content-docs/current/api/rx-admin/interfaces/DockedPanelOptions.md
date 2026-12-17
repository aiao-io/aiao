# DockedPanelOptions

Defined in: [rx-admin/src/layout/docked-panel.ts:2](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/docked-panel.ts#L2)

[bindDockedPanel](/api/rx-admin/functions/bindDockedPanel.md) 的选项。

## Properties

### focusTarget \{#focustarget\}

```ts
readonly focusTarget: HTMLElement;
```

Defined in: [rx-admin/src/layout/docked-panel.ts:4](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/docked-panel.ts#L4)

面板里接收焦点的元素（通常是带 `tabindex="-1"` 的标题）。

---

### onEscape \{#onescape\}

```ts
readonly onEscape: () => void;
```

Defined in: [rx-admin/src/layout/docked-panel.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/docked-panel.ts#L6)

焦点在面板里（或焦点已丢失）按下 Esc 时调用，由它关闭面板。

#### Returns

`void`
