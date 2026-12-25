/**
 * 平台的拒绝换成 Admin 错误，浏览器一侧（ADMIN-US-290 阶段 E2，构建计划 T13、§4.2、X13）：传输没有得到回应的几种先换，其余按与命令入口
 * 同一张封闭的表；详情取平台回应里带的，回应里没有的由调用方先读。命令入口一侧的用例在 `server/team-errors.spec.ts`。
 */
import { TeamCommitError } from '@aiao/rx-plugin-team';
import { parseTeamPolicyCommand, parseTeamReviewCommand } from '@aiao/rx-plugin-team/server';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collaborationEnglish } from '../messages.js';
import { CollaborationError, type DataRow, type Stage, type Value } from '../model.js';
import { planningSchema } from '../planning.testing.js';
import { assetSchema } from '../schema.testing.js';
import { parseTeamCommand } from '../server/input.js';
import type { FinishedPullCommand } from '../server/team-finish.js';
import { forcedRequestOf } from '../server/team-guards.testing.js';
import { teamSchemaOf } from '../server/team-schema.js';
import { deskMembers, TeamDesk, teamRejection, trunkRef, type TeamUnit } from '../server/team-server.testing.js';
import {
  adminErrorOf,
  adminMessages,
  contestedPlaces,
  extensionAdminCodes,
  replyFactsNeeded,
  reportedRecords,
  teamCodeTable,
  teamProblemTable,
  type TeamReplyFacts,
  type TransportOutcome
} from './errors.js';
import { teamCommandTypes, type TeamCommand, type TeamCommandType } from './families.js';
import { teamRequestOf, type TeamCommandRequest } from './request.js';

const platform = (code: TeamCommitError['code'], details: Record<string, unknown> = {}, message = '平台的说明') =>
  new TeamCommitError(code, message, details);
const shown = ({ code, message, details }: CollaborationError) => ({ code, message, details });
/** 平台回应了一次拒绝时换出的 Admin 错误。 */
const replied = (error: TeamCommitError, command: TeamCommandType, extra: Omit<TeamReplyFacts, 'command'> = {}) =>
  shown(adminErrorOf(error, 'answered', { command, ...extra }));

/** 金样的一步：阶段 C 之前的 Admin 引擎经命令入口的回应。 */
interface GoldenStep {
  readonly step: string;
  readonly body: { readonly error: string; readonly message: string; readonly details: Record<string, unknown> };
}
const golden = JSON.parse(
  readFileSync(new URL('../server/team-commands.golden.json', import.meta.url), 'utf8')
) as Record<string, readonly GoldenStep[]>;
/** 金样里一步拒绝的错误码、说明与详情；步名不唯一或没有时报错。 */
function goldenRefusal(name: string) {
  const [found, ...others] = Object.values(golden)
    .flat()
    .filter(({ step }) => step === name);
  if (found === undefined || others.length > 0) throw new Error(`golden step ${name} is missing or not unique`);
  const { error: code, message, details } = found.body;
  return { code, message, details };
}

/** 平台源码（不含用例）里写出的 `problem: '…'` 字面量。 */
function platformProblems(): string[] {
  const root = path.join(
    path.dirname(createRequire(import.meta.url).resolve('@aiao/rx-plugin-team/package.json')),
    'src'
  );
  const files = ['', 'server', 'testing'].flatMap(dir =>
    readdirSync(path.join(root, dir))
      .filter(name => name.endsWith('.ts') && !name.endsWith('.spec.ts'))
      .map(name => path.join(root, dir, name))
  );
  const literals = files.flatMap(file =>
    [...readFileSync(file, 'utf8').matchAll(/problem: '([a-z_]+)'/g)].map(match => match[1])
  );
  return [...new Set(literals)].sort();
}

describe('没有得到平台的回应', () => {
  const lost = (outcome: TransportOutcome) =>
    shown(adminErrorOf(platform('unavailable', { status: 502 }), outcome, { command: 'merge' }));

  it('网络中断、暂时不可用、结果不确定与上下文已切换各用现行的错误码与说法，不带详情', () => {
    expect(lost('network')).toEqual({
      code: 'network',
      message: '网络中断：没有收到服务端的回应，可以按原请求重试',
      details: {}
    });
    expect(lost('unavailable')).toEqual({
      code: 'unavailable',
      message: '服务暂时不可用，请稍后按原请求重试',
      details: {}
    });
    expect(lost('uncertain')).toEqual({
      code: 'uncertain',
      message: '请求结果不确定，请确认或重试原请求',
      details: {}
    });
    expect(lost('cancelled')).toEqual({ code: 'cancelled', message: '上下文已切换', details: {} });
  });
});

describe('平台回应了、与规则无关的几种', () => {
  it('会话失效、内部错误与暂时不可用', () => {
    expect(replied(platform('unauthenticated'), 'merge')).toEqual({
      code: 'unauthenticated',
      message: '会话已失效，请重新登录',
      details: {}
    });
    expect(replied(platform('internal'), 'merge')).toEqual({
      code: 'internal',
      message: '服务暂时不可用，请稍后按原请求重试',
      details: {}
    });
    expect(replied(platform('unavailable', { sqlstate: '40001' }), 'merge')).toEqual({
      code: 'unavailable',
      message: '服务暂时不可用，请稍后按原请求重试',
      details: {}
    });
  });
});

