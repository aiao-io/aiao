/**
 * 「我的修改」页改动清单（2026-12-10）：树形或列表两种视图，虚拟滚动，键盘与无障碍属性。修改页签（待推送的记录）与历史页签的版本详情
 * （这个版本改动的记录）共用这一份（2026-12-11 用户要求两个页签复用改动的分类与详情）。
 *
 * @remarks
 * 视图与节点序列见 `my-changes-tree.ts`，滚动窗口见 `virtual-list.ts`。每一行固定 32px，只渲染视口附近的行，所以修改再多也不卡；
 * 光标所在的节点（选中的记录或键盘走到的文件夹）一直留在文档里，Tab 序列不断。树形用 `role="tree"` 与 `treeitem`（带层级与位置），列表用 `role="listbox"` 与
 * `option`；因为行不全在文档里，位置经 `aria-setsize`、`aria-posinset` 写明。键盘：上下方向键、Home、End 走节点（走到记录就选中它，走到文件夹只移动光标），
 * 树形里 → 展开、← 折叠或回到所在文件夹，回车与空格打开记录（窄屏进入详情）或展开、折叠文件夹。
 * 清单本身没有状态：选中、光标、折叠与视图都在 {@link ChangesListState} 里，由页面保管、每次重绘时传进来；动作经 {@link ChangesListHandlers} 交回页面
 * （{@link changesListHandlers} 把它们接到状态上）。
 */
import { element, userElement } from './elements.js';
import { icon } from './icons.js';
import {
  folderIndexOf,
  folderKey,
  nodeFocusKey,
  type ChangeNode,
  type ChangeRecord,
  type ChangesView
} from './my-changes-tree.js';
import type { PendingOperation } from './pending-rows.js';
import { tx } from './translate.js';
import { mountVirtualList } from './virtual-list.js';

/** 清单每一行的固定高度（px）。 */
export const changeRowHeight = 32;

/** 清单交回页面的动作。 */
export interface ChangesListHandlers {
  /** 选中一条记录；`open` 为真时是「打开」（回车、空格、点击），窄屏进入详情 */
  select(key: string, open: boolean): void;
  /** 展开或折叠一个实体的文件夹 */
  toggle(entity: string): void;
  /** 光标移到另一个节点（焦点键）：记录同时被选中，文件夹只移动光标 */
  focusNode(focusKey: string): void;
}

/** {@link changesList} 的选项。 */
export interface ChangesListOptions<T extends ChangeRecord = ChangeRecord> {
  /** 要显示的节点序列 */
  readonly nodes: readonly ChangeNode<T>[];
  readonly view: ChangesView;
  /** 清单的无障碍名称（已翻译） */
  readonly label: string;
  /** 选中的记录（{@link ChangeRecord.key}） */
  readonly selectedKey: string | null;
  /** 光标所在节点的焦点键；没有时取选中的记录，再没有取第一个节点 */
  readonly cursorKey: string | null;
  /** 记录的显示名（用户内容，原样显示） */
  readonly nameOf: (row: T) => string;
  /** 实体的显示名（已翻译） */
  readonly entityName: (entity: string) => string;
  readonly handlers: ChangesListHandlers;
  /** 滚动视口；缺省取离清单最近的、真的在滚动的祖先 */
  readonly scroller?: () => HTMLElement | null;
  /** 视口外上下各多渲染几行；缺省取虚拟列表的默认值 */
  readonly overscan?: number;
}

/** 一份清单。 */
export interface ChangesList {
  /** 清单元素（`data-testid="my-changes-list"`）：放进页面之后调用 {@link ChangesList.connect} */
  readonly element: HTMLElement;
  /**
   * 放进文档之后调用：渲染窗口、监听滚动。
   *
   * @param revealKey - 要滚进视口的节点（焦点键）；不给时保持当前的滚动位置
   */
  connect(revealKey?: string | null): void;
  /** 取消监听、清空窗口 */
  dispose(): void;
}

