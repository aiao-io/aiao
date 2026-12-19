/**
 * US-339 × US-342 集成：预览生命周期的命令（改指来源、草稿、审核者刷新、审核中推送）与只读查询（审计页、PR 列表、审核收件箱、
 * 候选的结果增量、回执）合在一起时的行为。服务端是真的引擎，存储在内存里（`MemoryTeamDatabase`），与命令入口同一组函数。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { describe, expect, it } from 'vitest';
import type { TeamResolution } from '../pull-protocol.js';
import { parseTeamCommitUpload, uploadTeamCommits } from '../server/commit-engine.js';
import {
  createTeamPull,
  editTeamPull,
  generateTeamCandidate,
  retargetTeamPull,
  setTeamPullDraft
} from '../server/pull-engine.js';
import {
  parseTeamCandidateCommand,
  parseTeamPullCreateCommand,
  parseTeamPullDraftCommand,
  parseTeamPullEditCommand,
  parseTeamPullRetargetCommand
} from '../server/pull-parse.js';
import {
  pageTeamAudit,
  pageTeamPulls,
  parseTeamAuditQuery,
  readTeamCandidate,
  readTeamCommitReceipt,
  readTeamPullReceipt,
  readTeamReviewInbox
} from '../server/read-engine.js';
import { uploadBody } from './commit-fixtures.js';
import { admin, author, finance, now, PriceDesk, priceUnit, reader, reviewer, taskCommit } from './pull-fixtures.js';

let operations = 0;
const operation = () => `preview-reads-${++operations}`;

const insert = (id: string) => priceUnit('insert', id, { id, sku: id, amount: 1 });

/** 以某个用户生成（或刷新）候选，预期的 PR 修订号取读到的。 */
async function refresh(desk: PriceDesk, userId: string, pullId: string, resolutions: TeamResolution[] = []) {
  const { pull } = await desk.view(admin, pullId);
  const body = { operationId: operation(), expectedRevision: pull.revision, resolutions };
  return generateTeamCandidate(desk.as(userId), pullId, parseTeamCandidateCommand(body));
}

/** 打开了「审核中推送当场重算」的上传。 */
function push(
  desk: PriceDesk,
  userId: string,
  ref: string,
  expectedHead: string,
  commits: readonly CommitExchangeRecord[],
  operationId: string
) {
  const command = parseTeamCommitUpload(desk.partition, uploadBody(ref, expectedHead, commits, operationId));
  return uploadTeamCommits(desk.database, userId, command, { now, regenerateOnPush: true });
}

async function retarget(desk: PriceDesk, userId: string, pullId: string, sourceRef: string, operationId: string) {
  const { pull } = await desk.view(admin, pullId);
  const body = { operationId, expectedRevision: pull.revision, sourceRef };
  return retargetTeamPull(desk.as(userId), pullId, parseTeamPullRetargetCommand(body));
}

async function setDraft(desk: PriceDesk, userId: string, pullId: string, draft: boolean, operationId: string) {
  const { pull } = await desk.view(admin, pullId);
  const body = { operationId, expectedRevision: pull.revision, draft };
  return setTeamPullDraft(desk.as(userId), pullId, parseTeamPullDraftCommand(body));
}

/** 收件箱里的 PR 标识。 */
async function inboxOf(desk: PriceDesk, userId: string): Promise<string[]> {
  return (await readTeamReviewInbox(desk.as(userId))).map(item => item.pull.pullId);
}

