import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { routerPath, setBasePath, siteHref, trimTrailingSlashes } from './base-path.js';

afterEach(() => setBasePath('/'));

describe('应用所在的子路径', () => {
  it('默认占着站点根：链接与地址原样', () => {
    expect(siteHref('/pull/1?tab=files#thread-2')).toBe('/pull/1?tab=files#thread-2');
    expect(routerPath('/pull/1')).toBe('/pull/1');
  });
  it('应用在 /admin/ 下：写进链接时补上前缀，读浏览器地址时去掉前缀，两者互逆', () => {
    setBasePath('/admin/');
    expect(siteHref('/pull/1?tab=files')).toBe('/admin/pull/1?tab=files');
    expect(siteHref('/')).toBe('/admin/');
    expect(routerPath('/admin/pull/1')).toBe('/pull/1');
    expect(routerPath('/admin/')).toBe('/');
    expect(routerPath('/admin')).toBe('/');
    expect(routerPath(siteHref('/my-changes/history'))).toBe('/my-changes/history');
  });
  it('只按整段匹配前缀：/administrator 不属于 /admin', () => {
    setBasePath('/admin');
    expect(routerPath('/administrator/x')).toBe('/administrator/x');
  });
  it('多级子路径与结尾有没有斜杠都行；不以 / 开头、带查询或片段的写法直接拒绝', () => {
    setBasePath('/apps/media/');
    expect(siteHref('/search')).toBe('/apps/media/search');
    for (const wrong of ['admin', '', '/admin?x=1', '/admin#x', 'https://a.test/admin', '//evil.test'])
      expect(() => setBasePath(wrong), wrong).toThrow(TypeError);
  });
  it('客户端每一处写链接都经 siteHref、每一处读地址路径都经 routerPath；例外逐条列出', () => {
    const directory = new URL('.', import.meta.url);
    const allowed = [
      // 页内片段与导出文件的 blob 地址，不是站内路径
      'link.href = `#thread-${thread.id}`;',
      'link.href = url;',
      // 去掉片段后把浏览器自己的地址原样写回
      "history.replaceState(history.state, '', `${location.pathname}${location.search}${fragment}`);",
      "history.replaceState(history.state, '', `${location.pathname}${location.search}`);"
    ];
    const missed = readdirSync(directory)
      .filter(name => name.endsWith('.ts') && !/\.(spec|testing)\.ts$/.test(name) && name !== 'base-path.ts')
      .flatMap(name =>
        readFileSync(new URL(name, directory), 'utf8')
          .split('\n')
          .map(line => line.trim())
          .filter(line => /\.href = |setAttribute\('href'/.test(line) || /location\.pathname/.test(line))
          .filter(line => !/siteHref\(|routerPath\(/.test(line) && !allowed.includes(line))
          .map(line => `${name}: ${line}`)
      );
    expect(missed).toEqual([]);
  });
});

describe('去末尾斜杠不回溯（CodeQL js/polynomial-redos）', () => {
  // 回溯式正则（`/\/+$/`）在三万个斜杠后跟一个别的字符上要一秒多；循环是线性的，几毫秒
  const slashes = '/'.repeat(30_000);

  it('trimTrailingSlashes 去掉全部末尾斜杠，中间与开头的不动', () => {
    expect(trimTrailingSlashes('/pulls///')).toBe('/pulls');
    expect(trimTrailingSlashes('/a//b/')).toBe('/a//b');
    expect(trimTrailingSlashes('/')).toBe('');
    expect(trimTrailingSlashes('')).toBe('');
    expect(trimTrailingSlashes(`${slashes}x`)).toBe(`${slashes}x`);
    expect(trimTrailingSlashes(`x${slashes}`)).toBe('x');
  });

  it('登记子路径时在长串斜杠上线性返回', () => {
    const started = performance.now();
    setBasePath(`/a${slashes}x`);
    expect(performance.now() - started).toBeLessThan(300);
  });
});
