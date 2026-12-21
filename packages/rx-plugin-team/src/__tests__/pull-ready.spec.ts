/**
 * 已有 PR 的组合送审与关闭的 PR 转草稿（Admin ADMIN-US-290 阶段 E2 的平台后续 P7，Admin D-50 第 1 项）：`readyTeamPull` 在一个事务里
 * 按需重开、改标题与描述、取消草稿、生成候选，一条回执，任一步不成整笔回滚；只收关闭的或草稿（已是打开着、不是草稿的 PR 以
 * `state` 拒绝）。`setTeamPullDraft` 转为草稿时也收关闭的 PR：重开为草稿。经内存存储走解析与领域引擎（与命令入口同一组函数）。
 */
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamCommandEvent, TeamServerExtension } from '../server/extension.js';
import { createTeamPull, readyTeamPull, setTeamPullDraft, setTeamPullState } from '../server/pull-engine.js';
import {
  parseTeamPullCreateCommand,
  parseTeamPullDraftCommand,
  parseTeamPullReadyCommand,
  parseTeamPullStateCommand
} from '../server/pull-parse.js';
import { admin, author, PriceDesk, priceUnit, reader } from './pull-fixtures.js';

async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

let operations = 0;
const operation = () => `ready-${++operations}`;
const insert = (id: string) => priceUnit('insert', id, { id, sku: id, amount: 1 });

function recorder(): { readonly extension: TeamServerExtension; readonly events: TeamCommandEvent[] } {
  const events: TeamCommandEvent[] = [];
  return { events, extension: { afterCommand: async (_context, event) => void events.push(structuredClone(event)) } };
}

async function opened(draft: boolean) {
  const { extension, events } = recorder();
  const desk = await new PriceDesk(undefined, undefined, extension).open();
  const head = await desk.task(author, 't', [insert('p1')]);
  const body = { operationId: operation(), sourceRef: 'tasks/t', title: 't', draft };
  const pull = await createTeamPull(desk.as(author), parseTeamPullCreateCommand(body));
  events.length = 0;
  return { desk, pull, head, events };
}

const close = async (desk: PriceDesk, pullId: string, expectedRevision: number) =>
  setTeamPullState(
    desk.as(author),
    pullId,
    'closed',
    parseTeamPullStateCommand({ operationId: operation(), expectedRevision })
  );
const ready = (desk: PriceDesk, userId: string, pullId: string, body: Record<string, unknown>) =>
  readyTeamPull(desk.as(userId), pullId, parseTeamPullReadyCommand({ operationId: operation(), ...body }));

describe('readyTeamPull：已有 PR 的组合送审（P7）', () => {
  it('草稿：改标题与描述、取消草稿、生成候选，一条命令；事件带着依次执行的单步', async () => {
    const { desk, pull, head, events } = await opened(true);
    const result = await ready(desk, author, pull.pullId, {
      expectedRevision: pull.revision,
      title: '上架 p1',
      description: '价格 1 元',
      expectedSourceHead: head
    });
    expect(result.pull).toMatchObject({ state: 'open', title: '上架 p1', description: '价格 1 元', revision: 4 });
    expect(result.pull).not.toHaveProperty('draft');
    expect(result.pull.candidateId).toBe(result.candidate.candidateId);
    expect(result.candidate.source).toBe(head);
    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event.command).toBe('ready');
    expect(event.command === 'ready' && event.steps.map(step => step.command)).toEqual(['edit', 'draft', 'candidate']);
  });

  it('关闭的：重开再生成候选；关闭的草稿另取消草稿；不带标题与描述时不改它们', async () => {
    const plain = await opened(false);
    await close(plain.desk, plain.pull.pullId, plain.pull.revision);
    const reopened = await ready(plain.desk, author, plain.pull.pullId, { expectedRevision: plain.pull.revision + 1 });
    expect(reopened.pull).toMatchObject({ state: 'open', title: 't' });
    expect(plain.events.at(-1)?.command === 'ready' && plain.events.at(-1)).toMatchObject({
      steps: [{ command: 'reopen' }, { command: 'candidate' }]
    });
    const drafted = await opened(true);
    await close(drafted.desk, drafted.pull.pullId, drafted.pull.revision);
    const both = await ready(drafted.desk, author, drafted.pull.pullId, {
      expectedRevision: drafted.pull.revision + 1
    });
    expect(both.pull).toMatchObject({ state: 'open' });
    expect(both.pull).not.toHaveProperty('draft');
    expect(drafted.events.at(-1)).toMatchObject({
      command: 'ready',
      steps: [{ command: 'reopen' }, { command: 'draft' }, { command: 'candidate' }]
    });
  });

  it('打开着、不是草稿的以 state 拒绝；修订号对不上以 conflict 拒绝；不能掌舵的以 forbidden 拒绝', async () => {
    const { desk, pull } = await opened(false);
    expect(await rejection(ready(desk, author, pull.pullId, { expectedRevision: pull.revision }))).toMatchObject({
      code: 'state',
      details: { problem: 'invalid_transition' }
    });
    const draft = await opened(true);
    expect(
      await rejection(ready(draft.desk, author, draft.pull.pullId, { expectedRevision: draft.pull.revision + 5 }))
    ).toMatchObject({ code: 'conflict' });
    expect(
      (await rejection(ready(draft.desk, reader, draft.pull.pullId, { expectedRevision: draft.pull.revision }))).details
    ).toMatchObject({ problem: 'needs_steer' });
  });

  it('任一步不成整笔回滚：来源头对不上时 PR 仍是关闭的草稿、没有候选、没有回执', async () => {
    const { desk, pull } = await opened(true);
    await close(desk, pull.pullId, pull.revision);
    const before = await desk.view(admin, pull.pullId);
    const error = await rejection(
      ready(desk, author, pull.pullId, {
        expectedRevision: pull.revision + 1,
        title: '改名',
        expectedSourceHead: 'someone-else'
      })
    );
    expect(error.code).toBe('stale');
    expect(await desk.view(admin, pull.pullId)).toEqual(before);
  });
});

describe('setTeamPullDraft：转为草稿也收关闭的 PR（P7）', () => {
  it('关闭的 PR 转为草稿即重开为草稿；打开着的草稿再转草稿照旧以 state 拒绝', async () => {
    const { desk, pull } = await opened(false);
    await close(desk, pull.pullId, pull.revision);
    const body = { operationId: operation(), expectedRevision: pull.revision + 1, draft: true };
    const drafted = await setTeamPullDraft(desk.as(author), pull.pullId, parseTeamPullDraftCommand(body));
    // 关闭、重开、转草稿各加一
    expect(drafted).toMatchObject({ state: 'open', draft: true, revision: pull.revision + 3 });
    const again = { operationId: operation(), expectedRevision: drafted.revision, draft: true };
    expect(
      await rejection(setTeamPullDraft(desk.as(author), pull.pullId, parseTeamPullDraftCommand(again)))
    ).toMatchObject({ code: 'state', details: { problem: 'invalid_transition' } });
    const reopen = { operationId: operation(), expectedRevision: drafted.revision, draft: false };
    expect(await setTeamPullDraft(desk.as(author), pull.pullId, parseTeamPullDraftCommand(reopen))).toMatchObject({
      state: 'open'
    });
  });
});
