import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { retiredTermsEn, retiredTermsZh } from '../glossary.js';
import { collaborationEnglish } from '../messages.js';
import { CollaborationError, permissions, type Member, type Permission, type WorkspaceSummary } from '../model.js';
import { canGrant, roleIds, rolePresets } from '../roles.js';
import type { CollaborationController } from './controller.js';
import type { CheckControl, ModalDialog, Perform, SelectControl } from './elements.js';
import { membersView } from './members-view.js';
import { useTranslation } from './translate.js';
import {
  disposeUiSdkDom,
  installUiSdkDom,
  queryRequired,
  selectOptions,
  setSelectValue
} from './ui-sdk-dom.testing.js';

beforeEach(async () => {
  const window = new Window({ url: 'https://app.example/members' });
  await installUiSdkDom(window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('location', window.location);
  vi.stubGlobal('Event', window.Event);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

const strict: Perform = async work => {
  await work();
};
const person = (id: string, granted: readonly Permission[], generation = 1): Member => ({
  id,
  email: `${id}@example.test`,
  permissions: [...granted],
  generation,
  active: true
});
/** 五个预置角色账号（ADMIN-US-225）：alice 是管理员，也是操作者。 */
const seeded = () => [
  person('alice', rolePresets.admin, 2),
  person('mia', rolePresets.merger),
  person('eve', rolePresets.editor),
  person('rex', rolePresets.reviewer),
  person('vic', rolePresets.viewer)
];
/** 管理者 lead：查看、编辑、评论、审核与成员管理，没有合并权。 */
const lead = () => person('lead', ['read', 'edit', 'comment', 'review', 'manage']);

interface Options {
  members?: Member[];
  actor?: string;
  online?: boolean;
  noSnapshot?: boolean;
  /** 阶段「复核」的指定审核人，空数组即不限审核人 */
  reviewers?: string[];
  minimum?: number;
  perform?: Perform;
  work?: { branches: number; requests: number };
}
/** 成员页的桩控制器与渲染入口：`render()` 相当于挂载方在控制器变化后重新取一遍视图。 */
function setup(options: Options = {}) {
  const snapshot = {
    teamId: 'team',
    appId: 'assets',
    members: options.members ?? seeded(),
    invitations: [],
    policy: {
      version: 4,
      stages: [
        {
          id: 's1',
          name: '复核',
          minimum: options.minimum ?? 1,
          reviewers: options.reviewers ?? ['mia', 'rex'],
          after: []
        }
      ]
    }
  } as unknown as WorkspaceSummary;
  const controller = {
    user: { id: options.actor ?? 'alice', email: `${options.actor ?? 'alice'}@example.test`, verified: true },
    workspace: { teamId: 'team', appId: 'assets', name: '工作台甲' },
    online: options.online ?? true,
    snapshot: options.noSnapshot ? null : snapshot,
    run: vi.fn<(command: Record<string, unknown>) => Promise<Record<string, unknown>>>(async () => ({})),
    refresh: vi.fn<(force?: boolean) => Promise<void>>(async () => undefined),
    reader: { ownedWork: vi.fn(async () => options.work ?? { branches: 2, requests: 1 }) }
  };
  const navigate = vi.fn();
  // 挂到文档上：ui-sdk 的元素在接入文档时才开始工作，与面板的真实挂载一致
  const render = () => {
    const view = membersView(controller as unknown as CollaborationController, options.perform ?? strict, { navigate });
    document.body.append(view);
    return view;
  };
  return { controller, snapshot, navigate, render, view: render() };
}
const rowOf = (view: ParentNode, id: string) =>
  view.querySelector<HTMLTableRowElement>(`tr[data-testid="member-row"][data-member-id="${id}"]`)!;
const pick = <T extends Element = HTMLElement>(root: ParentNode, testid: string) =>
  root.querySelector<T>(`[data-testid="${testid}"]`)!;
const save = (row: ParentNode) => pick<HTMLButtonElement>(row, 'member-save');
const roleSelect = (row: ParentNode) => pick<SelectControl>(row, 'member-role');
const roleTrigger = (row: ParentNode) => roleSelect(row).querySelector('button')!;
const choose = (row: ParentNode, value: string) => setSelectValue(roleSelect(row), value);
const optionOf = (row: ParentNode, value: string) =>
  selectOptions(roleSelect(row)).find(option => option.value === value)!;
const dialog = () => document.querySelector<ModalDialog>('ui-dialog[data-testid="member-confirm"]');
const effects = () =>
  [...document.querySelectorAll('[data-testid="member-confirm-effect"]')].map(node => ({
    kind: node.getAttribute('data-effect'),
    text: node.textContent
  }));
/** 点保存并等确认框出现。 */
async function openConfirm(row: ParentNode) {
  save(row).click();
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
}
/** 在确认框里点确认。 */
const confirm = () => pick<HTMLButtonElement>(dialog()!, 'member-confirm-submit').click();
const reasonOf = (row: ParentNode) => pick(row, 'member-reason')?.textContent ?? null;
const inert = (node: Element) => node.getAttribute('aria-disabled') === 'true';
/** 停用的控件指向的原因文字（aria-describedby）。 */
const describedBy = (row: ParentNode, node: Element) =>
  row.querySelector(`#${node.getAttribute('aria-describedby')}`)?.textContent;
/** 给界面一个微任务轮次：用来断言「什么都没发生」。 */
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe('成员与权限：成员表', () => {
  it('每名成员一行：邮箱与角色下拉，五个预置账号分别显示为管理员、合并者、编辑者、审核者、只读成员，自己那行标「你」，页面上没有六列权限复选框（AC#1）', () => {
    const { view } = setup();
    const rows = [...view.querySelectorAll<HTMLTableRowElement>('tr[data-testid="member-row"]')];
    expect(rows.map(row => row.dataset['memberId'])).toEqual(['alice', 'mia', 'eve', 'rex', 'vic']);
    expect(rows.map(row => row.dataset['role'])).toEqual([...roleIds]);
    expect(rows.map(row => roleSelect(row).value)).toEqual([...roleIds]);
    const who = (row: Element) => row.querySelector('td')!.textContent;
    expect(who(rows[0])).toContain('alice@example.test');
    expect(who(rows[0])).toContain('你');
    expect(who(rows[1])).not.toContain('你');
    expect(view.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect([...view.querySelectorAll('thead th')].map(cell => cell.textContent)).toEqual(['成员', '角色', '操作']);
    expect(view.querySelector('h2')?.textContent).toBe('成员与权限');
  });

  it('下拉里五个角色各带一句说明，另有「自定义…」；已经是自定义的成员显示为「自定义」（AC#1、AC#2）', () => {
    const { view } = setup({ members: [...seeded(), person('cam', ['read', 'comment', 'merge'])] });
    const options = selectOptions(roleSelect(rowOf(view, 'eve')));
    expect(options.map(option => option.value)).toEqual([...roleIds, 'custom']);
    expect(options.map(option => option.textContent)).toEqual([
      '管理员：管理成员、权限与主干保护，并拥有合并者的全部能力',
      '合并者：编辑、评论、审核，并能把修改合并到主干',
      '编辑者：编辑数据、推送自己的分支并送审，可以评论',
      '审核者：查看与评论，批准或退回修改，不能编辑',
      '只读成员：只能查看',
      '自定义…'
    ]);
    const custom = rowOf(view, 'cam');
    expect(custom.dataset['role']).toBe('custom');
    expect(roleSelect(custom).value).toBe('custom');
    expect(optionOf(custom, 'custom').textContent).toBe('自定义');
  });

  it('下拉带成员邮箱作可访问名称；没有改动的行「保存」不可用，换了角色后可用，换回原角色又不可用（AC#1）', async () => {
    const { view } = setup();
    const row = rowOf(view, 'eve');
    const label = roleSelect(row).querySelector('ui-select-label')!;
    expect(label.textContent).toBe('eve@example.test 的角色');
    await vi.waitFor(() => expect(roleTrigger(row).getAttribute('aria-labelledby')).toBe(label.id));
    expect(label.id).not.toBe('');
    expect(save(row).textContent).toBe('保存');
    expect(save(row).disabled).toBe(true);
    choose(row, 'viewer');
    expect(save(row).disabled).toBe(false);
    expect(inert(save(row))).toBe(false);
    choose(row, 'editor');
    expect(save(row).disabled).toBe(true);
  });

  it('自己那一行不提供移除成员，其他行都有（范围边界）', () => {
    const { view } = setup();
    expect(pick(rowOf(view, 'alice'), 'member-remove')).toBeNull();
    for (const id of ['mia', 'eve', 'rex', 'vic']) expect(pick(rowOf(view, id), 'member-remove')).not.toBeNull();
  });
});

describe('成员与权限：改角色', () => {
  it('保存先确认：确认框写明后果，取消什么都不做；确认后按所选角色的权限发 member 命令并带上授权代次（AC#3）', async () => {
    const { view, controller } = setup();
    const row = rowOf(view, 'eve');
    choose(row, 'viewer');
    await openConfirm(row);
    expect(dialog()!.textContent).toContain('eve@example.test');
    expect(dialog()!.textContent).toContain('编辑者');
    expect(dialog()!.textContent).toContain('只读成员');
    expect(effects()).toEqual([
      { kind: 'no-edit', text: 'eve@example.test 将不能编辑与推送；对方设备上未推送的修改会保留' }
    ]);
    pick<HTMLButtonElement>(dialog()!, 'member-confirm-cancel').click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(controller.run).not.toHaveBeenCalled();
    await openConfirm(row);
    confirm();
    await vi.waitFor(() =>
      expect(controller.run).toHaveBeenCalledWith({
        type: 'member',
        userId: 'eve',
        permissions: ['read'],
        active: true,
        expectedGeneration: 1
      })
    );
    expect(dialog()).toBeNull();
  });

  it('没保存的选择在挂载方重新取视图后仍在；保存成功后草稿作废，下拉回到服务端的角色（AC#1）', async () => {
    const { view, controller, render } = setup();
    choose(rowOf(view, 'eve'), 'viewer');
    const again = render();
    expect(roleSelect(rowOf(again, 'eve')).value).toBe('viewer');
    expect(save(rowOf(again, 'eve')).disabled).toBe(false);
    expect(rowOf(again, 'eve').dataset['role']).toBe('editor');
    await openConfirm(rowOf(again, 'eve'));
    confirm();
    await vi.waitFor(() => expect(controller.run).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(roleSelect(rowOf(render(), 'eve')).value).toBe('editor'));
  });

  it('用键盘选了角色（change 发出那一刻焦点在触发按钮或展开的列表里的一项上），这一行重绘之后焦点回到新画出的角色触发按钮上，不掉到页面开头；按触发按钮上以成员标识为键的焦点键找，不随语言变（ADMIN-US-278）', () => {
    const { view } = setup();
    const parts = [
      ['trigger', 'reviewer'],
      ['option', 'viewer']
    ] as const;
    for (const [part, role] of parts) {
      const row = rowOf(view, 'vic');
      const before = roleTrigger(row);
      const focused = part === 'trigger' ? before : queryRequired(roleSelect(row), 'ui-select-item');
      focused.focus();
      expect(document.activeElement, part).toBe(focused);
      choose(row, role);
      const after = roleTrigger(rowOf(view, 'vic'));
      expect(after, part).not.toBe(before);
      expect(after.dataset['focusKey'], part).toBe('member-role:vic');
      expect(document.activeElement, part).toBe(after);
    }
  });

  it('合并者改为编辑者：写明已有批准会失效，他是阶段「复核」的指定审核人、改后还剩 1 名合格审核者（AC#4）', async () => {
    const { view } = setup();
    const row = rowOf(view, 'mia');
    choose(row, 'editor');
    await openConfirm(row);
    expect(effects()).toEqual([
      { kind: 'approvals', text: 'mia@example.test 已有的批准会失效；之后改回原角色，原来的批准也不会恢复' },
      { kind: 'stage', text: 'mia@example.test 是阶段「复核」的指定审核人，改后该阶段还剩 1 名合格审核者' }
    ]);
  });

  it('改后合格审核者少于阶段所需人数：写明该阶段将没有足够的人能批准，并给出调整审批阶段的入口，点它到主干保护页（AC#4）', async () => {
    const { view, navigate } = setup({ reviewers: ['mia'] });
    const row = rowOf(view, 'mia');
    choose(row, 'viewer');
    await openConfirm(row);
    const stages = effects().filter(item => item.kind === 'stage');
    expect(stages).toHaveLength(1);
    expect(stages[0].text).toContain('改后该阶段还剩 0 名合格审核者');
    expect(stages[0].text).toContain('该阶段需要 1 人批准，将没有足够的人能批准');
    pick<HTMLButtonElement>(dialog()!, 'member-confirm-protection').click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/protection'));
    expect(dialog()).toBeNull();
  });

  it('阶段不限审核人时按所有持有审核权的成员算，他不是指定审核人（AC#4）', async () => {
    const { view } = setup({ reviewers: [] });
    const row = rowOf(view, 'rex');
    choose(row, 'viewer');
    await openConfirm(row);
    expect(effects().find(item => item.kind === 'stage')?.text).toBe(
      '阶段「复核」不限审核人，改后该阶段还剩 2 名合格审核者'
    );
  });

  it('改的是自己且新角色没有成员管理权：写明保存后将不能再管理成员与主干保护；另有管理员时自己那行可改（AC#3 第二场景）', async () => {
    const { view } = setup({ members: [...seeded(), person('bea', rolePresets.admin)] });
    const row = rowOf(view, 'alice');
    expect(inert(roleTrigger(row))).toBe(false);
    choose(row, 'editor');
    await openConfirm(row);
    expect(effects().map(item => item.kind)).toEqual(['approvals', 'self-manage']);
    expect(effects().find(item => item.kind === 'self-manage')?.text).toBe('保存后你将不能再管理成员与主干保护');
  });

  it('连点保存不叠出第二个确认框：同一时刻只留一个，取消之后没有残留', async () => {
    const { view } = setup();
    const row = rowOf(view, 'eve');
    choose(row, 'viewer');
    await openConfirm(row);
    save(row).click();
    await settle();
    expect(document.querySelectorAll('ui-dialog[data-testid="member-confirm"]')).toHaveLength(1);
    pick<HTMLButtonElement>(dialog()!, 'member-confirm-cancel').click();
    await vi.waitFor(() => expect(document.querySelectorAll('ui-dialog')).toHaveLength(0));
  });

  it('没有任何后果的改动（只读成员改为审核者）：确认框只写角色的变化，没有后果行', async () => {
    const { view } = setup();
    const row = rowOf(view, 'vic');
    choose(row, 'reviewer');
    await openConfirm(row);
    expect(effects()).toEqual([]);
    expect(dialog()!.textContent).toContain('只读成员');
    expect(dialog()!.textContent).toContain('审核者');
  });
});

describe('成员与权限：自定义', () => {
  const custom = () => setup({ members: [...seeded(), person('cam', ['read', 'comment', 'merge'], 3)] });
  const checks = (row: ParentNode) => [...row.querySelectorAll<CheckControl>('[data-testid="member-permission"]')];
  const box = (row: ParentNode, permission: Permission) =>
    checks(row).find(check => check.dataset['permission'] === permission)!;
  /** 复选框是 ui-sdk 元素，接入文档后异步绑定；绑定之后才有勾选与停用状态。 */
  const bound = (row: ParentNode) =>
    vi.waitFor(() => expect(checks(row).every(check => check.hasAttribute('role'))).toBe(true));
  const tick = async (view: ParentNode, id: string, permission: Permission) => {
    await bound(rowOf(view, id));
    const check = box(rowOf(view, id), permission);
    check.checked = true;
    check.dispatchEvent(new Event('change'));
  };

  it('自定义成员的折叠区默认收起，展开后六项权限的勾选与实际一致，查看恒为勾选且不能取消（AC#2）', async () => {
    const { view } = custom();
    const row = rowOf(view, 'cam');
    await bound(row);
    expect(pick<HTMLDetailsElement>(row, 'member-custom').open).toBe(false);
    expect(checks(row).map(check => check.dataset['permission'])).toEqual([...permissions]);
    expect(checks(row).map(check => check.checked)).toEqual([true, false, true, false, true, false]);
    expect(box(row, 'read').disabled).toBe(true);
  });

  it('点开折叠区之后紧跟着一次重绘（toggle 事件还没派发）：重绘出来的折叠区仍是展开的', async () => {
    const { render, view } = custom();
    // 浏览器按规范把 toggle 排成异步任务；happy-dom 同步派发。点击期间在窗口的捕获阶段拦下 toggle，模拟它晚于重绘到达
    const held: Event[] = [];
    const hold = (event: Event) => {
      event.stopImmediatePropagation();
      held.push(event);
    };
    const clickHeld = (summary: HTMLElement) => {
      window.addEventListener('toggle', hold, true);
      summary.click();
      window.removeEventListener('toggle', hold, true);
    };
    const summaryOf = (root: ParentNode) =>
      pick<HTMLDetailsElement>(rowOf(root, 'cam'), 'member-custom').querySelector('summary')!;
    clickHeld(summaryOf(view));
    // 与数据无关的重绘排在 toggle 之前：重绘取到的展开状态要已经是展开
    const next = render();
    expect(pick<HTMLDetailsElement>(rowOf(next, 'cam'), 'member-custom').open).toBe(true);
    clickHeld(summaryOf(next));
    const closed = render();
    expect(pick<HTMLDetailsElement>(rowOf(closed, 'cam'), 'member-custom').open).toBe(false);
    expect(held.length).toBeGreaterThan(0);
  });

  it('补勾编辑与审核后保存：发出的权限按六项的顺序排列，确认框写明角色从「自定义」改为「合并者」（AC#2）', async () => {
    const { view, controller } = custom();
    await tick(view, 'cam', 'edit');
    await tick(view, 'cam', 'review');
    expect(save(rowOf(view, 'cam')).disabled).toBe(false);
    await openConfirm(rowOf(view, 'cam'));
    expect(dialog()!.textContent).toContain('自定义');
    expect(dialog()!.textContent).toContain('合并者');
    confirm();
    await vi.waitFor(() =>
      expect(controller.run).toHaveBeenCalledWith({
        type: 'member',
        userId: 'cam',
        permissions: ['read', 'edit', 'comment', 'review', 'merge'],
        active: true,
        expectedGeneration: 3
      })
    );
  });

  it('选「自定义…」展开折叠区，勾选从成员当前的权限起步；没改动时保存不可用（AC#2）', async () => {
    const { view } = setup();
    expect(pick(rowOf(view, 'eve'), 'member-custom')).toBeNull();
    choose(rowOf(view, 'eve'), 'custom');
    const row = rowOf(view, 'eve');
    await bound(row);
    expect(pick<HTMLDetailsElement>(row, 'member-custom').open).toBe(true);
    expect(checks(row).map(check => check.checked)).toEqual([true, true, true, false, false, false]);
    expect(save(row).disabled).toBe(true);
  });

  it('自己没有的权限不能勾选，写明原因；其他项照常', async () => {
    const { view } = setup({
      members: [person('alice', rolePresets.admin), lead(), person('vic', ['read'])],
      actor: 'lead'
    });
    choose(rowOf(view, 'vic'), 'custom');
    const row = rowOf(view, 'vic');
    await bound(row);
    expect(checks(row).map(check => [check.dataset['permission'], check.disabled])).toEqual([
      ['read', true],
      ['edit', false],
      ['comment', false],
      ['review', false],
      ['merge', true],
      ['manage', false]
    ]);
    expect(box(row, 'merge').title).toBe('不能授予自己没有的权限');
  });
});

describe('成员与权限：移除成员', () => {
  it('确认框写明后果并列出名下进行中的分支数与变更请求数：失去全部权限、批准失效、阶段、设备上的修改、不自动处置（AC#6）', async () => {
    const { view, controller } = setup();
    pick<HTMLButtonElement>(rowOf(view, 'mia'), 'member-remove').click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(controller.reader.ownedWork).toHaveBeenCalledWith(controller.workspace, 'mia');
    expect(dialog()!.textContent).toContain('mia@example.test 将失去工作台的全部权限，账号仍可登录');
    expect(effects()).toEqual([
      { kind: 'no-edit', text: 'mia@example.test 设备上未推送的修改不会上传，锁定保留在那台设备上' },
      { kind: 'approvals', text: 'mia@example.test 已有的批准会失效' },
      { kind: 'stage', text: 'mia@example.test 是阶段「复核」的指定审核人，移除后该阶段还剩 1 名合格审核者' },
      {
        kind: 'owned',
        text: '名下有 2 条进行中的分支、1 条进行中的变更请求（已合并的不计入），不会自动处置：变更请求可以由有合并权的成员在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢'
      }
    ]);
  });

  it('确认移除发 member 命令：停用且不带权限；取消什么都不做（AC#6）', async () => {
    const { view, controller } = setup();
    const remove = () => pick<HTMLButtonElement>(rowOf(view, 'vic'), 'member-remove');
    remove().click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    pick<HTMLButtonElement>(dialog()!, 'member-confirm-cancel').click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(controller.run).not.toHaveBeenCalled();
    remove().click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    confirm();
    await vi.waitFor(() =>
      expect(controller.run).toHaveBeenCalledWith({
        type: 'member',
        userId: 'vic',
        permissions: [],
        active: false,
        expectedGeneration: 1
      })
    );
  });

  it('名下没有进行中的分支与变更请求时照实写明；没有审核权的成员没有批准与阶段两行', async () => {
    const { view } = setup({ work: { branches: 0, requests: 0 } });
    pick<HTMLButtonElement>(rowOf(view, 'vic'), 'member-remove').click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(effects()).toEqual([{ kind: 'owned', text: '名下没有进行中的分支与变更请求' }]);
  });

  it('读不到名下的数量时不打开确认框：错误交给执行入口提示，不显示成零', async () => {
    const failures: unknown[] = [];
    const perform: Perform = async work => {
      await work().catch((error: unknown) => failures.push(error));
    };
    const { view, controller } = setup({ perform });
    controller.reader.ownedWork.mockRejectedValueOnce(
      new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试')
    );
    pick<HTMLButtonElement>(rowOf(view, 'vic'), 'member-remove').click();
    await vi.waitFor(() => expect(failures).toHaveLength(1));
    expect(dialog()).toBeNull();
    expect(controller.run).not.toHaveBeenCalled();
  });
});

describe('成员与权限：做不了的操作保留入口并写明原因', () => {
  const crew = () => [
    person('alice', rolePresets.admin, 2),
    person('mia', rolePresets.merger),
    lead(),
    person('vic', ['read'])
  ];
  const lastAdmin = '工作台里至少要保留一名管理员（六项权限俱全），要先把另一名成员设为管理员';

  it('没有合并权的管理者：合并者与管理员保留但不可选，写明不能授予自己没有的权限；其余角色照常（AC#5 第一场景）', () => {
    const { view } = setup({ members: crew(), actor: 'lead' });
    const row = rowOf(view, 'vic');
    expect(inert(roleTrigger(row))).toBe(false);
    const status = Object.fromEntries(selectOptions(roleSelect(row)).map(option => [option.value, option.disabled]));
    expect(status).toEqual({ admin: true, merger: true, editor: false, reviewer: false, viewer: false, custom: false });
    expect(optionOf(row, 'admin').textContent).toContain('不能授予自己没有的权限');
    expect(optionOf(row, 'editor').textContent).not.toContain('不能授予自己没有的权限');
  });

  it('权限比自己多的成员那两行：角色下拉与「移除成员」停用并写明不能调整权限比自己多的成员；自己那行可调（AC#5 第一场景）', () => {
    const { view } = setup({ members: crew(), actor: 'lead' });
    for (const id of ['alice', 'mia']) {
      const row = rowOf(view, id);
      expect(inert(roleTrigger(row)), `${id} 下拉`).toBe(true);
      expect(inert(pick(row, 'member-remove')), `${id} 移除`).toBe(true);
      expect(reasonOf(row)).toBe('不能调整权限比自己多的成员');
    }
    const own = rowOf(view, 'lead');
    expect(inert(roleTrigger(own))).toBe(false);
    expect(reasonOf(own)).toBeNull();
    expect(inert(pick(rowOf(view, 'vic'), 'member-remove'))).toBe(false);
  });

  it('停用的控件仍可聚焦并读出原因：aria-disabled 加 aria-describedby 指向原因，点击与改值都不起作用（AC#5）', async () => {
    const { view, controller } = setup({ members: crew(), actor: 'lead' });
    const row = rowOf(view, 'mia');
    for (const testid of ['member-role', 'member-remove']) {
      const control = testid === 'member-role' ? roleTrigger(row) : pick(row, testid);
      expect(inert(control), testid).toBe(true);
      expect((control as HTMLButtonElement).disabled, testid).toBe(false);
      expect(describedBy(row, control), testid).toBe('不能调整权限比自己多的成员');
    }
    pick<HTMLButtonElement>(row, 'member-remove').click();
    choose(row, 'viewer');
    await settle();
    expect(roleSelect(rowOf(view, 'mia')).value).toBe('merger');
    expect(save(rowOf(view, 'mia')).disabled).toBe(true);
    expect(dialog()).toBeNull();
    expect(controller.reader.ownedWork).not.toHaveBeenCalled();
    expect(controller.run).not.toHaveBeenCalled();
  });

  it('唯一一名六项俱全的管理员：自己那行的角色下拉停用并写明要保留管理员，持有成员管理的自定义成员也不算（AC#5 第一场景）', () => {
    const { view } = setup({ members: crew() });
    const own = rowOf(view, 'alice');
    expect(inert(roleTrigger(own))).toBe(true);
    expect(reasonOf(own)).toBe(lastAdmin);
    expect(describedBy(own, roleTrigger(own))).toBe(lastAdmin);
    // 别人那几行不受这条影响
    expect(inert(roleTrigger(rowOf(view, 'vic')))).toBe(false);
    expect(inert(pick(rowOf(view, 'lead'), 'member-remove'))).toBe(false);
  });

  it('另有一名管理员后，自己那行不再被拦；移除另一名管理员也不被拦（AC#5 第二场景）', () => {
    const { view } = setup({ members: [...crew(), person('bea', rolePresets.admin)] });
    expect(inert(roleTrigger(rowOf(view, 'alice')))).toBe(false);
    expect(reasonOf(rowOf(view, 'alice'))).toBeNull();
    expect(inert(roleTrigger(rowOf(view, 'bea')))).toBe(false);
    expect(inert(pick(rowOf(view, 'bea'), 'member-remove'))).toBe(false);
  });

  it('下拉里哪些角色不可选恰好是服务端拒绝的授予：对每组操作者权限，选项停用当且仅当不能授予（AC#8）', () => {
    const actors: Permission[][] = [
      [...rolePresets.admin],
      ['read', 'edit', 'comment', 'review', 'manage'],
      ['read', 'manage'],
      ['read', 'comment', 'merge', 'manage']
    ];
    for (const held of actors) {
      const { view } = setup({
        members: [person('alice', rolePresets.admin), person('boss', held), person('vic', ['read'])],
        actor: 'boss'
      });
      const row = rowOf(view, 'vic');
      for (const role of roleIds)
        expect(optionOf(row, role).disabled, `${held.join()} → ${role}`).toBe(!canGrant(held, rolePresets[role]));
    }
  });

  it('升级前已经没有六项俱全的成员的工作台：不变式只拦「从有到无」，自己授得出的角色照常可选、可以移除；授不出的仍写明原因', () => {
    const { view } = setup({ members: [lead(), person('vic', ['read'])], actor: 'lead' });
    const row = rowOf(view, 'vic');
    expect(optionOf(row, 'editor').disabled).toBe(false);
    expect(optionOf(row, 'editor').textContent).not.toContain('工作台里至少要保留一名管理员（六项权限俱全）');
    // 超出自己权限的角色写授予的原因
    expect(optionOf(row, 'admin').disabled).toBe(true);
    expect(optionOf(row, 'admin').textContent).toContain('不能授予自己没有的权限');
    expect(optionOf(row, 'viewer').disabled).toBe(false);
    expect(inert(pick(row, 'member-remove'))).toBe(false);
    expect(reasonOf(row)).toBeNull();
  });
});

describe('成员与权限：离线', () => {
  it('页面打开之后断网：名单仍在，下拉与移除都保留、可聚焦并读出离线的原因，不发命令（AC#1）', async () => {
    const { view, controller } = setup({ online: false });
    expect(view.querySelectorAll('tr[data-testid="member-row"]')).toHaveLength(5);
    const row = rowOf(view, 'eve');
    for (const testid of ['member-role', 'member-remove']) {
      const control = testid === 'member-role' ? roleTrigger(row) : pick(row, testid);
      expect(inert(control), testid).toBe(true);
      expect(describedBy(row, control), testid).toBe('离线时不能修改成员与权限，联网后可用');
    }
    pick<HTMLButtonElement>(row, 'member-remove').click();
    choose(row, 'viewer');
    await settle();
    expect(dialog()).toBeNull();
    expect(controller.run).not.toHaveBeenCalled();
    expect(controller.reader.ownedWork).not.toHaveBeenCalled();
  });

  it('离线时保存也保留并读出原因：断网前已选好角色，点保存不弹确认框、不排队任何命令（AC#1）', async () => {
    const { view, controller, render } = setup();
    choose(rowOf(view, 'eve'), 'viewer');
    controller.online = false;
    const row = rowOf(render(), 'eve');
    expect(roleSelect(row).value).toBe('viewer');
    expect(inert(save(row))).toBe(true);
    expect(describedBy(row, save(row))).toBe('离线时不能修改成员与权限，联网后可用');
    save(row).click();
    await settle();
    expect(dialog()).toBeNull();
    expect(controller.run).not.toHaveBeenCalled();
  });

  it('离线冷启动没有名单：只写明成员与权限需要联网，不显示任何成员（AC#1）', () => {
    const { view } = setup({ online: false, noSnapshot: true });
    expect(view.querySelector('h2')?.textContent).toBe('成员与权限');
    expect(pick(view, 'members-offline')?.textContent).toBe('成员与权限需要联网，联网后自动载入名单');
    expect(view.querySelectorAll('tr')).toHaveLength(0);
    expect(view.textContent).not.toContain('@example.test');
  });
});

describe('成员与权限：并发', () => {
  it('另一名管理员先改了同一成员（stale）：不覆盖，重读成员表，该行显示最新角色，用户刚才的选择留作草稿并提示已被修改（AC#5 第三场景）', async () => {
    const { view, controller, snapshot, render } = setup();
    choose(rowOf(view, 'eve'), 'viewer');
    await openConfirm(rowOf(view, 'eve'));
    controller.run.mockRejectedValueOnce(new CollaborationError('stale', '版本已变化，请刷新后重试'));
    // 重读成员表：别的管理员已把他改成审核者
    controller.refresh.mockImplementationOnce(async () => {
      snapshot.members = snapshot.members.map(member =>
        member.id === 'eve' ? { ...member, permissions: [...rolePresets.reviewer], generation: 2 } : member
      );
    });
    confirm();
    await vi.waitFor(() => expect(controller.refresh).toHaveBeenCalledWith(true));
    const row = rowOf(render(), 'eve');
    expect(row.dataset['role']).toBe('reviewer');
    expect(roleSelect(row).value).toBe('viewer');
    expect(pick(row, 'member-stale')?.textContent).toBe(
      '已被其他管理员修改，显示的是最新角色，你的操作没有生效；你的选择还在，核对后可以重新保存'
    );
    expect(save(row).disabled).toBe(false);
    // 重新保存按最新的授权代次发出
    await openConfirm(row);
    expect(dialog()!.textContent).toContain('审核者');
    confirm();
    await vi.waitFor(() => expect(controller.run).toHaveBeenCalledTimes(2));
    expect(controller.run.mock.calls[1][0]).toMatchObject({
      userId: 'eve',
      permissions: ['read'],
      expectedGeneration: 2
    });
  });

  it('移除时遇到 stale：同样不覆盖，成员表重读后提示操作没有生效（AC#5）', async () => {
    const { view, controller, render } = setup();
    controller.run.mockRejectedValueOnce(new CollaborationError('stale', '版本已变化，请刷新后重试'));
    pick<HTMLButtonElement>(rowOf(view, 'vic'), 'member-remove').click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    confirm();
    await vi.waitFor(() => expect(controller.refresh).toHaveBeenCalledWith(true));
    expect(pick(rowOf(render(), 'vic'), 'member-stale')?.textContent).toBe(
      '已被其他管理员修改，显示的是最新角色，你的操作没有生效'
    );
  });

  it('stale 之外的失败照常交给执行入口，不当作并发：不重读，没保存的选择保留', async () => {
    const failures: unknown[] = [];
    const perform: Perform = async work => {
      await work().catch((error: unknown) => failures.push(error));
    };
    const { view, controller, render } = setup({ perform });
    choose(rowOf(view, 'eve'), 'viewer');
    await openConfirm(rowOf(view, 'eve'));
    controller.run.mockRejectedValueOnce(new CollaborationError('forbidden', '不能授予自己没有的权限'));
    confirm();
    await vi.waitFor(() => expect(failures).toHaveLength(1));
    expect(controller.refresh).not.toHaveBeenCalled();
    expect(roleSelect(rowOf(render(), 'eve')).value).toBe('viewer');
    expect(pick(rowOf(render(), 'eve'), 'member-stale')).toBeNull();
  });

  it('成员被移出名单后又回来、或换了账号：没保存的选择不带过去，按服务端的角色显示', () => {
    const { view, controller, snapshot, render } = setup();
    choose(rowOf(view, 'eve'), 'viewer');
    snapshot.members = snapshot.members.filter(member => member.id !== 'eve');
    expect(rowOf(render(), 'eve')).toBeNull();
    snapshot.members = seeded();
    expect(roleSelect(rowOf(render(), 'eve')).value).toBe('editor');
    choose(rowOf(render(), 'eve'), 'reviewer');
    controller.user = { id: 'bea', email: 'bea@example.test', verified: true };
    snapshot.members = [...seeded(), person('bea', rolePresets.admin)];
    expect(roleSelect(rowOf(render(), 'eve')).value).toBe('editor');
  });
});

describe('成员与权限：术语（ADMIN-US-228 的停用说法门禁，AC#9）', () => {
  afterEach(() => useTranslation(undefined));
  /** 英文界面：按协作词条目录翻译，与应用里 `translate` 的取词一致。 */
  const english = (key: string, values: Record<string, string>) =>
    collaborationEnglish[key.replace(/^collaboration\./, '')].replace(
      /\{(v\d+)\}/g,
      (_match, name: string) => values[name] ?? ''
    );

  /** 页面与对话框里可见的文字、悬停提示与可访问名称；用户内容（邮箱、阶段名）不查。 */
  function surfaces(root: ParentNode): string[] {
    const own = (node: Element) => !node.closest('[data-user-content]');
    const texts = [...root.querySelectorAll('*')]
      .filter(own)
      .flatMap(node =>
        [...node.childNodes].filter(child => child.nodeType === 3).map(child => child.textContent ?? '')
      );
    const names = [...root.querySelectorAll('[aria-label], [title]')]
      .filter(own)
      .flatMap(node => [node.getAttribute('aria-label') ?? '', node.getAttribute('title') ?? '']);
    // 下拉的选项文字（含不可选的原因）也是用户读到的文字
    return [...texts, ...names].map(text => text.trim()).filter(Boolean);
  }

  /** 走一遍各种状态：多种操作者、离线、离线冷启动、改角色与移除的确认框、并发提示。 */
  async function everything(): Promise<string[]> {
    const found: string[] = [];
    const custom = person('cam', ['read', 'comment', 'merge']);
    const visit = (view: ParentNode) => found.push(...surfaces(view));
    const full = setup({ members: [...seeded(), custom, person('bea', rolePresets.admin)], reviewers: ['mia'] });
    visit(full.view);
    // 自定义：从编辑者起步补勾审核，确认框里列出新的权限
    choose(rowOf(full.view, 'eve'), 'custom');
    await vi.waitFor(() =>
      expect(
        [...rowOf(full.view, 'eve').querySelectorAll('[data-testid="member-permission"]')].every(check =>
          check.hasAttribute('role')
        )
      ).toBe(true)
    );
    const review = rowOf(full.view, 'eve').querySelector<CheckControl>('[data-permission="review"]')!;
    review.checked = true;
    review.dispatchEvent(new Event('change'));
    for (const id of ['eve', 'mia', 'alice', 'cam']) {
      if (id !== 'eve') choose(rowOf(full.view, id), id === 'mia' ? 'viewer' : 'editor');
      await openConfirm(rowOf(full.view, id));
      found.push(...surfaces(dialog()!));
      pick<HTMLButtonElement>(dialog()!, 'member-confirm-cancel').click();
      await vi.waitFor(() => expect(dialog()).toBeNull());
    }
    visit(full.render());
    pick<HTMLButtonElement>(rowOf(full.view, 'mia'), 'member-remove').click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    found.push(...surfaces(dialog()!));
    pick<HTMLButtonElement>(dialog()!, 'member-confirm-cancel').click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    visit(
      setup({ members: [person('alice', rolePresets.admin), lead(), person('vic', ['read'])], actor: 'lead' }).view
    );
    visit(setup({ members: [person('alice', rolePresets.admin), person('vic', ['read'])] }).view);
    visit(setup({ online: false }).view);
    visit(setup({ online: false, noSnapshot: true }).view);
    const conflict = setup();
    conflict.controller.run.mockRejectedValueOnce(new CollaborationError('stale', '版本已变化，请刷新后重试'));
    choose(rowOf(conflict.view, 'eve'), 'viewer');
    await openConfirm(rowOf(conflict.view, 'eve'));
    confirm();
    await vi.waitFor(() => expect(conflict.controller.refresh).toHaveBeenCalled());
    visit(conflict.render());
    return found;
  }

  it('中文：成员页、确认框、停用原因与并发提示里没有停用说法', async () => {
    const found = await everything();
    expect(found.length).toBeGreaterThan(40);
    expect(found.flatMap(text => retiredTermsZh(text).map(hit => `${hit.retired}：${text}`))).toEqual([]);
  });

  it('英文：同一批文字经词条目录翻成英文之后也没有停用说法，且每一处都译成了英文（没有残留的汉字）', async () => {
    useTranslation(english);
    const found = await everything();
    expect(found.flatMap(text => retiredTermsEn(text).map(hit => `${hit.retired}：${text}`))).toEqual([]);
    expect(found.filter(text => /\p{Script=Han}/u.test(text))).toEqual([]);
  });
});
