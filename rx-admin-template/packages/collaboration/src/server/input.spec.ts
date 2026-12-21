import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError } from '../model.js';
import { diffAssets } from '../schema.testing.js';
import { commandTypes, parseCommand, parseLiftedCommand, systemAuditActions, unauditedCommands } from './input.js';
import { liftedCommandTypes } from './team-errors.js';

/** 按命令类型选解析器：上移命令的字段规则在 `parseLiftedCommand()`，Admin 专属命令在 `parseCommand()`。 */
function parseAny(value: unknown) {
  const type = (value as { type?: unknown } | null)?.type;
  return (liftedCommandTypes as readonly unknown[]).includes(type) ? parseLiftedCommand(value) : parseCommand(value);
}

/** 解析并返回错误码；解析通过时返回 `none`。 */
function codeOf(value: unknown): string {
  try {
    parseAny(value);
  } catch (error) {
    return error instanceof CollaborationError ? error.code : 'unexpected';
  }
  return 'none';
}

const thread = {
  type: 'thread',
  operationId: 'op',
  id: 'thread',
  prId: 'pr',
  candidateId: null,
  recordId: null,
  field: null,
  body: 'Looks good',
  required: false,
  mentions: []
};
const pr = {
  type: 'pr',
  operationId: 'op',
  id: 'pr',
  taskId: 'task',
  title: 'Title',
  description: '',
  target: 'shared'
};

describe('命令文本字段', () => {
  it('拒绝 U+0000 与孤立代理项：jsonb 存不下它们，收下了要到写库时才以内部错误失败', () => {
    for (const body of ['before\u0000after', 'lone \ud800 high', 'lone \udfff low', '\udc00\ud800'])
      expect(codeOf({ ...thread, body }), JSON.stringify(body)).toBe('invalid');
    for (const [label, command] of [
      ['PR 描述', { ...pr, description: 'x\u0000' }],
      ['变更请求标题', { ...pr, title: 'x\ud800' }],
      ['任务名', { type: 'task', operationId: 'op', id: 'task', name: 'x\u0000', expectedHead: 'root' }]
    ] as const)
      expect(codeOf(command), label).toBe('invalid');
  });
  it('成对的代理项（emoji 等）与普通多语言文本照常接受', () => {
    for (const body of ['好 👍', '𝔘𝔫𝔦𝔠𝔬𝔡𝔢', 'line\nbreak\ttab', 'x'.repeat(10000)])
      expect(codeOf({ ...thread, body }), body.slice(0, 20)).toBe('none');
    expect(codeOf({ ...thread, body: 'x'.repeat(10001) })).toBe('invalid');
  });
  it('PR 标题让出合并提交消息的前缀「Merge 」：合并后的提交消息不超过提交消息的 10000 字符上限', () => {
    const limit = 10000 - 'Merge '.length;
    expect(codeOf({ ...pr, title: 'x'.repeat(limit) })).toBe('none');
    expect(codeOf({ ...pr, title: 'x'.repeat(limit + 1) })).toBe('invalid');
    expect(codeOf({ ...pr, title: '   ' })).toBe('invalid');
  });
});

describe('Admin 命令入口只收 16 种 Admin 专属命令（ADMIN-US-290 阶段 E2）', () => {
  const adminTypes = commandTypes.filter(type => !(liftedCommandTypes as readonly string[]).includes(type));

  it('13 种上移命令改经平台的命令入口：命令入口的解析按「操作不受支持」拒绝，字段再齐全也一样', () => {
    expect(liftedCommandTypes).toHaveLength(13);
    expect(adminTypes).toHaveLength(16);
    for (const type of liftedCommandTypes) {
      expect(() => parseCommand({ type, operationId: 'op' }), type).toThrow('操作不受支持');
      expect(codeOf({ type, operationId: 'op' }), type).toBe('invalid');
    }
    expect(() => parseCommand({ ...pr, type: 'pr' })).toThrow('操作不受支持');
    expect(() => parseCommand({ type: 'schema', operationId: 'op', schema: {}, expectedVersion: 1 })).toThrow(
      '操作不受支持'
    );
  });

  it('上移命令的解析器只认 13 种上移命令：Admin 专属命令按「操作不受支持」拒绝', () => {
    expect(parseLiftedCommand(pr)).toEqual(pr);
    for (const type of adminTypes)
      expect(() => parseLiftedCommand({ type, operationId: 'op' }), type).toThrow('操作不受支持');
  });

  it('Admin 专属命令照常解析', () => {
    expect(parseCommand(thread)).toEqual(thread);
  });
});

