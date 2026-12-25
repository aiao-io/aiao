import type { FieldFormat } from '@aiao/rx';
import type { Conflict, DataRow, Records, Resolution, SchemaManifest, Value } from '../model.js';
import { canonical, rowAt } from '../records.js';
import { schemaModel, type RecordField } from '../schema.js';
import {
  changedFields,
  confirmBlocker,
  conflictItems,
  customTarget,
  draftOf,
  errorsOf,
  fillRest,
  fromResolutions,
  itemState,
  progressOf,
  readDraft,
  reconcile,
  relationImpact,
  resolutionsOf,
  restCount,
  sidesOf,
  writeDraft,
  type ConfirmBlocker,
  type ConflictDraft,
  type ConflictItem,
  type ConflictKind,
  type DraftStorage,
  type ItemState,
  type Selection,
  type ThreeWay
} from './conflict-plan.js';
import {
  badge,
  button,
  checkbox,
  element,
  modal,
  showToned,
  tableFrame,
  toned,
  userElement,
  withUserContent,
  type BadgeTone
} from './elements.js';
import { fieldText } from './labels.js';
import { cellText, titleOf, type RecordLookup } from './records-view.js';
import { controlOf, rawOf } from './resolution-input.js';
import { tx } from './translate.js';

/**
 * 冲突处理面板的输入（ADMIN-US-255 技术笔记「冲突处理面板」）。面板不自己判定冲突，也不发任何请求：冲突来自 `mergeRecords()`，确认由调用方
 * 发命令。变更请求与更新分支（ADMIN-US-256）用同一个面板。
 */
export interface ConflictPanelInput {
  readonly schema: SchemaManifest;
  /** `mergeRecords()` 交出的冲突。 */
  readonly conflicts: readonly Conflict[];
  /** 冲突涉及的记录在三方的内容。 */
  readonly records: ThreeWay;
  /** 分支一侧的称呼：分支所有者是「我的」，其余（合并者、审核者）是「分支的」。 */
  readonly side: 'mine' | 'branch';
  /** 当前合并预览里已有的选择，按位置配对。 */
  readonly resolutions: readonly Resolution[];
  /** 已有的选择是否针对这同一组三方版本；不是时带出但标待重新确认。 */
  readonly resolutionsCurrent: boolean;
  /** 三方版本的签名：草稿据此判断分支或主干变了没有。 */
  readonly versions: string;
  /** 只读呈现：没有任何改值入口。 */
  readonly readOnly: boolean;
  /** 调用方正在刷新（确认此刻会被拒）：确认暂停用并写明原因。 */
  readonly busy: boolean;
  /** 选择草稿的存储与键（`draftKey()`）；只读或不保留时为 null。 */
  readonly drafts: { readonly storage: DraftStorage; readonly key: string } | null;
  /** 关联的对方不在三方内容里时再找一次。 */
  readonly lookup?: RecordLookup;
  /**
   * 场景（ADMIN-US-256）：变更请求（缺省，确认即按所选重新生成合并预览）、更新分支（确认即按所选更新分支），或把修改搬过去（`move`，确认即
   * 按所选搬过去）；决定对话框的说明与确认按钮。
   */
  readonly scene?: ConflictScene;
  /**
   * 目标一侧（ADMIN-US-256）：主干（缺省）或更新后的分支（另一台设备更新过、把此设备的修改搬过去，AC#4）；决定目标一侧的称呼。
   */
  readonly target?: ConflictTarget;
}

/** 冲突处理面板的场景：变更请求的合并预览、更新分支，或把修改搬过去（ADMIN-US-256）。 */
export type ConflictScene = 'change-request' | 'update' | 'move';

/** 冲突处理面板的目标一侧：主干，或更新后的分支（ADMIN-US-256 AC#4）。 */
export type ConflictTarget = 'main' | 'successor';

/** 对话框的说明与确认按钮。 */
interface SceneWords {
  readonly description: string;
  readonly confirm: string;
}

/** 各场景的对话框说明与确认按钮；搬过去的说法按目标一侧分（搬到新分支或更新后的分支）。 */
const sceneWords: Readonly<Record<Exclude<ConflictScene, 'move'>, SceneWords>> = {
  'change-request': {
    description: '每处冲突并排列出共同起点、分支与主干三方的取值；全部处理后按所选重新生成合并预览',
    confirm: '按所选重新生成合并预览'
  },
  update: {
    description: '每处冲突并排列出共同起点、我的与主干三方的取值；全部处理后按所选更新分支',
    confirm: '按所选更新分支'
  }
};
const moveWords: Readonly<Record<ConflictTarget, SceneWords>> = {
  main: {
    description: '每处冲突并排列出共同起点、我的与主干三方的取值；全部处理后按所选把修改搬到新分支',
    confirm: '按所选搬到新分支'
  },
  successor: {
    description: '每处冲突并排列出共同起点、我的与更新后的分支三方的取值；全部处理后按所选把修改搬到更新后的分支',
    confirm: '按所选搬到更新后的分支'
  }
};
/** 一组输入的对话框说明与确认按钮。 */
const wordsOf = (input: Pick<ConflictPanelInput, 'scene' | 'target'>): SceneWords => {
  const scene = input.scene ?? 'change-request';
  return scene === 'move' ? moveWords[input.target ?? 'main'] : sceneWords[scene];
};

/** 面板的两个出口：确认交出全部选择；取消（或只读时的关闭）只关闭，不清除草稿。 */
export interface ConflictPanelActions {
  readonly confirm: (resolutions: Resolution[]) => Promise<unknown>;
  readonly cancel: () => void;
}

