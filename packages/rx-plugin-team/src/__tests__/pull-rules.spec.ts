/**
 * 审核聚合（US-322，Admin 协作契约 C05）：要求修改阻塞、批准的有效性、回避名单、阶段归入与保留已有批准。
 */
import {
  teamApprovalStagesOf,
  teamDefaultMergePolicy,
  teamProtectionOf,
  type TeamMergePolicy,
  type TeamReview
} from '../pull-protocol.js';
import {
  aggregateTeamReviews,
  teamExcluded,
  teamListedInStages,
  teamReviewRevision,
  teamStageWaiting,
  type TeamMemberState,
  type TeamReviewAggregateInput
} from '../pull-rules.js';

const reviewer = (userId: string, generation = 1, permissions = ['read', 'review']): TeamMemberState => ({
  userId,
  permissions,
  generation
});
const membersOf = (...members: TeamMemberState[]) => new Map(members.map(member => [member.userId, member]));

let seq = 0;
const review = (reviewerId: string, verdict: TeamReview['verdict'], extra: Partial<TeamReview> = {}): TeamReview => ({
  seq: ++seq,
  reviewerId,
  verdict,
  candidateId: verdict === 'dismiss' ? null : 'c1',
  generation: 1,
  dismissedReviewerId: null,
  reason: '',
  createdAt: '2026-12-18T00:00:00.000Z',
  ...extra
});

const twoStages: TeamMergePolicy = {
  stages: [
    { name: 'business', minimum: 1, reviewers: [] },
    { name: 'finance', minimum: 1, reviewers: ['erin'] }
  ],
  keepApprovals: false
};

const input = (overrides: Partial<TeamReviewAggregateInput>): TeamReviewAggregateInput => ({
  policy: teamDefaultMergePolicy,
  reviews: [],
  members: membersOf(reviewer('carol'), reviewer('erin'), reviewer('frank')),
  candidate: { candidateId: 'c1', approvalBase: 'c1' },
  approvalBases: new Map(),
  excluded: new Set(['bob']),
  ...overrides
});

describe('aggregateTeamReviews：要求修改与批准', () => {
  it('一名非作者的审核者批准当前候选：默认规则凑齐', () => {
    const result = aggregateTeamReviews(input({ reviews: [review('carol', 'approve')] }));
    expect(result.approved).toBe(true);
    expect(result.stages).toEqual([{ name: 'review', minimum: 1, approverIds: ['carol'], complete: true }]);
  });

  it('要求修改阻塞，别人的批准不能抵消；他本人的批准或撤销解除', () => {
    const blocked = aggregateTeamReviews(
      input({ reviews: [review('frank', 'request_changes'), review('carol', 'approve')] })
    );
    expect(blocked.changesRequestedBy).toEqual(['frank']);
    expect(blocked.approved).toBe(true);
    const own = aggregateTeamReviews(
      input({ reviews: [review('frank', 'request_changes'), review('frank', 'approve')] })
    );
    expect(own.changesRequestedBy).toEqual([]);
    const dismissed = aggregateTeamReviews(
      input({
        reviews: [review('frank', 'request_changes'), review('alice', 'dismiss', { dismissedReviewerId: 'frank' })]
      })
    );
    expect(dismissed.changesRequestedBy).toEqual([]);
    expect(dismissed.approved).toBe(false);
  });

  it('失去审核权的审核者留下的要求修改照样阻塞（C05：遗留的要求修改仍待显式解除）', () => {
    const result = aggregateTeamReviews(
      input({ reviews: [review('frank', 'request_changes')], members: membersOf(reviewer('carol')) })
    );
    expect(result.changesRequestedBy).toEqual(['frank']);
  });

  it.each([
    ['针对旧候选', [review('carol', 'approve', { candidateId: 'c0' })], membersOf(reviewer('carol'))],
    ['权限代次变了', [review('carol', 'approve')], membersOf(reviewer('carol', 2))],
    ['失去 review', [review('carol', 'approve')], membersOf(reviewer('carol', 1, ['read', 'edit']))],
    ['不再是有效成员', [review('carol', 'approve')], membersOf()],
    ['在回避名单上', [review('bob', 'approve')], membersOf(reviewer('bob'))],
    [
      '最新的结论是要求修改',
      [review('carol', 'approve'), review('carol', 'request_changes')],
      membersOf(reviewer('carol'))
    ]
  ])('批准不计数：%s', (_name, reviews, members) => {
    expect(aggregateTeamReviews(input({ reviews, members })).approved).toBe(false);
  });

  it('没有候选时什么批准都不计数', () => {
    expect(aggregateTeamReviews(input({ reviews: [review('carol', 'approve')], candidate: null })).approved).toBe(
      false
    );
  });

  it('零个审批阶段（直接合并档）：不需要批准，要求修改照样阻塞', () => {
    const direct = { stages: [], keepApprovals: false };
    const result = aggregateTeamReviews(input({ policy: direct, reviews: [review('frank', 'request_changes')] }));
    expect(result.approved).toBe(true);
    expect(result.changesRequestedBy).toEqual(['frank']);
  });
});

