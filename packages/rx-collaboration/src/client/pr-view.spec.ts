import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collaborationEnglish } from '../messages.js';
import {
  CollaborationError,
  type Audit,
  type Candidate,
  type CommitContent,
  type Permission,
  type PullRequest,
  type PullRequestDetail,
  type Records,
  type Thread
} from '../model.js';
import { stagesFor } from '../protection.js';
import { assetSchema } from '../schema.testing.js';
import { spaceFeatureState, type SpaceFeatureKey } from '../space-features.js';
import { auditActor, describeAudit, type AuditContext } from './audit-text.js';
import { setBasePath } from './base-path.js';
import type { CollaborationController } from './controller.js';
import type { Perform, SelectControl } from './elements.js';
import { FormDrafts } from './form-drafts.js';
import { useLabels } from './labels.js';
import { PullRequestView, setClipboardWriter } from './pr-view.js';
import { useTranslation } from './translate.js';
import { disposeUiSdkDom, installUiSdkDom, selectOptions } from './ui-sdk-dom.testing.js';
const records = (name: string): Records => ({ c: { entity: 'AssetCategory', fields: { name } } });
/** 任务提交：唯一的父；`root` 是共享分支根（空分支时的共同起点）。 */
const commit = (id: string, parent: string, name: string): CommitContent => ({
  id,
  parentIds: [parent],
  kind: 'normal',
  authorId: 'u1',
  message: id,
  createdAt: '2026-11-18T00:00:00.000Z',
  changes: [],
  records: records(name)
});
const metadata = ({ id, parentIds, kind, authorId, message, createdAt }: CommitContent) => ({
  id,
  parentIds,
  kind,
  authorId,
  message,
  createdAt
});
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));
let window: Window;
beforeEach(async () => {
  window = new Window();
  await installUiSdkDom(window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('Event', window.Event);
  // 送审对话框（ADMIN-US-262）记下打开它之前有焦点的元素
  vi.stubGlobal('HTMLElement', window.HTMLElement);
  // 冲突处理面板（ADMIN-US-255）：选择草稿存在会话存储里，面板放在模态对话框里
  vi.stubGlobal('sessionStorage', window.sessionStorage);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});
const candidateSummary = {
  id: 'cand',
  prId: 'pr',
  base: 'base',
  source: 'source',
  target: 'target',
  schemaVersion: 1,
  policyVersion: 1,
  resolutions: [],
  conflicts: [],
  checks: [],
  actorId: 'u1',
  at: 1,
  overrides: []
};
const thread: Thread = {
  id: 'thread',
  prId: 'pr',
  candidateId: 'cand',
  recordId: 'c',
  field: 'name',
  required: false,
  resolved: false,
  resolvedCandidateId: null,
  revision: 0,
  comments: [{ id: 'comment', authorId: 'u1', body: 'Check the name', deleted: false, revision: 0, at: 1 }]
};
const event: Audit = { id: 'event', actorId: 'u1', action: 'reply', operationId: 'op', at: 1, details: {} };
/** 审计文案登记表的上下文（ADMIN-US-259）：两名成员、一条变更请求与它的分支。 */
const auditContext: AuditContext = {
  members: [
    { id: 'u1', email: 'u1@example.test' },
    { id: 'u2', email: 'u2@example.test' }
  ],
  prs: [{ id: 'pr', title: '调价' }],
  tasks: [{ id: 'task', name: '调价' }]
};

/**
 * 起点、来源、目标对同一字段各改一次，预览里恰有一个字段冲突 c/name。
 * 内容由 `store` 提供：没放进去的就是「尚未加载」，控制器的同步读取此时返回 undefined。
 */
function setup(
  options: {
    candidate?: boolean;
    base?: string | null;
    target?: string | null;
    /** 我在工作台的授权快照里的权限（ADMIN-US-242：入口经功能权限表读它，不读成员列表） */
    permissions?: Permission[];
    /** 变更请求的作者；缺省是我 */
    author?: string;
    /** 审批阶段；缺省没有阶段 */
    stages?: { id: string; name: string; minimum: number; reviewers: string[]; after: string[] }[];
    /** 变更请求的状态；缺省审核中 */
    status?: PullRequest['status'];
    /** 变更请求的说明；缺省为空 */
    description?: string;
    /** 此刻的主干头；缺省就是合并预览记下的目标版本（预览是当前的），给别的值即主干已前进、预览待刷新（ADMIN-US-262） */
    head?: string;
    /** 本机打开着的分支与它的 ↑N（同步工作台内核的 `branch`）；缺省本机没有打开分支 */
    local?: () => { id: string; unpushed: number } | null;
    /** 视图请求重绘（`render`）时拿到重画出的页面；缺省不重绘 */
    redraw?: (root: HTMLElement) => void;
    /** 详情的页签（D-33）；缺省对话 */
    tab?: 'conversation' | 'commits' | 'files';
  } = {}
) {
  const grants = { status: 'known' as const, permissions: options.permissions ?? ['read', 'edit', 'merge', 'comment'] };
  // null 表示空分支：共享分支根
  const base = options.base === undefined ? 'base' : (options.base ?? 'root');
  const target = options.target === undefined ? 'target' : (options.target ?? 'root');
  const failures: unknown[] = [];
  const run = vi.fn().mockResolvedValue({});
  const requested: string[] = [];
  const branches: unknown[] = [];
  const calls: string[] = [];
  const store = {
    // 分页接口按从新到旧返回 PR 来源任务在起点之后的提交
    history: { commits: [metadata(commit('source', 'base', 'Source'))], hasEarlier: false } as
      { commits: ReturnType<typeof metadata>[]; hasEarlier: boolean } | undefined,
    commits: {} as Record<string, CommitContent>,
    candidates: {} as Record<string, Candidate>,
    shared: undefined as Records | undefined,
    threads: {} as Record<string, Audit[]>,
    /** 这条变更请求的生命周期事件（审计按 prId 过滤后），时间正序；缺省没有。 */
    prEvents: [] as Audit[],
    /** 还有更早的生命周期事件没读到。 */
    prEventsEarlier: false,
    /** 「我发起的」「全部」的分页读取结果（ADMIN-US-265）；缺省按团队页里的变更请求算（作者 u1 是我） */
    lists: {} as Partial<Record<'mine' | 'all', { prs: PullRequest[]; earlier: boolean; readAt: number } | null>>,
    detail: {
      prId: 'pr',
      candidates: options.candidate ? { cand: { ...candidateSummary, base, target } } : {},
      reviews: [],
      threads: [thread],
      comparisons: [],
      governance: {
        prId: 'pr',
        blockers: [],
        threads: [],
        requests: [],
        stages: [],
        // 来源分支的当前所有者与两份名单（ADMIN-US-254）：夹具里分支归变更请求作者所有，也只有他推送过版本
        branch: {
          ownerId: options.author ?? 'u1',
          pastOwners: [options.author ?? 'u1'],
          versionAuthors: [options.author ?? 'u1']
        }
      }
    } as PullRequestDetail | undefined
  };
  const open = new Set<string>();
  const reveal = vi.fn();
  const controller = {
    user: { id: 'u1', email: 'u1@example.test', verified: true },
    workspace: { teamId: 'team', appId: 'app', name: '工作台' },
    draft: null,
    task: null,
    online: true,
    run,
    notify: vi.fn(),
    changed: vi.fn(),
    failure: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
    grants: () => grants,
    feature: (key: SpaceFeatureKey) => spaceFeatureState(key, grants),
    commitContent: (id: string) => {
      requested.push(`commit:${id}`);
      return store.commits[id];
    },
    candidateContent: (id: string) => {
      requested.push(`candidate:${id}`);
      return store.candidates[id];
    },
    schema: () => assetSchema,
    sharedRecords: () => {
      requested.push('shared');
      return store.shared;
    },
    threadEvents: (id: string) => {
      requested.push(`thread:${id}`);
      return store.threads[id];
    },
    auditFeed: (filter: { prId: string | null }) => {
      if (filter.prId !== 'pr') return undefined;
      requested.push(`pr-events:${filter.prId}`);
      return { events: store.prEvents, hasEarlier: store.prEventsEarlier, readAt: 1 };
    },
    loadEarlierAuditFeed: vi.fn(async () => {
      calls.push('earlier-pr-events');
    }),
    commitHistory: (branch: unknown) => {
      branches.push(branch);
      return store.history;
    },
    loadEarlierCommits: vi.fn(async (branch: unknown) => {
      calls.push(`earlier-commits:${JSON.stringify(branch)}`);
    }),
    loadEarlierPrs: vi.fn(async () => {
      calls.push('earlier-prs');
    }),
    changeRequestList: (key: 'mine' | 'all') => {
      if (store.lists[key] !== undefined) return store.lists[key];
      const all = [...(controller.snapshot!.prs as PullRequest[])].reverse();
      return { prs: key === 'mine' ? all.filter(item => item.authorId === 'u1') : all, earlier: false, readAt: 1 };
    },
    loadEarlierChangeRequests: vi.fn(async (key: string) => {
      calls.push(`earlier-requests:${key}`);
    }),
    loadPr: vi.fn(async (prId: string) => {
      calls.push(`load-pr:${prId}`);
    }),
    snapshot: {
      head: options.head ?? target,
      root: 'root',
      policy: { version: 1, stages: options.stages ?? [] },
      schemaVersion: 1,
      members: [
        { id: 'u1', email: 'u1@example.test', permissions: ['read', 'edit', 'merge', 'comment'], generation: 1 }
      ],
      tasks: [
        {
          id: 't',
          name: 'Task',
          ownerId: options.author ?? 'u1',
          base,
          head: 'source',
          originTaskId: null,
          archivedAt: null,
          deletedAt: null
        }
      ],
      prs: [
        {
          id: 'pr',
          taskId: 't',
          authorId: options.author ?? 'u1',
          title: 'Rename',
          description: options.description ?? '',
          target: 'shared',
          status: options.status ?? 'review',
          revision: 3,
          candidateId: options.candidate ? 'cand' : null,
          subscribers: [],
          autoMerge: null
        }
      ],
      // 团队页补读的预览摘要（ADMIN-US-262 步骤三）：列表据此显示「预览待刷新」
      previews:
        options.candidate ?
          { cand: { id: 'cand', source: 'source', target, policyVersion: 1, schemaVersion: 1 } }
        : ({} as Record<string, unknown>),
      earlier: { prs: false, tasks: false, notices: false }
    },
    // 候选、审核与讨论是 PR 详情，按 PR 读取（ADMIN-US-219）
    prDetail: (prId: string) => {
      requested.push(`detail:${prId}`);
      return store.detail;
    }
  } as unknown as CollaborationController;
  const perform: Perform = async work => {
    try {
      await work();
    } catch (error) {
      failures.push(error);
    }
  };
  // 清单上的出路（ADMIN-US-263 AC#3）：打开「邀请成员」与「主干保护」页
  const navigate = vi.fn();
  function attached(): HTMLElement {
    const root = view.view();
    document.body.append(root);
    return root;
  }
  const view = new PullRequestView(
    controller,
    perform,
    () => options.redraw?.(attached()),
    {
      isOpen: key => open.has(key),
      reveal
    },
    navigate,
    options.local
  );
  view.selected = 'pr';
  view.tab = options.tab ?? 'conversation';
  const draw = attached;
  const buttons = (root: Element, name: string) =>
    [...root.querySelectorAll('button')].filter(node => node.textContent === name);
  const loadAll = () => {
    store.commits = {
      base: commit('base', 'root', 'Base'),
      source: commit('source', 'base', 'Source'),
      target: commit('target', 'base', 'Target')
    };
    store.shared = records('Target');
    store.candidates = { cand: { ...candidateSummary, base, target, records: records('Final') } };
  };
  return {
    view,
    draw,
    run,
    failures,
    requested,
    branches,
    calls,
    store,
    open,
    reveal,
    buttons,
    loadAll,
    controller,
    navigate,
    snapshot: (controller as unknown as { snapshot: { prs: PullRequest[]; tasks: { id: string; head: string }[] } })
      .snapshot
  };
}
const details = (root: Element, disclosure: string) =>
  [...root.querySelectorAll('details')].find(node => node.dataset['disclosureKey'] === disclosure)!;
/**
 * 英文界面里没翻译的界面文字（与浏览器用例 `expectNoUntranslatedText()` 同一口径）：不在 `data-user-content` 之内的文本与
 * `aria-label`、`title`、`placeholder` 里出现中文字符或全角标点。
 */
function untranslated(root: Element): string[] {
  const han = /\p{Script=Han}|[\u3000-\u303f\uff00-\uffef]/u;
  const texts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const text = node.textContent?.trim();
      if (text && !node.parentElement?.closest('[data-user-content]')) texts.push(text);
      return;
    }
    node.childNodes.forEach(walk);
  };
  walk(root);
  for (const element of root.querySelectorAll('[aria-label], [title], [placeholder]'))
    if (!element.closest('[data-user-content]'))
      for (const name of ['aria-label', 'title', 'placeholder']) {
        const value = element.getAttribute(name);
        if (value) texts.push(value);
      }
  return texts.filter(text => han.test(text));
}
/** 「改动」区块里最终候选的内容区（差异表、记录定位与完整数据）。 */
const content = (root: Element) => root.querySelector<HTMLElement>('[data-candidate]')!;
/** 记录定位的下拉：候选内容到齐之前不出现。 */
const picker = (root: Element) => root.querySelector<SelectControl>('ui-select[data-form-key^="record:"]');
const candidate = (resolutions: unknown[]) => ({
  type: 'candidate',
  prId: 'pr',
  expectedRevision: 3,
  resolutions
});

describe('三方合并预览的冲突处理面板（ADMIN-US-255 步骤二）', () => {
  /** 打开着的冲突处理对话框里某个标识的元素。 */
  const inDialog = <T extends HTMLElement>(testid: string) =>
    document.querySelector<T>(`[data-testid="conflict-dialog"] [data-testid="${testid}"]`);
  const dialogOpen = () => document.querySelector('[data-testid="conflict-dialog"]') !== null;
  function previewWithConflict(options: Parameters<typeof setup>[0] = {}) {
    const value = setup({ candidate: true, tab: 'files', ...options });
    value.loadAll();
    const root = value.draw();
    const open = () => root.querySelector<HTMLButtonElement>('[data-testid="conflict-open"]')!.click();
    const pick = (choice: 'source' | 'target') => {
      const radio = inDialog<HTMLInputElement>(`conflict-use-${choice}`)!;
      radio.checked = true;
      radio.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    };
    return { ...value, root, open, pick };
  }
  const draftOfPr = () =>
    window.sessionStorage.getItem(
      `admin-collaboration-form:conflicts:${JSON.stringify(['u1', 'team', 'app', 'pr:pr'])}`
    );

  it('有冲突时写明几处、给「处理冲突」；面板里每处写明记录标题与字段标签、并排三个值，版本短标识只在技术详情里', () => {
    const { root, open } = previewWithConflict();
    expect(root.querySelector('[data-testid="pr-preview"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="conflict-count"]')?.textContent).toBe('有 1 处冲突');
    expect(root.querySelector('[data-testid="conflict-open"]')?.textContent).toBe('处理冲突');
    expect(root.querySelector('[data-testid="pr-preview"] details')?.textContent).toContain(
      '共同起点 base · 分支 source'
    );
    open();
    expect(dialogOpen()).toBe(true);
    const item = inDialog('conflict-item')!;
    expect(item.dataset['conflictKey']).toBe('c/name');
    expect(item.querySelector('h3')?.textContent).toBe('Source · 分类名');
    expect([...item.querySelectorAll('[data-testid="conflict-values"] dd')].map(node => node.textContent)).toEqual([
      'Base',
      'Source',
      'Target'
    ]);
    // 我是分支所有者：分支一侧写作「我的」
    expect(item.querySelector('[data-side="source"] dt')?.textContent).toBe('我的');
  });

  it('处理完后确认就是按所选重新生成合并预览（当前修订号）；成功后关闭面板、清除草稿', async () => {
    const { run, failures, open, pick } = previewWithConflict();
    open();
    inDialog<HTMLButtonElement>('conflict-confirm')!.click();
    await flush();
    expect(run).not.toHaveBeenCalled();
    pick('source');
    expect(draftOfPr()).not.toBeNull();
    inDialog<HTMLButtonElement>('conflict-confirm')!.click();
    await flush();
    expect(run).toHaveBeenLastCalledWith(candidate([{ key: 'c/name', choice: 'source' }]));
    expect(failures).toEqual([]);
    expect(dialogOpen()).toBe(false);
    expect(draftOfPr()).toBeNull();
  });

  it('确认被以冲突位置已变化拒绝（stale）：面板不关闭，写明主干刚有新版本并重读，不报错；其余失败照常提示', async () => {
    const { run, failures, open, pick, controller } = previewWithConflict();
    run.mockRejectedValueOnce(new CollaborationError('stale', '冲突位置已变化，请刷新预览'));
    open();
    pick('target');
    inDialog<HTMLButtonElement>('conflict-confirm')!.click();
    await flush();
    expect(controller.refresh).toHaveBeenCalledWith(true);
    expect(failures).toEqual([]);
    expect(dialogOpen()).toBe(true);
    expect(inDialog('conflict-notice')?.dataset['reason']).toBe('stale');
    expect(draftOfPr()).not.toBeNull();
    run.mockRejectedValueOnce(new CollaborationError('internal', '服务暂时不可用，请稍后按原请求重试'));
    inDialog<HTMLButtonElement>('conflict-confirm')!.click();
    await flush();
    expect(failures).toEqual([expect.objectContaining({ code: 'internal' })]);
  });

  it('面板开着时重绘把此刻的三方内容交给它：主干变了的那一处清空并写明已变化', () => {
    const value = previewWithConflict();
    value.open();
    value.pick('source');
    expect(inDialog('conflict-item')?.dataset['conflictState']).toBe('resolved');
    value.store.shared = records('Target 2');
    value.snapshot.tasks[0].head = 'source';
    (value.controller as unknown as { snapshot: { head: string } }).snapshot.head = 'target-2';
    value.draw();
    expect(inDialog('conflict-item')?.dataset['conflictState']).toBe('open');
    expect(inDialog('conflict-notice')?.dataset['reason']).toBe('changed');
  });

  it('没有冲突时没有入口（送审、推送与打开即重算自动生成），清除这条变更请求的草稿', () => {
    window.sessionStorage.setItem(
      `admin-collaboration-form:conflicts:${JSON.stringify(['u1', 'team', 'app', 'pr:pr'])}`,
      '{"versions":"v","items":{}}'
    );
    const clean = setup({ candidate: true, tab: 'files' });
    clean.loadAll();
    // 主干没有改到同一字段：三方合并没有冲突
    clean.store.shared = records('Base');
    const root = clean.draw();
    expect(root.querySelector('[data-testid="pr-preview"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="conflict-open"]')).toBeNull();
    for (const retired of ['按所选重新生成合并预览', '生成合并预览并检查'])
      expect(clean.buttons(root, retired), retired).toHaveLength(0);
    expect(draftOfPr()).toBeNull();
  });

  it('只有审核权的成员也看得到冲突（只读）：「查看冲突」打开只读面板，分支一侧写作「分支的」，各处的选择取当前合并预览的，没有任何改值入口', () => {
    const reviewer = previewWithConflict({ permissions: ['read', 'comment', 'review'], author: 'u2' });
    reviewer.snapshot.tasks[0] = {
      ...reviewer.snapshot.tasks[0],
      ownerId: 'u2'
    } as (typeof reviewer.snapshot.tasks)[0];
    reviewer.store.detail!.candidates['cand'] = {
      ...reviewer.store.detail!.candidates['cand'],
      resolutions: [{ key: 'c/name', choice: 'custom', value: 'Mine' }]
    };
    const root = reviewer.draw();
    expect(root.querySelector('[data-testid="pr-preview"]')).toBeNull();
    expect(root.querySelector('[data-testid="pr-preview-readonly"]')).not.toBeNull();
    const open = root.querySelector<HTMLButtonElement>('[data-testid="conflict-open"]')!;
    expect(open.textContent).toBe('查看冲突');
    open.click();
    expect(document.querySelector('[data-testid="conflict-dialog"] h2')?.textContent).toBe('查看冲突');
    expect(inDialog('conflict-choice')?.textContent).toBe('选择：手动填写，取值 Mine');
    expect(inDialog('conflict-readonly-note')).not.toBeNull();
    expect(document.querySelectorAll('[data-testid="conflict-dialog"] input')).toHaveLength(0);
    expect(inDialog('conflict-confirm')).toBeNull();
    expect(document.querySelector('[data-testid="conflict-dialog"] [data-side="source"] dt')?.textContent).toBe(
      '分支的'
    );
  });

  it('有合并权、不是分支所有者：可以处理，分支一侧写作「分支的」', () => {
    const merger = previewWithConflict({ permissions: ['read', 'merge', 'comment'], author: 'u2' });
    merger.snapshot.tasks[0] = { ...merger.snapshot.tasks[0], ownerId: 'u2' } as (typeof merger.snapshot.tasks)[0];
    merger.draw().querySelector<HTMLButtonElement>('[data-testid="conflict-open"]')!.click();
    expect(inDialog('conflict-use-source')?.closest('label')?.textContent).toBe('用分支的');
  });

  it('检查项落在某处冲突的选择上（ADMIN-US-255 AC#7）：出路是重新处理这处冲突，能改值的人可以打开面板并定位到那一处；只读成员没有这个入口', () => {
    const owner = setup({ candidate: true });
    owner.loadAll();
    owner.store.detail!.candidates['cand'] = {
      ...owner.store.detail!.candidates['cand'],
      resolutions: [{ key: 'c/name', choice: 'custom', value: 'Dup' }],
      checks: [{ recordId: 'c', field: 'name', message: '名称必须唯一' }]
    };
    const root = owner.draw();
    const issue = root.querySelector<HTMLElement>('[data-testid="preview-issue"][data-issue="check"]')!;
    expect(issue.textContent).toContain('出路：分支所有者或有合并权的成员重新处理这处冲突，按所选重新生成合并预览');
    const reopen = issue.querySelector<HTMLButtonElement>('[data-testid="diff-check-conflict"]')!;
    expect(reopen.dataset['conflictKey']).toBe('c/name');
    reopen.click();
    expect(inDialog('conflict-item')?.dataset['conflictKey']).toBe('c/name');
    // 定位到那一处：焦点落在它当前的选择（手动填写）上
    expect(document.activeElement).toBe(inDialog('conflict-custom'));
    const reviewer = setup({ candidate: true, permissions: ['read', 'comment', 'review'], author: 'u2' });
    reviewer.loadAll();
    reviewer.store.detail = owner.store.detail;
    expect(reviewer.draw().querySelector('[data-testid="diff-check-conflict"]')).toBeNull();
  });
});

