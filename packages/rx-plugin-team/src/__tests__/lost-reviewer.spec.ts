/**
 * 要求修改之后失去审核权的审核者（US-322 的后续，Admin D-55）：命令入口的 `onlyActiveReviewersBlock`。默认关，遗留的要求修改照旧阻塞、
 * 仍待显式解除（C05）；打开之后它在审核者不再是带 review 的有效成员期间不阻塞，读 PR、列表、合并、批准并合并、自动合并、审核事件的聚合与
 * 交给扩展的推导同一口径。聚合规则本身见 `pull-rules.spec.ts`，真栈见 `stack/pulls.stack.spec.ts`。
 */
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamMergePolicy } from '../pull-protocol.js';
import { TeamPullClient } from '../pulls.js';
import { teamCommitHandlerFromEnv, type TeamCommitRequestHandler } from '../server/commit-handler.js';
import type { TeamCommandEvent, TeamPullStatusView, TeamServerExtension } from '../server/extension.js';
import { approveAndMergeTeamPull, setTeamAutoMerge, type TeamPullContext } from '../server/pull-engine.js';
import { parseTeamApproveMergeCommand, parseTeamAutoMergeCommand } from '../server/pull-parse.js';
import { pageTeamPulls, readTeamReviewInbox } from '../server/read-engine.js';
import { memoryTeamServer } from '../testing/index.js';
import { hs256Token } from './hs256.js';
import { admin, author, finance, merger, PriceDesk, prices, priceUnit, reviewer, twoStages } from './pull-fixtures.js';

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

/** 每条命令与读取都打开了选项的工作台。 */
class LapsingDesk extends PriceDesk {
  override as(userId: string): TeamPullContext {
    return { ...super.as(userId), onlyActiveReviewersBlock: true };
  }
}

/** 一个生成了候选、财务要求修改过的 PR，别的条件由各用例补齐。 */
async function sentBack<D extends PriceDesk>(desk: D, policy?: TeamMergePolicy) {
  await desk.open(policy);
  await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
  const { pullId } = await desk.create(author, 'tasks/t');
  const candidate = await desk.candidate(author, pullId);
  await desk.requestChanges(finance, pullId);
  return { desk, pullId, candidate };
}

/** 财务失去审核权的两种写法：收回 review、移出团队。 */
const losses: [string, string[]][] = [
  ['失去 review', ['read']],
  ['被移除', []]
];

let operations = 0;
const operation = () => `lost-${++operations}`;

describe('默认（不打开）：遗留的要求修改仍待显式解除', () => {
  it.each(losses)('审核者%s之后照样阻塞，有 manage 与 review 的成员撤销才解除', async (_name, permissions) => {
    const { desk, pullId } = await sentBack(new PriceDesk());
    await desk.approve(reviewer, pullId);
    desk.database.member('acme', finance, permissions);
    const view = await desk.view(admin, pullId);
    expect(view).toMatchObject({ changesRequestedBy: [finance], blockers: ['changes_requested'] });
    expect(view.viewer.can.dismiss).toBe(true);
    expect((await rejection(desk.merge(merger, pullId))).details).toMatchObject({
      reasons: ['changes_requested'],
      changesRequestedBy: [finance]
    });
    await desk.dismiss(admin, pullId, finance);
    expect(await desk.merge(merger, pullId)).toMatchObject({ trunk: 'main' });
  });
});

