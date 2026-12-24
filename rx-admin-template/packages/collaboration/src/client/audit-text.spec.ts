import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memberActions, type Audit } from '../model.js';
import { rolePresets } from '../roles.js';
import { commandTypes, systemAuditActions, unauditedCommands } from '../server/input.js';
import { teamCommandTypes } from '../team-commands/families.js';
import {
  auditActionsOf,
  auditActor,
  auditBadgeOf,
  auditBadges,
  auditCategories,
  auditCategoryLabels,
  auditObjects,
  auditOverrides,
  auditRegistry,
  auditSentence,
  describeAudit,
  type AuditContext
} from './audit-text.js';
import { icon } from './icons.js';
import { useTranslation } from './translate.js';

beforeEach(() => {
  const window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
});
afterEach(() => {
  useTranslation(undefined);
  vi.unstubAllGlobals();
});

/**
 * 完备性的全集：命令入口的命令类型减去不写审计的命令，加上走平台的命令、成员与邀请动作（ADMIN-US-290 阶段 M 起由平台成员表与邀请表上的触发器写审计）
 * 与不经命令产生的审计动作（ADMIN-US-259 技术笔记「完备性测试」）。
 */
const audited: readonly string[] = [
  ...commandTypes.filter(type => !unauditedCommands.includes(type)),
  ...teamCommandTypes,
  ...memberActions,
  ...systemAuditActions
];

const context: AuditContext = {
  members: [
    { id: 'u-admin', email: 'admin@example.test' },
    { id: 'u-yi', email: 'yi@example.test' }
  ],
  user: { id: 'u-admin', email: 'admin@example.test' },
  prs: [
    { id: 'pr-1', title: '三季度报价' },
    { id: 'pr-2', title: '一键合并的请求' }
  ],
  tasks: [
    { id: 'task-1', name: '三季度报价' },
    { id: 'task-2', name: '报价调整（二）' },
    { id: 'task-3', name: '三季度报价' }
  ]
};

/** 每种审计动作一条写法真实的详情（命令字段加结果，与服务端 `auditDetails()` 写下的形状相同）。 */
const samples: Record<string, Record<string, unknown>> = {
  bootstrap: { initialAdminId: 'u-admin', protection: 'review' },
  set_quota: { before: { versions: null, storage: null }, after: { versions: 60000, storage: null } },
  add_member: {
    userId: 'u-yi',
    permissions: rolePresets.editor,
    result: { userId: 'u-yi', generation: 1 }
  },
  invite: {
    id: 'inv-1',
    permissions: rolePresets.editor,
    expiresAt: 5000,
    expectedVersion: 0,
    result: { invitationId: 'inv-1', version: 1 }
  },
  revoke_invite: { id: 'inv-1', expectedVersion: 1, result: { invitationId: 'inv-1', version: 2 } },
  accept_invite: { id: 'inv-1', result: { invitationId: 'inv-1' } },
  decline_invite: { id: 'inv-1', result: { invitationId: 'inv-1' } },
  member: {
    userId: 'u-yi',
    permissions: rolePresets.viewer,
    active: true,
    expectedGeneration: 1,
    result: { userId: 'u-yi', generation: 2, previousPermissions: rolePresets.editor, previousActive: true }
  },
  leave: {
    result: { userId: 'u-yi', generation: 3, previousPermissions: rolePresets.editor, branches: 0, requests: 0 }
  },
  policy: {
    stages: [],
    expectedVersion: 1,
    result: { policyVersion: 2, previousVersion: 1, previousStages: [], from: 'review', to: 'none' }
  },
  schema: { expectedVersion: 1, result: { schemaVersion: 2 } },
  task: { id: 'task-1', name: '报价调整', expectedHead: 'c0' },
  upload: { taskId: 'task-1', expectedHead: 'c0', register: { name: '报价调整', base: 'c0', originBase: null } },
  fork: { id: 'task-2', name: '报价调整（二）', taskId: 'task-1', expectedHead: 'c1' },
  succeed: {
    id: 'task-3',
    taskId: 'task-1',
    expectedHead: 'c1',
    base: 'm2',
    result: { taskId: 'task-3', head: 'm2', succeededFrom: 'task-1', base: 'm2', previousBase: 'c0', originBase: 'c0' }
  },
  rename_task: {
    taskId: 'task-1',
    name: '三季度报价',
    expectedRevision: 0,
    result: {
      taskId: 'task-1',
      revision: 1,
      before: { name: '报价调整', archived: false },
      after: { name: '三季度报价', archived: false, deleted: false }
    }
  },
  archive_task: {
    taskId: 'task-1',
    expectedRevision: 1,
    result: {
      taskId: 'task-1',
      revision: 2,
      before: { name: '三季度报价', archived: false },
      after: { name: '三季度报价', archived: true, deleted: false }
    }
  },
  restore_task: {
    taskId: 'task-1',
    expectedRevision: 2,
    result: {
      taskId: 'task-1',
      revision: 3,
      before: { name: '三季度报价', archived: true },
      after: { name: '三季度报价', archived: false, deleted: false }
    }
  },
  delete_task: {
    taskId: 'task-1',
    expectedRevision: 3,
    result: {
      taskId: 'task-1',
      revision: 4,
      before: { name: '三季度报价', archived: false },
      after: { name: '三季度报价', archived: false, deleted: true }
    }
  },
  // 移交（ADMIN-US-254）：结果带原所有者、接收方与发起人
  transfer_task: {
    taskId: 'task-1',
    toId: 'u-yi',
    expectedRevision: 0,
    result: { taskId: 'task-1', revision: 1, fromId: 'u-admin', toId: 'u-yi', byId: 'u-admin', accepted: false }
  },
  answer_transfer: {
    taskId: 'task-1',
    accept: true,
    expectedRevision: 1,
    result: { taskId: 'task-1', revision: 2, fromId: 'u-admin', toId: 'u-yi', byId: 'u-admin', accepted: true }
  },
  cancel_transfer: {
    taskId: 'task-1',
    expectedRevision: 1,
    result: { taskId: 'task-1', revision: 2, fromId: 'u-admin', toId: 'u-yi', byId: 'u-admin' }
  },
  pr: { id: 'pr-1', taskId: 'task-1', title: '三季度报价', description: '说明', target: 'shared' },
  submit: { id: 'pr-1', taskId: 'task-1', title: '三季度报价', description: '说明', expectedSource: 'c1' },
  merge_branch: {
    taskId: 'task-1',
    title: '一键合并的请求',
    description: '',
    expectedSource: 'c1',
    result: { head: 'm3', prId: 'pr-2', taskId: 'task-1', policy: { version: 3 } }
  },
  pr_state: { prId: 'pr-1', status: 'review', expectedRevision: 0 },
  candidate: { prId: 'pr-1', expectedRevision: 1, resolutionCount: 0, result: { candidateId: 'cand-1' } },
  review: {
    prId: 'pr-1',
    candidateId: 'cand-1',
    expectedSource: 'c1',
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  },
  dismiss: { prId: 'pr-1', reviewerId: 'u-yi', reason: '已与作者核对', expectedRevision: 1 },
  thread: {
    id: 'th-1',
    prId: 'pr-1',
    candidateId: null,
    recordId: null,
    field: null,
    body: '评论正文不该出现',
    required: false,
    mentions: []
  },
  reply: { threadId: 'th-1', body: '回复正文不该出现', mentions: [] },
  edit_comment: { threadId: 'th-1', commentId: 'cm-1', body: '', deleted: true, expectedRevision: 0 },
  resolve_thread: { threadId: 'th-1', resolved: true, expectedRevision: 1 },
  merge: {
    prId: 'pr-1',
    candidateId: 'cand-1',
    expectedSource: 'c1',
    expectedTarget: 'm1',
    result: { head: 'm2', prId: 'pr-1', taskId: 'task-1', candidateId: 'cand-1' }
  },
  approve_merge: {
    prId: 'pr-1',
    candidateId: 'cand-1',
    expectedSource: 'c1',
    expectedTarget: 'm1',
    reason: '',
    expectedRevision: 0,
    result: { head: 'm2', prId: 'pr-1', taskId: 'task-1', candidateId: 'cand-1', mergedBy: 'u-admin' }
  },
  auto_merge: {
    prId: 'pr-1',
    enabled: true,
    expectedRevision: 2,
    result: { prId: 'pr-1', enabled: true, by: 'u-admin', revision: 3 }
  }
};
/** 样例里出现过的全部标识：渲染出的句子里一个都不能有。 */
const sampleIds = ['inv-1', 'u-admin', 'u-yi', 'task-1', 'task-2', 'task-3', 'pr-1', 'pr-2', 'cand-1', 'th-1', 'cm-1'];
const sampleHeads = ['c0', 'c1', 'm1', 'm2', 'm3'];

