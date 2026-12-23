/**
 * US-339 × US-342 集成：预览生命周期的命令（改指来源、草稿、审核者刷新、审核中推送）与只读查询（审计页、PR 列表、审核收件箱、
 * 候选的结果增量、回执）合在一起时的行为。服务端是真的引擎，存储在内存里（`MemoryTeamDatabase`），与命令入口同一组函数。
 * 扩展钩子的 `readCandidateDelta`（US-334、US-342，Admin ADMIN-US-290 E2 的平台后续 P-E3）与只读查询是同一个重算，也在这里对账。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { describe, expect, it } from 'vitest';
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamResolution } from '../pull-protocol.js';
import { teamRecordKeyText, type TeamRecordDelta } from '../pull-records.js';
import { teamCandidateChangePageLimit, type TeamCandidateChange } from '../read-protocol.js';
import { parseTeamCommitUpload, uploadTeamCommits } from '../server/commit-engine.js';
import { TeamExtensionFault, type TeamHookReads, type TeamServerExtension } from '../server/extension.js';
import {
  createTeamPull,
  editTeamPull,
  generateTeamCandidate,
  mergeTeamBranch,
  retargetTeamPull,
  setTeamPullDraft
} from '../server/pull-engine.js';
import {
  parseTeamCandidateCommand,
  parseTeamPullCreateCommand,
  parseTeamPullDraftCommand,
  parseTeamPullEditCommand,
  parseTeamPullRetargetCommand,
  parseTeamSubmitCommand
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
import {
  admin,
  author,
  finance,
  merger,
  now,
  PriceDesk,
  prices,
  priceSchema,
  priceUnit,
  reader,
  reviewer,
  taskCommit
} from './pull-fixtures.js';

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

/** 只读查询的改动列表还原成增量（两边都按记录位置排序）。 */
function deltaOf(changes: readonly TeamCandidateChange[]): TeamRecordDelta {
  const at = ({ namespace, entity, entityId }: TeamCandidateChange, fields: TeamCandidateChange['after']) => ({
    namespace,
    entity,
    entityId,
    fields: { ...fields }
  });
  const of = (operation: TeamCandidateChange['operation']) => changes.filter(change => change.operation === operation);
  return {
    inserts: of('insert').map(change => at(change, change.after)),
    updates: of('update').map(change => ({ before: at(change, change.before), after: at(change, change.after) })),
    deletes: of('delete').map(change => at(change, change.before))
  };
}

/** 装了扩展的价目表：每次读 PR，`mergeBlockers` 都在它的事务里跑一次 `read`，交出读到的（或抛出的）。 */
async function readingDesk() {
  let read: ((reads: TeamHookReads) => Promise<unknown>) | null = null;
  const extension: TeamServerExtension = {
    mergeBlockers: async ({ reads }) => {
      await read?.(reads);
      return [];
    }
  };
  const desk = await new PriceDesk(prices, undefined, extension).open();
  /** 在读 `pullId` 的事务里跑 `work`；`work` 抛的错照扩展的规矩归类。 */
  const within = async <T>(pullId: string, work: (reads: TeamHookReads) => Promise<T>): Promise<T> => {
    const results: T[] = [];
    read = async reads => void results.push(await work(reads));
    try {
      await desk.view(admin, pullId);
    } finally {
      read = null;
    }
    return results[0];
  };
  return { desk, within };
}