describe('打开之后：审核者不能审核期间，他的要求修改不阻塞', () => {
  it.each(losses)('审核者%s之后：读 PR 与列表都没有阻塞，合并照常', async (_name, permissions) => {
    const { desk, pullId } = await sentBack(new LapsingDesk());
    await desk.approve(reviewer, pullId);
    expect((await rejection(desk.merge(merger, pullId))).details['reasons']).toEqual(['changes_requested']);
    desk.database.member('acme', finance, permissions);
    const view = await desk.view(merger, pullId);
    expect(view).toMatchObject({ changesRequestedBy: [], blockers: [] });
    expect(view.viewer.can.merge).toBe(true);
    const { items } = await pageTeamPulls(desk.as(merger));
    expect(items.map(item => [item.pull.pullId, item.can.merge])).toEqual([[pullId, true]]);
    expect(await desk.merge(merger, pullId)).toMatchObject({ trunk: 'main' });
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({ kind: 'merge', actorId: merger });
  });

  it('只是权限代次变了照样阻塞；失去之后恢复了审核权，重新阻塞，他自己批准才解除', async () => {
    const { desk, pullId } = await sentBack(new LapsingDesk());
    await desk.approve(reviewer, pullId);
    desk.database.member('acme', finance, ['read', 'comment', 'review']);
    expect((await rejection(desk.merge(merger, pullId))).details['changesRequestedBy']).toEqual([finance]);
    desk.database.member('acme', finance, []);
    expect((await desk.view(merger, pullId)).blockers).toEqual([]);
    desk.database.member('acme', finance, ['read', 'review']);
    expect((await desk.view(merger, pullId)).blockers).toEqual(['changes_requested']);
    expect((await rejection(desk.merge(merger, pullId))).details['changesRequestedBy']).toEqual([finance]);
    await desk.approve(finance, pullId);
    expect(await desk.merge(merger, pullId)).toMatchObject({ trunk: 'main' });
  });

  it('不阻塞期间没有可撤销的：入口收起，撤销以 nothing_to_dismiss 拒绝；恢复审核权之后又能撤销', async () => {
    const { desk, pullId } = await sentBack(new LapsingDesk());
    await desk.approve(reviewer, pullId);
    expect((await desk.view(admin, pullId)).viewer.can.dismiss).toBe(true);
    desk.database.member('acme', finance, []);
    expect((await desk.view(admin, pullId)).viewer.can.dismiss).toBe(false);
    expect(await rejection(desk.dismiss(admin, pullId, finance))).toMatchObject({
      code: 'state',
      details: { problem: 'nothing_to_dismiss' }
    });
    desk.database.member('acme', finance, ['read', 'review']);
    expect((await desk.view(admin, pullId)).viewer.can.dismiss).toBe(true);
    await desk.dismiss(admin, pullId, finance);
    expect(await desk.merge(merger, pullId)).toMatchObject({ trunk: 'main' });
  });

  it('批准并合并：可以合并的成员的入口与命令都不再被它拦着', async () => {
    const { desk, pullId, candidate } = await sentBack(new LapsingDesk());
    const command = () =>
      parseTeamApproveMergeCommand({
        operationId: operation(),
        candidateId: candidate.candidateId,
        expectedRevision: 0,
        expectedSourceHead: candidate.source,
        expectedTargetHead: candidate.target
      });
    expect((await desk.view(merger, pullId)).viewer.can.approveAndMerge).toBe(false);
    expect((await rejection(approveAndMergeTeamPull(desk.as(merger), pullId, command()))).details['reasons']).toEqual([
      'changes_requested'
    ]);
    desk.database.member('acme', finance, ['read']);
    expect((await desk.view(merger, pullId)).viewer.can.approveAndMerge).toBe(true);
    await approveAndMergeTeamPull(desk.as(merger), pullId, command());
    expect((await desk.view(merger, pullId)).pull).toMatchObject({ state: 'merged', mergedBy: merger });
  });

  it('自动合并：最后一份批准写入时它已不阻塞，当场合并；收件箱照常列出等人批准的 PR', async () => {
    const { desk, pullId } = await sentBack(new LapsingDesk());
    const { pull } = await desk.view(merger, pullId);
    const enable = { operationId: operation(), enabled: true, expectedRevision: pull.revision };
    await setTeamAutoMerge(desk.as(merger), pullId, parseTeamAutoMergeCommand(enable));
    desk.database.member('acme', finance, []);
    expect((await readTeamReviewInbox(desk.as(reviewer))).map(item => item.pull.pullId)).toEqual([pullId]);
    expect(await desk.approve(reviewer, pullId)).toMatchObject({ autoMerged: { pullId, trunk: 'main' } });
    expect((await desk.view(merger, pullId)).pull).toMatchObject({ state: 'merged', mergedBy: merger });
  });

  it('交给扩展的推导同一口径：合并阻塞拿到的状态与审核事件的聚合都不再列出他', async () => {
    const statuses: TeamPullStatusView[] = [];
    const events: TeamCommandEvent[] = [];
    const extension: TeamServerExtension = {
      mergeBlockers: async (_context, _pull, status) => {
        statuses.push(status);
        return [];
      },
      afterCommand: async (_context, event) => {
        events.push(event);
      }
    };
    const { desk, pullId } = await sentBack(new LapsingDesk(prices, undefined, extension), twoStages);
    expect(events.at(-1)).toMatchObject({ command: 'review', aggregate: { changesRequestedBy: [finance] } });
    desk.database.member('acme', finance, ['read']);
    await desk.approve(reviewer, pullId);
    expect(events.at(-1)).toMatchObject({ command: 'review', aggregate: { changesRequestedBy: [] } });
    await desk.view(merger, pullId);
    expect(statuses.at(-1)).toMatchObject({
      blockers: ['approvals_missing'],
      aggregate: { changesRequestedBy: [], stages: [{ complete: true }, { complete: false }] }
    });
  });
});

describe('装配：命令入口的 onlyActiveReviewersBlock', () => {
  const secret = 'lost-reviewer-secret-with-at-least-32-characters!';

  /** 内存库里一个缺了审核者的要求修改、别的条件都齐的 PR。 */
  async function stranded() {
    const { desk, pullId } = await sentBack(new PriceDesk());
    await desk.approve(reviewer, pullId);
    desk.database.member('acme', finance, []);
    return { database: desk.database, pullId };
  }
  /** 合并者经某个命令入口读这个 PR。 */
  const readThrough = async (
    { url, fetch, token }: { url: string; fetch: typeof globalThis.fetch; token: string },
    pullId: string
  ) => new TeamPullClient({ url, fetch, accessToken: async () => token }).read(prices, pullId);

  it.each([
    [undefined, ['changes_requested']],
    [false, ['changes_requested']],
    [true, []]
  ])('内存命令入口与按环境装配的命令入口都收它：%s → 阻塞 %j', async (onlyActiveReviewersBlock, blockers) => {
    const { database, pullId } = await stranded();
    const memory = memoryTeamServer({ database, onlyActiveReviewersBlock });
    const inMemory = { url: memory.url, fetch: memory.fetch, token: memory.tokenOf(merger) };
    expect((await readThrough(inMemory, pullId)).blockers).toEqual(blockers);
    const env = { RX_TEAM_JWT_SECRET: secret, RX_TEAM_ALLOWED_ORIGINS: '' };
    const handler: TeamCommitRequestHandler = teamCommitHandlerFromEnv(env, {
      database,
      entry: 'node',
      onlyActiveReviewersBlock
    });
    const deployed = {
      url: 'https://commands.example.test',
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => handler(new Request(input, init)),
      token: await hs256Token(secret, merger)
    };
    expect((await readThrough(deployed, pullId)).blockers).toEqual(blockers);
  });
});
