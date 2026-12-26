import type { UiDialogElement } from '@ui-sdk/web/dialog';
import type { UiSelectElement } from '@ui-sdk/web/select';
import { createToaster } from '@ui-sdk/web/toast';
import { makeFloating } from './floating-dialog.js';
import { icon, type IconName } from './icons.js';
import { tx } from './translate.js';
import './ui-sdk-elements.js';

/**
 * 创建元素并写入文本：产品文案经词条表翻译，`literal` 为 true 时原样显示（用户数据一律原样）。
 * `td` 与 `option` 总是原样显示，调用方需要时自己先经 `tx` 翻译。
 */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = '',
  className = '',
  literal = false
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = literal || tag === 'td' || tag === 'option' ? text : tx(text);
  node.className = className;
  return node;
}

/**
 * 链接上的普通点击（左键、没有按修饰键）：拦下浏览器的跳转，交给页面内导航；按着修饰键（新窗口、新标签页打开）时照浏览器的做法。
 *
 * @returns 是普通点击、已拦下
 */
export function plainClick(event: MouseEvent): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  event.preventDefault();
  return true;
}

/**
 * 容器里现有的子元素是否就是这些元素、顺序也相同。相同就不必摘下再插回：摘下再插回会让其中带焦点的元素丢掉焦点
 * （输入框每输入一个字重绘一次时，焦点、光标与输入法的组字都会断）。
 *
 * @param parent - 容器
 * @param nodes - 要放进容器的元素
 * @returns 是否已经一致
 */
export function sameChildren(parent: HTMLElement, nodes: readonly HTMLElement[]): boolean {
  return parent.children.length === nodes.length && nodes.every((node, index) => parent.children[index] === node);
}

/**
 * 让容器的子元素依次是这些元素，留下来的元素不离开文档：先摘掉不再需要的，再按顺序补上缺的。槽位的先后固定时（同步部件），留下来的
 * 元素一个也不会被摘下再插回——摘下再插回同样会丢焦点，也会吞掉按下与松开之间的那次点击。
 *
 * @param parent - 容器
 * @param nodes - 容器此刻应有的子元素，按先后
 */
export function keepChildren(parent: Element, nodes: readonly Element[]): void {
  for (const child of [...parent.children]) if (!nodes.includes(child)) child.remove();
  nodes.forEach((node, index) => {
    const at = parent.children.item(index);
    if (at !== node) parent.insertBefore(node, at);
  });
}

/**
 * 把新建的元素的样子搬到常驻的元素上：属性照它增删改，`children` 时子节点也换成它的（内容相同时不动）。常驻元素留在文档里，
 * 监听器不变。同步部件随内核的每次发布重绘：按下与松开之间把按钮换成新的，浏览器不把这次点击派给按钮（usage.spec.ts react-en 的现场），
 * 所以按钮只建一次，之后每次重绘照新建的样子就地更新。
 *
 * @param target - 常驻的元素
 * @param source - 照当前现场新建的元素（不进文档，用完即弃）
 * @param children - 是否连子节点一起搬；容器类元素自己管子元素时传 false
 */
export function adopt(target: Element, source: Element, children = true): void {
  for (const name of target.getAttributeNames()) if (!source.hasAttribute(name)) target.removeAttribute(name);
  for (const { name, value } of Array.from(source.attributes))
    if (target.getAttribute(name) !== value) target.setAttribute(name, value);
  if (children && target.innerHTML !== source.innerHTML) target.replaceChildren(...source.childNodes);
}

/**
 * 常驻的按钮：只建一次、只挂一次监听器，样子每次重绘照新建的搬上来（{@link adopt}）。监听器读点击那一刻的现场，不读建它时的。
 *
 * @param onClick - 点击时执行
 * @returns 还没有样子的按钮
 */
export function steadyButton(onClick: () => void): HTMLButtonElement {
  const node = document.createElement('button');
  node.addEventListener('click', onClick);
  return node;
}

/** 只为取样子而新建的按钮（不进文档）上的动作：点击由常驻按钮（{@link steadyButton}）上的监听器处理。 */
export const faceOnly = (): void => undefined;

/**
 * 用户录入的内容（分支名、标题、说明、评论、记录值）：原样显示，不经词条表，带 `data-user-content`——停用词走查跳过它（ADMIN-US-228）。
 *
 * @param tag - 标签
 * @param text - 用户录入的文字
 * @param className - 样式
 * @returns 元素
 */
export function userElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text: string,
  className = ''
): HTMLElementTagNameMap[K] {
  const node = element(tag, text, className, true);
  node.dataset['userContent'] = 'true';
  return node;
}

/**
 * 产品文案里嵌着用户内容（如「分支：{v0}」）：模板经词条翻译，`key` 处是 {@link userElement}，其余参数照常替换。
 * 几个参数都是用户内容（邮箱、阶段名）时 `key` 传数组；同一参数在模板里出现几次都替换。
 *
 * @param template - 词条里的中文原文
 * @param values - 模板参数
 * @param key - 哪个（或哪几个）参数是用户内容
 * @param className - 外层样式
 * @returns 行内元素
 */
export function withUserContent(
  template: string,
  values: Readonly<Record<string, unknown>>,
  key: string | readonly string[],
  className = ''
): HTMLSpanElement {
  const keys = typeof key === 'string' ? [key] : key;
  return withParts(
    template,
    values,
    Object.fromEntries(keys.map(name => [name, userElement('span', String(values[name]))])),
    className
  );
}

/**
 * 产品文案里嵌着现成的节点（如「评论 {v0}」里的「记录显示名 · 字段标签」，其中记录显示名是用户内容）：模板经词条翻译，`parts` 里的参数换成
 * 对应的节点（同一参数出现几次就克隆几份），其余参数照常替换。
 *
 * @param template - 词条里的中文原文
 * @param values - 照常替换的模板参数
 * @param parts - 换成节点的参数
 * @param className - 外层样式
 * @returns 行内元素
 */
export function withParts(
  template: string,
  values: Readonly<Record<string, unknown>>,
  parts: Readonly<Record<string, Node>>,
  className = ''
): HTMLSpanElement {
  const marker = '\u0000';
  const marked = Object.fromEntries(Object.keys(parts).map(name => [name, `${marker}${name}${marker}`]));
  const node = element('span', '', className, true);
  const used = new Set<string>();
  // 按标记切开：偶数位是产品文案，奇数位是节点参数名
  tx(template, { ...values, ...marked })
    .split(marker)
    .forEach((part, index) => {
      if (index % 2 === 0) return node.append(part);
      node.append(used.has(part) ? parts[part]!.cloneNode(true) : parts[part]!);
      used.add(part);
    });
  return node;
}