describe('合并预览等内容加载完成再显示', () => {
  it('起点、来源与共享数据都到齐之前只显示占位，三份内容在第一次绘制时就一起发起加载', () => {
    const { draw, store, requested } = setup({ tab: 'files' });
    let root = draw();
    expect(requested).toEqual(expect.arrayContaining(['commit:base', 'commit:source', 'shared']));
    expect(root.querySelector('[data-loading]')).not.toBeNull();
    expect(root.textContent).toContain('正在加载…');
    expect(root.querySelector('[data-testid="conflict-open"]')).toBeNull();
    store.commits['base'] = commit('base', 'root', 'Base');
    store.commits['source'] = commit('source', 'base', 'Source');
    root = draw();
    expect(root.querySelector('[data-testid="conflict-open"]')).toBeNull();
    store.shared = records('Target');
    root = draw();
    expect(root.querySelector('[data-testid="conflict-open"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="conflict-count"]')?.textContent).toBe('有 1 处冲突');
  });
  it('尚无最终候选时，来源提交变化先显示占位，两个提交都加载后才画出差异表', () => {
    const { draw, store } = setup({ tab: 'files' });
    expect(draw().querySelectorAll('table')).toHaveLength(0);
    store.commits['base'] = commit('base', 'root', 'Base');
    store.commits['source'] = commit('source', 'base', 'Source');
    store.shared = records('Target');
    const root = draw();
    expect(root.textContent).toContain('来源版本的改动（尚未形成最终合并预览）');
    expect(root.querySelectorAll('table')).toHaveLength(1);
    expect(root.querySelector('table')?.textContent).toContain('Source');
  });
  it('起点是空分支（没有任何提交）时不请求起点内容，直接按空记录比较', () => {
    const { draw, store, requested } = setup({ base: null, tab: 'files' });
    store.commits['source'] = commit('source', 'root', 'Source');
    const root = draw();
    expect([...new Set(requested.filter(entry => entry.startsWith('commit:')))]).toEqual(['commit:source']);
    expect(root.querySelectorAll('table')).toHaveLength(1);
    expect(root.querySelector('table')?.textContent).toContain('新增');
  });
});

describe('提交历史按展开按需渲染', () => {
  const key = 'source-commit:source';
  /** 打开版本页签（D-33：照 GitHub 的 Commits，打开时才读取版本）。 */
  const expanded = (value: ReturnType<typeof setup>) => {
    value.view.tab = 'commits';
    return value;
  };
  /**
   * 历史里列一个不是分支头的提交 older：页签上的改动数照常读合并预览的内容，只看对 older 的读取才分得清是不是版本历史发起的。
   */
  const older = (value: ReturnType<typeof setup>) => {
    value.store.history = { commits: [metadata(commit('older', 'base', 'Older'))], hasEarlier: false };
    return expanded(value);
  };
  const olderKey = 'source-commit:older';
  const historyReads = (requested: string[]) => requested.filter(entry => entry === 'commit:older');
  it('折叠时只放摘要与父提交，不请求也不渲染记录表', () => {
    const { draw, requested, reveal } = older(setup());
    const root = draw();
    const item = details(root, olderKey);
    // 摘要：提交消息、作者（成员邮箱）与短 ID
    expect(item.dataset['commitId']).toBe('older');
    expect(item.querySelector('summary')?.textContent).toContain('u1@example.test');
    expect(item.querySelector('summary code')?.textContent).toBe('older');
    expect(item.textContent).toContain('父版本：base');
    expect(item.querySelector('table')).toBeNull();
    expect(item.querySelector('[data-loading]')).toBeNull();
    expect(historyReads(requested)).toEqual([]);
    expect(reveal).not.toHaveBeenCalled();
  });
  it('标题逐级往下：变更请求标题是二级，「版本历史」是三级，读屏按标题跳转时不缺一级', () => {
    const root = expanded(setup()).draw();
    const levels = [...root.querySelectorAll('h2, h3, h4')].map(node => [node.tagName, node.textContent]);
    expect(levels[0]?.[0]).toBe('H2');
    expect(levels).toContainEqual(['H3', '版本历史']);
  });
  it('用户首次展开时通知重绘；已经展开或重复触发不会再通知', () => {
    const { draw, reveal } = expanded(setup());
    const item = details(draw(), key);
    item.open = true;
    item.dispatchEvent(new Event('toggle'));
    item.dispatchEvent(new Event('toggle'));
    expect(reveal).toHaveBeenCalledTimes(1);
    const closed = details(draw(), key);
    closed.open = false;
    closed.dispatchEvent(new Event('toggle'));
    expect(reveal).toHaveBeenCalledTimes(1);
  });
  it('恢复为展开的提交立即发起加载并先显示占位，加载后渲染记录表；不为未展开的提交请求内容', () => {
    const { draw, open, requested, store } = older(setup());
    open.add(olderKey);
    let item = details(draw(), olderKey);
    expect(item.querySelector('[data-loading]')).not.toBeNull();
    expect(item.querySelector('table')).toBeNull();
    expect(historyReads(requested)).toEqual(['commit:older']);
    store.commits['older'] = commit('older', 'base', 'Older');
    item = details(draw(), olderKey);
    expect(item.querySelector('[data-loading]')).toBeNull();
    expect(item.querySelector('table')?.textContent).toContain('Older');
    const reveal = vi.fn();
    item.addEventListener('toggle', reveal);
    expect(reveal).not.toHaveBeenCalled();
  });
  it('提交页签按 PR 分页读取来源任务的提交，从新到旧列出', () => {
    const { draw, store, branches } = expanded(setup());
    store.history = {
      commits: [metadata(commit('second', 'source', 'Second')), metadata(commit('source', 'base', 'Source'))],
      hasEarlier: false
    };
    const keys = [...draw().querySelectorAll('details')]
      .map(node => node.dataset['disclosureKey'])
      .filter(key => key?.startsWith('source-commit:'));
    expect(keys).toEqual(['source-commit:second', 'source-commit:source']);
    expect(branches).toContainEqual({ prId: 'pr' });
    expect(branches.every(branch => JSON.stringify(branch) === '{"prId":"pr"}')).toBe(true);
  });
  it('提交还没读到时显示占位，历史候选照常显示', () => {
    const { draw, store } = expanded(setup());
    store.history = undefined;
    const root = draw();
    const panel = root.querySelector('[data-testid="pr-history"]')!;
    expect(panel.querySelector('[data-testid="skeleton"]')).not.toBeNull();
    expect(panel.querySelector('details[data-disclosure-key^="source-commit:"]')).toBeNull();
    expect(details(root, 'candidate-history:pr')).toBeDefined();
  });
  it('有更早的提交时在提交列表末尾提供「加载更早的提交」，点击读取下一页', async () => {
    const { draw, store, buttons, calls } = expanded(setup());
    store.history = { ...store.history!, hasEarlier: true };
    const root = draw();
    const [load] = buttons(root, '加载更早的版本');
    expect(load).toBeDefined();
    expect(load.previousElementSibling?.lastElementChild).toBe(details(root, 'source-commit:source'));
    expect(load.nextElementSibling).toBe(details(root, 'candidate-history:pr'));
    load.click();
    await flush();
    expect(calls).toEqual(['earlier-commits:{"prId":"pr"}']);
    store.history = { ...store.history!, hasEarlier: false };
    expect(buttons(draw(), '加载更早的版本')).toHaveLength(0);
  });
  it('历史候选折叠时不生成子项；展开后每个候选按各自的展开状态加载内容', () => {
    const { draw, open, requested, store, loadAll } = expanded(setup({ candidate: true }));
    const closed = draw();
    expect(details(closed, 'candidate-history:pr').querySelectorAll('details')).toHaveLength(0);
    open.add('candidate-history:pr');
    let root = draw();
    const item = details(root, 'candidate:cand');
    expect(item.querySelector('summary')?.textContent).toBe('cand · 策略 v1');
    // 折叠的历史候选不画记录表（当前合并预览的内容另由改动区块读取）
    expect(item.querySelector('table')).toBeNull();
    open.add('candidate:cand');
    root = draw();
    expect(details(root, 'candidate:cand').querySelector('[data-loading]')).not.toBeNull();
    expect(requested).toContain('candidate:cand');
    loadAll();
    root = draw();
    expect(details(root, 'candidate:cand').querySelector('table')?.textContent).toContain('Final');
    expect(store.candidates['cand']).toBeDefined();
  });
});

