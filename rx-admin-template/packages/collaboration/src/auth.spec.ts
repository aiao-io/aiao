import { describe, expect, it } from 'vitest';
import { CollaborationError, loginUrl, redirectTarget, rolePresets } from './auth.js';
import { CollaborationError as errorSource } from './model.js';
import { rolePresets as source } from './roles.js';

/** 浏览器按 WHATWG URL 解析回跳地址：放行的地址解析后必须还在本站。 */
const resolved = (target: string) => new URL(target, 'https://app.test/login?redirect=x');

describe('登录回跳地址（redirectTarget）', () => {
  it('本站的绝对路径原样放行，带查询与片段（包括团队邀请）', () => {
    for (const target of [
      '/',
      '/dashboard',
      '/dashboard?tab=1#top',
      '/collaboration#join=%7B%22teamId%22%3A%22t%22%7D',
      '/a//b',
      '/%2F%2Fevil.com'
    ]) {
      expect(redirectTarget(target), target).toBe(target);
      expect(resolved(target).origin, target).toBe('https://app.test');
    }
  });
  it('没有回跳参数时回首页', () => {
    expect(redirectTarget(null)).toBe('/');
    expect(redirectTarget(undefined)).toBe('/');
    expect(redirectTarget('')).toBe('/');
  });
  it('跨站地址、协议相对地址、反斜杠变体与脚本伪协议一律回首页', () => {
    for (const target of [
      'https://evil.com',
      'http://evil.com/dashboard',
      '//evil.com',
      '//evil.com/dashboard',
      '//same-site.invalid/dashboard',
      '/\\same-site.invalid',
      '/\t/same-site.invalid',
      '/\\evil.com',
      '\\\\evil.com',
      '\\/evil.com',
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'evil.com',
      '%2F%2Fevil.com',
      ' //evil.com'
    ])
      expect(redirectTarget(target), target).toBe('/');
  });
  it('URL 解析会删掉的制表符与换行不能把路径变成协议相对地址', () => {
    for (const target of ['/\t/evil.com', '/\n/evil.com', '/\r\n/evil.com', '/\t\\evil.com']) {
      expect(resolved(target).origin, JSON.stringify(target)).not.toBe('https://app.test');
      expect(redirectTarget(target), JSON.stringify(target)).toBe('/');
    }
  });
});

describe('登录页地址（loginUrl，ADMIN-US-245）', () => {
  it('redirect 只带路径与查询；片段（邀请链接的 #join=…）接在登录页自己地址的片段上，不进查询参数', () => {
    expect(loginUrl('/dashboard?tab=1')).toBe('/login?redirect=%2Fdashboard%3Ftab%3D1');
    const join = '#join=%7B%22token%22%3A%22secret%22%7D';
    const url = loginUrl(`/space?x=1${join}`);
    expect(url).toBe(`/login?redirect=%2Fspace%3Fx%3D1${join}`);
    expect(url.split('#')[0]).not.toMatch(/join|secret/);
    expect(loginUrl('/a#b#c')).toBe('/login?redirect=%2Fa#b#c');
  });
});

describe('轻量入口的角色预设（ADMIN-US-291 AC#19）', () => {
  it('与协作包里用的是同一份：使用方按角色加成员时不必加载根入口', () => {
    expect(rolePresets).toBe(source);
  });
});

describe('轻量入口的 CollaborationError', () => {
  it('与协作包里用的是同一个类：宿主自己的 loadConfig 抛出它，会话才认得出 `unavailable`', () => {
    expect(CollaborationError).toBe(errorSource);
  });
});