describe('扩展的拒绝（ext:）', () => {
  it('Admin 自己的错误码、说明与详情原样', () => {
    for (const code of extensionAdminCodes)
      expect(
        replied(platform('state', { problem: `ext:${code}`, current: 1 }, '版本已变化，请刷新后重试'), 'merge')
      ).toEqual({ code, message: '版本已变化，请刷新后重试', details: { current: 1 } });
  });

  it('按规则起名的几种换成对应的错误码', () => {
    const codes = { lineage: 'limit', sent_back: 'review', required_thread: 'thread', admin_meta: 'invalid' };
    for (const [name, code] of Object.entries({ ...codes, admin_path: 'forbidden', catalog_id_taken: 'invalid' }))
      expect(replied(platform('state', { problem: `ext:${name}` }, '请求字段不合法'), 'merge'), name).toEqual({
        code,
        message: '请求字段不合法',
        details: {}
      });
  });

  it('不经 Admin 的客户端直接调用平台入口的两种拒绝：说明是词条，有英文（T15）', () => {
    expect(replied(platform('invalid', { problem: 'ext:admin_meta' }, adminMessages.adminMeta), 'merge')).toEqual({
      code: 'invalid',
      message: '请求没有写明是哪一种 Admin 操作，或写的与它不符',
      details: {}
    });
    expect(replied(platform('forbidden', { problem: 'ext:admin_path' }, adminMessages.adminPath), 'merge')).toEqual({
      code: 'forbidden',
      message: '这个操作不能直接向平台发送，请在工作台里进行',
      details: {}
    });
    expect(collaborationEnglish).toMatchObject({
      [adminMessages.adminMeta]: "The request doesn't say which Admin operation it is, or names one that doesn't match",
      [adminMessages.adminPath]: "This operation can't be sent to the platform directly. Do it in the workbench"
    });
  });

  it('不认得的名字直接报错，不猜', () => {
    expect(() => replied(platform('state', { problem: 'ext:made_up' }), 'merge')).toThrow(/made_up/);
    expect(() => replied(platform('state', { problem: 'ext:toString' }), 'merge')).toThrow(/toString/);
  });
});

describe('平台自己的拒绝（§4.2）', () => {
  it('修订号不符：stale，现值按命令取——变更请求的由调用方重读，审核与主干保护的在平台的回应里', () => {
    const stale = (current: number) => ({ code: 'stale', message: '版本已变化，请刷新后重试', details: { current } });
    for (const command of ['pr_state', 'candidate', 'auto_merge', 'submit'] as const) {
      const error = platform('conflict', { revision: 3 });
      expect(replyFactsNeeded(error, command), command).toEqual(['current']);
      expect(replied(error, command, { current: 7 }), command).toEqual(stale(7));
      expect(() => replied(error, command), command).toThrow(/current/);
    }
    for (const command of ['review', 'dismiss', 'approve_merge'] as const) {
      const error = platform('conflict', { revision: 3 });
      expect(replyFactsNeeded(error, command), command).toEqual([]);
      expect(replied(error, command), command).toEqual(stale(3));
    }
    const policy = platform('conflict', { policyRevision: 5 });
    expect(replyFactsNeeded(policy, 'policy')).toEqual([]);
    expect(replied(policy, 'policy')).toEqual(stale(5));
  });

  it('来源分支又有新版本：stale，现值是平台回应里的分支头', () => {
    const error = platform('stale', { problem: 'source_moved', source: 'c9' });
    expect(replyFactsNeeded(error, 'submit')).toEqual([]);
    expect(replied(error, 'submit')).toEqual({
      code: 'stale',
      message: '版本已变化，请刷新后重试',
      details: { current: 'c9' }
    });
  });

  it('幂等键、分叉、已合并、已有打开的、分支不存在与一键合并的档位', () => {
    const rows: [TeamCommitError, TeamCommandType, string, string, Record<string, unknown>][] = [
      [platform('idempotency'), 'merge', 'idempotency', '幂等键已绑定其他请求或参数', {}],
      [
        platform('diverged', { head: 'c2' }),
        'upload',
        'diverged',
        '此分支已分叉，请另存为新分支',
        { remoteHead: 'c2' }
      ],
      [platform('state', { problem: 'source_merged' }), 'upload', 'state', '此分支已合并，请新建分支', {}],
      [platform('state', { problem: 'pull_exists' }), 'submit', 'exists', '分支已有打开的变更请求', {}],
      [platform('state', { problem: 'pull_id_taken' }), 'pr', 'exists', '变更请求标识已存在', {}],
      [platform('state', { problem: 'no_source' }), 'pr', 'not_found', '分支不存在', {}],
      [
        platform('forbidden', { problem: 'review_required' }),
        'merge_branch',
        'state',
        '主干保护需要审核，请先送审',
        {}
      ],
      [platform('forbidden', { problem: 'schema_deploy_only' }), 'schema', 'forbidden', '数据模式只由部署登记', {}],
      [platform('ancestry', { problem: 'already_merged' }), 'submit', 'ancestry', adminMessages.carriesMerged, {}]
    ];
    for (const [error, command, code, message, details] of rows)
      expect(replied(error, command)).toEqual({ code, message, details });
  });

  it('一步转换（P-E5）的两种拒绝：已合并的改不了状态；送审草稿时它已经在审核中，同送审一条有打开的变更请求的分支', () => {
    const merged = platform('state', { problem: 'not_open', state: 'merged' });
    const settled = platform('state', { problem: 'invalid_transition' });
    for (const command of ['pr_state', 'submit'] as const) {
      expect(replyFactsNeeded(merged, command)).toEqual([]);
      expect(replied(merged, command), command).toEqual({
        code: 'state',
        message: '变更请求已关闭或合并',
        details: {}
      });
    }
    expect(replyFactsNeeded(settled, 'submit')).toEqual([]);
    expect(replied(settled, 'submit')).toEqual({ code: 'exists', message: '分支已有打开的变更请求', details: {} });
  });

  it('合并的 stale：预览已不是当前的', () => {
    const expired = { code: 'stale', message: '合并预览已过期，请重新预览、检查和审核', details: {} };
    for (const command of ['merge', 'approve_merge', 'review'] as const)
      expect(replied(platform('stale', { candidateId: 'k2' }), command), command).toEqual(expired);
    expect(replied(platform('stale', { source: 'c1', target: 'c2' }), 'merge')).toEqual(expired);
  });

  it('平台的 HTTP 入口先判的几种：用命令入口现行的说法', () => {
    const rows: [TeamCommitError, string, string, Record<string, unknown>][] = [
      [platform('limit', { problem: 'body_limit', limit: 4 }), 'limit', '请求不能超过 4 MiB', {}],
      [platform('invalid', { problem: 'invalid_json' }), 'invalid', 'JSON 格式错误', {}],
      [platform('invalid', { problem: 'content_type' }), 'invalid', '需要 JSON 请求', {}],
      [platform('invalid', { problem: 'invalid_path' }), 'invalid', '请求格式错误', {}],
      [platform('limit', { problem: 'batch_limit', limit: 100 }), 'invalid', '一次推送需要 1～100 个版本', {}],
      [platform('limit', { problem: 'resolution_limit' }), 'invalid', '请求字段不合法', {}],
      [
        platform('invalid', { problem: 'fingerprint_mismatch', commitId: 'c1' }),
        'invalid',
        '版本指纹与内容不一致',
        { commitId: 'c1' }
      ],
      [
        platform('invalid', { problem: 'not_topological', commitId: 'c1' }),
        'invalid',
        '版本的父链不连续',
        { problem: 'not_topological', commitId: 'c1' }
      ],
      [
        platform('invalid', { problem: 'unknown_field', path: 'extra', commitId: 'c1' }),
        'invalid',
        '请求字段不合法',
        { problem: 'unknown_field', path: 'extra', commitId: 'c1' }
      ]
    ];
    for (const [error, code, message, details] of rows)
      expect(replied(error, 'upload')).toEqual({ code, message, details });
  });
});