/** 按钮的外观：主操作、默认、幽灵（次要或图标）、成功、警告、危险。语义色一律用实心底色配对应的前景色，保证文字对比度。 */
export type ButtonTone = 'primary' | 'default' | 'ghost' | 'success' | 'warning' | 'danger';
const buttonTones: Record<ButtonTone, string> = {
  primary: 'btn-primary',
  default: '',
  ghost: 'btn-ghost',
  success: 'btn-success',
  warning: 'btn-warning',
  danger: 'btn-error'
};
const buttonSizes = { xs: 'btn-xs', sm: 'btn-sm text-sm', md: 'text-sm' } as const;

/** {@link button} 的可选外观。 */
export interface ButtonOptions {
  /** 外观，默认 `default`。 */
  tone?: ButtonTone;
  /** 文字前的图标。 */
  icon?: IconName;
  /** 只显示图标：文字改作可访问名称与悬停提示。 */
  iconOnly?: boolean;
  /** 尺寸，默认 `sm`。 */
  size?: keyof typeof buttonSizes;
  /** 追加的样式类。 */
  className?: string;
  /** 文字是用户数据（团队名、任务名等），原样显示，不经词条表。 */
  literal?: boolean;
  /** 测试标识（`data-testid`）：功能权限表登记的入口带它（ADMIN-US-242）。 */
  testid?: string;
}

/**
 * 按钮：点击后执行动作，执行期间禁用并显示加载标记，结束后恢复成 `disabled` 给定的状态。
 * @param text 文字（产品文案经词条表翻译，`options.literal` 时原样）。
 * @param action 点击时执行的动作。
 * @param disabled 是否不可用。
 * @param options 外观。
 */
export function button(
  text: string,
  action: () => void | Promise<unknown>,
  disabled = false,
  options: ButtonOptions = {}
): HTMLButtonElement {
  const { tone = 'default', size = 'sm', iconOnly = false } = options;
  const classes = ['btn gap-1.5 font-medium', buttonSizes[size], buttonTones[tone], iconOnly ? 'btn-square' : ''];
  const node = element('button', '', [...classes, options.className ?? ''].filter(Boolean).join(' '));
  const label = options.literal ? text : tx(text);
  node.type = 'button';
  node.disabled = disabled;
  if (options.testid) node.dataset['testid'] = options.testid;
  if (options.icon) node.append(icon(options.icon, size === 'xs' ? 'size-3.5' : 'size-4'));
  if (iconOnly) {
    node.setAttribute('aria-label', label);
    node.title = label;
  } else node.append(document.createTextNode(label));
  node.addEventListener('click', async () => {
    const spinner = element('span', '', 'loading loading-spinner loading-xs');
    node.disabled = true;
    node.prepend(spinner);
    try {
      await action();
    } finally {
      spinner.remove();
      node.disabled = disabled;
    }
  });
  return node;
}

