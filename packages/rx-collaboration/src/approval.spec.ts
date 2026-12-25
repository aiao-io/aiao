import { describe, expect, it } from 'vitest';
import {
  approvableBy,
  approversNow,
  branchBlockers,
  concludedReviewers,
  lineageBlockers,
  lineageLimit,
  lineageOf,
  lineageTooLong,
  listedInStages,
  reassignment,
  reviewExclusion,
  stageAssignment,
  stageCoverage,
  stageWaiting
} from './approval.js';
import type { CandidateSummary, Member, Permission, Policy, PullRequest, Review, Stage } from './model.js';

/**
 * 通知收件人的纯规则（ADMIN-US-262 步骤三，契约 C05、C07）：送审当下能批准的成员（被请求审核）与在这条变更请求上给过结论的
 * 审核者（有新版本）。资格与批准的有效性同一份规则（`approval.ts`）。
 */
const member = (id: string, permissions: Permission[], active = true): Member => ({
  id,
  email: `${id}@example.test`,
  permissions,
  generation: 1,
  active
});
const members: Record<string, Member> = {
  jia: member('jia', ['read', 'edit', 'comment']),
  yi: member('yi', ['read', 'comment', 'review']),
  geng: member('geng', ['read', 'comment', 'review']),
  bing: member('bing', ['read', 'edit', 'comment', 'review', 'merge']),
  gone: member('gone', ['read', 'comment', 'review'], false),
  viewer: member('viewer', ['read'])
};
const pr: PullRequest = {
  id: 'cr',
  taskId: 'jia',
  authorId: 'jia',
  title: '调价',
  description: '',
  target: 'shared',
  status: 'review',
  revision: 0,
  candidateId: 'cand',
  subscribers: ['jia'],
  autoMerge: null
};
/** 来源分支：甲是所有者，也是唯一推送过版本的人（ADMIN-US-254 的两份名单）。 */
const branch = { ownerId: 'jia', pastOwners: ['jia'], versionAuthors: ['jia'] };
const stage = (id: string, reviewers: string[] = [], after: string[] = []): Stage => ({
  id,
  name: id,
  minimum: 1,
  reviewers,
  after
});
const policy = (...stages: Stage[]): Policy => ({ version: 1, stages });
const review = (
  reviewerId: string,
  decision: Review['decision'],
  revision = 1,
  extra: Partial<Review> = {}
): Review => ({
  id: `${reviewerId}-${revision}`,
  prId: 'cr',
  reviewerId,
  source: 's',
  candidateId: 'cand',
  stageId: 'review',
  decision,
  generation: 1,
  revision,
  reason: '',
  at: revision,
  ...extra
});

/** 变更请求当前的合并预览：只做了二选一（没有手动填写），生成者是作者甲。 */
const cand: Pick<CandidateSummary, 'id' | 'resolutions' | 'actorId'> = { id: 'cand', resolutions: [], actorId: 'jia' };
/** 在合并预览上把一处冲突处理为手动填写的那一份，生成者是 `actorId`（契约 C05 修订第 ① 项的第四类）。 */
const manual = (actorId: string): Pick<CandidateSummary, 'id' | 'resolutions' | 'actorId'> => ({
  id: 'cand',
  resolutions: [
    { key: 'c/name', choice: 'target' },
    { key: 'd/name', choice: 'custom', value: '手填' }
  ],
  actorId
});

describe('沿用批准仍受当前资格约束（ADMIN-US-264）', () => {
  it('两级审批的第一人沿用后仍占第一阶段，重新生成独立基准时两级均归零', () => {
    const configured = { ...policy(stage('one', ['yi']), stage('two', ['geng'], ['one'])), keepApprovals: true };
    const first = review('yi', 'approve', 1, { candidateId: 'initial' });
    const refreshed = { id: 'next', approvalBaseId: 'initial' };
    const bases = { initial: {} };
    const count = (reviews: Review[], candidate: Pick<CandidateSummary, 'id' | 'approvalBaseId'>) =>
      stageAssignment(configured, members, reviews, pr, candidate, () => null, bases).stages.map(
        stage => stage.approved
      );
    expect(count([first], refreshed)).toEqual([1, 0]);
    const second = review('geng', 'approve', 1, { candidateId: 'next' });
    expect(count([first, second], refreshed)).toEqual([1, 1]);
    expect(count([first, second], { id: 'independent' })).toEqual([0, 0]);
  });

  it('同一批准基准计入一次，授权代次、当前排除名单与关掉开关都会取消计入', () => {
    const configured = { ...policy(stage('review')), keepApprovals: true };
    const next = { id: 'third', approvalBaseId: 'first' };
    const bases = { second: { approvalBaseId: 'first' } };
    const approved = [review('yi', 'approve', 1, { candidateId: 'second' })];
    const count = (selected: Policy, roster: Record<string, Member>, excluded: ReturnType<typeof reviewExclusion>) =>
      stageAssignment(selected, roster, approved, pr, next, excluded, bases).assigned.size;
    expect(count(configured, members, () => null)).toBe(1);
    expect(count({ ...configured, keepApprovals: false }, members, () => null)).toBe(0);
    expect(count(configured, { ...members, yi: { ...members['yi'], generation: 2 } }, () => null)).toBe(0);
    expect(
      count(
        configured,
        members,
        reviewExclusion(pr, { ...cand, actorId: 'yi', resolutions: manual('yi').resolutions }, branch)
      )
    ).toBe(0);
    expect(stageAssignment(configured, members, approved, pr, next, () => null, {}).assigned.size).toBe(0);
  });
});