describe('平台的请求体解析先于 Admin 的守卫拒绝的几步：与金样同一个错误码、说法与详情', () => {
  const stage = (id: string, minimum: number, after: string[] = []): Stage => ({
    id,
    name: id.toUpperCase(),
    minimum,
    reviewers: [],
    after
  });
  const policy = (stages: Stage[], keepApprovals = false) =>
    ({ type: 'policy', operationId: 'op-1', stages, keepApprovals, expectedVersion: 1 }) satisfies TeamCommand;
  const review = {
    type: 'review',
    operationId: 'op-1',
    prId: 'pr-1',
    candidateId: null,
    expectedSource: 'c2',
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  } satisfies TeamCommand;

  /** 平台的解析对一个请求体的拒绝，换成 Admin 的。 */
  function refusedByParser(type: 'policy' | 'review', body: TeamCommandRequest['body']) {
    expect(body['meta']).toMatchObject({ admin: { type } });
    try {
      (type === 'policy' ? parseTeamPolicyCommand : parseTeamReviewCommand)(body);
    } catch (error) {
      if (error instanceof TeamCommitError) return replied(error, type);
      throw error;
    }
    throw new Error('the platform parser accepted the command');
  }
  /** 用户看到的那一句：命令经 Admin 的解析与翻译，翻译自己先拒绝的就是它，发得出去的由平台的解析拒绝。 */
  async function refusalOf(command: Extract<FinishedPullCommand, { type: 'policy' | 'review' }>) {
    try {
      const { body } = await teamRequestOf(command, {});
      return refusedByParser(command.type, body);
    } catch (error) {
      if (error instanceof CollaborationError) return shown(error);
      throw error;
    }
  }

  it.each<[string, Extract<FinishedPullCommand, { type: 'policy' | 'review' }>]>([
    ['kept approvals with no stages', policy([], true)],
    ['duplicate stage ids', policy([stage('a', 1), stage('a', 1)])],
    ['a stage with minimum 0', policy([stage('a', 0)])],
    ['a stage with minimum 101', policy([stage('a', 101)])],
    ['a prerequisite listed after its stage', policy([stage('a', 1, ['b']), stage('b', 1)])],
    ['approval without a preview id', review]
  ])('%s', async (step, command) => {
    const parsed = parseTeamCommand(JSON.parse(JSON.stringify(command))) as typeof command;
    expect(await refusalOf(parsed)).toEqual(goldenRefusal(step));
    // 不经翻译、直接调平台入口的客户端：平台的解析拒绝同一个请求，换出来的也是这一句
    const forced = await forcedRequestOf(parsed, {});
    expect(refusedByParser(command.type, forced.body)).toEqual(goldenRefusal(step));
  });

  it('其余字段与其余命令仍是「请求字段不合法」', () => {
    const generic = { code: 'invalid', message: '请求字段不合法', details: {} };
    const refused = (field: string, command: TeamCommandType) =>
      replied(platform('invalid', { problem: 'invalid_request', field }), command);
    for (const field of ['policy.stages', 'policy.stages[0].name', 'policy.stages[0].after', 'expectedRevision'])
      expect(refused(field, 'policy'), field).toEqual(generic);
    expect(refused('expectedRevision', 'review')).toEqual(generic);
    expect(refused('candidateId', 'approve_merge')).toEqual(generic);
    expect(refused('policy.stages[0].id', 'pr')).toEqual(generic);
  });
});

