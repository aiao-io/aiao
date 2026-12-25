import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collaborationEnglish } from '../messages.js';
import {
  appSchemaVersion,
  schemaDirection,
  schemaNotice,
  schemaReloadPrompt,
  SchemaTabs,
  supersededNotice,
  type SchemaTabChannel
} from './schema-gate.js';
import { testPointsKey } from './test-points.js';
import { useTranslation } from './translate.js';

beforeEach(() => {
  vi.stubGlobal('document', new Window().document);
});
afterEach(() => {
  useTranslation(undefined);
  vi.unstubAllGlobals();
});

/** 同一浏览器里的一组标签页通道：一页发出的消息只交给其余各页（与 BroadcastChannel 相同）。 */
function tabHub() {
  const members = new Set<{ listeners: Set<(event: MessageEvent) => void> }>();
  return (): SchemaTabChannel => {
    const self = { listeners: new Set<(event: MessageEvent) => void>() };
    members.add(self);
    return {
      postMessage: data => {
        for (const other of members)
          if (other !== self) for (const listener of other.listeners) listener({ data } as MessageEvent);
      },
      addEventListener: (_type, listener) => void self.listeners.add(listener),
      removeEventListener: (_type, listener) => void self.listeners.delete(listener),
      close: () => void members.delete(self)
    };
  };
}

describe('应用与工作台的数据模式比对（ADMIN-US-246 AC#6、AC#7）', () => {
  it('内置编号大于工作台为应用较新、小于为应用较旧；相等或任一边未知时不判定', () => {
    expect(schemaDirection(3, 2)).toBe('app-newer');
    expect(schemaDirection(2, 3)).toBe('app-older');
    expect(schemaDirection(2, 2)).toBe('ok');
    expect(schemaDirection(null, 2)).toBe('ok');
    expect(schemaDirection(2, null)).toBe('ok');
  });

  it('常驻说明条：方向一致时没有；应用较新写明只能浏览、自动恢复与修改保留，应用较旧写明刷新后可以拉取；testid 与方向供用例定位', () => {
    expect(schemaNotice('ok')).toBeNull();
    const newer = schemaNotice('app-newer')!;
    expect(newer.dataset['testid']).toBe('workbench-schema-notice');
    expect(newer.dataset['direction']).toBe('app-newer');
    expect(newer.getAttribute('role')).toBe('status');
    expect(newer.textContent).toContain('暂时只能浏览');
    expect(newer.textContent).toContain('自动恢复');
    expect(newer.textContent).toContain('未推送的修改会保留');
    const older = schemaNotice('app-older')!;
    expect(older.dataset['direction']).toBe('app-older');
    expect(older.textContent).toContain('刷新页面后可以拉取');
  });

  it('副本已由新版应用打开过：说明条写明只能浏览和推送、修改保留，带「刷新页面」按钮（ADMIN-US-292 AC#8）', () => {
    const reload = vi.fn();
    const notice = supersededNotice(reload);
    expect(notice.dataset['testid']).toBe('workbench-schema-notice');
    expect(notice.dataset['direction']).toBe('app-older');
    expect(notice.dataset['superseded']).toBe('true');
    expect(notice.textContent).toContain('只能浏览和推送');
    expect(notice.textContent).toContain('未推送的修改会保留');
    notice.querySelector<HTMLButtonElement>('[data-testid="schema-reload"]')!.click();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('两条说明与刷新提示都进了词条表：英文界面显示译文', () => {
    useTranslation((key, values) => {
      const text = collaborationEnglish[key.replace(/^collaboration\./, '')];
      if (!text) throw new Error(`missing ${key}`);
      return text.replace(/\{(v\d+)\}/g, (_m, name: string) => values[name] ?? '');
    });
    expect(schemaNotice('app-newer')!.textContent).toMatch(/browse/i);
    expect(schemaNotice('app-older')!.textContent).toMatch(/reload/i);
    const prompt = schemaReloadPrompt(() => undefined);
    expect(prompt.textContent).toMatch(/reload/i);
    expect(supersededNotice(() => undefined).textContent).toMatch(/browse and push/i);
  });

  it('旧标签页的刷新提示：testid 为 schema-reload-prompt，「刷新页面」调用给定的动作', () => {
    const reload = vi.fn();
    const prompt = schemaReloadPrompt(reload);
    expect(prompt.dataset['testid']).toBe('schema-reload-prompt');
    prompt.querySelector<HTMLButtonElement>('[data-testid="schema-reload"]')!.click();
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('标签页之间广播内置编号（ADMIN-US-246 AC#7 的旧标签页）', () => {
  it('旧页先开着、新页后载入：旧页听到更高的编号即提示刷新，新页不提示', () => {
    const channel = tabHub();
    const old = new SchemaTabs(2, channel());
    const heard = vi.fn();
    old.subscribe(heard);
    const fresh = new SchemaTabs(3, channel());
    expect(old.newer).toBe(3);
    expect(heard).toHaveBeenCalledOnce();
    expect(fresh.newer).toBeNull();
  });

  it('新页先开着、旧页后载入：新页回一次自己的编号，后开的旧页同样提示刷新', () => {
    const channel = tabHub();
    const fresh = new SchemaTabs(3, channel());
    const old = new SchemaTabs(2, channel());
    expect(old.newer).toBe(3);
    expect(fresh.newer).toBeNull();
  });

  it('同一编号的标签页互不提示；不是本通道的消息不理会；关闭之后不再收听', () => {
    const channel = tabHub();
    const first = new SchemaTabs(2, channel());
    const second = new SchemaTabs(2, channel());
    expect(first.newer).toBeNull();
    expect(second.newer).toBeNull();
    const raw = channel();
    raw.postMessage({ type: 'other', version: 9 });
    raw.postMessage('hello');
    expect(first.newer).toBeNull();
    first.close();
    new SchemaTabs(5, channel());
    expect(first.newer).toBeNull();
    expect(second.newer).toBe(5);
  });
});

describe('应用内置编号的测试替身（ADMIN-US-246 AC#6、AC#7 的浏览器用例）', () => {
  afterEach(() => Reflect.deleteProperty(globalThis, testPointsKey));

  it('生产页面取应用声明的编号；用例在页面加载之前挂上 app-schema-version 时取它，模拟同一设备上换过一版应用', () => {
    expect(appSchemaVersion(2)).toBe(2);
    Reflect.set(globalThis, testPointsKey, { 'app-schema-version': 1 });
    expect(appSchemaVersion(2)).toBe(1);
    Reflect.set(globalThis, testPointsKey, { 'app-schema-version': 0 });
    expect(appSchemaVersion(2)).toBe(2);
  });
});
