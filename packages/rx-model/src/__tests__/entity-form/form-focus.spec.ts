// @vitest-environment happy-dom

/**
 * 表单字段的焦点助手（US-105）：离开字段才揭示、按字段名定位控件、提交期间焦点有没有被移走。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusFormField, trackFieldBlur, trackSubmitFocus } from '../../entity-form/form-focus.js';

/** 等推迟到宏任务的判定跑完 */
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

const byId = (id: string): HTMLElement => document.getElementById(id)!;

const pointer = (type: 'pointerdown' | 'pointerup' | 'pointercancel', target: HTMLElement): void => {
  target.dispatchEvent(new Event(type, { bubbles: true }));
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('trackFieldBlur', () => {
  let left: string[];
  let stop: () => void;

  beforeEach(() => {
    document.body.innerHTML = `
      <form id="form">
        <fieldset data-field="name"><input id="name" /><button id="name-clear" type="button"></button></fieldset>
        <fieldset data-field="kind">
          <button id="kind" type="button" aria-expanded="false"></button>
        </fieldset>
        <button id="save" type="submit"></button>
      </form>
      <div id="popup" tabindex="-1" hidden><div id="popup-list"><div id="option" tabindex="-1"></div></div></div>
      <button id="outside"></button>`;
    left = [];
    stop = trackFieldBlur(byId('form'), field => left.push(field));
  });

  afterEach(() => stop());

  const openPopup = (controls = 'popup'): void => {
    byId('popup').hidden = false;
    byId('kind').setAttribute('aria-controls', controls);
    byId('kind').setAttribute('aria-expanded', 'true');
  };

  const closePopup = (): void => {
    byId('popup').hidden = true;
    byId('kind').removeAttribute('aria-controls');
    byId('kind').setAttribute('aria-expanded', 'false');
  };

  it('焦点离开整个字段才算，在同一字段的控件之间移动不算', async () => {
    byId('name').focus();
    byId('name-clear').focus();
    await settle();
    expect(left).toEqual([]);

    byId('kind').focus();
    await settle();
    expect(left).toEqual(['name']);

    byId('save').focus();
    await settle();
    expect(left).toEqual(['name', 'kind']);
  });

  it('控件失去焦点但仍是当前元素（切到别的窗口）不算离开', async () => {
    byId('name').focus();
    byId('name').dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle();
    expect(left).toEqual([]);
  });

  it.each([['弹层本身', 'popup'] as const, ['弹层里的列表', 'popup-list'] as const])(
    '焦点移进控件自己的弹层不算，触发器指向%s都认得',
    async (_name, controls) => {
      byId('kind').focus();
      openPopup(controls);
      byId('option').focus();
      await settle();
      byId('popup').focus();
      await settle();
      expect(left).toEqual([]);

      byId('outside').focus();
      await settle();
      expect(left).toEqual(['kind']);
    }
  );

  it('弹层收起后焦点不在字段里，补算一次离开；焦点回到触发器则不算', async () => {
    byId('kind').focus();
    openPopup();
    byId('option').focus();
    await settle();
    closePopup();
    byId('kind').focus();
    await settle();
    expect(left).toEqual([]);

    openPopup();
    byId('option').focus();
    await settle();
    // 移除带焦点的元素不发 focusout，只能靠弹层状态变化发现
    byId('popup').remove();
    await settle();
    expect(left, '弹层还没报告收起').toEqual([]);
    byId('kind').setAttribute('aria-expanded', 'false');
    byId('kind').removeAttribute('aria-controls');
    await settle();
    await settle();
    expect(left).toEqual(['kind']);
  });

  it('按下指针引起的离开等这次点击结束再报', async () => {
    byId('name').focus();
    pointer('pointerdown', byId('save'));
    byId('save').focus();
    await settle();
    expect(left, '按住期间就报了').toEqual([]);

    pointer('pointerup', byId('save'));
    expect(left, '抢在点击事件之前报了').toEqual([]);
    await settle();
    expect(left).toEqual(['name']);
  });

  it('点击被取消（滚动、拖拽）也不会一直压着', async () => {
    byId('name').focus();
    pointer('pointerdown', byId('outside'));
    byId('outside').focus();
    pointer('pointercancel', byId('outside'));
    await settle();
    expect(left).toEqual(['name']);
  });

  it('右键菜单接管指针之后，键盘离开字段照常报', async () => {
    pointer('pointerdown', byId('outside'));
    byId('outside').dispatchEvent(new Event('contextmenu', { bubbles: true }));
    byId('name').focus();
    byId('outside').focus();
    await settle();
    expect(left).toEqual(['name']);
  });

  it('嵌在别处的同名字段与表单无关；清理后不再报', async () => {
    document.body.insertAdjacentHTML('beforeend', '<div data-field="name"><input id="other" /></div>');
    byId('other').focus();
    byId('outside').focus();
    await settle();
    expect(left).toEqual([]);

    byId('name').focus();
    byId('outside').focus();
    stop();
    await settle();
    expect(left).toEqual([]);
  });
});

describe('focusFormField', () => {
  const render = (html: string): HTMLElement => {
    document.body.innerHTML = `<div data-field="name"><input id="elsewhere" /></div><form id="form">${html}</form>`;
    return byId('form');
  };

  it('只在表单里找，滚动字段并聚焦它的控件', () => {
    const form = render('<fieldset id="field" data-field="name"><input id="name" /></fieldset>');
    const scroll = vi.spyOn(byId('field'), 'scrollIntoView');
    focusFormField(form, 'name');
    expect(document.activeElement).toBe(byId('name'));
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it.each([
    ['步进按钮排在前面的数字框', '<button></button><input id="target" /><button></button>'],
    ['色板按钮排在前面的颜色框', '<button aria-label="打开"></button><input id="target" />'],
    ['下拉触发器', '<input type="hidden" /><input aria-hidden="true" tabindex="-1" /><button id="target"></button>'],
    ['分段输入', '<div role="group"><span id="target" role="spinbutton" tabindex="0"></span></div>'],
    ['禁用项排在前面的复选组', '<button disabled></button><button id="target"></button>']
  ])('%s：聚焦用户真正要填的那个', (_name, html) => {
    focusFormField(render(`<fieldset data-field="name">${html}</fieldset>`), 'name');
    expect(document.activeElement).toBe(byId('target'));
  });

  it('面板还没显示时等它显示再聚焦', async () => {
    document.body.innerHTML =
      '<div id="panel" hidden><form id="form"><fieldset data-field="name"><input id="name" /></fieldset></form></div>';
    focusFormField(byId('form'), 'name');
    expect(document.activeElement).not.toBe(byId('name'));
    byId('panel').hidden = false;
    await settle();
    expect(document.activeElement).toBe(byId('name'));
  });

  it('没有渲染这个字段时什么都不做', () => {
    const form = render('');
    expect(() => focusFormField(form, 'name')).not.toThrow();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('trackSubmitFocus', () => {
  beforeEach(() => {
    document.body.innerHTML = '<button id="save"></button><input id="other" />';
  });

  it('焦点没动，或只是因为按钮禁用而丢失，不算移走', () => {
    byId('save').focus();
    const moved = trackSubmitFocus();
    expect(moved()).toBe(false);
    byId('save').blur();
    expect(moved()).toBe(false);
  });

  it('焦点落到别的控件上算移走，回到原处又不算', () => {
    byId('save').focus();
    const moved = trackSubmitFocus();
    byId('other').focus();
    expect(moved()).toBe(true);
    byId('save').focus();
    expect(moved()).toBe(false);
  });
});