/** 分支一侧的两种称呼下的文案。 */
const sideWords = {
  mine: {
    value: '我的',
    use: '用我的',
    rest: '其余全部用我的（{v0} 处）',
    whole: '用我的整条',
    deleted: '我删除了这条记录，主干改了下列字段',
    changed: '主干删除了这条记录，我改了下列字段'
  },
  branch: {
    value: '分支的',
    use: '用分支的',
    rest: '其余全部用分支的（{v0} 处）',
    whole: '用分支的整条',
    deleted: '分支删除了这条记录，主干改了下列字段',
    changed: '主干删除了这条记录，分支改了下列字段'
  }
} as const;

/** 目标一侧的两种称呼下的文案；整条记录冲突的两句按「我的」写（更新后的分支只对分支所有者出现）。 */
const targetWords = {
  main: { value: '主干的', use: '用主干的', rest: '其余全部用主干的（{v0} 处）', whole: '用主干的整条' },
  successor: {
    value: '更新后的分支',
    use: '用更新后的分支',
    rest: '其余全部用更新后的分支（{v0} 处）',
    whole: '用更新后的分支的整条'
  }
} as const;
/** 目标是更新后的分支时整条记录冲突的两句（分支一侧总是「我的」）。 */
const successorRecordWords = {
  deleted: '我删除了这条记录，更新后的分支改了下列字段',
  changed: '更新后的分支删除了这条记录，我改了下列字段'
} as const;

/** 一种处理方式在面板上的写法。 */
interface ChoiceOption {
  readonly choice: Resolution['choice'];
  readonly label: string;
}
/** 各种冲突的选项：字段冲突三种；分支删除、主干删除是保留与删除；双方新建是用哪一方的整条。整条记录的冲突没有手动填写。 */
function optionsOf(kind: ConflictKind, side: 'mine' | 'branch', target: ConflictTarget): ChoiceOption[] {
  const words = sideWords[side];
  const other = targetWords[target];
  switch (kind) {
    case 'field':
      return [
        { choice: 'source', label: words.use },
        { choice: 'target', label: other.use },
        { choice: 'custom', label: '手动填写' }
      ];
    case 'source-deleted':
      return [
        { choice: 'target', label: '保留记录' },
        { choice: 'source', label: '删除记录' }
      ];
    case 'target-deleted':
      return [
        { choice: 'source', label: '保留记录' },
        { choice: 'target', label: '删除记录' }
      ];
    case 'both-created':
      return [
        { choice: 'source', label: words.whole },
        { choice: 'target', label: other.whole }
      ];
  }
}
/** 哪个选项会删掉这条记录：分支删除时是用分支的，主干删除时是用主干的；双方新建没有。 */
const deleteChoice = (kind: ConflictKind): Resolution['choice'] | null =>
  kind === 'source-deleted' ? 'source'
  : kind === 'target-deleted' ? 'target'
  : null;

/** 一处冲突的状态徽标。 */
const stateBadges: Record<ItemState, { text: string; tone: BadgeTone }> = {
  open: { text: '尚未处理', tone: 'warning' },
  resolved: { text: '已处理', tone: 'success' },
  recheck: { text: '待重新确认', tone: 'info' }
};

/** 面板上一处冲突里重绘之间要更新的节点。 */
interface ItemParts {
  readonly item: HTMLElement;
  stateBadge: HTMLElement;
  readonly error: HTMLElement | null;
  readonly control: HTMLElement | null;
}
/** 重绘前焦点所在：控件的焦点键与文本选区。 */
interface FocusMark {
  readonly key: string;
  readonly start: number | null;
  readonly end: number | null;
}

const asRow = (value: Value | DataRow | undefined): DataRow | undefined =>
  value !== null && typeof value === 'object' ? value : undefined;
const asValue = (value: Value | DataRow | undefined): Value | undefined =>
  value !== null && typeof value === 'object' ? undefined : value;
const emptiable = (field: RecordField) => field.descriptor.nullable === true && field.descriptor.required !== true;
const collator = new Intl.Collator('zh', { numeric: true });

let panels = 0;

/**
 * 冲突处理面板（ADMIN-US-255 步骤二，原生 DOM，三端共用一份）：每处冲突写明记录标题与字段标签，并排显示共同起点、分支一侧与主干一侧
 * 三个值；三种处理（用我的或用分支的、用主干的、手动填写）；手动填写按字段类型给控件并即时校验；两个批量按钮只填未处理的；整条记录的
 * 冲突整条二选一并写明关联记录受到的影响；显示已处理与总数，全部处理后才能确认。选择草稿由面板自己读写（对话框挂在 `document.body`
 * 上，收不到协作页根元素的草稿事件）：刷新后仍在，分支或主干变化后逐项重新确认。只读时没有任何改值入口。
 */
export class ConflictPanel {
  private readonly prefix = `conflict-panel-${++panels}`;
  private input: ConflictPanelInput;
  private signature = '';
  private items: ConflictItem[] = [];
  private selections = new Map<string, Selection>();
  private draft: ConflictDraft | null;
  private changed = false;
  private stale = false;
  private readonly parts = new Map<string, ItemParts>();
  private toolbarNode: HTMLElement | null = null;
  private footerNode: HTMLElement | null = null;
  /** 面板根元素（`conflict-panel`）。 */
  readonly node: HTMLElement;

  /**
   * @param input - 面板的输入，之后由 {@link ConflictPanel.update} 换新
   * @param actions - 确认与取消
   */
  constructor(
    input: ConflictPanelInput,
    private readonly actions: ConflictPanelActions
  ) {
    this.node = element('div', '', 'space-y-4');
    this.node.dataset['testid'] = 'conflict-panel';
    this.input = input;
    this.draft = input.drafts && !input.readOnly ? readDraft(input.drafts.storage, input.drafts.key) : null;
    this.update(input);
  }

