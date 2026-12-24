import { TeamCommandError } from '@aiao/rx-plugin-team';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collaborationEnglish } from '../messages.js';
import { CollaborationError } from '../model.js';
import { memberDetailMessage, memberError, memberRetryable, memberWireError } from './member-errors.js';

/**
 * 平台成员与邀请命令的错误换成协作错误（ADMIN-US-290 阶段 M，构建计划 M11、T11）：平台的错误码保留（`conflict` 换成 `stale`），说明换成
 * 词条；没有收到响应与网关的 5xx 是结果不确定的 `unavailable`；确定回滚的 SQLSTATE 同样是 `unavailable`；其余一律是确定失败的 `failed`，
 * 不当成「可能已生效」去核对。
 */
const failure = (code: TeamCommandError['code'], detail: string, status: number, sqlState: string) =>
  new TeamCommandError(code, detail, status, sqlState);
const mapped = (error: unknown) => {
  const result = memberError(error);
  return { code: result.code, message: result.message };
};

/** 平台参考 SQL 与 Admin 的成员触发器迁移的位置。 */
const teamSql = (file: string) =>
  readFileSync(
    path.join(path.dirname(createRequire(import.meta.url).resolve('@aiao/rx-plugin-team/package.json')), 'sql', file),
    'utf8'
  );
const adminEvents = readFileSync(
  new URL('../../../../rx-admin-template/supabase/migrations/202612190290_team_member_events.sql', import.meta.url),
  'utf8'
);
/** 一段 SQL 里 `name` 这个函数的函数体（从 CREATE 到第一个 `$$;`）。 */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  if (start < 0) throw new Error(`Function ${name} not found`);
  return sql.slice(start, sql.indexOf('$$;', start));
}
/** 一段 SQL 里写出的全部说明（`DETAIL = '…'` 的字面部分，拼接的动态尾巴不算）。 */
const detailsOf = (sql: string) => [...sql.matchAll(/DETAIL = '([^']*)'/g)].map(match => match[1]);

describe('平台的说明换成词条（M11）', () => {
  it('六个成员与邀请命令、邀请权限组合的触发器与 Admin 的三条补充规则能报出的每一条说明都有词条，词条在英文目录里', () => {
    const invitations = teamSql('03-invitations.sql');
    const members = teamSql('04-members.sql');
    const reachable = [
      ...[
        'public.rx_team_invite',
        'public.rx_team_invitation_revoke',
        'public.rx_team_invitation_accept',
        'public.rx_team_invitation_decline'
      ].flatMap(name => detailsOf(functionBody(invitations, name))),
      ...['public.rx_team_set_permissions', 'public.rx_team_leave', 'rx_team.invitation_permissions_allowed'].flatMap(
        name => detailsOf(functionBody(members, name))
      ),
      // 加成员的函数只有迁移所有者能执行（bootstrap.ts --add-member），它的说明到不了界面
      ...detailsOf(adminEvents.replace(functionBody(adminEvents, 'admin_private.add_member'), ''))
    ];
    expect(reachable.length).toBeGreaterThan(20);
    const missing = reachable.filter(detail => memberDetailMessage(detail) === undefined);
    expect(missing).toEqual([]);
    for (const detail of reachable) expect(collaborationEnglish).toHaveProperty([memberDetailMessage(detail)!]);
  });

  it('宿主应用不放行的账号：写明此账号不能使用管理后台', () => {
    expect(mapped(failure('forbidden', 'the host application does not admit this account', 403, '42501'))).toEqual({
      code: 'forbidden',
      message: '此账号不能使用管理后台'
    });
  });

  it('带动态尾巴的说明按前缀认：邀请的权限组合、最后一名管理员不能退出、团队至少留一名管理员', () => {
    expect(memberDetailMessage('the invitation must grant one of the allowed permission sets: [["read"]]')).toBe(
      '邀请只能授予五个预设角色之一'
    );
    expect(memberDetailMessage('the last member holding read, edit, comment, review, merge, manage cannot leave')).toBe(
      '退出之后工作台里不再有管理员（六项权限俱全）：先指定一名成员接任管理员'
    );
    expect(memberDetailMessage('the team needs at least one member holding read, manage')).toBe(
      '工作台里至少要保留一名管理员（六项权限俱全）'
    );
    expect(memberDetailMessage('something the platform never said')).toBeUndefined();
  });
});