describe('最终候选与讨论的按需内容', () => {
  it('候选的摘要信息与合并按钮立即显示；差异表与记录导航等内容加载后才出现', () => {
    const { draw, store, buttons, requested, view } = setup({ candidate: true });
    let root = draw();
    // 合并条件清单（ADMIN-US-263，对话页签的合并框）：预览、冲突与检查三项按摘要立即判定，「有改动」等内容读到
    const condition = (key: string) => root.querySelector<HTMLElement>(`#merge-condition-${key}`)!;
    expect(condition('preview').textContent).toContain('合并预览是最新的');
    expect(condition('conflicts').textContent).toContain('没有未解决的冲突');
    expect(condition('checks').textContent).toContain('检查全部通过');
    expect(condition('changes').textContent).toContain('正在读取改动…');
    expect(buttons(root, '合并到主干')).toHaveLength(1);
    expect(requested).toEqual(expect.arrayContaining(['candidate:cand', 'commit:target']));
    // 差异表与记录导航在改动页签
    view.tab = 'files';
    root = draw();
    expect(content(root).querySelector('[data-loading]')).not.toBeNull();
    expect(picker(root)).toBeNull();
    store.candidates['cand'] = { ...candidateSummary, records: records('Final') };
    root = draw();
    expect(content(root).querySelector('[data-loading]')).not.toBeNull();
    store.commits['target'] = commit('target', 'base', 'Target');
    root = draw();
    expect(content(root).querySelector('[data-loading]')).toBeNull();
    expect(selectOptions(picker(root)!).map(option => option.value)).toEqual(['', 'c']);
    const diff = [...root.querySelectorAll('table')].find(table => table.textContent?.includes('合并前'))!;
    expect(diff.textContent).toContain('Target');
    expect(diff.textContent).toContain('Final');
  });
  it('接替留痕（ADMIN-US-257 步骤三）：覆盖标注写明被覆盖的主干值与「合并：标题」、合并人；与更新前相比写明三类处数并列出消失的修改；「只看带标注的」只留带标注的改动', () => {
    const { draw, store, loadAll } = setup({ candidate: true, tab: 'files' });
    loadAll();
    const detail = store.detail!;
    detail.candidates = {
      cand: {
        ...candidateSummary,
        overrides: [
          {
            recordId: 'c',
            entity: 'AssetCategory',
            field: 'name',
            origin: 'Base',
            main: 'Target',
            version: { id: 'target', message: 'Merge 主干调价', authorId: 'u1' }
          }
        ]
      }
    };
    detail.comparisons = [
      {
        taskId: 't',
        fromId: 't0',
        prId: 'pr',
        previousBase: 'root',
        base: 'base',
        overrides: 1,
        counts: { added: 0, missing: 1, changed: 0 },
        marks: [{ kind: 'missing', recordId: 'gone', entity: 'AssetCategory', field: null, before: null, after: null }],
        actorId: 'u1',
        at: 1
      }
    ];
    let root = draw();
    const flag = root.querySelector<HTMLElement>('[data-testid="diff-flag"]')!;
    expect(flag.dataset['flag']).toBe('overrides-main');
    expect(flag.textContent).toBe('覆盖了主干的更新：主干值「Target」，合并：主干调价，合并人 u1@example.test');
    expect(flag.textContent).not.toContain('Merge ');
    const summary = root.querySelector<HTMLElement>('[data-testid="update-compare-summary"]')!;
    expect(summary.dataset['state']).toBe('differs');
    expect(summary.textContent).toContain('与更新前相比：更新时新增 0 处、消失 1 处、取值不同 0 处');
    expect(root.querySelectorAll('[data-testid="update-compare-missing"]')).toHaveLength(1);
    const filter = root.querySelector<HTMLButtonElement>('[data-testid="diff-flag-filter"]')!;
    expect(filter.getAttribute('aria-pressed')).toBe('false');
    filter.click();
    root = draw();
    expect(root.querySelector('[data-testid="diff-flag-filter"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelectorAll('[data-testid="diff-record"]')).toHaveLength(1);
    detail.comparisons = [{ ...detail.comparisons[0], counts: { added: 0, missing: 0, changed: 0 }, marks: [] }];
    expect(draw().querySelector('[data-testid="update-compare-summary"]')!.textContent).toBe('与更新前的修改一致');
  });
  it('英文界面的改动区没有未翻译的文字：记录显示名、被覆盖的主干值与评论入口的无障碍名称都标为用户内容（ADMIN-US-255，供 ADMIN-US-257 AC#9）', () => {
    // 字段标签由宿主应用给出（三端应用按界面语言各自提供），这里给英文
    useLabels({
      entity: entity => entity,
      field: (_entity, field, declared) => (field === 'name' ? 'Category name' : declared)
    });
    useTranslation((key, values) =>
      (collaborationEnglish[key.replace('collaboration.', '')] ?? key).replace(
        /\{(v\d+)\}/g,
        (_match, name: string) => values[name] ?? ''
      )
    );
    try {
      const { draw, store, loadAll } = setup({
        candidate: true,
        permissions: ['read', 'comment', 'review'],
        tab: 'files'
      });
      loadAll();
      store.commits['base'] = commit('base', 'root', '起点的分类');
      store.commits['target'] = commit('target', 'base', '主干的分类');
      store.shared = records('主干的分类');
      store.candidates['cand'] = { ...store.candidates['cand']!, records: records('最终的分类') };
      store.detail!.candidates = {
        cand: {
          ...candidateSummary,
          overrides: [
            {
              recordId: 'c',
              entity: 'AssetCategory',
              field: 'name',
              origin: '起点的分类',
              main: '主干的分类',
              version: { id: 'target', message: 'Merge 主干调价', authorId: 'u1' }
            }
          ]
        }
      };
      store.detail!.comparisons = [
        {
          taskId: 't',
          fromId: 't0',
          prId: 'pr',
          previousBase: 'root',
          base: 'base',
          overrides: 1,
          counts: { added: 0, missing: 1, changed: 0 },
          marks: [
            { kind: 'missing', recordId: 'c', entity: 'AssetCategory', field: 'name', before: '消失的值', after: null }
          ],
          actorId: 'u1',
          at: 1
        }
      ];
      const changes = draw().querySelector<HTMLElement>('[data-testid="pr-changes"]')!;
      expect(changes.querySelector('[data-testid="change-comment"]')).not.toBeNull();
      expect(untranslated(changes)).toEqual([]);
      // 读屏读出的仍是「评论：记录显示名 · 字段标签」
      const entry = changes.querySelector<HTMLElement>('[data-testid="change-comment"][data-field="name"]')!;
      expect(entry.hasAttribute('aria-label')).toBe(false);
      const label = changes.querySelector(`[id="${entry.getAttribute('aria-labelledby')}"]`)!;
      expect(label.textContent).toBe('Comment: 最终的分类 · Category name');
      expect(label.querySelector('[data-user-content]')!.textContent).toBe('最终的分类');
      expect(changes.querySelector('[data-testid="update-compare-missing"]')!.textContent).toBe(
        '“Category name” of 最终的分类: before “消失的值”'
      );
    } finally {
      useTranslation(undefined);
      useLabels(undefined);
    }
  });
  it('清单上的检查结果先显示，再等内容加载出记录导航与改动数', () => {
    const { draw, store, view } = setup({ candidate: true });
    let root = draw();
    expect(root.querySelector('#merge-condition-checks')!.textContent).toContain('检查全部通过');
    expect(root.querySelector<HTMLElement>('#merge-condition-changes')!.dataset['state']).toBe('waiting');
    view.tab = 'files';
    expect(picker(draw())).toBeNull();
    store.candidates['cand'] = { ...candidateSummary, records: records('Final') };
    store.commits['target'] = commit('target', 'base', 'Target');
    expect(picker(draw())).not.toBeNull();
    view.tab = 'conversation';
    root = draw();
    expect(root.querySelector('#merge-condition-changes')!.textContent).toContain('合并预览有 1 处改动');
  });
  it('候选的目标是空分支时不请求目标提交，候选内容到齐即渲染', () => {
    const { draw, store, requested, buttons, view } = setup({ candidate: true, target: null, tab: 'files' });
    let root = draw();
    expect(requested).toContain('candidate:cand');
    expect(requested).not.toContain('commit:target');
    expect(requested).not.toContain('commit:root');
    expect(content(root).querySelector('[data-loading]')).not.toBeNull();
    store.candidates['cand'] = { ...candidateSummary, target: 'root', records: records('Final') };
    root = draw();
    expect(content(root).querySelector('[data-loading]')).toBeNull();
    expect(picker(root)).not.toBeNull();
    view.tab = 'conversation';
    expect(buttons(draw(), '合并到主干')).toHaveLength(1);
  });
  it('「查看最终完整数据」只在展开后渲染记录表', () => {
    const { draw, open, store, loadAll } = setup({ candidate: true, tab: 'files' });
    loadAll();
    const key = 'candidate-records:cand';
    expect(details(draw(), key).querySelector('table')).toBeNull();
    open.add(key);
    const root = draw();
    expect(details(root, key).querySelector('table')?.textContent).toContain('Final');
    // 与上面的差异表各有各的标识，重绘之后焦点回到原来那一张（ADMIN-US-291 AC#23）
    const frames = [...root.querySelectorAll<HTMLElement>('[data-testid^="table-frame-"]')].map(
      frame => frame.dataset['testid']
    );
    expect(frames.length).toBeGreaterThan(1);
    expect(new Set(frames).size).toBe(frames.length);
    store.candidates = {};
    expect(details(draw(), key).querySelector('[data-loading]')).not.toBeNull();
  });
  it('评论锚定版本与讨论处理历史折叠时不请求，展开后先占位、到齐后渲染', () => {
    const { draw, open, requested, store } = setup({ candidate: true });
    let root = draw();
    // 当前合并预览的内容由改动区块读取（一屏，ADMIN-US-263）；讨论处理历史折叠时不读
    expect(requested.filter(entry => entry.startsWith('thread:'))).toEqual([]);
    expect(details(root, 'thread-version:thread').querySelector('table')).toBeNull();
    expect(details(root, 'thread-history:thread').querySelector('li')).toBeNull();
    open.add('thread-version:thread');
    open.add('thread-history:thread');
    root = draw();
    expect(details(root, 'thread-version:thread').querySelector('[data-loading]')).not.toBeNull();
    expect(details(root, 'thread-history:thread').querySelector('[data-loading]')).not.toBeNull();
    expect(requested).toEqual(expect.arrayContaining(['candidate:cand', 'thread:thread']));
    store.candidates['cand'] = { ...candidateSummary, records: records('Final') };
    store.threads['thread'] = [event, { ...event, id: 'second', action: 'resolve_thread' }];
    root = draw();
    expect(details(root, 'thread-version:thread').textContent).toContain('Final');
    // 锚在字段上：先写那份合并预览里这个字段的值（单元格写法，ADMIN-US-257 AC#6 的「当时的值」）
    expect(
      details(root, 'thread-version:thread').querySelector('[data-testid="thread-anchored-value"]')!.textContent
    ).toBe('Final');
    const history = [...details(root, 'thread-history:thread').querySelectorAll('li')].map(node => node.textContent);
    expect(history).toHaveLength(2);
    // 操作者显示成员邮箱，做了什么取审计事件文案登记表的句子（ADMIN-US-259）
    expect(history[0]).toContain('u1@example.test · 回复了一条讨论 · ');
    expect(history[1]).toContain('u1@example.test · 把一条讨论标为已处理 · ');
  });
});

describe('PR 详情按 PR 读取（ADMIN-US-219）', () => {
  it('详情读到之前只显示标题卡与占位，不渲染清单、审核、讨论与候选，也不读取提交与候选内容', () => {
    const { draw, requested, store, buttons } = setup({ candidate: true });
    store.detail = undefined;
    const root = draw();
    expect(root.querySelector('[data-testid="pr-detail"] [data-testid="skeleton"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="pr-header"]')).not.toBeNull();
    for (const id of ['merge-checklist', 'pr-changes', 'pr-discussions', 'pr-history'])
      expect(root.querySelector(`[data-testid="${id}"]`), id).toBeNull();
    expect(buttons(root, '批准当前合并预览')).toHaveLength(0);
    expect(buttons(root, '发表评论')).toHaveLength(0);
    expect(requested.filter(entry => entry.startsWith('candidate:') || entry.startsWith('commit:'))).toEqual([]);
    expect(requested).toContain('detail:pr');
  });
  it('分页读到的这一组还有更早的变更请求时提供加载入口，多读的是这一组（ADMIN-US-265）', async () => {
    const { draw, buttons, calls, store, view } = setup();
    view.selected = null;
    expect(buttons(draw(), '加载更早的变更请求')).toHaveLength(0);
    store.lists.all = { prs: [], earlier: true, readAt: 1 };
    const [load] = buttons(draw(), '加载更早的变更请求');
    load.click();
    await flush();
    expect(calls).toContain('earlier-requests:all');
    view.group = 'mine';
    store.lists.mine = { prs: [], earlier: true, readAt: 1 };
    buttons(draw(), '加载更早的变更请求')[0].click();
    await flush();
    expect(calls).toContain('earlier-requests:mine');
    expect(calls).not.toContain('earlier-prs');
  });
});

describe('PR 列表、创建与审核区', () => {
  it('列表里新的在上，每行的标题链到它的详情（/pull/:id），可访问名称是「标题 · 状态」', () => {
    const { draw, view } = setup();
    view.selected = null;
    const snapshot = (view as unknown as { controller: { snapshot: { prs: object[] } } }).controller.snapshot;
    snapshot.prs.push({ ...(snapshot.prs[0] as object), id: 'later', title: 'Later', status: 'draft' });
    const items = [...draw().querySelectorAll<HTMLAnchorElement>('[data-testid="pull-row-title"]')];
    expect(items.map(node => node.textContent)).toEqual(['Later · 未送审', 'Rename · 待审核']);
    expect(items.map(node => node.getAttribute('href'))).toEqual(['/pull/later', '/pull/pr']);
    setBasePath('/admin/');
    const nested = draw().querySelector('[data-testid="pull-row-title"]')!.getAttribute('href');
    setBasePath('/');
    expect(nested).toBe('/admin/pull/later');
  });
  it('没有选中时是列表页（不是一侧列表一侧详情）', () => {
    const { draw, view } = setup();
    view.selected = null;
    const root = draw();
    expect(root.dataset['testid']).toBe('pulls-page');
    expect(root.querySelector('[data-testid="pr-detail"]')).toBeNull();
    expect(root.textContent).not.toContain('选择一条变更请求查看详情');
  });
  it('没有变更请求时写明怎样发起（新建变更请求、分支页或「我的修改」页），不再指向分三步时的「创建变更请求…」（ADMIN-US-262）', () => {
    const { draw, view, snapshot } = setup();
    snapshot.prs.splice(0);
    view.selected = null;
    const text = draw().textContent ?? '';
    expect(text).toContain('分支推送之后，用「新建变更请求」、分支页或「我的修改」页送审');
    expect(text).not.toContain('创建变更请求');
  });
  it('审核区的阻塞意见显示审核者的邮箱；阶段进度逐项列出', () => {
    const { draw, store, view } = setup({ candidate: true });
    const snapshot = (
      view as unknown as {
        controller: { snapshot: { members: { id: string; email: string; permissions: string[] }[] } };
      }
    ).controller.snapshot;
    snapshot.members.push({ id: 'r1', email: 'r1@example.test', permissions: ['read', 'review'] });
    store.detail = {
      ...store.detail!,
      governance: {
        prId: 'pr',
        blockers: [{ prId: 'pr', reviewerId: 'r1', reason: '请先确认采购范围' }],
        threads: [],
        requests: [],
        stages: [{ id: 'review', name: '审核', minimum: 1, approved: 0, complete: false, approverIds: [] }],
        branch: store.detail!.governance.branch
      } as unknown as PullRequestDetail['governance']
    };
    const root = draw();
    expect(root.textContent).toContain('退回修改：r1@example.test — 请先确认采购范围');
    expect(root.textContent).toContain('审核：已有 0 人，还差 1 人');
  });
  it('评论显示作者邮箱与正文；自己的评论可以展开编辑', () => {
    const { draw } = setup({ candidate: true });
    const comment = draw().querySelector<HTMLElement>('[data-comment-id="comment"]')!;
    expect(comment.dataset['authorId']).toBe('u1');
    expect(comment.textContent).toContain('u1@example.test');
    expect(comment.textContent).toContain('Check the name');
    expect(comment.querySelector('details input[aria-label="编辑我的评论"]')).not.toBeNull();
  });
});

describe('变更请求页的入口按功能权限表显隐（ADMIN-US-242 AC#1、AC#2）', () => {
  /** 一个标识的入口个数。 */
  const count = (root: Element, testid: string) => root.querySelectorAll(`[data-testid="${testid}"]`).length;
  /** 画一遍（一屏：审核区与讨论同屏，ADMIN-US-263）。 */
  function draw(options: Parameters<typeof setup>[0]) {
    const value = setup({ candidate: true, ...options });
    value.loadAll();
    const root = value.draw();
    return { review: root, discussion: root };
  }

  it('只读成员：没有评论、批准、退回修改、合并到主干与管理变更请求的入口', () => {
    const { review, discussion } = draw({ permissions: ['read'], author: 'u2' });
    for (const testid of [
      'pr-approve',
      'pr-request-changes',
      'pr-merge',
      'pr-dismiss',
      'change-request-withdraw',
      'pr-preview'
    ])
      expect(count(review, testid), testid).toBe(0);
    for (const testid of ['pr-comment', 'pr-reply', 'pr-resolve-thread', 'pr-comment-required'])
      expect(count(discussion, testid), testid).toBe(0);
  });

  it('审核者：有评论、批准与退回修改，可以标为必须处理；没有合并到主干', () => {
    const { review, discussion } = draw({ permissions: ['read', 'comment', 'review'], author: 'u2' });
    expect(count(review, 'pr-approve')).toBe(1);
    expect(count(review, 'pr-request-changes')).toBe(1);
    expect(count(review, 'pr-merge')).toBe(0);
    expect(count(discussion, 'pr-comment')).toBe(1);
    expect(count(discussion, 'pr-comment-required')).toBe(1);
    // 不是讨论的发起者，但有审核权：可以处理讨论
    expect(count(discussion, 'pr-resolve-thread')).toBe(1);
  });

  it('编辑者：有评论、能回复；不是讨论的发起者时不能处理讨论，也不能标为必须处理；没有批准与合并到主干', () => {
    const { review, discussion } = draw({ permissions: ['read', 'edit', 'comment'], author: 'u2' });
    expect(count(review, 'pr-approve')).toBe(0);
    expect(count(review, 'pr-merge')).toBe(0);
    // 不是作者、也没有合并权：不能管理别人的变更请求
    expect(count(review, 'change-request-withdraw')).toBe(0);
    expect(count(discussion, 'pr-reply')).toBe(1);
    expect(count(discussion, 'pr-comment-required')).toBe(0);
    // 示例讨论由 u1（我）发起：发起者只要有评论权就能处理
    expect(count(discussion, 'pr-resolve-thread')).toBe(1);
  });

  it('讨论由别人发起时：只有评论权的成员不能处理它，有审核权或合并权的可以', () => {
    const others = (permissions: Permission[]) => {
      const value = setup({ candidate: true, permissions, author: 'u2' });
      value.loadAll();
      value.store.detail = {
        ...value.store.detail!,
        threads: [
          {
            ...value.store.detail!.threads[0],
            comments: [{ ...value.store.detail!.threads[0].comments[0], authorId: 'u2' }]
          }
        ]
      };
      return value.draw();
    };
    expect(count(others(['read', 'edit', 'comment']), 'pr-resolve-thread')).toBe(0);
    expect(count(others(['read', 'comment', 'review']), 'pr-resolve-thread')).toBe(1);
    expect(count(others(['read', 'comment', 'merge']), 'pr-resolve-thread')).toBe(1);
  });

  it('合并者在自己发起的变更请求上：没有批准与退回修改，写明不能审核自己的变更请求；合并到主干照常', () => {
    const { review } = draw({ permissions: ['read', 'edit', 'comment', 'review', 'merge'] });
    expect(count(review, 'pr-approve')).toBe(0);
    expect(count(review, 'pr-request-changes')).toBe(0);
    const note = review.querySelector<HTMLElement>('[data-testid="pr-review-ineligible"]');
    expect(note?.dataset['reason']).toBe('author');
    expect(note?.textContent).toBe('不能审核自己的变更请求');
    expect(count(review, 'pr-merge')).toBe(1);
  });

  it('有审核权但不在任何审批阶段的审核人名单里：不出现批准与退回修改，写明原因', () => {
    const stages = [{ id: 'legal', name: '法务', minimum: 1, reviewers: ['u9'], after: [] }];
    const { review } = draw({ permissions: ['read', 'comment', 'review'], author: 'u2', stages });
    expect(count(review, 'pr-approve')).toBe(0);
    const note = review.querySelector<HTMLElement>('[data-testid="pr-review-ineligible"]');
    expect(note?.dataset['reason']).toBe('not-assigned');
    expect(note?.textContent).toBe('你不在任何审批阶段的审核人名单里');
  });

  it('来源分支的当前或历任所有者、写过分支上版本的人（ADMIN-US-254 AC#10、AC#11、AC#12）：不出现批准与退回修改，写明原因；与分支无关的审核者照常', () => {
    const lists = (branch: PullRequestDetail['governance']['branch']) => {
      const value = setup({
        candidate: true,
        permissions: ['read', 'comment', 'review'],
        author: 'u2',
        stages: stagesFor('review')
      });
      value.loadAll();
      value.store.detail = { ...value.store.detail!, governance: { ...value.store.detail!.governance, branch } };
      return value.draw();
    };
    const reasonOf = (root: HTMLElement) =>
      root.querySelector<HTMLElement>('[data-testid="pr-review-ineligible"]')?.dataset['reason'];
    const owner = lists({ ownerId: 'u3', pastOwners: ['u2', 'u1', 'u3'], versionAuthors: ['u2'] });
    expect(count(owner, 'pr-approve')).toBe(0);
    expect(reasonOf(owner)).toBe('owner');
    expect(owner.querySelector('[data-testid="pr-review-ineligible"]')!.textContent).toBe(
      '你是这条分支的当前或历任所有者，不能审核它的变更请求'
    );
    expect(reasonOf(lists({ ownerId: 'u2', pastOwners: ['u2'], versionAuthors: ['u2', 'u1'] }))).toBe('version-author');
    const clear = lists({ ownerId: 'u2', pastOwners: ['u2'], versionAuthors: ['u2'] });
    expect(reasonOf(clear)).toBeUndefined();
    expect(count(clear, 'pr-approve')).toBe(1);
  });

  it('移交之后由来源分支的当前所有者管理（ADMIN-US-254 AC#11）：作者不再是所有者时没有撤回，当前所有者有', () => {
    const withdraw = (root: Element) => count(root, 'change-request-withdraw');
    const author = setup({ candidate: true, stages: stagesFor('review'), permissions: ['read', 'edit', 'comment'] });
    author.snapshot.tasks[0] = { ...author.snapshot.tasks[0], ownerId: 'u2' } as (typeof author.snapshot.tasks)[0];
    expect(withdraw(author.draw())).toBe(0);
    const owner = setup({ candidate: true, stages: stagesFor('review'), author: 'u2', permissions: ['read', 'edit'] });
    owner.snapshot.tasks[0] = { ...owner.snapshot.tasks[0], ownerId: 'u1' } as (typeof owner.snapshot.tasks)[0];
    expect(withdraw(owner.draw())).toBe(1);
  });

  it('自定义成员（查看、评论、合并权）：有评论与合并到主干，没有批准；有合并权可以管理别人的变更请求', () => {
    const { review, discussion } = draw({ permissions: ['read', 'comment', 'merge'], author: 'u2' });
    expect(count(review, 'pr-merge')).toBe(1);
    expect(count(review, 'pr-approve')).toBe(0);
    expect(count(review, 'change-request-withdraw')).toBe(1);
    expect(count(discussion, 'pr-comment')).toBe(1);
  });

  it('撤销阻塞意见要管理员（管理与审核权）', () => {
    const blocked = (permissions: Permission[]) => {
      const value = setup({ candidate: true, permissions, author: 'u2' });
      value.loadAll();
      value.store.detail = {
        ...value.store.detail!,
        governance: {
          prId: 'pr',
          blockers: [{ prId: 'pr', reviewerId: 'r1', reason: '再看看' }],
          threads: [],
          requests: [],
          stages: [],
          branch: value.store.detail!.governance.branch
        }
      } as unknown as PullRequestDetail;
      return value.draw();
    };
    expect(count(blocked(['read', 'edit', 'comment', 'review', 'merge', 'manage']), 'pr-dismiss')).toBe(1);
    expect(count(blocked(['read', 'edit', 'comment', 'review', 'merge']), 'pr-dismiss')).toBe(0);
  });
});

describe('变更请求页的撤回、重新打开与升级前未送审那一条的送审（ADMIN-US-262 AC#7、AC#8）', () => {
  /** 页面上一个标识的入口。 */
  const entry = (root: Element, testid: string) => root.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`);
  /** 送审对话框里的一个部件。 */
  const part = (testid: string) => document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  /** 需要审核：一个阶段、一人批准。 */
  const review = stagesFor('review');

  it('审核中：作者看到「撤回」（data-role 为 withdraw），点了改为已关闭；有合并权的其他成员看到「关闭」；只有编辑权的其他成员没有；没有分三步时的状态按钮', async () => {
    const own = setup({ candidate: true, stages: review });
    const root = own.draw();
    const withdraw = entry(root, 'change-request-withdraw')!;
    expect(withdraw.dataset['role']).toBe('withdraw');
    expect(withdraw.textContent).toBe('撤回');
    for (const retired of ['送审', '重开为未送审', '关闭变更请求', '请求审核'])
      expect(own.buttons(root, retired)).toHaveLength(0);
    expect(entry(root, 'pr-state-action')).toBeNull();
    expect(entry(root, 'change-request-reopen')).toBeNull();
    withdraw.click();
    await vi.waitFor(() =>
      expect(own.run).toHaveBeenCalledWith({ type: 'pr_state', prId: 'pr', status: 'closed', expectedRevision: 3 })
    );
    const close = entry(
      setup({ candidate: true, author: 'u2', permissions: ['read', 'comment', 'merge'] }).draw(),
      'change-request-withdraw'
    )!;
    expect(close.dataset['role']).toBe('close');
    expect(close.textContent).toBe('关闭');
    const editor = setup({ candidate: true, author: 'u2', permissions: ['read', 'edit', 'comment'] }).draw();
    expect(entry(editor, 'change-request-withdraw')).toBeNull();
  });

  it('已关闭：分支还没合并时作者看到「重新打开」，点了改回审核中（服务端随即生成合并预览）；分支已合并时没有；不能管理的成员没有', async () => {
    const closed = setup({ status: 'closed', stages: review });
    const root = closed.draw();
    const reopen = entry(root, 'change-request-reopen')!;
    expect(reopen.textContent).toBe('重新打开');
    expect(entry(root, 'change-request-withdraw')).toBeNull();
    reopen.click();
    await vi.waitFor(() =>
      expect(closed.run).toHaveBeenCalledWith({ type: 'pr_state', prId: 'pr', status: 'review', expectedRevision: 3 })
    );
    const merged = setup({ status: 'closed', stages: review });
    merged.snapshot.prs.push({ ...merged.snapshot.prs[0], id: 'landed', status: 'merged' });
    expect(entry(merged.draw(), 'change-request-reopen')).toBeNull();
    const reader = setup({ status: 'closed', author: 'u2', permissions: ['read', 'comment'] });
    expect(entry(reader.draw(), 'change-request-reopen')).toBeNull();
  });

  it('升级前未送审的那一条（AC#8）：分支所有者看到「送审」与「撤回」；送审的对话框预填原来的标题与说明，确认后同一条（带它的标识与云端分支头）送审', async () => {
    const draft = setup({ status: 'draft', description: '旧说明', stages: review });
    const root = draft.draw();
    expect(entry(root, 'change-request-withdraw')?.dataset['role']).toBe('withdraw');
    const submit = entry(root, 'change-request-submit')!;
    expect(submit.textContent).toBe('送审');
    submit.click();
    await vi.waitFor(() => expect(part('submit-dialog')).not.toBeNull());
    expect(part('submit-dialog')!.dataset['mode']).toBe('submit');
    expect((part('submit-dialog-title') as HTMLInputElement).value).toBe('Rename');
    expect((part('submit-dialog-description') as HTMLTextAreaElement).value).toBe('旧说明');
    expect(part('submit-dialog')!.textContent).toContain('目标：主干');
    // 不是本机打开着的分支：不写版本数，只写截至的云端分支头
    expect(part('submit-dialog')!.textContent).toContain('审核的是已推送的版本，截至 source');
    part('submit-dialog-confirm')!.click();
    await vi.waitFor(() =>
      expect(draft.run).toHaveBeenCalledWith(
        {
          type: 'submit',
          id: 'pr',
          taskId: 't',
          title: 'Rename',
          description: '旧说明',
          expectedSource: 'source'
        },
        // 送审自带幂等键：失败时按它查控制器有没有记下待确认记录，决定写「结果未确认」还是「没有完成」
        expect.any(String)
      )
    );
    expect(part('submit-dialog')).toBeNull();
    expect(draft.view.selected).toBe('pr');
    expect(draft.navigate).not.toHaveBeenCalled();
    // 无需审核：入口与对话框都写作请求合并
    const merge = setup({ status: 'draft' });
    const node = entry(merge.draw(), 'change-request-submit')!;
    expect(node.textContent).toBe('请求合并');
    node.click();
    await vi.waitFor(() => expect(part('submit-dialog')?.dataset['mode']).toBe('request-merge'));
    part('submit-dialog-cancel')!.click();
    expect(merge.run).not.toHaveBeenCalled();
  });

  it('送审完成前已返回列表：晚到的结果不重新打开草稿', async () => {
    const draft = setup({ status: 'draft', stages: review });
    const response = Promise.withResolvers<object>();
    draft.run.mockReturnValueOnce(response.promise);
    entry(draft.draw(), 'change-request-submit')!.click();
    await vi.waitFor(() => expect(part('submit-dialog')).not.toBeNull());
    part('submit-dialog-confirm')!.click();
    await vi.waitFor(() => expect(draft.run).toHaveBeenCalledOnce());
    draft.view.selected = null;
    response.resolve({});
    await flush();
    expect(draft.view.selected).toBeNull();
    expect(draft.navigate).not.toHaveBeenCalled();
  });

  it('不是分支所有者，或没有编辑权时，未送审的那一条上没有「送审」', () => {
    const other = setup({ status: 'draft', author: 'u2', permissions: ['read', 'comment', 'merge'] });
    other.snapshot.tasks[0] = { ...other.snapshot.tasks[0], ownerId: 'u2' } as (typeof other.snapshot.tasks)[number];
    expect(entry(other.draw(), 'change-request-submit')).toBeNull();
    const reader = setup({ status: 'draft', permissions: ['read', 'comment'] });
    expect(entry(reader.draw(), 'change-request-submit')).toBeNull();
  });

  it('送审时分支有了新的版本（stale）：重读之后对话框写明原因与新的截至版本，再确认才送出；另一个标签页先送审了（exists）：重读之后打开已有的那一条', async () => {
    const draft = setup({ status: 'draft', stages: review });
    draft.run.mockRejectedValueOnce(new CollaborationError('stale', '版本已变化，请刷新后重试'));
    vi.mocked(draft.controller.refresh).mockImplementationOnce(async () => {
      draft.snapshot.tasks[0] = { ...draft.snapshot.tasks[0], head: 'newer' };
    });
    entry(draft.draw(), 'change-request-submit')!.click();
    await vi.waitFor(() => expect(part('submit-dialog')).not.toBeNull());
    part('submit-dialog-confirm')!.click();
    await vi.waitFor(() => expect(part('submit-dialog-notice')).not.toBeNull());
    expect(part('submit-dialog-notice')!.textContent).toContain('分支在确认之前有了新的版本');
    expect(part('submit-dialog')!.textContent).toContain('截至 newer');
    part('submit-dialog-confirm')!.click();
    await vi.waitFor(() => expect(draft.run).toHaveBeenCalledTimes(2));
    expect(draft.run.mock.calls[1]![0]).toMatchObject({ type: 'submit', id: 'pr', expectedSource: 'newer' });

    const twice = setup({ status: 'draft', stages: review });
    twice.run.mockRejectedValueOnce(new CollaborationError('exists', '分支已有打开的变更请求'));
    vi.mocked(twice.controller.refresh).mockImplementationOnce(async () => {
      twice.snapshot.prs[0] = { ...twice.snapshot.prs[0], status: 'closed' };
      twice.snapshot.prs.push({ ...twice.snapshot.prs[0], id: 'live', status: 'review' });
    });
    twice.view.selected = 'pr';
    entry(twice.draw(), 'change-request-submit')!.click();
    await vi.waitFor(() => expect(part('submit-dialog')).not.toBeNull());
    part('submit-dialog-confirm')!.click();
    await vi.waitFor(() => expect(twice.view.selected).toBe('live'));
    expect(twice.navigate).toHaveBeenCalledWith('/pull/live');
    expect(twice.controller.notify).toHaveBeenCalledWith('这条分支已有审核中的变更请求，已为你打开它', 'info');
  });

  it('审计文案表登记送审（ADMIN-US-259 的登记表）', () => {
    const submitted = describeAudit(
      { ...event, action: 'submit', details: { id: 'pr', taskId: 'task', title: '调价', description: '' } },
      auditContext
    );
    expect(submitted).toMatchObject({ registered: true, category: 'requests', text: '送审了变更请求 调价' });
  });

  it('审计文案表登记一键合并到主干（ADMIN-US-262 步骤四）', () => {
    const merged = describeAudit(
      { ...event, action: 'merge_branch', details: { taskId: 'task', title: '调价' } },
      auditContext
    );
    expect(merged).toMatchObject({ registered: true, category: 'main', text: '一键把分支 调价 合并到主干' });
  });
});

describe('预览待刷新、打开即重算与刷新合并预览（ADMIN-US-262 步骤三，AC#3、AC#6、AC#8）', () => {
  const marker = (root: Element) => root.querySelector<HTMLElement>('[data-testid="preview-stale"]');
  const note = (root: Element) => root.querySelector<HTMLElement>('[data-testid="preview-refresh-note"]');
  const refreshButton = (root: Element) => root.querySelector<HTMLButtonElement>('[data-testid="preview-refresh"]');
  /** 发出的刷新合并预览命令（`candidate`）。 */
  const refreshes = (run: ReturnType<typeof setup>['run']) =>
    run.mock.calls.filter(([command]) => (command as { type: string }).type === 'candidate');
  const reviewer: Permission[] = ['read', 'comment', 'review'];
  /** 主干前进到另一个版本：合并预览记下的仍是旧的主干头。 */
  const advance = (value: ReturnType<typeof setup>, head = 'newer') => {
    (value.controller.snapshot as unknown as { head: string }).head = head;
  };

  it('列表：审核中、预览待刷新的那一条带 preview-stale「预览待刷新」，读屏经 aria-describedby 读出，列表项的名称仍是「标题 · 状态」；预览仍是当前的不带', () => {
    const stale = setup({ candidate: true, head: 'newer' });
    stale.view.selected = null;
    const root = stale.draw();
    const flag = marker(root)!;
    expect(flag.textContent).toBe('预览待刷新');
    expect(flag.dataset['prId']).toBe('pr');
    const item = flag.closest('li')!.querySelector<HTMLElement>('[data-testid="pull-row-title"]')!;
    expect(item.getAttribute('aria-describedby')).toBe(flag.id);
    expect(item.textContent).not.toContain('预览待刷新');
    const current = setup({ candidate: true });
    current.view.selected = null;
    expect(marker(current.draw())).toBeNull();
    const draft = setup({ candidate: true, head: 'newer', status: 'draft' });
    draft.view.selected = null;
    expect(marker(draft.draw())).toBeNull();
  });

  it('打开即重算：分支所有者打开预览待刷新的变更请求，自动发一次 candidate（当前修订号、不带冲突选择）；进行中写明正在刷新，冲突处理的确认暂不可用；重绘不再发', async () => {
    const owner = setup({ candidate: true, head: 'newer' });
    owner.loadAll();
    const root = owner.draw();
    expect(marker(root)?.textContent).toBe('预览待刷新');
    expect(note(root)?.dataset['reason']).toBe('refreshing');
    owner.view.tab = 'files';
    owner.draw().querySelector<HTMLButtonElement>('[data-testid="conflict-open"]')!.click();
    const confirm = document.querySelector<HTMLButtonElement>('[data-testid="conflict-confirm"]')!;
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    expect(document.querySelector('[data-testid="conflict-confirm-reason"]')?.textContent).toBe(
      '正在刷新合并预览，稍后再确认'
    );
    await flush();
    owner.draw();
    owner.draw();
    expect(refreshes(owner.run)).toEqual([[{ type: 'candidate', prId: 'pr', expectedRevision: 3, resolutions: [] }]]);
    expect(owner.failures).toEqual([]);
  });

  it('失败后不循环重试：出现「刷新合并预览」按钮（preview-refresh），点它再发一次；同一组修订号与主干头换到别处再打开也不再自动发', async () => {
    const owner = setup({ candidate: true, head: 'newer' });
    owner.loadAll();
    owner.run.mockRejectedValueOnce(new CollaborationError('internal', '服务暂时不可用，请稍后按原请求重试'));
    owner.draw();
    await flush();
    expect(owner.failures).toEqual([expect.objectContaining({ code: 'internal' })]);
    owner.draw();
    owner.view.selected = null;
    owner.view.selected = 'pr';
    const root = owner.draw();
    expect(refreshes(owner.run)).toHaveLength(1);
    expect(refreshButton(root)?.textContent).toBe('刷新合并预览');
    refreshButton(root)!.click();
    await flush();
    expect(refreshes(owner.run)).toHaveLength(2);
  });

  it('页面停留期间主干再次前进：只显示预览待刷新与「刷新合并预览」，不自动重算、不换掉正在看的内容；换到别处再打开时按新的主干头自动发一次', async () => {
    const owner = setup({ candidate: true });
    owner.loadAll();
    expect(marker(owner.draw())).toBeNull();
    advance(owner);
    const root = owner.draw();
    expect(marker(root)).not.toBeNull();
    expect(refreshButton(root)).not.toBeNull();
    owner.view.tab = 'files';
    expect(owner.draw().querySelector('[data-candidate="cand"]')).not.toBeNull();
    owner.view.tab = 'conversation';
    await flush();
    expect(refreshes(owner.run)).toEqual([]);
    owner.view.selected = null;
    owner.view.selected = 'pr';
    owner.draw();
    await flush();
    expect(refreshes(owner.run)).toHaveLength(1);
  });

  it('两人同时打开：后到的 candidate 收到 stale，当作别人已经刷新，重读后显示同一份，不报错、不提示', async () => {
    const late = setup({ candidate: true, head: 'newer', permissions: reviewer, author: 'u2' });
    late.loadAll();
    late.store.shared = records('Base');
    late.run.mockRejectedValueOnce(new CollaborationError('stale', '版本已变化，请刷新后重试'));
    late.draw();
    await flush();
    expect(refreshes(late.run)).toHaveLength(1);
    expect(late.controller.refresh).toHaveBeenCalledWith(true);
    expect(late.failures).toEqual([]);
    expect(late.controller.notify).not.toHaveBeenCalled();
  });

  it('只有审核权：内容读到之前不发；发之前先用本机的 mergeRecords() 预判，有冲突就不发，写明有冲突、等待分支所有者处理；没有冲突才发；服务端仍判出冲突时同样写明，不报错', async () => {
    const blocked = setup({ candidate: true, head: 'newer', permissions: reviewer, author: 'u2' });
    blocked.draw();
    await flush();
    expect(refreshes(blocked.run)).toEqual([]);
    // 起点、分支与主干对同一字段各改一次：本机预判有冲突
    blocked.loadAll();
    let root = blocked.draw();
    await flush();
    expect(refreshes(blocked.run)).toEqual([]);
    expect(note(root)?.dataset['reason']).toBe('conflict');
    expect(note(root)?.textContent).toBe('主干的新版本与这条分支有冲突，等待分支所有者处理');
    expect(refreshButton(root)).toBeNull();
    const clean = setup({ candidate: true, head: 'newer', permissions: reviewer, author: 'u2' });
    clean.loadAll();
    clean.store.shared = records('Base');
    clean.run.mockRejectedValueOnce(new CollaborationError('conflict', '还有未解决的冲突'));
    clean.draw();
    await flush();
    expect(refreshes(clean.run)).toHaveLength(1);
    expect(clean.failures).toEqual([]);
    root = clean.draw();
    expect(note(root)?.dataset['reason']).toBe('conflict');
  });

  it('只读成员打开不触发重算，写明等待分支所有者、审核者或有合并权的成员打开', async () => {
    const reader = setup({ candidate: true, head: 'newer', permissions: ['read'], author: 'u2' });
    reader.loadAll();
    const root = reader.draw();
    await flush();
    expect(reader.run).not.toHaveBeenCalled();
    expect(marker(root)).not.toBeNull();
    expect(note(root)?.dataset['reason']).toBe('waiting');
    expect(note(root)?.textContent).toBe('等待分支所有者、审核者或有合并权的成员打开这条变更请求，合并预览随之刷新');
    expect(refreshButton(root)).toBeNull();
  });

  it('批准与合并停用时保留、可聚焦，aria-disabled 并经 aria-describedby 读出写在下方的原因：预览待刷新、还有冲突、检查不通过；合并另按退回修改与未处理的必须处理讨论（AC#4）；点了不发命令', async () => {
    const conflict = { key: 'c/name', recordId: 'c', field: 'name', base: 'Base', source: 'Source', target: 'Target' };
    const gate = (head: string | undefined, edit: (detail: PullRequestDetail) => void = () => undefined) => {
      const value = setup({ candidate: true, head, permissions: ['read', 'comment', 'review', 'merge'], author: 'u2' });
      value.loadAll();
      edit(value.store.detail!);
      return { value, root: value.draw() };
    };
    const reason = (root: Element, testid: string) => {
      const node = root.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)!;
      const described = node.getAttribute('aria-describedby');
      const text = described ? root.querySelector<HTMLElement>(`#${described}`) : null;
      return {
        disabled: node.getAttribute('aria-disabled'),
        focusable: !node.disabled,
        code: text?.dataset['code'] ?? null,
        text: text?.textContent ?? null
      };
    };
    const stale = gate('newer');
    expect(reason(stale.root, 'pr-approve')).toEqual({
      disabled: 'true',
      focusable: true,
      code: 'preview-stale',
      text: '合并预览待刷新，刷新之后才能批准与合并'
    });
    expect(reason(stale.root, 'pr-merge')).toMatchObject({ disabled: 'true', code: 'preview-stale' });
    stale.root.querySelector<HTMLButtonElement>('[data-testid="pr-merge"]')!.click();
    stale.root.querySelector<HTMLButtonElement>('[data-testid="pr-approve"]')!.click();
    await flush();
    const sent = stale.value.run.mock.calls.map(([command]) => (command as { type: string }).type);
    expect(sent.filter(type => type === 'merge' || type === 'review')).toEqual([]);
    const conflicted = gate(undefined, detail => {
      detail.candidates['cand'] = { ...detail.candidates['cand'], conflicts: [conflict] };
    });
    for (const testid of ['pr-approve', 'pr-merge'])
      expect(reason(conflicted.root, testid), testid).toMatchObject({ code: 'conflicts', text: '还有未解决的冲突' });
    const failing = gate(undefined, detail => {
      detail.candidates['cand'] = {
        ...detail.candidates['cand'],
        checks: [{ recordId: 'c', field: 'name', message: '名称不能重复' }]
      };
    });
    for (const testid of ['pr-approve', 'pr-merge'])
      expect(reason(failing.root, testid), testid).toMatchObject({ code: 'checks', text: '最终结果检查未通过' });
    const returned = gate(undefined, detail => {
      detail.governance = {
        ...detail.governance,
        blockers: [{ prId: 'pr', reviewerId: 'r1', reason: '再看看' }]
      } as never;
    });
    expect(reason(returned.root, 'pr-merge')).toMatchObject({ code: 'blockers', text: '存在未解除的退回修改' });
    expect(reason(returned.root, 'pr-approve')).toMatchObject({ disabled: null, code: null });
    const discussed = gate(undefined, detail => {
      detail.threads = [{ ...detail.threads[0], required: true, resolved: false }];
      detail.governance = { ...detail.governance, threads: [{ id: 'thread', prId: 'pr' }] };
    });
    expect(reason(discussed.root, 'pr-merge')).toMatchObject({ code: 'threads', text: '必须处理的讨论尚未解决' });
    const ready = gate(undefined);
    for (const testid of ['pr-approve', 'pr-merge'])
      expect(reason(ready.root, testid), testid).toEqual({ disabled: null, focusable: true, code: null, text: null });
  });

  it('冲突与检查不通过（AC#3）：合并条件清单的冲突与检查两项用记录显示名与字段标签写明哪处冲突、哪项检查不通过，并写明各自的出路', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    value.store.detail!.candidates['cand'] = {
      ...value.store.detail!.candidates['cand'],
      conflicts: [{ key: 'c/name', recordId: 'c', field: 'name', base: 'Base', source: 'Source', target: 'Target' }],
      checks: [{ recordId: 'c', field: 'name', message: '名称不能重复' }]
    };
    const root = value.draw();
    const issues = [...root.querySelectorAll<HTMLElement>('[data-testid="preview-issue"]')];
    expect(issues.map(issue => issue.dataset['issue'])).toEqual(['conflict', 'check']);
    // 记录显示名取实体的标题字段（合并结果里的 Final），字段写标签（清单里的显示名「分类名」），不写记录标识与字段名
    expect(issues[0].textContent).toContain('冲突：Final · 分类名');
    expect(issues[0].textContent).toContain(
      '出路：分支所有者更新分支，或由分支所有者、有合并权的成员在「改动」里逐项选择处理方式'
    );
    expect(issues[1].textContent).toContain('检查不通过：Final · 分类名：名称不能重复');
    expect(issues[1].textContent).toContain('出路：分支所有者到实体页修改、推送后重新生成合并预览');
    const outlets = [...root.querySelectorAll<HTMLElement>('[data-testid="preview-outlet"]')];
    expect(outlets.map(outlet => [outlet.dataset['issue'], outlet.textContent])).toEqual([
      [
        'conflict',
        '合并预览有 1 处冲突：由分支所有者更新分支，或由分支所有者、有合并权的成员在「改动」里逐项选择处理方式'
      ],
      ['check', '合并预览有 1 项检查不通过：由分支所有者到实体页修改、推送后重新生成合并预览']
    ]);
  });

  it('落在整条记录上的检查（标识被主干上另一种实体的记录占用）写「整条记录」，不写内部的写法 $record', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    const message = '记录标识已被主干上另一种实体的记录占用';
    value.store.detail!.candidates['cand'] = {
      ...value.store.detail!.candidates['cand'],
      checks: [{ recordId: 'c', field: '$record', message }]
    };
    const conditions = value.draw();
    const issue = conditions.querySelector<HTMLElement>('[data-testid="preview-issue"]')!;
    expect(issue.textContent).toContain(`检查不通过：Final · 整条记录：${message}`);
    conditions.querySelector<HTMLButtonElement>('[data-testid="diff-check"]')!.click();
    const changes = value.draw();
    const marked = changes.querySelector<HTMLElement>('[data-record-id="c"] [data-testid="diff-check-issue"]')!;
    expect(marked.textContent).toBe(`整条记录：${message}`);
    for (const page of [conditions, changes]) expect(page.textContent).not.toContain('$record');
  });

  it('预览记下检查通过、合并时被重算的检查拦下（ADMIN-US-291，部署换了检查）：提示逐处写明在哪与说明；别的拒绝原样交出', async () => {
    const value = setup({ candidate: true, permissions: ['read', 'comment', 'merge'], author: 'u2' });
    value.loadAll();
    const refuse = async (error: Error) => {
      value.run.mockRejectedValueOnce(error);
      value.draw().querySelector<HTMLButtonElement>('[data-testid="pr-merge"]')!.click();
      await vi.waitFor(() => expect(value.failures).toHaveLength(1));
      return value.failures.pop() as CollaborationError;
    };
    const refusal = '最终结果检查未通过';
    const details = {
      count: 30,
      checks: [
        { recordId: 'c', field: 'name', message: '名称不合规' },
        { recordId: 'c', field: '$record', message: '缺少封面' },
        { recordId: 'gone', field: 'name', message: '名称不合规' }
      ]
    };
    const named = await refuse(new CollaborationError('checks', refusal, details));
    expect(named).toMatchObject({ code: 'checks', details });
    expect(named.message).toBe(
      '合并到主干没有完成：合并之后有 30 项检查不通过（Final · 分类名：名称不合规、Final · 整条记录：缺少封面、gone · name：名称不合规 等）。修改后再推送，或先更新分支'
    );
    // 平台自己的检查拦下时没有逐处的清单；别的拒绝与它无关
    for (const other of [new CollaborationError('checks', refusal, {}), new CollaborationError('stale', '版本已变化')])
      expect(await refuse(other)).toBe(other);
  });

  it('检查不通过的定位（ADMIN-US-255 AC#7）：点一条检查定位到同屏改动里那一行，差异表高亮那条记录的那个字段；不出现记录标识与字段的内部名', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    value.store.detail!.candidates['cand'] = {
      ...value.store.detail!.candidates['cand'],
      checks: [{ recordId: 'c', field: 'name', message: '名称不能重复' }]
    };
    let root = value.draw();
    const locate = root.querySelector<HTMLButtonElement>('[data-testid="diff-check"]')!;
    expect(locate.dataset).toMatchObject({ recordId: 'c', field: 'name' });
    expect(root.querySelector('[data-testid="preview-issue"]')!.textContent).not.toMatch(/\bc\b|\bname\b/);
    locate.click();
    root = value.draw();
    const row = root.querySelector<HTMLElement>('[data-record-id="c"] [data-testid="diff-field"][data-field="name"]')!;
    expect(row.dataset['highlighted']).toBe('true');
  });

  it('审核者触发的重算沿用 candidate 的登记项：审计的动作写作「刷新合并预览」，操作者一栏写明是谁', () => {
    const refreshed = { ...event, actorId: 'u2', action: 'candidate', details: { prId: 'pr', resolutionCount: 0 } };
    expect(describeAudit(refreshed, auditContext).text).toBe('刷新了变更请求 调价 的合并预览');
    expect(auditActor(refreshed, auditContext)).toEqual({ text: 'u2@example.test', state: 'member' });
  });
});

