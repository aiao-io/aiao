import { collaborationEnglish } from '@aiao/rx-collaboration/messages';
import {
  commandCalls,
  contrastProblems,
  linkProblems,
  sourcesIn,
  untranslatedTexts
} from '@aiao/rx-collaboration/testing/source';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { orderEnglish } from './entry.js';

/**
 * 订单页的源码核对：订单页显示在协作工作台里，与协作包自己的页面守同一组规矩，用协作包的同一组函数核对。
 */
const sources = sourcesIn(fileURLToPath(new URL('.', import.meta.url)), '');
const known = { ...collaborationEnglish, ...orderEnglish };

describe('订单页的源码与协作包的页面守同一组规矩', () => {
  it('扫得到订单页的源码', () => {
    expect(sources.map(source => source.path)).toEqual(
      expect.arrayContaining(['order-book.ts', 'order-list.ts', 'order-view.ts'])
    );
  });

  it('文案都有英文词条，占位符取值里的汉字先经 tx 翻译', () => {
    // 词条表自己是数据，不是界面文案
    const pages = sources.filter(source => source.path !== 'messages.ts');
    expect(pages.flatMap(({ path, text }) => untranslatedTexts(path, text, known))).toEqual([]);
  });

  it('写文字的地方不用语气色、不用主色、不用比 70% 更淡的正文色', () => {
    expect(sources.flatMap(({ path, text }) => contrastProblems(path, text))).toEqual([]);
  });

  it('站内链接经 siteHref、地址路径经 routerPath', () => {
    expect(sources.flatMap(({ path, text }) => linkProblems(path, text))).toEqual([]);
  });

  it('不自己发协作命令、不自己读回执', () => {
    const using = Object.entries(commandCalls).flatMap(([name, pattern]) =>
      sources.filter(source => pattern.test(source.text)).map(source => `${source.path} ${name}`)
    );
    expect(using).toEqual([]);
  });
});