describe('平台错误换成协作错误（M11）', () => {
  it('平台已知的错误码保留，说明换成词条：已失效、已过期、已拒绝、无权、已是成员、状态不允许、不存在、参数不合规', () => {
    expect(mapped(failure('voided', 'the invitation is no longer valid', 400, 'P0001'))).toEqual({
      code: 'voided',
      message: '邀请已失效，请管理员重新邀请'
    });
    expect(mapped(failure('expired', 'the invitation has expired', 400, 'P0001'))).toEqual({
      code: 'expired',
      message: '邀请已过期，请管理员重发邀请'
    });
    expect(mapped(failure('declined', 'the invitation was declined', 400, 'P0001'))).toEqual({
      code: 'declined',
      message: '邀请已被拒绝，如需加入请管理员重发邀请'
    });
    expect(mapped(failure('forbidden', 'cannot grant a permission you do not hold', 403, '42501'))).toEqual({
      code: 'forbidden',
      message: '不能授予自己没有的权限'
    });
    expect(mapped(failure('exists', 'the invitee is already a member', 409, '23505'))).toEqual({
      code: 'exists',
      message: '对方已是工作台成员，要改角色请在「成员与权限」页调整'
    });
    expect(
      mapped(
        failure(
          'state',
          'the team needs at least one member holding read, edit, comment, review, merge, manage',
          400,
          '22023'
        )
      )
    ).toEqual({ code: 'state', message: '工作台里至少要保留一名管理员（六项权限俱全）' });
    expect(mapped(failure('not_found', 'no such member', 404, 'P0002'))).toEqual({
      code: 'not_found',
      message: '成员不存在'
    });
    expect(mapped(failure('invalid', 'the email address is malformed', 400, '22023'))).toEqual({
      code: 'invalid',
      message: '邮箱格式无效'
    });
  });

  it('版本或代次已过期（conflict）换成 stale：与命令入口的「版本已变化」同一个错误码与说法', () => {
    expect(mapped(failure('conflict', 'the member changed since it was read', 400, 'P0001'))).toEqual({
      code: 'stale',
      message: '版本已变化，请刷新后重试'
    });
    expect(mapped(failure('conflict', 'the invitation changed since it was read', 400, 'P0001'))).toEqual({
      code: 'stale',
      message: '版本已变化，请刷新后重试'
    });
  });

  it('函数没有执行权（permission denied for function，42501）是确定失败的 failed，不是结果不确定；技术详情里留着 SQLSTATE 与原文', () => {
    // 以登录用户（authenticated）调用时 PostgREST 对 42501 回 403；401 是会话失效（见下一例）
    const error = memberError(failure('unknown', 'permission denied for function rx_team_invite', 403, '42501'));
    expect(error).toBeInstanceOf(CollaborationError);
    expect(error.code).toBe('failed');
    expect(['uncertain', 'unavailable', 'internal', 'network']).not.toContain(error.code);
    expect(error.message).toBe('操作没有完成：服务端拒绝了这次请求，原因不明，请联系管理员');
    expect(error.details).toEqual({
      status: 403,
      sqlState: '42501',
      detail: 'permission denied for function rx_team_invite'
    });
    expect(memberRetryable(failure('unknown', 'permission denied for function rx_team_invite', 403, '42501'))).toBe(
      false
    );
  });

  it('会话失效（HTTP 401，或 PostgREST 的 JWT 错误 PGRST301、PGRST302、PGRST303）是 unauthenticated，与读取来源同一句，不叫人联系管理员', () => {
    const expired = { code: 'unauthenticated', message: '会话已失效，请重新登录' };
    // 会话在别处被注销：supabase-js 退回匿名密钥，访客没有执行权，PostgREST 回 401 与 42501
    expect(mapped(failure('unknown', 'permission denied for function rx_team_invite', 401, '42501'))).toEqual(expired);
    for (const sqlState of ['PGRST301', 'PGRST302', 'PGRST303']) {
      expect(mapped(failure('unknown', 'JWT expired', 401, sqlState)), sqlState).toEqual(expired);
      expect(mapped(failure('unknown', 'JWT expired', 400, sqlState)), `${sqlState} at 400`).toEqual(expired);
    }
    expect(memberRetryable(failure('unknown', 'JWT expired', 401, 'PGRST303'))).toBe(false);
    expect(memberWireError(failure('unknown', 'JWT expired', 401, 'PGRST303'))).toEqual({
      status: 401,
      error: 'unauthenticated',
      message: '会话已失效，请重新登录'
    });
  });

  it('函数不存在（42883）、不认识的 P0001 与平台已知错误码配上没见过的说明，同样是确定失败的 failed', () => {
    expect(mapped(failure('unknown', 'function public.rx_team_invite(...) does not exist', 404, '42883')).code).toBe(
      'failed'
    );
    expect(mapped(failure('unknown', 'boom', 400, 'P0001')).code).toBe('failed');
    expect(mapped(failure('forbidden', 'a reason the platform added later', 403, '42501')).code).toBe('failed');
  });

  it('没有收到响应（status 0）与网关的 5xx（没有 SQLSTATE）是结果不确定的 unavailable：503、504 与 0 自动重试，502 不重试', () => {
    for (const status of [0, 502, 503, 504])
      expect(mapped(failure('unknown', 'Failed to fetch', status, '')), String(status)).toEqual({
        code: 'unavailable',
        message: '服务暂时不可用，请稍后按原请求重试'
      });
    expect([0, 502, 503, 504].map(status => memberRetryable(failure('unknown', '', status, '')))).toEqual([
      true,
      false,
      true,
      true
    ]);
  });

  it('确定回滚的 SQLSTATE（语句超时 57014、死锁 40P01、串行化失败 40001、连接数用尽 53300）是 unavailable，可以按原参数重试', () => {
    for (const sqlState of ['57014', '40P01', '40001', '53300'])
      expect(mapped(failure('unknown', 'canceling statement', 500, sqlState)).code, sqlState).toBe('unavailable');
  });

  it('已经是协作错误的原样交回（例如离线时没有发出）；其余异常是确定失败的 failed，原文进技术详情', () => {
    const offline = new CollaborationError('offline', '当前离线：联网后再试，离线时不会发出请求');
    expect(memberError(offline)).toBe(offline);
    const unexpected = memberError(new RangeError('bad'));
    expect(unexpected.code).toBe('failed');
    expect(unexpected.details).toEqual({ detail: 'RangeError: bad' });
  });
});

describe('协作错误的线上形态（e2e 支持层把平台 RPC 的错误改写成命令入口的形状）', () => {
  it('状态码与命令入口的 statusOf 相同：无权 403、不可用 503、其余 409；消息是词条', () => {
    expect(memberWireError(failure('voided', 'the invitation is no longer valid', 400, 'P0001'))).toEqual({
      status: 409,
      error: 'voided',
      message: '邀请已失效，请管理员重新邀请'
    });
    expect(
      memberWireError(failure('forbidden', 'only a verified member with manage can invite', 403, '42501'))
    ).toEqual({ status: 403, error: 'forbidden', message: '当前用户没有操作权限' });
    expect(memberWireError(failure('unknown', '', 503, ''))).toMatchObject({ status: 503, error: 'unavailable' });
    expect(memberWireError(failure('conflict', 'the member changed since it was read', 400, 'P0001'))).toMatchObject({
      status: 409,
      error: 'stale'
    });
  });
});
