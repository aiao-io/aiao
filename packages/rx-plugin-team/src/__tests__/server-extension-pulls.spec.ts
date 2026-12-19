/**
 * US-334 AC#2～#4、AC#6、AC#7、AC#9 的 PR 命令部分（内存库，AC#12）：`afterCommand` 在每条写命令里恰好调一次、拿到命令的事件、
 * 交回的 `output` 进结果与回执、`announce` 并进这条命令唯一的一次通知；抛错或平台写回执失败整笔回滚；重放不再调钩子；
 * 建与重开之前的检查；掌舵人、回避名单与合并阻塞的推导；重放的授权。
 */
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamPullView } from '../pull-protocol.js';
import { teamExtensionError, TeamExtensionFault, type TeamServerExtension } from '../server/extension.js';
import { mergeTeamPull, reviewTeamPull } from '../server/pull-engine.js';
import { parseTeamMergeCommand, parseTeamReviewCommand } from '../server/pull-parse.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { rootCommit, uploadBody } from './commit-fixtures.js';
import {
  deskMemory,
  deskRules,
  setDesk,
  spied,
  type DeskState,
  type DeskTx,
  type HookCall
} from './extension-fixtures.js';
import {
  admin,
  author,
  finance,
  merger,
  PriceDesk,
  prices,
  priceSchema,
  priceUnit,
  reader,
  reviewer,
  taskCommit
} from './pull-fixtures.js';

async function rejection(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: unknown) => error
  );
}

/** 价目表：登记清单、建主干与任务分支（不经扩展）；之后的命令带上 `rules`，外面包着记录钩子调用的一层。 */
async function desk(rules: TeamServerExtension<DeskTx>, ...tasks: string[]) {
  const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory });
  const plain = new PriceDesk(prices, database);
  await plain.register(admin, priceSchema);
  await plain.upload(author, 'main', null, [rootCommit('root')]);
  for (const name of tasks)
    await plain.task(author, name, [priceUnit('insert', name, { id: name, sku: name, amount: 1 })]);
  const calls: HookCall[] = [];
  return { desk: new PriceDesk(prices, database, spied(rules, database, calls)), plain, database, calls };
}

/** 记下每个事件、交回 output 与（上传之外的）通知的扩展。 */
const recorder: TeamServerExtension<DeskTx> = {
  afterCommand: async ({ app, operationId }, event) => {
    app.log(`${event.command}:${operationId}`);
    const announce = event.command === 'upload' ? undefined : { kinds: ['notices', 'pulls'], ids: ['n-1'] };
    return { output: { seen: event.command }, announce };
  }
};

const events = (calls: readonly HookCall[]) =>
  calls.filter(call => call.hook === 'afterCommand').map(call => call.args[1] as { command: string });

