import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { steadyPaint } from './press-hold.js';

let window: Window;
beforeEach(() => {
  window = new Window();
});
afterEach(async () => {
  await window.happyDOM.close();
});

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** 两处会被重绘的区域，与它们之外的一处；`draws` 数画了几次。 */
function mounted() {
  const areas = ['a', 'b', 'outside'].map(() => {
    const node = window.document.createElement('div') as unknown as HTMLElement;
    window.document.body.append(node as never);
    return node;
  });
  const [a, b, outside] = areas as [HTMLElement, HTMLElement, HTMLElement];
  const draws = vi.fn();
  const fire = (target: HTMLElement, type: string, init: PointerEventInit = {}) =>
    target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, ...(init as object) }) as unknown as Event);
  return { a, b, outside, draws, fire, paint: steadyPaint(draws, a, b) };
}

describe('steadyPaint：指针按着时不重画（按下与松开的规则在 mount.spec.ts「指针按着时的重绘」逐条核对）', () => {
  it('没有按着时变化马上画；按着任意一处时推迟，松开之后几次变化只画一次', async () => {
    const { a, b, draws, fire, paint } = mounted();
    paint.follow();
    expect(draws).toHaveBeenCalledTimes(1);
    for (const area of [a, b]) {
      draws.mockClear();
      fire(area, 'pointerdown');
      paint.follow();
      paint.follow();
      expect(draws).not.toHaveBeenCalled();
      fire(area, 'pointerup');
      expect(draws).not.toHaveBeenCalled();
      await settle();
      expect(draws).toHaveBeenCalledTimes(1);
      paint.follow();
      expect(draws).toHaveBeenCalledTimes(2);
    }
  });

  it('按在这几处之外：照常马上画', () => {
    const { outside, draws, fire, paint } = mounted();
    fire(outside, 'pointerdown');
    paint.follow();
    expect(draws).toHaveBeenCalledTimes(1);
  });

  it('用户自己的动作按着时也马上画，推迟着的变化随它画出，松开不再多画', async () => {
    const { a, draws, fire, paint } = mounted();
    fire(a, 'pointerdown');
    paint.follow();
    fire(a, 'pointerup');
    paint.now();
    expect(draws).toHaveBeenCalledTimes(1);
    await settle();
    expect(draws).toHaveBeenCalledTimes(1);
  });

  it('按着移出窗口：不等外面的松开，推迟的变化补上；只是移到页面里别处仍算按着', async () => {
    const { a, b, draws, fire, paint } = mounted();
    fire(a, 'pointerdown');
    paint.follow();
    fire(a, 'pointerout', { buttons: 1, relatedTarget: b });
    await settle();
    expect(draws).not.toHaveBeenCalled();
    fire(b, 'pointerout', { buttons: 1, relatedTarget: null });
    await settle();
    expect(draws).toHaveBeenCalledTimes(1);
  });

  it('触屏抬起时也派发移出：照样等随后的点击到了再画', async () => {
    const { a, draws, fire, paint } = mounted();
    fire(a, 'pointerdown', { pointerType: 'touch' });
    paint.follow();
    fire(a, 'pointerup', { pointerType: 'touch' });
    fire(a, 'pointerout', { pointerType: 'touch', relatedTarget: null });
    await settle();
    expect(draws).not.toHaveBeenCalled();
    a.click();
    await settle();
    expect(draws).toHaveBeenCalledTimes(1);
  });

  it('松开的事件被别处拦下冒泡：照样算松开，推迟的变化补上', async () => {
    const { a, outside, draws, fire, paint } = mounted();
    outside.addEventListener('pointerup', event => event.stopPropagation());
    fire(a, 'pointerdown');
    paint.follow();
    fire(outside, 'pointerup');
    await settle();
    expect(draws).toHaveBeenCalledTimes(1);
  });

  it('撤下之后：推迟着的不再画，按下也不再算按着', async () => {
    const { a, draws, fire, paint } = mounted();
    fire(a, 'pointerdown');
    paint.follow();
    fire(a, 'pointerup');
    paint.dispose();
    await settle();
    expect(draws).not.toHaveBeenCalled();
    fire(a, 'pointerdown');
    paint.follow();
    expect(draws).toHaveBeenCalledTimes(1);
  });
});