describe('此刻能批准的成员：被请求审核的收件人（ADMIN-US-262 步骤三）', () => {
  it('需要审核（一个不指定审核人的阶段）：有效、持有审核权、不是变更请求作者的成员都能批准；停用的、只读的与作者不在其中', () => {
    expect(approversNow(policy(stage('review')), members, [], pr, cand, branch)).toEqual(['yi', 'geng', 'bing']);
  });

  it('多级审批：只在没有前置（或前置已完成）的阶段合格的成员能批准，只在后续阶段合格的不在其中；阶段指定了审核人时只认名单', () => {
    const staged = policy(stage('first', ['yi']), stage('second', ['geng'], ['first']));
    expect(approversNow(staged, members, [], pr, cand, branch)).toEqual(['yi']);
    // 前置阶段已由乙的有效批准完成：后续阶段的庚此刻也能批准
    expect(approversNow(staged, members, [review('yi', 'approve')], pr, cand, branch)).toEqual(['yi', 'geng']);
    // 批准针对的是旧预览：前置不算完成
    expect(
      approversNow(staged, members, [review('yi', 'approve', 1, { candidateId: 'old' })], pr, cand, branch)
    ).toEqual(['yi']);
  });

  it('在当前合并预览上手动填写过取值的人不在其中（ADMIN-US-263，C05 修订第 ① 项第四类）', () => {
    expect(approversNow(policy(stage('review')), members, [], pr, manual('bing'), branch)).toEqual(['yi', 'geng']);
  });

  it('无需审核（零个审批阶段）时不需要批准，没有被请求审核的收件人', () => {
    expect(approversNow(policy(), members, [], pr, cand, branch)).toEqual([]);
  });
});

describe('审核资格的排除名单（ADMIN-US-263，C05 修订第 ①、⑥ 项；第二、三类随 ADMIN-US-254 补上）', () => {
  it('第一类：变更请求作者；第四类：当前合并预览带手动填写取值时它的生成者；其余成员不在名单内', () => {
    const excluded = reviewExclusion(pr, manual('bing'), branch);
    expect(['jia', 'bing', 'yi'].map(excluded)).toEqual(['author', 'manual-value', null]);
  });

  it('只做了「用主干的」「用分支的」二选一的预览不排除任何人；没有合并预览时只有作者', () => {
    const chosen = { ...manual('bing'), resolutions: [{ key: 'c/name', choice: 'source' as const }] };
    expect(['jia', 'bing'].map(reviewExclusion(pr, chosen, branch))).toEqual(['author', null]);
    expect(['jia', 'bing'].map(reviewExclusion(pr, null, branch))).toEqual(['author', null]);
  });

  it('第二类：来源分支的当前与历任所有者；第三类：来源分支上任一版本的作者——待接收的接收方不在其中（ADMIN-US-254）', () => {
    const handed = { ownerId: 'yi', pastOwners: ['jia', 'yi'], versionAuthors: ['jia', 'geng'] };
    expect(['jia', 'yi', 'geng', 'bing'].map(reviewExclusion({ authorId: 'zuo' }, null, handed))).toEqual([
      'owner',
      'owner',
      'version-author',
      null
    ]);
    // 名单上的人不在被请求审核的收件人里
    expect(approversNow(policy(stage('review')), members, [], pr, cand, handed)).toEqual(['bing']);
  });

  it('作者自己生成了带手动填写的预览时按第一类记', () => {
    expect(reviewExclusion(pr, manual('jia'), branch)('jia')).toBe('author');
  });
});