const rowClasses =
  'flex h-8 min-w-0 cursor-pointer items-center gap-2 border-b border-l-2 border-base-300 border-l-transparent pe-3 text-sm hover:bg-base-200/70 aria-selected:border-l-primary aria-selected:bg-primary/10 aria-selected:font-medium';
const folderClasses =
  'flex h-8 min-w-0 cursor-pointer items-center gap-1.5 border-b border-base-300 bg-base-200/40 px-3 text-xs font-semibold text-base-content/70 hover:bg-base-200/70';

/**
 * 修改状态的方块（照 GitHub Desktop：新增绿、修改黄、删除红），读屏读出状态词。
 *
 * @param kind - 记录的操作
 * @returns 方块
 */
export function statusMark(kind: PendingOperation): HTMLElement {
  const marks = {
    insert: { name: 'square-plus', tone: 'text-success', label: '新增' },
    update: { name: 'square-dot', tone: 'text-warning', label: '修改' },
    delete: { name: 'square-minus', tone: 'text-error', label: '删除' },
    'insert-delete': { name: 'square-minus', tone: 'text-base-content/50', label: '新增后又删除' }
  } as const;
  const mark = marks[kind];
  const node = element('span', '', `inline-flex shrink-0 items-center ${mark.tone}`);
  node.dataset['operation'] = kind;
  node.title = tx(mark.label);
  node.append(icon(mark.name, 'size-4'), element('span', mark.label, 'sr-only'));
  return node;
}

/**
 * 创建改动清单。
 *
 * @param options - 节点、视图、选中与光标，以及交回页面的动作
 * @returns 清单
 */
