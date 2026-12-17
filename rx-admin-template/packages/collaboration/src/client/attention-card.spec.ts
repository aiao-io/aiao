import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attentionCard, type AttentionCardOptions } from './attention-card.js';
import { attentionActions, type AttentionItem } from './attention.js';
import { icon, type IconName } from './icons.js';
import { useTranslation } from './translate.js';

beforeEach(() => {
  const window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
});
afterEach(() => {
  useTranslation(undefined);
  vi.unstubAllGlobals();
});

const diverged: AttentionItem = {
  id: 'diverged:task-1',
  kind: 'diverged',
  branchId: 'task-1',
  branchName: '调价 <b>',
  createdAt: 1,
  reason: '这条分支在另一台设备上推送了 {v0} 个版本，本机也有 {v1} 项云端没有的修改',
  values: { v0: 1, v1: 2 },
  remote: { author: 'u2@example.com', at: Date.UTC(2026, 11, 1, 10) },
  actions: [attentionActions.fork, attentionActions['discard-follow']],
  details: [
    { label: '错误码', value: 'diverged' },
    { label: '云端版本', value: 'newer-head' }
  ],
  blocks: true,
  relatesTo: null
};

function mount(item: AttentionItem, overrides: Partial<AttentionCardOptions> = {}) {
  const act = vi.fn();
  const card = attentionCard(item, { id: 'page', online: () => true, blocked: () => null, act, ...overrides });
  const action = (id: string) =>
    card.querySelector<HTMLButtonElement>(`[data-testid="attention-action"][data-action="${id}"]`)!;
  return { card, act, action };
}