describe('退回修改与必须处理的讨论按分支列出（ADMIN-US-262 步骤五，AC#13）', () => {
  /** 管理员：撤销阻塞意见要 manage 与 review。 */
  const admin: Permission[] = ['read', 'edit', 'comment', 'review', 'merge', 'manage'];
  /** 同一条分支上已撤回的 A。 */
  const withdrawn = {
    id: 'a',
    taskId: 't',
    authorId: 'u2',
    title: '调价 A',
    description: '',
    target: 'shared' as const,
    status: 'closed' as const,
    revision: 2,
    candidateId: null,
    subscribers: [],
    autoMerge: null
  };
  /** 详情里拦截项所在的 A（同一条分支 t 上）。 */
  const onA = { id: 'a', title: '调价 A', status: 'closed' as const, taskId: 't', branch: 'Task' };
  /** 乙（r1）在 `prId` 上的退回修改。 */
  const sentBack = (prId: string) => ({
    id: `rc-${prId}`,
    prId,
    reviewerId: 'r1',
    source: 'source',
    candidateId: 'cand',
    stageId: 'review',
    decision: 'request_changes' as const,
    generation: 1,
    revision: 1,
    reason: '价格要再核对',
    at: 1
  });
  /** 审核者乙在成员列表里（名字写邮箱）。 */
  const withReviewer = (value: ReturnType<typeof setup>) =>
    (value.controller.snapshot as unknown as { members: unknown[] }).members.push({
      id: 'r1',
      email: 'r1@example.test',
      permissions: ['read', 'comment', 'review'],
      generation: 1
    });
  const reason = (root: Element, testid: string) => {
    const node = root.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)!;
    const text = root.querySelector<HTMLElement>(`#${node.getAttribute('aria-describedby')}`);
    return { disabled: node.getAttribute('aria-disabled'), code: text?.dataset['code'], text: text?.textContent };
  };
  /** B 页（审核中、合并预览是当前的），拦截项由 `governance` 给出。 */
  function pageB(governance: Partial<PullRequestDetail['governance']>) {
    const value = setup({ candidate: true, permissions: admin, author: 'u2' });
    value.loadAll();
    withReviewer(value);
    value.snapshot.prs.push(withdrawn);
    value.store.detail = {
      ...value.store.detail!,
      governance: { ...value.store.detail!.governance, ...governance }
    };
    return value;
  }

  it('B 页：拦截项在已撤回的 A 上时按变更请求分组，写明在哪一条（标题与状态）、有哪几项，并能打开它；没有撤销按钮（在 A 上撤销）；合并停用，原因写明拦在这条分支的另一条变更请求上', async () => {
    const value = pageB({
      blockers: [sentBack('a')],
      threads: [{ id: 't-a', prId: 'a' }],
      requests: [onA]
    });
    const root = value.draw();
    const group = root.querySelector<HTMLElement>('[data-testid="pr-blocking-request"][data-pr-id="a"]')!;
    expect(group.textContent).toContain('在变更请求「调价 A」（已关闭）上');
    expect(group.textContent).toContain('退回修改：r1@example.test — 价格要再核对');
    expect(group.textContent).toContain('1 条必须处理的讨论未解决');
    // 标题是用户内容，原样显示、不经词条表
    expect(group.querySelector('[data-user-content]')?.textContent).toBe('调价 A');
    expect(root.querySelectorAll('[data-testid="pr-dismiss"]')).toHaveLength(0);
    expect(reason(root, 'pr-merge')).toEqual({
      disabled: 'true',
      code: 'branch-blockers',
      text: '这条分支上另一条变更请求的退回修改尚未解除'
    });
    group.querySelector<HTMLButtonElement>('[data-testid="pr-blocking-open"]')!.click();
    await flush();
    expect(value.calls).toContain('load-pr:a');
    expect(value.view.selected).toBe('a');
  });

  it('另存出的分支上的这一条（ADMIN-US-262 AC#14）：拦截项在另存前的原分支「调价」的 A 上时，组标题写明分支与变更请求，能打开 A；合并停用的原因写明在另存前的原分支上（origin-blockers，只剩讨论时 origin-threads）；同一条分支上的照旧优先', async () => {
    const onOrigin = { id: 'a2', title: '调价 A', status: 'review' as const, taskId: 'orig', branch: '调价' };
    const value = pageB({ blockers: [sentBack('a2')], threads: [{ id: 't-a', prId: 'a2' }], requests: [onOrigin] });
    value.snapshot.prs.push({ ...withdrawn, id: 'a2', taskId: 'orig', status: 'review' });
    const root = value.draw();
    const group = root.querySelector<HTMLElement>('[data-testid="pr-blocking-request"][data-pr-id="a2"]')!;
    expect(group.textContent).toContain('在分支「调价」的变更请求「调价 A」（待审核）上');
    expect([...group.querySelectorAll('[data-user-content]')].map(node => node.textContent)).toEqual([
      '调价',
      '调价 A'
    ]);
    expect(group.textContent).toContain('1 条必须处理的讨论未解决');
    expect(reason(root, 'pr-merge')).toEqual({
      disabled: 'true',
      code: 'origin-blockers',
      text: '另存前的原分支上还有未解除的退回修改'
    });
    group.querySelector<HTMLButtonElement>('[data-testid="pr-blocking-open"]')!.click();
    await flush();
    expect(value.calls).toContain('load-pr:a2');
    expect(value.view.selected).toBe('a2');
    value.view.selected = 'pr';
    value.store.detail!.governance = { ...value.store.detail!.governance, blockers: [] };
    expect(reason(value.draw(), 'pr-merge')).toMatchObject({
      code: 'origin-threads',
      text: '另存前的原分支上还有未解决的必须处理讨论'
    });
    value.store.detail!.governance = {
      ...value.store.detail!.governance,
      blockers: [sentBack('a2'), sentBack('a')],
      requests: [onA, onOrigin]
    };
    expect(reason(value.draw(), 'pr-merge').code).toBe('branch-blockers');
  });

  it('来源链过长（RV-01a239c809df74599b501219fa5b274d）：详情写明来源链超过上限时合并停用，原因码 lineage-limit，写明来源链过长（超过 100 层），与服务端拒绝时的说法相同；排在退回修改与讨论之前', () => {
    const value = pageB({ lineageTooLong: true, blockers: [sentBack('a')], requests: [onA] });
    expect(reason(value.draw(), 'pr-merge')).toEqual({
      disabled: 'true',
      code: 'lineage-limit',
      text: '来源链过长（超过 100 层），无法合并'
    });
    value.store.detail!.governance = { ...value.store.detail!.governance, blockers: [], requests: [] };
    expect(reason(value.draw(), 'pr-merge').code).toBe('lineage-limit');
    value.store.detail!.governance = { ...value.store.detail!.governance };
    delete value.store.detail!.governance.lineageTooLong;
    expect(reason(value.draw(), 'pr-merge').disabled).toBeNull();
  });

  it('A 上只剩必须处理的讨论：合并原因是 branch-threads，打开即选中 A（讨论与清单同屏）；本条上的退回修改与讨论优先写成 blockers、threads', async () => {
    const value = pageB({
      threads: [{ id: 't-a', prId: 'a' }],
      requests: [onA]
    });
    let root = value.draw();
    expect(reason(root, 'pr-merge')).toMatchObject({
      code: 'branch-threads',
      text: '这条分支上另一条变更请求的必须处理讨论尚未解决'
    });
    root.querySelector<HTMLButtonElement>('[data-testid="pr-blocking-open"]')!.click();
    await flush();
    expect(value.view.selected).toBe('a');
    expect(value.calls).toContain('load-pr:a');
    value.view.selected = 'pr';
    value.store.detail!.governance = {
      ...value.store.detail!.governance,
      blockers: [sentBack('a'), sentBack('pr')],
      requests: [onA]
    };
    root = value.draw();
    expect(reason(root, 'pr-merge').code).toBe('blockers');
    expect(root.querySelectorAll('[data-testid="pr-dismiss"]')).toHaveLength(1);
    value.store.detail!.governance = { ...value.store.detail!.governance, blockers: [sentBack('a')] };
    value.store.detail!.governance.threads = [{ id: 'thread', prId: 'pr' }];
    expect(reason(value.draw(), 'pr-merge').code).toBe('branch-blockers');
    value.store.detail!.governance = { ...value.store.detail!.governance, blockers: [], requests: [] };
    expect(reason(value.draw(), 'pr-merge').code).toBe('threads');
  });

  it('已撤回的 A 页（分支还没合并）：记在 A 上的退回修改能撤销、写理由；讨论能标记已解决，没有回复；分支合并之后都没有', async () => {
    const value = setup({ status: 'closed', permissions: admin, author: 'u2' });
    value.loadAll();
    withReviewer(value);
    value.store.detail = {
      ...value.store.detail!,
      threads: [{ ...thread, required: true }],
      governance: {
        ...value.store.detail!.governance,
        blockers: [sentBack('pr')],
        threads: [{ id: 'thread', prId: 'pr' }]
      }
    };
    let root = value.draw();
    const field = root.querySelector<HTMLInputElement>('input[aria-label="审核或撤销理由"]')!;
    field.value = '乙已转岗，由管理员代为处理';
    root.querySelector<HTMLButtonElement>('[data-testid="pr-dismiss"]')!.click();
    await flush();
    expect(value.run).toHaveBeenCalledWith({
      type: 'dismiss',
      prId: 'pr',
      reviewerId: 'r1',
      expectedRevision: 0,
      reason: '乙已转岗，由管理员代为处理'
    });
    root = value.draw();
    expect(root.querySelectorAll('[data-testid="pr-reply"]')).toHaveLength(0);
    root.querySelector<HTMLButtonElement>('[data-testid="pr-resolve-thread"]')!.click();
    await flush();
    expect(value.run).toHaveBeenLastCalledWith({
      type: 'resolve_thread',
      threadId: 'thread',
      resolved: true,
      expectedRevision: 0
    });
    value.snapshot.prs.push({ ...withdrawn, id: 'done', status: 'merged' });
    expect(value.draw().querySelectorAll('[data-testid="pr-resolve-thread"]')).toHaveLength(0);
    expect(value.draw().querySelectorAll('[data-testid="pr-dismiss"]')).toHaveLength(0);
  });
});