describe('合并条件没满足（blocked）', () => {
  it('取按 Admin 合并条件的顺序排第一的那一项，详情取平台回应里的', () => {
    const stages = [
      { id: 's1', name: '初审', minimum: 2, after: [], approverIds: ['u1'], complete: false, waiting: [] },
      { id: 's2', name: '终审', minimum: 1, after: ['s1'], approverIds: [], complete: false, waiting: ['s1'] }
    ];
    const details = { changesRequestedBy: ['u2'], stages };
    const blocked = (...reasons: string[]) => platform('blocked', { ...details, reasons });
    expect(replied(blocked('approvals_missing', 'changes_requested'), 'merge')).toEqual({
      code: 'review',
      message: '存在未解除的退回修改',
      details: { reviews: [{ reviewerId: 'u2' }], threads: [] }
    });
    expect(replied(blocked('approvals_missing'), 'merge')).toEqual({
      code: 'approval',
      message: '缺少当前合并预览的有效批准',
      details: {
        stages: [
          { id: 's1', name: '初审', minimum: 2, approved: 1, approverIds: ['u1'], complete: false },
          { id: 's2', name: '终审', minimum: 1, approved: 0, approverIds: [], complete: false }
        ]
      }
    });
    expect(replied(blocked('checks_failed', 'conflicts'), 'merge')).toEqual({
      code: 'conflict',
      message: '还有未解决的冲突',
      details: {}
    });
    expect(replied(blocked('checks_failed'), 'merge')).toEqual({
      code: 'checks',
      message: '最终结果检查未通过',
      details: {}
    });
  });

  it('扩展给的阻塞：详情是扩展写下的', () => {
    const extended = (reason: string, details: Record<string, unknown>) =>
      platform('blocked', {
        reasons: ['extension'],
        changesRequestedBy: [],
        stages: [],
        extension: [{ reason, details }]
      });
    expect(replied(extended('ext:lineage', { limit: 100 }), 'merge')).toEqual({
      code: 'limit',
      message: '来源链过长（超过 100 层），无法合并',
      details: { limit: 100 }
    });
    const reviews = [{ prId: 'pr-1', reviewerId: 'u2' }];
    expect(replied(extended('ext:sent_back', { reviews }), 'merge')).toEqual({
      code: 'review',
      message: '存在未解除的退回修改',
      details: { reviews, threads: [] }
    });
    expect(replied(extended('ext:required_thread', { threads: ['t1'] }), 'merge')).toEqual({
      code: 'thread',
      message: '必须处理的讨论尚未解决',
      details: { reviews: [], threads: ['t1'] }
    });
    const found = { count: 2, checks: [{ recordId: 'r1', field: 'link', message: '网址要用 https' }] };
    expect(replied(extended('ext:checks', found), 'merge')).toEqual({
      code: 'checks',
      message: '最终结果检查未通过',
      details: found
    });
    expect(() => replied(extended('ext:made_up', {}), 'merge')).toThrow(/made_up/);
  });

  it('前置阶段没完成：stage，详情是平台给的阶段标识', () => {
    expect(replied(platform('blocked', { reasons: ['stage_waiting'], waiting: ['s1'] }), 'review')).toEqual({
      code: 'stage',
      message: '前置审批阶段尚未完成',
      details: { waiting: [{ id: 's1' }] }
    });
  });

  it('一键合并：冲突与检查是一键合并的说法，总数与至多 100 处的位置；记录显示名与检查的说明按先读好的记录与清单写', () => {
    const conflicts = Array.from({ length: 101 }, (_, index) => ({
      namespace: 'planning',
      entity: 'Project',
      // 平台按标识的次序列出
      entityId: `p${String(index).padStart(3, '0')}`,
      field: index === 0 ? null : 'budget',
      source: 1
    }));
    const conflicted = platform('blocked', { reasons: ['conflicts'], conflicts, findings: [] });
    expect(replyFactsNeeded(conflicted, 'merge_branch')).toEqual(['schema', 'records']);
    const ids = reportedRecords(conflicted, 'merge_branch');
    expect(ids).toEqual(conflicts.slice(0, 100).map(({ entityId }) => entityId));
    const named: Record<string, DataRow | null> = Object.fromEntries(
      ids.map(id => [id, { entity: 'Project', fields: { title: `项目 ${id}` } }])
    );
    const records = { ...named, p001: null, p002: { entity: 'Project', fields: {} } };
    const read = { schema: planningSchema, records };
    const refused = replied(conflicted, 'merge_branch', read);
    expect(refused).toMatchObject({ code: 'conflict', message: '与主干有同字段冲突：先更新分支，再合并到主干' });
    expect(refused.details['conflictCount']).toBe(101);
    expect(refused.details['conflicts']).toHaveLength(100);
    expect((refused.details['conflicts'] as unknown[]).slice(0, 4)).toEqual([
      { recordId: 'p000', field: null, entity: 'Project', title: '项目 p000' },
      { recordId: 'p001', field: 'budget', entity: 'Project', title: null },
      { recordId: 'p002', field: 'budget', entity: 'Project', title: null },
      { recordId: 'p003', field: 'budget', entity: 'Project', title: '项目 p003' }
    ]);

    const failed = (field: string, problem: string) =>
      platform('blocked', {
        reasons: ['checks_failed'],
        conflicts: [],
        findings: [{ namespace: 'planning', entity: 'Milestone', entityId: 'm1', field, problem }]
      });
    const checked = (field: string, problem: string, value: Value) => {
      const records = { m1: { entity: 'Milestone', fields: { name: '发布', [field]: value } } };
      return replied(failed(field, problem), 'merge_branch', { schema: planningSchema, records });
    };
    expect(replyFactsNeeded(failed('weight', 'range'), 'merge_branch')).toEqual(['schema', 'records']);
    expect(reportedRecords(failed('weight', 'range'), 'merge_branch')).toEqual(['m1']);
    expect(checked('weight', 'range', 11)).toEqual({
      code: 'checks',
      message: '合并之后有检查不通过：修改后再推送，或先更新分支',
      details: {
        checkCount: 1,
        checks: [
          { recordId: 'm1', field: 'weight', entity: 'Milestone', title: '发布', message: '数值大于允许的最大值' }
        ]
      }
    });
    // 取值本身过得了 Admin 的规则：读到的不是平台判的那一份，不猜
    expect(() => checked('weight', 'range', 5)).toThrow(/weight/);
  });

  it('一键合并只被扩展补上的检查拦下：逐处写明，记录显示名按先读好的记录写；读不到的记录只有标识；条数是全部的', () => {
    const at = (recordId: string, field: string) => ({ recordId, field, message: '网址要用 https' });
    const refused = (blockers: readonly Record<string, unknown>[]) =>
      platform('blocked', { reasons: ['extension'], changesRequestedBy: [], stages: [], extension: blockers });
    const checks = [at('m1', 'link'), at('m1', '$record'), at('gone', 'link')];
    const blocker = { reason: 'ext:checks', details: { count: 30, checks } };
    const only = refused([blocker]);
    expect(reportedRecords(only, 'merge_branch')).toEqual(['m1', 'gone']);
    expect(replyFactsNeeded(only, 'merge_branch')).toEqual(['schema', 'records']);
    const records = { m1: { entity: 'Milestone', fields: { name: '发布' } }, gone: null };
    expect(replied(only, 'merge_branch', { schema: planningSchema, records })).toEqual({
      code: 'checks',
      message: '合并之后有检查不通过：修改后再推送，或先更新分支',
      details: {
        checkCount: 30,
        checks: [
          { ...at('m1', 'link'), entity: 'Milestone', title: '发布' },
          { ...at('m1', '$record'), entity: 'Milestone', title: '发布' },
          { ...at('gone', 'link'), entity: null, title: null }
        ]
      }
    });
    expect(() => replied(only, 'merge_branch', { schema: planningSchema, records: { m1: null } })).toThrow(/gone/);
    // 页面比命令入口新（部署先换了页面，或入口换回了上一版）：回应里只有条数，没有要读的记录
    const counted = refused([{ reason: 'ext:checks', details: { count: 2 } }]);
    expect(replyFactsNeeded(counted, 'merge_branch')).toEqual([]);
    expect(replied(counted, 'merge_branch').details).toEqual({ checkCount: 2, checks: [] });
    // 合并一条变更请求时平台的回应已经够用；先报别的拦截项时检查不写，也就不用读
    expect(replyFactsNeeded(only, 'merge')).toEqual([]);
    const waiting = platform('blocked', {
      reasons: ['stage_waiting', 'extension'],
      waiting: ['s1'],
      extension: [blocker]
    });
    expect(replied(waiting, 'merge_branch').code).toBe('stage');
    expect(replyFactsNeeded(waiting, 'merge_branch')).toEqual([]);
  });

  it('一键合并的几处按 Admin 的次序列出，排好再取前 100 处：平台先按实体分，Admin 只按记录标识；同一条记录先必填、再唯一、关联、取值', () => {
    const at = (entity: string, prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        namespace: 'planning',
        entity,
        entityId: `${prefix}${String(index).padStart(2, '0')}`
      }));
    const refused = (details: Record<string, unknown>, rowOf: (id: string) => DataRow | null) => {
      const error = platform('blocked', { conflicts: [], findings: [], ...details });
      const records = Object.fromEntries(reportedRecords(error, 'merge_branch').map(id => [id, rowOf(id)]));
      return replied(error, 'merge_branch', { schema: planningSchema, records }).details;
    };

    const places = [...at('Milestone', 'm', 60), ...at('Project', 'a', 60)];
    const conflicts = places.map(place => ({ ...place, field: null }));
    const conflicted = refused({ reasons: ['conflicts'], conflicts }, () => null);
    expect(conflicted['conflictCount']).toBe(120);
    expect((conflicted['conflicts'] as { recordId: string }[]).map(({ recordId }) => recordId)).toEqual(
      [...at('Project', 'a', 60), ...at('Milestone', 'm', 40)].map(({ entityId }) => entityId)
    );

    // 排在最后的一条记录有三处检查，只排得下两处
    const [last] = at('Project', 'z', 1);
    const findings = [
      { ...last, field: 'budget', problem: 'range' },
      { ...last, field: 'code', problem: 'unique' },
      { ...last, field: 'title', problem: 'required' },
      ...at('Tag', 'a', 98).map(place => ({ ...place, field: 'label', problem: 'required' }))
    ];
    const project: DataRow = { entity: 'Project', fields: { code: 'X', budget: -1 } };
    const tag: DataRow = { entity: 'Tag', fields: { color: '红' } };
    const failed = refused({ reasons: ['checks_failed'], findings }, id => (id === last.entityId ? project : tag));
    expect(failed['checkCount']).toBe(101);
    expect(failed['checks']).toHaveLength(100);
    expect((failed['checks'] as unknown[]).slice(-3)).toEqual([
      { recordId: 'a97', field: 'label', entity: 'Tag', title: null, message: '必填文本不能为空' },
      { recordId: 'z00', field: 'title', entity: 'Project', title: null, message: '必填文本不能为空' },
      { recordId: 'z00', field: 'code', entity: 'Project', title: null, message: '取值必须唯一' }
    ]);
  });

  it('平台在同一实体同一字段上报了不止一处唯一：Admin 报哪几处要看合并结果，单独点到、先读；只有一处的照报', () => {
    const at = (entity: string, entityId: string, field: string, problem = 'unique') => ({
      namespace: 'planning',
      entity,
      entityId,
      field,
      problem
    });
    const findings = [
      at('Project', 'p1', 'code'),
      at('Project', 'p1', 'title', 'required'),
      at('Project', 'p2', 'code'),
      at('Project', 'p3', 'code'),
      at('Tag', 't1', 'label')
    ];
    const error = platform('blocked', { reasons: ['checks_failed'], conflicts: [], findings });
    expect(contestedPlaces(error, 'merge_branch')).toEqual(
      ['p1', 'p2', 'p3'].map(entityId => ({ entity: 'Project', entityId, field: 'code' }))
    );
    expect(reportedRecords(error, 'merge_branch')).toEqual(['p1', 't1']);
    expect(replyFactsNeeded(error, 'merge_branch')).toEqual(['schema', 'records', 'duplicates']);

    // 主干上没有改到的 p0 不报，p9 报：平台没有说到它，读到的那一份里有
    const records: Record<string, DataRow> = {
      p1: { entity: 'Project', fields: { code: 'X' } },
      p2: { entity: 'Project', fields: { title: '二', code: 'X' } },
      p9: { entity: 'Project', fields: { title: '九', code: 'Y' } },
      t1: { entity: 'Tag', fields: { label: '红' } }
    };
    const duplicates = ['p2', 'p9'].map(entityId => ({ entity: 'Project', entityId, field: 'code' }));
    const read = { schema: planningSchema, records };
    expect(replied(error, 'merge_branch', { ...read, duplicates }).details).toEqual({
      checkCount: 4,
      checks: [
        { recordId: 'p1', field: 'title', entity: 'Project', title: null, message: '必填文本不能为空' },
        { recordId: 'p2', field: 'code', entity: 'Project', title: '二', message: '取值必须唯一' },
        { recordId: 'p9', field: 'code', entity: 'Project', title: '九', message: '取值必须唯一' },
        { recordId: 't1', field: 'label', entity: 'Tag', title: '红', message: '名称必须唯一' }
      ]
    });
    expect(() => replied(error, 'merge_branch', read)).toThrow(/duplicates/);

    // 只有这一种检查时才点到：有冲突先报冲突，整笔以 invalid 拒绝的与别的命令也不用读
    const conflicts = [at('Project', 'p1', 'title')];
    const refusedWith = (details: Record<string, unknown>) => platform('blocked', { ...error.details, ...details });
    expect(contestedPlaces(refusedWith({ conflicts }), 'merge_branch')).toEqual([]);
    expect(replyFactsNeeded(refusedWith({ conflicts }), 'merge_branch')).toEqual(['schema', 'records']);
    const unfit = refusedWith({ findings: [...findings, at('Project', 'p1', 'owner', 'unknown_field')] });
    expect(contestedPlaces(unfit, 'merge_branch')).toEqual([]);
    expect(replyFactsNeeded(unfit, 'merge_branch')).toEqual([]);
    expect(contestedPlaces(error, 'merge')).toEqual([]);
  });

  it('点到的重复不占前 100 处：其余检查照样读满 100 处，去掉 Admin 不报的之后总数与列出的都对', () => {
    const ids = (prefix: string) => Array.from({ length: 100 }, (_, i) => `${prefix}${String(i).padStart(2, '0')}`);
    const at = (entityId: string, field: string, problem: string) => ({
      namespace: 'planning',
      entity: 'Tag',
      entityId,
      field,
      problem
    });
    const findings = [
      ...ids('a').map(id => at(id, 'label', 'unique')),
      ...ids('z').map(id => at(id, 'label', 'required'))
    ];
    const error = platform('blocked', { reasons: ['checks_failed'], conflicts: [], findings });
    expect(reportedRecords(error, 'merge_branch')).toEqual(ids('z'));
    const records = Object.fromEntries([
      ['a99', { entity: 'Tag', fields: { label: '红' } }],
      ...ids('z').map(id => [id, { entity: 'Tag', fields: {} }])
    ]);
    const duplicates = [{ entity: 'Tag', entityId: 'a99', field: 'label' }];
    const { checkCount, checks } = replied(error, 'merge_branch', {
      schema: planningSchema,
      records,
      duplicates
    }).details;
    expect(checkCount).toBe(101);
    expect((checks as { recordId: string }[]).map(({ recordId }) => recordId)).toEqual([
      'a99',
      ...ids('z').slice(0, 99)
    ]);
  });

  it('一键合并的冲突与检查没有先读清单或记录：报错，不写没有名字的位置；别的命令不用读', () => {
    const conflict = { namespace: 'planning', entity: 'Project', entityId: 'p1', field: 'budget' };
    const error = platform('blocked', { reasons: ['conflicts'], conflicts: [conflict], findings: [] });
    expect(() => replied(error, 'merge_branch')).toThrow(/schema/);
    expect(() => replied(error, 'merge_branch', { schema: planningSchema })).toThrow(/records/);
    expect(() => replied(error, 'merge_branch', { schema: planningSchema, records: {} })).toThrow(/p1/);
    expect(replyFactsNeeded(error, 'merge')).toEqual([]);
    expect(reportedRecords(error, 'merge')).toEqual([]);
    expect(reportedRecords(platform('stale', { problem: 'source_moved' }), 'merge_branch')).toEqual([]);
  });

  it('一键合并的结果里有清单没有的实体或字段：同 Admin 的合并整笔以 invalid 拒绝，先于冲突，不用读', () => {
    const at = { namespace: 'planning', entity: 'Project', entityId: 'p1' };
    const refused = (problem: string, field: string | null) => {
      const findings = [
        { ...at, field: 'title', problem: 'required' },
        { ...at, field, problem }
      ];
      const error = platform('blocked', {
        reasons: ['conflicts', 'checks_failed'],
        conflicts: [{ ...at, field: 'title' }],
        findings
      });
      expect(replyFactsNeeded(error, 'merge_branch'), problem).toEqual([]);
      return replied(error, 'merge_branch');
    };
    expect(refused('unknown_field', 'owner')).toEqual({ code: 'invalid', message: '字段不受支持', details: {} });
    expect(refused('unknown_entity', null)).toEqual({ code: 'invalid', message: '实体不受支持', details: {} });
  });
});

