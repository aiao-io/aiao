import { appLocalData } from '@aiao/rx-collaboration/auth';
import { collaborationEnglish } from '@aiao/rx-collaboration/messages';
import { tx, useTranslation } from '@aiao/rx-collaboration/page';
import { retiredTermsEn, retiredTermsZh } from '@aiao/rx-collaboration/testing';
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { orderEnglish, orderEnMessages, orderZhMessages, registerOrders } from './entry.js';
import { clearOrderCopy, orderCopies, recordOrderCopy } from './order-copy.js';
import { orderWords } from './order-words.js';

const han = /\p{Script=Han}/u;
const placeholders = (text: string) => [...text.matchAll(/\{v\d+\}/g)].map(match => match[0]).sort();

afterEach(() => useTranslation(undefined));

describe('订单库登记成应用自己的本机数据（ADMIN-US-284 AC#11、AC#12）', () => {
  it('标识、页面、记录的读法与清法是订单库的；工厂原样交出；六条文案都有英文词条', async () => {
    const factory = async () => (() => undefined) as never;
    const unregister = registerOrders(factory);
    const [orders] = appLocalData();
    expect([orders.key, orders.page]).toEqual(['orders', '/orders']);
    expect(orders.copies).toBe(orderCopies);
    expect(orders.clear).toBe(clearOrderCopy);
    expect(orders.database).toBe(factory);
    for (const text of Object.values(orders.texts)) expect(orderEnglish, text).toHaveProperty([text]);
    useTranslation((key, values) => orderEnMessages[key].replace('{v0}', values['v0']));
    expect(tx(orders.texts.signOut, { v0: 2 })).toBe('Orders: 2 unpushed order operations');
    unregister();
    expect(appLocalData()).toEqual([]);
  });

  it('只读当前账号的记录：别的账号的与损坏的不算', () => {
    const items = new Map<string, string>();
    const storage = {
      get length() {
        return items.size;
      },
      key: (index: number) => [...items.keys()][index] ?? null,
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key)
    };
    recordOrderCopy(storage, { userId: 'alice', teamId: 'team', appId: 'app' }, 2);
    recordOrderCopy(storage, { userId: 'bob', teamId: 'team', appId: 'app' }, 5);
    items.set('admin-collaboration-orders:{', '{}');
    expect(orderCopies(storage, 'alice')).toEqual([{ teamId: 'team', appId: 'app', unpushed: 2 }]);
  });
});

describe('订单的词条', () => {
  it('中英文消息表键集一致，占位符对应，没有停用说法；不与协作包的词条重复', () => {
    expect(Object.keys(orderEnMessages)).toEqual(Object.keys(orderZhMessages));
    for (const [zh, en] of Object.entries(orderEnglish)) {
      expect(placeholders(en), zh).toEqual(placeholders(zh));
      expect([...retiredTermsZh(zh), ...retiredTermsEn(en)], zh).toEqual([]);
      expect(Object.hasOwn(collaborationEnglish, zh), zh).toBe(false);
    }
  });

  it('源码里每个含汉字的字面量都有英文词条', () => {
    const root = new URL('.', import.meta.url);
    const missing: string[] = [];
    const known = { ...collaborationEnglish, ...orderEnglish };
    for (const name of readdirSync(root).filter(file => file.endsWith('.ts') && !/\.(spec|testing)\.ts$/.test(file))) {
      if (name === 'messages.ts') continue;
      const file = ts.createSourceFile(name, readFileSync(new URL(name, root), 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node): void => {
        const text =
          ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text
          : ts.isTemplateExpression(node) ? node.getText(file)
          : '';
        if (han.test(text) && !Object.hasOwn(known, text)) missing.push(`${name}: ${text}`);
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
    expect(missing).toEqual([]);
  });

  it('订单入口的用词（ADMIN-US-284 技术笔记）：推送订单与拉取订单、入口旁的「直接生效，不经变更请求」，英文与词条表一致，没有停用说法', () => {
    expect(orderWords).toEqual({
      push: { zh: '推送订单', en: 'Push orders' },
      pull: { zh: '拉取订单', en: 'Pull orders' },
      direct: { zh: '直接生效，不经变更请求', en: 'Applies directly, no change request' }
    });
    for (const word of Object.values(orderWords)) {
      expect(orderEnglish[word.zh]).toBe(word.en);
      expect(retiredTermsZh(word.zh)).toEqual([]);
      expect(retiredTermsEn(word.en)).toEqual([]);
    }
  });
});
