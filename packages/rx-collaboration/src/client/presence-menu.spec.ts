import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Presence, WorkspaceSummary } from '../model.js';
import type { CollaborationController } from './controller.js';
import { mountPresence, onlineMembers, presenceAvatarLimit, presenceMenu } from './presence-menu.js';
import { press } from './press.testing.js';
import { useTranslation } from './translate.js';

beforeEach(() => {
  const window = new Window();
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('KeyboardEvent', window.KeyboardEvent);
});
afterEach(() => {
  useTranslation(undefined);
  vi.unstubAllGlobals();
});

const me = { id: 'me', email: 'me@example.test', verified: true };
const session = (userId: string, overrides: Partial<Presence> = {}): Presence => ({
  userId,
  sessionId: `${userId}-s`,
  prId: null,
  recordId: null,
  branchId: null,
  ...overrides
});
const member = (id: string) => ({
  id,
  email: `${id}@example.test`,
  permissions: ['read'],
  generation: 1,
  active: true
});
function controllerOf(presence: Presence[], overrides: Partial<CollaborationController> = {}): CollaborationController {
  const ids = [...new Set(['me', ...presence.map(item => item.userId)])];
  const snapshot = {
    members: ids.map(member),
    prs: [{ id: 'pr-1', title: '改价格', status: 'review' }],
    tasks: [{ id: 'task-p', name: '分支P' }],
    presence
  } as unknown as WorkspaceSummary;
  return { user: me, online: true, feedLive: true, snapshot, ...overrides } as unknown as CollaborationController;
}
const rows = (node: HTMLElement) => [
  ...node.querySelectorAll<HTMLElement>('[data-testid="presence"] li[data-user-id]')
];

describe('顶栏的在线成员（ADMIN-US-265 AC#5）', () => {
  it('同一成员开多页只计一次，取位置最具体的会话；我自己排第一，其余按名称排序', () => {
    const name = (id: string) => `${id}@example.test`;
    const people = onlineMembers(
      [
        session('zed'),
        session('amy', { sessionId: 'a1' }),
        session('amy', { sessionId: 'a2', branchId: 'task-p' }),
        session('amy', { sessionId: 'a3' }),
        session('me')
      ],
      name,
      'me'
    );
    expect(people.map(item => item.userId)).toEqual(['me', 'amy', 'zed']);
    expect(people[1].sessionId).toBe('a2');
  });
  it('位置按「变更请求、记录、所在分支、在线」取一条（ADMIN-US-254 AC#2）：分支写名称并带 data-branch-id，读不到名称的不显示', () => {
    const node = presenceMenu(
      controllerOf([
        session('me'),
        session('jia', { branchId: 'task-p' }),
        session('yi', { prId: 'pr-1', branchId: 'task-p' }),
        session('bing'),
        session('ding', { recordId: 'record-9' }),
        session('wu', { branchId: 'task-unknown' })
      ])
    );
    const byUser = Object.fromEntries(rows(node).map(row => [row.dataset['userId'], row]));
    expect(byUser['jia'].textContent).toContain('在分支「分支P」上');
    expect(byUser['jia'].dataset['branchId']).toBe('task-p');
    expect(byUser['yi'].textContent).toContain('正在查看变更请求：改价格');
    expect(byUser['yi'].dataset['branchId']).toBeUndefined();
    expect(byUser['bing'].textContent).toContain('在线');
    expect(byUser['ding'].textContent).toContain('正在查看记录：record-9');
    expect(byUser['wu'].textContent).toContain('在线');
    expect(byUser['wu'].dataset['branchId']).toBeUndefined();
    expect(rows(node)[0].textContent).toContain('me@example.test（你）');
  });
  it(`头像至多 ${presenceAvatarLimit} 个，其余合成「+N」，人数写全数；展开的名单列出全部在线成员`, () => {
    const others = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => session(id));
    const node = presenceMenu(controllerOf([session('me'), ...others]));
    const summary = node.querySelector('summary')!;
    expect(summary.querySelectorAll('[aria-hidden="true"]')).toHaveLength(presenceAvatarLimit);
    expect(summary.querySelector('[data-testid="presence-more"]')?.textContent).toBe('+3');
    expect(summary.textContent).toContain('8 人在线');
    expect(node.dataset['count']).toBe('8');
    expect(rows(node)).toHaveLength(8);
  });
  it('外壳移动端判定下顶栏只写人数，展开的名单照常列出全部在线成员', () => {
    const others = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => session(id));
    const node = presenceMenu(controllerOf([session('me'), ...others]), { compact: true });
    const summary = node.querySelector('summary')!;
    expect(node.dataset['compact']).toBe('true');
    expect(summary.querySelectorAll('[aria-hidden="true"]')).toHaveLength(0);
    expect(summary.querySelector('[data-testid="presence-more"]')).toBeNull();
    expect(summary.textContent).toContain('8 人在线');
    expect(node.dataset['count']).toBe('8');
    expect(rows(node)).toHaveLength(8);
    expect(presenceMenu(controllerOf([session('me')])).dataset['compact']).toBeUndefined();
  });
  it('人数不超过上限时没有「+N」', () => {
    const node = presenceMenu(controllerOf([session('me'), session('a')]));
    expect(node.querySelector('[data-testid="presence-more"]')).toBeNull();
    expect(node.querySelector('summary')!.textContent).toContain('2 人在线');
  });
  it.each([
    ['断网', { online: false }],
    ['实时连接不在已订阅状态', { feedLive: false }]
  ])('%s时写明离线时无法显示在线成员，不显示成 0 人在线（AC#7）', (_, overrides) => {
    const node = presenceMenu(controllerOf([session('me'), session('a')], overrides));
    expect(node.dataset['state']).toBe('offline');
    expect(node.textContent).toContain('离线时无法显示在线成员');
    expect(node.textContent).not.toContain('人在线');
    expect(rows(node)).toHaveLength(0);
  });
  it('文案经词条表翻译，分支名是用户数据、原样代入', () => {
    useTranslation((key, values) => `<${key.replace('collaboration.', '')}>${JSON.stringify(values ?? {})}`);
    const node = presenceMenu(controllerOf([session('me'), session('jia', { branchId: 'task-p' })]));
    expect(node.textContent).toContain('分支P');
    expect(node.textContent).toContain('<在分支「{v0}」上>');
  });
});

