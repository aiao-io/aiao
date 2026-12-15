import type { Page } from '@playwright/test';

/**
 * 记下页面请求过的同源脚本（ADMIN-US-227 AC#2：本机库页面不请求内核与同步组的脚本）。分包文件名带内容散列、三端各不相同，
 * 所以按正文里的标识判断「哪个脚本里有同步组的实现」，而不是按文件名。`watchScripts` 之后发生的每次载入（整页跳转、懒加载）都会记；
 * 正文在判断时才按地址取（整页跳转之后，浏览器不再提供上一个文档里响应的正文）。
 *
 * @param page - 要观察的页面
 * @returns `urls` 到目前为止请求过的脚本地址；`containing` 其中正文含 `marker` 的那些地址
 */
export function watchScripts(page: Page) {
  const urls = new Set<string>();
  page.on('request', request => {
    if (request.resourceType() === 'script' && new URL(request.url()).origin === new URL(page.url()).origin)
      urls.add(request.url());
  });
  return {
    urls: () => [...urls],
    async containing(marker: string): Promise<string[]> {
      const entries = await Promise.all(
        [...urls].map(async url => [url, await (await page.request.get(url)).text()] as const)
      );
      return entries.filter(([, text]) => text.includes(marker)).map(([url]) => url);
    }
  };
}