describe('onlyActiveReviewersBlock：只有此刻还能审核的人的要求修改阻塞', () => {
  const lapsing = (overrides: Partial<TeamReviewAggregateInput>) =>
    aggregateTeamReviews(input({ onlyActiveReviewersBlock: true, ...overrides }));

  it.each([
    ['不再是有效成员', membersOf(reviewer('carol'))],
    ['失去 review', membersOf(reviewer('carol'), reviewer('frank', 2, ['read', 'edit']))]
  ])('%s：不再阻塞；同一份记录不打开时照样阻塞', (_name, members) => {
    const reviews = [review('frank', 'request_changes')];
    expect(lapsing({ reviews, members }).changesRequestedBy).toEqual([]);
    expect(aggregateTeamReviews(input({ reviews, members })).changesRequestedBy).toEqual(['frank']);
  });

  it('只是权限代次变了照样阻塞；失去之后又能审核的人，他的要求修改重新阻塞', () => {
    const reviews = [review('frank', 'request_changes')];
    expect(lapsing({ reviews, members: membersOf(reviewer('frank', 3)) }).changesRequestedBy).toEqual(['frank']);
  });

  it('只去掉不能审核的人的，别人的照样阻塞、先后不变；批准的计数不受影响', () => {
    const reviews = [
      review('frank', 'request_changes'),
      review('erin', 'request_changes'),
      review('dave', 'request_changes'),
      review('carol', 'approve')
    ];
    const members = membersOf(reviewer('carol'), reviewer('dave'), reviewer('frank', 1, ['read']), reviewer('erin'));
    const result = lapsing({ reviews, members });
    expect(result.changesRequestedBy).toEqual(['erin', 'dave']);
    expect(result.approved).toBe(true);
  });
});

