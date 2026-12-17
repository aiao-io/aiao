// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindTabbarDrag } from '../../tabs/tabbar-drag.js';
import { createTestShell } from '../../testing.js';

const PLACEHOLDER = 'data-reorder-placeholder';
const OFFSET = '--admin-reorder-offset';
const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

function setup(direction: 'ltr' | 'rtl' = 'ltr') {
  const { shell } = createTestShell();
  const list = document.createElement('ul');
  list.style.direction = direction;
  list.style.columnGap = '10px';
  document.body.append(list);
  vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(50, 0, 390, 32));
  const lefts = direction === 'ltr' ? [50, 120, 240, 335] : [350, 230, 135, 70];
  const items = ['/a', '/b', '/c', '/d'].map((key, index) => {
    shell.tabs.open(key, key);
    const item = document.createElement('li');
    item.className = 'admin-tab';
    list.append(item);
    vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(lefts[index], 0, [60, 110, 85, 55][index], 32));
    return item;
  });
  const dispose = bindTabbarDrag(list, shell.tabs, shell.preferences);
  cleanup.push(() => {
    dispose();
    list.remove();
    shell.destroy();
  });
  const dataTransfer = new DataTransfer();
  vi.spyOn(dataTransfer, 'setDragImage').mockImplementation(() => undefined);
  const dispatch = (target: HTMLElement, type: string, clientX: number, transfer: DataTransfer | null = dataTransfer) =>
    target.dispatchEvent(
      Object.assign(new MouseEvent(type, { clientX, bubbles: true, cancelable: true }), { dataTransfer: transfer })
    );
  const keys = () => shell.tabs.value.tabs.map(tab => tab.key);
  const offsets = () => items.map(item => item.style.getPropertyValue(OFFSET));
  return { shell, list, items, dispatch, dispose, dataTransfer, keys, offsets };
}

describe('bindTabbarDrag', () => {
  it('占位贴齐目标边缘，且不能越过固定分组', () => {
    const {
      shell,
      items: [a, , , d],
      dispatch,
      dataTransfer,
      keys,
      offsets
    } = setup();
    shell.tabs.togglePin('/a');
    dispatch(d, 'dragstart', 350);
    expect(dataTransfer.effectAllowed).toBe('move');
    expect(dataTransfer.getData('text/plain')).toBe('/d');
    expect(dispatch(a, 'dragenter', 55)).toBe(false);
    expect(dispatch(a, 'dragover', 55)).toBe(false);
    expect(dataTransfer.dropEffect).toBe('move');
    expect(offsets()).toEqual(['0px', '65px', '65px', '-215px']);
    expect(keys()).toEqual(['/a', '/b', '/c', '/d']);
    expect(dispatch(a, 'drop', 55)).toBe(false);
    expect(keys()).toEqual(['/a', '/d', '/b', '/c']);
    expect(offsets()).toEqual(['', '', '', '']);
  });

  it('RTL 横向滚动后按当前坐标预览，松手时从落点重新计算', () => {
    const {
      list,
      items: [, b, c, d],
      dispatch,
      keys,
      offsets
    } = setup('rtl');
    list.scrollLeft = -10;
    dispatch(b, 'dragstart', 280);
    list.scrollLeft = -50;
    dispatch(c, 'dragover', 205);
    expect(offsets()).toEqual(['0px', '-95px', '120px', '0px']);
    expect(keys()).toEqual(['/a', '/b', '/c', '/d']);
    dispatch(d, 'drop', 125);
    expect(keys()).toEqual(['/a', '/c', '/d', '/b']);
  });

  it.each([
    ['关闭排序偏好', ({ shell }: ReturnType<typeof setup>) => shell.preferences.setPath('tabbar.draggable', false)],
    ['页签列表变化', ({ shell }: ReturnType<typeof setup>) => shell.tabs.open('/e', '/e')],
    ['解绑列表', ({ dispose }: ReturnType<typeof setup>) => dispose()]
  ])('%s时撤销预览并忽略后续放下', (_label, interrupt) => {
    const view = setup();
    const {
      items: [a, , , d],
      list,
      dispatch,
      keys,
      offsets
    } = view;
    dispatch(d, 'dragstart', 350);
    dispatch(a, 'dragover', 55);
    expect(d.hasAttribute(PLACEHOLDER)).toBe(true);
    interrupt(view);
    expect(d.hasAttribute(PLACEHOLDER)).toBe(false);
    expect(list.hasAttribute('data-reordering')).toBe(false);
    expect(offsets()).toEqual(['', '', '', '']);
    expect(dispatch(a, 'drop', 55)).toBe(true);
    expect(keys().slice(0, 4)).toEqual(['/a', '/b', '/c', '/d']);
  });

  it('没有有效的本栏拖拽时保留浏览器默认行为', () => {
    const {
      shell,
      list,
      items: [a, b],
      dispatch,
      dataTransfer,
      keys
    } = setup();
    dispatch(list, 'dragstart', 50);
    dispatch(a, 'dragstart', 65, null);
    shell.preferences.setPath('tabbar.draggable', false);
    dispatch(a, 'dragstart', 65);
    expect(dataTransfer.setDragImage).not.toHaveBeenCalled();
    expect(dispatch(b, 'dragover', 170)).toBe(true);
    expect(dispatch(b, 'drop', 170)).toBe(true);
    expect(keys()).toEqual(['/a', '/b', '/c', '/d']);
  });
});
