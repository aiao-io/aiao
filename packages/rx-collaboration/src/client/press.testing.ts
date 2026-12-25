/**
 * 照浏览器处理鼠标的规则按下 `testid` 那个元素（pointerdown、mousedown），返回松开它的函数：松开（pointerup、mouseup）落在那时同一标识的元素上。click 只派给按下与松开
 * 的元素共同的祖先；按下的元素已被换掉、不在文档里时，按钮收不到 click。
 *
 * @param q - 取当前文档里的元素
 * @param testid - 按哪一个（`q` 认得的标识）
 * @returns 松开
 */
export function pressDown(q: (testid: string) => HTMLElement | null | undefined, testid: string): () => void {
  const find = () => {
    const node = q(testid);
    if (!node) throw new Error(`没有 ${testid}`);
    return node;
  };
  const pressed = find();
  const view = pressed.ownerDocument.defaultView;
  if (!view) throw new Error('元素不在窗口里');
  pressed.dispatchEvent(new view.PointerEvent('pointerdown', { bubbles: true }));
  pressed.dispatchEvent(new view.MouseEvent('mousedown', { bubbles: true }));
  return () => {
    const released = find();
    released.dispatchEvent(new view.PointerEvent('pointerup', { bubbles: true }));
    released.dispatchEvent(new view.MouseEvent('mouseup', { bubbles: true }));
    if (!pressed.isConnected) return;
    let common: HTMLElement | null = pressed;
    while (common && !common.contains(released)) common = common.parentElement;
    common?.click();
  };
}

/**
 * 按一下 `testid` 那个元素（{@link pressDown}），松开之前先执行 `between`（这期间到来的发布）。
 *
 * @param q - 取当前文档里的元素
 * @param testid - 按哪一个（`q` 认得的标识）
 * @param between - 按下与松开之间发生的事
 */
export function press(
  q: (testid: string) => HTMLElement | null | undefined,
  testid: string,
  between: () => void
): void {
  const release = pressDown(q, testid);
  between();
  release();
}
