/**
 * 平台拒绝换成 Admin 错误的封闭表（ADMIN-US-290 阶段 C，构建计划 C8、§8、T10）：平台源码里写出的每个 `problem` 都要在表里——能到达、
 * 从 Admin 命令入口到达不了（写明为什么），或是两边规则的差异（仍给 Admin 的错误、由用例计数）；没有兜底。表里用到的每句 Admin 说明
 * 都在英文目录里。
 */
import { TeamCommitError } from '@aiao/rx-plugin-team/server';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { conditionRefusals } from '../merge-conditions.js';
import { collaborationEnglish } from '../messages.js';
import { CollaborationError, type StageProgress } from '../model.js';
import {
  adminErrorOf,
  adminMessages,
  adminRefusal,
  extensionAdminCodes,
  teamProblemTable,
  type TeamRefusalFacts
} from './team-errors.js';

/** 平台包的源码目录。 */
const platformSource = path.join(
  path.dirname(createRequire(import.meta.url).resolve('@aiao/rx-plugin-team/package.json')),
  'src'
);
/** 平台源码（不含用例）里写出的 `problem: '…'` 字面量。 */
function platformProblems(): Set<string> {
  const files = ['', 'server', 'testing'].flatMap(dir =>
    readdirSync(path.join(platformSource, dir))
      .filter(name => name.endsWith('.ts') && !name.endsWith('.spec.ts'))
      .map(name => path.join(platformSource, dir, name))
  );
  const found = new Set<string>();
  for (const file of files)
    for (const match of readFileSync(file, 'utf8').matchAll(/problem: '([a-z_]+)'/g)) found.add(match[1]);
  return found;
}

const facts = (command: TeamRefusalFacts['command'], extra: Omit<TeamRefusalFacts, 'command'> = {}) => ({
  command,
  ...extra
});
const mapped = (error: TeamCommitError, given: TeamRefusalFacts) => {
  const result = adminErrorOf(error, given);
  return { code: result.code, message: result.message, details: result.details };
};
const platform = (code: TeamCommitError['code'], details: Record<string, unknown> = {}) =>
  new TeamCommitError(code, '平台的说明', details);

describe('表是封闭的（T10）', () => {
  it('平台源码里写出的每个 problem 都在表里，表里也没有源码里不存在的', () => {
    const literal = platformProblems();
    expect(literal.size).toBeGreaterThan(55);
    const dynamic = Object.keys(teamProblemTable).filter(problem => !literal.has(problem));
    expect([...literal].filter(problem => !Object.hasOwn(teamProblemTable, problem))).toEqual([]);
    // 不是字面量的只有拼出来的几类：缺权限、平台自己的回避、提交记录的解析与批次形状
    expect(
      dynamic.every(problem => /^needs_|^(self_review|excluded_reviewer)$/.test(problem) || problem in exchange)
    ).toBe(true);
  });

  it('拼出来的问题都在：每项权限的 needs_、两种回避、交换记录的解析与批次形状', () => {
    for (const permission of ['read', 'edit', 'comment', 'review', 'merge', 'manage'])
      expect(teamProblemTable).toHaveProperty([`needs_${permission}`]);
    expect(teamProblemTable).toHaveProperty(['self_review']);
    expect(teamProblemTable).toHaveProperty(['excluded_reviewer']);
    for (const problem of Object.keys(exchange)) expect(teamProblemTable).toHaveProperty([problem]);
  });

  it('每一项都写明能不能到达；到达不了与规则差异都写明为什么', () => {
    for (const [problem, rule] of Object.entries(teamProblemTable)) {
      expect(['reachable', 'unreachable', 'parity-defect'], problem).toContain(rule.reach);
      if (rule.reach !== 'reachable') expect(rule.why.length, problem).toBeGreaterThan(4);
    }
  });

  it('表里用到的每句说明都在英文目录里', () => {
    for (const message of Object.values(adminMessages)) expect(collaborationEnglish).toHaveProperty([message]);
    for (const { message } of Object.values(conditionRefusals)) expect(collaborationEnglish).toHaveProperty([message]);
  });

  it('不在表里的 problem、带错了错误码的 ext: 名字都直接报错，不猜', () => {
    expect(() => adminErrorOf(platform('state', { problem: 'made_up' }), facts('merge'))).toThrow(/made_up/);
    expect(() => adminErrorOf(platform('state', { problem: 'ext:unknown_code' }), facts('merge'))).toThrow(
      /unknown_code/
    );
  });
});

