/**
 * 对话框的浮动行为：拖标题栏移动、拖八个边与角缩放、最大化与还原。与实体页「新增」对话框（`EntityDialog`）同一套手势与尺寸下限，
 * 协作界面所有 {@link modal} 对话框共用，免得各个弹窗各有各的操作方式。
 *
 * 面板自己有滚动与圆角，缩放手柄放在面板里会被裁掉或跟着滚动，所以手柄挂在一层固定定位的框架上，框架跟着面板的位置与大小走。
 */
import { icon } from './icons.js';
import { tx } from './translate.js';

type Direction = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const directions: readonly Direction[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const minWidth = 400;
const minHeight = 300;
const edge = 'absolute pointer-events-auto touch-none';
const handleClasses: Record<Direction, string> = {
  n: `${edge} -top-1 inset-x-2 h-2 cursor-n-resize`,
  s: `${edge} -bottom-1 inset-x-2 h-2 cursor-s-resize`,
  e: `${edge} -right-1 inset-y-2 w-2 cursor-e-resize`,
  w: `${edge} -left-1 inset-y-2 w-2 cursor-w-resize`,
  ne: `${edge} -top-1 -right-1 size-4 cursor-ne-resize`,
  nw: `${edge} -top-1 -left-1 size-4 cursor-nw-resize`,
  se: `${edge} -bottom-1 -right-1 size-4 cursor-se-resize`,
  sw: `${edge} -bottom-1 -left-1 size-4 cursor-sw-resize`
};

/** 把面板钉成显式的像素位置与尺寸（去掉居中用的位移与最大宽高），之后的拖动与缩放都在此基础上算。 */
function pin(pane: HTMLElement): DOMRect {
  const rect = pane.getBoundingClientRect();
  Object.assign(pane.style, {
    translate: 'none',
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    maxWidth: 'none',
    maxHeight: 'none'
  });
  return rect;
}

/**
 * 让对话框面板可拖动、可缩放、可最大化。
 *
 * @param host - 对话框元素：缩放手柄的框架挂在它下面，随它一起移除
 * @param pane - 对话框面板（固定定位）
 * @param header - 标题栏：拖动手柄，最大化按钮追加在它末尾
 */
export function makeFloating(host: HTMLElement, pane: HTMLElement, header: HTMLElement): void {
  const view = host.ownerDocument.defaultView;
  const frame = document.createElement('div');
  frame.className = 'pointer-events-none fixed z-[1001]';
  frame.hidden = true;
  host.append(frame);
  const syncFrame = (): void => {
    const rect = pane.getBoundingClientRect();
    Object.assign(frame.style, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`
    });
    frame.hidden = pane.hidden || maximized;
  };
  let maximized = false;
  let saved: Partial<CSSStyleDeclaration> | null = null;

  /** 按住后拖动：`apply` 拿到相对按下点的位移与按下时的面板矩形。 */
  const track = (event: PointerEvent, source: HTMLElement, apply: (dx: number, dy: number, start: DOMRect) => void) => {
    if (maximized || event.button !== 0) return;
    event.preventDefault();
    const start = pin(pane);
    const { clientX, clientY, pointerId } = event;
    source.setPointerCapture?.(pointerId);
    const move = (next: PointerEvent): void => {
      if (next.pointerId !== pointerId) return;
      apply(next.clientX - clientX, next.clientY - clientY, start);
      syncFrame();
    };
    const end = (next: PointerEvent): void => {
      if (next.pointerId !== pointerId) return;
      source.removeEventListener('pointermove', move);
      source.removeEventListener('pointerup', end);
      source.removeEventListener('pointercancel', end);
    };
    source.addEventListener('pointermove', move);
    source.addEventListener('pointerup', end);
    source.addEventListener('pointercancel', end);
  };

  // 标题栏拖动：按在按钮、链接与输入框上不拖
  header.classList.add('cursor-grab', 'select-none', 'touch-none');
  header.addEventListener('pointerdown', event => {
    if ((event.target as Element).closest('button, a, input, textarea, select')) return;
    track(event, header, (dx, dy, start) => {
      const maxLeft = Math.max(0, (view?.innerWidth ?? Infinity) - start.width);
      const maxTop = Math.max(0, (view?.innerHeight ?? Infinity) - start.height);
      pane.style.left = `${Math.min(maxLeft, Math.max(0, start.left + dx))}px`;
      pane.style.top = `${Math.min(maxTop, Math.max(0, start.top + dy))}px`;
    });
  });

  for (const direction of directions) {
    const handle = document.createElement('div');
    handle.className = handleClasses[direction];
    handle.dataset['resize'] = direction;
    handle.addEventListener('pointerdown', event =>
      track(event, handle, (dx, dy, start) => {
        if (direction.includes('e')) pane.style.width = `${Math.max(minWidth, start.width + dx)}px`;
        if (direction.includes('w')) {
          const width = Math.max(minWidth, start.width - dx);
          pane.style.width = `${width}px`;
          pane.style.left = `${start.left + start.width - width}px`;
        }
        if (direction.includes('s')) pane.style.height = `${Math.max(minHeight, start.height + dy)}px`;
        if (direction.includes('n')) {
          const height = Math.max(minHeight, start.height - dy);
          pane.style.height = `${height}px`;
          pane.style.top = `${start.top + start.height - height}px`;
        }
      })
    );
    frame.append(handle);
  }

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'btn btn-ghost btn-sm btn-square shrink-0';
  toggle.dataset['testid'] = 'dialog-maximize';
  const paint = (): void => {
    const label = tx(maximized ? '还原' : '最大化');
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    toggle.replaceChildren(icon(maximized ? 'minimize-2' : 'maximize-2', 'size-4'));
  };
  toggle.addEventListener('click', () => {
    if (maximized) {
      if (saved) Object.assign(pane.style, saved);
      saved = null;
      maximized = false;
    } else {
      const { translate, left, top, width, height, maxWidth, maxHeight, borderRadius } = pane.style;
      saved = { translate, left, top, width, height, maxWidth, maxHeight, borderRadius };
      Object.assign(pane.style, {
        translate: 'none',
        left: '0',
        top: '0',
        width: '100vw',
        height: '100dvh',
        maxWidth: 'none',
        maxHeight: 'none',
        borderRadius: '0'
      });
      maximized = true;
    }
    paint();
    syncFrame();
  });
  paint();
  header.append(toggle);

  // 面板内容变了（含初次显示、内容撑开）与窗口缩放都让手柄框架重新对齐；嵌入的窗口里可能没有这些观察器
  if (view?.ResizeObserver) new view.ResizeObserver(syncFrame).observe(pane);
  view?.addEventListener('resize', syncFrame);
  if (view?.MutationObserver) {
    new view.MutationObserver(() => {
      if (!host.isConnected) view.removeEventListener('resize', syncFrame);
      else syncFrame();
    }).observe(pane, { attributes: true, attributeFilter: ['hidden'] });
  }
}