describe('阶段归入', () => {
  it('两个阶段：前一阶段凑齐之后才进后一阶段，一人只计一个阶段，名单指定本人的阶段优先', () => {
    const erinFirst = aggregateTeamReviews(input({ policy: twoStages, reviews: [review('erin', 'approve')] }));
    expect(erinFirst.stages.map(stage => stage.approverIds)).toEqual([['erin'], []]);
    const both = aggregateTeamReviews(
      input({ policy: twoStages, reviews: [review('carol', 'approve'), review('erin', 'approve')] })
    );
    expect(both.stages.map(stage => stage.approverIds)).toEqual([['carol'], ['erin']]);
    expect(both.approved).toBe(true);
    const reordered = aggregateTeamReviews(
      input({ policy: twoStages, reviews: [review('erin', 'approve'), review('carol', 'approve')] })
    );
    expect(reordered.stages.map(stage => stage.approverIds)).toEqual([['erin'], []]);
    expect(reordered.approved).toBe(false);
  });

  it('批准的门：只在后一阶段合格、前一阶段没凑齐时要等；不在任何名单上的成员不能批准', () => {
    const named: TeamMergePolicy = {
      stages: [
        { name: 'business', minimum: 1, reviewers: ['carol'] },
        { name: 'finance', minimum: 1, reviewers: ['erin'] }
      ],
      keepApprovals: false
    };
    const empty = aggregateTeamReviews(input({ policy: named })).stages;
    expect(teamStageWaiting(named, empty, 'erin')).toEqual(['business']);
    expect(teamStageWaiting(named, empty, 'carol')).toEqual([]);
    const done = aggregateTeamReviews(input({ policy: named, reviews: [review('carol', 'approve')] })).stages;
    expect(teamStageWaiting(named, done, 'erin')).toEqual([]);
    expect(teamListedInStages(named, 'frank')).toBe(false);
    expect(teamListedInStages({ stages: [], keepApprovals: false }, 'frank')).toBe(true);
  });

  it('保留已有批准：只在打开开关时认批准归属相同的旧候选', () => {
    const kept = { ...twoStages, keepApprovals: true };
    const reviews = [
      review('carol', 'approve', { candidateId: 'c0' }),
      review('erin', 'approve', { candidateId: 'c0' })
    ];
    const carried = input({
      reviews,
      candidate: { candidateId: 'c1', approvalBase: 'c0' },
      approvalBases: new Map([['c0', 'c0']])
    });
    expect(aggregateTeamReviews({ ...carried, policy: kept }).approved).toBe(true);
    expect(aggregateTeamReviews({ ...carried, policy: twoStages }).approved).toBe(false);
    const fresh = input({
      reviews,
      candidate: { candidateId: 'c1', approvalBase: 'c1' },
      approvalBases: new Map([['c0', 'c0']])
    });
    expect(aggregateTeamReviews({ ...fresh, policy: kept }).approved).toBe(false);
  });
});

/** US-337：业务与财务两个阶段并行，法务等两者都凑齐；各阶段指定审核人。 */
const parallel: TeamMergePolicy = {
  stages: [
    { id: 'business', name: '业务', minimum: 1, reviewers: ['carol'], after: [] },
    { id: 'finance', name: '财务', minimum: 1, reviewers: ['erin'], after: [] },
    { id: 'legal', name: '法务', minimum: 1, reviewers: ['frank'], after: ['business', 'finance'] }
  ],
  keepApprovals: false
};

