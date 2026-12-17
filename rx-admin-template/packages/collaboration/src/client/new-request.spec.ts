import { describe, expect, it, vi } from 'vitest';
import { CollaborationError, type PullRequest, type Task } from '../model.js';
import type { CollaborationController } from './controller.js';
import { newRequest, newRequestBlocks, newRequestFacts, newRequestOf, type NewRequestFacts } from './new-request.js';
import type { SubmitAnswer, SubmitDialogInput } from './submit-dialog.js';

const task = (patch: Partial<Task> = {}): Task =>
  ({
    id: 't1',
    name: '调价',
    ownerId: 'me',
    base: 'base',
    head: 'head',
    originTaskId: null,
    archivedAt: null,
    deletedAt: null,
    succeededBy: null,
    ...patch
  }) as Task;
const pr = (status: PullRequest['status'], id = `pr-${status}`): Pick<PullRequest, 'id' | 'taskId' | 'status'> => ({
  id,
  taskId: 't1',
  status
});
const facts = (patch: Partial<NewRequestFacts> = {}): NewRequestFacts => ({
  protection: 'review',
  allowed: true,
  userId: 'me',
  online: true,
  prs: [],
  ...patch
});

describe('一条分支的「新建变更请求」（D-33，与主动作同一张判定表）', () => {
  it('我的已推送分支、没有进行中的变更请求：送审；主干保护为无需审核时是请求合并', () => {
    expect(newRequestOf(task(), facts())).toEqual({ mode: 'submit', draftId: null, blocked: null });
    expect(newRequestOf(task(), facts({ protection: 'none' }))).toEqual({
      mode: 'request-merge',
      draftId: null,
      blocked: null
    });
    expect(newRequestOf(task(), facts({ protection: 'staged' }))?.mode).toBe('submit');
  });

  it('上一条已撤回或已关闭：照样可以新建；升级前未送审的那一条：原地送审它', () => {
    expect(newRequestOf(task(), facts({ prs: [pr('closed')] }))).toEqual({
      mode: 'submit',
      draftId: null,
      blocked: null
    });
    expect(newRequestOf(task(), facts({ prs: [pr('draft', 'old')] }))).toEqual({
      mode: 'submit',
      draftId: 'old',
      blocked: null
    });
  });

  it('不是所有者、没有这项权限、已归档、已删除、已被接替、已合并、有审核中的变更请求时都没有', () => {
    expect(newRequestOf(task({ ownerId: 'other' }), facts())).toBeNull();
    expect(newRequestOf(task(), facts({ allowed: false }))).toBeNull();
    expect(newRequestOf(task({ archivedAt: 1 }), facts())).toBeNull();
    expect(newRequestOf(task({ deletedAt: 1 }), facts())).toBeNull();
    expect(newRequestOf(task({ succeededBy: 't2' }), facts())).toBeNull();
    expect(newRequestOf(task(), facts({ prs: [pr('merged')] }))).toBeNull();
    expect(newRequestOf(task(), facts({ prs: [pr('review')] }))).toBeNull();
  });

  it('没有推送过版本时停用并写明先推送；离线时停用并写明要联网', () => {
    expect(newRequestOf(task({ head: 'base' }), facts())?.blocked).toBe(newRequestBlocks.empty);
    expect(newRequestOf(task(), facts({ online: false }))?.blocked).toBe(newRequestBlocks.offline);
  });

  it('现场取自控制器：主干保护、功能权限表、我、联网与团队页里的变更请求；还没有团队页时为 null', () => {
    const controller = {
      snapshot: { policy: { stages: [] }, prs: [pr('closed')] },
      user: { id: 'me' },
      online: false,
      feature: (key: string) => ({ state: key === 'create-change-request' ? 'available' : 'hidden' })
    } as unknown as CollaborationController;
    expect(newRequestFacts(controller)).toEqual({
      protection: 'none',
      allowed: true,
      userId: 'me',
      online: false,
      prs: [pr('closed')]
    });
    expect(newRequestFacts({ ...controller, snapshot: null } as unknown as CollaborationController)).toBeNull();
  });
});

