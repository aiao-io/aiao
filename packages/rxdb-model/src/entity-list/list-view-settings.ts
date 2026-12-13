import { FixedRowDrag, type FixedRowDragState } from '@aiao/utils';
import { applyPopoverPosition } from '../query-builder/utils/popover-position.js';
import { moveListViewItem } from './list-view.js';

/** 列表配置交互控制器使用的字段顺序与重排回调。 */
export interface ListViewSettingsControllerOptions {
  /** 当前字段序列，顺序与面板中的字段行一致。 */
  fields: () => readonly string[];
  /** 提交字段的新顺序。 */
  onReorder: (fields: string[]) => void;
  /** 定位由外部弹层接管时，关闭内部的 DOM 弹层监听。 */
  positionPopover?: boolean;
}

const FIELD_ROW_HEIGHT = 40;

type FieldDragPreview = {
  list: HTMLElement;
  position: string;
  placeholder: HTMLDivElement;
  row: HTMLElement;
  grabOffset: number;
};

/** 三框架共用的列表配置弹层定位、指针拖拽与键盘重排。 */
export class ListViewSettingsController {
  readonly #root: HTMLElement;
  readonly #options: ListViewSettingsControllerOptions;
  readonly #drag: FixedRowDrag<string>;
  #popover: HTMLElement | null = null;
  #preview: FieldDragPreview | undefined;
  #pointerY = 0;