describe('ADMIN-US-290 P-E3：钩子的 readCandidateDelta', () => {
  it('一键合并：mergeBlockers 与 afterCommand 都读得到同一个事务里刚生成的候选，结果与事件的 delta 逐项相同', async () => {
    const seen: [string, TeamRecordDelta][] = [];
    const deltas: TeamRecordDelta[] = [];
    const extension: TeamServerExtension = {
      mergeBlockers: async ({ reads, partition }, pull, { candidate }) => {
        seen.push([
          'mergeBlockers',
          await reads.readCandidateDelta(partition, pull.pullId, candidate?.candidateId ?? '')
        ]);
        return [];
      },
      afterCommand: async ({ reads, partition }, event) => {
        if (event.command !== 'merge_branch') return;
        const { pullId, candidateId } = event.result.candidate;
        seen.push(['afterCommand', await reads.readCandidateDelta(partition, pullId, candidateId)]);
        deltas.push(...event.steps.flatMap(step => ('delta' in step ? [step.delta] : [])));
      }
    };
    const desk = await new PriceDesk(prices, undefined, extension).open({ stages: [], keepApprovals: false });
    const mergeBranch = (name: string, head: string) => {
      const body = { operationId: operation(), sourceRef: `tasks/${name}`, title: name, expectedSourceHead: head };
      return mergeTeamBranch(desk.as(merger), parseTeamSubmitCommand(body));
    };
    await mergeBranch('seed', await desk.task(merger, 'seed', [insert('a'), insert('b')]));
    // 任务分支从旧的主干头开：主干先往前走一步，三方内容各不相同
    const head = await desk.task(merger, 'mixed', [
      priceUnit('update', 'a', { amount: 5 }, { amount: 1 }),
      priceUnit('delete', 'b', null, { id: 'b', sku: 'b', amount: 1 }),
      insert('c')
    ]);
    await mergeBranch('ahead', await desk.task(merger, 'ahead', [insert('d')]));
    seen.length = 0;
    deltas.length = 0;
    await mergeBranch('mixed', head);
    const [candidate, merge] = deltas;
    expect(candidate).toMatchObject({
      inserts: [{ entityId: 'c' }],
      updates: [{ before: { fields: { amount: 1 } }, after: { entityId: 'a', fields: { amount: 5 } } }],
      deletes: [{ entityId: 'b' }]
    });
    expect(merge).toEqual(candidate);
    expect(seen).toEqual([
      ['mergeBlockers', candidate],
      ['afterCommand', candidate]
    ]);
  });

  it('旧候选：清单换了版本、主干又改了同一条记录、PR 有了新候选之后，仍与只读查询的改动相同；读法不加锁、什么都不写', async () => {
    const { desk, within } = await readingDesk();
    await desk.land(author, 'seed', [insert('a')]);
    await desk.task(author, 't', [priceUnit('update', 'a', { sku: 'A2' }, { sku: 'a' }), insert('b')]);
    const { pullId } = await desk.create(author, 'tasks/t');
    const old = await desk.candidate(author, pullId);
    await desk.land(author, 'later', [priceUnit('update', 'a', { amount: 9 }, { amount: 1 })]);
    await desk.register(admin, { ...priceSchema, version: 2 });
    const fresh = await desk.candidate(author, pullId);
    await desk.view(admin, pullId);
    const viewing = desk.database.lockLog.at(-1);
    for (const { candidateId } of [old, fresh]) {
      const { changes } = await readTeamCandidate(desk.as(reader), pullId, candidateId);
      const before = structuredClone(desk.database.state);
      expect(await within(pullId, reads => reads.readCandidateDelta(prices, pullId, candidateId))).toEqual(
        deltaOf(changes)
      );
      expect(changes).toHaveLength(2);
      expect(desk.database.lockLog.at(-1)).toEqual(viewing);
      expect(desk.database.state).toEqual(before);
    }
  });

  it('钩子的读法交出的每一层都是副本：改了提交的单元、时间与记录的字段，平台的状态不变', async () => {
    const { desk, within } = await readingDesk();
    await desk.land(author, 'seed', [insert('a')]);
    await desk.task(author, 't', [insert('b')]);
    const { pullId } = await desk.create(author, 'tasks/t');
    const before = structuredClone(desk.database.state);
    const commits = await within(pullId, async reads => {
      const [commit] = await reads.readCommitRecords(prices, ['t-1']);
      const [record] = await reads.readRecords(prices, [{ namespace: 'public', entity: 'Price', entityId: 'a' }]);
      Object.assign(commit.units[0].patch ?? {}, { sku: '改掉' });
      commit.createdAt.setTime(0);
      Object.assign(record.fields, { sku: '改掉' });
      return reads.readCommitRecords(prices, ['t-1']);
    });
    expect(commits).toEqual([desk.database.commit(prices, 't-1').record]);
    expect(commits[0].createdAt).toBeInstanceOf(Date);
    expect(desk.database.state).toEqual(before);
  });

  it('不分页：改动超过只读查询一页的条数时照样一次交回全部', async () => {
    const { desk, within } = await readingDesk();
    const count = teamCandidateChangePageLimit + 1;
    await desk.task(
      author,
      'big',
      Array.from({ length: count }, (_item, index) => insert(`r-${index}`))
    );
    const { pullId } = await desk.create(author, 'tasks/big');
    const { candidateId } = await desk.candidate(author, pullId);
    const page = await readTeamCandidate(desk.as(reader), pullId, candidateId);
    expect([page.changes.length, page.total]).toEqual([teamCandidateChangePageLimit, count]);
    const delta = await within(pullId, reads => reads.readCandidateDelta(prices, pullId, candidateId));
    expect(delta.inserts).toHaveLength(count);
    expect(new Set(delta.inserts.map(teamRecordKeyText)).size).toBe(count);
  });

  it('PR 不存在、候选不存在或属于别的 PR：not_found；钩子不接住即 TeamExtensionFault', async () => {
    const { desk, within } = await readingDesk();
    const raised = async (name: string) => {
      await desk.task(author, name, [insert(name)]);
      const { pullId } = await desk.create(author, `tasks/${name}`);
      return desk.candidate(author, pullId);
    };
    const [mine, other] = [await raised('m'), await raised('o')];
    const cases = [
      ['missing', mine.candidateId, { pullId: 'missing' }],
      [mine.pullId, 'missing', { candidateId: 'missing' }],
      [mine.pullId, other.candidateId, { candidateId: other.candidateId }]
    ] as const;
    for (const [pullId, candidateId, details] of cases) {
      const caught = await within(mine.pullId, reads =>
        reads.readCandidateDelta(prices, pullId, candidateId).catch((error: unknown) => error)
      );
      expect(caught).toBeInstanceOf(TeamCommitError);
      expect(caught).toMatchObject({ code: 'not_found', details });
      const thrown = await within(mine.pullId, reads => reads.readCandidateDelta(prices, pullId, candidateId)).catch(
        (error: unknown) => error
      );
      expect(thrown).toBeInstanceOf(TeamExtensionFault);
      expect((thrown as TeamExtensionFault).cause).toMatchObject({ code: 'not_found', details });
    }
  });
});
