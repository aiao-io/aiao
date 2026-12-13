import type { CheckControl, SelectControl } from './elements.js';

/** 表单草稿管理的控件：输入框、多行文本框、下拉选择（ui-sdk 的 `ui-select`，取值是字符串）与复选框 / 开关（`ui-checkbox`、`ui-switch`，只有勾选状态）。 */
type DraftControl = HTMLInputElement | HTMLTextAreaElement | SelectControl | CheckControl;

/** 控件是不是 ui-sdk 的下拉。 */
function isSelect(control: Element): control is SelectControl {
  return control.localName === 'ui-select';
}

/** 控件是不是 ui-sdk 的复选框或开关。 */
function isCheck(control: Element): control is CheckControl {
  return control.localName === 'ui-checkbox' || control.localName === 'ui-switch';
}

/** 事件目标里被草稿管理的控件；其他元素（含下拉弹层里的内部元素）返回 null。 */
function draftControlOf(target: EventTarget | null): DraftControl | null {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return target;
  return target instanceof Element && (isSelect(target) || isCheck(target)) ? target : null;
}

/** 把草稿写回控件；控件不接受时返回 false（只读的输入框、已经没有这个选项的下拉）。 */
function applyDraft(control: DraftControl, draft: Draft): boolean {
  if (isCheck(control)) {
    control.checked = draft.checked;
    return true;
  }
  if (isSelect(control) ? !hasChoice(control, draft.value) : control.readOnly) return false;
  control.value = draft.value;
  if (control instanceof HTMLInputElement) control.checked = draft.checked;
  return true;
}

/** 控件当前的草稿：复选框与开关只有勾选状态，其余只有取值（输入框的勾选状态仅在它自己是复选框时有意义）。 */
function draftOf(control: DraftControl): Draft {
  if (isCheck(control)) return { value: '', checked: control.checked };
  return { value: control.value, checked: control instanceof HTMLInputElement && control.checked };
}

/** 下拉里有没有取这个值的选项。 */
function hasChoice(control: SelectControl, value: string): boolean {
  return [...control.querySelectorAll('ui-select-item')].some(item => item.getAttribute('value') === value);
}
/** 一个控件的草稿：取值与勾选状态。 */
interface Draft {
  value: string;
  checked: boolean;
}

const isDraftEntry = (entry: unknown): entry is [string, Draft] => {
  if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string') return false;
  const draft = entry[1] as Partial<Draft> | null;
  return typeof draft?.value === 'string' && typeof draft.checked === 'boolean';
};

/**
 * 读出 sessionStorage 里的持久草稿。值不可信（同一上下文的多个标签页共用这个键，旧版本可能写下别的形状）：
 * 不是 JSON 或形状不对时清掉坏值，按没有草稿处理。
 */
function savedDrafts(keyName: string): [string, Draft][] {
  const saved = sessionStorage.getItem(keyName);
  if (!saved) return [];
  try {
    const entries: unknown = JSON.parse(saved);
    if (Array.isArray(entries) && entries.every(isDraftEntry)) return entries;
  } catch {
    // 不是 JSON：与形状不对一样清掉
  }
  sessionStorage.removeItem(keyName);
  return [];
}

/**
 * 协作面板重绘时保留面板里尚未提交的输入（任务名称、评论、回复、冲突处理选择等）与 details 的展开状态；跨账号或任务不复用。
 * 团队任务的记录编辑在应用的模型驱动编辑界面里，不经过这里。
 */
export class FormDrafts {
  private context = '';
  private readonly disclosures = new Map<string, boolean>();
  private readonly values = new Map<string, Draft>();
  private keyName = '';
  private persistentContext = '';
  private readonly persistent = new Map<string, Draft>();
  constructor(private readonly host: HTMLElement) {}
  remember = (event: Event): void => {
    const control = draftControlOf(event.target);
    if (!control?.dataset['formKey']) return;
    const key = this.key(control);
    const value = draftOf(control);
    this.values.set(key, value);
    if (!control.dataset['persistentDraft']) return;
    this.persistent.set(key, value);
    try {
      sessionStorage.setItem(this.keyName, JSON.stringify([...this.persistent]));
    } catch {
      // 存储被禁用或已满：草稿只留在本页内存里，重绘照常恢复，只是不跨刷新
    }
  };
  rememberDisclosures(): void {
    for (const details of this.host.querySelectorAll<HTMLDetailsElement>('details[data-disclosure-key]'))
      this.disclosures.set(details.dataset['disclosureKey']!, details.open);
  }
  /** 该键的 details 在上一次重绘前是否展开；内容较大的 details 据此决定重绘时要不要生成并加载内容。 */
  isOpen(key: string): boolean {
    return this.disclosures.get(key) === true;
  }
  /** 键盘焦点正落在哪个 details 的 summary 上（返回该 details 的键）；重绘前读取，重绘后交给 `focusDisclosure`。 */
  focusedDisclosure(): string | undefined {
    const active = document.activeElement;
    if (!active || active.tagName !== 'SUMMARY' || !this.host.contains(active)) return undefined;
    return active.parentElement?.dataset['disclosureKey'];
  }
  /** 重绘后把焦点还给同键 details 的 summary，避免展开一个折叠项后键盘用户丢失位置。 */
  focusDisclosure(key: string): void {
    for (const details of this.host.querySelectorAll<HTMLDetailsElement>('details[data-disclosure-key]'))
      if (details.dataset['disclosureKey'] === key)
        details.querySelector<HTMLElement>(':scope > summary')?.focus({ preventScroll: true });
  }
  restore(context: string, persistentContext = context): void {
    if (this.persistentContext !== persistentContext) {
      this.persistent.clear();
      this.persistentContext = persistentContext;
      this.keyName = `admin-collaboration-form:${persistentContext}`;
      for (const [key, value] of savedDrafts(this.keyName)) this.persistent.set(key, value);
    }
    if (this.context !== context) {
      this.values.clear();
      this.disclosures.clear();
    }
    this.context = context;
    for (const details of this.host.querySelectorAll<HTMLDetailsElement>('details[data-disclosure-key]'))
      details.open = this.disclosures.get(details.dataset['disclosureKey']!) === true;
    for (const control of this.controls()) {
      const key = this.key(control);
      const draft = control.dataset['persistentDraft'] ? this.persistent.get(key) : this.values.get(key);
      if (!draft) continue;
      if (!applyDraft(control, draft)) continue;
      // 派发输入事件让依赖它的重算生效（如评论框发送按钮的启用判定），宿主上的 remember 重记同值无副作用
      control.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  private controls(): DraftControl[] {
    return [...this.host.querySelectorAll<DraftControl>('[data-form-key]')];
  }
  private key(control: DraftControl): string {
    const label = control.dataset['formKey'];
    return `${label}:${this.controls()
      .filter(other => other.dataset['formKey'] === label)
      .indexOf(control)}`;
  }
}
