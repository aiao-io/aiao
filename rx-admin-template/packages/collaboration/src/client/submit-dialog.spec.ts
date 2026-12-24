import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeModals } from './elements.js';
import { foldPending, type PendingUnit } from './pending-rows.js';
import { confirmSubmit, type SubmitDialogInput } from './submit-dialog.js';
import { disposeUiSdkDom, installUiSdkDom, pressEscape } from './ui-sdk-dom.testing.js';

let window: Window;
beforeEach(async () => {
  window = new Window();
  await installUiSdkDom(window);
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

const unit = (entityId: string): PendingUnit => ({
  namespace: 'public',
  entity: 'Asset',
  entityId,
  operation: 'insert',
  patch: { name: entityId },
  inversePatch: null
});
const q = (testid: string) => document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
const dialog = () => q('submit-dialog')!;
const title = () => q('submit-dialog-title') as HTMLInputElement;
const description = () => q('submit-dialog-description') as HTMLTextAreaElement;
const confirm = () => q('submit-dialog-confirm') as HTMLButtonElement;
/** 送审一条已推送 2 个版本的分支：没有要推送的记录、没有未推送的修改。 */
const base: SubmitDialogInput = {
  mode: 'submit',
  branchName: '调价',
  title: '调价',
  description: '',
  versions: 2,
  head: '0193c4e0-0000-7000-8000-000000000042',
  rows: [],
  unpushed: 0,
  schema: undefined,
  notice: null
};
const type = (control: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  control.value = value;
  control.dispatchEvent(new window.Event('input') as unknown as Event);
};

describe('送审对话框（ADMIN-US-262 AC#1、AC#2、AC#4、AC#8）', () => {
  it('送审：标题预填分支名，写明目标是主干、审核的是已推送的 2 个版本与截至的版本、工作台里有查看权的成员都能看到；确认交回标题与说明', async () => {
    const answer = confirmSubmit(base);
    expect(dialog().dataset['mode']).toBe('submit');
    expect(dialog().textContent).toContain('送审分支「调价」');
    expect(title().value).toBe('调价');
    expect(description().value).toBe('');
    const text = dialog().textContent ?? '';
    expect(text).toContain('目标：主干');
    expect(text).toContain('审核的是已推送的 2 个版本，截至 00000042');
    expect(text).toContain('工作台里有查看权的成员都能看到这条变更请求');
    expect(text).toContain('审核者批准之后才能合并');
    expect(confirm().textContent).toContain('送审');
    type(description(), '按季度调整');
    confirm().click();
    await expect(answer).resolves.toEqual({ title: '调价', description: '按季度调整' });
    expect(q('submit-dialog')).toBeNull();
  });

  it('标题清空时确认停用、可聚焦并写明原因，点了不交回；填回之后可以确认，首尾空白去掉', async () => {
    const answer = confirmSubmit(base);
    type(title(), '   ');
    expect(confirm().getAttribute('aria-disabled')).toBe('true');
    const reason = document.getElementById(confirm().getAttribute('aria-describedby')!);
    expect(reason?.textContent).toBe('标题不能为空');
    confirm().click();
    // 按钮在点击处理期间短暂停用，等它恢复再点
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(q('submit-dialog')).not.toBeNull();
    type(title(), '  调价（第二季度）  ');
    expect(confirm().getAttribute('aria-disabled')).toBeNull();
    confirm().click();
    await expect(answer).resolves.toEqual({ title: '调价（第二季度）', description: '' });
  });

  it('推送并送审（AC#2）：先列出将推送的 3 条记录，再写明推送后工作台成员可见、审核的是推送之后的版本；确认按钮写明推送并送审', async () => {
    const rows = foldPending([unit('a1'), unit('a2'), unit('a3')]);
    const answer = confirmSubmit({ ...base, rows });
    const items = [...dialog().querySelectorAll<HTMLElement>('[data-testid="push-record-row"]')];
    expect(items.map(item => item.dataset['recordId'])).toEqual(['a1', 'a2', 'a3']);
    const text = dialog().textContent ?? '';
    expect(text).toContain('共 3 条记录');
    expect(text).toContain('推送后工作台成员可见，审核的是推送之后的版本');
    expect(text.indexOf('共 3 条记录')).toBeLessThan(text.indexOf('推送后工作台成员可见'));
    expect(confirm().textContent).toContain('推送并送审');
    confirm().click();
    await expect(answer).resolves.toEqual({ title: '调价', description: '' });
  });

  it('请求合并（AC#4）：模式是 request-merge，写明不需要批准、由有合并权的成员合并；推送时按钮写明推送并请求合并', async () => {
    void confirmSubmit({ ...base, mode: 'request-merge' });
    expect(dialog().dataset['mode']).toBe('request-merge');
    expect(dialog().textContent).toContain('请求合并分支「调价」');
    expect(dialog().textContent).toContain('不需要批准，由有合并权的成员合并');
    expect(dialog().textContent).toContain('合并的是已推送的 2 个版本');
    expect(confirm().textContent).toContain('请求合并');
    q('submit-dialog-cancel')!.click();
    void confirmSubmit({ ...base, mode: 'request-merge', rows: foldPending([unit('a1')]) });
    expect(confirm().textContent).toContain('推送并请求合并');
  });

  it('合并到主干（ADMIN-US-262 步骤四，AC#10）：模式是 merge-to-main，先列出将进入主干的记录，写明合并的是已推送的版本、不需要批准、合并后分支归档；确认按钮写明合并到主干，交回标题与说明', async () => {
    const rows = foldPending([unit('a1'), unit('a2')]);
    const answer = confirmSubmit({ ...base, mode: 'merge-to-main', rows });
    expect(dialog().dataset['mode']).toBe('merge-to-main');
    const text = dialog().textContent ?? '';
    expect(text).toContain('合并分支「调价」到主干');
    expect(text).toContain('将进入主干的 2 条记录');
    expect(
      [...dialog().querySelectorAll<HTMLElement>('[data-testid="push-record-row"]')].map(row => row.dataset['recordId'])
    ).toEqual(['a1', 'a2']);
    expect(text).toContain('合并的是已推送的 2 个版本，截至 00000042');
    expect(text).toContain('不需要批准，确认即合并进主干');
    expect(text).toContain('合并后分支「调价」归档');
    expect(text).not.toContain('推送后工作台成员可见');
    expect(confirm().textContent).toContain('合并到主干');
    confirm().click();
    await expect(answer).resolves.toEqual({ title: '调价', description: '' });
  });

  it('送审升级前未送审的那一条（AC#8）：预填原来的标题与说明；本机还有未推送的修改时写明它们不纳入这次送审', () => {
    void confirmSubmit({ ...base, title: '旧标题', description: '旧说明', unpushed: 1 });
    expect(title().value).toBe('旧标题');
    expect(description().value).toBe('旧说明');
    expect(dialog().textContent).toContain('本机还有 1 项未推送的修改，不纳入这次送审');
  });

  it('从变更请求页送审另一条分支上未送审的那一条：本机不知道版本数时只写截至的版本', () => {
    void confirmSubmit({ ...base, versions: null });
    expect(dialog().textContent).toContain('审核的是已推送的版本，截至 00000042');
    q('submit-dialog-cancel')!.click();
    void confirmSubmit({ ...base, mode: 'request-merge', versions: null });
    expect(dialog().textContent).toContain('合并的是已推送的版本，截至 00000042');
  });

  it('重读之后再确认（收到 stale）：写明原因与新的截至版本', () => {
    void confirmSubmit({
      ...base,
      head: 'newer-head',
      notice: '分支在确认之前有了新的版本，已按云端重读，请核对后再确认'
    });
    const notice = q('submit-dialog-notice')!;
    expect(notice.textContent).toContain('有了新的版本');
    expect(dialog().textContent).toContain('截至 newer-head');
  });

  it.each([
    ['标题栏的「关闭」', () => q('dialog-close')!.click()],
    ['协作界面卸载', () => closeModals()]
  ])('%s与取消一样交回 null，不会一直等着', async (_, leave) => {
    const answer = confirmSubmit(base);
    leave();
    await expect(answer).resolves.toBeNull();
    expect(q('submit-dialog')).toBeNull();
  });

  it('取消与 Esc 交回 null，对话框移除', async () => {
    const cancelled = confirmSubmit(base);
    q('submit-dialog-cancel')!.click();
    await expect(cancelled).resolves.toBeNull();
    expect(q('submit-dialog')).toBeNull();
    const escaped = confirmSubmit(base);
    await pressEscape(dialog());
    await expect(escaped).resolves.toBeNull();
    expect(q('submit-dialog')).toBeNull();
  });
});