describe('US-337 阶段前置：按 after 并行', () => {
  it('AC#1 两个没有前置的阶段：财务先批、业务后批，都被接受、各归入自己的阶段，两者凑齐即凑齐', () => {
    const two: TeamMergePolicy = { stages: parallel.stages.slice(0, 2), keepApprovals: false };
    const empty = aggregateTeamReviews(input({ policy: two })).stages;
    expect(teamStageWaiting(two, empty, 'erin')).toEqual([]);
    expect(teamStageWaiting(two, empty, 'carol')).toEqual([]);
    const financeFirst = aggregateTeamReviews(input({ policy: two, reviews: [review('erin', 'approve')] }));
    expect(financeFirst.stages.map(stage => stage.approverIds)).toEqual([[], ['erin']]);
    expect(teamStageWaiting(two, financeFirst.stages, 'carol')).toEqual([]);
    const both = aggregateTeamReviews(
      input({ policy: two, reviews: [review('erin', 'approve'), review('carol', 'approve')] })
    );
    expect(both.stages.map(stage => stage.approverIds)).toEqual([['carol'], ['erin']]);
    expect(both.approved).toBe(true);
  });

  it('AC#2 法务等业务与财务：只有业务凑齐时在等财务，财务也凑齐之后可以批准', () => {
    const businessOnly = aggregateTeamReviews(input({ policy: parallel, reviews: [review('carol', 'approve')] }));
    expect(teamStageWaiting(parallel, businessOnly.stages, 'frank')).toEqual(['finance']);
    const early = aggregateTeamReviews(
      input({ policy: parallel, reviews: [review('frank', 'approve'), review('carol', 'approve')] })
    );
    expect(early.stages.map(stage => stage.approverIds)).toEqual([['carol'], [], []]);
    const ready = aggregateTeamReviews(
      input({ policy: parallel, reviews: [review('carol', 'approve'), review('erin', 'approve')] })
    );
    expect(teamStageWaiting(parallel, ready.stages, 'frank')).toEqual([]);
    const all = aggregateTeamReviews(
      input({
        policy: parallel,
        reviews: [review('frank', 'approve'), review('carol', 'approve'), review('erin', 'approve')]
      })
    );
    expect(all.stages.map(stage => stage.approverIds)).toEqual([['carol'], ['erin'], ['frank']]);
    expect(all.approved).toBe(true);
  });

  it('AC#9 阶段进度带标识、前置与在等的阶段（直接或间接的前置里还没凑齐的，按规则里的顺序）', () => {
    const businessOnly = aggregateTeamReviews(input({ policy: parallel, reviews: [review('carol', 'approve')] }));
    expect(businessOnly.stages).toEqual([
      { id: 'business', name: '业务', minimum: 1, after: [], approverIds: ['carol'], complete: true, waiting: [] },
      { id: 'finance', name: '财务', minimum: 1, after: [], approverIds: [], complete: false, waiting: [] },
      {
        id: 'legal',
        name: '法务',
        minimum: 1,
        after: ['business', 'finance'],
        approverIds: [],
        complete: false,
        waiting: ['finance']
      }
    ]);
    const chain: TeamMergePolicy = {
      stages: [
        { id: 'a', name: 'A', minimum: 1, reviewers: ['carol'], after: [] },
        { id: 'b', name: 'B', minimum: 1, reviewers: ['erin'], after: ['a'] },
        { id: 'c', name: 'C', minimum: 1, reviewers: ['frank'], after: ['b'] }
      ],
      keepApprovals: false
    };
    const none = aggregateTeamReviews(input({ policy: chain })).stages;
    expect(none.map(stage => stage.waiting)).toEqual([[], ['a'], ['a', 'b']]);
    expect(teamStageWaiting(chain, none, 'frank')).toEqual(['a', 'b']);
  });

  it('AC#6 指定审核人失去 review：他的批准不计数，阶段仍缺人', () => {
    const reviews = [review('carol', 'approve'), review('erin', 'approve')];
    const revoked = membersOf(reviewer('carol'), reviewer('erin', 2, ['read']), reviewer('frank'));
    const result = aggregateTeamReviews(input({ policy: parallel, reviews, members: revoked }));
    expect(result.stages.map(stage => stage.complete)).toEqual([true, false, false]);
    expect(result.stages[2].waiting).toEqual(['finance']);
    expect(result.approved).toBe(false);
  });

  it('AC#8 保留已有批准：并行阶段沿用旧候选上的批准，各自的归属照旧', () => {
    const kept = { ...parallel, keepApprovals: true };
    const reviews = [
      review('erin', 'approve', { candidateId: 'c0' }),
      review('carol', 'approve', { candidateId: 'c0' }),
      review('frank', 'approve', { candidateId: 'c0' })
    ];
    const carried = aggregateTeamReviews(
      input({
        policy: kept,
        reviews,
        candidate: { candidateId: 'c1', approvalBase: 'c0' },
        approvalBases: new Map([['c0', 'c0']])
      })
    );
    expect(carried.stages.map(stage => stage.approverIds)).toEqual([['carol'], ['erin'], ['frank']]);
    expect(carried.approved).toBe(true);
    const financeOnly = aggregateTeamReviews(
      input({
        policy: kept,
        reviews: [review('erin', 'approve', { candidateId: 'c0' })],
        candidate: { candidateId: 'c1', approvalBase: 'c0' },
        approvalBases: new Map([['c0', 'c0']])
      })
    );
    expect(financeOnly.stages.map(stage => stage.approverIds)).toEqual([[], ['erin'], []]);
  });

  it('AC#7 旧形状（阶段没有标识与 after）按先后推出：标识取阶段名，每个阶段等前一个；等的阶段与今天相同', () => {
    expect(teamApprovalStagesOf(twoStages)).toEqual([
      { id: 'business', name: 'business', minimum: 1, reviewers: [], after: [] },
      { id: 'finance', name: 'finance', minimum: 1, reviewers: ['erin'], after: ['business'] }
    ]);
    expect(teamApprovalStagesOf(parallel)).toEqual(parallel.stages);
    expect(teamApprovalStagesOf(teamDefaultMergePolicy)).toEqual([
      { id: 'review', name: 'review', minimum: 1, reviewers: [], after: [] }
    ]);
    const three: TeamMergePolicy = {
      stages: [
        { name: 'A', minimum: 1, reviewers: ['carol'] },
        { name: 'B', minimum: 1, reviewers: ['erin'] },
        { name: 'C', minimum: 1, reviewers: ['frank'] }
      ],
      keepApprovals: false
    };
    const empty = aggregateTeamReviews(input({ policy: three })).stages;
    expect(empty).toEqual([
      { name: 'A', minimum: 1, approverIds: [], complete: false },
      { name: 'B', minimum: 1, approverIds: [], complete: false },
      { name: 'C', minimum: 1, approverIds: [], complete: false }
    ]);
    expect(teamStageWaiting(three, empty, 'frank')).toEqual(['A', 'B']);
    const early = aggregateTeamReviews(
      input({ policy: three, reviews: [review('frank', 'approve'), review('erin', 'approve')] })
    );
    expect(early.stages.map(stage => stage.approverIds)).toEqual([[], [], []]);
  });
});