describe('一键合并在平台上真的被拒：与金样同一个错误码、说法与详情', () => {
  const unit = (entityId: string, before: string | null, name: string): TeamUnit => ({
    unitId: `${entityId}-${name}`,
    transactionId: null,
    namespace: 'assets',
    entity: 'AssetCategory',
    entityId,
    operation: before === null ? 'insert' : 'update',
    patch: { name },
    inversePatch: before === null ? null : { name: before },
    origin: 'local'
  });
  const row = (name: string): DataRow => ({ entity: 'AssetCategory', fields: { name } });

  /** 资产清单、无需审核的工作台，主干上有「x」「y」两个分类。 */
  async function openDesk() {
    const desk = new TeamDesk({ schema: teamSchemaOf(assetSchema), extension: {} });
    await desk.open({ stages: [], keepApprovals: false, mergeMethod: 'squash' });
    const oneStep = async (userId: string, taskId: string) => {
      const command = { type: 'merge_branch', operationId: desk.operation(), taskId, title: taskId, description: '' };
      const expectedSource = desk.head(`tasks/${taskId}`) ?? '';
      const { path, body } = await teamRequestOf({ ...command, expectedSource } as TeamCommand, {});
      return desk.post(userId, path, body);
    };
    await desk.commit(deskMembers.admin, 'seed', [unit('<rec:x>', null, 'x'), unit('<rec:y>', null, 'y')]);
    await oneStep(deskMembers.admin, 'seed');
    return { desk, oneStep };
  }
  /** 按 {@link replyFactsNeeded} 与 {@link reportedRecords} 读好，再换成 Admin 的错误。 */
  const answered = (error: TeamCommitError, branch: Record<string, DataRow>) => {
    expect(replyFactsNeeded(error, 'merge_branch')).toEqual(['schema', 'records']);
    const records = Object.fromEntries(reportedRecords(error, 'merge_branch').map(id => [id, branch[id] ?? null]));
    return replied(error, 'merge_branch', { schema: assetSchema, records });
  };

  it('one-step merge that conflicts with the trunk', async () => {
    const { desk, oneStep } = await openDesk();
    await desk.commit(deskMembers.merger, 'k', [unit('<rec:x>', 'x', 'x-branch')]);
    await desk.commit(deskMembers.admin, 'k-trunk', [unit('<rec:x>', 'x', 'x-trunk')]);
    await oneStep(deskMembers.admin, 'k-trunk');
    const trunk = desk.head(trunkRef);
    const error = await teamRejection(oneStep(deskMembers.merger, 'k'));
    expect(answered(error, { '<rec:x>': row('x-branch') })).toEqual(
      goldenRefusal('one-step merge that conflicts with the trunk')
    );
    expect(desk.head(trunkRef)).toBe(trunk);
  });

  it('one-step merge whose result fails the checks', async () => {
    const { desk, oneStep } = await openDesk();
    await desk.commit(deskMembers.merger, 'dup', [unit('<rec:dup>', null, 'y')]);
    const error = await teamRejection(oneStep(deskMembers.merger, 'dup'));
    expect(answered(error, { '<rec:dup>': row('y') })).toEqual(
      goldenRefusal('one-step merge whose result fails the checks')
    );
  });
});

