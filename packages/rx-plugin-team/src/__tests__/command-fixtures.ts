/**
 * 逐条走一遍 PR 与工作台命令的夹具：每条命令交出它的名字、目标与请求体，由用例决定怎么发（带不带 `meta`、重发几次、看哪些钩子）。
 * 标识与操作 ID 都由客户端选定，同一段代码走两遍得到的请求相同（候选标识除外，它由服务端生成）。
 */
import type { TeamCandidate } from '../pull-protocol.js';
import type { TeamPullCommandName } from '../server/extension.js';
import {
  approveAndMergeTeamPull,
  createTeamPull,
  editTeamPull,
  generateTeamCandidate,
  mergeTeamBranch,
  mergeTeamPull,
  registerTeamSchema,
  retargetTeamPull,
  reviewTeamPull,
  setTeamAutoMerge,
  setTeamMergePolicy,
  setTeamPullDraft,
  setTeamPullState,
  submitTeamPull,
  transitionTeamPull,
  type TeamPullContext
} from '../server/pull-engine.js';
import {
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamCandidateCommand,
  parseTeamMergeCommand,
  parseTeamPolicyCommand,
  parseTeamPullCreateCommand,
  parseTeamPullDraftCommand,
  parseTeamPullEditCommand,
  parseTeamPullRetargetCommand,
  parseTeamPullStateCommand,
  parseTeamPullTransitionCommand,
  parseTeamReviewCommand,
  parseTeamSchemaCommand,
  parseTeamSubmitCommand
} from '../server/pull-parse.js';
import { rootCommit } from './commit-fixtures.js';
import {
  admin,
  author,
  merger,
  priceSchema,
  priceUnit,
  reviewer,
  taskCommit,
  type PriceDesk
} from './pull-fixtures.js';

/** 走到的一条命令。 */
export interface TourStep {
  /** 步骤名：同一条命令走几次时各不相同（如 `approve`、`dismiss` 都是 `review`） */
  readonly label: string;
  readonly name: TeamPullCommandName;
  /** 目标 PR；工作台与建 PR 的命令为 `null` */
  readonly pullId: string | null;
  /** 不带 `meta` 的请求体（操作 ID 是 `op-tour-<步骤名>`） */
  readonly body: { readonly operationId: string } & Readonly<Record<string, unknown>>;
  /** 解析请求体并执行；可以换成别的请求体（带 `meta`），也可以重发 */
  readonly send: (body: object) => Promise<object>;
}

/** 一条命令怎么发：怎么解析、调哪个引擎函数。 */
interface TourCommand<X, C> {
  readonly name: TourStep['name'];
  readonly pullId?: string;
  readonly parse: (body: unknown) => C;
  readonly run: (context: TeamPullContext<X>, command: C) => Promise<object>;
}

/**
 * 从空的工作台起逐条走一遍 PR 与工作台的全部命令。
 *
 * @param desk - 还没登记清单的价目表
 * @param visit - 每一步调一次；要把这条命令发成功，后面的步骤接着用它的结果
 */
