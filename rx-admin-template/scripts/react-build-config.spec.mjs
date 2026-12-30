import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfigFromFile } from 'vite';

const app = path.resolve(import.meta.dirname, '../apps/react');

/** 只放行 node_modules 里的模块：工作区的平台包本机可能已经构建过，不拦的话配置引用了它们也照样通过。 */
function rejectWorkspacePackages(t) {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const resolved = next(specifier, context);
      const isWorkspace = resolved.url.startsWith('file:') && !resolved.url.includes('/node_modules/');
      if (isWorkspace) throw new Error(`平台包还没有构建，构建配置不能引用 ${resolved.url}`);
      return resolved;
    }
  });
  t.after(() => hooks.deregister());
}

// Nx 建项目图时就要加载这份配置，那时平台包还没有构建。
test('平台包还没有构建时，React 的构建配置能加载并生成首屏主题脚本', async t => {
  rejectWorkspacePackages(t);
  const loaded = await loadConfigFromFile(
    { command: 'serve', mode: 'development' },
    path.join(app, 'vite.config.mts'),
    app
  );
  const plugin = loaded.config.plugins.find(({ name }) => name === 'admin-app-html');
  const html = plugin.transformIndexHtml.handler('%APP_TITLE%|%APP_DESCRIPTION%|%APP_BOOTSTRAP%');
  const { storagePrefix } = JSON.parse(await readFile(path.join(app, 'app.config.json'), 'utf8'));
  assert.ok(html.includes(`${storagePrefix}.preferences`));
  assert.ok(html.includes('data-theme'));
  assert.ok(!html.includes('%APP_'));
});