describe('表是封闭的（X13）', () => {
  /** 一个 problem 在平台上用哪个错误码与表无关：表只按 problem 取。 */
  const facts = {
    current: 1,
    conflictCount: 1,
    checks: [],
    exclusion: 'author',
    schema: planningSchema,
    records: {},
    duplicates: []
  } as const;
  /** 平台回应里随 problem 一起给的详情。 */
  const given = { commitId: 'c1', source: 'c2' };

  it('平台源码里写出的每个 problem 都能换成 Admin 的错误，或写明到不了；换出来的说明都在英文目录里', () => {
    const literals = platformProblems();
    expect(literals.length).toBeGreaterThan(55);
    for (const problem of new Set([...literals, ...Object.keys(teamProblemTable)])) {
      expect(teamProblemTable, problem).toHaveProperty([problem]);
      if (teamProblemTable[problem].reach === 'unreachable') {
        expect(() => replied(platform('state', { ...given, problem }), 'merge'), problem).toThrow(/unreachable/);
        continue;
      }
      const results = teamCommandTypes.flatMap(command => {
        const error = platform('state', { ...given, problem });
        const needed = Object.fromEntries(replyFactsNeeded(error, command).map(key => [key, facts[key]]));
        try {
          return [replied(error, command, needed)];
        } catch (thrown) {
          // 只有「这条命令上不会有这种拒绝」可以报错；缺了要先读的一项说明 replyFactsNeeded 漏了它
          expect(String(thrown), `${problem} on ${command}`).toMatch(/is not expected on/);
          return [];
        }
      });
      expect(results.length, problem).toBeGreaterThan(0);
      for (const { message } of results) expect(collaborationEnglish, problem).toHaveProperty([message]);
    }
  });

  it('不在表里的 problem 直接报错，不猜', () => {
    expect(() => replied(platform('state', { problem: 'made_up' }), 'merge')).toThrow(/made_up/);
    expect(() => replied(platform('state', { problem: 'toString' }), 'merge')).toThrow(/toString/);
    expect(() => replied(platform('state'), 'merge')).toThrow(/without a problem/);
  });

  it('表里用到的每句说明都在英文目录里', () => {
    for (const message of Object.values(adminMessages)) expect(collaborationEnglish).toHaveProperty([message]);
  });
});