export async function commandTour<X, S>(
  desk: PriceDesk<X, S>,
  visit: (step: TourStep) => Promise<unknown>
): Promise<void> {
  const go = async <C>(userId: string, label: string, fields: object, command: TourCommand<X, C>) => {
    const { name, pullId = null, parse, run } = command;
    const send = (body: object) => run(desk.as(userId), parse(body));
    await visit({ label, name, pullId, body: { operationId: `op-tour-${label}`, ...fields }, send });
  };
  const view = async (pullId: string) => {
    const { pull, candidate } = await desk.view(admin, pullId);
    return { expectedRevision: pull.revision, candidate: candidate as TeamCandidate };
  };
  const heads = ({ candidateId, source, target }: TeamCandidate) => ({
    candidateId,
    expectedSourceHead: source,
    expectedTargetHead: target
  });
  const branch = (userId: string, name: string) =>
    desk.upload(userId, `tasks/${name}`, null, [
      taskCommit(`t-${name}`, 'root', userId, [priceUnit('insert', name, { id: name, sku: name, amount: 1 })])
    ]);
  const policy = (label: string, expectedRevision: number, reviewers: readonly string[]) => {
    const stages = reviewers.length > 0 ? [{ name: 'business', minimum: 1, reviewers }] : [];
    return go(
      admin,
      label,
      { expectedRevision, policy: { stages, keepApprovals: false } },
      { name: 'policy', parse: parseTeamPolicyCommand, run: setTeamMergePolicy }
    );
  };
  const create = (name: string) =>
    go(
      author,
      `create-${name}`,
      { sourceRef: `tasks/${name}`, title: name, pullId: `pull-${name}` },
      { name: 'create', parse: parseTeamPullCreateCommand, run: createTeamPull }
    );

  await go(
    admin,
    'schema',
    { schema: priceSchema, trunk: 'main' },
    {
      name: 'schema',
      parse: parseTeamSchemaCommand,
      run: registerTeamSchema
    }
  );
  await policy('policy', 1, [reviewer, merger]);
  await desk.upload(author, 'main', null, [rootCommit('root')]);
  for (const name of ['a', 'b', 'c', 'd']) await branch(author, name);

  const a = 'pull-a';
  await create('a');
  const { expectedRevision: opened } = await view(a);
  await go(
    author,
    'candidate',
    { expectedRevision: opened, resolutions: [] },
    {
      name: 'candidate',
      pullId: a,
      parse: parseTeamCandidateCommand,
      run: (context, command) => generateTeamCandidate(context, a, command)
    }
  );
  const { candidate } = await view(a);
  const review = (userId: string, label: string, fields: object) =>
    go(
      userId,
      label,
      { verdict: label, ...fields },
      {
        name: 'review',
        pullId: a,
        parse: parseTeamReviewCommand,
        run: (context, command) => reviewTeamPull(context, a, command)
      }
    );
  await review(reviewer, 'request_changes', { reason: '金额不对', expectedRevision: 0 });
  await review(admin, 'dismiss', { reviewerId: reviewer, reason: '审核者已离开', expectedRevision: 1 });
  const { expectedRevision: edited } = await view(a);
  await go(
    author,
    'edit',
    { expectedRevision: edited, title: '改', description: '' },
    {
      name: 'edit',
      pullId: a,
      parse: parseTeamPullEditCommand,
      run: (context, command) => editTeamPull(context, a, command)
    }
  );
  for (const [label, draft] of [
    ['draft', true],
    ['ready', false]
  ] as const) {
    const { expectedRevision } = await view(a);
    await go(
      author,
      label,
      { draft, expectedRevision },
      {
        name: 'draft',
        pullId: a,
        parse: parseTeamPullDraftCommand,
        run: (context, command) => setTeamPullDraft(context, a, command)
      }
    );
  }
  for (const [name, state] of [
    ['close', 'closed'],
    ['reopen', 'open']
  ] as const) {
    const { expectedRevision } = await view(a);
    await go(
      author,
      name,
      { expectedRevision },
      {
        name,
        pullId: a,
        parse: parseTeamPullStateCommand,
        run: (context, command) => setTeamPullState(context, a, state, command)
      }
    );
  }
  await review(reviewer, 'approve', { candidateId: candidate.candidateId, expectedRevision: 2 });
  await go(merger, 'merge', heads(candidate), {
    name: 'merge',
    pullId: a,
    parse: parseTeamMergeCommand,
    run: (context, command) => mergeTeamPull(context, a, command)
  });

  const b = 'pull-b';
  await go(
    author,
    'submit',
    { sourceRef: 'tasks/b', title: 'b', expectedSourceHead: 't-b', pullId: b },
    { name: 'submit', parse: parseTeamSubmitCommand, run: submitTeamPull }
  );
  const submitted = await view(b);
  await go(
    merger,
    'auto_merge',
    { enabled: true, expectedRevision: submitted.expectedRevision },
    {
      name: 'auto_merge',
      pullId: b,
      parse: parseTeamAutoMergeCommand,
      run: (context, command) => setTeamAutoMerge(context, b, command)
    }
  );
  await go(
    merger,
    'approve_merge',
    { expectedRevision: 0, ...heads(submitted.candidate) },
    {
      name: 'approve_merge',
      pullId: b,
      parse: parseTeamApproveMergeCommand,
      run: (context, command) => approveAndMergeTeamPull(context, b, command)
    }
  );

  const c = 'pull-c';
  await create('c');
  await go(
    author,
    'retarget',
    { sourceRef: 'tasks/d', expectedRevision: 1 },
    {
      name: 'retarget',
      pullId: c,
      parse: parseTeamPullRetargetCommand,
      run: (context, command) => retargetTeamPull(context, c, command)
    }
  );

  await policy('direct', 2, []);
  await branch(merger, 'e');
  await go(
    merger,
    'merge_branch',
    { sourceRef: 'tasks/e', title: 'e', expectedSourceHead: 't-e' },
    { name: 'merge_branch', parse: parseTeamSubmitCommand, run: mergeTeamBranch }
  );

  // 排在最后：这一步生成的候选标识不挪动前面各步的
  const transition = async (label: string, fields: object) => {
    const { expectedRevision } = await view(c);
    await go(
      author,
      label,
      { expectedRevision, ...fields },
      {
        name: 'transition',
        pullId: c,
        parse: parseTeamPullTransitionCommand,
        run: (context, command) => transitionTeamPull(context, c, command)
      }
    );
  };
  await transition('to_draft', { to: 'draft' });
  await transition('to_review', {
    to: 'review',
    title: '改',
    description: '说明',
    resolutions: [],
    expectedSourceHead: 't-d'
  });
}
