import { describe, expect, it } from 'vitest';

import { readFileSync } from 'node:fs';

import {
  canEmbedSites,
  decodeHtmlFile,
  faviconOf,
  filePathOf,
  fileUrlOf,
  isSameOrigin,
  kindOf,
  resolveUrl,
  titleFor
} from './safari-url';

const DESKTOP = 'https://desktop.example.com';

describe('faviconOf', () => {
  it.each(['chat.deepseek.com', 'archive.org', 'apple.com.cn'])('使用随桌面发布的站点图标 %s', host => {
    const icon = faviconOf(host);
    expect(icon).toMatch(/^icons\/safari\/.+\.webp$/);
    const bytes = readFileSync(new URL(`../../../../public/${icon}`, import.meta.url));
    expect(bytes.subarray(8, 12).toString()).toBe('WEBP');
  });

  it('未内置的站点仍查询 DuckDuckGo', () => {
    expect(faviconOf('example.com')).toBe('https://icons.duckduckgo.com/ip3/example.com.ico');
  });
});

describe('canEmbedSites', () => {
  it('跨源隔离页面只有在引擎支持 credentialless 框时才能内嵌普通网站', () => {
    expect(canEmbedSites({ crossOriginIsolated: true }, { credentialless: false })).toBe(true);
    expect(canEmbedSites({ crossOriginIsolated: true }, {})).toBe(false);
  });

  it('没有跨源隔离的页面不受 COEP 限制，照常内嵌', () => {
    expect(canEmbedSites({ crossOriginIsolated: false }, {})).toBe(true);
    expect(canEmbedSites({}, {})).toBe(true);
  });
});

describe('isSameOrigin', () => {
  it('同一来源的任何路径、查询串与锚点都算同源', () => {
    for (const url of [
      'https://desktop.example.com',
      'https://desktop.example.com/',
      'https://desktop.example.com/saltline.html',
      'https://desktop.example.com/a/b?c=1#d'
    ])
      expect(isSameOrigin(url, DESKTOP), url).toBe(true);
  });

  it('主机名大小写、默认端口与用户名密码的写法不会改变来源', () => {
    for (const url of [
      'https://DESKTOP.Example.COM/x',
      'https://desktop.example.com:443/x',
      'https://user:pass@desktop.example.com/x'
    ])
      expect(isSameOrigin(url, DESKTOP), url).toBe(true);
  });

  it('地址栏里补全协议之后判断：裸主机名也认得出', () => {
    expect(isSameOrigin(resolveUrl('desktop.example.com/saltline.html'), DESKTOP)).toBe(true);
    expect(isSameOrigin(resolveUrl('other.example.com/saltline.html'), DESKTOP)).toBe(false);
  });

  it('协议、端口或主机不同就是跨源：子域、上级域、不同端口、http', () => {
    for (const url of [
      'http://desktop.example.com/x',
      'https://desktop.example.com:8443/x',
      'https://www.desktop.example.com/x',
      'https://example.com/x',
      'https://other.example.net/x'
    ])
      expect(isSameOrigin(url, DESKTOP), url).toBe(false);
  });

  it('长得像桌面地址、实际指向别处的写法不算同源', () => {
    for (const url of [
      'https://desktop.example.com.evil.net/x',
      'https://desktop.example.com@evil.net/x',
      'https://evil.net/https://desktop.example.com/x',
      'https://evil.net/?next=https://desktop.example.com'
    ])
      expect(isSameOrigin(url, DESKTOP), url).toBe(false);
  });

  it('桌面带端口时，端口也要一致', () => {
    expect(isSameOrigin('https://desktop.example.com:8443/x', 'https://desktop.example.com:8443')).toBe(true);
    expect(isSameOrigin('https://desktop.example.com/x', 'https://desktop.example.com:8443')).toBe(false);
  });

  it('解析不了的地址不是同源（浏览器也加载不了它）', () => {
    expect(isSameOrigin('https://exa mple.com/', DESKTOP)).toBe(false);
    expect(isSameOrigin('https://', DESKTOP)).toBe(false);
  });

  it('从磁盘打开的桌面来源是 "null"，不能拿它去匹配其他不透明来源', () => {
    expect(isSameOrigin('https://desktop.example.com/x', 'null')).toBe(false);
    expect(isSameOrigin('data:text/html,hi', 'null')).toBe(false);
  });
});

describe('file 地址与卷内路径（D-28）', () => {
  it('fileUrlOf 逐段编码路径，filePathOf 原样解回', () => {
    const path = ['Projects', 'desktop-web', 'my page #1.html'];
    expect(filePathOf(fileUrlOf(path))).toEqual(path);
  });

  it('地址栏里的 file 地址归类为 file，标题取文件名', () => {
    const url = fileUrlOf(['Desktop', 'hello.html']);
    expect(kindOf(url)).toBe('file');
    expect(titleFor(url)).toBe('hello.html');
  });

  it('不是 file 地址、或解码不了的地址取不到路径', () => {
    expect(filePathOf('https://example.com/a.html')).toBeUndefined();
    expect(filePathOf('file:///bad%zz.html')).toBeUndefined();
    expect(filePathOf('file:///')).toBeUndefined();
  });

  it('没有 file:// 前缀的普通文件名不进 file 分支，仍按既有规则归类', () => {
    expect(kindOf('page.html')).toBe('web');
  });
});

describe('decodeHtmlFile 本地 html 的字节解码（D-28）', () => {
  it('UTF-8 BOM 去掉再解码，内容不乱码', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('<p>你好</p>')]);
    expect(decodeHtmlFile(bytes)).toBe('<p>你好</p>');
  });

  it('UTF-16LE BOM 按 UTF-16 解码', () => {
    const encoded = Buffer.from('<p>你好</p>', 'utf16le');
    const bytes = new Uint8Array([0xff, 0xfe, ...encoded]);
    expect(decodeHtmlFile(bytes)).toBe('<p>你好</p>');
  });

  it('文件头部声明的 meta charset 生效', () => {
    const html = '<meta charset="windows-1252"><p>café</p>';
    const bytes = Uint8Array.from([...Buffer.from(html, 'latin1')]);
    expect(decodeHtmlFile(bytes)).toContain('café');
  });

  it('没有 BOM 与 meta 时按 UTF-8；不认识的标签退回 UTF-8', () => {
    expect(decodeHtmlFile(new TextEncoder().encode('<p>你好</p>'))).toBe('<p>你好</p>');
    const unknown = new TextEncoder().encode('<meta charset="x-unknown"><p>ok</p>');
    expect(decodeHtmlFile(unknown)).toBe('<meta charset="x-unknown"><p>ok</p>');
  });
});
