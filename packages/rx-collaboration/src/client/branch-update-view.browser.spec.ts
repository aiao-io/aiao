/**
 * 「更新前的历史」在真实浏览器里的点击：展开一行的 `toggle` 比松开之后的补画晚到，happy-dom 没有这个先后。
 */
import { afterEach, expect, it, vi } from 'vitest';
import type { CommitSummary } from '../model.js';
import './app-styles.testing.css';
import { priorHistoryDialog, type PriorHistorySource } from './branch-update-view.js';
import { closeModals } from './elements.js';
import { holdMouse } from './real-mouse.testing.js';
import './ui-sdk-elements.js';

afterEach(closeModals);

const commit = (id: string, message: string): CommitSummary => ({
  id,
  parentIds: [],
  kind: 'normal',
  authorId: 'u1',
  message,
  createdAt: '2026-11-18T00:00:00.000Z'
});

/** 打开一条有两个版本的原分支；`refresh()` 是控制器来了一次变化。 */
function open() {
  const commits = [commit('a2', '调整报价'), commit('a1', '新增分类')];
  const source = Object.assign(new EventTarget(), {
    snapshot: {
      members: [{ id: 'u1', email: 'u1@example.test' }],
      tasks: [{ id: 't1', name: '调价', succeededFrom: null, succeededBy: 't2' }]
    },
    user: null,
    online: true,
    commitHistory: () => ({ commits, hasEarlier: false }),
    versionFacts: () => new Map(),
    commitContent: () => undefined,
    schema: () => undefined
  }) as unknown as PriorHistorySource & EventTarget;
  priorHistoryDialog(source, 't1');
  const details = () =>
    document.querySelector<HTMLDetailsElement>('[data-testid="history-row"][data-version-id="a2"] details')!;
  return { details, refresh: () => source.dispatchEvent(new Event('change')) };
}

it('按住一个版本、刷新、松开：这一行展开；再这样按一次就收起', async () => {
  const { details, refresh } = open();
  for (const expanded of [true, false]) {
    const before = details();
    const mouse = await holdMouse(before.querySelector('summary')!);
    refresh();
    await mouse.release();
    // 等松开之后的补画换上新的一行，再等迟到的 toggle 也派发完
    await vi.waitFor(() => expect(details()).not.toBe(before));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(details().open).toBe(expanded);
  }
});