describe('成员与邀请动作不经命令入口（ADMIN-US-290 阶段 M）', () => {
  const actions = {
    invite: {
      id: 'invite',
      email: 'a@example.test',
      permissions: ['read'],
      tokenHash: 'token',
      expiresAt: 1,
      expectedVersion: 0
    },
    revoke_invite: { id: 'invite', expectedVersion: 1 },
    accept_invite: { id: 'invite', tokenHash: 'plain-token' },
    decline_invite: { id: 'invite', tokenHash: 'plain-token' },
    member: { userId: 'user', permissions: ['read'], active: true, expectedGeneration: 1 },
    leave: {}
  };
  it('六种动作改由客户端直接调用平台的 rx_team_* RPC：命令入口按不受支持的操作以 invalid 拒绝，字段齐全也一样', () => {
    for (const [type, fields] of Object.entries(actions)) {
      expect(codeOf({ type, operationId: 'op', ...fields }), type).toBe('invalid');
      expect(() => parseCommand({ type, operationId: 'op', ...fields }), type).toThrow('操作不受支持');
    }
  });
  it('命令清单里没有这六种，只剩引擎执行的 29 种', () => {
    for (const type of Object.keys(actions)) expect(commandTypes as readonly string[], type).not.toContain(type);
    expect(commandTypes).toHaveLength(29);
  });
});

describe('冲突选择的取值', () => {
  const candidate = (value: unknown) => ({
    type: 'candidate',
    operationId: 'op',
    prId: 'pr',
    expectedRevision: 1,
    resolutions: [{ key: 'asset/name', choice: 'custom', value }]
  });
  it('字段值与整条记录里的文本同样不能含 U+0000 或孤立代理项，嵌套过深的取值直接拒绝', () => {
    for (const value of [
      'x\u0000',
      'x\ud800',
      { entity: 'Asset', fields: { name: 'x\udfff' } },
      { entity: 'Asset', fields: { ['bad\u0000key']: 'x' } },
      [[[['too deep']]]]
    ])
      expect(codeOf(candidate(value)), JSON.stringify(value)).toBe('invalid');
  });
  it('取值有长度上限（同命令文本的 10000 个字符，也是字段内容的上限）：文本按字符数算，整条记录按序列化后的长度算，超限拒绝；恰在上限上的照常接受', () => {
    const limit = 10000;
    expect(codeOf(candidate('x'.repeat(limit)))).toBe('none');
    expect(codeOf(candidate('x'.repeat(limit + 1)))).toBe('invalid');
    // 文本里要转义的字符（引号、换行）不多算：字段内容的上限按字符数
    expect(codeOf(candidate('"\n'.repeat(limit / 2)))).toBe('none');
    // 整条记录：序列化后恰好 limit 个字符的接受，多一个字符的拒绝
    const row = (size: number) => ({ entity: 'Asset', fields: { name: 'x'.repeat(size) } });
    const overhead = JSON.stringify(row(0)).length;
    expect(JSON.stringify(row(limit - overhead)).length).toBe(limit);
    expect(codeOf(candidate(row(limit - overhead)))).toBe('none');
    expect(codeOf(candidate(row(limit - overhead + 1)))).toBe('invalid');
    // 多个字段加起来超限同样拒绝：不是每个字段各自不超限就行
    const wide = { entity: 'Asset', fields: { first: 'x'.repeat(6000), second: 'y'.repeat(6000) } };
    expect(codeOf(candidate(wide))).toBe('invalid');
    // 字段名与嵌套的数组也算在序列化长度里
    expect(codeOf(candidate({ entity: 'Asset', fields: { name: ['x'.repeat(limit)] } }))).toBe('invalid');
  });
  it('标量、整条记录与不带取值的选择照常接受', () => {
    for (const value of ['名称 👍', 120, true, null, { entity: 'Asset', fields: { name: 'Laptop', purchasePrice: 1 } }])
      expect(codeOf(candidate(value)), JSON.stringify(value)).toBe('none');
    expect(
      codeOf({
        type: 'candidate',
        operationId: 'op',
        prId: 'pr',
        expectedRevision: 1,
        resolutions: [{ key: 'asset/name', choice: 'source' }]
      })
    ).toBe('none');
  });
});

