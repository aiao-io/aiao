// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindDockedPanel } from '../../layout/docked-panel.js';

afterEach(() => {
  document.body.replaceChildren();
});

function setup() {
  const opener = document.createElement('button');
  opener.textContent = '打开';
  const elsewhere = document.createElement('button');
  elsewhere.textContent = '别处';
  const panel = document.createElement('aside');
  const title = document.createElement('h2');
  title.tabIndex = -1;
  const inside = document.createElement('button');
  panel.append(title, inside);
  document.body.append(opener, elsewhere, panel);
  opener.focus();
  const onEscape = vi.fn();
  const bind = () => bindDockedPanel(panel, { focusTarget: title, onEscape });
  const press = (target: EventTarget, init: KeyboardEventInit = {}): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  return { opener, elsewhere, panel, title, inside, onEscape, bind, press };
}

describe('bindDockedPanel · 焦点', () => {
  it('绑定时把焦点移到面板里的目标元素', () => {
    const { opener, title, bind } = setup();
    expect(document.activeElement).toBe(opener);
    bind();
    expect(document.activeElement).toBe(title);
  });

  it('解除时焦点还在面板里：还给打开前聚焦的元素', () => {
    const { opener, inside, bind } = setup();
    const release = bind();
    inside.focus();
    release();
    expect(document.activeElement).toBe(opener);
  });

  it('解除时面板已被移除（焦点落回 body）：同样还给打开前聚焦的元素', () => {
    const { opener, panel, bind } = setup();
    const release = bind();
    panel.remove();
    expect(document.activeElement).toBe(document.body);
    release();
    expect(document.activeElement).toBe(opener);
  });

  it('焦点已经被用户移到页面别处：解除时不抢焦点', () => {
    const { elsewhere, bind } = setup();
    const release = bind();
    elsewhere.focus();
    release();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('打开前聚焦的元素已不在文档里：解除时不报错，焦点留在 body', () => {
    const { opener, panel, bind } = setup();
    const release = bind();
    opener.remove();
    panel.remove();
    expect(() => release()).not.toThrow();
    expect(document.activeElement).toBe(document.body);
  });

  it('打开前没有聚焦任何元素（body）：解除时不强行聚焦', () => {
    const { opener, panel, bind } = setup();
    opener.blur();
    expect(document.activeElement).toBe(document.body);
    const release = bind();
    panel.remove();
    release();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('bindDockedPanel · Esc', () => {
  it('焦点在面板里按 Esc：触发 onEscape', () => {
    const { inside, onEscape, bind, press } = setup();
    bind();
    press(inside);
    expect(onEscape).toHaveBeenCalledOnce();
  });

  it('焦点丢失（面板里被点的控件消失，焦点落回 body）时按 Esc 也触发：键盘用户不会因此关不掉面板', () => {
    const { inside, onEscape, bind, press } = setup();
    bind();
    inside.focus();
    inside.remove();
    expect(document.activeElement).toBe(document.body);
    press(document.body);
    expect(onEscape).toHaveBeenCalledOnce();
  });

  it('焦点在页面别处（如另一个输入框、顶栏按钮）按 Esc：不关闭，那个 Esc 属于它', () => {
    const { elsewhere, onEscape, bind, press } = setup();
    bind();
    elsewhere.focus();
    press(elsewhere);
    expect(onEscape).not.toHaveBeenCalled();
  });

  it('Esc 已被里面的控件处理（defaultPrevented）时不关闭；其他按键不关闭', () => {
    const { inside, onEscape, bind, press } = setup();
    bind();
    inside.addEventListener('keydown', event => event.preventDefault());
    press(inside);
    press(inside, { key: 'Enter' });
    expect(onEscape).not.toHaveBeenCalled();
  });

  it('输入法组字中的 Esc（取消组字）不关闭面板', () => {
    const { inside, onEscape, bind, press } = setup();
    bind();
    press(inside, { isComposing: true });
    expect(onEscape).not.toHaveBeenCalled();
    press(inside);
    expect(onEscape).toHaveBeenCalledOnce();
  });

  it('解除之后不再监听 Esc', () => {
    const { inside, onEscape, bind, press } = setup();
    const release = bind();
    release();
    press(inside);
    expect(onEscape).not.toHaveBeenCalled();
  });
});
