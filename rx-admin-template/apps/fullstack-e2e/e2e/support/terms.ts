import { expect, type Page } from '@playwright/test';
import {
  retiredTermsEn,
  retiredTermsZh,
  type RetiredTermHit
} from '../../../../../packages/rx-collaboration/src/glossary.js';
import { uiLanguage } from './i18n.js';

/** 页面上可见的文字、可访问名称与用户内容（{@link expectNoRetiredTerms}、{@link expectCatalogOnly} 共用）。 */
async function visibleWording(page: Page, entered: readonly string[]): Promise<string[]> {
  const { texts, names, user } = await page.evaluate(() => {
    const hidden = (element: Element) => {
      const style = getComputedStyle(element);
      return style.display === 'none' || style.visibility === 'hidden' || !!element.closest('[hidden], [inert]');
    };
    const userContent = [...document.querySelectorAll('[data-user-content]')]
      .map(node => node.textContent?.trim() ?? '')
      .filter(Boolean);
    const texts: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      const text = node.textContent?.trim();
      if (!text || !parent || parent.closest('[data-user-content], script, style, template') || hidden(parent))
        continue;
      texts.push(text);
    }
    const names = [...document.querySelectorAll('[aria-label], [title], [placeholder]')]
      .filter(element => !element.closest('[data-user-content]') && !hidden(element))
      .flatMap(element => ['aria-label', 'title', 'placeholder'].map(name => element.getAttribute(name) ?? ''))
      .filter(Boolean);
    return { texts, names, user: userContent };
  });
  // 长的用户内容先剔除，免得短的那一段把长的拆开
  const strip = (text: string) =>
    [...user, ...entered]
      .sort((a, b) => b.length - a.length)
      .reduce((rest, value) => rest.split(value).join(' '), text);
  return [...texts, ...names].map(strip);
}

/**
 * 停用词走查（ADMIN-US-228 AC#1）：页面上可见的文字与可访问名称里不出现术语表登记的停用说法。
 *
 * @remarks
 * 跳过用户录入的内容：带 `data-user-content` 的节点不查；可访问名称与悬停提示里嵌着的用户内容（如芯片的「分支：〈名称〉」）
 * 按页面上出现过的用户内容逐段剔除后再查。只查团队空间的界面：本机数据页面的文案不在范围内（ADMIN-US-228 范围边界）。
 * 不给语言时按当前 Playwright 项目的界面语言查（中文项目查中文停用说法，`-en` 项目查英文停用说法）。表格（画布）把记录值拼进可访问名称
 * （「第 1 行，共 1 行：分类名：〈值〉」），那里没有 `data-user-content` 可挂：用例把自己录入的值经 `entered` 交进来，一并剔除。
 *
 * @param entered - 用例自己录入、可能出现在可访问名称里的用户内容
 */
export async function expectNoRetiredTerms(
  page: Page,
  language: 'zh' | 'en' = uiLanguage(),
  entered: readonly string[] = []
) {
  const check = language === 'zh' ? retiredTermsZh : retiredTermsEn;
  const hits = (await visibleWording(page, entered)).flatMap(text =>
    check(text).map((hit: RetiredTermHit) => `${hit.retired}：${text}`)
  );
  expect(hits, '页面上出现了停用说法').toEqual([]);
}

/**
 * 产品文案全部来自词条目录（ADMIN-US-228 AC#1 的浏览器层）：英文界面上，除用户录入的内容外，可见文字与可访问名称里没有一个汉字。
 * 词条目录的键是中文原文，经目录翻译的文案在英文界面上都是英文；漏登记、绕过目录直接写进界面的中文会原样露出来。中文项目里中英文
 * 文案都合法，判不出来，直接返回（同一个用例的 `-en` 一遍承担这条断言）。用户内容的剔除同 {@link expectNoRetiredTerms}。
 *
 * @param entered - 用例自己录入、可能出现在可访问名称里的用户内容
 */
export async function expectCatalogOnly(page: Page, entered: readonly string[] = []) {
  if (uiLanguage() !== 'en') return;
  const han = /\p{Script=Han}/u;
  const untranslated = (await visibleWording(page, entered)).filter(text => han.test(text));
  expect(untranslated, '英文界面上出现了没有经词条目录翻译的中文').toEqual([]);
}
