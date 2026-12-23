/**
 * 保留已有批准的判定（US-322、Admin 协作契约 C04 修订 ②）：新候选什么时候沿用旧候选的批准归属。逐项列出：只有主干头前进、来源要改的内容
 * 逐项不变时沿用；来源、共同起点、规则版本、schema 版本、冲突选择、改动内容任一不同，或两份里有一份带着冲突、检查没过，就是自己的归属。
 */
import type { TeamCandidate, TeamConflict } from '../pull-protocol.js';
import { teamDigestOf, teamSummaryOf, type TeamRecordDelta } from '../pull-records.js';
import { teamCandidateOf, type TeamCandidateDraft } from '../server/pull-candidate.js';
import { priceSchema } from './pull-fixtures.js';

const price = { namespace: 'pricing', entity: 'Price', entityId: 'p1' };
const conflict: TeamConflict = { ...price, field: 'amount', base: 100, source: 120, target: 999 };

/** 一份预览的现场里会变的几项。 */
interface Scene {
  readonly keep?: boolean;
  readonly source?: string;
  readonly target?: string;
  readonly base?: string;
  readonly policyRevision?: number;
  readonly schemaVersion?: number;
  readonly resolutions?: TeamCandidateDraft['resolutions'];
  readonly conflicts?: readonly TeamConflict[];
  readonly findings?: TeamCandidateDraft['computed']['findings'];
  /** 改动前后的价格；没有改动为 `null` */
  readonly amounts?: readonly [number, number] | null;
}

/** 把 p1 的价格从 `before` 改成 `after`。 */
const priced = ([before, after]: readonly [number, number]): TeamRecordDelta => ({
  inserts: [],
  updates: [{ before: { ...price, fields: { amount: before } }, after: { ...price, fields: { amount: after } } }],
  deletes: []
});
const unchanged: TeamRecordDelta = { inserts: [], updates: [], deletes: [] };

/** 按现场生成一份预览，`previous` 是它之前的那一份。 */
async function preview(scene: Scene = {}, previous?: TeamCandidate): Promise<TeamCandidate> {
  const { amounts = [100, 120] } = scene;
  const delta = amounts === null ? unchanged : priced(amounts);
  return teamCandidateOf({
    pullId: 'pull',
    workbench: {
      trunk: 'main',
      schema: { ...priceSchema, version: scene.schemaVersion ?? 1 },
      policy: { stages: [{ name: 'business', minimum: 1, reviewers: [] }], keepApprovals: scene.keep ?? true },
      policyRevision: scene.policyRevision ?? 1
    },
    heads: { source: scene.source ?? 'source', target: scene.target ?? 'main-1' },
    resolutions: scene.resolutions ?? [],
    computed: {
      base: scene.base ?? 'base',
      sideCommitIds: ['source'],
      sourceAuthors: ['author'],
      conflicts: scene.conflicts ?? [],
      delta,
      digest: await teamDigestOf(delta),
      summary: teamSummaryOf(delta),
      findings: scene.findings ?? [],
      targetContent: new Map(),
      order: []
    },
    createdBy: 'author',
    now: 0,
    previous
  });
}

describe('保留已有批准：新候选沿用谁的批准归属', () => {
  it('先后两次只有主干前进时，都沿用签发批准的那一份', async () => {
    const first = await preview();
    expect(first.approvalBase).toBe(first.candidateId);
    const second = await preview({ target: 'main-2' }, first);
    expect(second.approvalBase).toBe(first.candidateId);
    const third = await preview({ target: 'main-3' }, second);
    expect(third.approvalBase).toBe(first.candidateId);
  });

  it('开关关着时，主干前进之后的新候选也是自己的归属', async () => {
    const first = await preview({ keep: false });
    const next = await preview({ keep: false, target: 'main-2' }, first);
    expect(next.approvalBase).toBe(next.candidateId);
  });

  it.each<[string, Scene]>([
    ['来源更新', { source: 'source-2' }],
    ['主干没有前进', { target: 'main-1' }],
    ['共同起点改变', { base: 'base-2' }],
    ['审核规则修订', { policyRevision: 2 }],
    ['数据模式改变', { schemaVersion: 2 }],
    ['冲突选择改变', { resolutions: [{ ...price, field: 'amount', choice: 'custom', value: 999 }] }],
    ['主干已含来源的修改', { amounts: null }],
    ['替换的旧值不同', { amounts: [99, 120] }],
    ['最终写入的值不同', { amounts: [100, 999] }],
    ['检查没过', { findings: [{ ...price, field: 'amount', problem: 'value' }] }],
    ['有没解决的冲突', { conflicts: [conflict] }]
  ])('%s：不沿用', async (_name, changed) => {
    const first = await preview();
    const next = await preview({ target: 'main-2', ...changed }, first);
    expect(next.approvalBase).toBe(next.candidateId);
  });

  it.each<[string, Scene]>([
    ['检查没过', { findings: [{ ...price, field: 'amount', problem: 'value' }] }],
    ['有冲突', { conflicts: [conflict] }]
  ])('上一份%s：刷新之后不会转为已获批准', async (_name, scene) => {
    const next = await preview({ target: 'main-2' }, await preview(scene));
    expect(next.approvalBase).toBe(next.candidateId);
  });
});
