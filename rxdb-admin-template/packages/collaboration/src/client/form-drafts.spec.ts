import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { button, checkbox, element, input, section, select, valueText } from './elements.js';
import { FormDrafts } from './form-drafts.js';
import { tx, useTranslation } from './translate.js';
import { disposeUiSdkDom, installUiSdkDom } from './ui-sdk-dom.testing.js';
beforeEach(async () => {
  const window = new Window();
  await installUiSdkDom(window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('sessionStorage', window.sessionStorage);
  vi.stubGlobal('HTMLInputElement', window.HTMLInputElement);
  vi.stubGlobal('HTMLSelectElement', window.HTMLSelectElement);
  vi.stubGlobal('HTMLTextAreaElement', window.HTMLTextAreaElement);
  vi.stubGlobal('Event', window.Event);
});
afterEach(async () => {
  useTranslation(undefined);
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});
describe('pending form inputs across asynchronous refresh', () => {
  it('keeps expanded history stable through live refresh and clears disclosure state across contexts', () => {
    const host = document.createElement('div');
    const state = new FormDrafts(host);
    state.restore('alice/task');
    const original = element('details');
    original.dataset['disclosureKey'] = 'commit:original';
    host.append(original);
    original.open = true;
    state.rememberDisclosures();
    const refreshed = element('details');
    refreshed.dataset['disclosureKey'] = 'commit:original';
    host.replaceChildren(refreshed);
    state.restore('alice/task');
    expect(refreshed.open).toBe(true);
    const other = element('details');
    other.dataset['disclosureKey'] = 'commit:original';
    host.replaceChildren(other);
    state.restore('bob/task');
    expect(other.open).toBe(false);
  });
  it('reports whether a disclosure was open at the last render, and forgets that across contexts', () => {
    const host = document.createElement('div');
    const state = new FormDrafts(host);
    state.restore('alice/task');
    const details = element('details');
    details.dataset['disclosureKey'] = 'commit:a';
    host.append(details);
    expect(state.isOpen('commit:a')).toBe(false);
    details.open = true;
    expect(state.isOpen('commit:a')).toBe(false);
    state.rememberDisclosures();
    expect(state.isOpen('commit:a')).toBe(true);
    expect(state.isOpen('commit:unknown')).toBe(false);
    details.open = false;
    state.rememberDisclosures();
    expect(state.isOpen('commit:a')).toBe(false);
    details.open = true;
    state.rememberDisclosures();
    state.restore('bob/task');
    expect(state.isOpen('commit:a')).toBe(false);
  });
  it('hands keyboard focus on a disclosure summary back to the same disclosure after a redraw', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const state = new FormDrafts(host);
    const build = (...keys: string[]) =>
      keys.map(key => {
        const details = element('details');
        details.dataset['disclosureKey'] = key;
        const summary = element('summary', key, '', true);
        summary.tabIndex = 0;
        details.append(summary);
        return { details, summary };
      });
    const before = build('commit:a', 'commit:b');
    host.append(...before.map(item => item.details));
    expect(state.focusedDisclosure()).toBeUndefined();
    before[1].summary.focus();
    expect(state.focusedDisclosure()).toBe('commit:b');
    const outside = element('button', 'outside', '', true);
    document.body.append(outside);
    outside.focus();
    expect(state.focusedDisclosure()).toBeUndefined();
    before[1].summary.focus();
    const after = build('commit:a', 'commit:b');
    host.replaceChildren(...after.map(item => item.details));
    state.focusDisclosure('commit:b');
    expect(document.activeElement).toBe(after[1].summary);
    state.focusDisclosure('commit:missing');
    expect(document.activeElement).toBe(after[1].summary);
    host.remove();
    outside.remove();
  });
  it('retains typed input and permissions through refresh but clears them for another account or task', () => {
    const host = document.createElement('div');
    const state = new FormDrafts(host);
    host.addEventListener('input', state.remember);
    const name = input('新分支名称', 'Default');
    const grant = checkbox('查看', false);
    host.append(name.wrapper, grant.wrapper);
    state.restore('alice/task');
    name.control.value = 'Keep my name';
    name.control.dispatchEvent(new Event('input', { bubbles: true }));
    grant.control.checked = true;
    grant.control.dispatchEvent(new Event('input', { bubbles: true }));
    const fresh = input('新分支名称', 'Default');
    const freshGrant = checkbox('查看', false);
    host.replaceChildren(fresh.wrapper, freshGrant.wrapper);
    state.restore('alice/task');
    expect(fresh.control.value).toBe('Keep my name');
    expect(freshGrant.control.checked).toBe(true);
    const other = input('新分支名称', 'Other task');
    host.replaceChildren(other.wrapper);
    state.restore('bob/task');
    expect(other.control.value).toBe('Other task');
  });
  it('写回草稿后派发 input 事件：依赖输入事件的重算（如评论发送按钮的启用判定）随草稿恢复', () => {
    const host = document.createElement('div');
    const state = new FormDrafts(host);
    host.addEventListener('input', state.remember);
    state.restore('alice/task');
    const name = input('新分支名称', 'Default');
    host.append(name.wrapper);
    name.control.value = 'Keep my name';
    name.control.dispatchEvent(new Event('input', { bubbles: true }));
    const fresh = input('新分支名称', 'Default');
    host.replaceChildren(fresh.wrapper);
    const heard: string[] = [];
    fresh.control.addEventListener('input', () => heard.push(fresh.control.value));
    state.restore('alice/task');
    expect(fresh.control.value).toBe('Keep my name');
    expect(heard).toEqual(['Keep my name']);
  });
  it('never replaces readonly outputs or a removed select choice', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const state = new FormDrafts(host);
    host.addEventListener('input', state.remember);
    state.restore('alice');
    const choice = select('阶段', [{ value: 'old', label: 'Old' }], 'old');
    const link = input('邀请链接', 'secret');
    host.append(choice.wrapper, link.wrapper);
    [choice.control, link.control].forEach(control => control.dispatchEvent(new Event('input', { bubbles: true })));
    link.control.value = 'New link';
    link.control.readOnly = true;
    const updated = select('阶段', [{ value: 'new', label: 'New' }], 'new');
    choice.wrapper.replaceWith(updated.wrapper);
    state.restore('alice');
    expect(link.control.value).toBe('New link');
    expect(updated.control.value).toBe('new');
  });
  it('keeps a switch and a checkbox state across a redraw', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const state = new FormDrafts(host);
    host.addEventListener('input', state.remember);
    state.restore('alice');
    const wait = checkbox('等待前面所有阶段', false, true);
    const must = checkbox('必须处理');
    host.append(wait.wrapper, must.wrapper);
    await vi.waitFor(() => expect(wait.control.hasAttribute('role') && must.control.hasAttribute('role')).toBe(true));
    wait.control.click();
    await vi.waitFor(() => expect(wait.control.checked).toBe(true));
    const redrawn = checkbox('等待前面所有阶段', false, true);
    const redrawnMust = checkbox('必须处理');
    host.replaceChildren(redrawn.wrapper, redrawnMust.wrapper);
    await vi.waitFor(() => expect(redrawn.control.hasAttribute('role')).toBe(true));
    state.restore('alice');
    expect(redrawn.control.checked).toBe(true);
    expect(redrawnMust.control.checked).toBe(false);
  });
  it('translates product labels and parameters without translating user content', async () => {
    useTranslation(
      (key, values) => `${key.replace('collaboration.', 'translated:')}:${Object.values(values).join(',')}`
    );
    expect(input('名称').control.getAttribute('aria-label')).toBe('translated:名称:');
    expect(section('工作台').textContent).toBe('translated:工作台:');
    expect(tx('恢复到 {v0}', { v0: 'User task' })).toBe('translated:恢复到 {v0}:User task');
    expect(element('h3', '保存全部', '', true).textContent).toBe('保存全部');
    expect(element('td', '保存全部').textContent).toBe('保存全部');
    expect(valueText(null)).toBe('translated:（空）:');
    expect(valueText(undefined)).toBe('translated:（不存在）:');
    expect(valueText({ price: 1 })).toBe('{"price":1}');
    expect(valueText(42)).toBe('42');
    useTranslation(undefined);
    expect(tx('恢复到 {v0}', { v0: 'Local' })).toBe('恢复到 Local');
    let done: () => void = () => undefined;
    const control = button(
      '保存全部',
      () =>
        new Promise<void>(resolve => {
          done = resolve;
        })
    );
    control.click();
    expect(control.disabled).toBe(true);
    done();
    await Promise.resolve();
    await Promise.resolve();
    expect(control.disabled).toBe(false);
  });
  it('restores persistent drafts after reload only for the original verified context', () => {
    const host = document.createElement('div');
    const state = new FormDrafts(host);
    host.addEventListener('input', state.remember);
    state.restore('view', 'alice/team/task');
    const decision = input('回复');
    decision.control.dataset['persistentDraft'] = 'true';
    host.append(decision.wrapper);
    decision.control.value = '999';
    decision.control.dispatchEvent(new Event('input', { bubbles: true }));
    const restored = input('回复');
    restored.control.dataset['persistentDraft'] = 'true';
    host.replaceChildren(restored.wrapper);
    new FormDrafts(host).restore('view', 'alice/team/task');
    expect(restored.control.value).toBe('999');
    restored.control.value = '';
    new FormDrafts(host).restore('view', 'bob/team/task');
    expect(restored.control.value).toBe('');
  });
  it('存储里的持久草稿损坏（不是 JSON、形状不对）时按没有草稿处理并清掉坏值，重绘照常进行', () => {
    for (const broken of ['[["k"', 'null', '{"a":1}', '[["回复:0", null]]', '[1]']) {
      sessionStorage.setItem('admin-collaboration-form:alice/team/task', broken);
      const host = document.createElement('div');
      const restored = input('回复');
      restored.control.dataset['persistentDraft'] = 'true';
      host.append(restored.wrapper);
      const state = new FormDrafts(host);
      expect(() => state.restore('view', 'alice/team/task'), broken).not.toThrow();
      expect(restored.control.value, broken).toBe('');
      expect(sessionStorage.getItem('admin-collaboration-form:alice/team/task'), broken).toBeNull();
    }
  });
  it('存储被禁用（写入抛错）时记住输入不抛错：本页重绘仍保留输入，只是不跨刷新', () => {
    const host = document.createElement('div');
    const state = new FormDrafts(host);
    host.addEventListener('input', state.remember);
    state.restore('view', 'alice/team/task');
    const decision = input('回复');
    decision.control.dataset['persistentDraft'] = 'true';
    host.append(decision.wrapper);
    vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });
    decision.control.value = '999';
    expect(() => state.remember({ target: decision.control } as unknown as Event)).not.toThrow();
    const restored = input('回复');
    restored.control.dataset['persistentDraft'] = 'true';
    host.replaceChildren(restored.wrapper);
    state.restore('view', 'alice/team/task');
    expect(restored.control.value).toBe('999');
  });
});
