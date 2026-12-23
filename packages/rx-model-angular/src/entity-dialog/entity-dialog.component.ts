import { DialogRef } from '@angular/cdk/dialog';
import { CdkDrag, CdkDragHandle } from '@angular/cdk/drag-drop';
import { DOCUMENT } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  output,
  signal
} from '@angular/core';
import { Button } from '@ui-sdk/angular/button';
import { useModelI18n } from '../i18n';
import { entityDialogTitleId } from './entity-dialog-container';

/**
 * 对话框外壳组件（CDK Dialog 内使用）：支持拖拽（CdkDrag）、8 向缩放与全屏切换。
 */
@Component({
  selector: 'rx-entity-dialog',
  imports: [Button, CdkDragHandle],
  hostDirectives: [{ directive: CdkDrag, inputs: ['cdkDragBoundary'] }],
  templateUrl: './entity-dialog.component.html',
  styleUrl: './entity-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class EntityDialogComponent implements AfterViewInit {
  readonly #modelBinding = useModelI18n();

  readonly #dialogRef = inject(DialogRef, { optional: true });
  readonly #cdkDrag = inject(CdkDrag, { optional: true, self: true });
  readonly #el = inject(ElementRef) as ElementRef<HTMLElement>;
  readonly #doc = inject(DOCUMENT);

  #pane: HTMLElement | null = null;
  #resizing = false;
  #savedPaneState: Pick<CSSStyleDeclaration, 'left' | 'top' | 'width' | 'height' | 'maxHeight'> | null = null;
  /** 全屏前 CdkDrag 的位移：全屏把位移清零，还原时放回，面板回到拖动后的位置（与 React / Vue 还原 left / top 一致）。 */
  #savedDragPosition: { x: number; y: number } | null = null;

  protected readonly titleId = this.#dialogRef ? entityDialogTitleId(this.#dialogRef.id) : null;

  readonly title = input.required<string>();
  readonly closeRequested = output<void>();

  readonly isFullscreen = signal(false);
  readonly isInDialog = this.#dialogRef !== null;

  get t() {
    return this.#modelBinding.t;
  }
  get modelI18n() {
    return this.#modelBinding.runtime;
  }

  constructor() {
    if (this.#cdkDrag) {
      if (this.isInDialog) {
        this.#cdkDrag.rootElementSelector = '.cdk-overlay-pane';
        this.#cdkDrag.boundaryElement = '.cdk-overlay-container';
      } else {
        this.#cdkDrag.disabled = true;
      }
    }
  }

  ngAfterViewInit(): void {
    if (!this.isInDialog) return;
    requestAnimationFrame(() => this.#initFixedPane());
  }

  close(): void {
    this.closeRequested.emit();
    this.#dialogRef?.close();
  }

  toggleFullscreen(): void {
    const wasFullscreen = this.isFullscreen();
    this.isFullscreen.set(!wasFullscreen);
    const fullscreen = !wasFullscreen;
    const pane = this.#pane;
    if (!pane) return;

    if (fullscreen) {
      this.#savedPaneState = {
        left: pane.style.left,
        top: pane.style.top,
        width: pane.style.width,
        height: pane.style.height,
        maxHeight: pane.style.maxHeight
      };
      pane.style.left = '0';
      pane.style.top = '0';
      pane.style.width = '100vw';
      pane.style.height = '100vh';
      pane.style.maxHeight = 'none';
      if (this.#cdkDrag) {
        this.#savedDragPosition = this.#cdkDrag.getFreeDragPosition();
        this.#cdkDrag.disabled = true;
        this.#cdkDrag.setFreeDragPosition({ x: 0, y: 0 });
      }
    } else {
      if (this.#savedPaneState) {
        Object.assign(pane.style, this.#savedPaneState);
        this.#savedPaneState = null;
      }
      if (this.#cdkDrag) {
        if (this.#savedDragPosition) this.#cdkDrag.setFreeDragPosition(this.#savedDragPosition);
        this.#savedDragPosition = null;
        this.#cdkDrag.disabled = false;
      }
    }
  }

  startResize(e: MouseEvent, dir: string): void {
    const pane = this.#pane;
    if (!pane || this.#resizing || this.isFullscreen()) return;
    e.preventDefault();
    e.stopPropagation();
    this.#resizing = true;
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = pane.offsetWidth;
    const startH = pane.offsetHeight;
    const startL = pane.offsetLeft;
    const startT = pane.offsetTop;
    const minW = 400;
    const minH = 300;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      pane.style.left = `${startL}px`;
      pane.style.top = `${startT}px`;
      if (dir.includes('e')) pane.style.width = Math.max(minW, startW + dx) + 'px';
      if (dir.includes('w')) {
        const w = Math.max(minW, startW - dx);
        pane.style.width = w + 'px';
        pane.style.left = startL + startW - w + 'px';
      }
      if (dir.includes('s')) pane.style.height = Math.max(minH, startH + dy) + 'px';
      if (dir.includes('n')) {
        const h = Math.max(minH, startH - dy);
        pane.style.height = h + 'px';
        pane.style.top = startT + startH - h + 'px';
      }
    };
    const onUp = () => {
      this.#resizing = false;
      this.#doc.removeEventListener('mousemove', onMove);
      this.#doc.removeEventListener('mouseup', onUp);
    };
    this.#doc.addEventListener('mousemove', onMove);
    this.#doc.addEventListener('mouseup', onUp);
  }

  #initFixedPane(): void {
    const pane = this.#el.nativeElement.closest<HTMLElement>('.cdk-overlay-pane');
    if (!pane) return;
    this.#pane = pane;
    if (this.#cdkDrag) this.#cdkDrag.setFreeDragPosition({ x: 0, y: 0 });
    pane.style.position = 'fixed';
    pane.style.margin = '0';
    pane.style.maxWidth = 'none';
  }
}