describe('afterCommand：每条写命令恰好一次，事件、output 与合并的通知', () => {
  it('建 PR、生成候选、审核、合并：事件带输入、写之前的状态与结果；结果与回执带 extension；一条命令一次通知', async () => {
    const { desk: d, database, calls } = await desk(recorder, 't');
    const pull = await d.create(author, 'tasks/t', { operationId: 'op-create', meta: { ticket: 'T-1' } });
    expect(pull).toMatchObject({ sourceRef: 'tasks/t', extension: { seen: 'create' } });
    const plainPull = Object.fromEntries(Object.entries(pull).filter(([key]) => key !== 'extension'));
    const candidate = await d.candidate(author, pull.pullId);
    const review = await d.approve(reviewer, pull.pullId);
    const merged = await d.merge(merger, pull.pullId);
    expect(merged).toMatchObject({ pullId: pull.pullId, extension: { seen: 'merge' } });

    const [create, generate, approve, merge] = events(calls);
    expect(create).toEqual({
      command: 'create',
      input: { operationId: 'op-create', sourceRef: 'tasks/t', title: 'tasks/t', meta: { ticket: 'T-1' } },
      result: plainPull
    });
    const record = { namespace: 'public', entity: 'Price', entityId: 't', fields: { id: 't', sku: 't', amount: 1 } };
    expect(generate).toMatchObject({
      command: 'candidate',
      before: { pullId: pull.pullId, revision: 1, candidateId: null },
      previous: null,
      input: { expectedRevision: 1, resolutions: [] },
      delta: { inserts: [record], updates: [], deletes: [] },
      sideCommitIds: ['t-1'],
      result: { candidateId: candidate.candidateId }
    });
    expect(approve).toMatchObject({
      command: 'review',
      pull: { pullId: pull.pullId, revision: 2 },
      input: { verdict: 'approve', candidateId: candidate.candidateId },
      result: { seq: review.seq, verdict: 'approve', reviewerId: reviewer },
      aggregate: { approved: true, changesRequestedBy: [], stages: [{ name: 'review', approverIds: [reviewer] }] }
    });
    expect(merge).toMatchObject({
      command: 'merge',
      before: { state: 'open', revision: 2 },
      candidate: { candidateId: candidate.candidateId },
      sideCommitIds: ['t-1'],
      records: { upserts: [record], deletes: [] },
      result: { pullId: pull.pullId, mergeCommitId: merged.mergeCommitId }
    });
    expect(database.state.events.slice(-4).map(event => [event.kinds, event.ids])).toEqual([
      [
        ['pulls', 'notices'],
        [pull.pullId, 'n-1']
      ],
      [
        ['pulls', 'notices'],
        [pull.pullId, 'n-1']
      ],
      [
        ['pulls', 'notices'],
        [pull.pullId, 'n-1']
      ],
      [
        ['refs', 'pulls', 'notices'],
        ['main', pull.pullId, 'n-1']
      ]
    ]);
    const receipt = database.state.pullReceipts[`acme|prices|${author}|op-create`].receipt;
    expect(receipt).toEqual(pull);
    expect(database.state.extension.log).toEqual([
      'create:op-create',
      expect.stringMatching(/^candidate:/),
      expect.stringMatching(/^review:/),
      expect.stringMatching(/^merge:/)
    ]);
  });

  it('关闭、重开、改规则与登记 schema：事件带写之前的 PR 或工作台', async () => {
    const { desk: d, calls } = await desk(recorder, 't');
    const pull = await d.create(author, 'tasks/t');
    await d.setState(author, pull.pullId, 'closed');
    await d.setState(author, pull.pullId, 'open');
    await d.policy(admin, { stages: [], keepApprovals: false });
    await d.register(admin, { ...priceSchema, version: 2 });
    const [, close, reopen, policy, schema] = events(calls);
    expect(close).toMatchObject({ command: 'close', before: { state: 'open' }, result: { state: 'closed' } });
    expect(reopen).toMatchObject({ command: 'reopen', before: { state: 'closed' }, result: { state: 'open' } });
    expect(policy).toMatchObject({
      command: 'policy',
      before: { policyRevision: 1 },
      result: { policyRevision: 2, protection: 'direct' }
    });
    expect(schema).toMatchObject({
      command: 'schema',
      before: { schema: { version: 1 } },
      result: { schema: { version: 2 } }
    });
    const fresh = new PriceDesk(
      { teamId: 'acme', appId: 'other' },
      new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory }),
      recorder
    );
    expect(await fresh.register(admin, priceSchema)).toMatchObject({ extension: { seen: 'schema' } });
  });

  it('没有 output 时结果不带 extension 键，通知与回执与不装扩展时相同', async () => {
    const { desk: d, database } = await desk({ afterCommand: async () => undefined }, 't');
    const pull = await d.create(author, 'tasks/t');
    expect(Object.hasOwn(pull, 'extension')).toBe(false);
    expect(database.state.events.at(-1)).toMatchObject({ kinds: ['pulls'], ids: [pull.pullId] });
  });
});

