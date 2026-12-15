import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 语气色当文字颜色：浅色主题里它们在白底与浅底上的对比度都低于 4.5:1（warning 1.76:1，success、info、error 也不够），
 * 读屏之外的用户读不清（WCAG 1.4.3，ADMIN-US-283 AC#12、ADMIN-US-285 AC#16）。语气只体现在边框、底色与图标上，文字保持正文颜色；
 * 语气色只能给不读出来的装饰图标（`aria-hidden="true"`）。
 */
const toneText = /(?<![\w-])text-(?:warning|info|success|error)(?:\/\d+)?(?![\w-])/g;

/** 页面源码（不含单测）。 */
function sources(): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')) files.push(path);
    }
  };
  walk(import.meta.dirname);
  return files;
}

/** 语气色落在哪个标签上：所在的开始标签（`<…>`）；不在标签里（类名写在代码里拼出来）时为 null。 */
function enclosingTag(source: string, index: number): string | null {
  const open = source.lastIndexOf('<', index);
  if (open === -1 || source.lastIndexOf('>', index) > open) return null;
  const close = source.indexOf('>', index);
  return close === -1 ? null : source.slice(open, close + 1);
}

/** 用语气色写文字的地方：`文件:行 类名`。 */
function toneColoredText(): string[] {
  const root = import.meta.dirname;
  const found: string[] = [];
  for (const file of sources()) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(toneText)) {
      const tag = enclosingTag(source, match.index);
      if (tag?.includes('aria-hidden="true"')) continue;
      const line = source.slice(0, match.index).split('\n').length;
      found.push(`${relative(root, file)}:${line} ${match[0]}`);
    }
  }
  return found;
}

describe('文字的对比度：语气不靠文字颜色（ADMIN-US-283 AC#12、ADMIN-US-285 AC#16）', () => {
  it('页面模板里有文字的元素都不用 text-warning / text-info / text-success / text-error，语气色只给装饰图标', () => {
    expect(sources().length).toBeGreaterThan(5);
    expect(toneColoredText()).toEqual([]);
  });
});
