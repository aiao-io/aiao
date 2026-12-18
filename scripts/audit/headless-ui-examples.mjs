/**
 * 三框架 headless 最小示例的仓外验证（US-403 AC#1 / AC#18）。
 *
 * 由发布消费门禁的 `model-headless` 组合调用：消费者目录里装的是真实 `pnpm pack` 出来的 tgz，
 * 不经 workspace links 与 tsconfig paths。对 `scripts/examples/headless-ui/` 的 React / Vue / Angular
 * 三个示例逐一：
 *
 * 1. 用消费端的类型声明 `tsc` 检查示例源码（只经公开入口：`@aiao/rx`、`@aiao/rx-model/headless`、各框架 `/headless`）；
 * 2. esbuild 打成浏览器产物，依赖闭包里不许出现默认展示层（图标库、输入控件库、VTable）；
 * 3. 在 Chromium 里走完同一场景：空标题提交被拒且焦点落到出错的控件 → 新建一篇 → 筛选「浏览量 >= 25」
 *    → 在详情弹窗里改标题并保存；查询输出与默认查询构建器对同样编辑的输出相同；
 *    页面只有示例自己的样式表，库没有注入任何 `<style>`；axe 零违规；没有页面错误与 console.error。
 */

import AxeBuilder from '@axe-core/playwright';
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

/** 示例源码在仓库里的位置。 */
const EXAMPLES = path.join(process.cwd(), 'scripts/examples/headless-ui');

/** 三个示例：入口、根元素与各自的 esbuild 参数。 */
const FRAMEWORKS = [
  { id: 'react', entry: 'examples/react/main.tsx', mount: '<div id="app"></div>', defines: {} },
  {
    id: 'vue',
    entry: 'examples/vue/main.ts',
    mount: '<div id="app"></div>',
    defines: {
      __VUE_OPTIONS_API__: 'true',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false'
    }
  },
  { id: 'angular', entry: 'examples/angular/main.ts', mount: '<ex-app></ex-app>', defines: {} }
];

/** 默认查询构建器对「字段换成浏览量、操作符 >=、值 25」这组编辑的输出（同一个控制器与联动函数）。 */
const EXPECTED_QUERY = { combinator: 'and', rules: [{ field: 'views', operator: '>=', value: 25 }] };

const CONTENT_TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.map': 'application/json'
};

/** 只读的静态文件服务，监听随机端口。 */
const serve = root =>
  new Promise(resolve => {
    const server = createServer(async (request, response) => {
      const file = path.join(root, decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname));
      if (!file.startsWith(root)) {
        response.writeHead(403).end();
        return;
      }
      try {
        const body = await readFile(file);
        response.writeHead(200, { 'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream' });
        response.end(body);
      } catch {
        response.writeHead(404).end();
      }
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });

/** 消费端的类型检查配置：浏览器库、React JSX、Angular 装饰器。 */
const writeTsconfig = root =>
  writeFile(
    path.join(root, 'tsconfig.ui.json'),
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          strict: true,
          noEmit: true,
          jsx: 'react-jsx',
          experimentalDecorators: true,
          lib: ['ES2022', 'DOM', 'DOM.Iterable'],
          // 与本门禁其余组合同一口径：可选 peer 的 d.ts 闭包缺口由 A1 样例组合守
          skipLibCheck: true,
          types: []
        },
        include: ['examples/**/*.ts', 'examples/**/*.tsx']
      },
      null,
      2
    )
  );