describe('回避名单、审核修订号与主干保护档位', () => {
  it('回避名单：作者、来源提交的作者；候选上有手动填写时加上它的生成者', () => {
    const candidate = { sourceAuthors: ['bob', 'alice'], resolutions: [], createdBy: 'dave' };
    expect([...teamExcluded({ authorId: 'bob' }, candidate)].sort()).toEqual(['alice', 'bob']);
    const custom = {
      ...candidate,
      resolutions: [{ namespace: 'p', entity: 'A', entityId: 'a', field: 'x', choice: 'custom' as const, value: 1 }]
    };
    expect([...teamExcluded({ authorId: 'bob' }, custom)].sort()).toEqual(['alice', 'bob', 'dave']);
    expect([...teamExcluded({ authorId: 'bob' }, null)]).toEqual(['bob']);
  });

  it('审核修订号：自己的结论条数加上撤销自己的条数', () => {
    const reviews = [
      review('frank', 'request_changes'),
      review('alice', 'dismiss', { dismissedReviewerId: 'frank' }),
      review('carol', 'approve')
    ];
    expect(teamReviewRevision(reviews, 'frank')).toBe(2);
    expect(teamReviewRevision(reviews, 'alice')).toBe(0);
    expect(teamReviewRevision(reviews, 'carol')).toBe(1);
  });

  it('档位由阶段推出：零个阶段是 direct，默认是 review，其余是 staged', () => {
    expect(teamProtectionOf({ stages: [], keepApprovals: false })).toBe('direct');
    expect(teamProtectionOf(teamDefaultMergePolicy)).toBe('review');
    expect(teamProtectionOf(twoStages)).toBe('staged');
    expect(teamProtectionOf({ stages: [{ name: 'x', minimum: 2, reviewers: [] }], keepApprovals: false })).toBe(
      'staged'
    );
  });
});
