import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { storefrontEnMessages, storefrontZhMessages } from './messages';
import { createStorefrontI18n } from './storefront-i18n';

/** 词条里的参数名（ICU 的 `{name}`、`{count, plural, …}` 都取第一段）。 */
const argumentsOf = (message: string): string[] =>
  [...new Set([...message.matchAll(/\{\s*(\w+)\s*[,}]/g)].map(match => match[1]))].sort();

/** 应用源码（不含单测）里引用的词条键：词条前缀开头、点号分段的字符串字面量（`t('…')`、提示的 `key`、按状态拼的键）。 */
function referencedKeys(): string[] {
  const root = join(import.meta.dirname, '..');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      // 目录本身不算引用
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') && entry.name !== 'messages.ts')
        files.push(path);
    }
  };
  walk(root);
  const keys = new Set<string>();
  const pattern = /'((?:app|header|status|error|catalog|cart|checkout|common|orders|login|logout|notice)\.[\w.]+)'/g;
  for (const file of files) for (const match of readFileSync(file, 'utf8').matchAll(pattern)) keys.add(match[1]);
  return [...keys].sort();
}

describe('中英文词条齐全（ADMIN-US-283 AC#12、ADMIN-US-285 AC#16、ADMIN-US-286 AC#19）', () => {
  it('两种语言逐键对齐，没有空词条', () => {
    expect(Object.keys(storefrontEnMessages).sort()).toEqual(Object.keys(storefrontZhMessages).sort());
    for (const [key, message] of [...Object.entries(storefrontZhMessages), ...Object.entries(storefrontEnMessages)])
      expect(message.trim(), key).not.toBe('');
  });

  it('同一个词条两种语言的参数相同', () => {
    for (const key of Object.keys(storefrontZhMessages) as (keyof typeof storefrontZhMessages)[])
      expect(argumentsOf(storefrontEnMessages[key]), key).toEqual(argumentsOf(storefrontZhMessages[key]));
  });

  it('页面与提示引用的每个词条在两种语言里都有', () => {
    const keys = referencedKeys();
    expect(keys.length).toBeGreaterThan(40);
    const known = new Set([...Object.keys(storefrontZhMessages), 'app.title', 'app.description', 'app.brandTitle']);
    expect(keys.filter(key => !known.has(key))).toEqual([]);
  });

  it('两种语言都能格式化每个词条（ICU 语法正确），英文里没有中文', async () => {
    const zh = createStorefrontI18n(undefined, 'zh-CN');
    const en = createStorefrontI18n(undefined, 'en-US');
    const params = { count: 2, limit: 5, name: 'Lamp', query: 'la', time: '10:00', email: 'a@b.c', number: 'S1' };
    for (const key of Object.keys(storefrontZhMessages)) {
      expect(zh.t(key, { ...params, amount: '1.00', note: 'n', quantity: 1 }), key).not.toContain('{');
      const english = en.t(key, { ...params, amount: '1.00', note: 'n', quantity: 1 });
      expect(english, key).not.toContain('{');
      expect(english, key).not.toMatch(/[一-鿿]/);
    }
    expect(en.t('logout.checkouts', { count: 1 })).toBe('1 order is waiting to be sent');
    expect(en.t('app.title')).toBe('Shop');
    expect(zh.t('app.title')).toBe('商店');
    zh.destroy();
    en.destroy();
  });

  it('页面上没有推送、拉取、刷新入口的词条（契约 C14「用户端」）', () => {
    for (const message of [...Object.values(storefrontZhMessages), ...Object.values(storefrontEnMessages)])
      expect(message).not.toMatch(/推送|拉取|刷新|\bpush\b|\bpull\b|\brefresh\b/i);
  });
});