/** 创建 ui-sdk 的自定义元素（或它包着的原生元素）并写上样式类。 */
function uiPart<K extends keyof HTMLElementTagNameMap>(tag: K, className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

/** 输入类控件的可选项。 */
export interface FieldOptions {
  /** 占位提示（产品文案）。 */
  placeholder?: string;
  /** 输入框下方的说明（产品文案）。 */
  hint?: string;
  /** 尺寸：`sm` 用于面板里的紧凑表单（默认），`md` 用于登录与对话框。 */
  size?: 'sm' | 'md';
}
const controlSizes = { sm: 'input-sm text-sm', md: '' } as const;

/** 提示文字：经 ui-sdk 的字段与控件关联（`aria-describedby`），读屏读完控件名称之后读出。 */
function fieldDescription(hint: string): HTMLElement {
  const node = uiPart('ui-field-description', 'text-xs text-base-content/70');
  node.textContent = tx(hint);
  return node;
}

/** 标签 + 输入框（ui-sdk 字段：标签、提示与控件互相关联）。`aria-label` 与标签一致，重绘后据此把焦点还给同名输入框；`data-form-key` 供表单草稿在重绘之间保留输入。 */
export function input(label: string, value = '', type = 'text', options: FieldOptions = {}) {
  const wrapper = fieldWrapper(label);
  const control = element('input', '', `input w-full ${controlSizes[options.size ?? 'sm']}`);
  control.type = type;
  control.value = value;
  if (options.placeholder) control.placeholder = tx(options.placeholder);
  control.dataset['formKey'] = label;
  control.setAttribute('aria-label', tx(label));
  const host = uiPart('ui-input', 'contents');
  host.append(control);
  wrapper.append(host);
  if (options.hint) wrapper.append(fieldDescription(options.hint));
  return { wrapper, control };
}

/** 标签 + 多行文本框（评论、回复），其余约定同 {@link input}。 */
export function textarea(label: string, value = '', options: FieldOptions = {}) {
  const wrapper = fieldWrapper(label);
  const control = element('textarea', '', 'textarea textarea-sm min-h-16 w-full text-sm');
  control.value = value;
  control.rows = 2;
  if (options.placeholder) control.placeholder = tx(options.placeholder);
  control.dataset['formKey'] = label;
  control.setAttribute('aria-label', tx(label));
  const host = uiPart('ui-textarea', 'contents');
  host.append(control);
  wrapper.append(host);
  return { wrapper, control };
}

/** {@link select} 的一个选项。 */
export interface SelectChoice {
  value: string;
  label: string;
  /** 停用：仍列在下拉里、不能被选中。 */
  disabled?: boolean;
  /** 文字是用户内容：选项标 `data-user-content`。 */
  user?: boolean;
}

/** ui-sdk 下拉根元素；取值在这里都是字符串（选项的 `value`），没有选中项时为空串。 */
export type SelectControl = UiSelectElement & { value: string };

/** {@link select} 返回的字段。 */
export interface SelectField {
  /** 标签 + 下拉的容器，放进布局。 */
  wrapper: HTMLElement;
  /** 标签文字。 */
  caption: HTMLElement;
  /** ui-sdk 的下拉根元素：`value`、`disabled`、`change` / `input` 事件与 `data-form-key` 都在它上面。 */
  control: SelectControl;
  /** 触发按钮：键盘焦点与 `aria-describedby` 这类可访问性属性挂在这里。 */
  trigger: HTMLButtonElement;
}

/** {@link select} 的外观。 */
export interface SelectAppearance {
  /** 尺寸，同 {@link FieldOptions.size}，默认 `sm`。 */
  size?: 'sm' | 'md';
  /** `ghost` 是无边框的文字下拉（表头行右边的筛选），默认带边框。 */
  ghost?: boolean;
  /** 锁定：触发按钮仍可聚焦（调用方用 `aria-describedby` 写明原因），但弹层打不开、取值改不了。 */
  locked?: boolean;
}

const selectTriggerClass =
  'select w-full justify-between text-start data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60';
const selectContentClass =
  'bg-base-100 rounded-box border-base-300 z-50 max-h-72 min-w-(--anchor-width) overflow-y-auto border p-1 shadow-lg outline-none';
const selectItemClass =
  'rounded-field flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm outline-none select-none data-[highlighted]:bg-base-200 data-[selected]:bg-primary/15 data-[selected]:font-semibold data-[disabled]:cursor-default data-[disabled]:opacity-40';

/**
 * 标签 + 下拉选择（ui-sdk Select：键盘选择、输入首字母跳转、弹层定位与焦点归还都由它处理），其余约定同 {@link input}；
 * 选项的文字由调用方决定是否翻译。选项可以停用（`disabled`）：它仍列在下拉里、不能被选中，不可选的原因由调用方写进选项文字，
 * 不从下拉里移除。选项文字是用户内容（记录显示名、成员邮箱）时带 `user`，选项标 `data-user-content`。
 */
export function select(
  label: string,
  choices: SelectChoice[],
  value = '',
  appearance: SelectAppearance = {}
): SelectField {
  const { size = 'sm', ghost = false, locked = false } = appearance;
  const wrapper = element('div', '', 'flex min-w-0 flex-col gap-1.5 text-sm');
  const control = uiPart('ui-select', 'contents') as SelectControl;
  control.setAttribute('default-value', value);
  control.dataset['formKey'] = label;
  if (locked) {
    // 只读的下拉仍会弹出选项（只是选了不生效）；锁定的下拉连弹层也不开
    control.readOnly = true;
    control.addEventListener('openchange', event => event.preventDefault());
  }
  const caption = uiPart('ui-select-label', 'font-medium');
  caption.textContent = tx(label);
  const triggerHost = uiPart('ui-select-trigger', 'contents');
  const trigger = uiPart(
    'button',
    [
      selectTriggerClass,
      size === 'sm' ? 'select-sm text-sm' : '',
      ghost ? 'select-ghost w-auto max-w-44 font-medium' : ''
    ]
      .filter(Boolean)
      .join(' ')
  );
  trigger.append(uiPart('ui-select-value', 'truncate'));
  triggerHost.append(trigger);
  const content = uiPart('ui-select-content', selectContentClass);
  for (const choice of choices) {
    const item = uiPart('ui-select-item', selectItemClass);
    item.setAttribute('value', choice.value);
    item.textContent = choice.label;
    if (choice.disabled) item.setAttribute('disabled', '');
    if (choice.user) item.dataset['userContent'] = 'true';
    content.append(item);
  }
  control.append(caption, triggerHost, content);
  wrapper.append(control);
  return { wrapper, caption, control, trigger };
}

/**
 * 焦点落在 ui-sdk 下拉里（触发按钮，或展开时列表里的一项：真浏览器里列表留在下拉元素里）时，这个下拉触发按钮上的焦点键
 * （`data-focus-key`）。ui-sdk 给每个新建的下拉自动编号（`ui-sdk-select-N-*`），重绘之后按 id 找不回来，标签文字又随界面语言变，
 * 只能靠调用方挂在触发按钮上的稳定键（如成员页的 `member-role:<成员标识>`）把焦点交给新下拉的触发按钮。
 *
 * @param active - 有焦点的元素
 * @returns 焦点键；焦点不在下拉里、或下拉的触发按钮没有焦点键时为 undefined
 */
export function selectFocusKey(active: Element): string | undefined {
  const trigger = active.closest('ui-select')?.querySelector(':scope > ui-select-trigger > [data-focus-key]');
  return trigger instanceof HTMLElement ? trigger.dataset['focusKey'] : undefined;
}

/** ui-sdk 的复选框或开关；`checked` 是当前是否勾选，勾选变化后派发 `input` 与 `change`。 */
export type CheckControl = (HTMLElementTagNameMap['ui-checkbox'] | HTMLElementTagNameMap['ui-switch']) & {
  checked: boolean;
};

const focusRing = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary';
const switchClass = `inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full bg-base-300 p-0.5 transition-colors data-[checked]:bg-primary data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 ${focusRing}`;
const switchThumbClass =
  'block size-4 rounded-full bg-base-100 shadow transition-transform data-[checked]:translate-x-4';
const smallSwitchClass = switchClass.replace('h-5 w-9', 'h-4 w-7');
const smallSwitchThumbClass =
  'block size-3 rounded-full bg-base-100 shadow transition-transform data-[checked]:translate-x-3';
const checkboxClass = `inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded border border-base-content/60 bg-base-100 text-primary-content data-[checked]:border-primary data-[checked]:bg-primary data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 ${focusRing}`;

/**
 * ui-sdk 的复选框（默认）或开关，不带标签文字：调用方自己把它放进 label 或给它 `aria-label`。
 * 勾选状态在元素接入文档、ui-sdk 绑定之后才读得到；初始状态用 `default-checked` 给出。
 * 控件不是原生可标注元素，外面包 label 不会给它名称：调用方要给它 `aria-label`。
 *
 * @param checked - 初始是否勾选
 * @param kind - `switch` 是开关样式
 * @param small - 开关用更小的尺寸（列表头里的开关）
 */
export function checkControl(checked: boolean, kind: 'checkbox' | 'switch' = 'checkbox', small = false): CheckControl {
  const toggle = kind === 'switch';
  const control = (
    toggle ?
      uiPart('ui-switch', small ? smallSwitchClass : switchClass)
    : uiPart('ui-checkbox', checkboxClass)) as CheckControl;
  if (toggle) control.append(uiPart('ui-switch-thumb', small ? smallSwitchThumbClass : switchThumbClass));
  else {
    const indicator = uiPart('ui-checkbox-indicator', 'contents');
    indicator.setAttribute('aria-hidden', 'true');
    indicator.append(icon('check', 'size-3'));
    control.append(indicator);
  }
  if (checked) control.setAttribute('default-checked', '');
  focusableOnInsert(control);
  return control;
}

/**
 * 让控件一插入文档就接得住焦点。ui-sdk 在插入之后的微任务里才绑定它、写上 `tabindex`，在那之前原生的 `focus()` 不起作用；各页的重绘却是
 * 换上新控件之后马上把焦点还给它，焦点就掉到 `body`。这里在聚焦之前先写上 ui-sdk 稍后会写的同一个值。
 *
 * 不等绑定之后再聚焦：同一刻连着重绘两次时，第二次读到的焦点已经在 `body`。也不在新建时就写：停用的控件 ui-sdk 不给 `tabindex`，
 * 也不去掉已经写着的，停用的控件就聚焦得到了。
 */
function focusableOnInsert(control: CheckControl): void {
  control.focus = options => {
    if (!control.disabled) control.setAttribute('tabindex', '0');
    HTMLElement.prototype.focus.call(control, options);
  };
}

/**
 * 复选框或开关此刻是否勾选。ui-sdk 的 `checked` 要等元素接入文档、被绑定之后才读得到：控件没有挂进页面时（例如「必须处理」只对有审核权的成员
 * 显示，其余成员的评论框里它从没接入文档）读到 `undefined`，随命令序列化时字段整个缺着，服务端按结构拒绝（409「请求字段不合法」）。
 * 没有绑定的控件不可能被点选过，状态就是创建时给的初始状态（`default-checked`）。
 *
 * @param control - 复选框或开关（{@link checkControl}、{@link checkbox} 的 `control`）
 * @returns 是否勾选
 */
export function isChecked(control: CheckControl): boolean {
  const live: boolean | undefined = control.checked;
  return live ?? control.hasAttribute('default-checked');
}

/** 复选框（`toggle` 为 true 时是开关样式），标签文字包在 label 里，点标签也会切换。 */
export function checkbox(label: string, checked = false, toggle = false) {
  const wrapper = element('label', '', 'flex cursor-pointer items-center gap-2 text-sm');
  const control = checkControl(checked, toggle ? 'switch' : 'checkbox');
  // ui-sdk 的开关与复选框不是原生可标注元素，外面包一层 label 不会给它名称：名称显式写在控件上
  control.setAttribute('aria-label', tx(label));
  control.dataset['formKey'] = label;
  wrapper.append(control, document.createTextNode(tx(label)));
  return { wrapper, control };
}

/** 字段容器（ui-sdk 字段）：标签在前，控件与提示由调用方接着放进去。 */
function fieldWrapper(label: string): HTMLElement {
  const wrapper = uiPart('ui-field', 'flex min-w-0 flex-col gap-1.5 text-sm');
  const caption = uiPart('ui-field-label', 'font-medium');
  caption.textContent = tx(label);
  wrapper.append(caption);
  return wrapper;
}

/** {@link section} 的可选项。 */
export interface SectionOptions {
  /** 标题前的图标。 */
  icon?: IconName;
  /** 标题下方的说明（产品文案）。 */
  description?: string;
  /** 标题级别，默认 2；面板里的子分组用 3。 */
  level?: 2 | 3;
  /** 标题右侧的动作。 */
  actions?: HTMLElement[];
  /** 追加的样式类。 */
  className?: string;
}

/** 卡片式分区：边框、圆角与统一的标题栏；之后追加的内容排在标题栏下方。 */
export function section(title: string, options: SectionOptions = {}): HTMLElement {
  const node = element(
    'section',
    '',
    `space-y-4 rounded-box border border-base-300 bg-base-100 p-4 sm:p-5 ${options.className ?? ''}`.trim()
  );
  node.append(sectionHeader(title, options));
  return node;
}

/** 分区的标题栏：图标、标题、说明与右侧动作。 */
export function sectionHeader(title: string, options: SectionOptions = {}): HTMLElement {
  const header = element('header', '', 'flex flex-wrap items-start justify-between gap-3');
  const heading = element('div', '', 'flex min-w-0 items-center gap-3');
  if (options.icon) heading.append(iconTile(options.icon));
  const text = element('div', '', 'min-w-0');
  text.append(
    options.level === 3 ?
      element('h3', title, 'text-sm font-semibold')
    : element('h2', title, 'text-base font-semibold')
  );
  if (options.description) text.append(element('p', options.description, 'text-sm text-base-content/70'));
  heading.append(text);
  header.append(heading);
  if (options.actions?.length) {
    const actions = element('div', '', 'flex flex-wrap items-center gap-2');
    actions.append(...options.actions);
    header.append(actions);
  }
  return header;
}

/** 带浅底色的方形图标块，用在分区标题、空状态与对话框标题前。 */
export function iconTile(name: IconName, size: 'sm' | 'lg' = 'sm'): HTMLElement {
  const tile = element(
    'span',
    '',
    size === 'lg' ?
      'grid size-12 shrink-0 place-items-center rounded-2xl bg-base-200 text-base-content'
    : 'grid size-8 shrink-0 place-items-center rounded-field bg-base-200 text-base-content'
  );
  tile.append(icon(name, size === 'lg' ? 'size-6' : 'size-4'));
  return tile;
}

export const row = () => element('div', '', 'flex flex-wrap items-end gap-3');

/** 徽标的外观：语义色都是实心底色配对应前景色。 */
export type BadgeTone = 'ghost' | 'neutral' | 'primary' | 'success' | 'warning' | 'error' | 'info';
const badgeTones: Record<BadgeTone, string> = {
  ghost: 'badge-ghost',
  neutral: 'badge-neutral',
  primary: 'badge-primary',
  success: 'badge-success',
  warning: 'badge-warning',
  error: 'badge-error',
  info: 'badge-info'
};

/** 小徽标（状态、计数、权限）；`literal` 时文字原样显示。 */
export function badge(text: string, tone: BadgeTone = 'ghost', literal = false): HTMLElement {
  return element('span', text, `badge badge-sm shrink-0 whitespace-nowrap ${badgeTones[tone]}`, literal);
}

/** 状态圆点（装饰，对辅助技术隐藏；含义由旁边的文字给出）。 */
const dotTones = {
  success: 'status-success',
  warning: 'status-warning',
  error: 'status-error',
  info: 'status-info',
  neutral: 'status-neutral'
} as const;
export function statusDot(tone: keyof typeof dotTones): HTMLElement {
  const dot = element('span', '', `status ${dotTones[tone]}`);
  dot.setAttribute('aria-hidden', 'true');
  return dot;
}

/**
 * 放表格的外框：列多时自己左右滚动。它可聚焦并带名称——键盘停在上面用方向键滚动，读屏读得出是哪张表；重绘之后按键找回焦点。
 *
 * @param table - 表格
 * @param label - 名称（已是界面文字）
 * @param key - 焦点键，同一页里各表不同
 * @returns 装着表格的外框
 */
export function tableFrame(table: HTMLElement, label: string, key: string): HTMLElement {
  const frame = element('div', '', 'overflow-x-auto rounded-box border border-base-300');
  frame.tabIndex = 0;
  frame.setAttribute('role', 'group');
  frame.setAttribute('aria-label', label);
  frame.dataset['testid'] = `table-frame-${key}`;
  frame.dataset['focusKey'] = `table:${key}`;
  frame.append(table);
  return frame;
}

/**
 * 重绘前有焦点的元素的焦点键。
 *
 * @param root - 页面的根元素
 * @returns 焦点键；焦点不在页面里或元素没有焦点键时为 undefined
 */
export function focusKeyIn(root: HTMLElement): string | undefined {
  const active = root.ownerDocument.activeElement;
  return active instanceof HTMLElement && root.contains(active) ? active.dataset['focusKey'] : undefined;
}

/**
 * 把焦点还给同一焦点键的新元素（键盘操作不因重绘丢焦点）。
 *
 * @param root - 页面的根元素
 * @param key - 焦点键
 * @param options - 重绘时传 `preventScroll`，页面不因还焦点而滚动；键盘移动时不传，让目标滚进可见范围
 */
export function refocus(root: HTMLElement, key: string | undefined, options?: FocusOptions): void {
  if (!key) return;
  [...root.querySelectorAll<HTMLElement>('[data-focus-key]')]
    .find(node => node.dataset['focusKey'] === key)
    ?.focus(options);
}

/** 同一页有几份表格时，在实体名前加上各自的范围。 */
export const scopedKey = (entity: string, scope: string | undefined): string =>
  scope === undefined ? entity : `${scope}:${entity}`;

/** 下拉面板与 summary 的对齐：左对齐向右展开，或右对齐向左展开。 */
const dropdownAlign = { start: 'start-0', end: 'end-0' } as const;
/** {@link dropdown} 的三个部件，调用方往 summary 与 panel 里填内容。 */
export interface Dropdown<K extends 'div' | 'ul'> {
  details: HTMLDetailsElement;
  summary: HTMLElement;
  panel: HTMLElementTagNameMap[K];
}
/**
 * 下拉菜单：`details.dropdown` 里一个 summary 加一块浮层面板。
 *
 * 面板不用 daisyUI 的 `dropdown-content`：它常驻 0.2s 的入场动画与过渡，收起的 details 不渲染内容，
 * Chromium 里这些动画到时也不结束（`finished` 永不落定），等页面动画结束的逻辑（例如无障碍扫描前）会一直挂着。
 * 这里改为显式定位，淡入（daisyUI 的 `dropdown` 关键帧）只在展开时挂上。
 */
export function dropdown<K extends 'div' | 'ul'>(
  summaryClass: string,
  panelTag: K,
  panelClass: string,
  align: keyof typeof dropdownAlign = 'start'
): Dropdown<K> {
  const details = element('details', '', 'dropdown group/dropdown');
  const summary = element('summary', '', summaryClass);
  const panel = element(
    panelTag,
    '',
    `absolute top-full ${dropdownAlign[align]} mt-2 group-open/dropdown:motion-safe:animate-[dropdown_0.2s] ${panelClass}`
  );
  details.append(summary, panel);
  return { details, summary, panel };
}

const avatarPalette = [
  'bg-primary text-primary-content',
  'bg-secondary text-secondary-content',
  'bg-accent text-accent-content',
  'bg-info text-info-content',
  'bg-success text-success-content',
  'bg-warning text-warning-content',
  'bg-neutral text-neutral-content'
];
const avatarSizes = { xs: 'size-6 text-[0.65rem]', sm: 'size-8 text-xs', md: 'size-10 text-sm' } as const;

/**
 * 头像：取名字（邮箱、团队名）的首字母，颜色由名字稳定散列决定；成员用圆形，团队用圆角方形。装饰性，对辅助技术隐藏。
 */
export function avatar(
  name: string,
  size: keyof typeof avatarSizes = 'sm',
  shape: 'circle' | 'square' = 'circle'
): HTMLElement {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  const node = element(
    'span',
    [...name][0]?.toUpperCase() ?? '?',
    [
      'inline-grid shrink-0 select-none place-items-center font-semibold leading-none',
      shape === 'circle' ? 'rounded-full' : 'rounded-field',
      avatarSizes[size],
      avatarPalette[hash % avatarPalette.length]
    ].join(' '),
    true
  );
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/**
 * 空状态：图标、标题、说明与可选的动作。
 *
 * @param descriptionTestid - 说明那一句的标识（例如「还不是成员」页的 `onboarding-not-member`，ADMIN-US-240）
 */
export function emptyState(
  name: IconName,
  title: string,
  description = '',
  actions: HTMLElement[] = [],
  descriptionTestid?: string
): HTMLElement {
  const node = element(
    'div',
    '',
    'flex flex-col items-center gap-3 rounded-box border border-dashed border-base-300 px-6 py-10 text-center'
  );
  node.append(iconTile(name, 'lg'), element('p', title, 'font-medium'));
  if (description) {
    const text = element('p', description, 'max-w-md text-sm text-base-content/70');
    if (descriptionTestid) text.dataset['testid'] = descriptionTestid;
    node.append(text);
  }
  if (actions.length) {
    const bar = element('div', '', 'flex flex-wrap justify-center gap-2');
    bar.append(...actions);
    node.append(bar);
  }
  return node;
}

/**
 * 行文里的链接：正文颜色加下划线，悬停时下划线加粗。不用主色：好几个主题的主色在自己的底色上不到 4.5:1，用户还能在外观设置里把主色
 * 改成任意颜色；链接靠下划线认出来，不靠颜色。
 */
export const linkClass = 'link text-base-content hover:decoration-2';

/**
 * 危险操作的图标按钮（删除）里图标的颜色：错误色掺一半正文色。单用错误色在多数浅色主题与 business 里不到图标要的 3:1（最低
 * 1.7）；掺一半之后每个主题、悬停与聚焦的底色上都够。
 */
export const dangerIconClass = 'text-[color-mix(in_oklab,var(--color-error),var(--color-base-content)_50%)]';

/** 提示条的语气。 */
export type AlertTone = 'info' | 'success' | 'warning' | 'error';
const alertTones: Record<AlertTone, { box: string; icon: IconName; color: string }> = {
  info: { box: 'border-info/40 bg-info/10', icon: 'info', color: 'text-info' },
  success: { box: 'border-success/40 bg-success/10', icon: 'circle-check', color: 'text-success' },
  warning: { box: 'border-warning/60 bg-warning/10', icon: 'triangle-alert', color: 'text-warning' },
  error: { box: 'border-error/40 bg-error/10', icon: 'circle-alert', color: 'text-error' }
};

/**
 * 提示条：语气只体现在边框、底色与图标上，文字保持正文颜色（对比度不随主题变差）。默认 `role="status"`，出现与变化时读屏器会读出。
 * @param content 提示内容：字符串按产品文案翻译；传元素则原样放入。
 * @param tone 语气。
 * @param dismiss 传入时右侧显示关闭按钮。
 */
export function alert(content: string | HTMLElement, tone: AlertTone = 'info', dismiss?: () => void): HTMLElement {
  const style = alertTones[tone];
  const node = element('div', '', `flex items-start gap-3 rounded-box border px-4 py-3 text-sm ${style.box}`);
  node.setAttribute('role', 'status');
  node.append(icon(style.icon, `mt-0.5 size-4 ${style.color}`));
  const body = typeof content === 'string' ? element('p', content, 'min-w-0 flex-1 break-words') : content;
  body.classList.add('min-w-0', 'flex-1');
  node.append(body);
  if (dismiss)
    node.append(button('关闭提示', dismiss, false, { tone: 'ghost', icon: 'x', iconOnly: true, size: 'xs' }));
  return node;
}

/**
 * 语气图标：装饰，对辅助技术隐藏，含义由旁边的文字给出。
 *
 * @param tone - 语气
 * @returns 图标
 */
export function toneIcon(tone: AlertTone): SVGSVGElement {
  return icon(alertTones[tone].icon, `mt-0.5 size-3.5 ${alertTones[tone].color}`);
}

/**
 * 带语气的一句说明：文字保持正文颜色，语气只体现在前面的装饰图标上。浅色主题里语气色写在白底上的对比度只有 1.8～2.9，不到 4.5:1
 * （同 {@link alert} 的约定）。
 *
 * @param tag - 标签
 * @param text - 已翻译的文字
 * @param tone - 语气
 * @param className - 图标与文字并排之外的类名
 * @returns 元素
 */
export function toned<K extends 'p' | 'span'>(
  tag: K,
  text: string,
  tone: AlertTone,
  className = ''
): HTMLElementTagNameMap[K] {
  const node = element(tag, '', `flex items-start gap-1.5 ${className}`.trim());
  showToned(node, tone, text);
  return node;
}

/**
 * 换掉一句带语气的说明（{@link toned}）的文字；空串时连图标一起清空。
 *
 * @param node - 说明所在的元素
 * @param tone - 语气
 * @param text - 已翻译的文字
 */
export function showToned(node: HTMLElement, tone: AlertTone, text: string): void {
  node.replaceChildren(...(text ? [toneIcon(tone), text] : []));
}

/** 工作台右上角的短提示。提示区独立于随路由重绘的页面，由 ui-sdk 管理倒计时与读屏播报。 */
export function workbenchToasts() {
  const toast = createToaster();
  const region = uiPart('ui-toast-region', 'pointer-events-none px-3 pt-3');
  region.toaster = toast;
  region.setAttribute('side', 'top');
  region.setAttribute('align', 'end');
  region.setAttribute('aria-label', tx('通知'));
  const template = element('template');
  const item = uiPart(
    'ui-toast',
    'group/toast pointer-events-auto mb-2 flex max-w-sm items-start gap-2.5 rounded-box border border-base-300 bg-base-100 px-4 py-3 text-sm text-base-content shadow-lg'
  );
  const close = uiPart('ui-toast-close');
  const dismiss = element('button', '', 'btn btn-ghost btn-square btn-xs');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', tx('关闭提示'));
  dismiss.append(icon('x', 'size-3.5'));
  close.append(dismiss);
  item.append(
    icon('circle-check', 'mt-0.5 hidden size-5 text-success group-data-[type=success]/toast:block'),
    icon('info', 'mt-0.5 hidden size-5 text-info group-data-[type=info]/toast:block'),
    icon('triangle-alert', 'mt-0.5 hidden size-5 text-warning group-data-[type=warning]/toast:block'),
    icon('circle-alert', 'mt-0.5 hidden size-5 text-error group-data-[type=error]/toast:block'),
    uiPart('ui-toast-title', 'min-w-0 flex-1 break-words leading-6'),
    close
  );
  template.content.append(item);
  region.append(template);
  return { region, toast };
}

/** 内容正在按需加载时的占位；加载完成后控制器触发重绘，由真实内容替换。 */
export function loading() {
  const node = element('p', '', 'flex items-center gap-2 text-sm text-base-content/70');
  node.setAttribute('role', 'status');
  node.dataset['loading'] = 'true';
  node.append(element('span', '', 'loading loading-spinner loading-xs'), element('span', '正在加载…'));
  return node;
}

/** 整块内容（详情、改动、版本历史）还没读到时的骨架屏：几行灰条勾出真实内容的轮廓；加载完成后由真实内容替换。 */
export function skeleton() {
  const node = element('div', '', 'animate-pulse space-y-3 py-2');
  node.setAttribute('role', 'status');
  node.setAttribute('aria-label', tx('正在加载…'));
  node.dataset['testid'] = 'skeleton';
  const line = (width: string) => element('div', '', `h-4 rounded bg-base-300/60 ${width}`);
  node.append(line('w-2/5'), line('w-full'), line('w-11/12'), line('w-3/4'));
  return node;
}

/** 页签组的一项。 */
export interface TabItem<T extends string> {
  id: T;
  /** 页签文字（产品文案）。 */
  label: string;
  icon?: IconName;
  /** 计数徽标；0 或不传则不显示。 */
  count?: number;
  /** 计数徽标的外观，默认 `ghost`。 */
  tone?: BadgeTone;
  /** 计数只作视觉提示、不进可访问名称（页签名称保持稳定时用）。 */
  quietCount?: boolean;
}

/** 页签组的键盘移动：左右（竖排时上下）方向键首尾相接，Home / End 到首尾；其余按键返回 -1，不处理。 */
function movedPosition(key: string, position: number, count: number, vertical = false): number {
  if (vertical) {
    if (key === 'ArrowDown') return (position + 1) % count;
    if (key === 'ArrowUp') return (position + count - 1) % count;
  } else {
    if (key === 'ArrowRight') return (position + 1) % count;
    if (key === 'ArrowLeft') return (position + count - 1) % count;
  }
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return -1;
}

/** 页签里的内容不接指针事件（{@link tabList}）；自己定页签样式的页面也要带上。 */
export const tabContentClass = '[&>*]:pointer-events-none';

/**
 * WAI-ARIA 页签组：只有选中的页签在 Tab 序列里，方向键与 Home / End 在页签间移动。竖排（`vertical`）时是左侧菜单样式的一列
 * （`aria-orientation="vertical"`，上下方向键），横排是下划线式页签条。
 * 页签 ID 为 `<prefix>-tab-<id>`，面板 ID 为 `<prefix>-panel`（见 {@link tabPanel}）。
 * 页签里的图标、文字与计数不接指针事件：按下总是落在页签本身，就地更新换掉里面的文字时不丢这次点击（见 {@link keepTabs}）。
 * @param label 页签组的可访问名称（产品文案）。
 * @param prefix 页签与面板的 ID 前缀，同一页面里唯一。
 * @param items 页签。
 * @param current 选中的页签。
 * @param choose 选中页签：`focus` 为 true 表示由键盘移动触发，调用方重绘后把焦点移到新页签上。
 * @param vertical 竖排页签组（大屏左侧菜单）
 */
export function tabList<T extends string>(
  label: string,
  prefix: string,
  items: readonly TabItem<T>[],
  current: T,
  choose: (id: T, focus: boolean) => void,
  vertical = false
): HTMLElement {
  const list = element(
    'div',
    '',
    vertical ? 'flex min-w-0 flex-col gap-0.5' : 'tabs tabs-border flex-nowrap overflow-x-auto'
  );
  list.setAttribute('role', 'tablist');
  list.setAttribute('aria-label', tx(label));
  if (vertical) list.setAttribute('aria-orientation', 'vertical');
  items.forEach((item, index) => {
    const selected = item.id === current;
    const tab = element(
      'button',
      '',
      vertical ?
        selected ?
          'flex min-w-0 items-center gap-2 whitespace-nowrap rounded-field bg-base-200 px-2 py-1.5 text-sm font-semibold text-base-content'
        : 'flex min-w-0 items-center gap-2 whitespace-nowrap rounded-field px-2 py-1.5 text-sm text-base-content/70 hover:bg-base-200/50 hover:text-base-content'
      : selected ? 'tab shrink-0 gap-2 whitespace-nowrap text-base-content'
      : 'tab shrink-0 gap-2 whitespace-nowrap text-base-content/70'
    );
    tab.classList.add(tabContentClass);
    tab.type = 'button';
    tab.id = `${prefix}-tab-${item.id}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(selected));
    tab.setAttribute('aria-controls', `${prefix}-panel`);
    tab.tabIndex = selected ? 0 : -1;
    if (item.icon) tab.append(icon(item.icon));
    tab.append(element('span', item.label));
    if (item.count) {
      const count = badge(String(item.count), item.tone ?? 'ghost', true);
      if (item.quietCount) count.setAttribute('aria-hidden', 'true');
      tab.append(document.createTextNode(' '), count);
    }
    tab.addEventListener('click', () => choose(item.id, false));
    tab.addEventListener('keydown', event => {
      // 排向读按键那一刻的：留在文档里的页签组会随窄屏与大屏改排向
      const next = movedPosition(event.key, index, items.length, list.getAttribute('aria-orientation') === 'vertical');
      if (next < 0) return;
      event.preventDefault();
      choose(items[next].id, true);
    });
    list.append(tab);
  });
  return list;
}

/**
 * 把照当前现场新画的页签组放进容器：已经有同一组页签时留着原来的元素，只把样子（文字、计数、选中状态、排向）搬上去（{@link adopt}）。
 * 页面随状态刷新重绘：按下与松开之间把页签换成新的，浏览器不把这次点击派给页签（merge-to-main.spec.ts react-en 的现场）。
 * 页签上的监听器是第一次画时的，所以给 {@link tabList} 的 `choose` 要读调用那一刻的现场。
 *
 * @param host - 只放这一组页签的容器
 * @param next - 新画的页签组（{@link tabList}），调用方可以先改它的样式与标识
 */
export function keepTabs(host: Element, next: HTMLElement): void {
  const list = host.firstElementChild;
  const tabs = [...next.children];
  if (!list || list.children.length !== tabs.length || tabs.some((tab, index) => list.children[index].id !== tab.id)) {
    host.replaceChildren(next);
    return;
  }
  adopt(list, next, false);
  tabs.forEach((tab, index) => adopt(list.children[index], tab));
}

/** 与 {@link tabList} 配对的面板：由当前页签命名。 */
export function tabPanel(prefix: string, current: string, className = 'space-y-4'): HTMLElement {
  const panel = element('div', '', className);
  panel.id = `${prefix}-panel`;
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', `${prefix}-tab-${current}`);
  return panel;
}

let dialogs = 0;

/**
 * 模态对话框元素（ui-sdk 的 `ui-dialog`）：带原生 `<dialog>` 的最小接口，调用方沿用 `showModal()`、`close()`，
 * 以及 `cancel`（Esc 要关闭它，可 `preventDefault()` 拦下）与 `close`（已关闭）事件。
 */
export type ModalDialog = UiDialogElement & {
  /** 打开：页面其余部分惰化、焦点收进对话框。 */
  showModal(): void;
  /** 关闭并移除。 */
  close(): void;
};

/** {@link modal} 返回的句柄。 */
export interface Modal {
  dialog: ModalDialog;
  /** 对话框内容区：标题之后追加正文与 {@link modalActions}。 */
  box: HTMLElement;
  /** 关闭并移除对话框。 */
  close: () => void;
}

/** 对话框内容区的版面：居中的卡片，宽度随 `wide` 与视口收缩，内容多时在卡片里滚动。 */
export const modalPanelClass = (wide: boolean): string =>
  `fixed inset-auto top-1/2 left-1/2 m-0 max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-box bg-base-100 p-6 text-base-content shadow-xl outline-none ${wide ? 'max-w-4xl' : 'max-w-lg'}`;

/** 用对话框所在窗口的 `Event` 造事件：窗口与全局 `Event` 不是同一个时（嵌入的文档、用例里的独立窗口）也能派发。 */
function eventOf(dialog: Element, type: string, init?: EventInit): Event {
  return new dialog.ownerDocument.defaultView!.Event(type, init);
}

/** 把对话框的关闭意图翻成原生的 `cancel` 事件：调用方可 `preventDefault()` 拦下，拦下就不关。 */
function relayCancel(dialog: ModalDialog, event: Event): boolean {
  const cancel = eventOf(dialog, 'cancel', { cancelable: true });
  dialog.dispatchEvent(cancel);
  if (cancel.defaultPrevented) event.preventDefault();
  return cancel.defaultPrevented;
}

/**
 * 模态对话框（ui-sdk Dialog：焦点陷阱、页面惰化与滚动锁定、焦点归还由它处理）：挂在 `document.body` 上（协作面板整块重绘不会冲掉它），
 * 标题即对话框的可访问名称；标题栏的「关闭」按钮与 Esc 关闭时都一并移除。调用方填好内容后调用 `dialog.showModal()`。它不随面板卸载，面板卸载时由 {@link closeModals} 移除。
 */
export function modal(title: string, options: { icon?: IconName; description?: string; wide?: boolean } = {}): Modal {
  const id = `collaboration-dialog-${++dialogs}`;
  const dialog = uiPart('ui-dialog', 'contents') as ModalDialog;
  dialog.dataset['collaborationModal'] = 'true';
  dialog.setAttribute('close-on-outside-press', 'false');
  // 弹层内容默认搬到 body 上；留在对话框元素里，调用方与用例才能在它里面找到内容与测试标识
  dialog.id = `${id}-root`;
  dialog.setAttribute('container', `#${dialog.id}`);
  const backdrop = uiPart('ui-dialog-backdrop', 'fixed inset-0 bg-black/40');
  backdrop.hidden = true;
  const box = uiPart('ui-dialog-content', modalPanelClass(options.wide === true));
  box.hidden = true;
  box.setAttribute('aria-labelledby', id);
  const header = element('header', '', 'flex items-start gap-3');
  // 对话框不是分节内容，里面的 header 会被读成页面级的横幅地标、与外壳的 banner 重复：只当排版容器用
  header.setAttribute('role', 'none');
  if (options.icon) header.append(iconTile(options.icon));
  const text = element('div', '', 'min-w-0 flex-1 space-y-1');
  const heading = element('h2', title, 'text-lg font-semibold');
  heading.id = id;
  text.append(heading);
  if (options.description) text.append(element('p', options.description, 'text-sm text-base-content/70'));
  header.append(text);
  box.append(header);
  dialog.append(backdrop, box);
  makeFloating(dialog, box, header);
  // 标题栏最右侧的「关闭」图标按钮（跟在「最大化」后面）：与 Esc、对话框里的「取消」同一个效果
  const closeButton = button('关闭', () => dialog.close(), false, {
    icon: 'x',
    iconOnly: true,
    tone: 'ghost',
    size: 'sm',
    className: 'shrink-0'
  });
  closeButton.dataset['testid'] = 'dialog-close';
  header.append(closeButton);
  let finished = false;
  const finish = (): void => {
    if (finished) return;
    finished = true;
    dialog.dispatchEvent(eventOf(dialog, 'close'));
    dialog.remove();
  };
  dialog.showModal = () => {
    // 原生 <dialog> 的写法是 showModal() 之后同步 focus() 指定落点。ui-sdk 对刚接入文档的对话框要到稍后的微任务里才显示内容、
    // 再按 initial-focus 移焦点：内容还隐藏时 focus() 落不下，之后焦点又被挪到第一个可聚焦元素上。所以这里先去掉内容的 hidden，
    // 让紧接着的 focus() 落得下；打开后的第一次聚焦就是调用方指定的落点，记成 initial-focus，ui-sdk 移焦点时就落在它上面。
    // 调用方没有指定时，第一次聚焦是 ui-sdk 自己按默认规则做的，记下也不改变结果
    box.addEventListener(
      'focusin',
      event => {
        if (event.target instanceof HTMLElement) box.initialFocus = event.target;
      },
      { once: true }
    );
    dialog.open = true;
    box.hidden = false;
  };
  dialog.close = () => {
    dialog.open = false;
    finish();
  };
  dialog.addEventListener('openchange', event => {
    const { value } = (event as CustomEvent<{ value: boolean }>).detail;
    if (value || relayCancel(dialog, event)) return;
    queueMicrotask(finish);
  });
  document.body.append(dialog);
  return { dialog, box, close: () => dialog.close() };
}

/**
 * 关闭并移除所有还开着的 {@link modal} 对话框：协作面板卸载时调用，免得对话框带着指向已释放控制器的按钮留在下一个页面上。
 */
export function closeModals(): void {
  for (const dialog of document.querySelectorAll<ModalDialog>('ui-dialog[data-collaboration-modal]')) dialog.close();
}

/**
 * 只在内容变了时替换容器的子节点：同步部件随内核的每次发布重绘，内容相同时保留原节点，焦点、悬停与正在进行的点击不被打断。
 *
 * @param host - 容器
 * @param nodes - 新的子节点
 * @returns 是否替换了
 */
export function replaceChanged(host: Element, nodes: readonly Element[]): boolean {
  if (host.innerHTML === nodes.map(node => node.outerHTML).join('')) return false;
  host.replaceChildren(...nodes);
  return true;
}

/** 对话框底部的动作行：次要动作在左、主动作在右。 */
export function modalActions(...buttons: HTMLElement[]): HTMLElement {
  // 动作多时折行（窄屏与退出确认这类五个动作的对话框），不被对话框的宽度裁掉
  const bar = element('div', '', 'mt-2 flex flex-wrap justify-end gap-2');
  bar.append(...buttons);
  return bar;
}

/** 等宽小字的标识（提交 ID 等），完整取值放在悬停提示里。 */
export function code(text: string, title = text): HTMLElement {
  const node = element('code', text, 'rounded bg-base-200 px-1.5 py-0.5 font-mono text-xs', true);
  node.title = title;
  return node;
}

export function valueText(value: unknown): string {
  return (
    value === undefined ? tx('（不存在）')
    : value === null ? tx('（空）')
    : typeof value === 'object' ? JSON.stringify(value)
    : String(value)
  );
}
export type Perform = (work: () => Promise<unknown>) => Promise<void>;