/** 交换记录的解析与批次形状（`@aiao/rx-plugin-working-tree/exchange` 的两个联合类型）。 */
const exchange = {
  not_object: true,
  missing_field: true,
  unknown_field: true,
  invalid_field: true,
  invalid_created_at: true,
  not_json_value: true,
  empty_batch: true,
  invalid_commit_id: true,
  duplicate_commit: true,
  invalid_kind: true,
  invalid_parents: true,
  invalid_message: true,
  invalid_author: true,
  invalid_units: true,
  invalid_unit: true,
  not_topological: true,
  unreachable_from_head: true
};

describe('主要的几行（构建计划 §8）', () => {
  it('修订号不符：stale「版本已变化」，详情是 Admin 编号的现值', () => {
    expect(mapped(platform('conflict', { revision: 3 }), facts('pr_state', { current: 7 }))).toEqual({
      code: 'stale',
      message: '版本已变化，请刷新后重试',
      details: { current: 7 }
    });
    expect(() => adminErrorOf(platform('conflict', { revision: 3 }), facts('pr_state'))).toThrow(/current/);
  });

  it('上传的 conflict 是同一个提交 ID 存了另一份内容：idempotency', () => {
    expect(mapped(platform('conflict', { commitId: 'c1' }), facts('upload'))).toEqual({
      code: 'idempotency',
      message: '相同版本 ID 不能修改内容或作者',
      details: {}
    });
  });

  it('幂等键：idempotency', () => {
    expect(mapped(platform('idempotency'), facts('merge')).code).toBe('idempotency');
    expect(mapped(platform('idempotency'), facts('merge')).message).toBe('幂等键已绑定其他请求或参数');
  });

  it('已合并、已有打开的、标识已被占用、分支不存在、清单内容不同', () => {
    expect(mapped(platform('state', { problem: 'source_merged' }), facts('upload'))).toEqual({
      code: 'state',
      message: '此分支已合并，请新建分支',
      details: {}
    });
    expect(mapped(platform('state', { problem: 'pull_exists' }), facts('submit')).code).toBe('exists');
    expect(mapped(platform('state', { problem: 'pull_id_taken' }), facts('pr'))).toEqual({
      code: 'exists',
      message: '变更请求标识已存在',
      details: {}
    });
    expect(mapped(platform('state', { problem: 'no_source' }), facts('pr')).message).toBe('分支不存在');
    expect(mapped(platform('state', { problem: 'schema_content_differs' }), facts('schema'))).toEqual({
      code: 'idempotency',
      message: '工作台已登记这个编号的数据模式，内容与这份清单不同',
      details: {}
    });
  });

  it('冲突选择：不在冲突里是 stale；手动填写缺少取值是 Admin 的「自定义冲突值不能为空」；重复是「冲突选择重复」', () => {
    expect(mapped(platform('invalid', { problem: 'unused_resolution' }), facts('candidate')).message).toBe(
      '冲突位置已变化，请刷新预览'
    );
    expect(
      mapped(platform('invalid', { problem: 'invalid_resolution', choice: 'custom' }), facts('candidate'))
    ).toEqual({
      code: 'invalid',
      message: '自定义冲突值不能为空',
      details: {}
    });
    expect(mapped(platform('invalid', { problem: 'duplicate_resolution' }), facts('candidate')).message).toBe(
      '冲突选择重复'
    );
  });

  it('一键合并在要求审核的档位：state「主干保护需要审核，请先送审」', () => {
    expect(mapped(platform('forbidden', { problem: 'review_required' }), facts('merge_branch'))).toEqual({
      code: 'state',
      message: '主干保护需要审核，请先送审',
      details: {}
    });
  });

  it('合并的 stale：预览的来源或目标已不是头时是「合并预览已过期」，否则「版本已变化」', () => {
    expect(mapped(platform('stale'), facts('merge', { previewExpired: true })).message).toBe(
      '合并预览已过期，请重新预览、检查和审核'
    );
    expect(mapped(platform('stale'), facts('merge', { previewExpired: false, current: 'h2' }))).toEqual({
      code: 'stale',
      message: '版本已变化，请刷新后重试',
      details: { current: 'h2' }
    });
    expect(() => adminErrorOf(platform('stale'), facts('merge'))).toThrow(/previewExpired/);
  });

  it('空：分支头就是起点时按命令给各自的说法；预览没有改动时是合并的说法', () => {
    expect(mapped(platform('state', { problem: 'nothing_to_merge' }), facts('submit')).message).toBe(
      '先推送分支的修改再创建变更请求'
    );
    expect(mapped(platform('state', { problem: 'nothing_to_merge' }), facts('candidate')).message).toBe(
      '分支没有已推送的版本'
    );
    expect(mapped(platform('state', { problem: 'nothing_to_merge' }), facts('merge_branch')).message).toBe(
      '这条分支还没有可合并的修改'
    );
    expect(mapped(platform('empty', { problem: 'empty_result' }), facts('merge')).message).toBe(
      conditionRefusals.changes.message
    );
    expect(mapped(platform('empty', { problem: 'empty_result' }), facts('merge_branch')).message).toBe(
      '分支上的修改已全部在主干上，没有可合并的修改'
    );
  });

  it('暂时不可用：按 SQLSTATE 给出原因与建议的等待', () => {
    expect(mapped(platform('unavailable', { sqlstate: '40P01' }), facts('merge')).details).toEqual({
      reason: 'conflict',
      retryAfter: 1
    });
    expect(mapped(platform('unavailable', { sqlstate: '57014' }), facts('merge')).details).toEqual({
      reason: 'timeout',
      retryAfter: 2
    });
    // 平台只把连接池自己的 XX000 当成可重试
    expect(mapped(platform('unavailable', { sqlstate: 'XX000' }), facts('merge')).details).toEqual({
      reason: 'pool',
      retryAfter: 1
    });
    expect(() => adminErrorOf(platform('unavailable', { sqlstate: '58030' }), facts('merge'))).toThrow(/58030/);
  });

  it('回避：按 Admin 的排除类别与命令给各自的说法', () => {
    const excluded = platform('forbidden', { problem: 'excluded_reviewer' });
    expect(mapped(excluded, facts('review', { exclusion: 'owner' })).message).toBe(
      '你是这条分支的当前或历任所有者，不能审核它的变更请求'
    );
    expect(mapped(excluded, facts('review', { exclusion: 'manual-value' })).message).toBe(
      '你在当前合并预览上手动填写过取值，不能批准它'
    );
    expect(mapped(excluded, facts('dismiss', { exclusion: 'version-author' })).message).toBe(
      '你持有过或写过这条分支，不能撤销阻塞意见'
    );
    expect(
      mapped(platform('forbidden', { problem: 'self_review' }), facts('review', { exclusion: 'author' })).message
    ).toBe('不能审核自己的变更请求');
    expect(() => adminErrorOf(excluded, facts('review'))).toThrow(/exclusion/);
  });
});