describe('只在并发或规则有差异时才走到的几行（raceOnly）', () => {
  it('Admin 的守卫在同样的锁之下先拒，平台自己的拒绝因此是并发；逐行登记、逐行计数', () => {
    const problems = Object.keys(teamProblemTable).filter(problem => teamProblemTable[problem].raceOnly === true);
    expect(problems.sort()).toEqual(
      [
        'auto_merge_disabled',
        'auto_merge_enabled',
        'candidate_current',
        'draft',
        'excluded_reviewer',
        'invalid_reviewers',
        'invalid_transition',
        'needs_comment',
        'needs_edit',
        'needs_manage',
        'needs_merge',
        'needs_read',
        'needs_review',
        'needs_steer',
        'no_source',
        'no_stages',
        'not_a_stage_reviewer',
        'not_approvable',
        'not_open',
        'not_source_author',
        'nothing_to_dismiss',
        'pull_exists',
        'pull_id_taken',
        'refresh_only',
        'review_required',
        'rules_changed',
        'self_review',
        'source_merged',
        'source_moved'
      ].sort()
    );
    const codes = Object.entries(teamCodeTable).filter(([, rule]) => rule.raceOnly === true);
    expect(codes.map(([code]) => code).sort()).toEqual(['ancestry', 'conflict', 'diverged', 'stale']);
    expect(problems.length + codes.length).toBe(33);
  });

  it('平时就会走到的几行不标并发：平台的解析先于 Admin 的守卫拒绝的，与一键合并生成预览之后才判得出的', () => {
    for (const problem of ['invalid_request', 'keep_approvals_without_stages'])
      expect(teamProblemTable[problem], problem).toMatchObject({ reach: 'reachable' });
    expect(teamCodeTable.blocked).not.toHaveProperty('raceOnly');
  });

  it('走不到的一行不会标成并发', () => {
    for (const [problem, rule] of Object.entries(teamProblemTable))
      if (rule.raceOnly === true) expect(rule.reach, problem).not.toBe('unreachable');
  });
});
