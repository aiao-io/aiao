/**
 * 重绘之后还焦点，真实浏览器里的复选框与开关（ui-sdk 的自定义元素）。
 *
 * ui-sdk 在元素插入文档之后才异步绑定它、写上 `tabindex`；重绘是同步的「换掉旧控件、马上把焦点还给新控件」。happy-dom 里没有
 * `tabindex` 的自定义元素也能聚焦，测不出这一段，所以放在浏览器里跑。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { Permission } from '../model.js';
import { roleOf } from '../roles.js';
import { spaceFeatureState } from '../space-features.js';
import { checkControl, focusKeyIn, refocus, type CheckControl } from './elements.js';
import { mountMyChanges, type MyChangesController, type MyChangesWorkbench } from './my-changes.js';
import { assetEntities, manifestOf } from './team-entities.testing.js';
import { MemoryTeamDatabase } from './team.testing.js';
import './ui-sdk-elements.js';

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
});

/** ui-sdk 绑定好这个控件：绑定之后才有 `role`。 */
const bound = (control: Element) => vi.waitFor(() => expect(control.hasAttribute('role')).toBe(true));

describe.each(['checkbox', 'switch'] as const)('重绘换掉有焦点的控件：%s', kind => {
  /** 前后各有一个原生按钮的一行；`draw()` 照各页面的重绘换上新控件。 */
  function row(disabled = false) {
    const root = document.createElement('div');
    const before = Object.assign(document.createElement('button'), { textContent: '前' });
    const after = Object.assign(document.createElement('button'), { textContent: '后' });
    const slot = document.createElement('span');
    root.append(before, slot, after);
    document.body.append(root);
    const draw = (): CheckControl => {
      const control = checkControl(false, kind);
      control.disabled = disabled;
      control.dataset['focusKey'] = 'check';
      slot.replaceChildren(control);
      return control;
    };
    return { root, before, after, draw };
  }

  it('焦点当场还给新控件，绑定之后仍在；再按 Shift+Tab 到前一个控件', async () => {
    const { root, before, draw } = row();
    const old = draw();
    await bound(old);
    old.focus();
    expect(document.activeElement).toBe(old);

    const key = focusKeyIn(root);
    const fresh = draw();
    refocus(root, key, { preventScroll: true });
    expect(document.activeElement).toBe(fresh);

    await bound(fresh);
    expect(document.activeElement).toBe(fresh);
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    expect(document.activeElement).toBe(before);
  });

  it('同一刻连着重绘两次，焦点仍还给最后的新控件', async () => {
    const { root, draw } = row();
    const old = draw();
    await bound(old);
    old.focus();
    const redraw = () => {
      const key = focusKeyIn(root);
      const control = draw();
      refocus(root, key, { preventScroll: true });
      return control;
    };
    redraw();
    const last = redraw();
    await bound(last);
    expect(document.activeElement).toBe(last);
  });

  it('停用的控件聚焦不到，绑定之后也不在 Tab 顺序里', async () => {
    const { before, after, draw } = row(true);
    const control = draw();
    control.focus();
    expect(document.activeElement).toBe(document.body);
    await bound(control);
    expect([control.getAttribute('aria-disabled'), control.hasAttribute('tabindex')]).toEqual(['true', false]);
    before.focus();
    await userEvent.keyboard('{Tab}');
    expect(document.activeElement).toBe(after);
  });
});

describe('「我的修改」窄屏的筛选栏', () => {
  /** 挂上真实的页面：清单里一条新增的分类；`redraw()` 是内核的一次通知。 */
  async function narrowPage() {
    const permissions: readonly Permission[] = ['read', 'edit'];
    const listeners = new Set<() => void>();
    const workbench = {
      state: {
        space: { teamId: 't1', appId: 'assets', name: '工作台' },
        branch: { id: 'task-1', name: '窄屏', state: 'pushed', unpushed: 1, behind: 0 },
        online: true,
        session: 'active',
        running: null,
        round: 0,
        pushable: 1,
        pushableByEntity: {},
        pullable: 0,
        checkedAt: null,
        attention: [],
        action: 'push',
        pushDisabledReason: null,
        pullDisabledReason: null,
        mainAction: null,
        quotaNearLimit: []
      },
      access: {
        space: null,
        status: 'known',
        permissions,
        role: roleOf(permissions),
        can: (permission: Permission) => permissions.includes(permission),
        feature: (key: Parameters<typeof spaceFeatureState>[0]) =>
          spaceFeatureState(key, { status: 'known', permissions })
      },
      persisted: null,
      stale: null,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }
    } as unknown as MyChangesWorkbench;
    const database = new MemoryTeamDatabase({ userId: 'u1', teamId: 't1', appId: 'assets' });
    database.branches.get('main')!.entries.push({
      unitId: crypto.randomUUID(),
      transactionId: null,
      namespace: 'assets',
      entity: 'AssetCategory',
      entityId: 'c1',
      operation: 'insert',
      origin: 'local',
      patch: { name: '甲' },
      inversePatch: null
    } as never);
    const schema = manifestOf(assetEntities);
    const controller = Object.assign(new EventTarget(), {
      online: true,
      user: { id: 'u1', email: 'u1@example.com' },
      workspace: { teamId: 't1', appId: 'assets', name: '工作台' },
      task: { context: { taskId: 'task-1' }, remoteHead: 'remote-head', unpushed: 0, saved: 1 },
      snapshot: { head: 'main-head', tasks: [{ id: 'task-1', head: 'remote-head' }], members: [] },
      spaceLoading: false,
      schema: () => schema,
      teamDatabase: () => database,
      localMainHead: () => 'main-head',
      uploadExpired: () => false,
      pendingRequests: () => []
    }) as unknown as MyChangesController;
    const host = document.createElement('div');
    document.body.append(host);
    disposers.push(
      mountMyChanges(host, {
        workbench,
        controller,
        perform: async work => void (await work()),
        navigate: () => undefined,
        mobile: { value: true, subscribe: () => () => undefined }
      })
    );
    const q = (testid: string) => host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
    await vi.waitFor(() => expect(q('my-changes-hide-same')).not.toBeNull());
    return {
      q,
      redraw: () => {
        for (const listener of [...listeners]) listener();
      }
    };
  }

  it('焦点停在「隐藏相同项」上时重绘：焦点还在开关上，再按 Shift+Tab 到「放弃修改」', async () => {
    const { q, redraw } = await narrowPage();
    const old = q('my-changes-hide-same')!;
    await bound(old);
    q('my-changes-view-mode')!.focus();
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    expect(document.activeElement).toBe(old);

    redraw();
    expect(q('my-changes-hide-same')).not.toBe(old);
    expect(document.activeElement).toBe(q('my-changes-hide-same'));

    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    expect(document.activeElement).toBe(q('my-changes-discard'));
  });
});
