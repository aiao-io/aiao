import type { Window } from 'happy-dom';
import { vi } from 'vitest';

/** ui-sdk 元素构造与运行要用到的 DOM 全局：node 环境里没有，从用例的窗口里取。 */
const DOM_GLOBALS = [
  'window',
  'document',
  'customElements',
  'HTMLElement',
  'HTMLAnchorElement',
  'HTMLButtonElement',
  'HTMLDialogElement',
  'HTMLFieldSetElement',
  'HTMLFormElement',
  'HTMLInputElement',
  'HTMLSelectElement',
  'HTMLSlotElement',
  'HTMLTextAreaElement',
  'Node',
  'Element',
  'ShadowRoot',
  'DocumentFragment',
  'Event',
  'CustomEvent',
  'KeyboardEvent',
  'MouseEvent',
  'PointerEvent',
  'FocusEvent',
  'InputEvent',
  'MutationObserver',
  'ResizeObserver',
  'requestAnimationFrame',
  'cancelAnimationFrame'
] as const;

/**
 * 让 happy-dom 没有 `ElementInternals`：补 ui-sdk 的可参与表单的元素构造时要用的成员，元素才能构造并工作。
 *
 * @param window - 用例的窗口
 */
function shimElementInternals(window: Window): void {
  Object.defineProperty(window.HTMLElement.prototype, 'attachInternals', {
    configurable: true,
    value: (): Partial<ElementInternals> => ({
      form: null,
      labels: [] as unknown as NodeList,
      validity: { valid: true } as ValidityState,
      validationMessage: '',
      willValidate: false,
      setFormValue: () => undefined,
      setValidity: () => undefined,
      checkValidity: () => true,
      reportValidity: () => true
    })
  });
}

/** 最近一次装了 ui-sdk 元素的窗口，{@link disposeUiSdkDom} 收拾它。 */
let installed: Window | null = null;

/**
 * 用例结束时收拾 {@link installUiSdkDom} 装的窗口：把文档里的元素摘掉（元素断开后 ui-sdk 才停掉它的监听与定时任务），
 * 等它排下的 0 毫秒定时任务跑完，再中止窗口里剩下的异步任务。要 `await`，并在 `vi.unstubAllGlobals()` 之前调用，不然它们晚到的回调会在全局都撤掉之后才跑。
 *
 * @remarks
 * 中止只清得掉窗口自己的定时任务（`window.setTimeout`、`requestAnimationFrame`）。ui-sdk 用的是 Node 的 `setTimeout`，排得更久的任务
 * （例如下拉 300 毫秒后查自己有没有名称）照样会在全局撤掉之后跑；它们先查元素还连在文档上没有，所以必须先把元素摘掉。
 */
export async function disposeUiSdkDom(): Promise<void> {
  if (!installed) return;
  const window = installed;
  installed = null;
  window.document.body.replaceChildren();
  // 对话框、弹层关闭后 ui-sdk 还排着 0 毫秒的定时任务（还焦点）：等它们跑完再撤全局
  await new Promise(resolve => setTimeout(resolve, 0));
  await window.happyDOM.abort();
}

/**
 * 在用例新建的 happy-dom 窗口里装好 ui-sdk 的自定义元素。
 *
 * 元素的登记记在 ui-sdk 的模块里，同一个模块实例只会往第一个窗口登记。这里把窗口的 DOM 全局换上、重置模块缓存，
 * 再重新加载登记模块，每个新窗口都有自己的一套元素。要在 `beforeEach` 里 `await`，并在 `afterEach` 里先
 * {@link disposeUiSdkDom} 再 `vi.unstubAllGlobals()`。
 *
 * @param window - 用例新建的窗口
 */
export async function installUiSdkDom(window: Window): Promise<void> {
  installed = window;
  const source = window as unknown as Record<string, unknown>;
  for (const name of DOM_GLOBALS) {
    const value = name === 'window' ? window : source[name];
    if (value !== undefined) vi.stubGlobal(name, value);
  }
  vi.stubGlobal('getComputedStyle', window.getComputedStyle.bind(window));
  vi.stubGlobal(
    'CSS',
    (window as unknown as { CSS?: unknown }).CSS ?? { escape: (value: string) => value, supports: () => false }
  );
  shimElementInternals(window);
  vi.resetModules();
  await import('./ui-sdk-elements.js');
}

/** 下拉里的一个选项，与原生 `select.options` 的常用成员同形。 */
export interface SelectOptionView {
  value: string;
  textContent: string;
  disabled: boolean;
}

/**
 * 读出 ui-sdk 下拉（`ui-select`）的选项；下拉收起时选项在元素里。
 *
 * @param control - `ui-select` 根元素
 * @returns 选项
 */
export function selectOptions(control: Element): SelectOptionView[] {
  return [...control.querySelectorAll('ui-select-item')].map(item => ({
    value: item.getAttribute('value') ?? '',
    textContent: item.textContent ?? '',
    disabled: item.hasAttribute('disabled')
  }));
}

/**
 * 像原生 `select` 的用例那样直接改值并派发 `input`、`change`；不经弹层。经弹层的真实操作由 `elements.spec.ts` 覆盖。
 *
 * @param control - `ui-select` 根元素
 * @param value - 要选的选项值
 */
export function setSelectValue(control: Element, value: string): void {
  (control as Element & { value: string }).value = value;
  control.dispatchEvent(new Event('input', { bubbles: true }));
  control.dispatchEvent(new Event('change', { bubbles: true }));
}

/**
 * 在对话框里按 Esc（和用户一样走 ui-sdk 的关闭流程）：先派发可拦下的 `cancel`，没人拦才关闭并移除；等它跑完再返回。
 *
 * @param dialog - `modal()` 返回的对话框元素
 */
export async function pressEscape(dialog: Element): Promise<void> {
  const content = dialog.querySelector('ui-dialog-content') ?? dialog;
  // 打开是异步的：内容显示出来（去掉 hidden）之后 Esc 才会被对话框收到
  await vi.waitFor(() => {
    if (content.hasAttribute('hidden')) throw new Error('对话框还没打开');
  });
  content.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 0));
}

/**
 * 在 `root` 里取用例要操作的元素；找不到时抛错，用例在这一步失败并写明选择器（代替非空断言）。
 *
 * @param root - 查找范围
 * @param selector - CSS 选择器
 * @returns 第一个匹配的元素
 */
export function queryRequired<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error(`找不到元素：${selector}`);
  return node;
}