describe('批准归入阶段（ADMIN-US-263 AC#4，C05 修订第 ② 项）', () => {
  const reviewer: Permission[] = ['read', 'comment', 'review'];
  /** 作者是左（不审核）；甲、乙、丙都是审核者，不是作者、不在排除名单内。 */
  const staff: Record<string, Member> = {
    zuo: member('zuo', ['read', 'edit', 'comment']),
    jia: member('jia', reviewer),
    yi: member('yi', reviewer),
    bing: member('bing', reviewer)
  };
  const request: PullRequest = { ...pr, authorId: 'zuo' };
  const requestBranch = { ownerId: 'zuo', pastOwners: ['zuo'], versionAuthors: ['zuo'] };
  const preview = { ...cand, actorId: 'zuo' };
  /** `reviewerId` 的第 `revision` 次批准（按写入顺序排在数组里的位置就是服务端接受的先后）。 */
  const approve = (reviewerId: string, revision = 1) => review(reviewerId, 'approve', revision);
  /** 归入结果：各阶段计入的审核者、暂不计入的审核者。 */
  const assign = (
    p: Policy,
    reviews: Review[],
    people: Record<string, Member> = staff,
    current: Pick<CandidateSummary, 'id' | 'resolutions' | 'actorId'> = preview
  ) => {
    const result = stageAssignment(
      p,
      people,
      reviews,
      request,
      current,
      reviewExclusion(request, current, requestBranch)
    );
    return {
      counted: Object.fromEntries(result.stages.map(item => [item.id, item.approverIds])),
      complete: result.stages.filter(item => item.complete).map(item => item.id),
      uncounted: result.uncounted
    };
  };

  it('配置一（两个阶段有先后、都不指定审核人）：甲的批准计入第一阶段；甲再批准一次仍只计他一人；乙的批准计入第二阶段', () => {
    const config = policy(stage('first'), stage('second', [], ['first']));
    expect(assign(config, [approve('jia')])).toEqual({
      counted: { first: ['jia'], second: [] },
      complete: ['first'],
      uncounted: []
    });
    expect(assign(config, [approve('jia'), approve('jia', 2)]).counted).toEqual({ first: ['jia'], second: [] });
    expect(assign(config, [approve('jia'), approve('jia', 2), approve('yi')])).toEqual({
      counted: { first: ['jia'], second: ['yi'] },
      complete: ['first', 'second'],
      uncounted: []
    });
  });

  it('配置二（第一阶段只指定甲，第二阶段在它之后、只指定丙）：甲批准之前丙在等第一阶段；甲批准后丙的批准计入第二阶段', () => {
    const config = policy(stage('first', ['jia']), stage('second', ['bing'], ['first']));
    const before = stageAssignment(
      config,
      staff,
      [],
      request,
      preview,
      reviewExclusion(request, preview, requestBranch)
    );
    expect(stageWaiting(config, before.stages, 'bing')).toEqual(['first']);
    const after = stageAssignment(
      config,
      staff,
      [approve('jia')],
      request,
      preview,
      reviewExclusion(request, preview, requestBranch)
    );
    expect(stageWaiting(config, after.stages, 'bing')).toEqual([]);
    expect(assign(config, [approve('jia'), approve('bing')])).toEqual({
      counted: { first: ['jia'], second: ['bing'] },
      complete: ['first', 'second'],
      uncounted: []
    });
  });

  it('配置三（两个阶段并行，第二阶段只指定甲）：甲的批准计入指定了他的第二阶段，乙的批准计入第一阶段', () => {
    const config = policy(stage('first'), stage('second', ['jia']));
    expect(assign(config, [approve('jia')]).counted).toEqual({ first: [], second: ['jia'] });
    expect(assign(config, [approve('jia'), approve('yi')])).toEqual({
      counted: { first: ['yi'], second: ['jia'] },
      complete: ['first', 'second'],
      uncounted: []
    });
  });

  it('配置四（两个阶段有先后，第二阶段只指定甲）：甲先计入第一阶段；乙的批准被接受、暂不计入；甲再批准一次后乙计入第一阶段、甲计入第二阶段', () => {
    const config = policy(stage('first'), stage('second', ['jia'], ['first']));
    expect(assign(config, [approve('jia')]).counted).toEqual({ first: ['jia'], second: [] });
    const crowded = assign(config, [approve('jia'), approve('yi')]);
    expect(crowded).toEqual({ counted: { first: ['jia'], second: [] }, complete: ['first'], uncounted: ['yi'] });
    // 乙的批准照常接受：他合格的第一阶段没有前置
    const progress = stageAssignment(
      config,
      staff,
      [approve('jia')],
      request,
      preview,
      reviewExclusion(request, preview, requestBranch)
    ).stages;
    expect(stageWaiting(config, progress, 'yi')).toEqual([]);
    expect(assign(config, [approve('jia'), approve('yi'), approve('jia', 2)])).toEqual({
      counted: { first: ['yi'], second: ['jia'] },
      complete: ['first', 'second'],
      uncounted: []
    });
  });

  it('每名审核者只取最新一条有效批准：之后退回修改的不计，针对旧预览的不计，需要两人的阶段同一人批准两次只算一人', () => {
    const config = policy({ ...stage('pair'), minimum: 2 });
    expect(assign(config, [approve('jia'), review('jia', 'request_changes', 2)]).counted).toEqual({ pair: [] });
    expect(assign(config, [approve('jia'), review('jia', 'approve', 2, { candidateId: 'old' })]).counted).toEqual({
      pair: []
    });
    expect(assign(config, [approve('jia'), approve('jia', 2)])).toEqual({
      counted: { pair: ['jia'] },
      complete: [],
      uncounted: []
    });
    // 撤销别人的阻塞意见记在撤销者名下，不是他的结论：不覆盖他的批准
    expect(
      assign(config, [approve('jia'), review('jia', 'dismiss', 2, { dismissedReviewerId: 'yi' }), approve('yi')])
        .counted
    ).toEqual({ pair: ['jia', 'yi'] });
  });

  it('有人的批准失效（撤权、代次变化、回避）后，后面的批准按同一规则自动补位', () => {
    const config = policy(stage('first'), stage('second', [], ['first']));
    const reviews = [approve('jia'), approve('yi'), approve('bing')];
    expect(assign(config, reviews)).toEqual({
      counted: { first: ['jia'], second: ['yi'] },
      complete: ['first', 'second'],
      uncounted: ['bing']
    });
    const shifted = { counted: { first: ['yi'], second: ['bing'] }, complete: ['first', 'second'], uncounted: [] };
    expect(assign(config, reviews, { ...staff, jia: { ...staff['jia'], generation: 2 } })).toEqual(shifted);
    expect(assign(config, reviews, { ...staff, jia: { ...staff['jia'], permissions: ['read'] } })).toEqual(shifted);
    expect(assign(config, reviews, { ...staff, jia: { ...staff['jia'], active: false } })).toEqual(shifted);
    // 回避：甲在当前合并预览上手动填写过取值
    expect(assign(config, reviews, staff, manual('jia'))).toEqual(shifted);
  });

  it('前置阶段的批准失效又补回：排在前面、当时进不了后续阶段的批准在下一轮补上，直到没有变化', () => {
    const config = policy(stage('first', ['jia']), stage('second', ['bing'], ['first']));
    const earlier = [approve('jia'), approve('bing')];
    expect(assign(config, earlier)).toEqual({
      counted: { first: ['jia'], second: ['bing'] },
      complete: ['first', 'second'],
      uncounted: []
    });
    // 甲的角色被调整过（授权代次变了）：他的批准失效，丙的批准等第一阶段，暂不计入
    const regranted = { ...staff, jia: { ...staff['jia'], generation: 2 } };
    expect(assign(config, earlier, regranted)).toEqual({
      counted: { first: [], second: [] },
      complete: [],
      uncounted: ['bing']
    });
    // 甲重新批准：他的最新一条排在丙之后，第一轮丙还进不了第二阶段，下一轮补上
    expect(assign(config, [...earlier, review('jia', 'approve', 2, { generation: 2 })], regranted)).toEqual({
      counted: { first: ['jia'], second: ['bing'] },
      complete: ['first', 'second'],
      uncounted: []
    });
  });

  it('零个审批阶段不需要批准：没有阶段进度，任何人都不在等阶段，名单不限人', () => {
    const none = stageAssignment(
      policy(),
      staff,
      [approve('jia')],
      request,
      preview,
      reviewExclusion(request, preview, requestBranch)
    );
    expect(none.stages).toEqual([]);
    expect(none.uncounted).toEqual(['jia']);
    expect(stageWaiting(policy(), none.stages, 'jia')).toEqual([]);
    expect(listedInStages(policy(), 'jia')).toBe(true);
    expect(approvableBy(policy(), staff, none, reviewExclusion(request, preview, requestBranch))).toEqual({});
  });

  it('批准的门：不在任何阶段名单里的不算列名；在等的阶段按策略顺序列出未完成的前置', () => {
    const config = policy(
      stage('a', ['jia']),
      stage('b', ['jia']),
      stage('c', ['bing'], ['a', 'b']),
      stage('d', ['bing'], ['a'])
    );
    expect(listedInStages(config, 'yi')).toBe(false);
    expect(listedInStages(config, 'bing')).toBe(true);
    const progress = stageAssignment(
      config,
      staff,
      [],
      request,
      preview,
      reviewExclusion(request, preview, requestBranch)
    ).stages;
    expect(stageWaiting(config, progress, 'bing')).toEqual(['a', 'b']);
    expect(stageWaiting(config, progress, 'jia')).toEqual([]);
  });

  it('各阶段还能批准的成员：未完成的阶段里有效、持有审核权、不在排除名单内、合格，且还没有有效批准的人', () => {
    const config = policy(stage('first'), stage('second', ['jia'], ['first']));
    const people = { ...staff, viewer: member('viewer', ['read']) };
    const current = manual('bing');
    const excluded = reviewExclusion(request, current, requestBranch);
    const fresh = stageAssignment(config, people, [], request, current, excluded);
    expect(approvableBy(config, people, fresh, excluded)).toEqual({ first: ['jia', 'yi'], second: ['jia'] });
    const after = stageAssignment(config, people, [approve('jia')], request, current, excluded);
    // 第一阶段已完成，不再列；甲的批准已计入第一阶段，第二阶段没有人能批准
    expect(approvableBy(config, people, after, excluded)).toEqual({ second: [] });
  });

  it('已计入别的阶段的人改计入这一阶段的出路按同一份归入规则推演：现在再批准一次即可、要另一名合格成员先批准、或照做也改不过来', () => {
    const path = (p: Policy, reviews: Review[], people: Record<string, Member> = staff) =>
      reassignment(
        p,
        people,
        reviews,
        request,
        preview,
        reviewExclusion(request, preview, requestBranch),
        'jia',
        'second'
      );
    // 配置四：甲先计入第一阶段，乙、丙还能批准第一阶段——另一名合格成员批准之后甲再批准一次
    const four = policy(stage('first'), stage('second', ['jia'], ['first']));
    expect(path(four, [approve('jia')])).toBe('another');
    // 乙的批准已接受、暂不计入：甲现在再批准一次即改计入第二阶段
    expect(path(four, [approve('jia'), approve('yi')])).toBe('reapprove');
    // 第一阶段要 2 人：另一名合格成员批准之后甲再批准一次，甲仍落在第一阶段（还差 1 人），出路不成立
    const pair = policy({ ...stage('first'), minimum: 2 }, stage('second', ['jia'], ['first']));
    expect(path(pair, [approve('jia')])).toBeNull();
    // 乙已批准、第一阶段已满（乙与甲）：除甲乙外丙还能批准，丙批准之后甲再批准一次即改计入第二阶段
    expect(path(pair, [approve('jia'), approve('yi'), approve('jia', 2)])).toBe('another');
    // 没有别的合格成员能批准第一阶段（丙不在）：出路不成立
    const pairOnly = Object.fromEntries(Object.entries(staff).filter(([id]) => id !== 'bing'));
    expect(path(pair, [approve('jia'), approve('yi'), approve('jia', 2)], pairOnly)).toBeNull();
    // 第一阶段只指定甲：没有别人能补上第一阶段
    expect(path(policy(stage('first', ['jia']), stage('second', ['jia'], ['first'])), [approve('jia')])).toBeNull();
    // 第二阶段还在等另一个没完成的阶段：甲再批准也进不去
    const waiting = policy(stage('first'), stage('other', ['bing']), stage('second', ['jia'], ['first', 'other']));
    expect(path(waiting, [approve('jia')])).toBeNull();
    // 甲已计入第二阶段、或没有计入任何阶段时没有出路可言
    expect(path(four, [approve('jia'), approve('yi'), approve('jia', 2)])).toBeNull();
    expect(path(four, [])).toBeNull();
  });
});

