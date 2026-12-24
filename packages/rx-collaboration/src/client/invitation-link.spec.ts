import { describe, expect, it } from 'vitest';
import {
  carriesInvitation,
  createInvitationLink,
  invitationFragment,
  parseInvitationLink,
  tokenDigest
} from './invitation-link.js';

const ticket = { teamId: 'team-1', appId: 'assets', id: 'invite-1', token: 'secret-token-0123456789' };
const encoded = (value: unknown) => encodeURIComponent(JSON.stringify(value));

describe('邀请链接', () => {
  it('把令牌放进 fragment，不进入查询参数，并丢弃当前页面原有的查询与 fragment', () => {
    const link = new URL(
      createInvitationLink('https://admin.example/collaboration?theme=dark&join=old#section', ticket)
    );
    expect(link.origin + link.pathname).toBe('https://admin.example/collaboration');
    expect(link.search).toBe('');
    expect(link.searchParams.has('join')).toBe(false);
    expect(link.href).not.toContain('?');
    expect(link.hash.startsWith('#join=')).toBe(true);
    expect(JSON.parse(new URLSearchParams(link.hash.slice(1)).get('join')!)).toEqual(ticket);
  });

  it('接受 URL 对象，且往返解析后与原始字段完全一致，包括需要转义的字符', () => {
    const awkward = { teamId: 'team/一 & two#3', appId: 'a+b c%20d', id: '"quoted"', token: '中文 token?x=1&y=2' };
    const link = createInvitationLink(new URL('https://admin.example:8443/base/collaboration'), awkward);
    expect(parseInvitationLink(link)).toEqual(awkward);
    expect(parseInvitationLink(createInvitationLink('https://admin.example/collaboration', ticket))).toEqual(ticket);
  });

  it('平台生成的 64 位十六进制令牌（ADMIN-US-290 阶段 M）照样往返：链接带着它，三端登录页据此认出邀请链接', async () => {
    const server = { ...ticket, token: 'a1b2c3d4'.repeat(8) };
    const link = createInvitationLink('https://admin.example/', server);
    expect(parseInvitationLink(link)).toEqual(server);
    expect(carriesInvitation(link)).toBe(true);
    expect(new URL(link).search).toBe('');
    expect(await tokenDigest(server.token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('同时接受 encodeURIComponent 与表单风格的转义，只取四个已知字段', () => {
    const link = `https://admin.example/collaboration#join=${encoded({ ...ticket, extra: 'ignored' })}`;
    expect(parseInvitationLink(link)).toEqual(ticket);
    const form = new URLSearchParams({ join: JSON.stringify(ticket), other: '1' });
    expect(parseInvitationLink(`https://admin.example/collaboration#${form}`)).toEqual(ticket);
  });

  it.each([
    ['不是 URL', 'not a url'],
    ['空字符串', ''],
    ['没有 fragment', 'https://admin.example/collaboration'],
    ['fragment 没有 join', 'https://admin.example/collaboration#other=1'],
    ['join 为空', 'https://admin.example/collaboration#join='],
    ['旧格式：令牌在查询参数里', `https://admin.example/collaboration?join=${encoded(ticket)}`],
    ['JSON 无法解析', 'https://admin.example/collaboration#join=%7Boops'],
    ['JSON 是数组', `https://admin.example/collaboration#join=${encoded([ticket])}`],
    ['JSON 是 null', 'https://admin.example/collaboration#join=null'],
    ['JSON 是字符串', `https://admin.example/collaboration#join=${encoded('token')}`],
    ['缺少 token', `https://admin.example/collaboration#join=${encoded({ ...ticket, token: undefined })}`],
    ['teamId 是数字', `https://admin.example/collaboration#join=${encoded({ ...ticket, teamId: 1 })}`],
    ['appId 为空串', `https://admin.example/collaboration#join=${encoded({ ...ticket, appId: '' })}`],
    ['id 是 null', `https://admin.example/collaboration#join=${encoded({ ...ticket, id: null })}`]
  ])('拒绝非法链接并统一报告「邀请链接格式错误」：%s', (_name, link) => {
    expect(() => parseInvitationLink(link)).toThrow(new Error('邀请链接格式错误'));
  });

  it('只在 fragment 携带 join 时才视为邀请链接，用于预填输入框', () => {
    expect(carriesInvitation(createInvitationLink('https://admin.example/collaboration', ticket))).toBe(true);
    expect(carriesInvitation('https://admin.example/collaboration#join=anything')).toBe(true);
    expect(carriesInvitation('https://admin.example/collaboration')).toBe(false);
    expect(carriesInvitation('https://admin.example/collaboration#other=1')).toBe(false);
    expect(carriesInvitation(`https://admin.example/collaboration?join=${encoded(ticket)}`)).toBe(false);
    expect(carriesInvitation('not a url')).toBe(false);
  });
});

describe('令牌摘要与地址片段（ADMIN-US-245）', () => {
  it('摘要是明文令牌 UTF-8 字节的 SHA-256 十六进制小写（平台的邀请表存的就是它，ADMIN-US-290 阶段 M）；明文不出现在摘要里', async () => {
    const { createHash } = await import('node:crypto');
    const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
    for (const token of [
      'secret-token-0123456789',
      '',
      '中文 token?x=1&y=2',
      crypto.randomUUID() + crypto.randomUUID()
    ]) {
      const digest = await tokenDigest(token);
      expect(digest).toMatch(/^[0-9a-f]{64}$/);
      expect(digest).toBe(sha256Hex(token));
      if (token) expect(digest).not.toContain(token);
    }
  });

  it('邀请链接的片段原样取出，不是邀请链接时为 null', () => {
    const link = createInvitationLink('https://admin.example/', ticket);
    expect(invitationFragment(link)).toBe(new URL(link).hash);
    expect(invitationFragment(link)).toMatch(/^#join=/);
    expect(invitationFragment('https://admin.example/#other=1')).toBeNull();
    expect(invitationFragment('not a url')).toBeNull();
  });

  it('登录页地址（查询里只有回跳路径，邀请留在自己的片段里）也被识别为带邀请', () => {
    const fragment = new URL(createInvitationLink('https://admin.example/', ticket)).hash;
    expect(carriesInvitation(`https://admin.example/login?redirect=${encodeURIComponent('/')}${fragment}`)).toBe(true);
    expect(carriesInvitation(`https://admin.example/login?redirect=${encodeURIComponent(`/${fragment}`)}`)).toBe(false);
    // 站内相对路径不是绝对地址：三端登录页要对自己的 location.href 调用，不能交相对路径
    expect(carriesInvitation(`/login?redirect=%2F${fragment}`)).toBe(false);
  });
});