describe('审核中本机还有未推送的修改（ADMIN-US-262 AC#5）', () => {
  const note = (root: Element) => root.querySelector<HTMLElement>('[data-testid="pr-unpushed-note"]');

  it('分支所有者在本机打开着这条分支、本机 ↑N 大于 0 时，变更请求页写明本机还有 N 项未推送、审核的仍是已推送的版本，读屏作为状态读出；↑N 随本机修改更新', () => {
    const local = { id: 't', unpushed: 1 };
    const value = setup({ candidate: true, local: () => local });
    let written = note(value.draw());
    expect(written?.textContent).toBe('本机还有 1 项未推送，审核的仍是已推送的版本');
    expect(written?.getAttribute('role')).toBe('status');
    local.unpushed = 2;
    written = note(value.draw());
    expect(written?.textContent).toBe('本机还有 2 项未推送，审核的仍是已推送的版本');
  });

  it('没有未推送、本机打开的是别的分支或没有打开分支、不是分支所有者、变更请求不在审核中时都不写', () => {
    const local = { id: 't', unpushed: 0 };
    const value = setup({ candidate: true, local: () => local });
    expect(note(value.draw())).toBeNull();
    local.unpushed = 2;
    local.id = 'other';
    expect(note(value.draw())).toBeNull();
    expect(note(setup({ candidate: true, local: () => null }).draw())).toBeNull();
    expect(note(setup({ candidate: true }).draw())).toBeNull();
    const notMine = setup({ candidate: true, local: () => ({ id: 't', unpushed: 2 }) });
    (notMine.snapshot.tasks[0] as unknown as { ownerId: string }).ownerId = 'u2';
    expect(note(notMine.draw())).toBeNull();
    for (const status of ['draft', 'closed', 'merged'] as const)
      expect(note(setup({ status, local: () => ({ id: 't', unpushed: 2 }) }).draw()), status).toBeNull();
  });

  it('英文界面经词条表翻译', () => {
    useTranslation((key, values) =>
      (collaborationEnglish[key.replace('collaboration.', '')] ?? key).replace(
        /\{(v\d+)\}/g,
        (_match, name: string) => values[name] ?? ''
      )
    );
    try {
      const value = setup({ candidate: true, local: () => ({ id: 't', unpushed: 3 }) });
      expect(note(value.draw())?.textContent).toBe(
        'This device has 3 unpushed changes; the review still covers the pushed versions'
      );
    } finally {
      useTranslation(undefined);
    }
  });
});

describe('批准由服务端归入阶段：没有阶段选择、在等前置阶段、各阶段计入的人与排除名单（ADMIN-US-263 步骤二）', () => {
  const reviewer: Permission[] = ['read', 'comment', 'review'];
  const admin: Permission[] = ['read', 'edit', 'comment', 'review', 'merge', 'manage'];
  const count = (root: Element, testid: string) => root.querySelectorAll(`[data-testid="${testid}"]`).length;
  /** 两个阶段：初审不指定审核人；复核在它之后，只指定 `designated`。 */
  const stages = (designated: string[]) => [
    { id: 'first', name: '初审', minimum: 1, reviewers: [], after: [] },
    { id: 'second', name: '复核', minimum: 1, reviewers: designated, after: ['first'] }
  ];
  /** 阶段进度（服务端归入的结果）。 */
  const progress = (id: string, name: string, approverIds: string[], minimum = 1) => ({
    id,
    name,
    minimum,
    approved: approverIds.length,
    approverIds,
    complete: approverIds.length >= minimum
  });
  /** 审核者 `reviewerId` 对当前预览的批准。 */
  const approval = (reviewerId: string, revision = 1) => ({
    id: `${reviewerId}-${revision}`,
    prId: 'pr',
    reviewerId,
    source: 'source',
    candidateId: 'cand',
    stageId: '',
    decision: 'approve' as const,
    generation: 1,
    revision,
    reason: '',
    at: revision
  });
  /** 成员列表里加上审核者（名字写邮箱）。 */
  const withMembers = (value: ReturnType<typeof setup>, ...ids: string[]) => {
    const members = (value.controller.snapshot as unknown as { members: unknown[] }).members;
    for (const id of ids)
      members.push({
        id,
        email: `${id}@example.test`,
        permissions: reviewer,
        generation: 1,
        active: true
      });
  };

  it('没有阶段选择：批准与退回修改的命令不带阶段标识', async () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2', stages: stages([]) });
    value.loadAll();
    const root = value.draw();
    expect(root.querySelector('select[aria-label="审批阶段"]')).toBeNull();
    expect(root.querySelector('[data-form-key="审批阶段"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-testid="pr-approve"]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-testid="pr-request-changes"]')!.click();
    await flush();
    const sent = value.run.mock.calls.map(([command]) => command as Record<string, unknown>);
    expect(sent.map(command => command['decision'])).toEqual(['approve', 'request_changes']);
    for (const command of sent) expect(command).not.toHaveProperty('stageId');
    expect(sent[0]).toMatchObject({ type: 'review', prId: 'pr', candidateId: 'cand', expectedSource: 'source' });
  });

  it('只在后续阶段合格、前置阶段还没完成：批准保留、停用，写明在等哪个阶段（stage-waiting），点了不发；退回修改照常', async () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2', stages: stages(['u1']) });
    value.loadAll();
    // 复核只指定我（u1），而初审还没完成；初审不指定审核人，所以我也在初审合格——先把初审改成只指定别人
    (
      value.controller.snapshot as unknown as { policy: { stages: { reviewers: string[] }[] } }
    ).policy.stages[0].reviewers = ['u9'];
    value.store.detail!.governance = {
      ...value.store.detail!.governance,
      stages: [progress('first', '初审', []), progress('second', '复核', [])]
    };
    const root = value.draw();
    const approve = root.querySelector<HTMLButtonElement>('[data-testid="pr-approve"]')!;
    const reason = root.querySelector<HTMLElement>(`#${approve.getAttribute('aria-describedby')}`)!;
    expect(approve.getAttribute('aria-disabled')).toBe('true');
    expect(reason.dataset['code']).toBe('stage-waiting');
    expect(reason.textContent).toBe('在等「初审」完成，之后才能批准');
    approve.click();
    await flush();
    expect(value.run).not.toHaveBeenCalled();
    const back = root.querySelector<HTMLButtonElement>('[data-testid="pr-request-changes"]')!;
    expect(back.getAttribute('aria-disabled')).toBeNull();
    // 初审完成之后可以批准
    value.store.detail!.governance = {
      ...value.store.detail!.governance,
      stages: [progress('first', '初审', ['u9']), progress('second', '复核', [])]
    };
    expect(value.draw().querySelector('[data-testid="pr-approve"]')!.getAttribute('aria-disabled')).toBeNull();
  });

  it('各阶段写明已有几人、还差几人与计入的人；暂不计入与已计入前一阶段的批准写明出路（AC#4 配置四）', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2', stages: stages(['r1']) });
    value.loadAll();
    withMembers(value, 'r1', 'r2');
    value.store.detail = {
      ...value.store.detail!,
      reviews: [approval('r1'), approval('r2')],
      governance: {
        ...value.store.detail!.governance,
        stages: [progress('first', '初审', ['r1']), progress('second', '复核', [])]
      }
    };
    const root = value.draw();
    const rows = [...root.querySelectorAll<HTMLElement>('[data-testid="pr-stage"]')];
    expect(rows.map(row => [row.dataset['stageId'], row.dataset['complete']])).toEqual([
      ['first', 'true'],
      ['second', 'false']
    ]);
    expect(rows[0].textContent).toContain('初审：已满足（已有 1 人）');
    expect(rows[0].textContent).toContain('计入此阶段：r1@example.test');
    expect(rows[1].textContent).toContain('复核：已有 0 人，还差 1 人');
    // 阶段名是工作台的配置，标作用户内容、不经翻译（ADMIN-US-228 AC#1）
    expect(rows.map(row => row.querySelector('p > span > [data-user-content]')?.textContent)).toEqual(['初审', '复核']);
    const hints = [...root.querySelectorAll<HTMLElement>('[data-testid="pr-stage-hint"]')];
    expect(
      hints.map(hint => [
        hint.closest<HTMLElement>('[data-testid="pr-stage"]')!.dataset['stageId'],
        hint.dataset['kind'],
        hint.textContent
      ])
    ).toEqual([
      ['first', 'full', '此阶段已满：r2@example.test 的批准已接受，暂不计入'],
      // r2 的批准已在等初审的空位：r1 现在再批准一次即改计入复核
      [
        'second',
        'counted-elsewhere',
        'r1@example.test 的批准已计入「初审」：r1@example.test 再批准一次即改计入这一阶段'
      ]
    ]);
  });

  it('已计入前一阶段的出路只在照做能改计入时写：有别的合格成员能补上初审时写另一名合格成员批准之后再批准一次；初审要 2 人、或照做之后仍改不过来时只写已计入哪个阶段（AC#4）', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2', stages: stages(['r1']) });
    value.loadAll();
    const snapshot = value.controller.snapshot as unknown as { policy: { stages: { minimum: number }[] } };
    withMembers(value, 'r1', 'x');
    const secondHints = (reviews: ReturnType<typeof approval>[], first: string[], minimum: number) => {
      snapshot.policy.stages[0].minimum = minimum;
      value.store.detail = {
        ...value.store.detail!,
        reviews,
        governance: {
          ...value.store.detail!.governance,
          stages: [progress('first', '初审', first, minimum), progress('second', '复核', [])]
        }
      };
      return [...value.draw().querySelectorAll<HTMLElement>('[data-testid="pr-stage-hint"]')]
        .filter(hint => hint.closest<HTMLElement>('[data-testid="pr-stage"]')!.dataset['stageId'] === 'second')
        .map(hint => [hint.dataset['kind'], hint.textContent]);
    };
    const counted = ['counted-elsewhere', 'r1@example.test 的批准已计入「初审」'];
    // 初审要 1 人、只有 r1 批准：x 还能批准初审
    expect(secondHints([approval('r1')], ['r1'], 1)).toEqual([
      [
        'counted-elsewhere',
        'r1@example.test 的批准已计入「初审」：「初审」另有一名合格成员批准之后，r1@example.test 再批准一次即改计入这一阶段'
      ]
    ]);
    // 初审要 2 人：x 批准之后 r1 再批准一次，按接受顺序 r1 仍落在初审
    expect(secondHints([approval('r1')], ['r1'], 2)).toEqual([counted]);
    // 照做之后（x 批准、r1 再批准一次）初审 x 与 r1 已满，复核仍没有人：没有别的合格成员能补上，不再重复那条出路
    expect(secondHints([approval('r1'), approval('x'), approval('r1', 2)], ['x', 'r1'], 2)).toEqual([counted]);
  });

  it('前置阶段的批准失效之后，后续阶段已接受的批准暂不计入：挂在那个阶段上写明等前置阶段完成后计入（waiting）', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2', stages: stages(['r2']) });
    value.loadAll();
    (
      value.controller.snapshot as unknown as { policy: { stages: { reviewers: string[] }[] } }
    ).policy.stages[0].reviewers = ['r9'];
    withMembers(value, 'r2', 'r9');
    const members = (value.controller.snapshot as unknown as { members: { id: string; active: boolean }[] }).members;
    members.find(member => member.id === 'r9')!.active = false;
    value.store.detail = {
      ...value.store.detail!,
      reviews: [approval('r9'), approval('r2')],
      governance: {
        ...value.store.detail!.governance,
        stages: [progress('first', '初审', []), progress('second', '复核', [])]
      }
    };
    const hints = [...value.draw().querySelectorAll<HTMLElement>('[data-testid="pr-stage-hint"]')];
    expect(
      hints.map(hint => [
        hint.closest<HTMLElement>('[data-testid="pr-stage"]')!.dataset['stageId'],
        hint.dataset['kind'],
        hint.textContent
      ])
    ).toEqual([['second', 'waiting', 'r2@example.test 的批准已接受，等前置阶段完成后计入此阶段']]);
  });

  it('在当前合并预览上手动填写过取值的成员：没有批准，写明原因；退回修改照常；只做了二选一的照常批准（AC#7 丙）', () => {
    const draw = (choice: 'custom' | 'target') => {
      const value = setup({ candidate: true, permissions: reviewer, author: 'u2', stages: stages([]) });
      value.loadAll();
      value.store.detail!.candidates['cand'] = {
        ...value.store.detail!.candidates['cand'],
        resolutions: [{ key: 'c/name', choice, ...(choice === 'custom' ? { value: '手填' } : {}) }],
        actorId: 'u1'
      };
      return value.draw();
    };
    const manual = draw('custom');
    expect(count(manual, 'pr-approve')).toBe(0);
    expect(count(manual, 'pr-request-changes')).toBe(1);
    const note = manual.querySelector<HTMLElement>('[data-testid="pr-review-ineligible"]')!;
    expect(note.dataset['reason']).toBe('manual-value');
    expect(note.textContent).toBe('你在当前合并预览上手动填写过取值，不能批准它');
    const chosen = draw('target');
    expect(count(chosen, 'pr-approve')).toBe(1);
    expect(count(chosen, 'pr-review-ineligible')).toBe(0);
  });

  it('撤销阻塞意见只对不在排除名单上的人出现：作者与在当前合并预览上手动填写过取值的人没有入口（C05 修订第 ⑥ 项）', () => {
    const blocked = (author: string, actorId: string, choice: 'custom' | 'target') => {
      const value = setup({ candidate: true, permissions: admin, author });
      value.loadAll();
      value.store.detail = {
        ...value.store.detail!,
        candidates: {
          cand: {
            ...value.store.detail!.candidates['cand'],
            resolutions: [{ key: 'c/name', choice, ...(choice === 'custom' ? { value: '手填' } : {}) }],
            actorId
          }
        },
        governance: {
          ...value.store.detail!.governance,
          blockers: [{ ...approval('r1'), decision: 'request_changes', reason: '再看看' }]
        }
      };
      return value.draw();
    };
    expect(count(blocked('u1', 'u3', 'target'), 'pr-dismiss')).toBe(0);
    expect(count(blocked('u2', 'u1', 'custom'), 'pr-dismiss')).toBe(0);
    expect(count(blocked('u2', 'u1', 'target'), 'pr-dismiss')).toBe(1);
    expect(count(blocked('u2', 'u3', 'custom'), 'pr-dismiss')).toBe(1);
  });
});

