import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollaborationError } from '../model.js';
import type { ReloadCheck, ReloadOutcome, ReloadStage, ReloadStepName } from './local-copy-reload.js';
import { mirrorMoveConfirm, mirrorMoveName, openReloadDialog } from './repair-dialog.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
});
afterEach(() => vi.unstubAllGlobals());

const host = (nodes: readonly HTMLElement[]) => {
  const root = document.createElement('div');
  root.append(...nodes);
  return root;
};

describe('轻修复「搬到新分支」的确认（ADMIN-US-236 AC#2）', () => {
  it('新分支的名称是「找回」加按界面语言写的日期与时间', () => {
    document.documentElement.lang = 'zh-CN';
    const at = new Date(2026, 11, 3, 10, 5).getTime();
    const name = mirrorMoveName(at);
    expect(name.startsWith('找回 ')).toBe(true);
    expect(name).toContain('2026');
    expect(name).toContain('10:05');
  });

  it('写明搬几条、搬到哪条新分支、搬完回到原来的位置、全程在此设备上完成；返回与确认搬走各调各的', async () => {
    const cancel = vi.fn(async () => undefined);
    const accept = vi.fn(async () => undefined);
    const root = host(
      mirrorMoveConfirm({ count: 2, name: '找回 2026年12月3日 10:05', unsaved: false, cancel, accept })
    );
    const text = root.querySelector('[data-testid="mirror-move-confirm"]')!.textContent;
    expect(text).toContain('2 条修改');
    expect(text).toContain('「找回 2026年12月3日 10:05」');
    expect(text).toContain('搬完回到原来的位置');
    expect(text).toContain('不需要联网');
    expect(root.querySelector('[data-testid="mirror-move-unsaved"]')).toBeNull();
    root.querySelector<HTMLElement>('[data-testid="mirror-move-cancel"]')!.click();
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(accept).not.toHaveBeenCalled();
    root.querySelector<HTMLElement>('[data-testid="mirror-move-accept"]')!.click();
    await vi.waitFor(() => expect(accept).toHaveBeenCalledOnce());
  });

  it('本页有未保存的输入：确认里写明这些输入将被放弃、不能恢复', () => {
    const noop = async () => undefined;
    const root = host(mirrorMoveConfirm({ count: 1, name: '找回', unsaved: true, cancel: noop, accept: noop }));
    expect(root.querySelector('[data-testid="mirror-move-unsaved"]')!.textContent).toBe(
      '表单里未保存的输入将被放弃，不能恢复'
    );
  });
});

/** 一条核对条目。 */
const check = (state: ReloadCheck['state'], name = '办公'): ReloadCheck => ({
  key: `k-${name}`,
  branch: '分支甲',
  entity: 'AssetCategory',
  recordId: name,
  name,
  operation: 'update',
  state,
  fields: ['description'],
  before: { description: '旧说明' },
  after: { description: '我的说明' },
  current: { description: '别人改的' }
});
/** 重修复流程的替身：prepare 依次交回给定的停留点。 */
function driver(...stages: ReloadStage[]) {
  const queue = [...stages];
  return {
    prepare: vi.fn(async (step?: (name: ReloadStepName) => void) => {
      step?.('export');
      step?.('precheck');
      return queue.shift()!;
    }),
    run: vi.fn(
      async (step?: (name: ReloadStepName) => void, progress?: (loaded: number, total: number | null) => void) => {
        step?.('reload');
        progress?.(3, 7);
        step?.('restore');
        return { kind: 'done', checks: [check('restored')] } as ReloadOutcome;
      }
    ),
    release: vi.fn(async () => undefined),
    abandon: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    acknowledge: vi.fn(async () => ({ kind: 'done', checks: [check('needs-review')] }) as ReloadOutcome)
  };
}
const dialogNode = () => document.querySelector<HTMLElement>('[data-testid="repair-dialog"]');
const byTestid = (testid: string) => dialogNode()?.querySelector<HTMLElement>(`[data-testid="${testid}"]`) ?? null;
const ready: ReloadStage = { kind: 'ready', others: 1, records: 5, branches: ['分支甲', '分支乙'] };

