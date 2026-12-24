import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collaborationEnglish } from '../messages.js';
import type { Records, Resolution } from '../model.js';
import { planningSchema } from '../planning.testing.js';
import { mergeRecords } from '../records.js';
import { systemFieldOf } from '../schema.js';
import { assetLabels, assetSchema } from '../schema.testing.js';
import { draftKey, type ThreeWay } from './conflict-plan.js';
import { ConflictPanel, openConflictDialog, type ConflictPanelInput } from './conflict-view.js';
import type { ModalDialog } from './elements.js';
import { useLabels } from './labels.js';
import { useTranslation } from './translate.js';
import { disposeUiSdkDom, installUiSdkDom, pressEscape } from './ui-sdk-dom.testing.js';

let window: Window;
beforeEach(async () => {
  window = new Window();
  await installUiSdkDom(window);
  for (const name of ['document', 'HTMLElement', 'Node', 'Event'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
});
afterEach(async () => {
  useTranslation(undefined);
  useLabels(undefined);
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

const day = (date: string) => `${date}T00:00:00.000Z`;
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/**
 * 项目与里程碑夹具上的 8 处字段冲突（文本、数字、枚举、整数、日期时间、布尔与可为空的关联）：共同起点、分支与主干各改一次。
 * 里程碑的「已完成」在本机存成 0 与 1。
 */
function planningThreeWay(): ThreeWay {
  const tags: Records = {
    t1: { entity: 'Tag', fields: { label: '红' } },
    t2: { entity: 'Tag', fields: { label: '蓝' } }
  };
  const p1 = (code: string, budget: number, stage: string) => ({
    entity: 'Project',
    fields: { title: '甲', code, budget, stage }
  });
  const m1 = (name: string, weight: number, dueOn: string, done: number | null, tagId: string | null) => ({
    entity: 'Milestone',
    fields: { name, weight, dueOn, done, tagId, projectId: 'p1' }
  });
  return {
    base: { ...tags, p1: p1('A', 100, 'plan'), m1: m1('一期', 2, day('2026-01-01'), 0, 't1') },
    source: { ...tags, p1: p1('B', 200, 'build'), m1: m1('一期（分支）', 3, day('2026-02-01'), 1, 't2') },
    target: { ...tags, p1: p1('C', 300, 'done'), m1: m1('一期（主干）', 4, day('2026-03-01'), null, null) }
  };
}
const conflictsOf = (records: ThreeWay, schema = planningSchema) =>
  mergeRecords(records.base, records.source, records.target, [], systemFieldOf(schema)).conflicts;

/** 面板的输入：缺省是分支所有者、可以改值、没有已有的选择、没有草稿。 */
function inputOf(overrides: Partial<ConflictPanelInput> = {}, records = planningThreeWay()): ConflictPanelInput {
  return {
    schema: planningSchema,
    conflicts: conflictsOf(records),
    records,
    side: 'mine',
    resolutions: [],
    resolutionsCurrent: true,
    versions: 'b|s|t',
    readOnly: false,
    busy: false,
    drafts: null,
    ...overrides
  };
}
function mounted(input = inputOf()) {
  const confirm = vi.fn<(resolutions: Resolution[]) => Promise<unknown>>(async () => undefined);
  const cancel = vi.fn();
  const panel = new ConflictPanel(input, { confirm, cancel });
  document.body.append(panel.node);
  const root = panel.node;
  const item = (key: string) =>
    root.querySelector<HTMLElement>(`[data-testid="conflict-item"][data-conflict-key="${key}"]`)!;
  const inItem = <T extends HTMLElement>(key: string, testid: string) =>
    item(key).querySelector<T>(`[data-testid="${testid}"]`);
  const pick = (key: string, choice: 'source' | 'target' | 'custom') => {
    const radio = inItem<HTMLInputElement>(key, `conflict-${choice === 'custom' ? 'custom' : `use-${choice}`}`)!;
    radio.checked = true;
    radio.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
  };
  const type = (key: string, value: string) => {
    const control = inItem<HTMLInputElement | HTMLSelectElement>(key, 'conflict-custom-input')!;
    control.value = value;
    const kind = control.tagName === 'SELECT' ? 'change' : 'input';
    control.dispatchEvent(new window.Event(kind, { bubbles: true }) as unknown as Event);
  };
  const testid = <T extends HTMLElement>(id: string) => root.querySelector<T>(`[data-testid="${id}"]`)!;
  return { panel, root, confirm, cancel, item, inItem, pick, type, testid };
}
const keys = ['m1/name', 'm1/weight', 'm1/dueOn', 'm1/done', 'm1/tagId', 'p1/code', 'p1/budget', 'p1/stage'] as const;

describe('冲突处理面板：三值对比（ADMIN-US-255 AC#2、AC#3）', () => {
  it('每处写明记录标题与字段标签，并排显示共同起点、我的、主干的三个值，写法与差异表相同；不出现记录标识与 JSON', () => {
    const { root, item } = mounted();
    const items = [...root.querySelectorAll<HTMLElement>('[data-testid="conflict-item"]')];
    expect(items.map(node => node.dataset['conflictKey']).sort()).toEqual([...keys].sort());
    expect(item('p1/budget').querySelector('h3')?.textContent).toBe('甲 · 预算');
    expect(item('m1/done').querySelector('h3')?.textContent).toBe('一期（分支） · 已完成');
    const values = (key: string) =>
      [...item(key).querySelectorAll('[data-testid="conflict-values"] > div')].map(cell => [
        cell.querySelector('dt')?.textContent,
        cell.querySelector('dd')?.textContent
      ]);
    expect(values('p1/budget')).toEqual([
      ['共同起点', '100'],
      ['我的', '200'],
      ['主干的', '300']
    ]);
    expect(values('m1/done').map(([, value]) => value)).toEqual(['否', '是', '—']);
    expect(values('m1/tagId').map(([, value]) => value)).toEqual(['红', '蓝', '—']);
    expect(values('p1/stage').map(([, value]) => value)).toEqual(['plan', 'build', 'done']);
    for (const hidden of ['m1', 'p1', 't1', 't2', '{', '"']) expect(root.textContent, hidden).not.toContain(hidden);
  });

  it('操作者不是分支所有者时分支一侧写作「分支的」', () => {
    const { item, inItem } = mounted(inputOf({ side: 'branch' }));
    expect(item('p1/code').querySelector('[data-side="source"] dt')?.textContent).toBe('分支的');
    expect(inItem('p1/code', 'conflict-use-source')?.closest('label')?.textContent).toBe('用分支的');
  });

  it('读屏：每处的选择是以记录标题与字段标签命名的单选组，三个值作为它的说明；当前选择是选中的单选按钮', () => {
    const { item, pick, inItem } = mounted();
    const group = item('p1/code').querySelector<HTMLElement>('[role="radiogroup"]')!;
    expect(document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent).toBe('甲 · 代号');
    expect(document.getElementById(group.getAttribute('aria-describedby')!)?.textContent).toContain('共同起点');
    expect([...group.querySelectorAll('input[type="radio"]')].map(node => node.closest('label')?.textContent)).toEqual([
      '用我的',
      '用主干的',
      '手动填写'
    ]);
    pick('p1/code', 'target');
    expect(inItem<HTMLInputElement>('p1/code', 'conflict-use-target')?.checked).toBe(true);
  });
});

describe('手动填写的控件与即时校验（AC#3）', () => {
  it('控件随字段类型变化：文本框、带范围的数字框、日期时间、是与否、枚举下拉、按标题检索的记录选择（可为空的多一个「不关联」）', () => {
    const { pick, inItem } = mounted();
    for (const key of keys) pick(key, 'custom');
    const control = (key: string) => inItem<HTMLInputElement & HTMLSelectElement>(key, 'conflict-custom-input')!;
    expect(control('p1/code').type).toBe('text');
    expect([control('p1/budget').type, control('p1/budget').min, control('p1/budget').max]).toEqual([
      'number',
      '0',
      '1000000'
    ]);
    expect([control('m1/weight').min, control('m1/weight').max, control('m1/weight').step]).toEqual(['1', '10', '1']);
    expect(control('m1/dueOn').type).toBe('datetime-local');
    expect([...control('m1/done').options].map(option => option.textContent)).toEqual(['请选择', '是', '否']);
    expect([...control('p1/stage').options].map(option => option.value)).toEqual(['', 'plan', 'build', 'done']);
    expect([...control('m1/tagId').options].map(option => option.textContent)).toEqual(['（不关联）', '红', '蓝']);
    expect(inItem('m1/tagId', 'conflict-custom-search')).not.toBeNull();
    // 可为空的字段另有「清空」；必填的没有
    expect(inItem('p1/code', 'conflict-custom-clear')).not.toBeNull();
    expect(inItem('m1/name', 'conflict-custom-clear')).toBeNull();
  });

  it('手动填写先带出分支一侧的取值；按标题检索只留下匹配的记录', () => {
    const { pick, inItem } = mounted();
    pick('p1/budget', 'custom');
    pick('m1/tagId', 'custom');
    expect(inItem<HTMLInputElement>('p1/budget', 'conflict-custom-input')?.value).toBe('200');
    const select = inItem<HTMLSelectElement>('m1/tagId', 'conflict-custom-input')!;
    expect(select.value).toBe('t2');
    const search = inItem<HTMLInputElement>('m1/tagId', 'conflict-custom-search')!;
    search.value = '红';
    search.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    // 选中的那条始终留着，选择不会因为检索而悄悄改变
    expect([...select.options].map(option => option.textContent)).toEqual(['（不关联）', '红', '蓝']);
    select.value = '';
    select.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    search.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    expect([...select.options].map(option => option.textContent)).toEqual(['（不关联）', '红']);
  });

  it('超出范围时控件旁写明原因，确认入口停用并指向这一处；改成合法的数后原因消失', () => {
    const { pick, type, inItem, testid, confirm } = mounted();
    for (const key of keys) pick(key, 'source');
    pick('p1/budget', 'custom');
    type('p1/budget', '-5');
    const control = inItem<HTMLInputElement>('p1/budget', 'conflict-custom-input')!;
    const error = inItem('p1/budget', 'conflict-custom-error')!;
    expect(error.textContent).toBe('必须为非负数');
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(control.getAttribute('aria-describedby')).toContain(error.id);
    const button = testid<HTMLButtonElement>('conflict-confirm');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(testid('conflict-confirm-reason').textContent).toBe('「甲 · 预算」的手动填写有误：必须为非负数');
    button.click();
    expect(confirm).not.toHaveBeenCalled();
    testid<HTMLButtonElement>('conflict-goto').click();
    expect(document.activeElement).toBe(control);
    type('p1/budget', '500');
    expect(inItem('p1/budget', 'conflict-custom-error')?.textContent ?? '').toBe('');
    expect(control.hasAttribute('aria-invalid')).toBe(false);
    expect(testid('conflict-confirm').hasAttribute('aria-disabled')).toBe(false);
    // 打字时只更新状态，不重建控件：焦点与输入不被打断
    expect(inItem('p1/budget', 'conflict-custom-input')).toBe(control);
  });

  it('处理完后确认交出所选与所填（落库形态）；全程不需要输入 JSON', async () => {
    const { pick, type, testid, confirm, inItem } = mounted();
    for (const key of keys) pick(key, 'target');
    pick('p1/code', 'source');
    pick('p1/budget', 'custom');
    type('p1/budget', '250');
    pick('m1/done', 'custom');
    type('m1/done', 'true');
    pick('m1/tagId', 'custom');
    type('m1/tagId', 't1');
    pick('m1/dueOn', 'custom');
    type('m1/dueOn', '2026-04-01T09:00');
    pick('p1/stage', 'custom');
    const clear = inItem<HTMLInputElement>('p1/stage', 'conflict-custom-clear')!;
    clear.checked = true;
    clear.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    expect(testid('conflict-progress').textContent).toBe('8 处冲突都已处理');
    testid<HTMLButtonElement>('conflict-confirm').click();
    await flush();
    const resolutions = confirm.mock.calls[0][0];
    const byKey = Object.fromEntries(resolutions.map(resolution => [resolution.key, resolution]));
    expect(byKey['p1/code']).toEqual({ key: 'p1/code', choice: 'source' });
    expect(byKey['p1/budget']).toEqual({ key: 'p1/budget', choice: 'custom', value: 250 });
    // 三方取值里有 0 与 1：布尔写数字
    expect(byKey['m1/done']).toEqual({ key: 'm1/done', choice: 'custom', value: 1 });
    expect(byKey['m1/tagId']).toEqual({ key: 'm1/tagId', choice: 'custom', value: 't1' });
    expect(byKey['m1/dueOn']).toEqual({
      key: 'm1/dueOn',
      choice: 'custom',
      value: new Date('2026-04-01T09:00').toISOString()
    });
    expect(byKey['p1/stage']).toEqual({ key: 'p1/stage', choice: 'custom', value: null });
    expect(resolutions).toHaveLength(8);
  });
});

describe('进度与批量（AC#4）', () => {
  it('两个批量按钮写明将填的处数；只填未处理的，已处理的不变；之后仍可逐项改，确认结果与逐项选择相同', async () => {
    const { pick, testid, inItem, confirm } = mounted();
    pick('p1/code', 'source');
    pick('m1/name', 'custom');
    expect(testid('conflict-progress').textContent).toBe('已处理 2 / 8 处');
    expect(testid('conflict-rest-source').textContent).toBe('其余全部用我的（6 处）');
    expect(testid('conflict-rest-target').textContent).toBe('其余全部用主干的（6 处）');
    testid<HTMLButtonElement>('conflict-rest-target').click();
    await flush();
    expect(testid('conflict-progress').textContent).toBe('8 处冲突都已处理');
    expect(inItem<HTMLInputElement>('p1/code', 'conflict-use-source')?.checked).toBe(true);
    expect(inItem<HTMLInputElement>('m1/name', 'conflict-custom')?.checked).toBe(true);
    expect(inItem<HTMLInputElement>('p1/budget', 'conflict-use-target')?.checked).toBe(true);
    expect(testid('conflict-rest-source').getAttribute('aria-disabled')).toBe('true');
    pick('p1/budget', 'source');
    testid<HTMLButtonElement>('conflict-confirm').click();
    await flush();
    expect(confirm.mock.calls[0][0]).toContainEqual({ key: 'p1/budget', choice: 'source' });
    expect(confirm.mock.calls[0][0]).toContainEqual({ key: 'p1/stage', choice: 'target' });
  });

  it('未处理时确认停用并写明还差几处，点了不交出', () => {
    const { pick, testid, confirm } = mounted();
    pick('p1/code', 'source');
    expect(testid('conflict-confirm').getAttribute('aria-disabled')).toBe('true');
    expect(testid('conflict-confirm-reason').textContent).toBe('还有 7 处冲突未处理');
    testid<HTMLButtonElement>('conflict-confirm').click();
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('整条记录的冲突（AC#5）', () => {
  /** 资产清单：我删除了分类「旧分类」而主干改了它的名称；主干删除了资产「打印机」而我改了它，我新加的 2 条维护记录关联到它；双方各自新建了同一标识的分类。 */
  function assets(): ThreeWay {
    const base: Records = {
      cat: { entity: 'AssetCategory', fields: { name: '旧分类' } },
      pr: { entity: 'Asset', fields: { name: '打印机', status: '在用', purchasePrice: 100 } }
    };
    return {
      base,
      source: {
        pr: { entity: 'Asset', fields: { name: '打印机', status: '维修中', purchasePrice: 120 } },
        dup: { entity: 'AssetCategory', fields: { name: '新分类（我）' } },
        e1: { entity: 'AssetEvent', fields: { summary: '更换硒鼓', happenedAt: day('2026-02-01'), assetId: 'pr' } },
        e2: { entity: 'AssetEvent', fields: { summary: '清洁', happenedAt: day('2026-02-02'), assetId: 'pr' } }
      },
      target: {
        cat: { entity: 'AssetCategory', fields: { name: '旧分类（改名）' } },
        dup: { entity: 'AssetCategory', fields: { name: '新分类（主干）' } }
      }
    };
  }
  function whole(side: 'mine' | 'branch' = 'mine') {
    useLabels(assetLabels);
    const records = assets();
    return mounted(
      inputOf({ schema: assetSchema, conflicts: conflictsOf(records, assetSchema), records, side }, records)
    );
  }

  it('以整条记录呈现，写明哪一方删除、哪一方改了哪些字段（字段标签与改前、改后）；选项只有保留与删除，没有手动填写', () => {
    const { item, inItem } = whole();
    const deleted = item('cat/$record');
    expect(deleted.querySelector('h3')?.textContent).toBe('旧分类（改名） · 整条记录');
    expect(inItem('cat/$record', 'conflict-record-summary')?.textContent).toBe('我删除了这条记录，主干改了下列字段');
    // 表的外框可以用键盘停上去左右滚动，名称是哪条记录（ADMIN-US-291 AC#23）
    const frame = deleted.querySelector<HTMLElement>('[data-testid^="table-frame-"]')!;
    expect([frame.tabIndex, frame.getAttribute('aria-label')]).toEqual([0, '旧分类（改名） 的字段差异']);
    expect(
      [...deleted.querySelectorAll('[data-testid="conflict-record-fields"] tbody tr')].map(row =>
        [...row.children].map(cell => cell.textContent)
      )
    ).toEqual([['名称', '旧分类', '旧分类（改名）']]);
    const labels = [...deleted.querySelectorAll('input[type="radio"]')].map(node => [
      (node as HTMLElement).dataset['testid'],
      node.closest('label')?.textContent
    ]);
    expect(labels).toEqual([
      ['conflict-use-target', '保留记录'],
      ['conflict-use-source', '删除记录']
    ]);
    expect(inItem('cat/$record', 'conflict-custom')).toBeNull();
    expect(inItem('pr/$record', 'conflict-record-summary')?.textContent).toBe('主干删除了这条记录，我改了下列字段');
    expect(inItem('dup/$record', 'conflict-record-summary')?.textContent).toBe('双方各自新建了这条记录，下列字段不同');
    expect(
      [...item('dup/$record').querySelectorAll('input[type="radio"]')].map(node => node.closest('label')?.textContent)
    ).toEqual(['用我的整条', '用主干的整条']);
  });

  it('会删掉那条资产的选项旁写明仍有 2 条维护记录关联到它并列出标题；选择后可以确认', async () => {
    const { item, inItem, pick, testid, confirm } = whole();
    const impact = inItem('pr/$record', 'conflict-impact')!;
    expect(impact.textContent).toContain('删除后仍有 2 条记录关联到它');
    expect([...impact.querySelectorAll('li')].map(node => node.textContent)).toEqual(['更换硒鼓', '清洁']);
    // 写在「删除记录」（主干删除：用主干的）那一项旁边
    expect(impact.closest('label, [data-choice]')?.getAttribute('data-choice')).toBe('target');
    expect(item('cat/$record').querySelector('[data-testid="conflict-impact"]')).toBeNull();
    pick('cat/$record', 'source');
    pick('pr/$record', 'target');
    pick('dup/$record', 'source');
    testid<HTMLButtonElement>('conflict-confirm').click();
    await flush();
    expect(confirm.mock.calls[0][0]).toEqual([
      { key: 'cat/$record', choice: 'source' },
      { key: 'dup/$record', choice: 'source' },
      { key: 'pr/$record', choice: 'target' }
    ]);
  });

  it('操作者不是分支所有者时写作分支', () => {
    const { inItem } = whole('branch');
    expect(inItem('cat/$record', 'conflict-record-summary')?.textContent).toBe('分支删除了这条记录，主干改了下列字段');
  });
});

describe('只读呈现（AC#8）', () => {
  it('只有审核权的成员看得到三个值与各处的选择（手动填写显示所填的值），没有选择、手动填写与批量入口，写明谁可以处理', () => {
    const resolutions: Resolution[] = [
      { key: 'p1/code', choice: 'source' },
      { key: 'p1/budget', choice: 'custom', value: 250 }
    ];
    const { root, inItem, testid, cancel } = mounted(inputOf({ readOnly: true, side: 'branch', resolutions }));
    expect(root.querySelectorAll('input, select')).toHaveLength(0);
    for (const id of ['conflict-rest-source', 'conflict-rest-target', 'conflict-confirm'])
      expect(root.querySelector(`[data-testid="${id}"]`), id).toBeNull();
    expect(testid('conflict-readonly-note').textContent).toBe(
      '只有分支所有者与有合并权的成员可以处理冲突；这里只显示三方的取值与各处的选择'
    );
    expect(inItem('p1/code', 'conflict-choice')?.textContent).toBe('选择：用分支的');
    expect(inItem('p1/budget', 'conflict-choice')?.textContent).toBe('选择：手动填写，取值 250');
    expect(inItem('p1/stage', 'conflict-choice')?.textContent).toBe('尚未处理');
    expect(inItem('p1/stage', 'conflict-values')?.textContent).toContain('build');
    testid<HTMLButtonElement>('conflict-cancel').click();
    expect(cancel).toHaveBeenCalled();
  });
});

describe('选择草稿与重新确认（AC#6）', () => {
  const scope = { userId: 'u1', teamId: 't', appId: 'a', scenario: 'pr:1' };
  function drafted(versions: string, records = planningThreeWay()) {
    return inputOf({ versions, drafts: { storage: window.sessionStorage, key: draftKey(scope) } }, records);
  }

  it('刷新后（新面板读同一份草稿）选择与所填的值都在；取消只关闭、不清除草稿', () => {
    const first = mounted(drafted('b|s|t'));
    first.pick('p1/code', 'source');
    first.pick('p1/budget', 'custom');
    first.type('p1/budget', '250');
    first.pick('m1/name', 'target');
    first.testid<HTMLButtonElement>('conflict-cancel').click();
    expect(first.cancel).toHaveBeenCalled();
    first.panel.node.remove();
    const again = mounted(drafted('b|s|t'));
    expect(again.testid('conflict-progress').textContent).toBe('已处理 3 / 8 处');
    expect(again.inItem<HTMLInputElement>('p1/budget', 'conflict-custom-input')?.value).toBe('250');
    expect(again.root.querySelector('[data-testid="conflict-notice"]')).toBeNull();
  });

  it('搬到更新后的分支时重开（这条分支或更新后的分支变了，ADMIN-US-256 AC#4）：顶部写明分支或更新后的分支已变化，不写主干', () => {
    const moving = (versions: string, records = planningThreeWay()) =>
      inputOf(
        {
          versions,
          drafts: { storage: window.sessionStorage, key: draftKey(scope) },
          scene: 'move',
          target: 'successor'
        },
        records
      );
    const first = mounted(moving('b|s|t'));
    first.pick('p1/code', 'source');
    first.panel.node.remove();
    const again = mounted(moving('b|s|t2'));
    const notice = again.testid('conflict-notice');
    expect(notice.dataset['reason']).toBe('changed');
    expect(notice.textContent).toBe(
      '分支或更新后的分支已变化：三个值都没变的选择保留并标「待重新确认」，值变了的已清空，请逐项确认'
    );
  });

  it('分支或主干变化后：顶部写明已变化，三个值都没变的保留并标待重新确认，值变了的清空；逐项确认之前不能确认，写明还差几处', () => {
    const first = mounted(drafted('b|s|t'));
    first.pick('p1/code', 'source');
    first.pick('p1/budget', 'custom');
    first.type('p1/budget', '250');
    first.pick('p1/stage', 'target');
    first.panel.node.remove();
    const moved = planningThreeWay();
    moved.target['p1'] = { entity: 'Project', fields: { ...moved.target['p1'].fields, stage: 'plan-b' } };
    const again = mounted(drafted('b|s|t2', moved));
    expect(again.testid('conflict-notice').dataset['reason']).toBe('changed');
    expect(again.item('p1/code').dataset['conflictState']).toBe('recheck');
    expect(again.item('p1/budget').dataset['conflictState']).toBe('recheck');
    expect(again.inItem<HTMLInputElement>('p1/budget', 'conflict-custom-input')?.value).toBe('250');
    expect(again.item('p1/stage').dataset['conflictState']).toBe('open');
    for (const key of keys.filter(key => !key.startsWith('p1/'))) again.pick(key, 'source');
    again.pick('p1/stage', 'source');
    expect(again.testid('conflict-confirm-reason').textContent).toBe('还有 2 处待重新确认');
    again.inItem<HTMLButtonElement>('p1/code', 'conflict-reconfirm')!.click();
    expect(again.item('p1/code').dataset['conflictState']).toBe('resolved');
    again.pick('p1/budget', 'source');
    expect(again.testid('conflict-confirm').hasAttribute('aria-disabled')).toBe(false);
  });

  it('确认被以冲突位置已变化拒绝后面板不关闭：写明主干刚有新版本，不再冲突的那处移除，其余保留并标待重新确认，所填的值不丢', () => {
    const view = mounted(drafted('b|s|t'));
    for (const key of keys) view.pick(key, 'target');
    view.pick('p1/budget', 'custom');
    view.type('p1/budget', '250');
    view.panel.markStale();
    expect(view.testid('conflict-notice').dataset['reason']).toBe('stale');
    const moved = planningThreeWay();
    // 主干把代号改回与分支相同：那一处不再冲突
    moved.target['p1'] = { entity: 'Project', fields: { ...moved.target['p1'].fields, code: 'B' } };
    view.panel.update(drafted('b|s|t2', moved));
    expect(view.item('p1/code')).toBeNull();
    expect(view.root.querySelectorAll('[data-testid="conflict-item"]')).toHaveLength(7);
    expect(view.item('p1/budget').dataset['conflictState']).toBe('recheck');
    expect(view.inItem<HTMLInputElement>('p1/budget', 'conflict-custom-input')?.value).toBe('250');
    expect(view.testid('conflict-notice').dataset['reason']).toBe('stale');
    expect(view.testid('conflict-confirm-reason').textContent).toBe('还有 7 处待重新确认');
  });

  it('同样的输入再交一次不重绘（停留期间的重绘不打断正在进行的选择）', () => {
    const view = mounted(drafted('b|s|t'));
    const before = view.item('p1/code');
    view.panel.update(drafted('b|s|t'));
    expect(view.item('p1/code')).toBe(before);
  });

  it('确认成功后清除草稿', () => {
    const view = mounted(drafted('b|s|t'));
    view.pick('p1/code', 'source');
    expect(window.sessionStorage.getItem(draftKey(scope))).not.toBeNull();
    view.panel.discardDraft();
    expect(window.sessionStorage.getItem(draftKey(scope))).toBeNull();
  });
});

describe('键盘与焦点（AC#9）', () => {
  it('选择之后面板重绘，焦点留在同一个控件上；定位到某处时焦点落在它的选择上', () => {
    const { pick, inItem, panel } = mounted();
    inItem<HTMLInputElement>('p1/code', 'conflict-custom')!.focus();
    pick('p1/code', 'custom');
    expect(document.activeElement).toBe(inItem('p1/code', 'conflict-custom'));
    panel.focusConflict('p1/stage');
    expect(document.activeElement).toBe(inItem('p1/stage', 'conflict-use-source'));
  });
});

describe('对话框与英文界面', () => {
  it('对话框里放面板，标题是「处理冲突」，只读时是「查看冲突」；关闭后标为已关闭', () => {
    const dialog = openConflictDialog(
      inputOf(),
      vi.fn(async () => undefined)
    );
    const node = document.querySelector<ModalDialog>('[data-testid="conflict-dialog"]')!;
    expect(node.querySelector('h2')?.textContent).toBe('处理冲突');
    expect(node.querySelector('[data-testid="conflict-panel"]')).toBe(dialog.panel.node);
    expect(dialog.closed).toBe(false);
    dialog.close();
    expect(dialog.closed).toBe(true);
    openConflictDialog(
      inputOf({ readOnly: true }),
      vi.fn(async () => undefined),
      'p1/budget'
    );
    expect(document.querySelector('[data-testid="conflict-dialog"] h2')?.textContent).toBe('查看冲突');
  });

  it('更新分支场景的标题与确认按钮（ADMIN-US-256）：说明写我的与主干，确认按钮是「按所选更新分支」；取消与 Esc 都通知调用方，确认不通知', async () => {
    const cancelled = vi.fn();
    const confirm = vi.fn(async () => undefined);
    const dialog = openConflictDialog(inputOf({ scene: 'update' }), confirm, undefined, cancelled);
    const node = document.querySelector<ModalDialog>('[data-testid="conflict-dialog"]')!;
    expect(node.dataset['scene']).toBe('update');
    expect(node.querySelector('h2')?.textContent).toBe('处理冲突');
    expect(node.querySelector('header p')?.textContent).toBe(
      '每处冲突并排列出共同起点、我的与主干三方的取值；全部处理后按所选更新分支'
    );
    expect(node.querySelector('[data-testid="conflict-confirm"]')?.textContent).toBe('按所选更新分支');
    node.querySelector<HTMLButtonElement>('[data-testid="conflict-cancel"]')!.click();
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(dialog.closed).toBe(true);
    openConflictDialog(inputOf({ scene: 'update' }), confirm, undefined, cancelled);
    const second = document.querySelector<ModalDialog>('[data-testid="conflict-dialog"]')!;
    await pressEscape(second);
    expect(cancelled).toHaveBeenCalledTimes(2);
    // 标题栏的「关闭」与取消一样通知；调用方确认之后自己关闭，不算取消
    openConflictDialog(inputOf({ scene: 'update' }), confirm, undefined, cancelled);
    document.querySelector<HTMLElement>('[data-testid="conflict-dialog"] [data-testid="dialog-close"]')!.click();
    expect(cancelled).toHaveBeenCalledTimes(3);
    openConflictDialog(inputOf({ scene: 'update' }), confirm, undefined, cancelled).close();
    expect(cancelled).toHaveBeenCalledTimes(3);
    // 缺省是变更请求的写法
    openConflictDialog(inputOf(), confirm);
    expect(
      document.querySelector('[data-testid="conflict-dialog"] [data-testid="conflict-confirm"]')?.textContent
    ).toBe('按所选重新生成合并预览');
  });

  it('搬到更新后的分支场景（ADMIN-US-256 AC#4）：目标一侧写「更新后的分支」（三个值、选项、批量按钮与整条记录的说明），说明与确认按钮写搬到更新后的分支；缺省目标仍是主干', () => {
    const confirm = vi.fn(async () => undefined);
    openConflictDialog(inputOf({ scene: 'move', target: 'successor' }), confirm);
    const node = document.querySelector<ModalDialog>('[data-testid="conflict-dialog"]')!;
    expect(node.dataset['scene']).toBe('move');
    expect(node.dataset['target']).toBe('successor');
    expect(node.querySelector('header p')?.textContent).toBe(
      '每处冲突并排列出共同起点、我的与更新后的分支三方的取值；全部处理后按所选把修改搬到更新后的分支'
    );
    expect(node.querySelector('[data-testid="conflict-confirm"]')?.textContent).toBe('按所选搬到更新后的分支');
    const values = node.querySelector('[data-testid="conflict-values"]')!;
    expect([...values.querySelectorAll('dt')].map(cell => cell.textContent)).toEqual([
      '共同起点',
      '我的',
      '更新后的分支'
    ]);
    const choices = [...node.querySelectorAll('[data-testid="conflict-item"]')][0]!.textContent ?? '';
    expect(choices).toContain('用我的');
    expect(choices).toContain('用更新后的分支');
    expect(choices).not.toContain('主干');
    expect(node.querySelector('[data-testid="conflict-rest-target"]')?.textContent).toBe(
      '其余全部用更新后的分支（8 处）'
    );
    // 整条记录的冲突：另一侧删除了记录、我改了字段
    const deleted: ThreeWay = {
      base: { r1: { entity: 'AssetCategory', fields: { name: '办公', description: '旧' } } },
      source: { r1: { entity: 'AssetCategory', fields: { name: '办公', description: '我的' } } },
      target: {}
    };
    const record = new ConflictPanel(
      {
        ...inputOf({ scene: 'move', target: 'successor' }, deleted),
        schema: assetSchema,
        conflicts: conflictsOf(deleted, assetSchema)
      },
      { confirm, cancel: vi.fn() }
    );
    expect(record.node.querySelector('[data-testid="conflict-record-summary"]')?.textContent).toBe(
      '更新后的分支删除了这条记录，我改了下列字段'
    );
    // 搬到新分支（ADMIN-US-256 步骤七）用同一场景、目标是主干：仍写「主干的」
    openConflictDialog(inputOf({ scene: 'move' }), confirm);
    const main = [...document.querySelectorAll<ModalDialog>('[data-testid="conflict-dialog"]')].at(-1)!;
    expect(main.dataset['target']).toBe('main');
    expect(main.querySelector('header p')?.textContent).toBe(
      '每处冲突并排列出共同起点、我的与主干三方的取值；全部处理后按所选把修改搬到新分支'
    );
    expect(main.querySelector('[data-testid="conflict-confirm"]')?.textContent).toBe('按所选搬到新分支');
    expect([...main.querySelector('[data-testid="conflict-values"]')!.querySelectorAll('dt')].at(-1)?.textContent).toBe(
      '主干的'
    );
  });

  it('英文界面经词条表翻译：面板里除用户数据外没有中文', () => {
    useTranslation((key, values) =>
      collaborationEnglish[key.replace('collaboration.', '')].replace(/\{(v\d+)\}/g, (_m, name: string) => values[name])
    );
    // 字段标签由宿主应用提供：这里给英文的，只看协作包自己的文案
    useLabels({ entity: entity => entity, field: (_entity, field) => field });
    const { root, pick, type, testid } = mounted(inputOf({ side: 'branch' }));
    pick('p1/budget', 'custom');
    type('p1/budget', '-1');
    pick('m1/tagId', 'custom');
    expect(testid('conflict-progress').textContent).toBe('Resolved 1 / 8');
    const clone = root.cloneNode(true) as HTMLElement;
    for (const node of clone.querySelectorAll('[data-user-content], option')) node.remove();
    expect(clone.textContent).not.toMatch(/\p{Script=Han}/u);
  });

  it('记录选择里同名记录的序号与差异表是同一个词条：中文写作「红（1）」，英文界面写作「红 (1)」，不留全角括号', () => {
    const tags: Records = {
      t1: { entity: 'Tag', fields: { label: '红' } },
      t2: { entity: 'Tag', fields: { label: '红' } }
    };
    const records = planningThreeWay();
    const same: ThreeWay = {
      base: { ...records.base, ...tags },
      source: { ...records.source, ...tags },
      target: { ...records.target, ...tags }
    };
    const titles = () => {
      const { pick, inItem } = mounted(inputOf({}, same));
      pick('m1/tagId', 'custom');
      const select = inItem<HTMLSelectElement>('m1/tagId', 'conflict-custom-input')!;
      return [...select.options].slice(1).map(option => option.textContent);
    };
    expect(titles()).toEqual(['红（1）', '红（2）']);
    useTranslation((key, values) =>
      collaborationEnglish[key.replace('collaboration.', '')].replace(/\{(v\d+)\}/g, (_m, name: string) =>
        String(values[name])
      )
    );
    expect(titles()).toEqual(['红 (1)', '红 (2)']);
  });
});