/** 在 Chromium 里走示例场景。 */
async function runScenario(page, framework) {
  const rows = page.getByTestId('row');
  await expect(rows).toHaveText([/Alpha\s*10/, /Bravo\s*20/, /Charlie\s*30/]);

  // 新建：空标题被拒，焦点落到出错的控件，错误关联到控件；补全后新建，表单回到空白
  const form = page.getByTestId('form');
  const title = form.getByLabel('标题', { exact: true });
  await form.getByRole('button', { name: '提交' }).click();
  await expect(title).toBeFocused();
  await expect(title).toHaveAttribute('aria-invalid', 'true');
  await expect(title).toHaveAccessibleDescription(/\S/);
  await expect(rows).toHaveCount(3);
  await title.fill('Delta');
  await form.getByLabel('浏览量', { exact: true }).fill('40');
  await form.getByRole('button', { name: '提交' }).click();
  await expect(rows).toHaveText([/Alpha\s*10/, /Bravo\s*20/, /Charlie\s*30/, /Delta\s*40/]);
  await expect(title).toHaveValue('');

  // 筛选：字段换成浏览量、操作符 >=、值 25；值为空时不能应用
  const query = page.getByTestId('query');
  await query.getByRole('button', { name: '添加条件' }).click();
  const rule = query.getByTestId('rule');
  await rule.getByLabel('字段').selectOption('views');
  await rule.getByLabel('操作符').selectOption('>=');
  await expect(query.getByRole('button', { name: '应用筛选' })).toBeDisabled();
  await rule.getByLabel('值').fill('25');
  await expect(query.getByTestId('query-output')).toHaveText(JSON.stringify(EXPECTED_QUERY));
  await query.getByRole('button', { name: '应用筛选' }).click();
  await expect(rows).toHaveText([/Charlie\s*30/, /Delta\s*40/]);

  // 详情：弹窗里改标题并保存，列表随之更新
  await page.getByRole('button', { name: '编辑 Charlie' }).click();
  const dialog = page.getByRole('dialog', { name: '编辑文章' });
  const dialogTitle = dialog.getByLabel('标题', { exact: true });
  await expect(dialogTitle).toHaveValue('Charlie');
  await dialogTitle.fill('Charlie 2');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(rows).toHaveText([/Charlie 2\s*30/, /Delta\s*40/]);

  // 样式只有示例自己的那一份，库没有注入任何 <style>
  const sheets = await page.evaluate(() => ({
    styles: document.querySelectorAll('style').length,
    links: [...document.querySelectorAll('link[rel="stylesheet"]')].map(link => link.getAttribute('href'))
  }));
  assert.deepEqual(sheets, { styles: 0, links: ['app.css'] }, `${framework}: 页面样式不只来自示例自己的样式表`);
  const { violations } = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(
    violations.map(violation => violation.id),
    [],
    `${framework}: axe 违规 ${JSON.stringify(violations, null, 2)}`
  );
}

/**
 * 在消费者目录里检查、构建并在浏览器里跑三个示例。
 * @param {{ root: string, label: string, tscPath: string, esbuildPath: string, run: (command: string, args: string[], cwd: string) => Promise<unknown> }} options
 */
export async function auditHeadlessUiExamples({ root, label, tscPath, esbuildPath, run }) {
  await cp(EXAMPLES, path.join(root, 'examples'), { recursive: true });
  await writeTsconfig(root);
  await run(process.execPath, [tscPath, '--project', 'tsconfig.ui.json', '--pretty', 'false'], root);

  for (const framework of FRAMEWORKS) {
    const outdir = path.join(root, 'ui', framework.id);
    const defines = Object.entries({ 'process.env.NODE_ENV': '"production"', ...framework.defines }).map(
      ([key, value]) => `--define:${key}=${value}`
    );
    await run(
      esbuildPath,
      [
        framework.entry,
        '--bundle',
        '--platform=browser',
        '--format=esm',
        '--jsx=automatic',
        '--tsconfig=tsconfig.ui.json',
        `--outfile=ui/${framework.id}/app.js`,
        `--metafile=ui/${framework.id}/meta.json`,
        '--log-level=warning',
        ...defines
      ],
      root
    );
    const { inputs } = JSON.parse(await readFile(path.join(outdir, 'meta.json'), 'utf8'));
    const presentational = Object.keys(inputs).filter(input => /lucide|@ui-sdk\/|@visactor\//.test(input));
    assert.deepEqual(presentational, [], `${label}: ${framework.id} 示例的依赖闭包引入了默认展示层`);
    await writeFile(
      path.join(outdir, 'index.html'),
      `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8" />\n<title>${framework.id} headless 示例</title>\n<link rel="stylesheet" href="app.css" />\n</head>\n<body>\n${framework.mount}\n<script type="module" src="app.js"></script>\n</body>\n</html>\n`
    );
  }

  const server = await serve(path.join(root, 'ui'));
  const browser = await chromium.launch();
  try {
    const { port } = server.address();
    for (const framework of FRAMEWORKS) {
      // axe 要求页面来自显式的 browser context
      const context = await browser.newContext();
      const page = await context.newPage();
      const problems = [];
      page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
      page.on('console', message => {
        if (message.type() === 'error') problems.push(`console.error: ${message.text()}`);
      });
      await page.goto(`http://127.0.0.1:${port}/${framework.id}/index.html`);
      try {
        await runScenario(page, framework.id);
      } catch (error) {
        const dom = (await page.content()).slice(0, 4000);
        throw new Error(`${label}: ${framework.id} 示例场景失败\n${problems.join('\n')}\n${dom}`, { cause: error });
      }
      assert.deepEqual(problems, [], `${label}: ${framework.id} 示例有页面错误`);
      await context.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  process.stdout.write(
    `Published consumer passed: ${label} 三框架 headless 示例无样式管线，tsc、浏览器构建与场景（新建 / 筛选 / 详情编辑 / axe）通过\n`
  );
}