  /**
   * 换新输入（调用方每次重绘都交一次）：内容没变时什么都不做，不打断正在进行的选择；变了就把选择按草稿规则带到新的冲突上——三个值都没变
   * 而三方版本变了的标待重新确认，值变了的清空，不再冲突的移除（AC#6）。
   */
  update(input: ConflictPanelInput): void {
    const signature = canonical({
      versions: input.versions,
      readOnly: input.readOnly,
      busy: input.busy,
      side: input.side,
      conflicts: input.conflicts.map(conflict => [conflict.key, ...sidesOf(conflict)]),
      resolutions: input.resolutions,
      current: input.resolutionsCurrent
    });
    if (signature === this.signature) return;
    this.signature = signature;
    this.input = input;
    this.items = conflictItems(input.schema, input.conflicts, input.records);
    if (input.readOnly) this.selections = fromResolutions(this.items, input.resolutions, true);
    else this.adopt(input);
    this.render();
  }

  /** 确认被服务端以冲突位置已变化拒绝（`stale`）：面板不关闭，写明主干刚有新版本；随后调用方交来的新输入按草稿规则重新确认。 */
  markStale(): void {
    this.stale = true;
    this.render();
  }

  /** 定位到一处冲突（检查定位的「重新处理这处冲突」、确认停用时的「转到这一处」）：焦点落在有误的控件、当前选择或第一个选项上。 */
  focusConflict(key: string): void {
    const part = this.parts.get(key);
    if (!part) return;
    const target =
      part.item.querySelector<HTMLElement>('[data-testid="conflict-custom-input"][aria-invalid="true"]') ??
      part.item.querySelector<HTMLElement>('input[type="radio"]:checked') ??
      part.item.querySelector<HTMLElement>('input[type="radio"]') ??
      part.item;
    target.focus();
    part.item.scrollIntoView?.({ block: 'center' });
  }

  /** 确认成功后清除这个场景的草稿。 */
  discardDraft(): void {
    this.draft = null;
    this.input.drafts?.storage.removeItem(this.input.drafts.key);
  }

  /** 可改值时把草稿（没有草稿的那几处取合并预览里已有的选择）带到这一组冲突上，并写回草稿。 */
  private adopt(input: ConflictPanelInput): void {
    const { selections, changed } = reconcile(this.draft, input.conflicts, input.versions);
    for (const [key, selection] of fromResolutions(this.items, input.resolutions, input.resolutionsCurrent))
      if (!selections.has(key)) selections.set(key, selection);
    this.selections = selections;
    this.changed ||= changed;
    this.persist();
  }

  private persist(): void {
    this.draft = draftOf(this.items, this.selections, this.input.versions);
    if (this.input.drafts && !this.input.readOnly)
      writeDraft(this.input.drafts.storage, this.input.drafts.key, this.draft);
  }

  private set(key: string, selection: Selection): void {
    this.selections.set(key, selection);
    this.persist();
  }

  /** 选一种处理方式：清掉待重新确认；手动填写先带出上次所填的值，没有时带出分支一侧的取值。 */
  private choose(item: ConflictItem, choice: Resolution['choice']): void {
    const previous = this.selections.get(item.conflict.key);
    const kept = previous?.raw === undefined ? null : { raw: previous.raw, cleared: previous.cleared === true };
    if (choice === 'custom') this.set(item.conflict.key, { choice, ...(kept ?? seedRaw(item)) });
    else this.set(item.conflict.key, kept ? { choice, ...kept } : { choice });
    this.render();
  }

  /** 手动填写的控件有输入：只更新状态，不重建控件，焦点与输入法不被打断。 */
  private typed(item: ConflictItem, raw: string): void {
    const previous = this.selections.get(item.conflict.key);
    this.set(item.conflict.key, { choice: 'custom', raw, cleared: previous?.cleared === true });
    this.refreshStatus();
  }

  private clear(item: ConflictItem, cleared: boolean): void {
    const previous = this.selections.get(item.conflict.key);
    this.set(item.conflict.key, { choice: 'custom', raw: previous?.raw ?? '', cleared });
    this.render();
  }

  private reconfirm(item: ConflictItem): void {
    const previous = this.selections.get(item.conflict.key);
    if (!previous) return;
    this.set(item.conflict.key, { ...previous, recheck: false });
    this.render();
  }

  private fill(choice: 'source' | 'target'): void {
    this.selections = fillRest(this.items, this.selections, choice);
    this.persist();
    this.render();
  }

  /** 确认为什么还不能用：调用方正在刷新，或 {@link confirmBlocker} 的原因。 */
  private blocker(): ConfirmBlocker | 'busy' | null {
    if (this.input.busy) return 'busy';
    return confirmBlocker(this.items, this.selections, errorsOf(this.items, this.selections));
  }

  private render(): void {
    const focus = this.focused();
    this.parts.clear();
    const errors = errorsOf(this.items, this.selections);
    const nodes: HTMLElement[] = [];
    const notice = this.notice();
    if (notice) nodes.push(notice);
    if (this.input.readOnly) nodes.push(readOnlyNote());
    this.toolbarNode = this.toolbar();
    nodes.push(this.toolbarNode);
    if (!this.items.length) nodes.push(element('p', '没有需要处理的冲突了', 'text-sm text-base-content/70'));
    const list = element('ol', '', 'space-y-3');
    this.items.forEach((item, index) => list.append(this.item(item, index, errors.get(item.conflict.key))));
    this.footerNode = this.footer();
    nodes.push(list, this.footerNode);
    this.node.replaceChildren(...nodes);
    this.restore(focus);
  }