describe('stageCoverage 二分匹配（ADMIN-US-263「主干保护」页按一人只计一个阶段判断）', () => {
  const reviewer: Permission[] = ['read', 'comment', 'review'];
  const people = (...ids: string[]) => Object.fromEntries(ids.map(id => [id, member(id, reviewer)]));

  it('「两人会签」含甲乙、「指定复核」只指定乙：一人只计一个阶段时凑不齐', () => {
    const stages = [{ ...stage('cosign', ['jia', 'yi']), minimum: 2 }, stage('check', ['yi'])];
    expect(stageCoverage(stages, people('jia', 'yi', 'bing'))).toEqual({ seats: 3, matched: 2, critical: [] });
    // 各自单看都够：会签两名合格审核者，复核一名
  });

  it('恰好够用时给出关键成员：少了他就凑不齐；多出的人不是关键成员', () => {
    const two = [stage('first'), stage('second', [], ['first'])];
    expect(stageCoverage(two, { ...people('admin', 'yi'), viewer: member('viewer', ['read']) })).toEqual({
      seats: 2,
      matched: 2,
      critical: ['admin', 'yi']
    });
    expect(stageCoverage(two, people('admin', 'yi', 'bing'))).toEqual({ seats: 2, matched: 2, critical: [] });
    const designated = [stage('first', ['jia']), stage('second')];
    expect(stageCoverage(designated, people('jia', 'yi', 'bing'))).toEqual({
      seats: 2,
      matched: 2,
      critical: ['jia']
    });
  });

  it('改派能凑齐时照样凑齐：先到的人占了别人唯一能进的阶段，就让他换到另一个阶段', () => {
    const stages = [stage('open'), stage('only-jia', ['jia'])];
    expect(stageCoverage(stages, people('jia', 'yi'))).toMatchObject({ seats: 2, matched: 2 });
    const inactive = { ...people('jia', 'yi'), yi: member('yi', reviewer, false) };
    expect(stageCoverage(stages, inactive)).toEqual({ seats: 2, matched: 1, critical: [] });
  });

  it('没有阶段时不需要任何人', () => {
    expect(stageCoverage([], people('jia'))).toEqual({ seats: 0, matched: 0, critical: [] });
  });
});

