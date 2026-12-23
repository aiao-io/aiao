import { describe, expect, it } from 'vitest';
import { memberActions } from '../model.js';
import { teamCommandTypes } from '../team-commands/families.js';
import {
  auditFields,
  auditNeverCollected,
  maskEmail,
  memberAuditFields,
  pickAudit,
  unauditedCommandTypes,
  type AuditPick
} from './audit-details.js';
import { commandTypes, unauditedCommands } from './input.js';

/** 白名单里每一层出现的键（含下一层的）。 */
function keysOf(pick: AuditPick): string[] {
  return pick.flatMap(item => (typeof item === 'string' ? [item] : [item[0], ...keysOf(item[1])]));
}

describe('脱敏邮箱（ADMIN-US-259）', () => {
  it('保留本地部分的第一个字符，其余换成 ***，域名保留；大小写一律记成小写', () => {
    expect(maskEmail('jane@example.com')).toBe('j***@example.com');
    expect(maskEmail('Jane.Doe@Example.COM')).toBe('j***@example.com');
  });

  it('本地部分只有一个字符时同样补 ***，看不出原来有几个字符；本地部分含 @ 时按最后一个 @ 切分；首字符是多字节字符时整字保留', () => {
    expect(maskEmail('j@example.com')).toBe('j***@example.com');
    expect(maskEmail('"a@b"@example.com')).toBe('"***@example.com');
    expect(maskEmail('张三@example.com')).toBe('张***@example.com');
    expect(maskEmail('😀x@example.com')).toBe('😀***@example.com');
  });

  it('不能还原：首字母与域名相同的不同邮箱记成同一个脱敏形式，脱敏形式里没有本地部分的其余字符', () => {
    expect(maskEmail('jane@example.com')).toBe(maskEmail('john.smith@example.com'));
    expect(maskEmail('jane@example.com')).not.toContain('ane');
  });

  it('不是邮箱（没有 @、本地部分或域名为空）按内部错误抛出，不另找写法', () => {
    for (const value of ['not-an-email', '@example.com', 'jane@', ''])
      expect(() => maskEmail(value), value).toThrow(/email/);
  });
});

describe('审计详情的白名单（ADMIN-US-259）', () => {
  it('每一种写审计的命令都有白名单：键恰好是命令类型减不写审计的命令，不写审计的命令与 input.ts 的清单相同', () => {
    expect([...unauditedCommandTypes]).toEqual([...unauditedCommands]);
    expect(Object.keys(auditFields).sort()).toEqual(
      [...commandTypes.filter(type => !unauditedCommands.includes(type)), ...teamCommandTypes].sort()
    );
  });

  it('白名单的任何一层都没有评论正文、说明、令牌摘要、邮箱、版本内容、数据模式清单与冲突选择', () => {
    expect([...auditNeverCollected]).toEqual([
      'body',
      'description',
      'tokenHash',
      'email',
      'commits',
      'schema',
      'resolutions'
    ]);
    for (const [type, spec] of [...Object.entries(auditFields), ...Object.entries(memberAuditFields)]) {
      const keys = [...keysOf(spec.command), ...keysOf(spec.result)];
      const leaked = keys.filter(key => (auditNeverCollected as readonly string[]).includes(key));
      expect(leaked, type).toEqual([]);
    }
  });

  it('成员与邀请动作的白名单（ADMIN-US-290 阶段 M，平台成员表与邀请表上的触发器照它写）：六种动作各一份，不在引擎命令的白名单里', () => {
    expect(Object.keys(memberAuditFields)).toEqual([...memberActions]);
    expect(Object.isFrozen(memberAuditFields)).toBe(true);
    for (const action of memberActions) expect(Object.keys(auditFields), action).not.toContain(action);
    expect(memberAuditFields.invite).toEqual({
      command: ['id', 'permissions', 'expiresAt', 'expectedVersion'],
      result: ['invitationId', 'version']
    });
    expect(memberAuditFields.leave).toEqual({
      command: [],
      result: ['userId', 'generation', 'previousPermissions', 'branches', 'requests']
    });
  });

  it('评论类事件只收讨论、评论与变更请求的标识、是否删除、是否必须处理与被提及人', () => {
    expect(keysOf(auditFields.thread.command)).toEqual(['id', 'prId', 'required', 'mentions']);
    expect(keysOf(auditFields.reply.command)).toEqual(['threadId', 'mentions']);
    expect(keysOf(auditFields.edit_comment.command)).toEqual(['threadId', 'commentId', 'deleted']);
  });

  it('按白名单取：没列的键不收；列了下一层的对象按下一层取，数组逐项按下一层取；空值原样；没有的键不补', () => {
    const pick: AuditPick = [
      'id',
      ['register', ['name']],
      ['stages', ['id', 'reviewers']],
      ['preview', ['prId']],
      'gone'
    ];
    expect(
      pickAudit(
        {
          id: 'x',
          secret: 'dropped',
          register: { name: 'Branch', body: 'dropped' },
          stages: [
            { id: 's1', reviewers: ['u1'], note: 'dropped' },
            { id: 's2', reviewers: [] }
          ],
          preview: null
        },
        pick,
        'test'
      )
    ).toEqual({
      id: 'x',
      register: { name: 'Branch' },
      stages: [
        { id: 's1', reviewers: ['u1'] },
        { id: 's2', reviewers: [] }
      ],
      preview: null
    });
  });

  it('没列下一层的键只收原始值与原始值的数组：取到对象、含对象的数组，或列了下一层却取到原始值，都说明白名单写错了，按内部错误抛出，不整块收录', () => {
    expect(() => pickAudit({ result: { nested: { email: 'a@b.c' } } }, ['result'], 'test')).toThrow(/test\.result/);
    expect(() => pickAudit({ list: [{ body: 'x' }] }, ['list'], 'test')).toThrow(/test\.list/);
    expect(() => pickAudit({ register: 'text' }, [['register', ['name']]], 'test')).toThrow(/test\.register/);
    expect(() => pickAudit({ stages: ['s1'] }, [['stages', ['id']]], 'test')).toThrow(/test\.stages\[0\]/);
  });
});
