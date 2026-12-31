import { createBootstrapScript } from '@aiao/rx-admin';
import { expect } from 'vitest';
import { byId } from '../queries.js';
import { PREFERENCES_KEY } from '../stage.js';
import type { CaseGroup } from './types.js';

/** 某一时刻根节点上的主题。 */
interface Look {
  readonly theme: string | null;
  readonly scheme: string;
  readonly fontSize: string;
  readonly background: string;
}

const lookOf = (view: Window & typeof globalThis): Look => {
  const root = view.document.documentElement;
  const style = view.getComputedStyle(root);
  return {
    theme: root.getAttribute('data-theme'),
    scheme: style.colorScheme,
    fontSize: style.fontSize,
    background: style.getPropertyValue('--color-base-100')
  };
};

/**
 * 打开一个只有内联脚本和样式的页面，读出 `<body>` 刚开始解析时根节点的样子：正文还没有、更没有应用脚本。
 * 与测试页同源，读得到同一份本机存储。
 */
async function firstLook(script: string): Promise<Look> {
  const styles = [...document.querySelectorAll('style')].map(style => style.outerHTML).join('');
  const frame = document.createElement('iframe');
  const looked = Promise.withResolvers<Look>();
  Object.assign(window, { bodyStarted: (view: Window & typeof globalThis) => looked.resolve(lookOf(view)) });
  frame.srcdoc =
    `<!doctype html><html lang="zh"><head>${styles}<script>${script}</script></head>` +
    `<body><script>parent.bodyStarted(window)</script><p>页面内容</p></body></html>`;
  document.body.append(frame);
  const look = await looked.promise;
  frame.remove();
  Reflect.deleteProperty(window, 'bodyStarted');
  return look;
}

/** 首屏主题。 */
export const firstPaintCases = {
  '首屏：内联脚本在页面内容出现之前写好保存的主题，外壳挂载后不变': async open => {
    const values = { theme: { name: 'dracula', fontSize: 18 } };
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ version: 1, values }));
    const script = createBootstrapScript({ storageKey: PREFERENCES_KEY });
    const first = await firstLook(script);
    expect(first).toMatchObject({ theme: 'dracula', scheme: 'dark', fontSize: '18px' });

    // 同一份脚本写进测试页，再挂载真正的外壳：接手时不能换一次主题
    const inline = Object.assign(document.createElement('script'), { textContent: script });
    document.head.append(inline);
    inline.remove();
    const themes = new Set<string | null>();
    const observer = new MutationObserver(() => themes.add(lookOf(window).theme));
    observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    await open();
    observer.disconnect();
    expect(lookOf(window)).toEqual(first);
    expect([...themes].filter(theme => theme !== 'dracula')).toEqual([]);
    expect(getComputedStyle(byId('admin-shell')).colorScheme).toBe('dark');
  }
} satisfies CaseGroup;