describe('新建变更请求的执行（送审对话框 + 送审命令）', () => {
  function setup(options: { prs?: PullRequest[]; stages?: unknown[]; head?: string } = {}) {
    const snapshot = {
      policy: { stages: options.stages ?? [{ id: 's', name: '审核', minimum: 1, reviewers: [], after: [] }] },
      prs: options.prs ?? [],
      tasks: [task({ head: options.head ?? 'head' })]
    };
    const controller = {
      snapshot,
      user: { id: 'me' },
      online: true,
      task: null,
      feature: () => ({ state: 'available' }),
      schema: () => undefined,
      run: vi.fn(async () => ({ conflictCount: 0, checkCount: 0 })),
      notify: vi.fn(),
      changed: vi.fn(),
      refresh: vi.fn(async () => undefined),
      failure: vi.fn(async () => undefined),
      pendingRequests: () => []
    } as unknown as CollaborationController & { run: ReturnType<typeof vi.fn> };
    const dialogs: SubmitDialogInput[] = [];
    const answers: (SubmitAnswer | null)[] = [];
    const confirm = vi.fn(async (input: SubmitDialogInput) => {
      dialogs.push(input);
      return answers.shift() ?? null;
    });
    return { controller, dialogs, answers, confirm, snapshot };
  }

  it('对话框预填分支名、写明审核截至云端分支头与未推送项数；确认后以新标识送审，交回送出去的那一条', async () => {
    const { controller, dialogs, answers, confirm } = setup();
    answers.push({ title: '调价 v2', description: '说明' });
    const outcome = await newRequest(controller, 't1', { unpushed: 2, confirm });
    expect(dialogs).toEqual([
      expect.objectContaining({
        mode: 'submit',
        branchName: '调价',
        title: '调价',
        description: '',
        versions: null,
        head: 'head',
        rows: [],
        unpushed: 2,
        notice: null
      })
    ]);
    const [[command]] = (controller.run as ReturnType<typeof vi.fn>).mock.calls as [[Record<string, unknown>]];
    expect(command).toMatchObject({
      type: 'submit',
      taskId: 't1',
      title: '调价 v2',
      description: '说明',
      expectedSource: 'head'
    });
    expect(outcome).toEqual({ kind: 'submitted', prId: command['id'], conflictCount: 0, checkCount: 0 });
  });

  it('无需审核时对话框是请求合并；升级前未送审的那一条：预填它原来的标题与说明，送审的是它', async () => {
    const draft = { id: 'old', taskId: 't1', status: 'draft', title: '旧标题', description: '旧说明' } as PullRequest;
    const { controller, dialogs, answers, confirm } = setup({ prs: [draft], stages: [] });
    answers.push({ title: '旧标题', description: '旧说明' });
    await newRequest(controller, 't1', { confirm });
    expect(dialogs[0]).toMatchObject({ mode: 'request-merge', title: '旧标题', description: '旧说明' });
    expect((controller.run as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatchObject({ id: 'old' });
  });

  it('取消：不发命令；此刻不能新建（已有审核中的那一条）：不打开对话框', async () => {
    const cancelled = setup();
    expect(await newRequest(cancelled.controller, 't1', { confirm: cancelled.confirm })).toEqual({ kind: 'stopped' });
    expect(cancelled.controller.run).not.toHaveBeenCalled();
    const busy = setup({ prs: [{ id: 'live', taskId: 't1', status: 'review' } as PullRequest] });
    expect(await newRequest(busy.controller, 't1', { confirm: busy.confirm })).toEqual({ kind: 'stopped' });
    expect(busy.confirm).not.toHaveBeenCalled();
  });

  it('分支在确认之前有了新的版本（stale）：重读之后再确认一次，对话框写明原因与新的截至版本', async () => {
    const { controller, dialogs, answers, confirm, snapshot } = setup();
    const run = controller.run as ReturnType<typeof vi.fn>;
    run.mockRejectedValueOnce(new CollaborationError('stale', '分支有新的版本'));
    (controller.refresh as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      snapshot.tasks = [task({ head: 'head-2' })];
    });
    answers.push({ title: '调价', description: '' }, { title: '调价', description: '' });
    const outcome = await newRequest(controller, 't1', { confirm });
    expect(dialogs).toHaveLength(2);
    expect(dialogs[1]).toMatchObject({ head: 'head-2', notice: expect.stringContaining('新的版本') });
    expect(run.mock.calls[1]?.[0]).toMatchObject({ expectedSource: 'head-2' });
    expect(outcome.kind).toBe('submitted');
  });
});
