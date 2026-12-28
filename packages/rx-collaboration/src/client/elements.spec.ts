import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adopt,
  button,
  checkbox,
  checkControl,
  closeModals,
  element,
  input,
  isChecked,
  keepChildren,
  keepTabs,
  modal,
  modalActions,
  select,
  selectFocusKey,
  steadyButton,
  tableFrame,
  tabList,
  tabPanel,
  textarea,
  withUserContent
} from './elements.js';
import { disposeUiSdkDom, installUiSdkDom, queryRequired, selectOptions } from './ui-sdk-dom.testing.js';

let window: Window;
beforeEach(async () => {
  window = new Window();
  await installUiSdkDom(window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('KeyboardEvent', window.KeyboardEvent);
  vi.stubGlobal('Event', window.Event);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

describe('按钮', () => {
  it('外观对应 daisyUI 的实心语义色；只显示图标时文字改作可访问名称与悬停提示', () => {
    expect([...button('合并', () => undefined, false, { tone: 'primary' }).classList]).toContain('btn-primary');
    expect([...button('删除', () => undefined, false, { tone: 'danger' }).classList]).toContain('btn-error');
    const refresh = button('拉取最新状态', () => undefined, false, { icon: 'refresh-cw', iconOnly: true });
    expect(refresh.textContent).toBe('');
    expect(refresh.getAttribute('aria-label')).toBe('拉取最新状态');
    expect(refresh.title).toBe('拉取最新状态');
    expect(refresh.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
  it('功能权限表登记的入口带测试标识（ADMIN-US-242）；不给时不带', () => {
    expect(button('合并到主干', () => undefined, false, { testid: 'pr-merge' }).dataset['testid']).toBe('pr-merge');
    expect(button('合并', () => undefined).hasAttribute('data-testid')).toBe(false);
  });
  it('执行期间禁用并显示加载标记，结束后恢复成给定的可用状态', async () => {
    let finish!: () => void;
    const node = button('同步', () => new Promise<void>(resolve => (finish = resolve)));
    node.click();
    expect(node.disabled).toBe(true);
    expect(node.querySelector('.loading')).not.toBeNull();
    finish();
    await vi.waitFor(() => expect(node.disabled).toBe(false));
    expect(node.querySelector('.loading')).toBeNull();
  });
});

describe('常驻部件的就地更新（发布落在按下与松开之间不吞掉点击）', () => {
  it('keepChildren：摘掉不再需要的、按槽位补上缺的，留下来的元素不离开文档', async () => {
    const parent = element('div');
    document.body.append(parent);
    const [first, middle, last] = ['a', 'b', 'c'].map(name => element('span', name, '', true));
    keepChildren(parent, [first, last]);
    const removed: Node[] = [];
    const observer = new window.MutationObserver(records => {
      for (const record of records) removed.push(...(record.removedNodes as unknown as Node[]));
    });
    observer.observe(parent as unknown as Parameters<typeof observer.observe>[0], { childList: true });
    keepChildren(parent, [first, middle, last]);
    expect([...parent.children]).toEqual([first, middle, last]);
    keepChildren(parent, [first, last]);
    expect([...parent.children]).toEqual([first, last]);
    await new Promise(resolve => setTimeout(resolve, 0));
    observer.disconnect();
    expect(removed).toEqual([middle]);
  });

  it('adopt：属性照新建的增删改，子节点不同才换；元素与监听器都是原来的', () => {
    const clicks = vi.fn();
    const target = steadyButton(clicks);
    adopt(
      target,
      button('推送', () => undefined, false, { icon: 'cloud-upload' })
    );
    target.setAttribute('aria-busy', 'true');
    const icon = target.firstElementChild;
    const next = button('推送', () => undefined, false, { icon: 'cloud-upload', tone: 'ghost' });
    next.dataset['action'] = 'push';
    adopt(target, next);
    expect(target.hasAttribute('aria-busy')).toBe(false);
    expect(target.dataset['action']).toBe('push');
    expect(target.classList.contains('btn-ghost')).toBe(true);
    expect(target.firstElementChild).toBe(icon);
    adopt(
      target,
      button('拉取', () => undefined, false, { icon: 'cloud-download' })
    );
    expect(target.textContent).toBe('拉取');
    expect(target.firstElementChild).not.toBe(icon);
    const group = element('div');
    group.append(target);
    adopt(group, element('div', '', 'flex'), false);
    expect(group.className).toBe('flex');
    expect(group.firstElementChild).toBe(target);
    target.click();
    expect(clicks).toHaveBeenCalledOnce();
  });
});

describe('页签组', () => {
  const items = [
    { id: 'a', label: '甲' },
    { id: 'b', label: '乙', count: 3 },
    { id: 'c', label: '丙', count: 2, quietCount: true }
  ] as const;
  it('WAI-ARIA 页签：只有选中的页签在 Tab 序列里；计数进入可访问名称，quietCount 的计数对读屏隐藏', () => {
    const list = tabList('分区', 'demo', items, 'b', vi.fn());
    const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(list.getAttribute('aria-label')).toBe('分区');
    expect(tabs.map(tab => [tab.id, tab.tabIndex, tab.getAttribute('aria-selected')])).toEqual([
      ['demo-tab-a', -1, 'false'],
      ['demo-tab-b', 0, 'true'],
      ['demo-tab-c', -1, 'false']
    ]);
    expect(tabs[1].textContent).toBe('乙 3');
    expect(tabs[2].querySelector('.badge')?.getAttribute('aria-hidden')).toBe('true');
    const panel = tabPanel('demo', 'b');
    expect([panel.id, panel.getAttribute('role'), panel.getAttribute('aria-labelledby')]).toEqual([
      'demo-panel',
      'tabpanel',
      'demo-tab-b'
    ]);
  });
  it('方向键首尾相接，Home / End 到首尾，其余按键不处理', () => {
    const choose = vi.fn();
    const tabs = [...tabList('分区', 'demo', items, 'a', choose).querySelectorAll<HTMLElement>('[role="tab"]')];
    const press = (tab: HTMLElement, key: string) => tab.dispatchEvent(new KeyboardEvent('keydown', { key }));
    press(tabs[2], 'ArrowRight');
    press(tabs[0], 'ArrowLeft');
    press(tabs[1], 'Home');
    press(tabs[0], 'End');
    press(tabs[0], 'Enter');
    expect(choose.mock.calls).toEqual([
      ['a', true],
      ['c', true],
      ['a', true],
      ['c', true]
    ]);
  });
  it('页签里的图标、文字与计数不接指针事件：按下与松开都落在页签本身，重绘换掉里面的文字也不丢点击', () => {
    for (const vertical of [false, true])
      for (const tab of tabList('分区', 'demo', items, 'a', vi.fn(), vertical).children)
        expect(tab.classList.contains('[&>*]:pointer-events-none')).toBe(true);
  });
  it('keepTabs：同一组页签再画一次仍是原来的元素，选中、计数与名称照新画的更新；点击与方向键照常', () => {
    const choose = vi.fn();
    const host = element('div');
    keepTabs(host, tabList('分区', 'demo', items, 'a', choose));
    const list = host.firstElementChild;
    const tabs = [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
    const next = tabList('分区', 'demo', [items[0], { id: 'b', label: '乙', count: 12 }, items[2]], 'b', choose);
    const looks = next.outerHTML;
    keepTabs(host, next);
    expect(host.childElementCount).toBe(1);
    expect(host.firstElementChild).toBe(list);
    expect([...host.querySelectorAll('[role="tab"]')]).toEqual(tabs);
    expect(list?.outerHTML).toBe(looks);
    tabs[2].click();
    tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(choose.mock.calls).toEqual([
      ['c', false],
      ['c', true]
    ]);
  });
  it('keepTabs：横排改成竖排后方向键随之改成上下；页签换了一组时整组换新', () => {
    const choose = vi.fn();
    const host = element('div');
    keepTabs(host, tabList('分区', 'demo', items, 'a', choose));
    const first = host.querySelector<HTMLElement>('[role="tab"]');
    keepTabs(host, tabList('分区', 'demo', items, 'a', choose, true));
    expect(host.querySelector('[role="tab"]')).toBe(first);
    first?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(choose).not.toHaveBeenCalled();
    first?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(choose).toHaveBeenCalledWith('b', true);
    keepTabs(host, tabList('分区', 'demo', items.slice(1), 'b', choose, true));
    expect(host.querySelector('[role="tab"]')).not.toBe(first);
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(2);
  });
});

describe('对话框', () => {
  const opened = async (...args: Parameters<typeof modal>) => {
    const made = modal(...args);
    made.dialog.showModal();
    await vi.waitFor(() => expect(made.dialog.open).toBe(true));
    return made;
  };

  it('挂在 body 上，ui-sdk 对话框；标题就是内容区的可访问名称；内容留在对话框元素里', () => {
    const first = modal('邀请已创建', { description: '说明', icon: 'send' });
    expect(first.dialog.localName).toBe('ui-dialog');
    expect(first.dialog.parentElement).toBe(document.body);
    expect(first.box.localName).toBe('ui-dialog-content');
    expect(first.dialog.contains(first.box)).toBe(true);
    expect(first.box.getAttribute('aria-labelledby')).toBe(first.box.querySelector('h2')?.id);
    expect(first.box.querySelector('h2')?.textContent).toBe('邀请已创建');
    expect(first.box.textContent).toContain('说明');
    // 标题栏不是页面级的横幅地标：对话框打开时页面上不出现第二个 banner（axe 的 landmark-no-duplicate-banner）
    expect(first.box.querySelector('header')?.getAttribute('role')).toBe('none');
  });

  it('showModal 打开：内容显示；close 关闭并移除，并派发 close 事件（只一次）', async () => {
    const { dialog, box, close } = await opened('放弃修改');
    expect(box.hasAttribute('hidden')).toBe(false);
    const closed = vi.fn();
    dialog.addEventListener('close', closed);
    close();
    close();
    expect(dialog.isConnected).toBe(false);
    expect(dialog.open).toBe(false);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('Esc 关闭先派发可拦下的 cancel：拦下就不关，不拦才关闭并移除', async () => {
    const { dialog, box } = await opened('放弃修改');
    const cancelled = vi.fn((event: Event) => event.preventDefault());
    dialog.addEventListener('cancel', cancelled);
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(cancelled).toHaveBeenCalled();
    expect(dialog.isConnected).toBe(true);
    expect(dialog.open).toBe(true);
    dialog.removeEventListener('cancel', cancelled);
    const closed = vi.fn();
    dialog.addEventListener('close', closed);
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await vi.waitFor(() => expect(dialog.isConnected).toBe(false));
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('标题栏有「关闭」图标按钮：点击关闭并移除对话框', async () => {
    const { dialog } = await opened('放弃修改');
    const closeButton = dialog.querySelector<HTMLButtonElement>('button[data-testid="dialog-close"]')!;
    expect(closeButton).not.toBeNull();
    expect(closeButton.getAttribute('aria-label')).toBe('关闭');
    expect(closeButton.title).toBe('关闭');
    expect(closeButton.textContent).toBe('');
    expect(closeButton.querySelector('svg')).not.toBeNull();
    const closed = vi.fn();
    dialog.addEventListener('close', closed);
    closeButton.click();
    await vi.waitFor(() => expect(dialog.isConnected).toBe(false));
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('showModal() 之后调用方同步放好的焦点留得住：ui-sdk 稍后按 initial-focus 移焦点时认它，不挪到标题栏的「关闭」', async () => {
    const { dialog, box } = modal('新建分支');
    const name = element('input');
    box.append(name);
    dialog.showModal();
    // 刚接入文档的对话框，ui-sdk 要到稍后的微任务里才显示内容：showModal() 返回时内容已不再隐藏，紧接着的 focus() 才落得下
    expect(box.hidden).toBe(false);
    name.focus();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(dialog.open).toBe(true);
    expect(document.activeElement).toBe(name);
  });

  it('调用方没有指定落点时照 ui-sdk 的默认：焦点进对话框、落在第一个可聚焦元素上', async () => {
    const { dialog, box } = modal('放弃修改');
    dialog.showModal();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(box.querySelector('button'));
  });

  it('点对话框外面不关闭；动作行右对齐并折行', async () => {
    const { dialog } = await opened('放弃修改');
    expect(dialog.getAttribute('close-on-outside-press')).toBe('false');
    const bar = modalActions(element('button', '取消'), element('button', '确定'));
    expect(bar.className).toContain('justify-end');
    expect(bar.className).toContain('flex-wrap');
  });

  it('面板卸载时 closeModals 关闭并移除还开着的对话框，页面上别的对话框不受影响', async () => {
    const other = document.createElement('dialog');
    document.body.append(other);
    const first = await opened('另存为新分支');
    const second = modal('接受空间邀请');
    closeModals();
    expect(first.dialog.isConnected).toBe(false);
    expect(first.dialog.open).toBe(false);
    expect(second.dialog.isConnected).toBe(false);
    expect(other.isConnected).toBe(true);
  });
});

describe('单独的复选框与开关', () => {
  it('checkControl 不带标签文字：默认是复选框，switch 是开关，small 是小开关；初始勾选经 default-checked 给出', async () => {
    const box = checkControl(true);
    const toggle = checkControl(false, 'switch');
    const small = checkControl(false, 'switch', true);
    document.body.append(box, toggle, small);
    expect([box, toggle, small].map(control => control.localName)).toEqual(['ui-checkbox', 'ui-switch', 'ui-switch']);
    expect([box, toggle, small].map(control => control.textContent)).toEqual(['', '', '']);
    expect(small.className).toContain('h-4 w-7');
    expect(toggle.className).toContain('h-5 w-9');
    await vi.waitFor(() => expect([box, toggle, small].every(control => control.hasAttribute('role'))).toBe(true));
    expect([box.checked, toggle.checked, small.checked]).toEqual([true, false, false]);
  });

  it('isChecked：没有接入文档的控件读不到 checked（undefined），状态就是初始状态；接入后读实时的勾选', async () => {
    // 「必须处理」这类只对部分成员显示的控件从没挂进页面：命令里的布尔字段不能缺着
    const hidden = checkControl(false);
    const preset = checkControl(true, 'switch');
    expect([hidden, preset].map(control => control.checked)).toEqual([undefined, undefined]);
    expect([hidden, preset].map(isChecked)).toEqual([false, true]);
    const live = checkControl(false);
    document.body.append(live);
    await vi.waitFor(() => expect(live.checked).toBe(false));
    expect(isChecked(live)).toBe(false);
    live.checked = true;
    expect(isChecked(live)).toBe(true);
  });
});

describe('下拉选择', () => {
  const roles = [
    { value: 'viewer', label: '只读成员' },
    { value: 'admin', label: '管理员（不能授予自己没有的权限）', disabled: true },
    { value: 'editor', label: 'editor@example.test', user: true }
  ];
  const mounted = (...args: Parameters<typeof select>) => {
    const field = select(...args);
    document.body.append(field.wrapper);
    return field;
  };

  it('选项可以停用：停用的选项仍列在下拉里、文字原样（原因由调用方写进文字），不能被选中', () => {
    const { control } = mounted('角色', roles, 'viewer');
    expect(selectOptions(control)).toEqual([
      { value: 'viewer', textContent: '只读成员', disabled: false },
      { value: 'admin', textContent: '管理员（不能授予自己没有的权限）', disabled: true },
      { value: 'editor', textContent: 'editor@example.test', disabled: false }
    ]);
    expect(control.value).toBe('viewer');
  });

  it('用户内容的选项标 data-user-content；标签是下拉的可访问名称；触发按钮显示当前选项', async () => {
    const { control, trigger, caption } = mounted('角色', roles, 'viewer');
    expect(control.querySelector('ui-select-item[value=editor]')?.getAttribute('data-user-content')).toBe('true');
    expect(control.querySelector('ui-select-item[value=viewer]')?.hasAttribute('data-user-content')).toBe(false);
    expect(caption.textContent).toBe('角色');
    expect(control.dataset['formKey']).toBe('角色');
    await vi.waitFor(() => expect(trigger.getAttribute('aria-labelledby')).toBe(caption.id));
    expect(trigger.textContent).toBe('只读成员');
  });

  it('点触发按钮、点选项选值：值变了并派发 input 与 change；停用的选项点了没有效果', async () => {
    const { control, trigger } = mounted('角色', roles, 'viewer');
    const heard: string[] = [];
    for (const type of ['input', 'change'])
      control.addEventListener(type, () => heard.push(`${type}:${control.value}`));
    // 元素接入文档后异步绑定行为：等触发按钮有了 listbox 语义再点
    await vi.waitFor(() => expect(trigger.getAttribute('aria-haspopup')).toBe('listbox'));
    trigger.click();
    const popup = () => document.querySelector('ui-select-content[data-open]');
    await vi.waitFor(() => expect(popup()).not.toBeNull());
    const item = (value: string) => popup()!.querySelector<HTMLElement>(`ui-select-item[value=${value}]`)!;
    item('admin').click();
    expect(control.value).toBe('viewer');
    item('editor').click();
    await vi.waitFor(() => expect(control.value).toBe('editor'));
    expect(heard).toEqual(['input:editor', 'change:editor']);
    expect(trigger.textContent).toBe('editor@example.test');
  });

  it('锁定的下拉：触发按钮仍可聚焦，但点了与按方向键都不弹出选项，取值不变', async () => {
    const { control, trigger } = mounted('角色', roles, 'viewer', { locked: true });
    await vi.waitFor(() => expect(trigger.getAttribute('aria-haspopup')).toBe('listbox'));
    expect(trigger.disabled).toBe(false);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(document.querySelector('ui-select-content[data-open]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(control.value).toBe('viewer');
  });

  it('没有给初始值时不选中任何选项，取值是空串', () => {
    expect(mounted('角色', roles).control.value).toBe('');
  });

  it('下拉的焦点键：焦点在下拉里（触发按钮、标签或列表里的一项）时取触发按钮上的键；不在下拉里、或触发按钮没有键时没有（ADMIN-US-278 AC#8）', () => {
    // 真浏览器有顶层，展开的列表留在下拉元素里；happy-dom 没有顶层，ui-sdk 展开时把列表搬到 body，这里取收起时留在元素里的选项
    const { control, trigger, caption } = mounted('角色', roles, 'viewer');
    trigger.dataset['focusKey'] = 'member-role:vic';
    const item = queryRequired(control, 'ui-select-item[value=editor]');
    for (const node of [trigger, caption, item]) expect(selectFocusKey(node)).toBe('member-role:vic');
    // 不在下拉里：元素自己带焦点键也不算（整页重绘对它照旧按 id 或 data-testid 找回）
    const plain = element('button');
    plain.dataset['focusKey'] = 'save';
    document.body.append(plain);
    expect(selectFocusKey(plain)).toBeUndefined();
    delete trigger.dataset['focusKey'];
    expect(selectFocusKey(item)).toBeUndefined();
  });

  it('ghost 外观是无边框的文字下拉；停用后触发按钮标 data-disabled', async () => {
    const { control, trigger } = mounted('类别', roles, 'viewer', { ghost: true });
    expect(trigger.classList.contains('select-ghost')).toBe(true);
    control.disabled = true;
    await vi.waitFor(() => expect(trigger.hasAttribute('data-disabled')).toBe(true));
  });
});

describe('字段、输入框与文本框', () => {
  it('输入框在 ui-sdk 字段里：标签是字段标签，提示经字段关联成输入框的描述；aria-label 与标签一致', async () => {
    const { wrapper, control } = input('邀请邮箱', 'a@example.test', 'email', {
      hint: '用于接收邀请',
      placeholder: 'name@company.com'
    });
    document.body.append(wrapper);
    expect(wrapper.localName).toBe('ui-field');
    expect(wrapper.querySelector('ui-field-label')!.textContent).toBe('邀请邮箱');
    expect(control.closest('ui-input')).not.toBeNull();
    expect(control.value).toBe('a@example.test');
    expect(control.type).toBe('email');
    expect(control.placeholder).toBe('name@company.com');
    expect(control.getAttribute('aria-label')).toBe('邀请邮箱');
    expect(control.dataset['formKey']).toBe('邀请邮箱');
    const hint = wrapper.querySelector('ui-field-description')!;
    expect(hint.textContent).toBe('用于接收邀请');
    await vi.waitFor(() => expect(control.getAttribute('aria-describedby')).toBe(hint.id));
    expect(hint.id).not.toBe('');
  });

  it('没有提示时不带描述；多行文本框同样在字段里', () => {
    const { wrapper } = input('名称');
    expect(wrapper.querySelector('ui-field-description')).toBeNull();
    const area = textarea('回复', '好', { placeholder: '回复这条讨论' });
    expect(area.wrapper.localName).toBe('ui-field');
    expect(area.control.closest('ui-textarea')).not.toBeNull();
    expect(area.control.value).toBe('好');
    expect(area.control.getAttribute('rows')).toBe('2');
    expect(area.control.placeholder).toBe('回复这条讨论');
  });
});

describe('复选框与开关', () => {
  const mounted = (...args: Parameters<typeof checkbox>) => {
    const field = checkbox(...args);
    document.body.append(field.wrapper);
    return field;
  };
  const bound = (control: Element) => vi.waitFor(() => expect(control.hasAttribute('role')).toBe(true));

  it('开关：带 switch 角色与滑块，初始勾选；点一下切换并派发 input 与 change', async () => {
    const { control, wrapper } = mounted('等待前面所有阶段', true, true);
    expect(control.localName).toBe('ui-switch');
    expect(control.querySelector('ui-switch-thumb')).not.toBeNull();
    expect(wrapper.tagName).toBe('LABEL');
    expect(wrapper.textContent).toBe('等待前面所有阶段');
    expect(control.getAttribute('aria-label')).toBe('等待前面所有阶段');
    expect(control.dataset['formKey']).toBe('等待前面所有阶段');
    await bound(control);
    expect(control.getAttribute('role')).toBe('switch');
    expect(control.checked).toBe(true);
    const heard: string[] = [];
    for (const type of ['input', 'change'])
      control.addEventListener(type, () => heard.push(`${type}:${control.checked}`));
    control.click();
    await vi.waitFor(() => expect(control.checked).toBe(false));
    expect(heard).toEqual(['input:false', 'change:false']);
  });

  it('复选框：默认不勾选，带勾选标记（图标对读屏隐藏）；点一下勾选', async () => {
    const { control } = mounted('必须处理');
    expect(control.localName).toBe('ui-checkbox');
    expect(control.getAttribute('aria-label')).toBe('必须处理');
    const indicator = control.querySelector('ui-checkbox-indicator')!;
    expect(indicator.getAttribute('aria-hidden')).toBe('true');
    expect(indicator.querySelector('svg')).not.toBeNull();
    await bound(control);
    expect(control.getAttribute('role')).toBe('checkbox');
    expect(control.checked).toBe(false);
    control.click();
    await vi.waitFor(() => expect(control.checked).toBe(true));
  });
});

describe('嵌着用户内容的产品文案', () => {
  it('多个参数是用户内容时各自包成 data-user-content，其余参数照常替换，模板里同一参数出现两次也都替换', () => {
    const node = withUserContent(
      '{v0} 是阶段「{v1}」的指定审核人，共 {v2} 人；{v0}',
      { v0: 'a@example.test', v1: '复核', v2: 2 },
      ['v0', 'v1']
    );
    expect(node.textContent).toBe('a@example.test 是阶段「复核」的指定审核人，共 2 人；a@example.test');
    expect([...node.querySelectorAll('[data-user-content]')].map(item => item.textContent)).toEqual([
      'a@example.test',
      '复核',
      'a@example.test'
    ]);
  });
  it('单个参数的写法照旧', () => {
    const node = withUserContent('分支：{v0}', { v0: '补货' }, 'v0', 'truncate');
    expect(node.textContent).toBe('分支：补货');
    expect(node.className).toBe('truncate');
    expect(node.querySelector('[data-user-content]')?.textContent).toBe('补货');
  });
});

describe('表格外框（ADMIN-US-291 AC#23）', () => {
  it('可聚焦并带名称：列多时键盘停在上面用方向键左右滚动；重绘之后按键找回焦点', () => {
    const table = document.createElement('table');
    const frame = tableFrame(table, '资产', 'Asset');
    expect(frame.tabIndex).toBe(0);
    expect(frame.getAttribute('role')).toBe('group');
    expect(frame.getAttribute('aria-label')).toBe('资产');
    expect(frame.dataset['focusKey']).toBe('table:Asset');
    expect(frame.dataset['testid']).toBe('table-frame-Asset');
    expect(frame.classList.contains('overflow-x-auto')).toBe(true);
    expect([...frame.children]).toEqual([table]);
  });
});
