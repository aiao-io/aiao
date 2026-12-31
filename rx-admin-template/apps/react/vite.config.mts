/// <reference types='vitest' />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultClientConditions, defineConfig, type Plugin } from 'vite';
import { createBootstrapScript } from '../../../packages/rx-admin/src/bootstrap.ts';
import { appHtmlPlugin } from './app-html-plugin.ts';

/** 离线外壳的脚本，由安装好的协作包带着。用到时才去找：Nx 建项目图就会加载这份配置，那时不必已经装好或构建过。 */
function offlineShellScript(): string {
  const collaboration = dirname(createRequire(import.meta.url).resolve('@aiao/rx-collaboration/package.json'));
  return readFileSync(join(collaboration, 'public/collaboration-sw.js'), 'utf8');
}

const offlineShell: Plugin = {
  name: 'collaboration-offline-shell',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'collaboration-sw.js', source: offlineShellScript() });
  },
  configureServer(server) {
    server.middlewares.use('/collaboration-sw.js', (_request, response) => {
      response.setHeader('Content-Type', 'application/javascript');
      response.end(offlineShellScript());
    });
  }
};

/** 用例构建的模式名（`vite build --mode e2e`，Nx 目标 `build-e2e`）。 */
const E2E_MODE = 'e2e';
const sourceFile = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
/** 夹具目录：只在用例构建里被换进来，正式构建没有任何模块引用它。 */
const fixtureDir = sourceFile('./src/e2e-fixture/');

/**
 * 全栈用例构建的夹具（ADMIN-US-242 AC#6）：自定义页面的登记（`space-pages.ts`）与所需权限的声明（`app.config.json` 经
 * `app-config.ts` 读入）都是编译期常量，全栈用例服务的是构建好的产物。只在用例构建（`--mode e2e`，产物另放一个目录）里把这两个模块
 * 换成 `src/e2e-fixture/` 下的同名夹具；夹具由用例写进 localStorage 的开关打开，开关没打开时行为与正式产物相同。正式构建不挂这个插件。
 */
function e2eFixture(): Plugin {
  const swaps = new Map([
    [sourceFile('./src/app/space-pages.ts'), sourceFile('./src/e2e-fixture/space-pages.ts')],
    [sourceFile('./src/app/app-config.ts'), sourceFile('./src/e2e-fixture/app-config.ts')]
  ]);
  return {
    name: 'admin-e2e-fixture',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      // 夹具自己引用被替换的原模块（读原配置、复用类型），不再替换
      if (!importer || importer.startsWith(fixtureDir)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      const swap = resolved && swaps.get(resolved.id);
      return swap ? { ...resolved, id: swap } : resolved;
    }
  };
}

const sourceConditions = ['@aiao/source', ...defaultClientConditions];

export default defineConfig(({ mode }) => ({
  root: import.meta.dirname,
  cacheDir: '../../../node_modules/.vite/apps/rx-admin-template-react',
  resolve: {
    tsconfigPaths: true,
    conditions: sourceConditions
  },
  server: {
    port: 4206,
    host: '127.0.0.1',
    // 固定端口（nx dev rx-admin-template 的登记见产品根 scripts/dev/services.mjs）：被占时直接失败，不顺延到其他端的端口
    strictPort: true,
    proxy: {
      '/collaboration-api': { target: process.env['ADMIN_API_URL'] ?? 'http://127.0.0.1:8088', changeOrigin: true }
    }
  },
  preview: {
    port: 4175,
    host: '127.0.0.1',
    proxy: {
      '/collaboration-api': { target: process.env['ADMIN_API_URL'] ?? 'http://127.0.0.1:8088', changeOrigin: true }
    }
  },
  plugins: [
    ...(mode === E2E_MODE ? [e2eFixture()] : []),
    offlineShell,
    appHtmlPlugin(createBootstrapScript),
    react({}),
    tailwindcss()
  ],
  worker: {
    format: 'es' as const,
    plugins: () => [react({})]
  },
  build: {
    outDir: './dist',
    emptyOutDir: true,
    reportCompressedSize: true,
    commonjsOptions: {
      transformMixedEsModules: true
    }
  }
}));