  /** 打字之后：各处的状态、原因、进度、批量与确认入口跟着变，控件本身不动。 */
  private refreshStatus(): void {
    const errors = errorsOf(this.items, this.selections);
    for (const item of this.items) {
      const part = this.parts.get(item.conflict.key);
      if (part) this.refreshItem(item, part, errors.get(item.conflict.key));
    }
    const toolbar = this.toolbar();
    this.toolbarNode?.replaceWith(toolbar);
    this.toolbarNode = toolbar;
    const footer = this.footer();
    this.footerNode?.replaceWith(footer);
    this.footerNode = footer;
  }

  private refreshItem(item: ConflictItem, part: ItemParts, error: string | undefined): void {
    const state = itemState(this.selections.get(item.conflict.key), error);
    part.item.dataset['conflictState'] = state;
    const next = stateBadge(state);
    part.stateBadge.replaceWith(next);
    part.stateBadge = next;
    if (part.error) {
      showToned(part.error, 'error', error === undefined ? '' : tx(error));
      part.error.hidden = error === undefined;
    }
    if (part.control && error !== undefined) part.control.setAttribute('aria-invalid', 'true');
    else part.control?.removeAttribute('aria-invalid');
  }

  private focused(): FocusMark | null {
    const active = document.activeElement as HTMLInputElement | null;
    const key = active && this.node.contains(active) ? active.dataset['focusKey'] : undefined;
    if (!active || key === undefined) return null;
    const text = active.tagName === 'INPUT' && ['text', 'search'].includes(active.type);
    return { key, start: text ? active.selectionStart : null, end: text ? active.selectionEnd : null };
  }

  private restore(focus: FocusMark | null): void {
    if (!focus) return;
    const target = [...this.node.querySelectorAll<HTMLInputElement>('[data-focus-key]')].find(
      node => node.dataset['focusKey'] === focus.key
    );
    if (!target) return;
    target.focus({ preventScroll: true });
    if (focus.start !== null) target.setSelectionRange(focus.start, focus.end);
  }

  /** 顶部的说明：确认被拒（主干刚有新版本）或重开时分支、目标一侧（主干或更新后的分支）已变化。 */
  private notice(): HTMLElement | null {
    if (!this.stale && !this.changed) return null;
    const node = element(
      'p',
      this.stale ? '主干刚有新版本：不再冲突的那处已移除，其余选择保留，请逐项重新确认'
      : this.input.target === 'successor' ?
        '分支或更新后的分支已变化：三个值都没变的选择保留并标「待重新确认」，值变了的已清空，请逐项确认'
      : '分支或主干已变化：三个值都没变的选择保留并标「待重新确认」，值变了的已清空，请逐项确认',
      'rounded-box border border-warning/60 bg-warning/10 px-3 py-2 text-sm'
    );
    node.setAttribute('role', 'status');
    node.dataset['testid'] = 'conflict-notice';
    node.dataset['reason'] = this.stale ? 'stale' : 'changed';
    return node;
  }

  /** 进度与两个批量按钮（按钮上写明将填的处数，没有未处理的时保留、写明原因）。 */
  private toolbar(): HTMLElement {
    const bar = element('div', '', 'flex flex-wrap items-center justify-between gap-2');
    const progress = progressOf(this.items, this.selections, errorsOf(this.items, this.selections));
    const text =
      progress.total > 0 && progress.resolved === progress.total ?
        tx('{v0} 处冲突都已处理', { v0: progress.total })
      : tx('已处理 {v0} / {v1} 处', { v0: progress.resolved, v1: progress.total });
    const line = element('p', text, 'text-sm font-medium', true);
    line.setAttribute('role', 'status');
    line.dataset['testid'] = 'conflict-progress';
    bar.append(line);
    if (this.input.readOnly) return bar;
    const rest = restCount(this.items, this.selections);
    const actions = element('div', '', 'flex flex-wrap gap-2');
    const reason = element('span', '没有未处理的冲突', 'sr-only');
    reason.id = `${this.prefix}-rest-reason`;
    for (const [choice, label] of [
      ['source', sideWords[this.input.side].rest],
      ['target', targetWords[this.input.target ?? 'main'].rest]
    ] as const) {
      const node = button(tx(label, { v0: rest }), () => (rest ? this.fill(choice) : undefined), false, {
        size: 'xs',
        literal: true,
        testid: `conflict-rest-${choice}`
      });
      node.dataset['focusKey'] = `rest-${choice}`;
      if (!rest) gate(node, reason.id);
      actions.append(node);
    }
    if (!rest) actions.append(reason);
    bar.append(actions);
    return bar;
  }

