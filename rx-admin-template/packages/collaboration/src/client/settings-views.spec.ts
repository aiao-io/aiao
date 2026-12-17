import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceSummary } from '../model.js';
import { stagesFor } from '../protection.js';
import type { CollaborationController } from './controller.js';
import { protectionView } from './protection-view.js';
import { disposeUiSdkDom, installUiSdkDom } from './ui-sdk-dom.testing.js';

beforeEach(async () => {
  const window = new Window({ url: 'https://app.example/collaboration' });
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
/**
 * 「设置」组各页（ADMIN-US-237 拆成各自的路由）的用例各在自己的 spec 里：成员页 members-view.spec.ts，邀请成员
 * invite-view.spec.ts，邀请记录 invitations-view.spec.ts，主干保护页 protection-view.spec.ts（ADMIN-US-243：原「审批策略」的
 * 用例连同三档、确认框、并发与离线都在那里）。这里只核对设置页按分区登记表组织。
 */
describe('「设置」组的分区页（ADMIN-US-243）', () => {
  it('主干保护页按分区登记表渲染：只渲染登记过的分区，每个分区带分区键与标题、有内容，没有空壳分区', () => {
    const controller = {
      user: { id: 'alice', email: 'alice@example.test', verified: true },
      workspace: { teamId: 'team', appId: 'assets', name: '工作台甲' },
      snapshot: {
        teamId: 'team',
        appId: 'assets',
        members: [],
        policy: { version: 1, stages: stagesFor('review') }
      } as unknown as WorkspaceSummary,
      online: true
    };
    const page = protectionView(
      controller as unknown as CollaborationController,
      async work => {
        await work();
      },
      { navigate: vi.fn() }
    );
    const sections = [...page.querySelectorAll<HTMLElement>('[data-testid="settings-section"]')];
    expect(sections.map(item => item.dataset['section'])).toEqual(['protection']);
    expect(sections.map(item => item.querySelector('h2')?.textContent)).toEqual(['主干保护']);
    expect(sections.map(item => item.lastElementChild?.childElementCount ?? 0).every(count => count > 0)).toBe(true);
  });
});