  constructor(root: HTMLElement, options: ListViewSettingsControllerOptions) {
    this.#root = root;
    this.#options = options;
    this.#drag = new FixedRowDrag({
      rowHeight: FIELD_ROW_HEIGHT,
      scrollElement: () => this.#list().parentElement!,
      listElement: () => this.#list(),
      ids: options.fields,
      onChange: state => this.#showDrag(state),
      onDrop: ({ ids, fromIndex, toIndex }) => {
        if (fromIndex === toIndex) return;
        const reordered = [...ids];
        reordered.splice(toIndex, 0, ...reordered.splice(fromIndex, 1));
        options.onReorder(reordered);
      }
    });
    if (options.positionPopover !== false) {
      root.addEventListener('toggle', this.#onToggle, true);
      window.addEventListener('resize', this.#position);
      window.addEventListener('scroll', this.#position, true);
    }
    root.addEventListener('pointerdown', this.#onPointerDown);
    root.addEventListener('keydown', this.#onKeydown);
  }

  /** 释放弹层与拖拽监听，取消尚未提交的拖拽。 */
  dispose(): void {
    this.#drag.dispose();
    this.#popover = null;
    this.#root.removeEventListener('toggle', this.#onToggle, true);
    this.#root.removeEventListener('pointerdown', this.#onPointerDown);
    this.#root.removeEventListener('keydown', this.#onKeydown);
    window.removeEventListener('resize', this.#position);
    window.removeEventListener('scroll', this.#position, true);
  }

  /** 弹层关闭时丢弃尚未提交的拖拽。 */
  cancelDrag(): void {
    this.#drag.cancel();
  }

  readonly #position = (): void => {
    const panel = this.#popover;
    if (!panel) return;
    const trigger = panel.previousElementSibling as HTMLElement;
    const rect = trigger.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom;
    const available = below > 120 ? below : rect.top;
    panel.style.maxHeight = `${Math.max(0, Math.min(window.innerHeight * 0.6, available - 12))}px`;
    applyPopoverPosition(panel, rect, 4);
  };

  readonly #onToggle = (event: Event): void => {
    const panel = event.target as HTMLElement;
    if (!panel.hasAttribute('data-list-view-popover')) return;
    if ((event as ToggleEvent).newState === 'open') {
      this.#popover = panel;
      this.#position();
      return;
    }
    if (this.#popover !== panel) return;
    this.cancelDrag();
    this.#popover = null;
  };

  readonly #onPointerDown = (event: PointerEvent): void => {
    const handle = (event.target as HTMLElement).closest<HTMLElement>('[data-list-view-drag]');
    if (!handle || event.button !== 0 || this.#drag.dragging) return;
    this.#pointerY = event.clientY;
    const index = this.#options.fields().indexOf(handle.dataset['listViewDrag']!);
    this.#drag.start(event, index);
  };

  readonly #onKeydown = (event: KeyboardEvent): void => {
    const handle = (event.target as HTMLElement).closest<HTMLElement>('[data-list-view-drag]');
    if (!handle || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const fields = this.#options.fields();
    const index = fields.indexOf(handle.dataset['listViewDrag']!);
    this.#options.onReorder(moveListViewItem(fields, index, event.key === 'ArrowUp' ? -1 : 1));
  };

  #list(): HTMLElement {
    return this.#root.querySelector<HTMLElement>('[data-list-view-fields]')!;
  }

  #showDrag(state: FixedRowDragState | null): void {
    if (!state) {
      this.#clearPreview();
      return;
    }
    const preview = (this.#preview ??= this.#mountPreview(state.fromIndex));
    preview.placeholder.style.top = `${state.overIndex * FIELD_ROW_HEIGHT}px`;
    const { fromIndex, overIndex } = state;
    const direction = Math.sign(overIndex - fromIndex);
    const first = Math.min(fromIndex, overIndex);
    const last = Math.max(fromIndex, overIndex);
    preview.list.querySelectorAll<HTMLElement>('[data-list-view-field]').forEach((row, index) => {
      row.toggleAttribute('data-dragging', index === fromIndex);
      row.style.translate =
        index >= first && index <= last && index !== fromIndex ? `0 ${-direction * FIELD_ROW_HEIGHT}px` : '';
    });
  }

  readonly #onMovePreview = (event: PointerEvent): void => {
    this.#pointerY = event.clientY;
    this.#positionPreview();
  };

  readonly #positionPreview = (): void => {
    if (!this.#preview) return;
    const { list, row, grabOffset } = this.#preview;
    row.style.top = `${this.#pointerY - list.getBoundingClientRect().top - grabOffset}px`;
  };

  #mountPreview(fromIndex: number): FieldDragPreview {
    const list = this.#list();
    const position = list.style.position;
    const source = list.querySelectorAll<HTMLElement>('[data-list-view-field]')[fromIndex];
    const grabOffset = this.#pointerY - source.getBoundingClientRect().top;
    const row = source.cloneNode(true) as HTMLElement;
    row.removeAttribute('data-list-view-field');
    row.setAttribute('data-rxdb-drag-preview', '');
    row.setAttribute('aria-hidden', 'true');
    row.inert = true;
    row.querySelectorAll('[id], [data-list-view-drag]').forEach(node => {
      node.removeAttribute('id');
      node.removeAttribute('data-list-view-drag');
    });
    Object.assign(row.style, {
      position: 'absolute',
      insetInline: '0',
      top: `${source.getBoundingClientRect().top - list.getBoundingClientRect().top}px`,
      pointerEvents: 'none',
      zIndex: '1',
      borderRadius: '6px',
      background: 'var(--color-base-100, Canvas)',
      boxShadow: '0 2px 10px rgb(0 0 0 / 0.18)'
    });
    const element = list.ownerDocument.createElement('div');
    element.setAttribute('data-rxdb-drop-placeholder', '');
    element.setAttribute('aria-hidden', 'true');
    Object.assign(element.style, {
      position: 'absolute',
      insetInline: '0',
      height: `${FIELD_ROW_HEIGHT}px`,
      pointerEvents: 'none',
      boxSizing: 'border-box',
      // 与页签栏、偏好里顶栏部件列表的拖放占位同一个样式（rxdb-admin 的 admin.css：`data-reorder-placeholder`）
      border: '1px dashed color-mix(in oklab, var(--color-primary, Highlight) 70%, transparent)',
      borderRadius: 'var(--radius-field, 0.5rem)',
      background: 'color-mix(in oklab, var(--color-primary, Highlight) 12%, var(--color-base-100, Canvas))'
    });
    list.style.position = 'relative';
    list.append(element, row);
    window.addEventListener('pointermove', this.#onMovePreview);
    window.addEventListener('scroll', this.#positionPreview, true);
    return { list, position, placeholder: element, row, grabOffset };
  }

  #clearPreview(): void {
    if (!this.#preview) return;
    const { list, position, placeholder, row } = this.#preview;
    this.#preview = undefined;
    window.removeEventListener('pointermove', this.#onMovePreview);
    window.removeEventListener('scroll', this.#positionPreview, true);
    placeholder.remove();
    row.remove();
    list.style.position = position;
    list.querySelectorAll<HTMLElement>('[data-list-view-field]').forEach(row => {
      row.removeAttribute('data-dragging');
      row.style.translate = '';
    });
  }
}
