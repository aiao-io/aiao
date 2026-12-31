import tailwindcss from '@tailwindcss/vite';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

/** 用例在 iframe 里跑，真实鼠标用的是整个页面的坐标：加上 iframe 的位置。 */
async function pointerMove(context, x, y, steps) {
  const frame = await context.frame();
  const box = await (await frame.frameElement()).boundingBox();
  if (box === null) throw new Error('测试页的 iframe 不可见');
  await context.page.mouse.move(box.x + x, box.y + y, { steps });
}

const pointerDown = ({ page }) => page.mouse.down();
const pointerUp = ({ page }) => page.mouse.up();

/**
 * 三端 `vitest.browser.config.mts` 共用的配置，差别只有名字与框架插件。
 * 写成 `.mjs`：各端的配置文件由 Node 直接加载，类型见同名 `.d.mts`。
 */
export const adminShellBrowserConfig = ({ root, name, plugins }) =>
  defineConfig({
    root,
    cacheDir: `../../node_modules/.vite/packages/${name}-browser`,
    plugins: [...plugins, tailwindcss()],
    // 核心包经 tsconfig paths 指到源码，与 CI 构建顺序无关
    resolve: { tsconfigPaths: true, conditions: ['@aiao/source'] },
    test: {
      name: `${name}-browser`,
      watch: false,
      // 通过的用例不打日志：Angular 每挂一次都报一行开发模式
      silent: 'passed-only',
      include: ['src/**/*.browser.spec.{ts,tsx}'],
      // 最慢的一条约 5 秒。`expect.element` 会等到用例超时，不照别的包在 CI 上放宽到 2 分钟：坏了一片时任务会先超时
      testTimeout: 30_000,
      hookTimeout: 30_000,
      expect: { poll: { timeout: 10_000 } },
      browser: {
        enabled: true,
        // 固定界面语言：页签文字的长短影响抽屉顶部的高度
        provider: playwright({ contextOptions: { locale: 'zh-CN' } }),
        headless: true,
        screenshotFailures: false,
        viewport: { width: 1280, height: 720 },
        commands: { pointerMove, pointerDown, pointerUp },
        instances: [{ browser: 'chromium' }]
      }
    }
  });