  /** 一处冲突：标题（记录标题 · 字段标签）、状态、三个值或整条记录的说明、选择或只读的当前选择。 */
  private item(item: ConflictItem, index: number, error: string | undefined): HTMLElement {
    const key = item.conflict.key;
    const selection = this.selections.get(key);
    const node = element('li', '', 'space-y-3 rounded-box border border-base-300 bg-base-100 p-3');
    node.tabIndex = -1;
    node.dataset['testid'] = 'conflict-item';
    node.dataset['conflictKey'] = key;
    node.dataset['conflictKind'] = item.kind;
    node.dataset['conflictState'] = itemState(selection, error);
    const titleId = `${this.prefix}-title-${index}`;
    const bodyId = `${this.prefix}-body-${index}`;
    const head = element('div', '', 'flex flex-wrap items-start justify-between gap-2');
    const heading = userElement('h3', this.place(item), 'min-w-0 break-words text-sm font-semibold');
    heading.id = titleId;
    const state = stateBadge(itemState(selection, error));
    head.append(heading, state);
    node.append(head, item.kind === 'field' ? this.values(item, bodyId) : this.recordBody(item, bodyId));
    if (this.input.readOnly) {
      node.append(this.readOnlyChoice(item, selection));
      this.parts.set(key, { item: node, stateBadge: state, error: null, control: null });
      return node;
    }
    node.append(this.choices(item, index, titleId, bodyId));
    const custom = selection?.choice === 'custom' ? this.custom(item, selection, error) : null;
    if (custom) node.append(custom.box);
    if (selection?.recheck) node.append(this.reconfirmButton(item));
    this.parts.set(key, {
      item: node,
      stateBadge: state,
      error: custom?.error ?? null,
      control: custom?.control ?? null
    });
    return node;
  }

  /** 一处冲突在界面上的位置：「记录标题 · 字段标签」，整条记录的冲突写「整条记录」。 */
  private place(item: ConflictItem): string {
    const what =
      item.conflict.field === null ?
        tx('整条记录')
      : tx(fieldText(this.input.schema, item.entity, item.conflict.field));
    return `${item.title} · ${what}`;
  }

  /** 按标识找关联的对方：三方内容里依次找，都没有时交给调用方的查找函数。 */
  private find(id: string): DataRow | undefined {
    const { base, source, target } = this.input.records;
    return rowAt(source, id) ?? rowAt(target, id) ?? rowAt(base, id) ?? this.input.lookup?.(id);
  }

  /** 一个取值在面板上的写法：与差异表同一套（`cellText()`）。 */
  private text(records: Records, entity: string, field: string, value: Value | undefined): string {
    return cellText(this.input.schema, records, entity, field, value, id => this.find(id));
  }

  /** 字段冲突的三个值：共同起点、我的（分支的）、主干的，写法与差异表相同（`cellText()`）。 */
  private values(item: ConflictItem, id: string): HTMLElement {
    const list = element('dl', '', 'grid gap-2 text-sm sm:grid-cols-3');
    list.id = id;
    list.dataset['testid'] = 'conflict-values';
    const { base, source, target } = this.input.records;
    const field = item.conflict.field!;
    for (const [side, label, records, value] of [
      ['base', '共同起点', base, item.conflict.base],
      ['source', sideWords[this.input.side].value, source, item.conflict.source],
      ['target', targetWords[this.input.target ?? 'main'].value, target, item.conflict.target]
    ] as const) {
      const cell = element('div', '', 'rounded-field bg-base-200 px-3 py-2');
      cell.dataset['side'] = side;
      cell.append(
        element('dt', label, 'text-xs text-base-content/70'),
        userElement('dd', this.text(records, item.entity, field, asValue(value)), 'break-words')
      );
      list.append(cell);
    }
    return list;
  }

  /** 整条记录的冲突：哪一方删除、哪一方改了哪些字段（字段标签与改前、改后），双方新建时写明哪些字段不同。 */
  private recordBody(item: ConflictItem, id: string): HTMLElement {
    const box = element('div', '', 'space-y-2');
    box.id = id;
    const successor = this.input.target === 'successor';
    const words = { ...sideWords[this.input.side], ...(successor && successorRecordWords) };
    const other = targetWords[this.input.target ?? 'main'];
    const base = asRow(item.conflict.base);
    const source = asRow(item.conflict.source);
    const target = asRow(item.conflict.target);
    const { records } = this.input;
    const shape =
      item.kind === 'source-deleted' ?
        {
          text: words.deleted,
          before: base,
          after: target,
          heads: ['改前', '改后'],
          from: records.base,
          to: records.target
        }
      : item.kind === 'target-deleted' ?
        {
          text: words.changed,
          before: base,
          after: source,
          heads: ['改前', '改后'],
          from: records.base,
          to: records.source
        }
      : {
          text: '双方各自新建了这条记录，下列字段不同',
          before: source,
          after: target,
          heads: [words.value, other.value],
          from: records.source,
          to: records.target
        };
    const summary = element('p', shape.text, 'text-sm');
    summary.dataset['testid'] = 'conflict-record-summary';
    const table = element('table', '', 'table table-sm');
    table.dataset['testid'] = 'conflict-record-fields';
    const head = element('tr');
    head.append(...['字段', ...shape.heads].map(text => element('th', text)));
    const body = element('tbody');
    for (const name of changedFields(this.input.schema, shape.before, shape.after)) {
      const row = element('tr');
      row.append(
        element('td', tx(fieldText(this.input.schema, item.entity, name))),
        userElement('td', this.text(shape.from, item.entity, name, shape.before?.fields[name])),
        userElement('td', this.text(shape.to, item.entity, name, shape.after?.fields[name]))
      );
      body.append(row);
    }
    const thead = element('thead');
    thead.append(head);
    table.append(thead, body);
    box.append(summary, tableFrame(table, tx('{v0} 的字段差异', { v0: item.title }), item.conflict.key));
    return box;
  }

  /** 处理方式的单选组：以记录标题与字段标签命名，三个值（或整条记录的说明）作为它的说明。 */
  private choices(item: ConflictItem, index: number, titleId: string, bodyId: string): HTMLElement {
    const group = element('div', '', 'flex flex-wrap items-start gap-x-5 gap-y-2');
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-labelledby', titleId);
    group.setAttribute('aria-describedby', bodyId);
    const selection = this.selections.get(item.conflict.key);
    for (const option of optionsOf(item.kind, this.input.side, this.input.target ?? 'main'))
      group.append(this.option(item, option, `${this.prefix}-choice-${index}`, selection));
    return group;
  }