export function changesList<T extends ChangeRecord>(options: ChangesListOptions<T>): ChangesList {
  const { nodes, view, handlers } = options;
  const tree = view === 'tree';
  const indexOfKey = (focusKey: string | null) =>
    focusKey === null ? -1 : nodes.findIndex(node => nodeFocusKey(node) === focusKey);
  /** 在 Tab 序列里的节点：光标所在的，没有时是选中的记录，再没有是第一个。 */
  const current = (): number => {
    const byCursor = indexOfKey(options.cursorKey);
    if (byCursor >= 0) return byCursor;
    const bySelected = options.selectedKey === null ? -1 : indexOfKey(`row:${options.selectedKey}`);
    return (
      bySelected >= 0 ? bySelected
      : nodes.length ? 0
      : -1
    );
  };

  const folder = (node: Extract<ChangeNode<T>, { kind: 'folder' }>, tabbable: boolean): HTMLElement => {
    const item = element('div', '', folderClasses);
    item.setAttribute('role', 'treeitem');
    item.setAttribute('aria-expanded', String(node.expanded));
    item.setAttribute('aria-level', '1');
    item.setAttribute('aria-setsize', String(node.setsize));
    item.setAttribute('aria-posinset', String(node.posinset));
    item.dataset['testid'] = 'my-changes-folder';
    item.dataset['entity'] = node.entity;
    item.dataset['focusKey'] = nodeFocusKey(node);
    item.tabIndex = tabbable ? 0 : -1;
    item.append(
      icon(node.expanded ? 'chevron-down' : 'chevron-right', 'size-3.5'),
      element(
        'span',
        tx('{v0}（{v1}）', { v0: options.entityName(node.entity), v1: node.total }),
        'min-w-0 flex-1 truncate',
        true
      )
    );
    item.addEventListener('click', () => handlers.toggle(node.entity));
    return item;
  };

  const record = (node: Extract<ChangeNode<T>, { kind: 'row' }>, tabbable: boolean): HTMLElement => {
    const { row } = node;
    const item = element('div', '', `${rowClasses} ${node.level === 2 ? 'ps-8' : 'ps-3'}`);
    item.setAttribute('role', tree ? 'treeitem' : 'option');
    item.setAttribute('aria-selected', String(row.key === options.selectedKey));
    if (tree) item.setAttribute('aria-level', String(node.level));
    item.setAttribute('aria-setsize', String(node.setsize));
    item.setAttribute('aria-posinset', String(node.posinset));
    item.dataset['testid'] = 'my-changes-row';
    item.dataset['entity'] = row.entity;
    item.dataset['recordId'] = row.recordId;
    item.dataset['operation'] = row.operation;
    item.dataset['key'] = row.key;
    item.dataset['focusKey'] = nodeFocusKey(node);
    item.tabIndex = tabbable ? 0 : -1;
    item.append(userElement('span', options.nameOf(row), 'min-w-0 flex-1 truncate'));
    // 列表里没有文件夹，实体名写在每一行上（照 VS Code 列表视图里文件名后面淡色的路径）
    if (!tree)
      item.append(
        element(
          'span',
          options.entityName(row.entity),
          'max-w-[45%] shrink-0 truncate text-xs text-base-content/70',
          true
        )
      );
    item.append(statusMark(row.operation));
    item.addEventListener('click', () => handlers.select(row.key, true));
    return item;
  };

  const virtual = mountVirtualList({
    count: nodes.length,
    rowHeight: changeRowHeight,
    pinned: () => [current()],
    ...(options.scroller ? { scroller: options.scroller } : {}),
    ...(options.overscan === undefined ? {} : { overscan: options.overscan }),
    render: index => {
      const node = nodes[index];
      const tabbable = index === current();
      return node.kind === 'folder' ? folder(node, tabbable) : record(node, tabbable);
    }
  });
  const list = virtual.element;
  list.dataset['testid'] = 'my-changes-list';
  list.setAttribute('role', tree ? 'tree' : 'listbox');
  list.setAttribute('aria-label', options.label);

  list.addEventListener('keydown', event => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-focus-key]');
    if (!target || !list.contains(target)) return;
    const index = indexOfKey(target.dataset['focusKey'] ?? null);
    if (index < 0) return;
    const node = nodes[index];
    const go = (to: number) => handlers.focusNode(nodeFocusKey(nodes[Math.min(nodes.length - 1, Math.max(0, to))]));
    switch (event.key) {
      case 'ArrowDown':
        go(index + 1);
        break;
      case 'ArrowUp':
        go(index - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(nodes.length - 1);
        break;
      case 'ArrowRight':
        if (!tree || node.kind !== 'folder') return;
        if (node.expanded) go(index + 1);
        else handlers.toggle(node.entity);
        break;
      case 'ArrowLeft': {
        if (!tree) return;
        if (node.kind === 'folder') {
          if (!node.expanded) return;
          handlers.toggle(node.entity);
          break;
        }
        const parent = folderIndexOf(nodes, index);
        if (parent < 0) return;
        go(parent);
        break;
      }
      case 'Enter':
      case ' ':
        if (node.kind === 'folder') handlers.toggle(node.entity);
        else handlers.select(node.key, true);
        break;
      default:
        return;
    }
    event.preventDefault();
  });

  return {
    element: list,
    connect(revealKey) {
      virtual.connect();
      const index = indexOfKey(revealKey ?? null);
      if (index >= 0) virtual.reveal(index);
    },
    dispose: () => virtual.dispose()
  };
}

// —— 清单的状态与动作（两个页签共用）——

/** 清单的视图在本机的记忆键（只是本机的偏好，读写失败时用默认值：树形）。两个页签共用同一个视图。 */
const viewKey = 'rxdb-admin.my-changes.view';

/**
 * 读本机记住的清单视图。
 *
 * @returns 视图；没记过或读不到时是树形
 */
export function storedView(): ChangesView {
  try {
    return window.localStorage.getItem(viewKey) === 'list' ? 'list' : 'tree';
  } catch {
    return 'tree';
  }
}

function rememberView(mode: ChangesView): void {
  try {
    window.localStorage.setItem(viewKey, mode);
  } catch {
    // 本机记不住时只是下次回到树形
  }
}