describe('详情页（D-33 起照 GitHub 分三个页签）、合并条件清单、离线、改动上评论与多名提及（ADMIN-US-263 步骤三）', () => {
  const reviewer: Permission[] = ['read', 'comment', 'review'];
  const merger: Permission[] = ['read', 'edit', 'comment', 'review', 'merge'];
  const testid = <T extends HTMLElement = HTMLElement>(root: Element, id: string) =>
    root.querySelector<T>(`[data-testid="${id}"]`);
  const all = (root: Element, id: string) => [...root.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  /** 团队页的成员列表（有效成员）。 */
  const members = (value: ReturnType<typeof setup>) =>
    (value.controller.snapshot as unknown as { members: Record<string, unknown>[] }).members;
  const person = (id: string, permissions: Permission[]) => ({
    id,
    email: `${id}@example.test`,
    permissions,
    generation: 1,
    active: true
  });
  /** 清单上的各项：条件键与状态，按 DOM 顺序。 */
  const conditions = (root: Element) =>
    all(root, 'merge-condition').map(item => [item.dataset['condition'], item.dataset['state']]);
  /** 入口的停用原因：aria-describedby 指向的那段文字与它的原因码。 */
  const reason = (root: Element, id: string) => {
    const node = testid(root, id)!;
    const described = node.getAttribute('aria-describedby');
    const text = described ? root.querySelector<HTMLElement>(`#${described}`) : null;
    return {
      disabled: node.getAttribute('aria-disabled'),
      code: text?.dataset['code'] ?? null,
      text: text?.textContent
    };
  };
  const conflict = { key: 'c/name', recordId: 'c', field: 'name', base: 'Base', source: 'Source', target: 'Target' };

  it('三个页签（D-33，GitHub 的 Conversation / Commits / Files changed，推翻 ADMIN-US-263 AC#1 的一屏）：页头三个页签共用；对话依次是说明、讨论、合并框与评论框，右侧栏在后；改动与版本各自一个页签；没有阶段选择', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2', stages: stagesFor('review') });
    value.loadAll();
    let root = value.draw();
    const tabs = all(root, 'pr-tab');
    expect(tabs.map(tab => [tab.dataset['tab'], tab.getAttribute('role'), tab.getAttribute('aria-selected')])).toEqual([
      ['conversation', 'tab', 'true'],
      ['commits', 'tab', 'false'],
      ['files', 'tab', 'false']
    ]);
    // 对话写讨论条数、改动写合并预览的改动数；版本要读来源分支的版本，不写
    expect(tabs.map(tab => tab.textContent)).toEqual(['对话 1', '版本', '改动 1']);
    expect(root.querySelector('[role="tabpanel"]')!.getAttribute('aria-labelledby')).toBe(tabs[0].id);
    expect(root.querySelector('select[aria-label="审批阶段"]')).toBeNull();
    // 视图本身就是详情元素（尺寸容器，当前页签记在 data-tab 上）
    expect(root.dataset['testid']).toBe('pr-detail');
    expect(root.className.split(' ')).toContain('@container');
    expect(root.dataset['tab']).toBe('conversation');
    const blocks = [
      'pr-header',
      'pr-description',
      'pr-discussions',
      'merge-checklist',
      'pr-comment-form',
      'pr-sidebar'
    ];
    const nodes = blocks.map(id => testid(root, id)!);
    expect(nodes.every(Boolean)).toBe(true);
    for (const [index, block] of nodes.slice(1).entries())
      expect(nodes[index].compareDocumentPosition(block) & 4, `${block.dataset['testid']} 在前一块之后`).toBe(4);
    expect(testid(testid(root, 'merge-checklist')!, 'pr-approve')).not.toBeNull();
    expect(testid(root, 'pr-discussions')!.querySelector('#thread-thread')).not.toBeNull();
    for (const id of ['pr-changes', 'pr-history']) expect(testid(root, id), id).toBeNull();
    // 改动页签：差异表，没有合并框与讨论；页头照旧
    value.view.tab = 'files';
    root = value.draw();
    expect(testid(testid(root, 'pr-changes')!, 'diff-table')).not.toBeNull();
    for (const id of ['merge-checklist', 'pr-discussions', 'pr-history', 'pr-sidebar'])
      expect(testid(root, id), id).toBeNull();
    expect(testid(root, 'pr-header')!.textContent).toContain('Rename');
    // 一级标题由外壳给出（ADMIN-US-291 AC#24）
    expect(root.querySelector('h1')).toBeNull();
    expect(testid(root, 'pr-header')!.querySelector('h2')?.textContent).toBe('Rename');
    // 版本页签
    value.view.tab = 'commits';
    root = value.draw();
    expect(testid(root, 'pr-history')).not.toBeNull();
    expect(testid(root, 'pr-changes')).toBeNull();
  });

  it('点页签切换并请求重绘；键盘左右键移动并把焦点放到新的页签上', () => {
    const redrawn: HTMLElement[] = [];
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2', redraw: root => redrawn.push(root) });
    value.loadAll();
    const root = value.draw();
    root.querySelector<HTMLElement>('[data-testid="pr-tab"][data-tab="files"]')!.click();
    expect(value.view.tab).toBe('files');
    expect(testid(redrawn.at(-1)!, 'pr-changes')).not.toBeNull();
    document.body.replaceChildren(redrawn.at(-1)!);
    const files = document.querySelector<HTMLElement>('[data-testid="pr-tab"][data-tab="files"]')!;
    files.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }) as unknown as Event);
    expect(value.view.tab).toBe('commits');
    document.body.replaceChildren();
  });

  it('页头（GitHub 详情页的标题区）：标题、状态胶囊与「谁请求把哪条分支合并进主干 · 修订 N」；已合并的写已合并进主干', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    const header = testid(value.draw(), 'pr-header')!;
    expect(header.querySelector('h2')!.textContent).toBe('Rename');
    expect(testid(header, 'pr-state')!.dataset['status']).toBe('review');
    expect(testid(header, 'pr-state')!.textContent).toBe('待审核');
    expect(testid(header, 'pr-state-line')!.textContent).toBe('待审核u2 请求把 Task 合并进 主干修订 3');
    const merged = setup({ candidate: true, permissions: reviewer, author: 'u2', status: 'merged' });
    merged.loadAll();
    expect(testid(testid(merged.draw(), 'pr-header')!, 'pr-state-line')!.textContent).toBe(
      '已合并u2 的 Task 已合并进 主干修订 3'
    );
  });

  it('对话页签的右侧栏：审核者（各阶段已有几人与计入的人、退回修改的人；没有阶段时无需审核）、分支、通知订阅与参与者', async () => {
    const value = setup({ candidate: true, permissions: merger, author: 'u2', stages: stagesFor('review') });
    value.loadAll();
    members(value).push(person('u2', merger), person('r1', reviewer));
    value.store.detail!.governance = {
      ...value.store.detail!.governance,
      blockers: [{ prId: 'pr', reviewerId: 'r1', reason: '再看看' }],
      stages: [{ id: 'review', name: '审核', minimum: 2, approved: 1, approverIds: ['u1'], complete: false }]
    } as never;
    value.store.detail!.reviews = [
      {
        id: 'r',
        prId: 'pr',
        reviewerId: 'r1',
        source: 'source',
        candidateId: 'cand',
        stageId: '',
        decision: 'request_changes',
        generation: 1,
        revision: 1,
        reason: '再看看',
        at: 5
      }
    ];
    const side = testid(value.draw(), 'pr-sidebar')!;
    const stage = testid(side, 'pr-side-stage')!;
    expect(stage.dataset['complete']).toBe('false');
    expect(stage.textContent).toBe('审核：1/2u1@example.test');
    expect(testid(side, 'pr-side-blocker')!.textContent).toBe('r1@example.test 退回修改');
    expect(testid(side, 'pr-side-branch')!.textContent).toContain('Task主干');
    expect(testid(side, 'pr-side-participants')!.querySelector('h2')!.textContent).toBe('3 位参与者');
    const subscribe = [...side.querySelectorAll('button')].find(node => node.textContent === '订阅通知')!;
    subscribe.click();
    await flush();
    expect(value.run).toHaveBeenLastCalledWith({ type: 'subscribe', prId: 'pr', subscribed: true });
    const free = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    free.loadAll();
    expect(testid(testid(free.draw(), 'pr-sidebar')!, 'pr-side-reviewers')!.textContent).toContain('无需审核');
  });

  it('时间线按时间穿插审核结论（批准、带理由的退回修改、撤销阻塞意见）；筛选不是全部时只列讨论', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    const review = (id: string, decision: 'approve' | 'request_changes' | 'dismiss', at: number, reason = '') => ({
      id,
      prId: 'pr',
      reviewerId: 'u1',
      source: 'source',
      candidateId: 'cand',
      stageId: '',
      decision,
      generation: 1,
      revision: 1,
      reason,
      at,
      ...(decision === 'dismiss' && { dismissedReviewerId: 'u1' })
    });
    value.store.detail!.reviews = [review('back', 'request_changes', 0, '名称不对'), review('ok', 'approve', 2)];
    const root = value.draw();
    const items = [
      ...testid(root, 'pr-discussions')!.querySelectorAll<HTMLElement>('article, [data-testid="pr-timeline-review"]')
    ];
    expect(items.map(node => node.dataset['decision'] ?? node.id)).toEqual([
      'request_changes',
      'thread-thread',
      'approve'
    ]);
    // 照 GitHub 的时间线：一行写谁、做了什么与何时，理由另起一块（不与合并框里「退回修改：〈谁〉 — 〈理由〉」同一句）
    expect(items[0].textContent).toContain('u1@example.test 退回修改');
    expect(items[0].textContent).not.toContain('退回修改：');
    expect(items[0].querySelector('[data-testid="pr-timeline-reason"]')!.textContent).toBe('名称不对');
    expect(items[0].querySelector('[data-testid="pr-timeline-reason"]')!.hasAttribute('data-user-content')).toBe(true);
    expect(items[2].textContent).toContain('u1@example.test 批准了');
    value.view.filter = 'open';
    expect(all(value.draw(), 'pr-timeline-review')).toEqual([]);
  });

  it('时间线在「全部」筛选下穿插 PR 生命周期事件（送审、关闭、重新打开、合并）：按时间排序，讨论与审核自身的审计事件不重复出现', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    const event = (id: string, action: string, at: number, details: Record<string, unknown> = {}): Audit => ({
      id,
      actorId: 'u2',
      action,
      operationId: 'op',
      at,
      details
    });
    value.store.prEvents = [
      event('e-pr', 'pr', 0),
      event('e-submit', 'submit', 3, { id: 'pr', title: '调价' }),
      event('e-thread', 'thread', 2),
      event('e-close', 'pr_state', 4, { status: 'closed' }),
      event('e-review', 'review', 6, { decision: 'approve' }),
      event('e-merge', 'merge', 8, { prId: 'pr' }),
      event('e-reply', 'reply', 9)
    ];
    members(value).push(person('u2', []));
    value.store.detail!.reviews = [
      {
        id: 'ok',
        prId: 'pr',
        reviewerId: 'u1',
        source: 'source',
        candidateId: 'cand',
        stageId: '',
        decision: 'approve',
        generation: 1,
        revision: 1,
        reason: '',
        at: 5
      }
    ];
    value.loadAll();
    const root = value.draw();
    const items = [
      ...testid(root, 'pr-discussions')!.querySelectorAll<HTMLElement>(
        'article, [data-testid="pr-timeline-review"], [data-testid="pr-timeline-event"]'
      )
    ];
    expect(items.map(node => node.dataset['decision'] ?? node.dataset['action'] ?? node.id)).toEqual([
      'pr',
      'thread-thread',
      'submit',
      'pr_state',
      'approve',
      'merge'
    ]);
    // 照 GitHub 的时间线：徽章 + 谁、做了什么与何时；句子与审计页同一份登记表
    const submitted = items.find(node => node.dataset['action'] === 'submit')!;
    expect(submitted.textContent).toContain('u2@example.test');
    expect(submitted.textContent).toContain('送审了变更请求');
    expect(submitted.querySelector('[data-testid="pr-timeline-event-badge"]')).not.toBeNull();
    expect(submitted.querySelector('time')).not.toBeNull();
    // 讨论、回复与审核结论由各自的区块呈现，审计里的同源事件不再进时间线
    expect(
      items.every(node => !['thread', 'reply', 'review', 'dismiss', 'candidate'].includes(node.dataset['action']!))
    ).toBe(true);
    // 筛选不是「全部」时不显示生命周期事件
    value.view.filter = 'open';
    expect(all(value.draw(), 'pr-timeline-event')).toEqual([]);
  });

  it('生命周期事件还有更早的没读到：「加载更早的变更请求动态」读上一页', async () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.store.prEvents = [
      { id: 'e-merge', actorId: 'u2', action: 'merge', operationId: 'op', at: 1, details: { prId: 'pr' } }
    ];
    value.store.prEventsEarlier = true;
    value.loadAll();
    const earlier = testid(value.draw(), 'pr-events-earlier')!;
    expect(earlier).not.toBeNull();
    earlier.click();
    await flush();
    expect(value.calls).toContain('earlier-pr-events');
  });

  it('讨论卡与页头可以复制链接：剪贴板写入带 thread 定位的地址，按钮短暂显示「已复制」', () => {
    const writeText = vi.fn();
    setClipboardWriter(writeText);
    try {
      const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
      value.loadAll();
      const root = value.draw();
      const threadCopy = testid(root, 'pr-thread-copy-link')!;
      expect(threadCopy).not.toBeNull();
      threadCopy.click();
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(String(writeText.mock.calls[0][0]).endsWith('/pull/pr?thread=thread')).toBe(true);
      expect(threadCopy.textContent).toBe('已复制');
      const headerCopy = testid(root, 'pr-copy-link')!;
      headerCopy.click();
      expect(writeText).toHaveBeenCalledTimes(2);
      expect(String(writeText.mock.calls[1][0]).endsWith('/pull/pr')).toBe(true);
      expect(headerCopy.textContent).toBe('已复制');
    } finally {
      setClipboardWriter(null);
    }
  });

  it('对话页签里已解决的讨论折叠成一行（照 GitHub），未解决的不折叠', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.store.detail!.threads = [
      { ...thread, resolved: true },
      { ...thread, id: 'open-thread', comments: [{ ...thread.comments[0]!, id: 'comment-2' }] }
    ];
    value.loadAll();
    const discussions = testid(value.draw(), 'pr-discussions')!;
    const collapsed = testid(discussions, 'pr-thread-collapsed')!;
    // 折叠行：已解决徽章与评论数，不渲染正文（未解决的讨论照常完整渲染）
    expect(collapsed.textContent).toContain('已解决');
    expect(collapsed.textContent).toContain('查看这条讨论的 1 条评论');
    expect(collapsed.textContent).not.toContain('Check the name');
    // 折叠容器带线程标识：通知与清单的定位能落在上面
    expect(collapsed.id).toBe('thread-thread');
    expect(collapsed.tagName).toBe('DETAILS');
    // 未解决的讨论仍是完整卡
    const articles = discussions.querySelectorAll('article[id^="thread-"]');
    expect(articles.length).toBe(1);
    expect(articles[0]!.id).toBe('thread-open-thread');
  });

  it('已解决的讨论展开（展开键打开）后渲染完整讨论，锚点、回复与评论都在', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.store.detail!.threads = [{ ...thread, resolved: true }];
    value.loadAll();
    value.open.add('thread-collapsed:thread');
    const collapsed = testid(value.draw(), 'pr-thread-collapsed')!;
    expect(collapsed.textContent).toContain('Check the name');
    expect(collapsed.querySelector('article#thread-thread')).not.toBeNull();
    expect(collapsed.querySelector('[data-testid="pr-reply"]')).not.toBeNull();
  });

  it('清单上的「查看讨论」落在已解决的折叠讨论上时先展开它', async () => {
    const value = setup({
      candidate: true,
      permissions: merger,
      author: 'u2',
      redraw: root => document.body.replaceChildren(root)
    });
    value.store.detail!.threads = [{ ...thread, resolved: true }];
    value.store.detail!.governance = {
      ...value.store.detail!.governance,
      threads: [{ id: 'thread', prId: 'pr' }]
    };
    value.loadAll();
    const root = value.draw();
    document.body.replaceChildren(root);
    const link = [...root.querySelectorAll('a')].find(node => node.textContent === '查看讨论')!;
    link.click();
    await flush();
    // 展开通知挂载层重绘（真实挂载重绘后由展开状态渲染完整讨论）；点击展开的不是先换回全部（筛选本来就是全部）
    expect(value.reveal).toHaveBeenCalled();
    expect(value.view.filter).toBe('all');
  });

  it('很长的说明折叠为三行，可以展开与收起；不长的说明直接全文显示', async () => {
    const value = setup({
      description: '第一行\n'.repeat(10) + '结尾',
      candidate: true,
      permissions: reviewer,
      author: 'u2'
    });
    value.loadAll();
    const root = value.draw();
    const prose = root.querySelector<HTMLElement>('[data-testid="pr-description"] p[data-user-content]')!;
    expect(prose.classList.contains('line-clamp-3')).toBe(true);
    const toggle = testid(root, 'pr-description-expand')!;
    toggle.click();
    await flush();
    expect(prose.classList.contains('line-clamp-3')).toBe(false);
    expect(toggle.textContent).toBe('收起说明');
    toggle.click();
    await flush();
    expect(prose.classList.contains('line-clamp-3')).toBe(true);
    expect(toggle.textContent).toBe('展开说明');
  });

  it('不长的说明没有展开按钮，全文可见', () => {
    const value = setup({ description: '一句话的说明', candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    const root = value.draw();
    expect(root.querySelector('[data-testid="pr-description"] p[data-user-content]')!.textContent).toBe('一句话的说明');
    expect(testid(root, 'pr-description-expand')).toBeNull();
  });

  it('详情、版本历史与改动的主体内容还没读到之前显示骨架屏', () => {
    // 详情页：详情整体还没读到
    const bare = setup({ candidate: true });
    bare.store.detail = undefined;
    const detailRoot = bare.draw();
    expect(testid(detailRoot, 'skeleton')).not.toBeNull();
    expect(detailRoot.querySelector('[data-testid="pr-description"]')).toBeNull();
    // 版本历史页签：提交历史还没读到
    const commits = setup({ candidate: true });
    commits.store.history = undefined;
    commits.view.tab = 'commits';
    expect(testid(commits.draw(), 'skeleton')).not.toBeNull();
    // 改动页签：详情还没带上候选
    const files = setup({ candidate: true });
    files.store.detail!.candidates = {};
    files.view.tab = 'files';
    expect(testid(files.draw(), 'skeleton')).not.toBeNull();
  });

  it('评论的「引用」把原文以引用前缀填进本线程的回复框，多条追加', async () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    const root = value.draw();
    const quote = testid(root, 'pr-comment-quote')!;
    expect(quote).not.toBeNull();
    quote.click();
    const reply = root.querySelector<HTMLTextAreaElement>('[data-form-key="reply:thread"]')!;
    expect(reply.value).toBe('> Check the name\n\n');
    await flush();
    quote.click();
    expect(reply.value).toBe('> Check the name\n\n> Check the name\n\n');
  });

  it('回复发送成功后清空回复框与提及勾选（草稿随清空保存，重绘后仍是空的）', async () => {
    const host = document.body;
    host.replaceChildren();
    const drafts = new FormDrafts(host);
    host.addEventListener('input', drafts.remember);
    host.addEventListener('change', drafts.remember);
    const value = setup({
      candidate: true,
      permissions: reviewer,
      author: 'u2',
      redraw: root => {
        host.replaceChildren(root);
        drafts.rememberDisclosures();
        drafts.restore('test');
      }
    });
    members(value).push(person('u3', reviewer));
    value.loadAll();
    const root = value.draw();
    host.replaceChildren(root);
    drafts.restore('test');
    const reply = root.querySelector<HTMLTextAreaElement>('[data-form-key="reply:thread"]')!;
    reply.value = '我的回复 @u3@example.test';
    reply.dispatchEvent(new Event('input', { bubbles: true }));
    testid(root, 'pr-reply')!.click();
    await flush();
    expect(value.run).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'reply',
        threadId: 'thread',
        body: '我的回复 @u3@example.test',
        mentions: ['u3']
      })
    );
    expect(reply.value).toBe('');
    const redrawn = value.draw();
    expect(redrawn.querySelector<HTMLTextAreaElement>('[data-form-key="reply:thread"]')!.value).toBe('');
  });

  it('评论框空内容时「发表评论」停用，输入后启用；Ctrl/Cmd+Enter 直接发表', async () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    const root = value.draw();
    const form = testid(root, 'pr-comment-form')!;
    const body = form.querySelector<HTMLTextAreaElement>('textarea')!;
    const submit = testid<HTMLButtonElement>(form, 'pr-comment')!;
    expect(submit.disabled).toBe(true);
    body.value = '整条意见';
    body.dispatchEvent(new Event('input', { bubbles: true }));
    expect(submit.disabled).toBe(false);
    const keydown = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true });
    body.dispatchEvent(keydown);
    await flush();
    expect(value.run).toHaveBeenCalledWith(expect.objectContaining({ type: 'thread', prId: 'pr', body: '整条意见' }));
  });

  it.each([false, true])('发表后下一帧只在焦点空闲时回到评论框（已移到批准按钮：%s）', async moved => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    const root = value.draw();
    const body = testid(root, 'pr-comment-form')!.querySelector<HTMLTextAreaElement>('textarea')!;
    const approve = testid<HTMLButtonElement>(root, 'pr-approve')!;
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    body.value = '整条意见';
    body.dispatchEvent(new Event('input', { bubbles: true }));
    testid(root, 'pr-comment')!.click();
    await flush();
    if (moved) approve.focus();
    for (const frame of frames) frame(0);
    expect(document.activeElement).toBe(moved ? approve : body);
  });

  it('不能标为必须处理的成员（没有审核权）发表评论：命令里的 required 是 false、不是缺着（服务端按结构拒绝缺字段）', async () => {
    const value = setup({ candidate: true, permissions: ['read', 'edit', 'comment'], author: 'u2', tab: 'files' });
    value.loadAll();
    // 改动行上的评论框：「必须处理」没有挂进页面，控件从没接入文档，ui-sdk 的 checked 读不到
    let root = value.draw();
    testid(root, 'change-comment')!.click();
    await flush();
    root = value.draw();
    const composer = testid(root, 'change-composer')!;
    expect(testid(composer, 'pr-comment-required')).toBeNull();
    const rowBody = composer.querySelector<HTMLTextAreaElement>('textarea')!;
    rowBody.value = '编辑者对这处的意见';
    rowBody.dispatchEvent(new Event('input', { bubbles: true }));
    testid(composer, 'pr-comment')!.click();
    await flush();
    expect(value.run).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'thread', body: '编辑者对这处的意见', required: false })
    );
    // 整条变更请求的评论框同理
    value.view.tab = 'conversation';
    root = value.draw();
    const form = testid(root, 'pr-comment-form')!;
    expect(testid(form, 'pr-comment-required')).toBeNull();
    const body = form.querySelector<HTMLTextAreaElement>('textarea')!;
    body.value = '编辑者对整条的意见';
    body.dispatchEvent(new Event('input', { bubbles: true }));
    testid(form, 'pr-comment')!.click();
    await flush();
    expect(value.run).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'thread', recordId: null, body: '编辑者对整条的意见', required: false })
    );
  });

  it('改动行上的评论发送成功后收起，重新打开时输入是空的', async () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2', tab: 'files' });
    value.loadAll();
    let root = value.draw();
    const entry = testid(root, 'change-comment')!;
    entry.click();
    await flush();
    root = value.draw();
    const composer = testid(root, 'change-composer')!;
    const body = composer.querySelector<HTMLTextAreaElement>('textarea')!;
    body.value = '这处不对';
    body.dispatchEvent(new Event('input', { bubbles: true }));
    testid(composer, 'pr-comment')!.click();
    await flush();
    expect(value.run).toHaveBeenCalledWith(expect.objectContaining({ type: 'thread', body: '这处不对' }));
    expect(testid(value.draw(), 'change-composer')).toBeNull();
    // 重新打开同一处：输入是空的，不再带回发送过的文字
    testid(value.draw(), 'change-comment')!.click();
    await flush();
    const again = testid(value.draw(), 'change-composer')!;
    expect(again.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('');
  });

  it('详情页的页签栏吸顶（照 GitHub 滚动时间线时页签保持可见）', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    const tabs = value.draw().querySelector<HTMLElement>('[role="tablist"][aria-label="变更请求页签"]')!;
    expect(tabs.classList.contains('sticky')).toBe(true);
    expect(tabs.classList.contains('top-0')).toBe(true);
  });

  it('页头与右侧栏的分支胶囊链到分支页（照 GitHub 的分支链接），列表行里的分支胶囊不是链接', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    const root = value.draw();
    const headerLink = testid(root, 'pr-state-line')!.querySelector<HTMLAnchorElement>('a[href="/branches"]');
    expect(headerLink).not.toBeNull();
    headerLink!.click();
    expect(value.navigate).toHaveBeenCalledWith('/branches');
    const sideLink = testid(root, 'pr-side-branch')!.querySelector('a[href="/branches"]');
    expect(sideLink).not.toBeNull();
    // 列表页的行说明里分支胶囊不是链接（列表行点标题才进详情）
    value.view.selected = null;
    const list = value.draw();
    expect(list.querySelector('[data-testid="pull-row"] a[href="/branches"]')).toBeNull();
  });

  it('列表行带头像（照 GitHub 列表的作者头像）', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    value.view.selected = null;
    const row = testid(value.draw(), 'pull-row')!;
    expect(row.querySelector('span[aria-hidden="true"]')?.textContent?.trim()).toBe('U');
  });

  it('版本页签：打开时才读取来源分支的版本与历史合并预览', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    value.draw();
    expect(value.branches).toEqual([]);
    value.view.tab = 'commits';
    const root = value.draw();
    expect(value.branches).toEqual([{ prId: 'pr' }]);
    expect(testid(root, 'pr-history')!.querySelector('[data-commit-id="source"]')).not.toBeNull();
    expect(root.querySelector('[data-disclosure-key="candidate-history:pr"]')).not.toBeNull();
  });

  it('来源分支是更新出来的：版本历史旁有「更新前的历史」，打开只读对话框列出被接替的那条（ADMIN-US-257 AC#3）；没有更新过时没有', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2', tab: 'commits' });
    value.loadAll();
    expect(testid(value.draw(), 'pr-prior-history')).toBeNull();
    const snapshot = (value.view as unknown as { controller: CollaborationController }).controller.snapshot!;
    const source = snapshot.tasks[0];
    snapshot.tasks.splice(
      0,
      1,
      { ...source, succeededFrom: 'old' },
      {
        ...source,
        id: 'old',
        head: 'old-head',
        succeededFrom: null
      }
    );
    Object.assign((value.view as unknown as { controller: object }).controller, {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      versionFacts: () => new Map(),
      historyBranches: () => undefined
    });
    const root = value.draw();
    document.body.append(root);
    testid(root, 'pr-prior-history')!.click();
    const dialog = document.querySelector<HTMLElement>('[data-testid="prior-history-dialog"]')!;
    expect(dialog.dataset['taskId']).toBe('old');
    expect(value.branches).toContainEqual({ taskId: 'old' });
    dialog.remove();
    root.remove();
  });

  it('从历史打开变更请求（show 带 history）：落在版本页签；不带时回到对话页签', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    value.view.show('pr', 'history');
    expect(value.view.tab).toBe('commits');
    expect(testid(value.draw(), 'pr-history')).not.toBeNull();
    value.view.show('pr');
    expect(value.view.tab).toBe('conversation');
  });

  it('离线：已读内容照常显示并写明离线；批准、退回修改、合并与评论保留但停用并读出离线原因，点击不发命令（AC#1）', async () => {
    const value = setup({ candidate: true, permissions: merger, author: 'u2' });
    value.loadAll();
    (value.controller as unknown as { online: boolean }).online = false;
    const root = value.draw();
    const note = testid(root, 'pr-offline')!;
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent).toBe('当前离线：联网后再试，离线时不会发出请求');
    // 已读到的内容照常可读
    expect(root.querySelector('#thread-thread')).not.toBeNull();
    const gated = ['pr-approve', 'pr-request-changes', 'pr-merge', 'pr-comment', 'pr-reply'];
    for (const id of gated) {
      expect(reason(root, id), id).toMatchObject({
        disabled: 'true',
        code: 'offline',
        text: '当前离线：联网后再试，离线时不会发出请求'
      });
    }
    // 评论框离线停用是 aria-disabled（保留、停用、读出原因），不是原生 disabled：空评论框的发表按钮
    // 仍可点击，点击不发命令、焦点移到离线说明（原生 disabled 会吞掉点击，读屏与键盘都到不了说明）。
    // 点击处理器在执行期间会短暂自旋置 disabled，故在点击之前查属性；焦点要挂在文档上才生效
    expect(testid<HTMLButtonElement>(root, 'pr-comment')!.disabled).toBe(false);
    document.body.replaceChildren(root);
    for (const id of gated) {
      for (const node of all(root, id)) node.click();
    }
    await flush();
    expect(document.activeElement).toBe(testid(root, 'pr-offline'));
    expect(value.run).not.toHaveBeenCalled();
    // 改动页签：差异表照常可读，行上的评论保留、停用；离线说明在页头，三个页签都有
    value.view.tab = 'files';
    const files = value.draw();
    expect(testid(files, 'diff-table')).not.toBeNull();
    expect(testid(files, 'pr-offline')).not.toBeNull();
    expect(reason(files, 'change-comment')).toMatchObject({ disabled: 'true', code: 'offline' });
    for (const node of all(files, 'change-comment')) node.click();
    await flush();
    expect(value.run).not.toHaveBeenCalled();
    expect(testid(value.draw(), 'change-composer')).toBeNull();
    value.view.tab = 'conversation';
    // 不排队：联网之后不会自动发出
    (value.controller as unknown as { online: boolean }).online = true;
    const online = value.draw();
    await flush();
    expect(value.run).not.toHaveBeenCalled();
    expect(testid(online, 'pr-offline')).toBeNull();
    expect(reason(online, 'pr-approve').disabled).toBeNull();
    // 「撤销此阻塞意见」同样保留、停用并读出离线原因，点击不发命令（计划步骤三：批准、退回、合并、撤销、评论、回复与解决）
    const manager = setup({ candidate: true, permissions: ['read', 'comment', 'review', 'manage'], author: 'u2' });
    manager.loadAll();
    manager.store.detail!.governance = {
      ...manager.store.detail!.governance,
      blockers: [{ prId: 'pr', reviewerId: 'r1', reason: '再看看' }]
    } as never;
    (manager.controller as unknown as { online: boolean }).online = false;
    const blocked = manager.draw();
    expect(reason(blocked, 'pr-dismiss')).toMatchObject({
      disabled: 'true',
      code: 'offline',
      text: '当前离线：联网后再试，离线时不会发出请求'
    });
    testid(blocked, 'pr-dismiss')!.click();
    await flush();
    expect(manager.run).not.toHaveBeenCalled();
  });

  it('合并条件清单四种状态逐项写明，按钮停用、原因写第一项未满足的条件，点它聚焦那一项（AC#2）', async () => {
    const stages = [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }];
    const draw = (edit: (value: ReturnType<typeof setup>) => void) => {
      const value = setup({ candidate: true, permissions: merger, author: 'u2', stages });
      value.loadAll();
      members(value).push(person('u2', merger), person('r1', reviewer));
      value.store.detail!.governance = {
        ...value.store.detail!.governance,
        stages: [{ id: 'review', name: '审核', minimum: 1, approved: 0, approverIds: [], complete: false }]
      };
      edit(value);
      const root = value.draw();
      document.body.replaceChildren(root);
      return { value, root };
    };
    // 状态一：有 1 处未解决的冲突
    const conflicted = draw(value => {
      value.store.detail!.candidates['cand'] = { ...value.store.detail!.candidates['cand'], conflicts: [conflict] };
    });
    expect(conditions(conflicted.root)).toEqual([
      ['status', 'met'],
      ['preview', 'met'],
      ['conflicts', 'unmet'],
      ['checks', 'met'],
      ['changes', 'met'],
      ['lineage', 'met'],
      ['blockers', 'met'],
      ['threads', 'met'],
      ['stages', 'unmet']
    ]);
    const item = (root: Element, key: string) => root.querySelector<HTMLElement>(`#merge-condition-${key}`)!;
    expect(item(conflicted.root, 'conflicts').textContent).toContain('还有 1 处未解决的冲突');
    expect(item(conflicted.root, 'conflicts').getAttribute('tabindex')).toBe('-1');
    expect(reason(conflicted.root, 'pr-merge')).toMatchObject({
      disabled: 'true',
      code: 'conflicts',
      text: '还有未解决的冲突'
    });
    testid(conflicted.root, 'pr-merge')!.click();
    await flush();
    expect(document.activeElement).toBe(item(conflicted.root, 'conflicts'));
    // 每项用文字加图标标明状态
    expect(item(conflicted.root, 'conflicts').querySelector('svg')).not.toBeNull();
    // 状态二：冲突已解决、有 1 项检查未通过
    const failing = draw(value => {
      value.store.detail!.candidates['cand'] = {
        ...value.store.detail!.candidates['cand'],
        checks: [{ recordId: 'c', field: 'name', message: '名称不能重复' }]
      };
    });
    expect(item(failing.root, 'checks').dataset['state']).toBe('unmet');
    expect(item(failing.root, 'checks').textContent).toContain('1 项检查未通过');
    expect(reason(failing.root, 'pr-merge')).toMatchObject({ code: 'checks', text: '最终结果检查未通过' });
    // 检查未通过的那条在改动页签里就地标出
    failing.value.view.tab = 'files';
    expect(testid(testid(failing.value.draw(), 'pr-changes')!, 'diff-check-issue')!.textContent).toBe('名称不能重复');
    // 状态三：1 条未解除的退回修改（写明是谁）与 1 条未解决的必须处理的讨论（写明条数，可跳到那条讨论）
    const blocked = draw(value => {
      value.store.detail!.threads = [{ ...thread, required: true }];
      value.store.detail!.governance = {
        ...value.store.detail!.governance,
        blockers: [{ prId: 'pr', reviewerId: 'r1', reason: '再看看' }],
        threads: [{ id: 'thread', prId: 'pr' }]
      } as never;
    });
    expect(item(blocked.root, 'blockers').dataset['state']).toBe('unmet');
    expect(item(blocked.root, 'blockers').textContent).toContain('r1@example.test');
    expect(item(blocked.root, 'threads').dataset['state']).toBe('unmet');
    expect(item(blocked.root, 'threads').textContent).toContain('1 条必须处理的讨论未解决');
    const link = item(blocked.root, 'threads').querySelector<HTMLAnchorElement>('a[data-thread-id="thread"]')!;
    expect(link.textContent).toBe('查看讨论');
    // 新标签页里打开的是这条变更请求并定位到讨论（ADMIN-US-291 AC#20）：只写片段时会按 <base href> 落到站点根
    expect(link.getAttribute('href')).toBe('/pull/pr?thread=thread');
    const newTab = new window.MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true });
    link.dispatchEvent(newTab as unknown as Event);
    expect(newTab.defaultPrevented).toBe(false);
    expect(reason(blocked.root, 'pr-merge')).toMatchObject({ code: 'blockers', text: '存在未解除的退回修改' });
    testid(blocked.root, 'pr-merge')!.click();
    await flush();
    expect(document.activeElement).toBe(item(blocked.root, 'blockers'));
    // 状态四：以上都已处理，只差 1 人批准；阶段写明已有几人、还差几人
    const waiting = draw(() => undefined);
    expect(conditions(waiting.root).filter(([, state]) => state !== 'met')).toEqual([['stages', 'unmet']]);
    expect(item(waiting.root, 'stages').textContent).toContain('审核：已有 0 人，还差 1 人');
    expect(reason(waiting.root, 'pr-merge')).toMatchObject({ code: 'approval', text: '缺少当前合并预览的有效批准' });
    // 补上那 1 人的批准之后按钮可用
    const approved = draw(value => {
      value.store.detail!.reviews = [
        {
          id: 'a1',
          prId: 'pr',
          reviewerId: 'r1',
          source: 'source',
          candidateId: 'cand',
          stageId: '',
          decision: 'approve',
          generation: 1,
          revision: 1,
          reason: '',
          at: 2
        }
      ];
      value.store.detail!.governance = {
        ...value.store.detail!.governance,
        stages: [{ id: 'review', name: '审核', minimum: 1, approved: 1, approverIds: ['r1'], complete: true }]
      };
    });
    expect(conditions(approved.root).every(([, state]) => state === 'met')).toBe(true);
    expect(reason(approved.root, 'pr-merge')).toEqual({ disabled: null, code: null, text: undefined });
    testid(approved.root, 'pr-merge')!.click();
    await flush();
    expect(approved.value.run).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'merge', prId: 'pr', candidateId: 'cand' })
    );
  });

  it('已合并的变更请求：清单不再逐项判定，只写明已合并——没有「未满足」的审核状态与等前面条件的各项，也没有结论动作', () => {
    const stages = [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }];
    const value = setup({
      candidate: true,
      permissions: [...merger, 'manage'],
      author: 'u2',
      status: 'merged',
      stages
    });
    value.loadAll();
    value.store.detail!.governance = {
      ...value.store.detail!.governance,
      blockers: [{ prId: 'pr', reviewerId: 'r1', reason: '再看看' }],
      stages: [{ id: 'review', name: '审核', minimum: 1, approved: 1, approverIds: ['r1'], complete: true }]
    } as never;
    const root = value.draw();
    const checklist = testid(root, 'merge-checklist')!;
    expect(all(checklist, 'merge-condition')).toEqual([]);
    const note = testid(checklist, 'merge-checklist-merged')!;
    expect(note.textContent).toBe('变更请求已合并，合并条件不再判定');
    expect(checklist.textContent).not.toContain('未满足');
    expect(checklist.textContent).not.toContain('等前面的条件满足后判定');
    for (const id of ['pr-approve', 'pr-request-changes', 'pr-merge', 'pr-dismiss'])
      expect(testid(root, id), id).toBeNull();
    // 已关闭（已撤回）的不同：可以重新打开，清单照常写明不在审核中，退回修改照常列出、可以撤销（ADMIN-US-262 AC#13）
    const closed = setup({ candidate: true, permissions: [...merger, 'manage'], author: 'u2', status: 'closed' });
    closed.loadAll();
    expect(conditions(closed.draw())[0]).toEqual(['status', 'unmet']);
  });

  it('检查落在改动里不成行的字段上（新增时留空的必填名称）：写在那条记录的首行并带字段标签，不只写在清单里（AC#1）', () => {
    const value = setup({ candidate: true, permissions: merger, author: 'u2', tab: 'files' });
    value.loadAll();
    value.store.candidates['cand'] = {
      ...value.store.candidates['cand'],
      records: { ...records('Final'), fresh: { entity: 'AssetCategory', fields: { description: '没有名称' } } }
    };
    value.store.detail!.candidates['cand'] = {
      ...value.store.detail!.candidates['cand'],
      checks: [{ recordId: 'fresh', field: 'name', message: '必填文本不能为空' }]
    };
    const root = value.draw();
    const fresh = root.querySelector<HTMLElement>(
      '[data-testid="pr-changes"] [data-testid="diff-record"][data-record-id="fresh"]'
    )!;
    expect(fresh.querySelector('[data-testid="diff-field"][data-field="name"]')).toBeNull();
    expect(
      [...fresh.querySelector('tr')!.querySelectorAll('[data-testid="diff-check-issue"]')].map(node => node.textContent)
    ).toEqual(['分类名：必填文本不能为空']);
  });

  it('清单上的「查看讨论」：讨论筛选把那条讨论藏起来时（当前版本、我参与的）先换回全部再跳过去并聚焦（AC#2）', () => {
    for (const filter of ['current', 'mine']) {
      const value = setup({
        candidate: true,
        permissions: merger,
        author: 'u2',
        redraw: root => document.body.replaceChildren(root)
      });
      value.loadAll();
      // 必须处理的讨论锚在更早的一份合并预览上（历史位置），由别人发起：筛选「当前版本」「我参与的」都看不到它
      value.store.detail!.threads = [
        {
          ...thread,
          candidateId: 'older',
          required: true,
          comments: [{ ...thread.comments[0], authorId: 'u2' }]
        }
      ];
      value.store.detail!.governance = {
        ...value.store.detail!.governance,
        threads: [{ id: 'thread', prId: 'pr' }]
      } as never;
      value.view.filter = filter;
      document.body.replaceChildren(value.draw());
      expect(document.getElementById('thread-thread'), filter).toBeNull();
      document.querySelector<HTMLAnchorElement>('#merge-condition-threads a[data-thread-id="thread"]')!.click();
      expect(value.view.filter, filter).toBe('all');
      expect(document.activeElement?.id, filter).toBe('thread-thread');
    }
  });

  it('合并预览没有改动时「有改动」一项未满足，合并停用写明没有改动（empty）；内容没读到时这一项等待中', () => {
    const value = setup({ candidate: true, permissions: merger, author: 'u2' });
    let root = value.draw();
    expect(root.querySelector<HTMLElement>('#merge-condition-changes')!.dataset['state']).toBe('waiting');
    value.loadAll();
    value.store.candidates = { cand: { ...candidateSummary, records: records('Target') } };
    root = value.draw();
    expect(root.querySelector<HTMLElement>('#merge-condition-changes')!.dataset['state']).toBe('unmet');
    expect(reason(root, 'pr-merge')).toMatchObject({
      code: 'empty',
      text: '合并预览没有改动：分支上的修改已全部在主干上，可以关闭这条变更请求'
    });
  });

  it('阶段没有还能批准的成员：持有 manage 的看到邀请审核者与修改主干保护，其余看到管理员名单（AC#3）', async () => {
    const stages = [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }];
    const manager: Permission[] = ['read', 'edit', 'comment', 'manage'];
    const draw = (permissions: Permission[], extra: ReturnType<typeof person>[] = []) => {
      const value = setup({ candidate: true, permissions, author: 'u2', stages });
      value.loadAll();
      // 唯一持有审核权的是作者（在排除名单上）；我持有 manage 但没有审核权
      members(value).splice(0, 1, person('u1', manager), person('u2', reviewer), ...extra);
      value.store.detail!.governance = {
        ...value.store.detail!.governance,
        stages: [{ id: 'review', name: '审核', minimum: 1, approved: 0, approverIds: [], complete: false }]
      };
      return { value, root: value.draw() };
    };
    const admin = draw(manager);
    expect(testid(admin.root, 'stage-no-approver')!.textContent).toBe('当前没有可以批准此变更的成员');
    expect(testid(admin.root, 'stage-approvers')).toBeNull();
    expect(testid(admin.root, 'stage-admins')).toBeNull();
    testid(admin.root, 'stage-outlet-invite')!.click();
    testid(admin.root, 'stage-outlet-protection')!.click();
    await flush();
    expect(admin.value.navigate.mock.calls).toEqual([['/invite'], ['/protection']]);
    expect(admin.root.textContent).not.toContain('直接推送');
    // 编辑者：同样的说明与管理员名单，没有两个出路
    const editor = draw(['read', 'edit', 'comment']);
    expect(testid(editor.root, 'stage-no-approver')).not.toBeNull();
    expect(testid(editor.root, 'stage-outlet-invite')).toBeNull();
    expect(testid(editor.root, 'stage-outlet-protection')).toBeNull();
    expect(testid(editor.root, 'stage-admins')!.textContent).toContain('u1@example.test');
    // 有了合格的审核者：列出还能批准的成员
    const staffed = draw(manager, [person('u3', reviewer)]);
    expect(testid(staffed.root, 'stage-no-approver')).toBeNull();
    expect(testid(staffed.root, 'stage-approvers')!.textContent).toContain('u3@example.test');
    // 离线时不推断
    (staffed.value.controller as unknown as { online: boolean }).online = false;
    const offline = staffed.value.draw();
    expect(testid(offline, 'stage-approvers')).toBeNull();
    expect(testid(offline, 'stage-no-approver')).toBeNull();
  });

  it('评论与回复里输入 @ 可选有查看权的成员；通知收件人由正文里的邮箱提及计算（AC#8）', async () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    members(value).splice(
      0,
      1,
      person('u1', reviewer),
      person('u3', merger),
      person('u4', ['read', 'edit', 'comment']),
      person('u5', ['edit', 'comment']),
      { ...person('u6', reviewer), active: false }
    );
    value.view.tab = 'files';
    let root = value.draw();
    expect(root.querySelector('input[aria-label="记录标识（留空为变更请求讨论）"]')).toBeNull();
    expect(root.querySelector('input[aria-label="字段名（可选）"]')).toBeNull();
    expect(root.querySelector('[data-testid="pr-mention"]')).toBeNull();
    const entries = all(root, 'change-comment');
    expect(entries.map(node => [node.dataset['recordId'], node.dataset['field'] ?? null])).toEqual([
      ['c', null],
      ['c', 'name']
    ]);
    entries[1].click();
    root = value.draw();
    const composer = testid(root, 'change-composer')!;
    expect(composer.closest('[data-testid="diff-record"]')).not.toBeNull();
    expect(composer.textContent).toContain('Final · 分类名');
    expect(testid(composer, 'pr-mention')).toBeNull();
    const composerBody = composer.querySelector<HTMLTextAreaElement>('textarea')!;
    // 多行文本框不支持 aria-expanded，也不能改成 combobox（ADMIN-US-291 AC#22）：展开与否由活动选项读出
    expect(composerBody.hasAttribute('aria-expanded')).toBe(false);
    expect(composerBody.hasAttribute('role')).toBe(false);
    composerBody.value = '分类名要统一，@u3';
    composerBody.setSelectionRange(composerBody.value.length, composerBody.value.length);
    composerBody.dispatchEvent(new Event('input', { bubbles: true }));
    const suggestions = testid(composer, 'pr-mention-suggestions')!;
    expect(suggestions.classList.contains('hidden')).toBe(false);
    expect(composerBody.hasAttribute('aria-expanded')).toBe(false);
    expect(composerBody.getAttribute('aria-activedescendant')).toBe(testid(suggestions, 'pr-mention-option')!.id);
    expect(all(suggestions, 'pr-mention-option').map(option => option.dataset['memberId'])).toEqual(['u3']);
    expect(composer.querySelector('[data-testid="pr-mention-option"][data-member-id="u5"]')).toBeNull();
    expect(composer.querySelector('[data-testid="pr-mention-option"][data-member-id="u6"]')).toBeNull();
    composerBody.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }) as unknown as Event
    );
    expect(composerBody.value).toBe('分类名要统一，@u3@example.test ');
    // 没有匹配的成员时列表里也要有一个选项（停用的），不能只剩一段文字
    composerBody.value += '@nobody';
    composerBody.setSelectionRange(composerBody.value.length, composerBody.value.length);
    composerBody.dispatchEvent(new Event('input', { bubbles: true }));
    const options = [...suggestions.querySelectorAll('[role="option"]')];
    expect(options.map(option => [option.textContent, option.getAttribute('aria-disabled')])).toEqual([
      ['没有匹配的可提及成员', 'true']
    ]);
    expect(suggestions.children).toHaveLength(1);
    composerBody.value = composerBody.value.replace('@nobody', '@u');
    composerBody.setSelectionRange(composerBody.value.length, composerBody.value.length);
    composerBody.dispatchEvent(new Event('input', { bubbles: true }));
    expect(
      all(testid(composer, 'pr-mention-suggestions')!, 'pr-mention-option').map(option => option.dataset['memberId'])
    ).toEqual(['u3', 'u4']);
    composerBody.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }) as unknown as Event
    );
    composerBody.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }) as unknown as Event
    );
    testid(composer, 'pr-comment')!.click();
    await flush();
    expect(value.run).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'thread',
        prId: 'pr',
        candidateId: 'cand',
        recordId: 'c',
        field: 'name',
        body: '分类名要统一，@u3@example.test @u4@example.test ',
        required: false,
        mentions: ['u3', 'u4']
      })
    );
    expect(testid(value.draw(), 'change-composer')).toBeNull();

    value.view.tab = 'conversation';
    root = value.draw();
    const general = testid(root, 'pr-comment-form')!;
    const generalBody = general.querySelector<HTMLTextAreaElement>('textarea[aria-label="新评论"]')!;
    generalBody.value = '整体看过了 @u4@example.test';
    generalBody.dispatchEvent(new Event('input', { bubbles: true }));
    testid(general, 'pr-comment')!.click();
    await flush();
    expect(value.run).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'thread',
        recordId: null,
        field: null,
        body: '整体看过了 @u4@example.test',
        mentions: ['u4']
      })
    );
    const replyThread = root.querySelector<HTMLElement>('#thread-thread')!;
    const replyBody = replyThread.querySelector<HTMLTextAreaElement>('textarea')!;
    replyBody.value = '同意 @u3@example.test';
    replyBody.dispatchEvent(new Event('input', { bubbles: true }));
    testid(replyThread, 'pr-reply')!.click();
    await flush();
    expect(value.run).toHaveBeenLastCalledWith({
      type: 'reply',
      threadId: 'thread',
      body: '同意 @u3@example.test',
      mentions: ['u3']
    });
  });

  it('讨论定位写记录显示名加字段标签，点定位回到改动里那一行（AC#8）', () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    value.store.detail!.threads = [
      thread,
      { ...thread, id: 'record', field: null },
      { ...thread, id: 'whole', recordId: null, field: null }
    ];
    let root = value.draw();
    const anchor = (id: string) => root.querySelector<HTMLElement>(`#thread-${id} [data-testid="thread-anchor"]`)!;
    expect(anchor('thread').textContent).toBe('Final · 分类名');
    expect(anchor('record').textContent).toBe('Final');
    expect(anchor('whole').textContent).toBe('整条变更请求');
    expect(root.querySelector('#thread-whole [data-testid="thread-locate"]')).toBeNull();
    // 定位里不出现记录标识与字段的内部名
    expect(anchor('thread').textContent).not.toMatch(/\bc\b|\bname\b/);
    root.querySelector<HTMLButtonElement>('#thread-thread [data-testid="thread-locate"]')!.click();
    root = value.draw();
    const row = root.querySelector<HTMLElement>('[data-record-id="c"] [data-testid="diff-field"][data-field="name"]')!;
    expect(row.dataset['highlighted']).toBe('true');
  });

  // 提及后面紧跟的标点不算邮箱的一部分；原先用 `[…]+$` 的正则去尾，正文里一长串 `!` 后跟别的字符时按平方回溯
  // （CodeQL js/polynomial-redos），三万个 `!` 就要好几秒，发评论时界面卡住
  it('提及后的结尾标点去掉再按邮箱解析；一长串标点后跟别的字符时发评论不卡', async () => {
    const value = setup({ candidate: true, permissions: reviewer, author: 'u2' });
    value.loadAll();
    members(value).splice(
      0,
      1,
      person('u1', reviewer),
      person('u3', merger),
      person('u4', ['read', 'edit', 'comment'])
    );
    value.view.tab = 'conversation';
    const root = value.draw();
    const general = testid(root, 'pr-comment-form');
    const body = general?.querySelector<HTMLTextAreaElement>('textarea[aria-label="新评论"]');
    const send = general ? testid(general, 'pr-comment') : null;
    if (!body || !send) throw new Error('对话页签没有画出评论框与发送按钮');
    const flood = `@${'!'.repeat(30_000)}x`;
    body.value = `看过了 @u3@example.test！！， 另请 (@u4@example.test)。 ${flood}`;
    body.dispatchEvent(new Event('input', { bubbles: true }));
    const started = performance.now();
    send.click();
    await flush();
    expect(performance.now() - started).toBeLessThan(1000);
    expect(value.run).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'thread', recordId: null, field: null, mentions: ['u3', 'u4'] })
    );
  });

  it('没有评论权的成员没有评论入口', () => {
    const value = setup({ candidate: true, permissions: ['read'], author: 'u2' });
    value.loadAll();
    const root = value.draw();
    for (const id of ['change-comment', 'pr-comment', 'pr-reply', 'pr-mention-suggestions'])
      expect(all(root, id), id).toEqual([]);
  });

  it('合并预览一项写明审核的是哪一份预览、按哪个主干保护修订号生成、是不是当前版本（原审核区的这一行收进清单，不丢）', () => {
    const value = setup({ candidate: true });
    const summary = () =>
      value.draw().querySelector('#merge-condition-preview [data-testid="pr-preview-summary"]')?.textContent;
    expect(summary()).toBe('合并预览 cand · 主干保护修订号 1 · 当前版本');
    value.snapshot.tasks[0].head = 'newer';
    expect(summary()).toBe('合并预览 cand · 主干保护修订号 1 · 预览待刷新');
  });

  it('合并预览一项写明预览对应的分支版本、主干版本与生成者（ADMIN-US-262 AC#1）', () => {
    const value = setup({ candidate: true });
    const origin = value
      .draw()
      .querySelector<HTMLElement>('#merge-condition-preview [data-testid="pr-preview-origin"]')!;
    expect(origin.textContent).toBe('分支版本 source · 主干版本 target · 生成者 u1@example.test');
    expect(origin.dataset['source']).toBe('source');
    expect(origin.dataset['target']).toBe('target');
    expect(origin.dataset['actor']).toBe('u1');
  });
});