  private option(item: ConflictItem, option: ChoiceOption, name: string, selection: Selection | undefined) {
    const wrap = element('div', '', 'space-y-1');
    wrap.dataset['choice'] = option.choice;
    const label = element('label', '', 'flex cursor-pointer items-center gap-2 text-sm');
    const radio = element('input', '', 'radio radio-sm');
    radio.type = 'radio';
    radio.name = name;
    radio.value = option.choice;
    radio.checked = selection?.choice === option.choice;
    radio.dataset['testid'] = option.choice === 'custom' ? 'conflict-custom' : `conflict-use-${option.choice}`;
    radio.dataset['focusKey'] = `${item.conflict.key}|${option.choice}`;
    radio.addEventListener('change', () => this.choose(item, option.choice));
    label.append(radio, element('span', option.label));
    wrap.append(label);
    if (deleteChoice(item.kind) === option.choice) {
      const impact = this.impact(item);
      if (impact) wrap.append(impact);
    }
    return wrap;
  }

  /** 会删掉这条记录的选项旁写明仍关联到它的记录：总数与至多 5 条标题。 */
  private impact(item: ConflictItem): HTMLElement | null {
    const { total, rows } = relationImpact(this.input.schema, this.input.records, item.conflict.recordId);
    if (!total) return null;
    const model = schemaModel(this.input.schema);
    const box = element('div', '', 'ms-6 space-y-1 text-xs');
    box.dataset['testid'] = 'conflict-impact';
    const list = element('ul', '', 'list-disc ps-4');
    for (const [id, row] of rows) list.append(userElement('li', titleOf(model.entity(row.entity), id, row)));
    box.append(toned('p', tx('删除后仍有 {v0} 条记录关联到它：', { v0: total }), 'warning'), list);
    return box;
  }

  /** 手动填写：按字段类型的控件、可为空的字段的「清空」、写在控件旁的原因。 */
  private custom(item: ConflictItem, selection: Selection, error: string | undefined) {
    const target = customTarget(item);
    if (!target) return null;
    const key = item.conflict.key;
    const box = element('div', '', 'ms-6 space-y-1.5');
    const errorNode = toned('p', error === undefined ? '' : tx(error), 'error', 'text-xs');
    errorNode.id = `${this.prefix}-error-${this.items.indexOf(item)}`;
    errorNode.dataset['testid'] = 'conflict-custom-error';
    errorNode.setAttribute('aria-live', 'polite');
    errorNode.hidden = error === undefined;
    const label = tx('{v0}的手动填写', { v0: tx(fieldText(this.input.schema, item.entity, target.field.name)) });
    const controls = selection.cleared ? [] : this.control(item, target.field, selection.raw ?? '', label);
    const control = controls.find(node => node.dataset['testid'] === 'conflict-custom-input') ?? null;
    if (control) {
      control.setAttribute('aria-describedby', errorNode.id);
      if (error !== undefined) control.setAttribute('aria-invalid', 'true');
    }
    box.append(...controls);
    if (emptiable(target.field) && target.field.target === undefined) {
      const clear = checkbox('清空这个字段', selection.cleared === true);
      clear.control.dataset['testid'] = 'conflict-custom-clear';
      clear.control.dataset['focusKey'] = `${key}|clear`;
      clear.control.addEventListener('change', () => this.clear(item, clear.control.checked));
      box.append(clear.wrapper);
    }
    box.append(errorNode);
    return { box, error: errorNode, control };
  }

  /** 按字段类型的控件（`controlOf()`）：文本框、带范围的数字框、日期或日期时间、是与否、枚举下拉、按标题检索的记录选择。 */
  private control(item: ConflictItem, field: RecordField, raw: string, label: string): HTMLElement[] {
    const kind = controlOf(field);
    if (kind === 'record') return this.recordPicker(item, field, raw, label);
    if (kind === 'boolean' || kind === 'enum') {
      const select = element('select', '', 'select select-sm w-full max-w-md text-sm');
      select.append(option('', tx('请选择')), ...choicesOf(field).map(([value, text]) => option(value, text)));
      select.value = raw;
      return [this.bind(item, select, label, 'change')];
    }
    const input = element('input', '', 'input input-sm w-full max-w-md text-sm');
    input.type = { text: 'text', number: 'number', date: 'date', datetime: 'datetime-local' }[kind];
    if (kind === 'number') numberBounds(input, field);
    input.value = raw;
    return [this.bind(item, input, label, 'input')];
  }

  /** 关联：按标题检索的记录选择，候选是分支与主干里该实体的记录；可为空的多一个「（不关联）」。选中的那条始终留在列表里。 */
  private recordPicker(item: ConflictItem, field: RecordField, raw: string, label: string): HTMLElement[] {
    const candidates = this.candidates(field.target!);
    const search = element('input', '', 'input input-sm w-full max-w-md text-sm');
    search.type = 'search';
    search.placeholder = tx('按标题检索');
    search.setAttribute('aria-label', tx('按标题检索{v0}', { v0: label }));
    search.dataset['testid'] = 'conflict-custom-search';
    search.dataset['focusKey'] = `${item.conflict.key}|search`;
    const select = element('select', '', 'select select-sm w-full max-w-md text-sm');
    const empty = option('', tx(emptiable(field) ? '（不关联）' : '请选择记录'));
    const fill = (current: string) => {
      const text = search.value.trim();
      const shown = candidates.filter(([id, title]) => id === current || !text || title.includes(text));
      select.replaceChildren(empty, ...shown.map(([id, title]) => option(id, title)));
      select.value = current;
    };
    fill(raw);
    search.addEventListener('input', () => fill(select.value));
    return [search, this.bind(item, select, label, 'change')];
  }