describe('顶栏在线入口的挂载', () => {
  function setup() {
    const controller = Object.assign(new EventTarget(), controllerOf([], { snapshot: null }));
    const host = document.createElement('div');
    document.body.append(host);
    const update = (state: Partial<CollaborationController>) => {
      Object.assign(controller, state);
      controller.dispatchEvent(new Event('change'));
    };
    const menu = () => host.querySelector('details')!;
    const summary = () => menu().querySelector('summary')!;
    return { controller, host, update, menu, summary };
  }

  it('快照就绪后显示人数，成员变化时保留展开与焦点，撤权清空快照后隐藏', () => {
    const { controller, host, update, menu, summary } = setup();
    const dispose = mountPresence(host, { controller });
    expect(host.childElementCount).toBe(0);
    update(controllerOf([session('me')]));
    expect(summary().textContent).toContain('1 人在线');
    menu().open = true;
    const focused = summary();
    focused.focus();
    update({});
    expect(summary()).toBe(focused);
    update(controllerOf([session('me'), session('a'), session('a', { sessionId: 'another-tab' })]));
    expect(summary().textContent).toContain('2 人在线');
    expect(menu().open).toBe(true);
    expect(document.activeElement).toBe(summary());
    update({ feedLive: false });
    expect(menu().dataset['state']).toBe('offline');
    expect(rows(menu())).toHaveLength(0);
    update({ snapshot: null });
    expect(host.childElementCount).toBe(0);
    dispose();
    update(controllerOf([session('me')]));
    expect(host.childElementCount).toBe(0);
  });

  it('按住在线人数时有人上线：点击照常到达，松开之后换上新的人数', async () => {
    const { controller, host, update, summary } = setup();
    const dispose = mountPresence(host, { controller });
    update(controllerOf([session('me')]));
    const clicked = vi.fn();
    summary().addEventListener('click', clicked);
    press(summary, '在线人数', () => update(controllerOf([session('me'), session('a')])));
    expect(clicked).toHaveBeenCalledOnce();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(summary().textContent).toContain('2 人在线');
    dispose();
  });

  it('跟随移动端判定与语言，Escape 或点击外部时收起', () => {
    const { controller, host, update, menu, summary } = setup();
    let mobileChanged: () => void = () => undefined;
    let languageChanged: () => void = () => undefined;
    const unsubMobile = vi.fn();
    const unsubLanguage = vi.fn();
    const mobile = {
      value: false,
      subscribe: (listener: () => void) => {
        mobileChanged = listener;
        return unsubMobile;
      }
    };
    let compactLabel = '1 人在线';
    const dispose = mountPresence(host, {
      controller,
      mobile,
      translate: key => (key === 'collaboration.{v0} 人在线' ? compactLabel : key),
      subscribeLanguage: listener => {
        languageChanged = listener;
        return unsubLanguage;
      }
    });
    update(controllerOf([session('me')]));
    mobile.value = true;
    mobileChanged();
    expect(summary().textContent).toBe(compactLabel);
    expect(menu().dataset['compact']).toBe('true');
    compactLabel = '1 online';
    languageChanged();
    expect(summary().textContent).toBe('1 online');
    menu().open = true;
    summary().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu().open).toBe(false);
    expect(document.activeElement).toBe(summary());
    menu().open = true;
    document.body.click();
    expect(menu().open).toBe(false);
    dispose();
    expect(unsubMobile).toHaveBeenCalledOnce();
    expect(unsubLanguage).toHaveBeenCalledOnce();
  });
});