/** 清单的状态：页面（修改页签、历史页签的版本详情）各持一份，每次重绘时传给清单。 */
export interface ChangesListState {
  /** 视图：树形（按实体分文件夹）或列表，记在本机 */
  mode: ChangesView;
  /** 选中的记录（{@link ChangeRecord.key}） */
  selected: string | null;
  /** 光标所在的节点（焦点键）：键盘走到文件夹时选中的记录不变，光标停在文件夹上 */
  cursor: string | null;
  /** 树形里折叠着的实体 */
  collapsed: Set<string>;
  /** 下一次渲染要滚进视口的节点（焦点键），渲染之后由页面清掉 */
  reveal: string | null;
}

/**
 * 新的清单状态：视图取本机记住的。
 *
 * @returns 状态
 */
export function changesListState(): ChangesListState {
  return { mode: storedView(), selected: null, cursor: null, collapsed: new Set(), reveal: null };
}

/** {@link changesListHandlers} 要页面接的三件事。 */
export interface ChangesListHooks {
  /** 状态变了：页面重绘 */
  readonly redraw: () => void;
  /** 选中了一条记录之后（点、回车、键盘走到），在重绘之前；`open` 为真时是「打开」（窄屏进入详情） */
  readonly selected?: (key: string, open: boolean) => void;
  /** 重绘之后把焦点还给这个焦点键的节点（记录或文件夹） */
  readonly focus: (focusKey: string) => void;
}

/**
 * 把清单交回的动作接到状态上：选中、展开折叠与键盘走位都改状态、重绘、再把焦点放回去。
 *
 * @param state - 清单的状态
 * @param hooks - 页面的重绘、选中之后的反应与放回焦点
 * @returns 交给 {@link changesList} 的动作
 */
export function changesListHandlers(state: ChangesListState, hooks: ChangesListHooks): ChangesListHandlers {
  const select = (key: string, open: boolean) => {
    state.selected = key;
    state.cursor = `row:${key}`;
    state.reveal = state.cursor;
    hooks.selected?.(key, open);
    hooks.redraw();
    hooks.focus(state.cursor);
  };
  /** 光标移到另一个节点（键盘）：记录同时被选中、不进入详情，文件夹只移动光标。 */
  const focusNode = (focusKey: string) => {
    if (focusKey.startsWith('row:')) return select(focusKey.slice('row:'.length), false);
    state.cursor = focusKey;
    state.reveal = focusKey;
    hooks.redraw();
    hooks.focus(focusKey);
  };
  /** 展开或折叠一个实体的文件夹，光标落在这个文件夹上（折叠之后它下面的记录不在清单里了）。 */
  const toggle = (entity: string) => {
    if (!state.collapsed.delete(entity)) state.collapsed.add(entity);
    state.cursor = folderKey(entity);
    state.reveal = state.cursor;
    hooks.redraw();
    hooks.focus(state.cursor);
  };
  return { select, toggle, focusNode };
}

/**
 * 树形与列表的切换按钮（照 VS Code 源代码管理）：写的是点了之后的视图，图标按钮。切换后记在本机、光标清掉。
 *
 * @param state - 清单的状态
 * @param redraw - 页面重绘
 * @returns 按钮
 */
export function changesViewToggle(state: ChangesListState, redraw: () => void): HTMLElement {
  const tree = state.mode === 'tree';
  const label = tx(tree ? '以列表形式查看' : '以树形查看');
  const node = element('button', '', 'btn btn-ghost btn-sm btn-square');
  node.type = 'button';
  node.dataset['testid'] = 'my-changes-view-mode';
  node.dataset['mode'] = state.mode;
  node.dataset['focusKey'] = 'view-mode';
  node.setAttribute('aria-label', label);
  node.title = label;
  node.append(icon(tree ? 'list' : 'list-tree', 'size-4'));
  node.addEventListener('click', () => {
    state.mode = tree ? 'list' : 'tree';
    rememberView(state.mode);
    state.cursor = null;
    redraw();
  });
  return node;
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
 */
export function refocus(root: HTMLElement, key: string | undefined): void {
  if (!key) return;
  [...root.querySelectorAll<HTMLElement>('[data-focus-key]')].find(node => node.dataset['focusKey'] === key)?.focus();
}