  /**
   * 一个实体在分支与主干里的记录（标识与标题），按标题排序；同名的按标识排序加序号，序号与差异表同一个词条（`{v0}（{v1}）`），
   * 英文界面里两处写法相同。
   */
  private candidates(entity: string): [string, string][] {
    const model = schemaModel(this.input.schema);
    const merged: Records = { ...this.input.records.target, ...this.input.records.source };
    const entries = Object.entries(merged)
      .filter(([, row]) => row.entity === entity)
      .map(([id, row]) => [id, titleOf(model.entity(entity), id, row)] as [string, string])
      .sort((a, b) => collator.compare(a[1], b[1]) || (a[0] < b[0] ? -1 : 1));
    return entries.map(([id, title]) => {
      const same = entries.filter(entry => entry[1] === title);
      if (same.length < 2) return [id, title];
      return [id, tx('{v0}（{v1}）', { v0: title, v1: same.findIndex(entry => entry[0] === id) + 1 })];
    });
  }

  /** 手动填写的取值控件：可访问名称、标识与焦点键，有输入就更新状态。 */
  private bind<T extends HTMLInputElement | HTMLSelectElement>(
    item: ConflictItem,
    control: T,
    label: string,
    event: 'input' | 'change'
  ): T {
    control.setAttribute('aria-label', label);
    control.dataset['testid'] = 'conflict-custom-input';
    control.dataset['focusKey'] = `${item.conflict.key}|input`;
    control.addEventListener(event, () => this.typed(item, control.value));
    return control;
  }

  /** 待重新确认的那一处：「确认这处选择」保留原选择并清掉标记。 */
  private reconfirmButton(item: ConflictItem): HTMLElement {
    const node = button('确认这处选择', () => this.reconfirm(item), false, {
      size: 'xs',
      tone: 'ghost',
      icon: 'check',
      testid: 'conflict-reconfirm'
    });
    node.dataset['focusKey'] = `${item.conflict.key}|reconfirm`;
    return node;
  }

  /** 只读时这一处的当前选择：尚未处理，或选了什么（手动填写显示所填的值）。 */
  private readOnlyChoice(item: ConflictItem, selection: Selection | undefined): HTMLElement {
    const found = this.input.resolutions.find(resolution => resolution.key === item.conflict.key);
    const option = optionsOf(item.kind, this.input.side, this.input.target ?? 'main').find(
      entry => entry.choice === selection?.choice
    );
    const node =
      !selection || !option ? element('p', '尚未处理', 'text-sm')
      : selection.choice === 'custom' ?
        withUserContent(
          '选择：手动填写，取值 {v0}',
          { v0: this.text(this.input.records.source, item.entity, item.conflict.field!, asValue(found?.value)) },
          'v0',
          'block text-sm'
        )
      : element('p', tx('选择：{v0}', { v0: tx(option.label) }), 'text-sm', true);
    node.dataset['testid'] = 'conflict-choice';
    return node;
  }

  /** 底部：确认停用时的原因与「转到这一处」，取消与确认（只读时只有关闭）。 */
  private footer(): HTMLElement {
    const bar = element('div', '', 'space-y-2 border-t border-base-300 pt-3');
    const actions = element('div', '', 'flex flex-wrap items-center justify-end gap-2');
    const close = button(this.input.readOnly ? '关闭' : '取消', () => this.actions.cancel(), false, {
      tone: 'ghost',
      testid: 'conflict-cancel'
    });
    if (this.input.readOnly) {
      actions.append(close);
      bar.append(actions);
      return bar;
    }
    const blocker = this.blocker();
    const confirm = button(
      wordsOf(this.input).confirm,
      () => (blocker ? undefined : this.actions.confirm(resolutionsOf(this.items, this.selections))),
      false,
      { tone: 'primary', icon: 'list-checks', testid: 'conflict-confirm' }
    );
    confirm.dataset['focusKey'] = 'confirm';
    actions.append(close, confirm);
    if (blocker) bar.append(this.blockerNote(blocker, confirm));
    bar.append(actions);
    return bar;
  }

  /** 确认停用的原因（写在入口上方、经 `aria-describedby` 读出），能指向某一处时给「转到这一处」。 */
  private blockerNote(blocker: ConfirmBlocker | 'busy', confirm: HTMLButtonElement): HTMLElement {
    const box = element('div', '', 'flex flex-wrap items-center justify-end gap-2 text-sm');
    const reason = this.reasonOf(blocker);
    reason.id = `${this.prefix}-confirm-reason`;
    reason.dataset['testid'] = 'conflict-confirm-reason';
    gate(confirm, reason.id);
    box.append(reason);
    if (blocker === 'busy') return box;
    const goto = button('转到这一处', () => this.focusConflict(blocker.key), false, {
      size: 'xs',
      tone: 'ghost',
      testid: 'conflict-goto'
    });
    goto.dataset['focusKey'] = 'goto';
    box.append(goto);
    return box;
  }

  private reasonOf(blocker: ConfirmBlocker | 'busy'): HTMLElement {
    const style = 'text-base-content/80';
    if (blocker === 'busy') return element('p', '正在刷新合并预览，稍后再确认', style);
    if (blocker.reason === 'invalid') {
      const item = this.items.find(entry => entry.conflict.key === blocker.key)!;
      return withUserContent(
        '「{v0}」的手动填写有误：{v1}',
        { v0: this.place(item), v1: tx(blocker.message) },
        'v0',
        style
      );
    }
    const { open, recheck } = blocker;
    const text =
      !recheck ? tx('还有 {v0} 处冲突未处理', { v0: open })
      : !open ? tx('还有 {v0} 处待重新确认', { v0: recheck })
      : tx('还差 {v0} 处：{v1} 处未处理，{v2} 处待重新确认', { v0: open + recheck, v1: open, v2: recheck });
    return element('p', text, style, true);
  }
}