describe('接替登记与首次登记声明原起点的字段（ADMIN-US-256）', () => {
  const succeed = {
    type: 'succeed',
    operationId: 'op',
    id: 'next',
    taskId: 'branch',
    expectedHead: 'head',
    base: 'main',
    commits: []
  };
  /** 线上格式的一个版本（日期是字符串，与浏览器经 HTTP 发来的一样）。 */
  const wire = JSON.parse(
    JSON.stringify(
      taskCommit({
        id: 'local-1',
        parent: 'main',
        authorId: 'owner',
        message: 'local-1',
        changes: diffAssets({}, { category: { entity: 'AssetCategory', fields: { name: '调价' } } })
      })
    )
  ) as unknown;
  const upload = (register: unknown) => ({
    type: 'upload',
    operationId: 'op',
    taskId: 'branch',
    expectedHead: 'main',
    commits: [wire],
    register
  });

  it('接替登记只收新分支、被接替分支、预期头、新起点与版本链；版本链可以为空（重放结果与最新主干相同）', () => {
    expect(codeOf(succeed)).toBe('none');
    expect(parseAny(succeed)).toEqual(succeed);
    for (const key of ['id', 'taskId', 'expectedHead', 'base', 'commits'] as const) {
      const missing = Object.fromEntries(Object.entries(succeed).filter(([name]) => name !== key));
      expect(codeOf(missing), key).toBe('invalid');
    }
    for (const bad of [null, '', 'a/b', '__proto__'])
      expect(codeOf({ ...succeed, base: bad }), JSON.stringify(bad)).toBe('invalid');
    expect(codeOf({ ...succeed, commits: null })).toBe('invalid');
    expect(codeOf({ ...succeed, commits: [wire] })).toBe('none');
    expect(codeOf({ ...succeed, commits: [{ ...(wire as object), extra: 1 }] })).toBe('invalid');
  });

  it('接替登记带原起点声明即被拒：已登记分支的原起点由服务端从被接替的分支带过去（契约 C09）', () => {
    expect(codeOf({ ...succeed, originBase: 'main' })).toBe('invalid');
    expect(codeOf({ ...succeed, name: '改名' })).toBe('invalid');
  });

  it('首次登记可声明原起点：标识或 null；不声明时补成 null，两种写法解析结果相同；其余多出的字段照旧拒绝', () => {
    const declared = parseAny(upload({ name: '调价', base: 'main', originBase: 'older' }));
    expect(declared).toMatchObject({ register: { name: '调价', base: 'main', originBase: 'older' } });
    const absent = parseAny(upload({ name: '调价', base: 'main' }));
    const explicit = parseAny(upload({ name: '调价', base: 'main', originBase: null }));
    expect(absent).toEqual(explicit);
    expect(absent).toMatchObject({ register: { name: '调价', base: 'main', originBase: null } });
    expect(parseAny(upload(null))).toMatchObject({ register: null });
    for (const bad of ['', 'a/b', 1, {}])
      expect(codeOf(upload({ name: '调价', base: 'main', originBase: bad })), JSON.stringify(bad)).toBe('invalid');
    expect(codeOf(upload({ name: '调价', base: 'main', originBase: null, extra: 1 }))).toBe('invalid');
  });
});

describe('审核命令不带阶段标识（ADMIN-US-263 AC#4，C05 修订第 ② 项）', () => {
  const review = {
    type: 'review',
    operationId: 'op',
    prId: 'pr',
    candidateId: 'cand',
    expectedSource: 'head',
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  };

  it('批准与退回修改只收变更请求、合并预览、来源版本、结论、理由与修订号；带阶段标识的请求按多余字段以 invalid 拒绝', () => {
    expect(parseAny(review)).toEqual(review);
    expect(codeOf({ ...review, decision: 'request_changes', candidateId: null, reason: '再核对' })).toBe('none');
    for (const stageId of ['review', 'second', '']) expect(codeOf({ ...review, stageId }), stageId).toBe('invalid');
    expect(codeOf({ ...review, decision: 'request_changes', stageId: 'review' })).toBe('invalid');
  });
});