describe('批准并合并与通过后自动合并（ADMIN-US-263 步骤三，AC#5、AC#6、AC#7）', () => {
  const merger: Permission[] = ['read', 'edit', 'comment', 'review', 'merge'];
  const reviewerOnly: Permission[] = ['read', 'comment', 'review'];
  const editorOnly: Permission[] = ['read', 'edit', 'comment'];
  const review = [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }];
  const testid = (root: Element, id: string) => root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  type Value = ReturnType<typeof setup>;
  const membersOf = (value: Value) =>
    (value.controller.snapshot as unknown as { members: Record<string, unknown>[] }).members;
  const person = (id: string, permissions: Permission[], generation = 1) => ({
    id,
    email: `${id}@example.test`,
    permissions,
    generation,
    active: true
  });
  const approvalBy = (reviewerId: string) => ({
    id: `review-${reviewerId}`,
    prId: 'pr',
    reviewerId,
    source: 'source',
    candidateId: 'cand',
    stageId: '',
    decision: 'approve' as const,
    generation: 1,
    revision: 1,
    reason: '',
    at: 1
  });
  /** 我（u1）以 `permissions` 打开作者 u2 的变更请求；团队页的成员行与授权快照一致。 */
  const open = (permissions: Permission[], edit: (value: Value) => void = () => undefined) => {
    const value = setup({ candidate: true, permissions, author: 'u2', stages: review });
    value.loadAll();
    membersOf(value).splice(0, membersOf(value).length, person('u1', permissions), person('u2', merger));
    value.store.detail!.governance = {
      ...value.store.detail!.governance,
      stages: [{ id: 'review', name: '审核', minimum: 1, approved: 0, approverIds: [], complete: false }]
    };
    edit(value);
    return { value, root: value.draw() };
  };
  const autoMerge = (value: Value, by = 'u2', generation = 1) => {
    value.snapshot.prs[0].autoMerge = { by, generation, source: 'source' };
  };
  /** 另一名审核者已批准、条件全部满足。 */
  const approvedByOther = (value: Value) => {
    value.store.detail!.reviews = [approvalBy('u3')];
    value.store.detail!.governance = {
      ...value.store.detail!.governance,
      stages: [{ id: 'review', name: '审核', minimum: 1, approved: 1, approverIds: ['u3'], complete: true }]
    };
    membersOf(value).push(person('u3', reviewerOnly));
  };

  it('只差我这一个批准、我同时持有审核与合并权时出现「批准并合并」，一次请求带批准与合并的并集，不带阶段标识（AC#5）', async () => {
    const { value, root } = open(merger);
    const node = testid(root, 'pr-approve-merge')!;
    expect(node.textContent).toBe('批准并合并');
    node.click();
    await flush();
    expect(value.run).toHaveBeenCalledWith({
      type: 'approve_merge',
      prId: 'pr',
      candidateId: 'cand',
      expectedSource: 'source',
      expectedTarget: 'target',
      reason: '',
      expectedRevision: 0
    });
  });

  it.each<[string, string, (value: Value) => void, Record<string, unknown>]>([
    [
      '批准',
      'pr-approve',
      () => undefined,
      {
        type: 'review',
        candidateId: 'cand',
        expectedSource: 'source',
        decision: 'approve',
        reason: '',
        expectedRevision: 0
      }
    ],
    [
      '批准并合并',
      'pr-approve-merge',
      () => undefined,
      {
        type: 'approve_merge',
        candidateId: 'cand',
        expectedSource: 'source',
        expectedTarget: 'target',
        reason: '',
        expectedRevision: 0
      }
    ],
    [
      '合并到主干',
      'pr-merge',
      approvedByOther,
      { type: 'merge', candidateId: 'cand', expectedSource: 'source', expectedTarget: 'target' }
    ],
    [
      '关闭（作者的是撤回）',
      'change-request-withdraw',
      () => undefined,
      { type: 'pr_state', status: 'closed', expectedRevision: 3 }
    ]
  ])(
    '画出之后数据变了、还没重画就点「%s」（指针按着时重绘推迟到松开）：命令带的仍是用户看着的预览、版本与修订号，不换成新的；它们已经过期，由服务端拒绝',
    async (_name, id, edit, command) => {
      const { value, root } = open(merger, edit);
      const { snapshot, store } = value;
      snapshot.prs[0] = { ...snapshot.prs[0], revision: 4, candidateId: 'cand-2' };
      snapshot.tasks[0] = { ...snapshot.tasks[0], head: 'source-2' };
      (value.controller.snapshot as unknown as { head: string }).head = 'target-2';
      store.detail = {
        ...store.detail!,
        candidates: { 'cand-2': { ...candidateSummary, id: 'cand-2', source: 'source-2', target: 'target-2' } },
        reviews: [{ ...approvalBy('u1'), decision: 'request_changes', source: 'source-2', candidateId: 'cand-2' }]
      };
      testid(root, id)!.click();
      await flush();
      expect(value.failures).toEqual([]);
      expect(value.run.mock.calls).toEqual([[{ prId: 'pr', ...command }]]);
    }
  );

  it('没有合并权的审核者只有批准；条件已全部满足时不出现（直接合并）；离线时保留停用（AC#7、AC#1）', () => {
    const reviewer = open(reviewerOnly).root;
    expect(testid(reviewer, 'pr-approve-merge')).toBeNull();
    expect(testid(reviewer, 'pr-approve')).not.toBeNull();
    expect(testid(open(merger, approvedByOther).root, 'pr-approve-merge')).toBeNull();
    const offline = open(merger, value => {
      (value.controller as unknown as { online: boolean }).online = false;
    });
    expect(testid(offline.root, 'pr-approve-merge')?.getAttribute('aria-disabled')).toBe('true');
  });

  it('作者看不到批准、批准并合并与自动合并开关，只看得到自动合并是否已开启（AC#7）', () => {
    const { root } = open(editorOnly, value => {
      value.snapshot.prs[0].authorId = 'u1';
      autoMerge(value);
    });
    expect(testid(root, 'pr-approve')).toBeNull();
    expect(testid(root, 'pr-approve-merge')).toBeNull();
    expect(testid(root, 'auto-merge-toggle')).toBeNull();
    expect(testid(root, 'auto-merge-status')?.textContent).toBe('已开启通过后自动合并（u2@example.test 开启）');
    expect(testid(root, 'auto-merge-status')?.dataset['enabled']).toBe('true');
  });

  it('持有合并权的成员开启与关闭自动合并：命令带变更请求的修订号；无需审核时没有这一块（AC#6）', async () => {
    const off = open(merger);
    const toggle = testid(off.root, 'auto-merge-toggle')!;
    expect([toggle.textContent, toggle.dataset['enabled']]).toEqual(['通过后自动合并', 'false']);
    toggle.click();
    await flush();
    expect(off.value.run).toHaveBeenCalledWith({ type: 'auto_merge', prId: 'pr', enabled: true, expectedRevision: 3 });
    const on = open(merger, value => autoMerge(value, 'u1'));
    const close = testid(on.root, 'auto-merge-toggle')!;
    expect([close.textContent, close.dataset['enabled']]).toEqual(['关闭自动合并', 'true']);
    close.click();
    await flush();
    expect(on.value.run).toHaveBeenCalledWith({ type: 'auto_merge', prId: 'pr', enabled: false, expectedRevision: 3 });
    const none = open(merger, value => {
      (value.controller.snapshot as unknown as { policy: { stages: unknown[] } }).policy.stages = [];
    });
    expect(testid(none.root, 'auto-merge')).toBeNull();
  });

  it('开启者已没有合并权（授权代次变了）时提前写明已失效；条件全部满足时写明只在批准时触发、需手动合并（AC#6 场景二、四）', () => {
    const lapsed = open(merger, value => autoMerge(value, 'u2', 0));
    expect(testid(lapsed.root, 'auto-merge-lapsed')?.textContent).toBe(
      '自动合并已失效：开启者已没有合并权，需重新开启'
    );
    const met = open(merger, value => {
      autoMerge(value);
      approvedByOther(value);
    });
    expect(testid(met.root, 'auto-merge-manual')?.textContent).toBe(
      '条件已全部满足，但自动合并只在批准时触发：需由有合并权的成员手动合并'
    );
    expect(testid(met.root, 'auto-merge-lapsed')).toBeNull();
  });
});