/** 手动填写第一次打开时带出的原文：分支一侧的取值；没有时为空。 */
function seedRaw(item: ConflictItem): { raw: string; cleared: boolean } {
  const value = asValue(item.conflict.source);
  return item.field && value !== undefined && value !== null ? rawOf(item.field, value) : { raw: '', cleared: false };
}

/** 是与否、枚举的选项：枚举有选项文字时显示选项文字，没有时显示枚举值。 */
function choicesOf(field: RecordField): [string, string][] {
  const { descriptor } = field;
  if (descriptor.valueType === 'boolean')
    return [
      ['true', tx('是')],
      ['false', tx('否')]
    ];
  return (descriptor.enum ?? []).map(value => {
    const label = descriptor.options?.[value]?.label;
    return [value, label === undefined ? value : tx(label)];
  });
}

/** 带数值边界的格式：数值、货币、百分比、评分与时长。 */
type NumericFormat = Extract<FieldFormat, { kind: 'currency' | 'duration' | 'number' | 'percentage' | 'rating' }>;
const numericKinds: readonly string[] = ['currency', 'duration', 'number', 'percentage', 'rating'];
const isNumeric = (format: FieldFormat | undefined): format is NumericFormat =>
  format !== undefined && numericKinds.includes(format.kind);

/** 数字框的最小值、最大值与步长：取字段数值格式里的；没写步长时整数为 1，其余不限。 */
function numberBounds(input: HTMLInputElement, field: RecordField): void {
  const format = field.descriptor.format;
  const bounds = isNumeric(format) ? format : undefined;
  if (bounds?.min !== undefined) input.min = String(bounds.min);
  if (bounds?.max !== undefined) input.max = String(bounds.max);
  const fallbackStep = field.descriptor.valueType === 'integer' ? '1' : 'any';
  input.step = bounds?.step === undefined ? fallbackStep : String(bounds.step);
}

function option(value: string, text: string): HTMLOptionElement {
  const node = element('option', text);
  node.value = value;
  return node;
}

function stateBadge(state: ItemState): HTMLElement {
  const node = badge(stateBadges[state].text, stateBadges[state].tone);
  node.dataset['testid'] = 'conflict-state';
  return node;
}

/** 只读呈现的说明：谁可以处理。 */
function readOnlyNote(): HTMLElement {
  const node = element(
    'p',
    '只有分支所有者与有合并权的成员可以处理冲突；这里只显示三方的取值与各处的选择',
    'rounded-box bg-base-200 px-3 py-2 text-sm text-base-content/80'
  );
  node.setAttribute('role', 'note');
  node.dataset['testid'] = 'conflict-readonly-note';
  return node;
}

/** 做不了时保留、可聚焦的入口：`aria-disabled`，原因经 `aria-describedby` 读出（同 `elements.ts` 的 `button()` 约定）。 */
function gate(node: HTMLButtonElement, reasonId: string): void {
  node.setAttribute('aria-disabled', 'true');
  node.setAttribute('aria-describedby', reasonId);
  node.classList.add('btn-disabled', 'pointer-events-auto');
}

/** {@link openConflictDialog} 的句柄。 */
export interface ConflictDialog {
  readonly panel: ConflictPanel;
  /** 关闭并移除对话框。 */
  close(): void;
  /** 对话框已关闭（Esc、取消、或确认成功后由调用方关闭）。 */
  readonly closed: boolean;
}

/**
 * 在模态对话框里打开冲突处理面板（`conflict-dialog`，`elements.ts` 的 `modal()`）：可以改值时标题是「处理冲突」，只读时是「查看冲突」。
 *
 * @param confirm - 确认：交出全部选择；调用方发命令，成功后关闭并清除草稿，被以 stale 拒绝时调 `panel.markStale()`
 * @param focusKey - 打开后定位到的那一处
 * @param onCancel - 取消（含 Esc、标题栏的「关闭」与协作界面卸载）之后通知调用方一次（更新分支据它零变化地结束）；确认之后由调用方
 *   经句柄关闭，不通知
 */
export function openConflictDialog(
  input: ConflictPanelInput,
  confirm: (resolutions: Resolution[]) => Promise<unknown>,
  focusKey?: string,
  onCancel?: () => void
): ConflictDialog {
  const scene = input.scene ?? 'change-request';
  const { dialog, box, close } = modal(input.readOnly ? '查看冲突' : '处理冲突', {
    icon: 'git-compare',
    wide: true,
    description: wordsOf(input).description
  });
  dialog.dataset['testid'] = 'conflict-dialog';
  dialog.dataset['scene'] = scene;
  dialog.dataset['target'] = input.target ?? 'main';
  let settled = false;
  const cancelled = () => {
    if (settled) return;
    settled = true;
    onCancel?.();
  };
  dialog.addEventListener('cancel', cancelled);
  dialog.addEventListener('close', cancelled);
  const panel = new ConflictPanel(input, { confirm, cancel: close });
  box.append(panel.node);
  dialog.showModal();
  if (focusKey) panel.focusConflict(focusKey);
  return {
    panel,
    close: () => {
      settled = true;
      close();
    },
    get closed() {
      return !dialog.isConnected;
    }
  };
}