describe('afterCommand：抛错即整笔回滚，重放不再调用', () => {
  it('合并之后写了应用状态再抛错：平台与应用的状态、通知与回执都不变；平台写回执失败也一样', async () => {
    const failing: TeamServerExtension<DeskTx> = {
      afterCommand: async ({ app }, event) => {
        app.log(event.command);
        if (event.command === 'merge') throw teamExtensionError('state', 'ext:catalog_closed', '目录已关闭');
      }
    };
    const { desk: d, database } = await desk(failing, 't');
    const pull = await d.create(author, 'tasks/t');
    await d.candidate(author, pull.pullId);
    await d.approve(reviewer, pull.pullId);
    const before = structuredClone(database.state);
    expect(await rejection(d.merge(merger, pull.pullId))).toMatchObject({
      code: 'state',
      details: { problem: 'ext:catalog_closed' }
    });
    expect(database.state).toEqual(before);
    database.failOn('writePullReceipt');
    expect(await rejection(d.setState(author, pull.pullId, 'closed'))).toMatchObject({
      message: 'injected failure in writePullReceipt'
    });
    expect(database.state).toEqual(before);
  });

  it('同一操作 ID 重发建 PR、审核与合并：钩子总共只调一次，响应（含 extension）与第一次相同', async () => {
    const { desk: d, database, calls } = await desk(recorder, 't');
    const created = await d.create(author, 'tasks/t', { operationId: 'op-c' });
    const candidate = await d.candidate(author, created.pullId);
    const approve = parseTeamReviewCommand({
      operationId: 'op-a',
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    const approved = await reviewTeamPull(d.as(reviewer), created.pullId, approve);
    const merge = parseTeamMergeCommand({
      operationId: 'op-m',
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
    const merged = await mergeTeamPull(d.as(merger), created.pullId, merge);
    const logged = [...database.state.extension.log];
    const announced = database.state.events.length;
    calls.length = 0;
    expect(await d.create(author, 'tasks/t', { operationId: 'op-c' })).toEqual(created);
    expect(await reviewTeamPull(d.as(reviewer), created.pullId, approve)).toEqual(approved);
    expect(await mergeTeamPull(d.as(merger), created.pullId, merge)).toEqual(merged);
    expect(merged).toMatchObject({ extension: { seen: 'merge' } });
    expect(calls).toEqual([]);
    expect(database.state.extension.log).toEqual(logged);
    expect(database.state.events).toHaveLength(announced);
  });
});

describe('beforeOpenPull：建与重开之前', () => {
  it('建 PR 不带登记号被扩展拒绝：不建 PR、不发通知；带了照常，钩子拿到来源头与原样的 meta', async () => {
    const { desk: d, database, calls } = await desk(deskRules(), 't');
    const before = structuredClone(database.state);
    expect(await rejection(d.create(author, 'tasks/t'))).toMatchObject({
      code: 'invalid',
      details: { problem: 'ext:ticket_required' }
    });
    expect(database.state).toEqual(before);
    const pull = await d.create(author, 'tasks/t', { meta: { ticket: 'T-9', nested: { a: [1] } } });
    const opening = calls.filter(call => call.hook === 'beforeOpenPull').at(-1);
    expect(opening?.args[1]).toEqual({
      kind: 'create',
      sourceRef: 'tasks/t',
      sourceHead: 't-1',
      title: 'tasks/t',
      meta: { ticket: 'T-9', nested: { a: [1] } }
    });
    expect(opening?.args[0]).toMatchObject({
      caller: { userId: author },
      workbench: { trunk: 'main' },
      operationId: expect.any(String)
    });
    expect(pull).toMatchObject({ extension: { ticket: 'T-9' } });
  });

  it('重开时以 kind: reopen 调用；钩子在 pull_exists 之前', async () => {
    const refuseReopen: TeamServerExtension<DeskTx> = {
      beforeOpenPull: async (_context, opening) => {
        if (opening.kind === 'reopen') throw teamExtensionError('state', 'ext:branch_archived', '分支已归档');
      }
    };
    const { desk: d, plain, calls } = await desk(refuseReopen, 't');
    const first = await plain.create(author, 'tasks/t');
    await plain.setState(author, first.pullId, 'closed');
    await plain.create(author, 'tasks/t');
    // 来源上已有打开着的 PR（平台会报 pull_exists），扩展先拒绝
    expect(await rejection(d.setState(author, first.pullId, 'open'))).toMatchObject({
      code: 'state',
      details: { problem: 'ext:branch_archived' }
    });
    expect(calls.find(call => call.hook === 'beforeOpenPull')?.args[1]).toMatchObject({
      kind: 'reopen',
      pull: { pullId: first.pullId, state: 'closed' }
    });
  });
});

describe('推导：掌舵人、回避名单与合并阻塞', () => {
  /** 分支 tasks/t 转给了 merger（作者成为前任所有者）。 */
  async function transferred() {
    const fixture = await desk(deskRules(), 't');
    setDesk(fixture.database, state => {
      state.branches['tasks/t'] = { owner: author, pastOwners: [] };
    });
    const pull = await fixture.plain.create(author, 'tasks/t');
    setDesk(fixture.database, state => {
      state.branches['tasks/t'] = { owner: finance, pastOwners: [author] };
    });
    return { ...fixture, pull };
  }

  it('掌舵人是现任所有者：他（有 edit 时）能生成候选、关闭与重开；PR 作者没有 merge 即 needs_steer；入口与裁决一致', async () => {
    const { desk: d, database, pull } = await transferred();
    database.member('acme', finance, ['read', 'edit', 'review']);
    expect(await rejection(d.candidate(author, pull.pullId))).toMatchObject({
      code: 'forbidden',
      details: { problem: 'needs_steer' }
    });
    const authorView = await d.view(author, pull.pullId);
    expect(authorView.viewer.can).toMatchObject({ generateCandidate: false, close: false });
    const stewardView = await d.view(finance, pull.pullId);
    expect(stewardView.viewer.can).toMatchObject({ generateCandidate: true, close: true, requestChanges: false });
    const candidate = await d.candidate(finance, pull.pullId);
    expect(await rejection(d.approve(finance, pull.pullId, candidate.candidateId))).toMatchObject({
      code: 'forbidden',
      details: { problem: 'excluded_reviewer' }
    });
    await d.setState(finance, pull.pullId, 'closed');
    expect(await d.setState(finance, pull.pullId, 'open')).toMatchObject({ state: 'open' });
  });

  it('前任所有者回避：批准、要求修改与撤销都回 excluded_reviewer；他此前的批准不再计入，合并因 approvals_missing 被拒', async () => {
    const { desk: d, plain, database } = await desk(deskRules(), 't');
    const pull = await plain.create(merger, 'tasks/t');
    await plain.candidate(merger, pull.pullId);
    await plain.approve(reviewer, pull.pullId);
    await plain.requestChanges(finance, pull.pullId);
    // 分支几经转手：审核者与管理员都当过它的所有者（作者 author 写了来源提交，PR 是 merger 建的）
    setDesk(database, state => {
      state.branches['tasks/t'] = { owner: merger, pastOwners: [reviewer, admin] };
    });
    expect(await rejection(d.approve(admin, pull.pullId))).toMatchObject({ details: { problem: 'excluded_reviewer' } });
    expect(await rejection(d.requestChanges(admin, pull.pullId))).toMatchObject({
      details: { problem: 'excluded_reviewer' }
    });
    expect(await rejection(d.dismiss(admin, pull.pullId, finance))).toMatchObject({
      details: { problem: 'excluded_reviewer' }
    });
    database.member('acme', author, ['read', 'edit', 'review']);
    expect(await rejection(d.approve(author, pull.pullId))).toMatchObject({ details: { problem: 'self_review' } });
    const view = await d.view(merger, pull.pullId);
    expect(view.stages[0].approverIds).toEqual([]);
    expect(await rejection(d.merge(merger, pull.pullId))).toMatchObject({
      code: 'blocked',
      details: { reasons: ['changes_requested', 'approvals_missing'] }
    });
  });

  it('合并阻塞：视图的 blockers 以 extension 结尾、列出细节、不能合并；合并回 blocked（reasons 以 extension 结尾，带 details.extension）', async () => {
    const { desk: d, plain, database, calls } = await desk(deskRules(), 't');
    const pull = await plain.create(author, 'tasks/t');
    await plain.candidate(author, pull.pullId);
    await plain.approve(reviewer, pull.pullId);
    setDesk(database, state => {
      state.threads[pull.pullId] = 2;
    });
    const blockers = [{ reason: 'ext:required_threads', details: { count: 2 } }];
    const view: TeamPullView = await d.view(merger, pull.pullId);
    expect(view.blockers).toEqual(['extension']);
    expect(view.extensionBlockers).toEqual(blockers);
    expect(view.viewer.can.merge).toBe(false);
    const before = structuredClone(database.state);
    expect(await rejection(d.merge(merger, pull.pullId))).toMatchObject({
      code: 'blocked',
      details: { reasons: ['extension'], extension: blockers }
    });
    expect(database.state).toEqual(before);
    calls.length = 0;
    const changes = { operationId: 'op-rc', verdict: 'request_changes', reason: '金额不对', expectedRevision: 0 };
    await reviewTeamPull(d.as(finance), pull.pullId, parseTeamReviewCommand(changes));
    expect(calls.map(call => call.hook)).toEqual(['pullSteward', 'excludedReviewers', 'afterCommand']);
    setDesk(database, state => {
      state.threads[pull.pullId] = 0;
    });
    await d.dismiss(admin, pull.pullId, finance);
    expect(await d.merge(merger, pull.pullId)).toMatchObject({ pullId: pull.pullId });
    calls.length = 0;
    const merged = await d.view(merger, pull.pullId);
    expect(merged).toMatchObject({ blockers: ['closed'], extensionBlockers: [] });
    expect(calls.map(call => call.hook)).not.toContain('mergeBlockers');
  });

  it('读 PR 之后内存库的状态逐字节不变；推导钩子改冻结的应用状态即 TypeError', async () => {
    const { desk: d, plain, database } = await desk(deskRules(), 't');
    const pull = await plain.create(author, 'tasks/t');
    const before = structuredClone(database.state);
    await d.view(reader, pull.pullId);
    expect(database.state).toEqual(before);
    const writing: TeamServerExtension<DeskTx> = {
      pullSteward: async ({ app }, target) => {
        app.register('tasks/t', 'sneaky');
        return target.authorId;
      }
    };
    const sneaky = new PriceDesk(prices, database, writing);
    expect(await rejection(sneaky.view(reader, pull.pullId))).toBeInstanceOf(TypeError);
    expect(database.state.extension).toEqual(before.extension);
  });
});

describe('beforeReplay：重放的授权', () => {
  it('分支转给别人之后，原所有者重发已成功的上传：forbidden，回执不变；钩子看得到回执里的 extension', async () => {
    const { desk: d, database, calls } = await desk(deskRules());
    const commit = taskCommit('own-1', 'root', author, [
      priceUnit('insert', 'own', { id: 'own', sku: 'own', amount: 1 })
    ]);
    const body = uploadBody('tasks/own', null, [commit], 'op-own');
    const first = await d.uploadBody(author, body);
    setDesk(database, state => {
      state.branches['tasks/own'] = { owner: merger, pastOwners: [author] };
    });
    const receipt = structuredClone(database.state.receipts['acme|prices|op-own']);
    expect(await rejection(d.uploadBody(author, body))).toMatchObject({
      code: 'forbidden',
      details: { problem: 'ext:not_branch_owner' }
    });
    expect(database.state.receipts['acme|prices|op-own']).toEqual(receipt);
    expect(calls.filter(call => call.hook === 'beforeReplay').at(-1)?.args[1]).toMatchObject({ stored: first });
  });

  it('PR 命令的重放也能被拒，钩子拿到命令、目标、请求与当时的结果', async () => {
    const guard: TeamServerExtension<DeskTx> = {
      ...recorder,
      beforeReplay: async (_context, replay) => {
        if (replay.command === 'create') throw teamExtensionError('forbidden', 'ext:replay_denied', '不许重放');
      }
    };
    const { desk: d, calls } = await desk(guard, 't');
    const pull = await d.create(author, 'tasks/t', { operationId: 'op-r' });
    expect(await rejection(d.create(author, 'tasks/t', { operationId: 'op-r' }))).toMatchObject({
      details: { problem: 'ext:replay_denied' }
    });
    expect(calls.find(call => call.hook === 'beforeReplay')?.args[1]).toEqual({
      command: 'create',
      target: '',
      input: { operationId: 'op-r', sourceRef: 'tasks/t', title: 'tasks/t' },
      stored: pull
    });
  });

  it('钩子抛平台保留的错误码：TeamExtensionFault', async () => {
    const reserved: TeamServerExtension<DeskTx> = {
      beforeOpenPull: async () => {
        throw new TeamCommitError('unavailable', 'x', { problem: 'ext:x' });
      }
    };
    const { desk: d } = await desk(reserved, 't');
    expect(await rejection(d.create(author, 'tasks/t'))).toBeInstanceOf(TeamExtensionFault);
  });
});