describe('给过结论的审核者：有新版本的收件人（ADMIN-US-262 步骤三）', () => {
  it('在这条变更请求上批准或退回修改过、此刻仍能审核的成员各算一次；撤销别人的阻塞意见不是本人的结论；别的变更请求上的不算', () => {
    const reviews = [
      review('yi', 'approve'),
      review('geng', 'request_changes'),
      review('geng', 'approve', 2),
      review('bing', 'dismiss', 1, { dismissedReviewerId: 'geng' }),
      review('gone', 'approve'),
      review('xin', 'approve', 1, { prId: 'other' })
    ];
    const withXin = { ...members, xin: member('xin', ['read', 'comment', 'review']) };
    expect(concludedReviewers(withXin, reviews, 'cr')).toEqual(['yi', 'geng']);
  });
});

describe('按分支判定的拦截项：退回修改与必须处理的讨论按分支延续（ADMIN-US-262 步骤五，AC#13，契约 C12）', () => {
  /** 甲的分支上：已撤回的 A 与审核中的 B；另有一条已合并的旧变更请求（升级前的数据才会这样）。 */
  const branch: Pick<PullRequest, 'id' | 'status'>[] = [
    { id: 'a', status: 'closed' },
    { id: 'b', status: 'review' },
    { id: 'old', status: 'merged' }
  ];
  /** 记在变更请求 `prId` 上的一条审核记录。 */
  const on = (prId: string, reviewerId: string, decision: Review['decision'], extra: Partial<Review> = {}) =>
    review(reviewerId, decision, 1, { id: `${prId}-${reviewerId}-${decision}`, prId, ...extra });
  /** 讨论线程：缺省是未解决的必须处理讨论。 */
  const thread = (id: string, prId: string, required = true, resolved = false) => ({ id, prId, required, resolved });

  it('撤回不清除退回修改：乙在 A 上退回修改、之后没有再下结论，按分支仍拦着，记在 A 上', () => {
    const requested = on('a', 'yi', 'request_changes');
    expect(branchBlockers(members, branch, [requested], [])).toEqual({ reviews: [requested], threads: [] });
  });

  it('每名审核者取在这条分支所有变更请求上的最近一次结论：之后在 B 上批准即解除；先批准、后在 B 上退回修改的仍拦着，记在 B 上', () => {
    expect(
      branchBlockers(members, branch, [on('a', 'yi', 'request_changes'), on('b', 'yi', 'approve')], []).reviews
    ).toEqual([]);
    const later = on('b', 'geng', 'request_changes');
    expect(branchBlockers(members, branch, [on('a', 'geng', 'approve'), later], []).reviews).toEqual([later]);
    // 两人各自计：乙在 B 上批准只解除他自己的
    const geng = on('a', 'geng', 'request_changes');
    expect(
      branchBlockers(members, branch, [on('a', 'yi', 'request_changes'), geng, on('b', 'yi', 'approve')], []).reviews
    ).toEqual([geng]);
  });

  it('针对他的撤销解除，不论记在哪一条上；撤销别人的不算', () => {
    const requested = on('a', 'yi', 'request_changes');
    const dismissed = on('a', 'bing', 'dismiss', { dismissedReviewerId: 'yi' });
    expect(branchBlockers(members, branch, [requested, dismissed], []).reviews).toEqual([]);
    const elsewhere = on('b', 'bing', 'dismiss', { dismissedReviewerId: 'yi' });
    expect(branchBlockers(members, branch, [requested, elsewhere], []).reviews).toEqual([]);
    const other = on('a', 'bing', 'dismiss', { dismissedReviewerId: 'geng' });
    expect(branchBlockers(members, branch, [requested, other], []).reviews).toEqual([requested]);
  });

  it('失去审核权的审核者的退回修改照旧失效（同变更请求内的口径）：已停用的、没有审核权的都不拦', () => {
    const reviews = [on('a', 'gone', 'request_changes'), on('a', 'viewer', 'request_changes')];
    expect(branchBlockers(members, branch, reviews, []).reviews).toEqual([]);
  });

  it('已合并的变更请求不参与，不在这条分支上的变更请求也不算：它们上面的退回修改不拦，批准与撤销也不解除', () => {
    const requested = on('a', 'yi', 'request_changes');
    const reviews = [
      on('old', 'geng', 'request_changes'),
      on('other', 'bing', 'request_changes'),
      requested,
      on('old', 'yi', 'approve'),
      on('other', 'admin', 'dismiss', { dismissedReviewerId: 'yi' })
    ];
    expect(branchBlockers(members, branch, reviews, []).reviews).toEqual([requested]);
  });

  it('必须处理的讨论按线程计、未解决即有效：已撤回的 A 上未解决的那条拦着；已解决的、不是必须处理的、已合并的与别的分支上的不拦', () => {
    const open = thread('t-a', 'a');
    const threads = [
      open,
      thread('t-b', 'b', true, true),
      thread('t-note', 'b', false),
      thread('t-old', 'old'),
      thread('t-other', 'other')
    ];
    expect(branchBlockers(members, branch, [], threads)).toEqual({ reviews: [], threads: [open] });
  });
});