describe('US-339 × US-342 改指来源与只读查询', () => {
  it('改指来源的审计经审计页读得到、可按 retarget 筛；改指之前的旧候选照样读得出与生成时相同的结果增量；列表按新来源筛得到这个 PR', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [insert('t-p')]);
    const pull = await desk.create(author, 'tasks/t');
    const old = await desk.candidate(author, pull.pullId);
    const before = await readTeamCandidate(desk.as(reader), pull.pullId, old.candidateId);
    expect(before.changes.map(change => [change.entityId, change.operation])).toEqual([['t-p', 'insert']]);
    await desk.task(author, 't2', [insert('t-p'), insert('t-q')]);
    await retarget(desk, author, pull.pullId, 'tasks/t2', operation());

    const retargets = await pageTeamAudit(desk.as(admin), parseTeamAuditQuery(new URLSearchParams('kind=retarget')));
    expect(retargets).toMatchObject({
      entries: [
        {
          kind: 'retarget',
          pullId: pull.pullId,
          candidateId: old.candidateId,
          actorId: author,
          details: { from: 'tasks/t', to: 'tasks/t2', head: 't2-1' }
        }
      ],
      nextCursor: null
    });
    const others = await pageTeamAudit(desk.as(admin), { kinds: ['merge', 'policy', 'schema', 'dismiss'] });
    expect(others.entries.map(entry => entry.kind)).not.toContain('retarget');

    expect(await readTeamCandidate(desk.as(reader), pull.pullId, old.candidateId)).toEqual(before);
    const fresh = await desk.candidate(author, pull.pullId);
    const next = await readTeamCandidate(desk.as(reader), pull.pullId, fresh.candidateId);
    expect(next.changes.map(change => change.entityId)).toEqual(['t-p', 't-q']);

    const moved = await pageTeamPulls(desk.as(reader), { sourceRef: 'tasks/t2' });
    expect(moved.items.map(item => item.pull.pullId)).toEqual([pull.pullId]);
    expect((await pageTeamPulls(desk.as(reader), { sourceRef: 'tasks/t' })).items).toEqual([]);
  });

  it('改标题与描述、转草稿与改指来源的回执按操作 ID 查得回原结果，别的成员查得到「没有」', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [insert('t-p')]);
    const pull = await desk.create(author, 'tasks/t');
    const { revision } = (await desk.view(admin, pull.pullId)).pull;
    const edited = await editTeamPull(
      desk.as(author),
      pull.pullId,
      parseTeamPullEditCommand({ operationId: 'edit-1', expectedRevision: revision, description: '调价' })
    );
    const drafted = await setDraft(desk, author, pull.pullId, true, 'draft-1');
    await desk.task(author, 't2', [insert('t-q')]);
    const moved = await retarget(desk, author, pull.pullId, 'tasks/t2', 'retarget-1');

    expect(await readTeamPullReceipt(desk.as(author), 'edit-1')).toEqual(edited);
    expect(await readTeamPullReceipt(desk.as(author), 'draft-1')).toEqual(drafted);
    expect(await readTeamPullReceipt(desk.as(author), 'retarget-1')).toEqual(moved);
    expect(await readTeamPullReceipt(desk.as(admin), 'retarget-1')).toBeNull();
  });
});

describe('US-339 × US-342 草稿、刷新、审核中推送与审核收件箱', () => {
  it('草稿不进审核收件箱，列表里每条带草稿标记与草稿上的入口；转为待审核之后进来', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [insert('t-p')]);
    const body = { operationId: operation(), sourceRef: 'tasks/t', title: 'tasks/t', draft: true };
    const pull = await createTeamPull(desk.as(author), parseTeamPullCreateCommand(body));
    await desk.candidate(author, pull.pullId);
    expect(await inboxOf(desk, reviewer)).toEqual([]);
    const [drafted] = (await pageTeamPulls(desk.as(author))).items;
    expect(drafted).toMatchObject({
      pull: { pullId: pull.pullId, draft: true },
      can: { markReady: true, approve: false }
    });

    await setDraft(desk, author, pull.pullId, false, operation());
    expect(await inboxOf(desk, reviewer)).toEqual([pull.pullId]);
    const [ready] = (await pageTeamPulls(desk.as(author))).items;
    expect(ready.pull).not.toHaveProperty('draft');
    expect(ready.can).toMatchObject({ markReady: false, convertToDraft: true });
  });

  it('候选过期的 PR 不在收件箱，审核者刷新之后回来；审核中推送重算之后批准过的审核者又看到它，旧候选与上传回执照样读得出', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [insert('t-p')]);
    const pull = await desk.create(author, 'tasks/t');
    await desk.candidate(author, pull.pullId);
    expect(await inboxOf(desk, reviewer)).toEqual([pull.pullId]);

    await desk.land(admin, 'other', [insert('o1')]);
    expect(await inboxOf(desk, reviewer)).toEqual([]);
    expect(await inboxOf(desk, finance)).toEqual([]);
    const refreshed = await refresh(desk, reviewer, pull.pullId);
    expect(await inboxOf(desk, reviewer)).toEqual([pull.pullId]);
    expect(await inboxOf(desk, finance)).toEqual([pull.pullId]);

    await desk.approve(reviewer, pull.pullId);
    expect(await inboxOf(desk, reviewer)).toEqual([]);
    const before = await readTeamCandidate(desk.as(reader), pull.pullId, refreshed.candidateId);
    const commit = taskCommit('t-2', 't-1', author, [priceUnit('update', 't-p', { amount: 2 }, { amount: 1 })]);
    const receipt = await push(desk, author, 'tasks/t', 't-1', [commit], 'push-1');

    expect(await inboxOf(desk, reviewer)).toEqual([pull.pullId]);
    expect(await readTeamCommitReceipt(desk.as(author), 'push-1')).toEqual(receipt);
    expect(await readTeamCandidate(desk.as(reader), pull.pullId, refreshed.candidateId)).toEqual(before);
    const { candidate } = await desk.view(admin, pull.pullId);
    expect(candidate).toMatchObject({ source: 't-2' });
    const regenerated = await readTeamCandidate(desk.as(reader), pull.pullId, candidate?.candidateId ?? '');
    expect(regenerated.changes).toMatchObject([{ entityId: 't-p', operation: 'insert', after: { amount: 2 } }]);
  });
});
