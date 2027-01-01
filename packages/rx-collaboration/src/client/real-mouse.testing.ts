/**
 * 真实浏览器用例里的真实鼠标（Chromium 的调试协议）：事件的先后与要不要派发点击都由浏览器决定，和用户操作一样。
 */
/// <reference types="@vitest/browser-playwright" />
import { cdp } from 'vitest/browser';

/** 发一个鼠标事件；用例跑在 iframe 里（窗口放不下时按比例缩小），坐标换算成外层页面的。 */
async function send(type: 'mousePressed' | 'mouseReleased' | 'mouseMoved', x: number, y: number, held: boolean) {
  const frame = window.frameElement!.getBoundingClientRect();
  const scale = frame.width / window.innerWidth;
  await cdp().send('Input.dispatchMouseEvent', {
    type,
    x: frame.left + x * scale,
    y: frame.top + y * scale,
    button: type === 'mouseMoved' ? 'none' : 'left',
    buttons: held ? 1 : 0,
    clickCount: type === 'mouseMoved' ? 0 : 1
  });
}

/** 一个元素的中心，窗口坐标。 */
export function centerOf(node: HTMLElement): readonly [x: number, y: number] {
  const box = node.getBoundingClientRect();
  return [box.left + box.width / 2, box.top + box.height / 2];
}

/**
 * 在元素正中按下左键，不松开。
 *
 * @param node - 按哪一个
 * @returns 按着移动到一处；在一处松开
 */
export async function holdMouse(node: HTMLElement): Promise<{
  readonly moveTo: (x: number, y: number) => Promise<void>;
  readonly release: (x?: number, y?: number) => Promise<void>;
}> {
  const [x, y] = centerOf(node);
  await send('mouseMoved', x, y, false);
  await send('mousePressed', x, y, true);
  return {
    moveTo: (toX, toY) => send('mouseMoved', toX, toY, true),
    release: (atX = x, atY = y) => send('mouseReleased', atX, atY, false)
  };
}