describe('另存为新分支沿来源链延续拦截项（ADMIN-US-262 AC#14，契约 C12 同日第二次拍板）', () => {
  /** 记在变更请求 `prId` 上的一条审核记录。 */
  const on = (prId: string, reviewerId: string, decision: Review['decision'], extra: Partial<Review> = {}) =>
    review(reviewerId, decision, 1, { id: `${prId}-${reviewerId}-${decision}`, prId, ...extra });
  /** 「调价」上审核中的 A；从它另存出的「调价二」上的 C；从「调价二」再另存出的「调价三」上还没有变更请求。 */
  const tiaojia: Pick<PullRequest, 'id' | 'status'>[] = [{ id: 'a', status: 'review' }];
  const copy: Pick<PullRequest, 'id' | 'status'>[] = [{ id: 'c', status: 'review' }];

  it('来源链沿 originTaskId 从近到远：这条分支本身在最前；没有来源的分支只有自己；成环时每条只走一次', () => {
    const tasks = {
      tiaojia: { id: 'tiaojia', originTaskId: null, succeededFrom: null },
      copy: { id: 'copy', originTaskId: 'tiaojia', succeededFrom: null },
      third: { id: 'third', originTaskId: 'copy', succeededFrom: null },
      loop: { id: 'loop', originTaskId: 'back', succeededFrom: null },
      back: { id: 'back', originTaskId: 'loop', succeededFrom: null }
    };
    expect(lineageOf(tasks, 'third')).toEqual(['third', 'copy', 'tiaojia']);
    expect(lineageOf(tasks, 'tiaojia')).toEqual(['tiaojia']);
    expect(lineageOf(tasks, 'loop')).toEqual(['loop', 'back']);
    // 来源分支的记录不在手边时写到它为止（它的来源无从得知）
    expect(lineageOf({ copy: { id: 'copy', originTaskId: 'gone', succeededFrom: null } }, 'copy')).toEqual([
      'copy',
      'gone'
    ]);
  });

  it('接替分支沿 succeeded_from 继承来源分支上仍生效的退回修改（ADMIN-US-256，默认做法，待产品确认）：来源链同样走到被接替的分支，另存与接替可以交替', () => {
    const tasks = {
      tiaojia: { id: 'tiaojia', originTaskId: null, succeededFrom: null },
      next: { id: 'next', originTaskId: null, succeededFrom: 'tiaojia' },
      copy: { id: 'copy', originTaskId: 'next', succeededFrom: null },
      last: { id: 'last', originTaskId: null, succeededFrom: 'copy' }
    };
    expect(lineageOf(tasks, 'next')).toEqual(['next', 'tiaojia']);
    expect(lineageOf(tasks, 'last')).toEqual(['last', 'copy', 'next', 'tiaojia']);
    // 撤回之后更新分支：接替分支名下还没有变更请求，被接替分支上已关闭的 A 里乙的退回修改照样拦着
    const withdrawn = tiaojia.map(pr => ({ ...pr, status: 'closed' as const }));
    const requested = on('a', 'yi', 'request_changes');
    expect(lineageBlockers(members, [[], withdrawn], [requested], [])).toEqual({ reviews: [requested], threads: [] });
  });

  it('来源链深度上限 100 层（RV-01a239c809df74599b501219fa5b274d）：最多追溯到第 101 条来源分支，多出的那一条只说明超过了上限；正好 100 层不算超过', () => {
    expect(lineageLimit).toBe(100);
    /** `level-0` 没有来源，`level-i` 另存自 `level-(i-1)`，一直到 `level-150`。 */
    const tasks = Object.fromEntries(
      Array.from({ length: 151 }, (_, level) => [
        `level-${level}`,
        { id: `level-${level}`, originTaskId: level ? `level-${level - 1}` : null, succeededFrom: null }
      ])
    );
    const deep = lineageOf(tasks, 'level-150');
    expect(deep).toHaveLength(102);
    expect(deep.at(-1)).toBe('level-49');
    expect(lineageTooLong(deep)).toBe(true);
    const full = lineageOf(tasks, 'level-100');
    expect(full).toHaveLength(101);
    expect(full.at(-1)).toBe('level-0');
    expect(lineageTooLong(full)).toBe(false);
    // 只读到第 100 层（第 101 层不在手边）时同样看得出超过了上限
    const partial = Object.fromEntries(Object.entries(tasks).filter(([id]) => id !== 'level-0'));
    expect(lineageTooLong(lineageOf(partial, 'level-101'))).toBe(true);
    expect(lineageTooLong(lineageOf(tasks, 'level-101'))).toBe(true);
  });

  it('来源链上各条分支分别判定、取并集：另存出的新分支带着原分支 A 上乙的退回修改与必须处理的讨论；隔两层另存同样带着', () => {
    const requested = on('a', 'yi', 'request_changes');
    const open = { id: 't-a', prId: 'a', required: true, resolved: false };
    expect(lineageBlockers(members, [copy, tiaojia], [requested], [open])).toEqual({
      reviews: [requested],
      threads: [open]
    });
    expect(lineageBlockers(members, [[], copy, tiaojia], [requested], [open])).toEqual({
      reviews: [requested],
      threads: [open]
    });
  });

  it('解除仍在原来那条分支的变更请求上进行：乙在新分支的 C 上批准不解除他在 A 上的退回修改；在 A 上批准、或针对他的撤销记在 A 上，才解除', () => {
    const requested = on('a', 'yi', 'request_changes');
    expect(lineageBlockers(members, [copy, tiaojia], [requested, on('c', 'yi', 'approve')], []).reviews).toEqual([
      requested
    ]);
    expect(lineageBlockers(members, [copy, tiaojia], [requested, on('a', 'yi', 'approve')], []).reviews).toEqual([]);
    const dismissed = on('a', 'bing', 'dismiss', { dismissedReviewerId: 'yi' });
    expect(lineageBlockers(members, [copy, tiaojia], [requested, dismissed], []).reviews).toEqual([]);
    // 新分支自己的退回修改照旧按它自己的变更请求判定，两条分支上的各列一项
    const own = on('c', 'yi', 'request_changes', { id: 'c-yi-again' });
    expect(lineageBlockers(members, [copy, tiaojia], [requested, own], []).reviews).toEqual([own, requested]);
  });

  it('来源链上已合并的分支不参与：原分支已合并（终态）时它上面已关闭的那几条不再拦新分支；这条分支自己照旧按变更请求判定，已合并的那一条不参与、其余几条仍拦（AC#13）', () => {
    const merged = [
      ...tiaojia.map(pr => ({ ...pr, status: 'closed' as const })),
      { id: 'm', status: 'merged' as const }
    ];
    const requested = on('a', 'yi', 'request_changes');
    expect(lineageBlockers(members, [copy, merged], [requested], [])).toEqual({ reviews: [], threads: [] });
    expect(lineageBlockers(members, [merged], [requested], [])).toEqual({ reviews: [requested], threads: [] });
    expect(lineageBlockers(members, [merged], [on('m', 'yi', 'request_changes')], [])).toEqual({
      reviews: [],
      threads: []
    });
  });
});