const event = (
  action: string,
  details: Record<string, unknown> = samples[action] ?? {},
  actorId = 'u-admin'
): Audit => ({
  id: `event-${action}`,
  actorId,
  action,
  operationId: `operation-${action}`,
  at: Date.UTC(2026, 11, 1, 10),
  details
});
const textOf = (action: string, details?: Record<string, unknown>, actorId?: string) =>
  describeAudit(event(action, details, actorId), context).text;

describe('事件文案登记表的完备性（ADMIN-US-259 AC#3）', () => {
  it('全集里的每一种事件都有登记项、类别不为空；缺了哪一种，失败信息逐个列出', () => {
    const missing = audited.filter(action => !Object.hasOwn(auditRegistry, action));
    expect(missing, `缺少文案的事件类型：${missing.join('、')}`).toEqual([]);
    const uncategorized = audited.filter(
      action => !auditCategories.includes(describeAudit(event(action), context).category!)
    );
    expect(uncategorized).toEqual([]);
  });

  it('全集里含更新分支的接替登记与分支的改名、归档、恢复、删除，都归「分支」', () => {
    for (const action of ['succeed', 'rename_task', 'archive_task', 'restore_task', 'delete_task'])
      expect(describeAudit(event(action), context), action).toMatchObject({ registered: true, category: 'branches' });
  });

  it('渲染出的句子是看得懂的话：不含动作的内部名称、驼峰键名、标识与版本号，也不含评论正文', () => {
    expect(Object.keys(samples).sort()).toEqual([...audited].sort());
    for (const action of audited) {
      const text = textOf(action);
      expect(text.trim(), action).not.toBe('');
      expect(text, action).not.toContain(action);
      expect(text, action).not.toMatch(/\b[a-z]+[A-Z][A-Za-z]*\b/);
      expect(text, action).not.toMatch(/[{}[\]"]/);
      for (const id of [...sampleIds, ...sampleHeads])
        expect(text, `${action} ${id}`).not.toMatch(new RegExp(`\\b${id}\\b`));
      expect(text, action).not.toContain('正文不该出现');
    }
  });

  it('登记表的键都在全集里：订阅与标记通知已读不登记，随 D-25 取消的空间创建、改名、归档、恢复与直接推送也不登记', () => {
    const keys = Object.keys(auditRegistry);
    expect(keys.filter(key => !audited.includes(key))).toEqual([]);
    for (const retired of [
      'subscribe',
      'read_notice',
      'create_space',
      'rename_space',
      'archive_space',
      'restore_space',
      'push_main',
      'direct_push'
    ])
      expect(keys, retired).not.toContain(retired);
  });
});

describe('六个类别（ADMIN-US-259 技术笔记「类别是客户端概念」）', () => {
  it('类别固定六个，各有名称；每种事件恰好归在一个类别里', () => {
    expect(auditCategories).toEqual(['workbench', 'members', 'branches', 'requests', 'main', 'discussion']);
    expect(auditCategories.map(category => auditCategoryLabels[category])).toEqual([
      '工作台',
      '成员与邀请',
      '分支',
      '变更请求与审核',
      '进入主干',
      '讨论'
    ]);
    const all = auditCategories.flatMap(category => auditActionsOf(category));
    expect([...all].sort()).toEqual([...audited].sort());
    expect(new Set(all).size).toBe(all.length);
  });

  it('归类：工作台是初始化、主干保护与数据模式；成员与邀请是邀请四种、角色调整与退出；进入主干是两种合并；讨论是评论四种', () => {
    expect(auditActionsOf('workbench')).toEqual(['bootstrap', 'set_quota', 'policy', 'schema']);
    expect(auditActionsOf('members')).toEqual([
      'invite',
      'revoke_invite',
      'accept_invite',
      'decline_invite',
      'member',
      'leave',
      'add_member'
    ]);
    expect(auditActionsOf('branches')).toEqual([
      'task',
      'upload',
      'fork',
      'succeed',
      'rename_task',
      'archive_task',
      'restore_task',
      'delete_task',
      'transfer_task',
      'answer_transfer',
      'cancel_transfer'
    ]);
    expect(auditActionsOf('requests')).toEqual([
      'pr',
      'submit',
      'pr_state',
      'candidate',
      'review',
      'dismiss',
      'auto_merge'
    ]);
    expect(auditActionsOf('main')).toEqual(['merge', 'approve_merge', 'merge_branch']);
    expect(auditActionsOf('discussion')).toEqual(['thread', 'reply', 'edit_comment', 'resolve_thread']);
  });
});

describe('操作者（ADMIN-US-259 AC#1、AC#2）', () => {
  it('仍是有效成员的显示当前邮箱；解析不到时有写入时记下的称呼就显示它并标为已离开，没有的显示「已离开的成员」加短标识', () => {
    expect(auditActor(event('task'), context)).toEqual({ text: 'admin@example.test', state: 'member' });
    expect(
      auditActor(event('task', { ...samples['task'], snapshot: { actor: 'j***@example.com' } }, 'u-gone'), context)
    ).toEqual({
      text: 'j***@example.com',
      state: 'departed'
    });
    expect(auditActor(event('task', samples['task'], '018f2b9e-0000-7000-8000-00000000abcd'), context)).toEqual({
      text: '已离开的成员 0000abcd',
      state: 'departed-unknown'
    });
  });

  it('执行者是部署身份（`deploy:` 前缀）时显示「部署方」并带出运行标识，不显示为已离开的成员', () => {
    expect(auditActor(event('bootstrap', {}, 'deploy:run-42'), context)).toEqual({
      text: '部署方',
      state: 'deploy',
      run: 'run-42'
    });
  });

  it('拒绝邀请的人从来不是成员：显示为受邀人，不显示为已离开', () => {
    expect(auditActor(event('decline_invite', samples['decline_invite'], 'u-invitee'), context)).toEqual({
      text: '受邀人',
      state: 'invitee'
    });
  });

  it('当前用户不在成员列表里（还没有读到工作台页）时按当前身份显示', () => {
    expect(auditActor(event('task'), { ...context, members: [] })).toEqual({
      text: 'admin@example.test',
      state: 'member'
    });
  });
});

describe('各事件的句子（ADMIN-US-259 AC#1、AC#2）', () => {
  it('角色调整写明对谁、改前与改后：由编辑者改为只读成员；升级前没有改前权限的事件只写改后', () => {
    const changed = describeAudit(event('member'), context);
    expect(changed.text).toBe('调整了 yi@example.test 的角色：编辑者 → 只读成员');
    expect(changed.change).toEqual({ from: { text: '编辑者', user: false }, to: { text: '只读成员', user: false } });
    const legacy = describeAudit(
      event('member', { userId: 'u-yi', permissions: rolePresets.viewer, active: true }),
      context
    );
    expect(legacy.change).toEqual({ from: null, to: { text: '只读成员', user: false } });
    expect(legacy.text).toBe('调整了 yi@example.test 的角色：改为 只读成员');
    expect(textOf('member', { userId: 'u-yi', permissions: ['read', 'comment', 'merge'], active: true })).toContain(
      '自定义'
    );
  });

  it('移出写明是谁离开；重新启用写明角色；退出工作台写明是操作者本人', () => {
    expect(textOf('member', { userId: 'u-yi', permissions: [], active: false, result: { previousActive: true } })).toBe(
      '把 yi@example.test 移出了工作台'
    );
    expect(
      textOf('member', {
        userId: 'u-yi',
        permissions: rolePresets.editor,
        active: true,
        result: { previousPermissions: [], previousActive: false }
      })
    ).toBe('重新启用了 yi@example.test：改为 编辑者');
    // 宿主先插一条停用的成员行再授权：代次还是 0，说明从没当过成员（ADMIN-US-291 AC#25）
    const granted = (expectedGeneration: number) =>
      textOf('member', {
        userId: 'u-yi',
        permissions: rolePresets.editor,
        active: true,
        expectedGeneration,
        result: { previousPermissions: [], previousActive: false }
      });
    expect(granted(0)).toBe('把 yi@example.test 加为成员，角色为 编辑者');
    expect(granted(2)).toBe('重新启用了 yi@example.test：改为 编辑者');
    expect(textOf('member', { userId: '018f2b9e-0000-7000-8000-00000000beef', permissions: [], active: false })).toBe(
      '把 已离开的成员 0000beef 移出了工作台'
    );
    expect(textOf('leave')).toBe('退出了工作台');
  });

  it('主干保护写明改前与改后的档；升级前没有改前档的事件只写改后（由命令里的阶段推导）', () => {
    expect(textOf('policy')).toBe('修改了主干保护：需要审核 → 无需审核');
    expect(
      textOf('policy', {
        stages: [{ id: 'a', name: '一审', minimum: 2, reviewers: [], after: [] }],
        expectedVersion: 1
      })
    ).toBe('修改了主干保护：改为 多级审批');
    expect(textOf('bootstrap')).toBe('初始化了工作台，主干保护为 需要审核');
    expect(textOf('bootstrap', { initialAdminId: 'u-admin' })).toBe('初始化了工作台');
  });

  it('邀请四种：创建写明角色，撤销、接受与拒绝各一句；不出现邮箱与令牌', () => {
    expect(textOf('invite')).toBe('创建了邀请，角色为 编辑者');
    expect(textOf('revoke_invite')).toBe('撤销了一条邀请');
    expect(textOf('accept_invite')).toBe('接受邀请，加入了工作台');
    expect(textOf('decline_invite')).toBe('拒绝了邀请');
  });

  it('分支：新建、首次推送与再次推送、另存、更新、改名（改前与改后）、归档、恢复与删除', () => {
    expect(textOf('task')).toBe('新建了分支 报价调整');
    expect(textOf('upload')).toBe('首次推送了分支 报价调整');
    expect(textOf('upload', { taskId: 'task-1', expectedHead: 'c1', register: null })).toBe(
      '向分支 三季度报价 推送了新版本'
    );
    expect(textOf('fork')).toBe('把分支 三季度报价 另存为新分支 报价调整（二）');
    expect(textOf('succeed')).toBe('更新了分支 三季度报价，在新的主干起点上接着做');
    const renamed = describeAudit(event('rename_task'), context);
    expect(renamed.text).toBe('给分支改了名：报价调整 → 三季度报价');
    expect(renamed.change).toEqual({ from: { text: '报价调整', user: true }, to: { text: '三季度报价', user: true } });
    expect(textOf('archive_task')).toBe('归档了分支 三季度报价');
    expect(textOf('restore_task')).toBe('恢复了分支 三季度报价');
    expect(textOf('delete_task')).toBe('删除了分支 三季度报价');
  });

  it('设置配额写明版本数与存储配额各自的改前与改后，没有覆盖值读作部署默认值；详情不全时只写设置了配额（AC#2）', () => {
    expect(textOf('set_quota', undefined, 'deploy:run-7')).toBe(
      '设置了工作台的配额：版本数 部署默认值 → 60,000，存储配额 部署默认值 → 部署默认值'
    );
    expect(
      textOf('set_quota', { before: { versions: 500, storage: 1048576 }, after: { versions: 1000, storage: null } })
    ).toBe('设置了工作台的配额：版本数 500 → 1,000，存储配额 1.0 MiB → 部署默认值');
    expect(textOf('set_quota', {})).toBe('设置了工作台的配额');
    expect(textOf('add_member', undefined, 'deploy:run-7')).toBe('把 yi@example.test 加为成员，角色为 编辑者');
    expect(textOf('add_member', { userId: 'u-yi' })).toBe('把 yi@example.test 加为成员');
    expect(textOf('set_quota', { before: { versions: 'x', storage: null }, after: { versions: 1, storage: 1 } })).toBe(
      '设置了工作台的配额'
    );
  });

  it('接替带着变更请求时写明它改指到更新后的分支；覆盖了主干的更新逐处交给审计页，不进句子（AC#2）', () => {
    const result = {
      ...(samples['succeed']['result'] as Record<string, unknown>),
      prId: 'pr-1',
      overrides: 2,
      mismatches: 0,
      overridden: [
        { recordId: 'r-1', entity: 'AssetCategory', field: 'name', title: '办公', value: null },
        { recordId: 'r-2', entity: 'Asset', field: null, title: null, value: '笔记本' }
      ]
    };
    const details = { ...samples['succeed'], result, snapshot: { branch: '调价', request: '三季度调价' } };
    expect(textOf('succeed', details)).toBe('更新了分支 调价，变更请求 三季度调价 随之改指到更新后的这条分支');
    expect(auditOverrides(event('succeed', details))).toEqual({ places: result.overridden, total: 2, mismatches: 0 });
    // 步骤三之前写下的接替没有处数、不是接替：都没有留痕；只有处数（本故事收尾之前写下的）时没有逐处位置
    expect(auditOverrides(event('succeed'))).toBeNull();
    expect(auditOverrides(event('upload', details))).toBeNull();
    expect(auditOverrides(event('succeed', { ...details, result: { ...result, overridden: undefined } }))).toEqual({
      places: [],
      total: 2,
      mismatches: 0
    });
    // 形状不对的一处跳过，其余照列
    const broken = { ...details, result: { ...result, overridden: [{ recordId: 7 }, result.overridden[0]] } };
    expect(auditOverrides(event('succeed', broken))).toEqual({
      places: [result.overridden[0]],
      total: 2,
      mismatches: 0
    });
  });

  it('对象名称：先取事件里记下的名称，其次是当前已读到的名称，都没有时显示短标识', () => {
    expect(textOf('upload', { taskId: 'task-9', register: null })).toBe('向分支 task-9 推送了新版本');
    expect(textOf('upload', { taskId: 'task-9', register: null, snapshot: { branch: '当时的名字' } })).toBe(
      '向分支 当时的名字 推送了新版本'
    );
    expect(textOf('pr_state', { prId: 'pr-1', status: 'closed', snapshot: { request: '当时的标题' } })).toBe(
      '关闭了变更请求 当时的标题'
    );
    expect(textOf('merge', { prId: '018f2b9e-0000-7000-8000-0000000000aa' })).toBe('把变更请求 000000aa 合并到主干');
  });

  it('变更请求与审核：创建、送审、撤回送审、关闭、刷新合并预览、批准、退回修改（带理由）与撤销阻塞意见（写明谁的、理由）', () => {
    expect(textOf('pr')).toBe('创建了变更请求 三季度报价');
    expect(textOf('submit')).toBe('送审了变更请求 三季度报价');
    expect(textOf('pr_state')).toBe('送审了变更请求 三季度报价');
    expect(textOf('pr_state', { prId: 'pr-1', status: 'draft' })).toBe('撤回了变更请求 三季度报价 的送审');
    expect(textOf('pr_state', { prId: 'pr-1', status: 'closed' })).toBe('关闭了变更请求 三季度报价');
    expect(textOf('candidate')).toBe('刷新了变更请求 三季度报价 的合并预览');
    expect(textOf('review')).toBe('批准了变更请求 三季度报价');
    expect(textOf('review', { ...samples['review'], decision: 'request_changes', reason: '价格不对' })).toBe(
      '把变更请求 三季度报价 退回修改，理由：价格不对'
    );
    expect(textOf('review', { ...samples['review'], decision: 'request_changes', reason: '' })).toBe(
      '把变更请求 三季度报价 退回修改'
    );
    expect(textOf('dismiss')).toBe('撤销了 yi@example.test 在变更请求 三季度报价 上的阻塞意见，理由：已与作者核对');
  });

  it('进入主干：合并与一键合并到主干', () => {
    expect(textOf('merge')).toBe('把变更请求 三季度报价 合并到主干');
    expect(textOf('merge_branch')).toBe('一键把分支 三季度报价 合并到主干');
  });

  it('沿用批准的审计保留合并动作与原预览（ADMIN-US-264）', () => {
    const merge = samples['merge'];
    const result = {
      ...(merge['result'] as Record<string, unknown>),
      candidateId: 'preview-new',
      mergedBy: 'u-yi',
      approvalPreviews: [{ reviewId: 'review-1', originalCandidateId: 'preview-old', mergedCandidateId: 'preview-new' }]
    };
    const automatic = textOf('merge', { ...merge, result: { ...result, trigger: 'auto_merge' } });
    expect(automatic).toContain('按 yi@example.test 开启的设置自动合并');
    expect(automatic).toContain('沿用预览');
    const combined = textOf('merge', { ...merge, result: { ...result, trigger: 'approve_merge' } });
    expect(combined).toContain('批准并合并');
    expect(combined).toContain('沿用预览');
  });

  it('批准并合并与自动合并（ADMIN-US-263 步骤三）：合并读作批准并合并或按开启者的自动合并；开关、失效与随推送、撤回、关闭的关闭各一句', () => {
    const merge = samples['merge'];
    const mergeResult = merge['result'] as Record<string, unknown>;
    expect(
      textOf('merge', { ...merge, result: { ...mergeResult, mergedBy: 'u-admin', trigger: 'approve_merge' } })
    ).toBe('批准并合并了变更请求 三季度报价');
    expect(textOf('merge', { ...merge, result: { ...mergeResult, mergedBy: 'u-yi', trigger: 'auto_merge' } })).toBe(
      '批准到位，按 yi@example.test 开启的自动合并把变更请求 三季度报价 合并到主干'
    );
    expect(textOf('approve_merge')).toBe('批准并合并了变更请求 三季度报价');
    expect(textOf('auto_merge')).toBe('为变更请求 三季度报价 开启了通过后自动合并');
    const off = { prId: 'pr-1', enabled: false, expectedRevision: 3 };
    expect(textOf('auto_merge', { ...off, result: { prId: 'pr-1', enabled: false, by: 'u-admin' } })).toBe(
      '关闭了变更请求 三季度报价 的自动合并'
    );
    expect(textOf('auto_merge', { ...off, result: { prId: 'pr-1', enabled: false, by: 'u-yi' } })).toBe(
      '关闭了 yi@example.test 为变更请求 三季度报价 开启的自动合并'
    );
    const cleared = (reason: string) => ({ prId: 'pr-1', by: 'u-yi', reason });
    expect(
      textOf('upload', {
        taskId: 'task-1',
        expectedHead: 'c1',
        register: null,
        result: { autoMergeCleared: cleared('source-updated') }
      })
    ).toBe('向分支 三季度报价 推送了新版本，yi@example.test 开启的自动合并因来源有新版本而关闭');
    expect(
      textOf('pr_state', { prId: 'pr-1', status: 'draft', result: { autoMergeCleared: cleared('withdrawn') } })
    ).toBe('撤回了变更请求 三季度报价 的送审，yi@example.test 开启的自动合并随之关闭');
    expect(
      textOf('pr_state', { prId: 'pr-1', status: 'closed', result: { autoMergeCleared: cleared('closed') } })
    ).toBe('关闭了变更请求 三季度报价，yi@example.test 开启的自动合并随之关闭');
    const approval = { prId: 'pr-1', decision: 'approve' };
    expect(textOf('review', { ...approval, result: { autoMergeLapsed: cleared('permission') } })).toBe(
      '批准了变更请求 三季度报价，yi@example.test 开启的自动合并因开启者已没有合并权而失效'
    );
    expect(textOf('review', { ...approval, result: { autoMergeLapsed: cleared('source-updated') } })).toBe(
      '批准了变更请求 三季度报价，yi@example.test 开启的自动合并因来源有新版本而失效'
    );
  });

  it('讨论：只写谁在哪条讨论里发表、回复、编辑或删除了评论，不写正文；处理与重新打开各一句', () => {
    expect(textOf('thread')).toBe('在变更请求 三季度报价 里发表了评论');
    expect(textOf('thread', { ...samples['thread'], required: true })).toBe(
      '在变更请求 三季度报价 里发表了必须处理的意见'
    );
    expect(textOf('reply')).toBe('回复了一条讨论');
    expect(textOf('edit_comment')).toBe('删除了一条评论');
    expect(textOf('edit_comment', { threadId: 'th-1', commentId: 'cm-1', body: '改后的正文', deleted: false })).toBe(
      '编辑了一条评论'
    );
    expect(textOf('resolve_thread')).toBe('把一条讨论标为已处理');
    expect(textOf('resolve_thread', { threadId: 'th-1', resolved: false })).toBe('重新打开了一条讨论');
  });

  it('登记表里没有的事件原样呈现：「未登记的事件」加动作名，没有类别，不丢条目', () => {
    const unknown = describeAudit(event('rename_space', { name: '新名' }), context);
    expect(unknown).toMatchObject({ registered: false, category: null, text: '未登记的事件 rename_space' });
  });

  it('文案经词条表翻译：句子模板与类别名都是词条键，用户内容不经翻译；句子与改前改后之间的连接也经词条表（英文不留全角冒号）', () => {
    useTranslation((key, values) => `<${key.replace('collaboration.', '')}|${Object.values(values).join(',')}>`);
    expect(describeAudit(event('task'), context).text).toBe('<新建了分支 {v0}|报价调整>');
    const joined = '<{v0}：{v1}|<调整了 {v0} 的角色|yi@example.test>,<编辑者|> → <只读成员|>>';
    expect(describeAudit(event('member'), context).text).toBe(joined);
    expect(auditSentence(describeAudit(event('member'), context)).textContent).toBe(joined);
  });
});

describe('句子节点（ADMIN-US-259 AC#1、AC#10）', () => {
  it('用户录入的名称原样显示为文本、带 data-user-content，不当作标记解释；改前与改后在 audit-entry-change 里', () => {
    const node = auditSentence(
      describeAudit(
        event('rename_task', {
          taskId: 'task-1',
          name: '<b>新</b>',
          result: { before: { name: '<img src=x onerror=alert(1)>' }, after: { name: '<b>新</b>' } }
        }),
        context
      )
    );
    expect(node.querySelector('img, b')).toBeNull();
    expect(node.textContent).toBe('给分支改了名：<img src=x onerror=alert(1)> → <b>新</b>');
    const change = node.querySelector<HTMLElement>('[data-testid="audit-entry-change"]')!;
    expect([...change.querySelectorAll('[data-user-content]')].map(item => item.textContent)).toEqual([
      '<img src=x onerror=alert(1)>',
      '<b>新</b>'
    ]);
    const named = auditSentence(describeAudit(event('task', { id: 'task-1', name: '<i>名</i>' }), context));
    expect(named.querySelector('i')).toBeNull();
    expect(named.querySelector('[data-user-content]')?.textContent).toBe('<i>名</i>');
  });

  it('未登记的事件：动作名放在等宽的 code 里、标为数据（停用词走查跳过它）', () => {
    const node = auditSentence(describeAudit(event('task_transfer', {}), context));
    const raw = node.querySelector('code')!;
    expect(raw.textContent).toBe('task_transfer');
    expect(raw.dataset['userContent']).toBe('true');
    expect(node.textContent).toBe('未登记的事件 task_transfer');
  });
});

describe('对象标识（技术详情）', () => {
  it('列出事件详情与结果里的对象标识，去重，按出现顺序', () => {
    expect(auditObjects(event('merge'))).toEqual(['pr-1', 'cand-1', 'task-1']);
    expect(auditObjects(event('edit_comment'))).toEqual(['th-1', 'cm-1']);
    expect(auditObjects(event('member'))).toEqual(['u-yi']);
    expect(auditObjects(event('bootstrap'))).toEqual([]);
  });
});

describe('写入时的快照（ADMIN-US-259 步骤三，AC#1、AC#2、AC#9）', () => {
  const invitee = { invitee: 'j***@example.com', role: 'editor' };
  /** 服务端写下的快照：操作者的脱敏邮箱总在，其余按事件。 */
  const snapshotted = (action: string, snapshot: Record<string, unknown>, details = samples[action]) => ({
    ...details,
    snapshot: { actor: 'a***@example.test', ...snapshot }
  });

  it('邀请的创建、撤销与拒绝写明受邀人的脱敏邮箱与角色，接受写明以什么角色加入；受邀人是用户内容', () => {
    expect(textOf('invite', snapshotted('invite', invitee))).toBe('邀请了 j***@example.com，角色为 编辑者');
    expect(textOf('revoke_invite', snapshotted('revoke_invite', invitee))).toBe(
      '撤销了对 j***@example.com 的邀请，角色为 编辑者'
    );
    const declined = event(
      'decline_invite',
      snapshotted('decline_invite', { ...invitee, actor: 'j***@example.com' }),
      'u-j'
    );
    expect(describeAudit(declined, context).text).toBe('拒绝了邀请，角色为 编辑者');
    expect(auditActor(declined, context)).toEqual({ text: 'j***@example.com', state: 'invitee' });
    expect(
      textOf('accept_invite', snapshotted('accept_invite', { ...invitee, actor: 'y***@example.test' }), 'u-yi')
    ).toBe('接受邀请，以 编辑者 加入了工作台');
    const node = auditSentence(describeAudit(event('invite', snapshotted('invite', invitee)), context));
    expect([...node.querySelectorAll('[data-user-content]')].map(item => item.textContent)).toEqual([
      'j***@example.com'
    ]);
  });

  it('快照里没有受邀人或角色认不出时只写认得出的部分；升级前没有快照的照旧', () => {
    const unknownRole = { invitee: 'j***@example.com', role: 'owner' };
    expect(textOf('invite', snapshotted('invite', unknownRole, { ...samples['invite'], permissions: ['bogus'] }))).toBe(
      '邀请了 j***@example.com'
    );
    expect(textOf('revoke_invite', snapshotted('revoke_invite', unknownRole))).toBe('撤销了对 j***@example.com 的邀请');
    expect(textOf('decline_invite', snapshotted('decline_invite', { role: 'owner' }))).toBe('拒绝了邀请');
    expect(textOf('accept_invite', snapshotted('accept_invite', {}))).toBe('接受邀请，加入了工作台');
    expect(textOf('invite')).toBe('创建了邀请，角色为 编辑者');
    expect(textOf('revoke_invite')).toBe('撤销了一条邀请');
  });

  it('被调整、被移出的成员与阻塞意见被撤销的审核者已不在成员列表里时写写入时记下的脱敏邮箱；仍是有效成员的写当前邮箱；没有快照的写「已离开的成员」加短标识', () => {
    expect(
      textOf(
        'member',
        snapshotted('member', { member: 'g***@example.com' }, { userId: 'u-gone', permissions: [], active: false })
      )
    ).toBe('把 g***@example.com 移出了工作台');
    expect(
      textOf(
        'dismiss',
        snapshotted('dismiss', { reviewer: 'g***@example.com' }, { ...samples['dismiss'], reviewerId: 'u-gone' })
      )
    ).toBe('撤销了 g***@example.com 在变更请求 三季度报价 上的阻塞意见，理由：已与作者核对');
    expect(textOf('member', snapshotted('member', { member: 'y***@example.test' }))).toBe(
      '调整了 yi@example.test 的角色：编辑者 → 只读成员'
    );
    expect(textOf('member', { userId: 'u-gone', permissions: [], active: false })).toBe(
      '把 已离开的成员 u-gone 移出了工作台'
    );
    const removed = auditSentence(
      describeAudit(
        event(
          'member',
          snapshotted('member', { member: 'g***@example.com' }, { userId: 'u-gone', permissions: [], active: false })
        ),
        context
      )
    );
    expect(removed.querySelector('[data-user-content]')?.textContent).toBe('g***@example.com');
  });

  it('已离开的操作者显示写入时记下的脱敏邮箱并标为已离开；评论类条目的句子不含正文（详情里本来就没有）', () => {
    const merged = event('merge_branch', snapshotted('merge_branch', { actor: 'm***@example.test' }), 'u-left');
    expect(auditActor(merged, context)).toEqual({ text: 'm***@example.test', state: 'departed' });
    expect(
      textOf(
        'thread',
        snapshotted('thread', { request: '当时的标题' }, { id: 'th-1', prId: 'pr-9', required: false, mentions: [] })
      )
    ).toBe('在变更请求 当时的标题 里发表了评论');
  });

  it('评论类条目写明在哪条变更请求里（AC#9）：回复、删除与编辑评论、处理与重新打开讨论取写入时记下的变更请求标题，处理讨论另可按结果里的变更请求取当前标题；升级前两样都没有的只写做了什么', () => {
    const at = { request: '当时的标题' };
    expect(textOf('reply', snapshotted('reply', at))).toBe('在变更请求 当时的标题 里回复了一条讨论');
    expect(textOf('edit_comment', snapshotted('edit_comment', at))).toBe('在变更请求 当时的标题 里删除了一条评论');
    expect(
      textOf('edit_comment', snapshotted('edit_comment', at, { threadId: 'th-1', commentId: 'cm-1', deleted: false }))
    ).toBe('在变更请求 当时的标题 里编辑了一条评论');
    expect(textOf('resolve_thread', snapshotted('resolve_thread', at))).toBe(
      '把变更请求 当时的标题 里的一条讨论标为已处理'
    );
    expect(
      textOf('resolve_thread', { threadId: 'th-1', resolved: false, result: { threadId: 'th-1', prId: 'pr-1' } })
    ).toBe('在变更请求 三季度报价 里重新打开了一条讨论');
    // 变更请求标题是用户内容
    const node = auditSentence(
      describeAudit(event('reply', snapshotted('reply', { request: '<b>标题</b>' })), context)
    );
    expect(node.querySelector('[data-user-content]')?.textContent).toBe('<b>标题</b>');
    expect(node.querySelector('b')).toBeNull();
    // 升级前写下的回复与编辑没有快照、详情里也没有变更请求标识
    expect(textOf('reply')).toBe('回复了一条讨论');
    expect(textOf('edit_comment')).toBe('删除了一条评论');
  });
});

describe('事件徽章（审计页照 GitHub 对话时间线的圆形图标徽章）', () => {
  const badgeOf = (action: string, details?: Record<string, unknown>) => auditBadgeOf(event(action, details));

  it('徽章登记表的键与文案登记表相同：全集里的每一种事件都有徽章，图标都在图标表里，色调是五种之一', () => {
    expect(Object.keys(auditBadges).sort()).toEqual([...audited].sort());
    const tones = ['merged', 'success', 'danger', 'info', 'neutral'];
    for (const action of audited) {
      const badge = badgeOf(action);
      expect(tones, action).toContain(badge.tone);
      expect(() => icon(badge.icon), `${action} 的图标 ${badge.icon}`).not.toThrow();
    }
  });

  it('合并紫、批准绿、分支蓝、成员与讨论灰：按事件的类别取色', () => {
    for (const action of ['merge', 'approve_merge', 'merge_branch'])
      expect(badgeOf(action), action).toEqual({ icon: 'git-merge', tone: 'merged' });
    expect(badgeOf('review')).toEqual({ icon: 'check', tone: 'success' });
    for (const action of ['task', 'upload', 'fork', 'succeed', 'rename_task', 'archive_task', 'restore_task'])
      expect(badgeOf(action).tone, action).toBe('info');
    for (const action of ['bootstrap', 'set_quota', 'policy', 'schema', 'thread', 'reply', 'edit_comment'])
      expect(badgeOf(action).tone, action).toBe('neutral');
    for (const action of ['pr', 'submit'])
      expect(badgeOf(action), action).toEqual({ icon: 'git-pull-request', tone: 'success' });
    for (const action of ['revoke_invite', 'decline_invite', 'delete_task'])
      expect(badgeOf(action).tone, action).toBe('danger');
    for (const action of ['accept_invite', 'add_member'])
      expect(badgeOf(action), action).toEqual({ icon: 'user-plus', tone: 'success' });
  });

  it('随事件内容变化的徽章：审核结论、变更请求状态、角色调整、移交答复与处理讨论', () => {
    expect(badgeOf('review', { ...samples['review'], decision: 'request_changes', reason: '价格不对' })).toEqual({
      icon: 'file-diff',
      tone: 'danger'
    });
    expect(badgeOf('pr_state', { prId: 'pr-1', status: 'review' })).toEqual({
      icon: 'git-pull-request',
      tone: 'success'
    });
    expect(badgeOf('pr_state', { prId: 'pr-1', status: 'draft' })).toEqual({ icon: 'undo-2', tone: 'danger' });
    expect(badgeOf('pr_state', { prId: 'pr-1', status: 'closed' })).toEqual({
      icon: 'git-pull-request-closed',
      tone: 'danger'
    });
    expect(badgeOf('pr_state', { prId: 'pr-1', status: 'merged' }).tone).toBe('neutral');
    // 角色调整：改角色灰、移出红、重新启用绿
    expect(badgeOf('member')).toEqual({ icon: 'key-round', tone: 'neutral' });
    expect(badgeOf('member', { userId: 'u-yi', permissions: [], active: false })).toEqual({
      icon: 'user-minus',
      tone: 'danger'
    });
    expect(
      badgeOf('member', {
        userId: 'u-yi',
        permissions: rolePresets.viewer,
        active: true,
        result: { previousActive: false }
      })
    ).toEqual({ icon: 'user-plus', tone: 'success' });
    // 移交答复：接收蓝、拒绝红
    expect(badgeOf('answer_transfer')).toEqual({ icon: 'arrow-right-left', tone: 'info' });
    expect(badgeOf('answer_transfer', { taskId: 'task-1', accept: false })).toEqual({ icon: 'x', tone: 'danger' });
    // 处理讨论：标为已处理是勾，重新打开是气泡
    expect(badgeOf('resolve_thread')).toEqual({ icon: 'check', tone: 'neutral' });
    expect(badgeOf('resolve_thread', { threadId: 'th-1', resolved: false })).toEqual({
      icon: 'message-square',
      tone: 'neutral'
    });
  });

  it('登记表里没有的动作（未登记的事件）是灰色的信息图标，不丢条目', () => {
    expect(badgeOf('transfer_branch')).toEqual({ icon: 'info', tone: 'neutral' });
    expect(badgeOf('hasOwnProperty')).toEqual({ icon: 'info', tone: 'neutral' });
  });
});
