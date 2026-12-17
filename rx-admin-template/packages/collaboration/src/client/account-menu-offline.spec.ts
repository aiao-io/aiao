import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Identity } from '../model.js';
import { mountAccount } from './account-menu.js';
import type { AuthSession } from './session.js';
import { ShellLocationSignal } from './shell-location.js';
import { memoryStorage } from './team.testing.js';

// 对话框的代码加载失败（离线且还没进离线缓存）
vi.mock('./device-data.js', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

beforeEach(() => {
  const window = new Window();
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('Node', window.Node);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

class FakeSession extends EventTarget {
  user: Identity | null = { id: 'alice', email: 'alice@example.test', verified: true };
  online = false;
  logout = vi.fn(async () => undefined);
}

describe('「此设备上的数据」的代码加载失败（ADMIN-US-234 AC#6）', () => {
  it('不静默：菜单重新展开并写明没有打开、联网后再试，不出现浏览器的原始消息', async () => {
    const host = document.createElement('span');
    document.body.append(host);
    const dispose = mountAccount(host, {
      session: new FakeSession() as unknown as AuthSession,
      location: new ShellLocationSignal(),
      navigate: vi.fn(),
      currentUrl: () => '/',
      storage: { ledger: memoryStorage(), intents: memoryStorage() },
      deviceData: { teamDatabase: async () => (() => undefined) as never }
    });
    const details = () => host.querySelector<HTMLDetailsElement>('details[data-testid="account-menu"]')!;
    details().open = true;
    host.querySelector<HTMLButtonElement>('[data-testid="account-device-data"]')!.click();
    await vi.waitFor(() => expect(details().textContent).toContain('「此设备上的数据」没有打开：联网后再试'));
    expect(details().open).toBe(true);
    expect(details().textContent).not.toContain('Failed to fetch');
    expect(document.querySelector('[data-testid="device-data"]')).toBeNull();
    dispose();
  });
});
