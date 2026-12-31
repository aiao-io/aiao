import { commands } from 'vitest/browser';

declare module 'vitest/browser' {
  interface BrowserCommands {
    /** 把真实鼠标分 `steps` 步移到测试页里的坐标。实现在 `vitest-config.mjs`。 */
    pointerMove: (x: number, y: number, steps: number) => Promise<void>;
    /** 按下鼠标左键。 */
    pointerDown: () => Promise<void>;
    /** 松开鼠标左键。 */
    pointerUp: () => Promise<void>;
  }
}

/** 测试页里的坐标。 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** 元素内的一点：离左边 `left` 像素、竖直居中。 */
export function pointIn(element: Element, left: number): Point {
  const box = element.getBoundingClientRect();
  return { x: box.left + left, y: box.top + box.height / 2 };
}

/** 移动鼠标，中途留出多个 `mousemove` / `dragover`。 */
export const moveTo = ({ x, y }: Point): Promise<void> => commands.pointerMove(x, y, 12);

/**
 * 在 `from` 按住鼠标、执行 `during`、再松手。断言失败也松手：否则按着的鼠标会带进下一条用例。
 * @param from - 按下的位置。
 * @param during - 按住期间的移动与断言。
 */
export async function hold(from: Point, during: () => Promise<void>): Promise<void> {
  await commands.pointerMove(from.x, from.y, 1);
  await commands.pointerDown();
  try {
    await during();
  } finally {
    await commands.pointerUp();
  }
}