describe('合并条件没满足（blocked）', () => {
  const stages: StageProgress[] = [
    { id: 's1', name: '审核', minimum: 1, approved: 0, approverIds: [], complete: false }
  ];
  const blocking = { reviews: [{ prId: 'pr-1', title: 't', taskId: 'b', branch: 'b', reviewerId: 'u' }], threads: [] };

  it('取平台原因与扩展阻塞里按 Admin 合并条件的顺序排第一的那一项', () => {
    const error = platform('blocked', {
      reasons: ['approvals_missing', 'extension', 'changes_requested'],
      extension: [{ reason: 'ext:required_thread', details: {} }]
    });
    expect(mapped(error, facts('merge', { blocking, stages }))).toEqual({
      code: 'review',
      message: '存在未解除的退回修改',
      details: blocking
    });
    const thread = platform('blocked', {
      reasons: ['approvals_missing', 'extension'],
      extension: [{ reason: 'ext:required_thread', details: {} }]
    });
    expect(mapped(thread, facts('merge', { blocking, stages })).code).toBe('thread');
    expect(mapped(platform('blocked', { reasons: ['approvals_missing'] }), facts('merge', { stages }))).toEqual({
      code: 'approval',
      message: '缺少当前合并预览的有效批准',
      details: { stages }
    });
  });

  it('登记数据模式时平台拒绝的记录：逐处写明是哪一种问题，总数取平台的（明细至多 100 条）', () => {
    const problems = {
      unknown_entity: '实体不受支持',
      unknown_field: '字段不受支持',
      required: '必填项不能为空',
      unique: '取值必须唯一',
      reference: '关联记录不存在',
      value: '取值不在允许范围内',
      type: '字段值格式错误',
      format: '字段值格式错误',
      range: '数值超出允许的范围'
    };
    const violations = Object.keys(problems).map((problem, index) => ({
      namespace: 'assets',
      entity: 'Asset',
      entityId: `a${index}`,
      problem,
      field: problem === 'unknown_entity' ? null : 'price'
    }));
    const refused = platform('invalid', { problem: 'schema_violations', total: 120, violations });
    expect(mapped(refused, facts('schema'))).toEqual({
      code: 'checks',
      message: '主干数据不符合新的数据模式',
      details: {
        checks: Object.values(problems).map((message, index) => ({
          recordId: `a${index}`,
          field: index === 0 ? '$record' : 'price',
          message
        })),
        total: 120
      }
    });
  });

  it('来源链过长、检查（平台的或 Admin 补上的）、冲突、预览过期与状态', () => {
    const lineage = platform('blocked', {
      reasons: ['extension'],
      extension: [{ reason: 'ext:lineage', details: {} }]
    });
    expect(mapped(lineage, facts('merge'))).toEqual({
      code: 'limit',
      message: '来源链过长（超过 100 层），无法合并',
      details: { limit: 100 }
    });
    const checks = [{ recordId: 'p1', field: 'name', message: '必填文本不能为空' }];
    expect(
      mapped(platform('blocked', { reasons: ['checks_failed', 'approvals_missing'] }), facts('merge', { checks }))
    ).toEqual({ code: 'checks', message: '最终结果检查未通过', details: { checks } });
    const extensionChecks = platform('blocked', {
      reasons: ['extension'],
      extension: [{ reason: 'ext:checks', details: {} }]
    });
    expect(mapped(extensionChecks, facts('merge', { checks })).code).toBe('checks');
    expect(mapped(platform('blocked', { reasons: ['conflicts', 'checks_failed'] }), facts('merge')).code).toBe(
      'conflict'
    );
    expect(mapped(platform('blocked', { reasons: ['stale'] }), facts('merge')).message).toBe(
      '合并预览已过期，请重新预览、检查和审核'
    );
    expect(mapped(platform('blocked', { reasons: ['draft'] }), facts('merge')).code).toBe('state');
  });

  it('一键合并：冲突与检查是一键合并的说法与详情', () => {
    const conflicts = {
      conflictCount: 1,
      conflicts: [{ recordId: 'p1', field: 'amount', entity: 'Price', title: 'x' }]
    };
    expect(
      mapped(platform('blocked', { reasons: ['conflicts'] }), facts('merge_branch', { conflictReport: conflicts }))
    ).toEqual({
      code: 'conflict',
      message: '与主干有同字段冲突：先更新分支，再合并到主干',
      details: conflicts
    });
    const checks = {
      checkCount: 1,
      checks: [{ recordId: 'p1', field: 'name', message: 'm', entity: 'Price', title: null }]
    };
    expect(
      mapped(platform('blocked', { reasons: ['checks_failed'] }), facts('merge_branch', { checkReport: checks }))
    ).toEqual({
      code: 'checks',
      message: '合并之后有检查不通过：修改后再推送，或先更新分支',
      details: checks
    });
  });

  it('前置阶段没完成：stage，详情是 Admin 算的在等的阶段', () => {
    const waiting = [{ id: 's1', name: '审核' }];
    expect(
      mapped(platform('blocked', { reasons: ['stage_waiting'], waiting: ['s1'] }), facts('review', { waiting }))
    ).toEqual({ code: 'stage', message: '前置审批阶段尚未完成', details: { waiting } });
  });

  it('缺了详情就报错，不给空详情', () => {
    expect(() => adminErrorOf(platform('blocked', { reasons: ['approvals_missing'] }), facts('merge'))).toThrow(
      /stages/
    );
  });
});

describe('扩展的拒绝（ext:）', () => {
  it('扩展用 Admin 的错误码、说明与详情拒绝，换回来原样', () => {
    for (const code of extensionAdminCodes) {
      const error = adminRefusal(code, '版本已变化，请刷新后重试', { current: 1 });
      expect(error).toBeInstanceOf(TeamCommitError);
      expect(error.details['problem']).toBe(`ext:${code}`);
      const back = adminErrorOf(error, facts('upload'));
      expect(back).toBeInstanceOf(CollaborationError);
      expect({ code: back.code, message: back.message, details: back.details }).toEqual({
        code,
        message: '版本已变化，请刷新后重试',
        details: { current: 1 }
      });
    }
  });

  it('平台保留的错误码不给扩展：diverged 与 idempotency 经 conflict 交出', () => {
    expect(adminRefusal('diverged', '此分支已分叉，请另存为新分支', { remoteHead: 'h' }).code).toBe('conflict');
    expect(adminRefusal('idempotency', '相同版本 ID 不能修改内容或作者').code).toBe('conflict');
    expect(adminRefusal('forbidden', '当前用户没有操作权限').code).toBe('forbidden');
  });
});