describe('需要处理的条目卡片（ADMIN-US-232）', () => {
  it('写明原因、分支名（用户内容）、云端新版本的作者与时间；带 data-kind、data-branch-id；动作按顺序排，第一条是主动作', () => {
    const { card, action } = mount(diverged);
    expect(card.dataset['testid']).toBe('attention-item');
    expect(card.dataset['kind']).toBe('diverged');
    expect(card.dataset['branchId']).toBe('task-1');
    expect(card.dataset['subkind']).toBeUndefined();
    expect(card.textContent).toContain('这条分支在另一台设备上推送了 1 个版本，本机也有 2 项云端没有的修改');
    const branch = card.querySelector('[data-testid="attention-branch"]')!;
    expect(branch.textContent).toBe('分支：调价 <b>');
    expect(branch.querySelector('[data-user-content]')?.textContent).toBe('调价 <b>');
    const remote = card.querySelector('[data-testid="attention-remote"]')!;
    expect(remote.textContent).toContain('云端新版本：u2@example.com');
    expect(remote.querySelector('time')?.getAttribute('datetime')).toBe(
      new Date(Date.UTC(2026, 11, 1, 10)).toISOString()
    );
    const actions = [...card.querySelectorAll<HTMLElement>('[data-testid="attention-action"]')];
    expect(actions.map(node => [node.dataset['action'], node.textContent])).toEqual([
      ['fork', '另存为新分支'],
      ['discard-follow', '放弃本机修改并跟上']
    ]);
    expect(action('fork').className).toContain('btn-primary');
    expect(action('discard-follow').className).toContain('btn-ghost');
  });

  it('超过配额的条目（ADMIN-US-248 AC#5、AC#7）：带 data-scope；没有 manage 的成员看到联系管理员与名单（用户内容），持有 manage 的看到联系部署方、不列名单', () => {
    const quota: AttentionItem = {
      id: 'quota:task-1',
      kind: 'quota-exceeded',
      branchId: 'task-1',
      branchName: '调价',
      createdAt: 1,
      reason: '推送被拒：工作台的{v0}已达配额（已用 {v1}，配额 {v2}）。修改都在此设备，可以导出修改清单',
      values: { v1: '10 个版本', v2: '10 个版本' },
      terms: { v0: '主干版本数' },
      actions: [attentionActions.export],
      details: [{ label: '错误码', value: 'limit' }],
      blocks: false,
      relatesTo: null,
      scope: 'workbench',
      contact: { kind: 'admins', names: ['a@example.com', 'b@example.com'] }
    };
    const { card } = mount(quota);
    expect(card.dataset['scope']).toBe('workbench');
    const contact = card.querySelector<HTMLElement>('[data-testid="quota-contact"]')!;
    expect(contact.dataset['contact']).toBe('admins');
    expect(contact.textContent).toBe('请联系管理员：a@example.com、b@example.com');
    expect(contact.querySelector('[data-user-content]')?.textContent).toBe('a@example.com、b@example.com');
    const deployer = mount({ ...quota, scope: 'member', contact: { kind: 'deployer' } }).card;
    expect(deployer.dataset['scope']).toBe('member');
    const line = deployer.querySelector<HTMLElement>('[data-testid="quota-contact"]')!;
    expect([line.dataset['contact'], line.textContent]).toEqual(['deployer', '配额由部署方设置，请联系部署方提高']);
  });

  it('技术详情默认折叠，展开后逐行列出错误码与版本标识', () => {
    const { card } = mount(diverged);
    const details = card.querySelector<HTMLDetailsElement>('[data-testid="attention-details"]')!;
    expect(details.open).toBe(false);
    expect([...details.querySelectorAll('dt')].map(node => node.textContent)).toEqual(['错误码', '云端版本']);
    expect([...details.querySelectorAll('dd')].map(node => node.textContent)).toEqual(['diverged', 'newer-head']);
  });

  it('点动作交给调用方，带上被点的按钮；子类写进 data-subkind', () => {
    const { card, act, action } = mount({ ...diverged, subkind: 'mirror' });
    expect(card.dataset['subkind']).toBe('mirror');
    action('fork').click();
    expect(act).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'diverged:task-1' }),
      attentionActions.fork,
      action('fork')
    );
  });

  it('离线时需要联网的动作保留、可聚焦，读出离线原因，点击不执行；「放弃」不需要联网（AC#7）', () => {
    const uncertain: AttentionItem = {
      ...diverged,
      id: 'uncertain:op',
      kind: 'uncertain',
      actions: [attentionActions.resend, attentionActions.abandon]
    };
    const { card, act, action } = mount(uncertain, { online: () => false });
    const resend = action('resend');
    expect(resend.disabled).toBe(false);
    expect(resend.getAttribute('aria-disabled')).toBe('true');
    const reason = card.querySelector(`#${resend.getAttribute('aria-describedby')}`)!;
    expect(reason.textContent).toBe('当前离线。联网后可用；离线时不会发出请求');
    resend.click();
    expect(act).not.toHaveBeenCalled();
    expect(action('abandon').hasAttribute('aria-disabled')).toBe(false);
    action('abandon').click();
    expect(act).toHaveBeenCalledOnce();
  });

  it('调用方判定的停用原因（例如同分支有结果不确定的请求）同样保留焦点并读出', () => {
    const { card, act, action } = mount(diverged, {
      blocked: (_item, value) => (value.id === 'fork' ? '这条分支上一次发往云端的操作还没收到结果' : null)
    });
    expect(action('fork').getAttribute('aria-disabled')).toBe('true');
    expect(card.querySelector('[data-testid="attention-action-reason"]')?.textContent).toBe(
      '这条分支上一次发往云端的操作还没收到结果'
    );
    action('fork').click();
    action('discard-follow').click();
    expect(act).toHaveBeenCalledTimes(1);
  });

  it('文案经词条表翻译；原因里是产品文案的参数（命令的说法）一并翻译，数量与用户内容不翻译', () => {
    useTranslation((key, values) => `<${key.replace('collaboration.', '')}|${JSON.stringify(values)}>`);
    const { card } = mount({
      ...diverged,
      reason: '{v0}还没收到结果：可能已生效，也可能没有送到。确认结果，或按原请求重试',
      values: undefined,
      terms: { v0: '推送' }
    });
    expect(card.querySelector('p')?.textContent).toContain('"v0":"<推送|{}>"');
    expect(card.querySelector('[data-testid="attention-action"]')?.textContent).toContain('<另存为新分支|{}>');
  });

  it('本机副本需要修复（ADMIN-US-236）：搬到新分支、重新载入本机副本与继续修复各有自己的图标，不落到缺省的箭头', () => {
    const { action } = mount({
      ...diverged,
      id: 'local-copy:mirror',
      kind: 'local-copy',
      subkind: 'mirror',
      actions: [attentionActions['move-mirror'], attentionActions.reload, attentionActions.resume]
    });
    const glyph = (name: IconName) => icon(name).innerHTML;
    const shown = (id: string) => action(id).querySelector('svg')!.innerHTML;
    expect(shown('move-mirror')).toBe(glyph('git-branch'));
    expect(shown('reload')).toBe(glyph('cloud-download'));
    expect(shown('resume')).toBe(glyph('history'));
    for (const id of ['move-mirror', 'reload', 'resume']) expect(shown(id), id).not.toBe(glyph('arrow-right'));
  });

  it('已被接替的分支（ADMIN-US-256 AC#4）：搬到更新后的分支有自己的图标（合并到那条分支），另存沿用分叉图标', () => {
    const { action } = mount({
      ...diverged,
      id: 'succeeded:task-1',
      kind: 'succeeded',
      actions: [attentionActions['move-successor'], attentionActions.fork]
    });
    const glyph = (name: IconName) => icon(name).innerHTML;
    const shown = (id: string) => action(id).querySelector('svg')!.innerHTML;
    expect(shown('move-successor')).toBe(glyph('git-merge'));
    expect(shown('fork')).toBe(glyph('git-fork'));
  });

  it('已合并分支上搬不动的修改（ADMIN-US-256 AC#7）：逐项选择后搬到新分支有自己的图标（新分支），导出与放弃沿用原图标', () => {
    const { action } = mount({
      ...diverged,
      id: 'merged:task-1',
      kind: 'merged',
      subkind: 'blocked',
      actions: [attentionActions['move-resolve'], attentionActions.export, attentionActions.discard]
    });
    const glyph = (name: IconName) => icon(name).innerHTML;
    const shown = (id: string) => action(id).querySelector('svg')!.innerHTML;
    expect(shown('move-resolve')).toBe(glyph('git-branch'));
    expect(shown('export')).toBe(glyph('download'));
    expect(shown('discard')).toBe(glyph('undo-2'));
    expect(action('move-resolve').textContent).toBe('逐项选择后搬到新分支');
  });

  it('本机副本需要修复（ADMIN-US-236）：调用方给的原因（本页不能移除副本）联网之后照旧成立，离线时先读出它、不写「联网后可用」；调用方放行时需要联网的动作离线照常写离线', () => {
    const repair: AttentionItem = {
      ...diverged,
      id: 'local-copy:reload',
      kind: 'local-copy',
      subkind: 'reload',
      actions: [attentionActions.reload, attentionActions.resume]
    };
    const reasonOf = (card: HTMLElement, node: HTMLElement) =>
      card.querySelector(`#${node.getAttribute('aria-describedby')}`)?.textContent;
    const pending = mount(repair, {
      online: () => false,
      blocked: (_item, value) => (value.id === 'reload' ? '此页面不能移除工作台副本，无法重新载入本机副本' : null)
    });
    expect(pending.action('reload').title).toBe('此页面不能移除工作台副本，无法重新载入本机副本');
    expect(reasonOf(pending.card, pending.action('reload'))).toBe('此页面不能移除工作台副本，无法重新载入本机副本');
    expect(pending.action('resume').title).toBe('当前离线。联网后可用；离线时不会发出请求');
    pending.action('reload').click();
    pending.action('resume').click();
    expect(pending.act).not.toHaveBeenCalled();
    // 其他类型的条目不变：需要联网的动作离线时仍先写离线
    const other = mount(diverged, { online: () => false, blocked: () => '这条分支上一次发往云端的操作还没收到结果' });
    expect(other.action('fork').title).toBe('当前离线。联网后可用；离线时不会发出请求');
  });
});