describe('重修复的修复对话框（ADMIN-US-236 步骤二）', () => {
  it('预检通过：确认框写明将保留几项修改与涉及的分支、另有几个标签页开着、不会保留最近活动；开始后显示进度，完成时核对清单逐条标「已放回」（AC#4、AC#8、AC#11）', async () => {
    const reload = driver(ready);
    void openReloadDialog({ reload, resume: false, schema: () => undefined });
    await vi.waitFor(() => expect(byTestid('repair-start')).not.toBeNull());
    expect(byTestid('repair-confirm-kept')!.textContent).toBe('将保留 5 项未推送的修改，涉及分支：分支甲、分支乙');
    expect(byTestid('repair-confirm-tabs')!.textContent).toContain('另有 1 个标签页开着此工作台');
    expect(byTestid('repair-confirm-tabs')!.textContent).toContain('完成后不刷新即恢复');
    expect(byTestid('repair-confirm-lost')!.textContent).toContain('最近活动');
    byTestid('repair-start')!.click();
    await vi.waitFor(() => expect(byTestid('repair-done')).not.toBeNull());
    expect(reload.run).toHaveBeenCalledOnce();
    expect(byTestid('repair-step')!.dataset['step']).toBe('finish');
    const rows = dialogNode()!.querySelectorAll<HTMLElement>('[data-testid="repair-check-row"]');
    expect([...rows].map(row => row.dataset['state'])).toEqual(['restored']);
    expect(rows[0]!.textContent).toContain('已放回');
    byTestid('repair-close')!.click();
    expect(dialogNode()).toBeNull();
  });

  it('预检没过：写明原因（另一个标签页有未保存的输入）与本机副本没有被移除；再试一次通过后才出确认框（AC#8）', async () => {
    const reload = driver(
      {
        kind: 'blocked',
        reason: '标签页「{v0}」有未保存的输入：先在那里保存或取消，再重新载入',
        values: { v0: '/workbench/x' },
        records: 5
      },
      ready
    );
    void openReloadDialog({ reload, resume: false, schema: () => undefined });
    await vi.waitFor(() => expect(byTestid('repair-blocked')).not.toBeNull());
    expect(byTestid('repair-blocked')!.textContent).toBe(
      '标签页「/workbench/x」有未保存的输入：先在那里保存或取消，再重新载入'
    );
    expect(dialogNode()!.textContent).toContain('本机副本没有被移除');
    expect(byTestid('repair-start')).toBeNull();
    byTestid('repair-precheck-retry')!.click();
    await vi.waitFor(() => expect(byTestid('repair-start')).not.toBeNull());
    expect(reload.run).not.toHaveBeenCalled();
  });

  it('读不出的分支：逐条确认放弃之后才继续；取消不做任何改动（AC#7）', async () => {
    const reload = driver({ kind: 'unreadable', branches: [{ taskId: 't9', name: '损坏的分支' }], records: 2 }, ready);
    void openReloadDialog({ reload, resume: false, schema: () => undefined });
    await vi.waitFor(() => expect(byTestid('repair-unreadable-confirm')).not.toBeNull());
    expect(dialogNode()!.textContent).toContain('读不出分支「损坏的分支」上未推送的修改，这些修改将无法保留');
    expect(byTestid('repair-unreadable-confirm')!.dataset['branchId']).toBe('t9');
    byTestid('repair-unreadable-confirm')!.click();
    await vi.waitFor(() => expect(byTestid('repair-start')).not.toBeNull());
    expect(reload.release).toHaveBeenCalledWith('t9');
    byTestid('repair-cancel')!.click();
    await vi.waitFor(() => expect(dialogNode()).toBeNull());
    expect(reload.cancel).toHaveBeenCalledOnce();
    expect(reload.run).not.toHaveBeenCalled();
  });

  it('没有编辑权：写明放不回原分支与两条出路；放弃要二次确认，确认后才继续（AC#10）', async () => {
    const reload = driver({ kind: 'forbidden', records: 2 }, ready);
    void openReloadDialog({ reload, resume: false, schema: () => undefined });
    await vi.waitFor(() => expect(byTestid('repair-forbidden')).not.toBeNull());
    expect(byTestid('repair-forbidden')!.textContent).toContain('这 2 项修改放不回原分支');
    expect(byTestid('repair-cancel')).not.toBeNull();
    byTestid('repair-abandon-continue')!.click();
    await vi.waitFor(() => expect(byTestid('repair-abandon-confirm')).not.toBeNull());
    expect(reload.abandon).not.toHaveBeenCalled();
    byTestid('repair-abandon-confirm')!.click();
    await vi.waitFor(() => expect(byTestid('repair-start')).not.toBeNull());
    expect(reload.abandon).toHaveBeenCalledOnce();
  });

  it('需核对：并排列出导出的改前、改后与当前值，写明到实体页手动改；逐条点「我已核对」之后才完成，完成前不能关闭（AC#5）', async () => {
    const reload = driver(ready);
    reload.run.mockResolvedValueOnce({ kind: 'review', checks: [check('restored', '仓储'), check('needs-review')] });
    void openReloadDialog({ reload, resume: false, schema: () => undefined });
    await vi.waitFor(() => expect(byTestid('repair-start')).not.toBeNull());
    byTestid('repair-start')!.click();
    await vi.waitFor(() => expect(byTestid('repair-check-ack')).not.toBeNull());
    const review = dialogNode()!.querySelector<HTMLElement>(
      '[data-testid="repair-check-row"][data-state="needs-review"]'
    )!;
    expect(review.textContent).toContain('需核对');
    expect(review.textContent).toContain('旧说明');
    expect(review.textContent).toContain('我的说明');
    expect(review.textContent).toContain('别人改的');
    expect(review.textContent).toContain('到实体页手动改');
    expect((byTestid('repair-close') as HTMLButtonElement).disabled).toBe(true);
    byTestid('repair-check-ack')!.click();
    await vi.waitFor(() => expect(byTestid('repair-done')).not.toBeNull());
    expect(reload.acknowledge).toHaveBeenCalledWith('k-办公');
    expect(byTestid('repair-check-ack')).toBeNull();
  });

  it('继续中断的修复：跳过导出与预检直接执行；失败时写明原因，可以再继续（AC#6）', async () => {
    const reload = driver();
    reload.run.mockRejectedValueOnce(new CollaborationError('network', '网络中断：请求没有送到，联网后可以重试'));
    void openReloadDialog({ reload, resume: true, schema: () => undefined });
    await vi.waitFor(() => expect(byTestid('repair-failure')).not.toBeNull());
    expect(reload.prepare).not.toHaveBeenCalled();
    expect(byTestid('repair-failure')!.textContent).toBe('网络中断：请求没有送到，联网后可以重试');
    byTestid('repair-resume')!.click();
    await vi.waitFor(() => expect(byTestid('repair-done')).not.toBeNull());
    expect(reload.run).toHaveBeenCalledTimes(2);
  });
});