describe('变更请求列表分三组（ADMIN-US-265 AC#2）', () => {
  const pr = (id: string, authorId: string, status: PullRequest['status']): PullRequest => ({
    id,
    taskId: 't',
    authorId,
    title: id,
    description: '',
    target: 'shared',
    status,
    revision: 1,
    candidateId: null,
    subscribers: [],
    autoMerge: null
  });
  const groups = (root: Element) =>
    Object.fromEntries(
      [...root.querySelectorAll<HTMLElement>('[data-testid="change-request-group"]')].map(node => [
        node.dataset['group'],
        node.dataset['count']
      ])
    );
  const listed = (root: Element) =>
    [...root.querySelectorAll<HTMLElement>('ul[data-group] > [data-testid="pull-row"]')].map(
      node => node.dataset['prId']
    );
  /** 状态切换上的条数（这一组已读到的，按状态）。 */
  const states = (root: Element) =>
    Object.fromEntries(
      [...root.querySelectorAll<HTMLElement>('[data-testid="pulls-state"]')].map(node => [
        node.dataset['state'],
        node.dataset['count']
      ])
    );
  it('待我审核取收件箱、我发起的按作者、全部按时间倒序；分组按钮写各组条数，点哪组列哪组；默认只列打开的（GitHub 的 is:open），已关闭的含已合并', () => {
    const { draw, controller, snapshot, view } = setup();
    view.selected = null;
    snapshot.prs = [
      pr('a', 'u2', 'review'),
      pr('mine', 'u1', 'review'),
      pr('merged-by-one-click', 'u1', 'merged'),
      pr('b', 'u2', 'review')
    ];
    Object.assign(controller, { reviewInbox: { ids: ['a', 'b'], readAt: 1 } });
    let root = draw();
    expect(groups(root)).toEqual({ review: '2', mine: '2', all: '4' });
    expect(states(root)).toEqual({ open: '3', closed: '1' });
    expect(listed(root)).toEqual(['b', 'mine', 'a']);
    root.querySelector<HTMLButtonElement>('[data-testid="pulls-state"][data-state="closed"]')!.click();
    expect(view.state).toBe('closed');
    root = draw();
    expect(root.querySelector('[data-state="closed"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(listed(root)).toEqual(['merged-by-one-click']);
    view.state = 'open';
    root.querySelector<HTMLButtonElement>('[data-group="review"]')!.click();
    expect(view.group).toBe('review');
    root = draw();
    expect(root.querySelector('[data-group="review"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(listed(root)).toEqual(['b', 'a']);
    // 待我审核的那几条在「全部」里标出
    view.group = 'all';
    root = draw();
    expect(
      [...root.querySelectorAll<HTMLElement>('[data-testid="pull-row"]')]
        .filter(row => row.querySelector('[data-testid="pull-row-review"]'))
        .map(row => row.dataset['prId'])
    ).toEqual(['b', 'a']);
    view.group = 'mine';
    expect(listed(draw())).toEqual(['mine']);
  });
  it('「我发起的」「全部」取服务端分页读到的结果，不在团队页窗口里筛：窗口之外的照常列出，点开时先把它读进团队页（ADMIN-US-265 AC#2）', async () => {
    const { draw, controller, store, view, calls } = setup();
    store.lists.mine = { prs: [pr('far-mine', 'u1', 'merged')], earlier: false, readAt: 1 };
    store.lists.all = {
      prs: [pr('far-other', 'u2', 'review'), pr('far-mine', 'u1', 'merged')],
      earlier: false,
      readAt: 1
    };
    Object.assign(controller, { reviewInbox: { ids: [], readAt: 1 } });
    view.selected = null;
    const root = draw();
    expect(groups(root)).toEqual({ review: '0', mine: '1', all: '2' });
    expect(listed(root)).toEqual(['far-other']);
    view.group = 'mine';
    view.state = 'closed';
    const mine = draw();
    expect(listed(mine)).toEqual(['far-mine']);
    mine.querySelector<HTMLAnchorElement>('[data-testid="pull-row-title"]')!.click();
    await flush();
    expect(calls).toContain('load-pr:far-mine');
    expect(view.selected).toBe('far-mine');
  });
  it('「我发起的」「全部」还没读到时不写数字、写明正在读取', () => {
    const { draw, store, view } = setup();
    view.selected = null;
    store.lists.all = null;
    const root = draw();
    expect(root.querySelector<HTMLElement>('[data-group="all"]')!.dataset['count']).toBe('');
    expect(root.textContent).toContain('正在读取变更请求…');
  });
  it('收件箱还没读到时「待我审核」不写数字、写明正在读取', () => {
    const { draw, view } = setup();
    view.selected = null;
    view.group = 'review';
    const root = draw();
    expect(root.querySelector<HTMLElement>('[data-group="review"]')!.dataset['count']).toBe('');
    expect(root.textContent).toContain('正在读取待我审核的变更请求…');
  });
});

describe('变更请求列表页（D-33，照 GitHub 的 /pulls）', () => {
  const testid = (root: Element, id: string) => root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const titles = (root: Element) =>
    [...root.querySelectorAll<HTMLElement>('[data-testid="pull-row"]')].map(row => row.dataset['prId']);
  /** 送审与选分支的对话框都挂在 document.body 上。 */
  const part = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const list = (options: Parameters<typeof setup>[0] = {}) => {
    const value = setup(options);
    value.view.selected = null;
    return value;
  };

  it('顶栏是标题、「新建变更请求」（有新建变更请求的权限才有）、搜索框、状态切换（左边打开/已关闭）与三组，吸顶固定在滚动容器顶；下面是列出各行的框', () => {
    const root = list().draw();
    const header = root.querySelector('header')!;
    expect(header.className).toContain('sticky');
    expect(header.querySelector('h2')!.textContent).toBe('变更请求');
    expect(testid(root, 'pulls-new')!.textContent).toBe('新建变更请求');
    expect(testid(root, 'pulls-search')!.getAttribute('aria-label')).toBe('搜索变更请求');
    expect(
      [...header.querySelectorAll<HTMLElement>('[data-testid="pulls-state"]')].map(node => node.textContent)
    ).toEqual(['打开1', '已关闭0']);
    expect(
      [...header.querySelectorAll<HTMLElement>('[data-testid="change-request-group"]')].map(n => n.dataset['group'])
    ).toEqual(['review', 'mine', 'all']);
    // 框里一行：状态图标、标题链接、待审核 · 谁发起 · 哪条分支合并进主干
    const row = testid(root, 'pull-row')!;
    expect(row.dataset['status']).toBe('review');
    expect(row.textContent).toContain('待审核·Uu1@example.test 发起·Task主干');
    expect(testid(list({ permissions: ['read', 'comment'] }).draw(), 'pulls-new')).toBeNull();
  });

  it('搜索按标题筛选（大小写不敏感，在当前分组与状态里）；搜不到时写明；已关闭里没有时写明', () => {
    const value = list();
    value.snapshot.prs.push({ ...value.snapshot.prs[0], id: 'price', title: '调价 Price' });
    value.view.query = 'price';
    let root = value.draw();
    expect(titles(root)).toEqual(['price']);
    expect((testid(root, 'pulls-search') as HTMLInputElement).value).toBe('price');
    value.view.query = '没有这条';
    root = value.draw();
    expect(titles(root)).toEqual([]);
    expect(root.textContent).toContain('没有匹配的变更请求');
    value.view.query = '';
    value.view.state = 'closed';
    expect(value.draw().textContent).toContain('没有已关闭的变更请求');
  });

  it('输入法组字期间不筛，组字结束再筛；每次输入都请求重绘', () => {
    const redrawn: HTMLElement[] = [];
    const value = setup({ redraw: root => redrawn.push(root) });
    value.view.selected = null;
    const control = testid(value.draw(), 'pulls-search') as HTMLInputElement;
    control.value = 'ren';
    control.dispatchEvent(Object.assign(new window.Event('input'), { isComposing: true }) as unknown as Event);
    expect(value.view.query).toBe('');
    control.dispatchEvent(new window.Event('compositionend') as unknown as Event);
    expect(value.view.query).toBe('ren');
    expect(titles(redrawn.at(-1)!)).toEqual(['pr']);
  });

  it('点标题打开详情（团队页窗口之外的先按标识读进来）；按着修饰键点时交给浏览器（新标签页打开），不在页面里切换', async () => {
    const value = list();
    const root = value.draw();
    const link = testid(root, 'pull-row-title') as HTMLAnchorElement;
    const modified = new window.MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true });
    link.dispatchEvent(modified as unknown as Event);
    expect(modified.defaultPrevented).toBe(false);
    expect(value.view.selected).toBeNull();
    const plain = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(plain as unknown as Event);
    expect(plain.defaultPrevented).toBe(true);
    await flush();
    expect(value.view.selected).toBe('pr');
    expect(value.view.tab).toBe('conversation');
    expect(value.calls).not.toContain('load-pr:pr');
  });

  it('当前分支只有本地修改时，提示先推送，点「去推送」打开我的修改，不发送命令', async () => {
    const value = list({ local: () => ({ id: 'local', unpushed: 2 }) });
    testid(value.draw(), 'pulls-new')!.click();
    const dialog = part('new-request-dialog')!;
    expect(dialog.querySelector('p')?.textContent).toBe('请先推送本地修改，再新建变更请求。');
    expect(part('new-request-branch')).toBeNull();
    [...dialog.querySelectorAll('button')].find(node => node.textContent === '去推送')!.click();
    await flush();
    expect(value.navigate).toHaveBeenCalledWith('/my-changes');
    expect(value.run).not.toHaveBeenCalled();
    expect(part('new-request-dialog')).toBeNull();
  });

  it('没有可选分支也没有本地修改时，说明分支条件，不提示选择空列表', () => {
    const value = list();
    testid(value.draw(), 'pulls-new')!.click();
    expect(part('new-request-dialog')!.querySelector('p')?.textContent).toBe(
      '暂无可选分支。只能选择已推送且未在审核中的分支。'
    );
    part('dialog-close')!.click();
  });

  it('「新建变更请求」：先选我名下能新建的分支，再打开送审对话框，送出去了打开新的那一条；没有可选的分支时写明并给出去分支页的入口', async () => {
    const value = list({ status: 'closed', stages: stagesFor('review') });
    testid(value.draw(), 'pulls-new')!.click();
    await vi.waitFor(() => expect(part('new-request-dialog')).not.toBeNull());
    const choice = part('new-request-branch')!;
    expect(choice.dataset['branchId']).toBe('t');
    expect(choice.dataset['mode']).toBe('submit');
    expect(choice.textContent).toContain('Task');
    choice.click();
    await vi.waitFor(() => expect(part('submit-dialog')).not.toBeNull());
    expect((part('submit-dialog-title') as HTMLInputElement).value).toBe('Task');
    part('submit-dialog-confirm')!.click();
    await vi.waitFor(() =>
      expect(value.run).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'submit', taskId: 't', title: 'Task', expectedSource: 'source' }),
        expect.any(String)
      )
    );
    const created = (value.run.mock.calls[0]![0] as { id: string }).id;
    await vi.waitFor(() => expect(value.view.selected).toBe(created));
    // 分支上有审核中的变更请求：没有可选的分支，写明原因；「打开分支页」去分支页
    const busy = list({ stages: stagesFor('review'), local: () => ({ id: 't', unpushed: 1 }) });
    testid(busy.draw(), 'pulls-new')!.click();
    await vi.waitFor(() => expect(part('new-request-dialog')).not.toBeNull());
    expect(part('new-request-branch')).toBeNull();
    expect(part('new-request-dialog')!.querySelector('p')?.textContent).toBe('当前分支已有审核中的变更请求。');
    [...part('new-request-dialog')!.querySelectorAll('button')]
      .find(node => node.textContent === '打开分支页')!
      .click();
    await flush();
    expect(busy.navigate).toHaveBeenCalledWith('/branches');
    expect(part('new-request-dialog')).toBeNull();
  });

  it('地址指向团队页里没有的变更请求：按标识读一次，读到之前占位；读过仍然没有时写明找不到，给出回到列表的入口', async () => {
    const value = setup();
    value.view.selected = 'gone';
    let root = value.draw();
    expect(root.dataset['loading']).toBe('true');
    await flush();
    expect(value.calls).toEqual(['load-pr:gone']);
    root = value.draw();
    expect(root.dataset['testid']).toBe('pr-missing');
    expect(root.textContent).toContain('找不到这条变更请求');
    // 只读一次
    expect(value.calls).toEqual(['load-pr:gone']);
    testid(root, 'pr-missing-back')!.click();
    expect(value.view.selected).toBeNull();
  });
});
