/**
 * 表单字段的焦点：判断离开字段、按字段名定位控件、判断提交期间焦点有没有被移走。
 *
 * @remarks
 * 三端 `EntityForm` 与 `EntityDetail` 只负责接上和清理，判断都在这里。本模块读 DOM，从 `@aiao/rx-model` 导出，不进 headless 入口。
 * 字段以表单里的 `data-field` 属性为界，控件与它的弹层以 `aria-controls` 关联。
 * @module entity-form/form-focus
 */

/** 可用键盘到达的控件；排除组件库为提交表单而放的隐藏输入框 */
const REACHABLE = ':not([disabled]):not([type="hidden"]):not([aria-hidden="true"]):not([tabindex="-1"])';
/** 直接填写的控件，优先于同一字段里的步进、色板、日历等按钮 */
const INPUTS = ['input', 'textarea', 'select', '[role="spinbutton"]'].map(control => control + REACHABLE).join(',');
const CONTROLS = ['button', '[tabindex]'].map(control => control + REACHABLE).join(',');

const fieldOf = (root: HTMLElement, node: Element): HTMLElement | null => {
  const field = node.closest<HTMLElement>('[data-field]');
  return field && root.contains(field) ? field : null;
};

/** 焦点在这个字段某个控件的弹层里。触发器可能指向弹层本身，也可能指向弹层里的列表 */
const inOwnPopup = (field: HTMLElement, node: Element): boolean =>
  [...field.querySelectorAll('[aria-controls]')]
    .flatMap(trigger => trigger.getAttribute('aria-controls')!.split(/\s+/))
    .map(id => field.ownerDocument.getElementById(id))
    .some(popup => popup !== null && (popup.contains(node) || node.contains(popup)));

/**
 * 判断用户离开了表单的哪个字段。
 *
 * @param formRoot - 表单元素，字段是它里面带 `data-field` 的元素
 * @param onLeave - 焦点离开一个字段时调用，参数是字段名
 * @returns 清理函数
 *
 * @remarks
 * - 在同一字段的控件之间移动、移进该控件自己的弹层、切到别的窗口，都不算离开。
 * - 弹层收起后焦点不在字段里，补算一次离开。
 * - 由按下指针引起的离开，等这次点击结束再报：揭示错误会撑开布局，提前报会让点击落不到原来的按钮上。
 *
 * @example
 * ```ts
 * const stop = trackFieldBlur(formElement, field => form.touchField(field));
 * // 组件卸载时
 * stop();
 * ```
 */
export function trackFieldBlur(formRoot: HTMLElement, onLeave: (field: string) => void): () => void {
  const page = formRoot.ownerDocument;
  let current: HTMLElement | null = null;
  let pressed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const owner = (): HTMLElement | null => {
    const active = page.activeElement;
    // 没有元素持有焦点：弹层还开着就仍算在字段里，等它收起时再判断
    if (!active || active === page.body) return current?.querySelector('[aria-expanded="true"]') ? current : null;
    return fieldOf(formRoot, active) ?? (current && inOwnPopup(current, active) ? current : null);
  };
  const settle = (): void => {
    timer = undefined;
    if (pressed) return;
    const left = current;
    current = owner();
    if (left && left !== current) onLeave(left.dataset['field']!);
  };
  /** 推迟到宏任务：弹层归还焦点、点击事件都已处理完 */
  const schedule = (): void => {
    timer ??= setTimeout(settle, 0);
  };
  const onFocusIn = (event: FocusEvent): void => {
    current ??= fieldOf(formRoot, event.target as Element);
    schedule();
  };
  const onPress = (): void => {
    pressed = true;
  };
  const onRelease = (): void => {
    pressed = false;
    schedule();
  };

  const focused = page.activeElement;
  if (focused) current = fieldOf(formRoot, focused);
  page.addEventListener('focusin', onFocusIn, true);
  page.addEventListener('focusout', schedule, true);
  page.addEventListener('pointerdown', onPress, true);
  page.addEventListener('pointerup', onRelease, true);
  page.addEventListener('pointercancel', onRelease, true);
  // macOS 的右键菜单一弹出就接管指针，不再有 pointerup
  page.addEventListener('contextmenu', onRelease, true);
  // 弹层卸载时带走焦点不会发 focusout，只能从触发器的状态看出来
  const popups = new MutationObserver(schedule);
  popups.observe(formRoot, { subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'aria-controls'] });

  return () => {
    clearTimeout(timer);
    popups.disconnect();
    page.removeEventListener('focusin', onFocusIn, true);
    page.removeEventListener('focusout', schedule, true);
    page.removeEventListener('pointerdown', onPress, true);
    page.removeEventListener('pointerup', onRelease, true);
    page.removeEventListener('pointercancel', onRelease, true);
    page.removeEventListener('contextmenu', onRelease, true);
  };
}

/** 面板显示后再执行；已经显示则立即执行 */
const whenShown = (root: HTMLElement, run: () => void): void => {
  const panel = root.closest('[hidden]');
  if (!panel) {
    run();
    return;
  }
  const observer = new MutationObserver(() => {
    if (panel.hasAttribute('hidden')) return;
    observer.disconnect();
    whenShown(root, run);
  });
  observer.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
};

/**
 * 滚动到字段并聚焦它的控件。
 *
 * @param root - 表单元素；只在它里面找，页面别处（如写入冲突区）的同名字段不受影响
 * @param field - 字段名
 *
 * @remarks
 * 表单所在的页签面板还隐藏着时，等它显示再执行。一个字段有几个控件时聚焦直接填写的那个，而不是步进、色板或日历按钮。
 * 表单里没有渲染这个字段时什么都不做。
 *
 * @example
 * ```ts
 * form.subscribe((_snapshot, event) => {
 *   if (event.type === 'focusRequested') focusFormField(formElement, event.field);
 * });
 * ```
 */
export function focusFormField(root: HTMLElement, field: string): void {
  whenShown(root, () => {
    const container = [...root.querySelectorAll<HTMLElement>('[data-field]')].find(
      element => element.dataset['field'] === field
    );
    const control = container?.querySelector<HTMLElement>(INPUTS) ?? container?.querySelector<HTMLElement>(CONTROLS);
    if (!container || !control) return;
    control.focus({ preventScroll: true });
    container.scrollIntoView({ block: 'nearest' });
  });
}

/**
 * 记下提交那一刻的焦点，供保存失败后判断用户有没有移走它。
 *
 * @returns 查询函数：焦点现在落在另一个元素上时返回 `true`；没有元素持有焦点（如按钮在保存期间禁用）不算移走
 *
 * @example
 * ```ts
 * const moved = trackSubmitFocus();
 * await save();
 * if (!moved()) detail.focusIssues();
 * ```
 */
export function trackSubmitFocus(): () => boolean {
  const start = document.activeElement;
  return () => {
    const active = document.activeElement;
    return active !== null && active !== document.body && active !== start;
  };
}
