# bindDockedPanel()

```ts
function bindDockedPanel(panel, options): () => void;
```

Defined in: [rx-admin/src/layout/docked-panel.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/docked-panel.ts#L26)

停靠面板的焦点与键盘：打开时把焦点移进面板，关闭时还给打开前聚焦的元素；焦点在面板里按 Esc 关闭。

## Parameters

| Parameter | Type                                                                   | Description                   |
| --------- | ---------------------------------------------------------------------- | ----------------------------- |
| `panel`   | `HTMLElement`                                                          | 面板元素。                    |
| `options` | [`DockedPanelOptions`](/api/rx-admin/interfaces/DockedPanelOptions.md) | 接收焦点的元素与 Esc 的处理。 |

## Returns

解除函数：关闭面板时调用，移除 Esc 监听并在需要时还焦点。

() => `void`

## Remarks

停靠的偏好面板是非模态的（不抢占页面、没有焦点陷阱），浏览器既不替它管理焦点，也不替它处理 Esc；
模态抽屉（ui-sdk）替模态面板做的这几件事，这里给非模态面板补上，键盘与读屏用户才不会在打开面板后仍停在顶栏的按钮上，关闭后也不会掉回页面开头。

- **Esc**：只在焦点位于面板里、或焦点已经丢失（落回 `body`，比如面板里刚被点击的控件随重排消失）时响应；
  焦点在页面别处（另一个输入框、命令面板、顶栏按钮）时那个 Esc 属于它们，不关面板。已被控件处理（`defaultPrevented`）的 Esc、
  输入法组字过程中用来取消组字的 Esc（`isComposing`）同样忽略。
  监听挂在文档上，面板里的焦点丢了也能用键盘关掉，与模态抽屉「任何时候 Esc 都能关」的体验一致。
- **还焦点**：解除时只在焦点还留在面板里、或面板已被移除（焦点落回 `body`）才还给打开前聚焦的元素；
  用户已经把焦点移到页面别处时不去抢。
