import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setInvitationsEnabled } from '../invitations-switch.js';
import { collaborationEnglish } from '../messages.js';
import { CollaborationError, type Member, type Notice, type Stage, type WorkspaceSummary } from '../model.js';
import { stagesFor } from '../protection.js';
import type { ReadSource } from '../read-source.js';
import { CollaborationReader } from '../reader.js';
import { rolePresets } from '../roles.js';
import type { CollaborationController } from './controller.js';
import { element, type CheckControl, type ModalDialog, type Perform } from './elements.js';
import { noticeRow } from './notifications-view.js';
import { protectionView } from './protection-view.js';
import { TaskLedger } from './task-ledger.js';
import { memoryStorage } from './team.testing.js';
import { disposeUiSdkDom, installUiSdkDom } from './ui-sdk-dom.testing.js';

let window: Window;
beforeEach(async () => {
  window = new Window({ url: 'https://app.example/protection' });
  await installUiSdkDom(window);
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('location', window.location);
  vi.stubGlobal('Event', window.Event);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

const person = (id: string, granted: readonly string[]): Member =>
  ({ id, email: `${id}@example.test`, permissions: [...granted], generation: 1, active: true }) as Member;
/** 管理员 alice（操作者，持有审核权）、审核者 bob、编辑者 carol（没有审核权）。 */
const team = () => [
  person('alice', rolePresets.admin),
  person('bob', rolePresets.reviewer),
  person('carol', rolePresets.editor)
];
const review = (): Stage => stagesFor('review')[0];
const stage = (id: string, name: string, overrides: Partial<Stage> = {}): Stage => ({
  id,
  name,
  minimum: 1,
  reviewers: [],
  after: [],
  ...overrides
});
const strict: Perform = async work => {
  await work();
};
/** 吞掉失败的执行入口：断言命令被拒之后的界面状态（真实的执行入口会把错误显示为提示）。 */
const ignoreFailure: Perform = async work => {
  await work().catch(() => undefined);
};

interface Options {
  members?: Member[];
  stages?: Stage[];
  version?: number;
  online?: boolean;
  snapshot?: boolean;
  perform?: Perform;
}
/** 主干保护页的桩控制器与渲染入口：`render()` 相当于挂载方在控制器变化后重新取一遍页面。 */
function setup(options: Options = {}) {
  const snapshot = {
    teamId: 'team',
    appId: 'assets',
    members: options.members ?? team(),
    policy: { version: options.version ?? 1, stages: options.stages ?? stagesFor('review') }
  } as unknown as WorkspaceSummary;
  const ledger = new TaskLedger(memoryStorage());
  const workbench = { teamId: 'team', appId: 'assets', name: '工作台甲' };
  const controller = {
    user: { id: 'alice', email: 'alice@example.test', verified: true },
    workspace: options.snapshot === false ? null : workbench,
    snapshot: options.snapshot === false ? null : snapshot,
    online: options.online ?? true,
    tasks: { ledger },
    rememberedWorkbench: () => workbench,
    reader: { openRequests: vi.fn(async () => 2) },
    refresh: vi.fn(async () => undefined),
    run: vi.fn<(command: Record<string, unknown>) => Promise<Record<string, unknown>>>(async () => ({}))
  };
  const navigate = vi.fn<(path: string) => void>();
  const host = element('div');
  document.body.append(host);
  const render = () => {
    const page = protectionView(controller as unknown as CollaborationController, options.perform ?? strict, {
      navigate
    });
    host.replaceChildren(page);
    return page;
  };
  return { controller, snapshot, ledger, navigate, render, view: render() };
}

const byTestId = (root: ParentNode, id: string) => [...root.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const option = (root: ParentNode, level: string) =>
  root.querySelector<HTMLElement>(`[data-testid="protection-level-option"][data-level="${level}"]`)!;
const radio = (root: ParentNode, level: string) => option(root, level).querySelector<HTMLInputElement>('input')!;
/** 选一档：单选的 change 事件即换档（页面只重绘分区内部，取同一个页面节点里的新内容）。 */
function choose(root: ParentNode, level: string) {
  const control = radio(root, level);
  control.checked = true;
  control.dispatchEvent(new Event('change'));
}
const cards = (root: ParentNode) => byTestId(root, 'stage-card');
const save = (root: ParentNode) => byTestId(root, 'settings-save')[0] as HTMLButtonElement;
const field = (card: HTMLElement, label: string) =>
  card.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
function type(control: HTMLInputElement, value: string) {
  control.value = value;
  control.dispatchEvent(new Event('input'));
}
function toggle(control: CheckControl, checked: boolean) {
  control.checked = checked;
  control.dispatchEvent(new Event('change'));
}
const reviewer = (card: HTMLElement, id: string) =>
  card.querySelector<CheckControl>(`[data-testid="stage-reviewer"][data-member-id="${id}"]`)!;
const dialog = () => document.querySelector<ModalDialog>('[data-testid="settings-confirm"]');
const effects = () =>
  Object.fromEntries(
    [...(dialog()?.querySelectorAll<HTMLElement>('[data-testid="settings-confirm-effect"]') ?? [])].map(item => [
      item.dataset['effect'],
      item.textContent
    ])
  );
/** 点「保存」并等确认框出现。 */
async function openConfirm(root: ParentNode) {
  save(root).click();
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
}
/** 在确认框里确认保存，等命令发出。 */
async function confirm(controller: ReturnType<typeof setup>['controller'], times = 1) {
  dialog()!.querySelector<HTMLButtonElement>('[data-testid="settings-confirm-submit"]')!.click();
  await vi.waitFor(() => expect(controller.run).toHaveBeenCalledTimes(times));
}

describe('「主干保护」页：三档（ADMIN-US-243）', () => {
  it('默认配置：第一个分区是主干保护，三档单选各有一句说明，当前选中需要审核并显示修订号；没有改动时保存不可用（AC#1）', () => {
    const { view } = setup();
    expect(view.dataset['testid']).toBe('protection-page');
    expect(byTestId(view, 'settings-section')[0].dataset['section']).toBe('protection');
    expect(byTestId(view, 'protection-level-option').map(item => item.dataset['level'])).toEqual([
      'none',
      'review',
      'staged'
    ]);
    for (const level of ['none', 'review', 'staged']) {
      const description = option(view, level).querySelector('p')!;
      expect(description.textContent).toContain('合并');
      expect(description.textContent).toContain('处理退回修改');
      expect(radio(view, level).getAttribute('aria-describedby')).toContain(description.id);
    }
    expect(radio(view, 'review').checked).toBe(true);
    expect([radio(view, 'none').checked, radio(view, 'staged').checked]).toEqual([false, false]);
    expect(byTestId(view, 'protection-revision')[0].textContent).toBe('修订 1');
    expect(cards(view)).toEqual([]);
    expect(save(view).getAttribute('aria-disabled')).toBe('true');
    expect(byTestId(view, 'protection-reason').map(item => item.textContent)).toContain('没有改动');
  });

  it('选多级审批以当前配置为起点展开阶段配置：增删阶段，填阶段名、所需人数、指定审核人与是否等待前面的阶段，保存发出整份阶段（AC#1）', async () => {
    const { view, controller } = setup();
    choose(view, 'staged');
    expect(cards(view)).toHaveLength(1);
    expect(field(cards(view)[0], '阶段名称').value).toBe('审核');
    // 以当前配置为起点、还没有改动：保存仍不可用；第一个阶段前面没有阶段，没有「等待前面所有阶段」
    expect(save(view).getAttribute('aria-disabled')).toBe('true');
    expect(cards(view)[0].textContent).not.toContain('等待前面所有阶段');
    byTestId(view, 'stage-add')[0].click();
    expect(cards(view)).toHaveLength(2);
    const second = cards(view)[1];
    expect(field(second, '阶段名称').value).toBe('新阶段');
    type(field(second, '阶段名称'), '财务复核');
    type(field(second, '所需人数'), '1');
    toggle(cards(view)[1].querySelector<CheckControl>('ui-switch')!, true);
    toggle(reviewer(cards(view)[1], 'bob'), true);
    expect(save(view).getAttribute('aria-disabled')).toBe('false');
    await openConfirm(view);
    await confirm(controller);
    const command = controller.run.mock.calls[0][0] as { stages: Stage[] };
    expect(command).toMatchObject({ type: 'policy', expectedVersion: 1 });
    expect(command.stages).toEqual([
      review(),
      { id: second.dataset['stageId'], name: '财务复核', minimum: 1, reviewers: ['bob'], after: ['review'] }
    ]);
  });

  it('删阶段：后面阶段的前置随之去掉；多级审批至少留一个阶段，最后一个的删除保留焦点并写明原因', async () => {
    const { view } = setup({
      stages: [stage('a', '甲'), stage('b', '乙', { after: ['a'] }), stage('c', '丙', { after: ['a', 'b'] })],
      version: 3
    });
    expect(radio(view, 'staged').checked).toBe(true);
    byTestId(cards(view)[0], 'stage-remove')[0].click();
    expect(cards(view).map(card => card.dataset['stageId'])).toEqual(['b', 'c']);
    // 丙原来等待甲与乙（全部前面的阶段），删掉甲之后仍是等待前面所有阶段
    // 开关接入文档后异步绑定，勾选状态随后才读得到
    await vi.waitFor(() => expect(cards(view)[1].querySelector<CheckControl>('ui-switch')!.checked).toBe(true));
    byTestId(cards(view)[0], 'stage-remove')[0].click();
    const last = byTestId(cards(view)[0], 'stage-remove')[0];
    expect(last.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(last.getAttribute('aria-describedby')!)?.textContent).toContain(
      '至少要有一个审批阶段'
    );
    last.click();
    expect(cards(view)).toHaveLength(1);
  });

  it('经命令写入的部分前置原样显示为阶段名清单，没动这一项时保存不改写它', async () => {
    const { view, controller } = setup({
      stages: [stage('a', '甲'), stage('b', '乙'), stage('c', '丙', { after: ['a'] })],
      version: 2
    });
    expect(cards(view)[2].textContent).toContain('只等待这些阶段：甲');
    await vi.waitFor(() => expect(cards(view)[2].querySelector<CheckControl>('ui-switch')!.checked).toBe(false));
    type(field(cards(view)[0], '阶段名称'), '甲方');
    await openConfirm(view);
    await confirm(controller);
    expect((controller.run.mock.calls[0][0] as { stages: Stage[] }).stages[2].after).toEqual(['a']);
  });
});

describe('保存前的确认（ADMIN-US-243）', () => {
  it('改选无需审核：确认框写明原档与新档和进行中的变更请求数、预览与批准会过期；取消不发命令，确认后按草稿所基于的修订号保存（AC#2）', async () => {
    const { view, controller, snapshot, render } = setup();
    choose(view, 'none');
    expect(cards(view)).toEqual([]);
    await openConfirm(view);
    expect(controller.reader.openRequests).toHaveBeenCalledWith({ teamId: 'team', appId: 'assets', name: '工作台甲' });
    expect(effects()['level']).toBe('主干保护将由「需要审核」改为「无需审核」');
    expect(effects()['requests']).toBe(
      '2 条进行中的变更请求的合并预览与已有批准会过期，之后由分支所有者或有合并权的成员重新生成合并预览'
    );
    expect(effects()['notify']).toBe('保存后通知工作台的其他成员');
    dialog()!.querySelector<HTMLButtonElement>('[data-testid="settings-confirm-cancel"]')!.click();
    expect(dialog()).toBeNull();
    expect(controller.run).not.toHaveBeenCalled();
    await openConfirm(view);
    await confirm(controller);
    expect(controller.run).toHaveBeenCalledWith({ type: 'policy', stages: [], expectedVersion: 1 });
    // 保存成功后草稿作废：挂载方重读到新修订之后显示新档
    snapshot.policy = { version: 2, stages: [] };
    const next = render();
    expect(radio(next, 'none').checked).toBe(true);
    expect(byTestId(next, 'protection-revision')[0].textContent).toBe('修订 2');
    expect(save(next).getAttribute('aria-disabled')).toBe('true');
  });

  it('没有进行中的变更请求时如实写明；多级审批表单改到规范阶段时写明保存后显示为需要审核，并列出被替换掉的阶段', async () => {
    const { view, controller } = setup({ stages: [review(), stage('finance', '财务复核', { after: ['review'] })] });
    controller.reader.openRequests.mockResolvedValue(0);
    expect(radio(view, 'staged').checked).toBe(true);
    byTestId(cards(view)[1], 'stage-remove')[0].click();
    await openConfirm(view);
    expect(effects()).toMatchObject({
      level: '主干保护将由「多级审批」改为「需要审核」',
      'shown-as': '这份配置与「需要审核」相同，保存后显示为「需要审核」',
      replaced: '将被替换掉的阶段：审核、财务复核',
      requests: '没有进行中的变更请求受影响'
    });
    expect(dialog()!.querySelector<HTMLElement>('[data-effect="requests"]')!.dataset['count']).toBe('0');
  });

  it('同一档里改阶段配置：确认框写明档位不变、阶段配置会更新', async () => {
    const { view } = setup({ stages: [stage('legal', '法务')], version: 5 });
    type(field(cards(view)[0], '所需人数'), '2');
    await openConfirm(view);
    expect(effects()['level']).toBe('主干保护仍为「多级审批」，审批阶段的配置会更新');
    expect(effects()['replaced']).toBeUndefined();
  });
});

describe('升级前的配置原样推导（ADMIN-US-243 AC#4）', () => {
  it('零个阶段、默认的一个阶段、指定了审核人的两个阶段、改名为「法务」的单阶段依次显示为三档；打开页面不发任何命令', () => {
    const cases: [Stage[], string][] = [
      [[], 'none'],
      [[review()], 'review'],
      [[stage('first', '初审', { reviewers: ['bob'] }), stage('second', '复核', { after: ['first'] })], 'staged'],
      [[{ ...review(), name: '法务' }], 'staged']
    ];
    for (const [stages, level] of cases) {
      const { view, controller } = setup({ stages, version: 4 });
      expect(radio(view, level).checked, level).toBe(true);
      expect(cards(view).map(card => field(card, '阶段名称').value)).toEqual(
        level === 'staged' ? stages.map(item => item.name) : []
      );
      expect(save(view).getAttribute('aria-disabled')).toBe('true');
      expect(controller.run).not.toHaveBeenCalled();
    }
  });
});

describe('配置的校验与提示（ADMIN-US-243 AC#5、AC#11）', () => {
  it('所需人数填 0 或 101：该项旁写明人数须为 1～100，保存不可用；改回合规的人数后可以保存', () => {
    const { view } = setup({ stages: [stage('legal', '法务')], version: 2 });
    const card = cards(view)[0];
    for (const value of ['0', '101', '2.5', '']) {
      type(field(card, '所需人数'), value);
      const error = byTestId(card, 'stage-field-error').find(item => !item.hidden)!;
      expect(error.textContent, value).toBe('人数须为 1～100 的整数');
      expect(field(card, '所需人数').getAttribute('aria-invalid')).toBe('true');
      expect(save(view).getAttribute('aria-disabled')).toBe('true');
    }
    type(field(card, '所需人数'), '2');
    expect(byTestId(card, 'stage-field-error').every(item => item.hidden)).toBe(true);
    expect(save(view).getAttribute('aria-disabled')).toBe('false');
    type(field(card, '阶段名称'), '  ');
    expect(byTestId(view, 'protection-reason').map(item => item.textContent)).toContain('阶段名不能为空');
    expect(save(view).getAttribute('aria-disabled')).toBe('true');
  });

  it('没有审核权的成员留在名单里但不可勾选，并标注没有审核权', () => {
    const { view } = setup({ stages: [stage('legal', '法务')], version: 2 });
    const carol = reviewer(cards(view)[0], 'carol');
    expect(carol.disabled).toBe(true);
    expect(carol.dataset['ineligible']).toBe('no-review');
    expect(carol.closest('label')!.textContent).toContain('（没有审核权）');
    // 标注是复选框名称的一部分：ui-sdk 的复选框不从外面的 label 取名称，读屏要随复选框一起读出标注
    expect(carol.getAttribute('aria-label')).toMatch(/^carol.*（没有审核权）$/);
    expect(reviewer(cards(view)[0], 'bob').disabled).toBe(false);
  });

  it('所需人数多于合格审核者：警告写明几人、需要几人并给出出路，仍可以保存；恰好等于时另作提示', async () => {
    const { view, navigate, controller } = setup({ stages: [stage('legal', '法务')], version: 2 });
    const card = cards(view)[0];
    type(field(card, '所需人数'), '3');
    const warning = byTestId(card, 'stage-shortfall')[0];
    expect(warning.dataset['severity']).toBe('shortfall');
    expect(warning.textContent).toContain('合格审核者 2 人，少于所需的 3 人');
    expect(save(view).getAttribute('aria-disabled')).toBe('false');
    const outlets = Object.fromEntries(
      byTestId(warning, 'protection-outlet').map(item => [item.dataset['outlet'], item])
    );
    expect(Object.keys(outlets).sort()).toEqual(['invite', 'members', 'none']);
    outlets['invite'].click();
    outlets['members'].click();
    expect(navigate.mock.calls).toEqual([['/invite'], ['/members']]);
    type(field(cards(view)[0], '所需人数'), '2');
    expect(byTestId(cards(view)[0], 'stage-shortfall')[0].dataset['severity']).toBe('self-review');
    // 名单只有 bob 时只有 1 名合格审核者
    toggle(reviewer(cards(view)[0], 'bob'), true);
    expect(byTestId(cards(view)[0], 'stage-shortfall')[0].textContent).toContain('合格审核者 1 人，少于所需的 2 人');
    byTestId(cards(view)[0], 'protection-outlet')
      .find(item => item.dataset['outlet'] === 'none')!
      .click();
    expect(radio(view, 'none').checked).toBe(true);
    await openConfirm(view);
    await confirm(controller);
    expect(controller.run).toHaveBeenCalledWith({ type: 'policy', stages: [], expectedVersion: 2 });
  });

  it('名单里已有的指定审核人失去了审核权或已离开：分别标出，保存不可用，直到移除他们', async () => {
    const { view, controller } = setup({
      stages: [stage('legal', '法务', { reviewers: ['bob', 'carol', 'dave-0123456789'] })],
      version: 6
    });
    const card = () => cards(view)[0];
    const carol = reviewer(card(), 'carol');
    expect([carol.checked, carol.disabled, carol.dataset['ineligible']]).toEqual([true, false, 'no-review']);
    expect(carol.closest('label')!.textContent).toContain('已没有审核权');
    expect(carol.getAttribute('aria-label')).toMatch(/^carol.*（已没有审核权/);
    const dave = reviewer(card(), 'dave-0123456789');
    expect(dave.dataset['ineligible']).toBe('left');
    expect(dave.closest('label')!.textContent).toContain('已离开的成员 dave-0123456…');
    type(field(card(), '所需人数'), '1');
    type(field(card(), '阶段名称'), '法务复核');
    expect(save(view).getAttribute('aria-disabled')).toBe('true');
    expect(byTestId(view, 'protection-reason').map(item => item.textContent)).toContain(
      '指定审核人里有已没有审核权或已离开的成员：移除他们或恢复审核权后才能保存'
    );
    toggle(reviewer(card(), 'carol'), false);
    toggle(reviewer(card(), 'dave-0123456789'), false);
    expect(reviewer(card(), 'dave-0123456789')).toBeNull();
    expect(save(view).getAttribute('aria-disabled')).toBe('false');
    await openConfirm(view);
    await confirm(controller);
    expect((controller.run.mock.calls[0][0] as { stages: Stage[] }).stages[0].reviewers).toEqual(['bob']);
  });

  it('「需要审核」一档：能批准的只有管理员一人时写明并给出邀请入口，不拦保存；有第二名审核者后提示消失（AC#11）', () => {
    const alone = setup({ members: [person('alice', rolePresets.admin)] });
    const hint = byTestId(option(alone.view, 'review'), 'protection-reviewer-hint')[0];
    expect(hint.dataset['severity']).toBe('self-review');
    expect(hint.textContent).toContain('能批准变更请求的只有 alice@example.test 1 人');
    expect(byTestId(hint, 'protection-outlet').map(item => item.dataset['outlet'])).toContain('invite');
    // 编辑者加入后仍只有一人能批准
    const withEditor = setup({ members: [person('alice', rolePresets.admin), person('carol', rolePresets.editor)] });
    expect(byTestId(withEditor.view, 'protection-reviewer-hint')).toHaveLength(1);
    // 审核者加入后提示消失；选的不是「需要审核」时也不显示
    expect(byTestId(setup().view, 'protection-reviewer-hint')).toEqual([]);
    choose(alone.view, 'none');
    expect(byTestId(alone.view, 'protection-reviewer-hint')).toEqual([]);
  });
});

describe('不用邀请的部署', () => {
  it('合格审核者不足时的出路里没有「邀请成员」，其余照旧', () => {
    setInvitationsEnabled(false);
    try {
      const { view } = setup({ members: [person('alice', rolePresets.admin)] });
      const [hint] = byTestId(option(view, 'review'), 'protection-reviewer-hint');
      expect(byTestId(hint, 'protection-outlet').map(item => item.dataset['outlet'])).toEqual(['members', 'none']);
    } finally {
      setInvitationsEnabled(true);
    }
  });
});

describe('一人只计一个阶段的合格审核者警告（ADMIN-US-263，ADMIN-US-243 AC#5 第三种情形改口径）', () => {
  const coverage = (root: ParentNode) => byTestId(root, 'protection-coverage');

  it('AC#3 场景二：两个阶段各需 1 人，合格的只有管理员与一名审核者——各阶段单看都够，一人只计一个阶段时恰好够：写明他们自己发起的变更请求凑不齐全部阶段并给出出路；第三名审核者加入后警告消失', () => {
    const stages = [stage('first', '初审'), stage('second', '复核')];
    const { view, navigate } = setup({ stages, version: 3 });
    expect(byTestId(view, 'stage-shortfall')).toEqual([]);
    const [warning] = coverage(view);
    expect(warning.dataset['severity']).toBe('self-review');
    expect(warning.textContent).toContain(
      '一人只计一个阶段时合格审核者刚好够：alice@example.test、bob@example.test 自己发起的变更请求凑不齐全部审批阶段（不能审核自己的变更请求）'
    );
    const outlets = byTestId(warning, 'protection-outlet');
    expect(outlets.map(item => item.dataset['outlet']).sort()).toEqual(['invite', 'members', 'none']);
    outlets.find(item => item.dataset['outlet'] === 'invite')!.click();
    expect(navigate).toHaveBeenCalledWith('/invite');
    expect(save(view).getAttribute('aria-disabled')).toBe('true');
    const more = setup({ stages, version: 3, members: [...team(), person('dave', rolePresets.reviewer)] });
    expect(coverage(more.view)).toEqual([]);
  });

  it('「两人会签」含甲乙、「指定复核」只指定乙：各阶段单看都凑得齐，一人只计一个阶段时凑不齐——写明共需几人次、至多凑得出几人次，仍可以保存；改成会签 1 人后改为刚好够', () => {
    const stages = [
      stage('pair', '两人会签', { minimum: 2, reviewers: ['alice', 'bob'] }),
      stage('check', '指定复核', { reviewers: ['bob'] })
    ];
    const { view } = setup({ stages, version: 4 });
    expect(byTestId(view, 'stage-shortfall').map(item => item.dataset['severity'])).toEqual([
      'self-review',
      'self-review'
    ]);
    const [warning] = coverage(view);
    expect(warning.dataset['severity']).toBe('shortfall');
    expect(warning.textContent).toContain(
      '一人只计一个阶段时合格审核者凑不齐全部审批阶段：共需 3 人次，至多凑得出 2 人次，变更请求得不到全部阶段的批准，仍可以保存'
    );
    type(field(cards(view)[0], '阶段名称'), '会签');
    expect(save(view).getAttribute('aria-disabled')).toBe('false');
    type(field(cards(view)[0], '所需人数'), '1');
    // 会签 1 人（甲乙都合格）、复核只有乙：复核的卡片写明恰好够、只覆盖乙；甲也是关键成员（少了他，乙只能计入一个阶段），没有卡片写到
    // 他，全部阶段的警告只写甲
    expect(byTestId(view, 'stage-shortfall').map(item => item.dataset['severity'])).toEqual(['self-review']);
    const [critical] = coverage(view);
    expect(critical.dataset['severity']).toBe('self-review');
    expect(critical.textContent).toContain(
      '一人只计一个阶段时合格审核者刚好够：alice@example.test 自己发起的变更请求凑不齐全部审批阶段（不能审核自己的变更请求）'
    );
    toggle(reviewer(cards(view)[1], 'alice'), true);
    expect(coverage(view).map(item => item.dataset['severity'])).toEqual(['self-review']);
    expect(coverage(view)[0].textContent).toContain('alice@example.test、bob@example.test 自己发起的变更请求');
  });

  it('关键成员都已由写明恰好够的阶段卡片覆盖时不再重复写刚好够', () => {
    // 初审只指定乙、复核只指定甲：两张卡片都写明恰好够，关键成员甲乙各在一张卡片的合格审核者里
    const { view } = setup({
      stages: [stage('first', '初审', { reviewers: ['bob'] }), stage('second', '复核', { reviewers: ['alice'] })],
      version: 6
    });
    expect(byTestId(view, 'stage-shortfall').map(item => item.dataset['severity'])).toEqual([
      'self-review',
      'self-review'
    ]);
    expect(coverage(view)).toEqual([]);
  });

  it('有阶段单看就凑不齐、或所需人数不合规时只显示阶段卡片上的警告与行内错误，不另写全部阶段的警告', () => {
    const { view } = setup({ stages: [stage('first', '初审', { minimum: 3 }), stage('second', '复核')], version: 5 });
    expect(byTestId(view, 'stage-shortfall').map(item => item.dataset['severity'])).toEqual(['shortfall']);
    expect(coverage(view)).toEqual([]);
    type(field(cards(view)[0], '所需人数'), '0');
    expect(coverage(view)).toEqual([]);
  });
});

describe('草稿与并发（ADMIN-US-243 AC#6）', () => {
  it('别人先保存之后：没保存的输入仍在并提示已被修改；按旧修订号保存被拒后输入仍在，载入最新后显示最新配置', async () => {
    const { view, controller, snapshot, render } = setup({ perform: ignoreFailure });
    choose(view, 'staged');
    type(field(cards(view)[0], '阶段名称'), '初审');
    snapshot.policy = { version: 2, stages: [{ ...review(), name: '复核', minimum: 2 }] };
    const concurrent = render();
    expect(field(cards(concurrent)[0], '阶段名称').value).toBe('初审');
    expect(byTestId(concurrent, 'protection-revision')[0].textContent).toBe('修订 2');
    expect(byTestId(concurrent, 'settings-stale')[0].textContent).toContain('现为修订 2');
    controller.run.mockRejectedValueOnce(new CollaborationError('stale', '版本已变化，请刷新后重试'));
    await openConfirm(concurrent);
    await confirm(controller);
    expect(controller.run.mock.calls[0][0]).toMatchObject({ type: 'policy', expectedVersion: 1 });
    await vi.waitFor(() => expect(controller.refresh).toHaveBeenCalledWith(true));
    const rejected = render();
    expect(field(cards(rejected)[0], '阶段名称').value).toBe('初审');
    expect(byTestId(rejected, 'settings-stale')[0].textContent).toContain('保存被拒');
    byTestId(rejected, 'settings-reload')[0].click();
    expect(byTestId(rejected, 'settings-stale')).toEqual([]);
    expect(field(cards(rejected)[0], '阶段名称').value).toBe('复核');
    expect(field(cards(rejected)[0], '所需人数').value).toBe('2');
  });

  it('保存回执晚到时保留此后编辑的阶段，并以刚保存的修订为基准', async () => {
    const reply = Promise.withResolvers<Record<string, unknown>>();
    const performed = Promise.withResolvers<void>();
    let actions = 0;
    const { view, controller, snapshot, render } = setup({
      perform: async work => {
        const current = ++actions;
        await work();
        if (current === 2) performed.resolve();
      }
    });
    controller.run.mockReturnValueOnce(reply.promise);
    choose(view, 'none');
    await openConfirm(view);
    await confirm(controller);
    choose(view, 'staged');
    type(field(cards(view)[0], '阶段名称'), '下一次保存的阶段');
    snapshot.policy = { version: 2, stages: [] };
    reply.resolve({});
    await performed.promise;

    const current = render();
    expect(radio(current, 'staged').checked).toBe(true);
    expect(field(cards(current)[0], '阶段名称').value).toBe('下一次保存的阶段');
    await openConfirm(current);
    await confirm(controller, 2);
    expect(controller.run.mock.calls[1][0]).toMatchObject({ type: 'policy', expectedVersion: 2 });
  });

  it('没有改动时修订前进即换成最新配置；有未保存的改动时挂离开提示，保存或改回之后撤下', async () => {
    const { snapshot, render, controller } = setup();
    const leaving = () => {
      const event = new window.Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leaving()).toBe(false);
    snapshot.policy = { version: 2, stages: [] };
    const latest = render();
    expect(radio(latest, 'none').checked).toBe(true);
    choose(latest, 'review');
    expect(leaving()).toBe(true);
    choose(latest, 'none');
    expect(leaving()).toBe(false);
    choose(latest, 'review');
    await openConfirm(latest);
    await confirm(controller);
    snapshot.policy = { version: 3, stages: stagesFor('review') };
    render();
    expect(leaving()).toBe(false);
  });
});

describe('离线只读（ADMIN-US-243 AC#8）', () => {
  const cached = {
    version: 3,
    stages: [stage('first', '初审', { reviewers: ['bob'] }), stage('second', '复核', { minimum: 2, after: ['first'] })],
    readAt: Date.UTC(2026, 11, 2, 8, 30)
  };
  it('显示上次读到的档位、各阶段与读取时间；三档与保存保留、可聚焦并读出离线原因，改不了、不发命令', () => {
    const { ledger, render, controller } = setup({ online: false });
    ledger.rememberProtection({ userId: 'alice', teamId: 'team', appId: 'assets' }, cached);
    const view = render();
    expect(byTestId(view, 'protection-revision')[0].textContent).toBe('修订 3');
    expect(byTestId(view, 'settings-read-at')[0].dataset['readAt']).toBe('2026-12-02T08:30:00.000Z');
    const reason = byTestId(view, 'protection-offline-reason')[0];
    expect(reason.textContent).toBe('离线时不能修改主干保护，联网后可用');
    for (const level of ['none', 'review', 'staged']) {
      expect(radio(view, level).disabled).toBe(false);
      expect(radio(view, level).getAttribute('aria-disabled')).toBe('true');
      expect(radio(view, level).getAttribute('aria-describedby')).toContain(reason.id);
    }
    expect(radio(view, 'staged').checked).toBe(true);
    radio(view, 'none').click();
    expect([radio(view, 'none').checked, radio(view, 'staged').checked]).toEqual([false, true]);
    expect(cards(view).map(card => card.textContent)).toEqual([
      '第 1 阶段：初审所需人数 1 · 指定审核人 1 人 · 不等待其他阶段',
      '第 2 阶段：复核所需人数 2 · 不限审核人 · 等待前面所有阶段'
    ]);
    expect(view.textContent).not.toContain('bob@example.test');
    expect(save(view).getAttribute('aria-disabled')).toBe('true');
    expect(save(view).getAttribute('aria-describedby')).toBe(reason.id);
    save(view).click();
    expect(controller.run).not.toHaveBeenCalled();
  });

  it('离线冷启动（没有团队页）读此设备上这个身份进入过的工作台的缓存；从未在线读到过时写明联网后才能查看与修改', () => {
    const cold = setup({ online: false, snapshot: false });
    expect(byTestId(cold.view, 'protection-offline')[0].textContent).toBe(
      '主干保护需要联网才能查看与修改，联网后自动载入'
    );
    cold.ledger.rememberProtection({ userId: 'alice', teamId: 'team', appId: 'assets' }, cached);
    expect(radio(cold.render(), 'staged').checked).toBe(true);
  });

  it('此设备的缓存按用户与工作台存放；存储里的值损坏时按没有处理', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    const scope = { userId: 'alice', teamId: 'team', appId: 'assets' };
    expect(ledger.protection(scope)).toBeNull();
    ledger.rememberProtection(scope, cached);
    expect(ledger.protection(scope)).toEqual(cached);
    expect(ledger.protection({ ...scope, userId: 'bob' })).toBeNull();
    for (const broken of ['{oops', '[]', JSON.stringify({ ...cached, stages: [{ id: 1 }] })]) {
      storage.setItem([...storage.keys()][0], broken);
      expect(ledger.protection(scope), broken).toBeNull();
    }
  });
});

describe('进行中的变更请求计数（ADMIN-US-243 AC#2）', () => {
  it('确认框里的数量只读计数：未送审与审核中的变更请求，在工作台范围内，不读行', async () => {
    const count = vi.fn<ReadSource['count']>(async () => 2);
    const source = { rows: vi.fn(), count, call: vi.fn() } as unknown as ReadSource;
    expect(
      await new CollaborationReader(() => source).openRequests({ teamId: 'team', appId: 'assets', name: '' })
    ).toBe(2);
    expect(count).toHaveBeenCalledWith('admin_prs', {
      team_id: { eq: 'team' },
      app_id: { eq: 'assets' },
      status: { in: ['draft', 'review'] }
    });
    expect(source.rows).not.toHaveBeenCalled();
  });
});

describe('主干保护变更的通知（ADMIN-US-243 AC#9）', () => {
  it('写明调整人、原档与新档（含新修订号）和新档的说明；点开先标为已读再交给挂载方', async () => {
    const notice: Notice = {
      id: 'n1',
      userId: 'carol',
      prId: null,
      threadId: null,
      candidateId: null,
      read: false,
      at: Date.now(),
      kind: 'protection',
      details: { actorId: 'alice', from: 'review', to: 'none', policyVersion: 2 }
    };
    const snapshot = {
      unread: 1,
      notifications: [notice],
      prs: [],
      members: team(),
      invitations: [],
      earlier: { prs: false, tasks: false, notices: false }
    } as unknown as WorkspaceSummary;
    const controller = {
      snapshot,
      user: { id: 'carol', email: 'carol@example.test' },
      heldNotices: new Set(),
      online: true,
      run: vi.fn(async () => ({}))
    };
    const open = vi.fn();
    const view = document.createElement('div');
    view.append(noticeRow(controller as unknown as CollaborationController, strict, async () => open(notice), notice));
    const row = view.querySelector<HTMLButtonElement>('[data-notice-kind="protection"]')!;
    expect(row.textContent).toContain('主干保护已调整');
    expect(row.textContent).toContain('alice@example.test 把主干保护由「需要审核」改为「无需审核」（修订 2）');
    expect(row.textContent).toContain('不需要审核。');
    row.click();
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith(notice));
    expect(controller.run).toHaveBeenCalledWith({ type: 'read_notice', id: 'n1' });
  });
});

describe('词条', () => {
  it('页面上的文案都在英文目录里（档名与说明随语言切换）', () => {
    for (const key of ['无需审核', '需要审核', '多级审批', '修订 {v0}', '载入最新', '确认保存', '没有改动'])
      expect(collaborationEnglish[key], key).toBeTruthy();
  });
});