describe('分支的改名、归档、恢复与删除（ADMIN-US-253 步骤二）', () => {
  const rename = { type: 'rename_task', operationId: 'op', taskId: 'task', name: '调价（二）', expectedRevision: 0 };
  const others = ['archive_task', 'restore_task', 'delete_task'].map(type => ({
    type,
    operationId: 'op',
    taskId: 'task',
    expectedRevision: 3
  }));

  it('改名只收分支标识、名称与预期的状态修订号，名称的校验同新建分支：去掉首尾空白后非空、不超过 10000 个字符', () => {
    expect(parseAny(rename)).toEqual(rename);
    expect(codeOf({ ...rename, name: '  前后有空白也照收，由引擎去掉  ' })).toBe('none');
    expect(codeOf({ ...rename, name: 'x'.repeat(10000) })).toBe('none');
    for (const name of ['', '   ', '\n\t', 'x'.repeat(10001), 'a\u0000b', 7, null])
      expect(codeOf({ ...rename, name }), JSON.stringify(name)).toBe('invalid');
  });

  it('归档、恢复与删除只收分支标识与预期的状态修订号', () => {
    for (const command of others) expect(parseAny(command), command.type).toEqual(command);
  });

  it('缺字段、多字段、标识不合规与修订号不是非负整数的请求都拒绝', () => {
    for (const command of [rename, ...others]) {
      for (const key of ['taskId', 'expectedRevision'])
        expect(codeOf(Object.fromEntries(Object.entries(command).filter(([name]) => name !== key))), key).toBe(
          'invalid'
        );
      for (const bad of ['', 'a/b', '__proto__', null])
        expect(codeOf({ ...command, taskId: bad }), `${command.type} ${String(bad)}`).toBe('invalid');
      for (const bad of [-1, 1.5, '1', null])
        expect(codeOf({ ...command, expectedRevision: bad }), `${command.type} ${String(bad)}`).toBe('invalid');
      expect(codeOf({ ...command, ownerId: 'someone' }), command.type).toBe('invalid');
      expect(codeOf({ ...command, archivedAt: 1 }), command.type).toBe('invalid');
    }
    for (const command of others) expect(codeOf({ ...command, name: '名称' }), command.type).toBe('invalid');
    expect(codeOf(Object.fromEntries(Object.entries(rename).filter(([name]) => name !== 'name')))).toBe('invalid');
  });
});

describe('审计事件的全集清单（ADMIN-US-259 步骤一）', () => {
  it('命令类型清单就是解析器认得的全部命令，冻结、不重复；清单之外的类型解析即拒绝', () => {
    expect(Object.isFrozen(commandTypes)).toBe(true);
    expect(new Set(commandTypes).size).toBe(commandTypes.length);
    expect(commandTypes).toEqual(
      expect.arrayContaining([
        'policy',
        'succeed',
        'rename_task',
        'archive_task',
        'restore_task',
        'delete_task',
        'submit',
        'merge_branch',
        'subscribe',
        'read_notice',
        'merge'
      ])
    );
    // 每一种都过得了「操作受支持」这一关：缺字段时以「请求字段不合法」拒绝，而不是「操作不受支持」
    for (const type of commandTypes)
      expect(() => parseAny({ type, operationId: 'op', unexpected: true }), type).toThrow('请求字段不合法');
    expect(() => parseCommand({ type: 'bootstrap', operationId: 'op' })).toThrow('操作不受支持');
    expect(() => parseLiftedCommand({ type: 'bootstrap', operationId: 'op' })).toThrow('操作不受支持');
  });

  it('不写审计的命令只有订阅与标记通知已读，都在命令清单里；不经命令产生的审计动作只有初始化，不在命令清单里', () => {
    expect(unauditedCommands).toEqual(['subscribe', 'read_notice']);
    expect(Object.isFrozen(unauditedCommands)).toBe(true);
    expect(unauditedCommands.every(type => commandTypes.includes(type))).toBe(true);
    expect(systemAuditActions).toEqual(['bootstrap', 'set_quota']);
    expect(Object.isFrozen(systemAuditActions)).toBe(true);
    expect(systemAuditActions.some(action => (commandTypes as readonly string[]).includes(action))).toBe(false);
  });
});
