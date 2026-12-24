import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spaceLoadingPage } from './space-loading.js';

beforeEach(() => {
  const window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
});
afterEach(() => vi.unstubAllGlobals());

const part = (node: HTMLElement, testid: string) => node.querySelector<HTMLElement>(`[data-testid="${testid}"]`);

describe('首次载入的进度页（ADMIN-US-239 步骤一）', () => {
  it('进行中：写明已载入 n / 共 m 个版本与进度条，不给重试；总数未知时只写已载入的版本数', () => {
    const page = spaceLoadingPage(() => undefined);
    page.show({ state: 'running', loaded: 0, total: null, reason: null });
    const { node } = page;
    expect(node.dataset['testid']).toBe('space-loading');
    expect(node.dataset['state']).toBe('running');
    expect(node.dataset['loaded']).toBe('0');
    expect(node.hasAttribute('data-total')).toBe(false);
    expect(node.textContent).toContain('正在载入工作台…');
    expect(node.textContent).toContain('载入完成之前不显示记录');
    expect(part(node, 'space-loading-progress')?.textContent).toBe('已载入 0 个版本');
    page.show({ state: 'running', loaded: 100, total: 251, reason: null });
    expect(node.dataset['loaded']).toBe('100');
    expect(node.dataset['total']).toBe('251');
    expect(part(node, 'space-loading-progress')?.textContent).toBe('已载入 100 / 共 251 个版本');
    const bar = node.querySelector('progress')!;
    expect([bar.value, bar.max]).toEqual([100, 251]);
    expect(part(node, 'space-loading-retry')?.hidden).toBe(true);
    expect(part(node, 'space-loading-reason')?.textContent).toBe('');
  });

  it('进度在读屏的状态区里播报；重绘之间元素不变（Tab 到「重试」之后焦点不丢）', () => {
    const page = spaceLoadingPage(() => undefined);
    page.show({ state: 'running', loaded: 1, total: 3, reason: null });
    const progress = part(page.node, 'space-loading-progress')!;
    expect(progress.closest('[role="status"]')).not.toBeNull();
    page.show({ state: 'paused', loaded: 2, total: 3, reason: '网络已断开' });
    expect(part(page.node, 'space-loading-progress')).toBe(progress);
    const retry = part(page.node, 'space-loading-retry')!;
    page.show({ state: 'paused', loaded: 2, total: 3, reason: '网络已断开' });
    expect(part(page.node, 'space-loading-retry')).toBe(retry);
  });

  it('已暂停：写明载入已暂停、原因与下一步（恢复联网后点重试，从已载入的版本继续），点「重试」续传', () => {
    let retried = 0;
    const page = spaceLoadingPage(() => retried++);
    page.show({ state: 'paused', loaded: 100, total: 251, reason: '网络已断开' });
    const { node } = page;
    expect(node.dataset['state']).toBe('paused');
    expect(node.textContent).toContain('载入已暂停');
    expect(part(node, 'space-loading-reason')?.textContent).toBe('网络已断开');
    expect(node.textContent).toContain('恢复联网后点「重试」，从已载入的版本继续');
    expect(part(node, 'space-loading-progress')?.textContent).toBe('已载入 100 / 共 251 个版本');
    const retry = part(node, 'space-loading-retry') as HTMLButtonElement;
    expect(retry.hidden).toBe(false);
    expect(retry.tagName).toBe('BUTTON');
    retry.click();
    expect(retried).toBe(1);
  });

  it('失败（例如本机存储写不下）：写明载入没有完成与原因，给出重试；不写恢复联网', () => {
    const page = spaceLoadingPage(() => undefined);
    const reason = '此设备的存储空间不足，载入停在这里：释放此设备的存储空间后点「重试」，从已载入的版本继续';
    page.show({ state: 'failed', loaded: 100, total: 251, reason });
    const { node } = page;
    expect(node.dataset['state']).toBe('failed');
    expect(node.textContent).toContain('载入没有完成');
    expect(part(node, 'space-loading-reason')?.textContent).toBe(reason);
    expect(node.textContent).not.toContain('恢复联网后');
    expect(part(node, 'space-loading-retry')?.hidden).toBe(false);
    page.show({ state: 'running', loaded: 100, total: 251, reason: null });
    expect(part(node, 'space-loading-retry')?.hidden).toBe(true);
    expect(node.textContent).not.toContain('载入没有完成');
  });
});
