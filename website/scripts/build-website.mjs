#!/usr/bin/env node
/**
 * 整站构建：核心库 → 三框架演示 → benchmarks → API 文档 → Docusaurus。
 *
 * @remarks
 * 所有路径都相对 {@link repoRoot} 解析、所有子命令都以它为 cwd，因此本脚本从任何目录
 * 调用都成立。website 的其余 target 都带 `cwd: "website"`，只有 build 不带——靠调用方
 * 的工作目录来对齐一堆相对路径，是一次配置改动就会崩的约定。
 *
 * @module build-website
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareAssets } from './cloudflare-pages.mjs';

/** 仓库根目录；本文件位于 `<root>/website/scripts/`。 */
export const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

/**
 * `packages/` 下所有 Nx 项目的目录名。
 *
 * @remarks
 * 判据是「目录里有 `project.json`」而不是「凡目录皆算」：`packages/` 里将来多一个
 * fixtures 或 docs 目录时，前者只是不构建它，后者会把一个不存在的项目名交给
 * `nx run-many`，整场构建在第一步就挂。用 `project.json` 存在与否代替 `statSync`
 * 判目录，顺带对符号链接也成立——文件里装不下 `project.json`。
 *
 * @returns 已排序的项目名数组
 */
export function getPackageNames() {
  const packagesDir = join(repoRoot, 'packages');
  return readdirSync(packagesDir)
    .filter(name => existsSync(join(packagesDir, name, 'project.json')))
    .sort();
}

/**
 * 构建步骤，按依赖顺序排列；`postBuild` 在对应命令成功后执行。
 *
 * @remarks
 * `args` 是交给 `pnpm` 的参数，一项一个参数、不拼成命令行：其中的包名来自磁盘目录名，
 * 拼进命令行就会被 shell 再解释一遍。
 */
export const steps = [
  {
    name: '构建核心库',
    // orbit-protocol 位于 modules/orbit，getPackageNames() 扫不到，只能显式列上。它是文档站宿主唯一
    // 需要的 modules/ 成员：Docusaurus 的 webpack 不认 tsconfig paths，只能顺着 node_modules
    // 软链读 package.json 的 exports，也就是这份 dist。
    args: ['nx', 'run-many', '-t', 'build', '-p', ...getPackageNames(), 'orbit-protocol']
  },
  {
    name: '构建 React 演示',
    args: [
      'exec',
      'vite',
      'build',
      'apps/dev-rx-react',
      '--base=/demo/react/',
      '--outDir=../../website/public/demo/react'
    ]
  },
  {
    name: '构建 Vue 演示',
    args: ['exec', 'vite', 'build', 'apps/dev-rx-vue', '--base=/demo/vue/', '--outDir=../../website/public/demo/vue']
  },
  {
    name: '构建 Angular 演示',
    // 保留 production 的 hashing / SW，用命令行覆盖把产物写到独立目录。
    // 绝不能写回 dist/apps/dev-rx-angular——那是 Angular e2e 的 webServer 根。
    // 共用这份 dist 时，<base href="/demo/angular/"> 会让 localhost:8200 上整套 e2e 全红。
    //
    // 覆盖必须走 CLI，不能写成 `--configuration=production,website`：逗号串联多个
    // configuration 是 Angular CLI 的语法，Nx 只做一次精确 key 查找
    // （`combineOptionsForExecutor`），查不到时 `resolveConfiguration` 会**静默**回退到
    // defaultConfiguration。于是 `production,website` 只跑成 production，baseHref 与
    // outputPath 全部丢失，产物落回 dist/apps/dev-rx-angular，构建照样报成功，
    // 直到下面的 cpSync 撞上 ENOENT 才暴露——2026-08-16 的网站部署就死在这里。
    args: [
      'nx',
      'build',
      'dev-rx-angular',
      '--configuration=production',
      '--baseHref=/demo/angular/',
      '--outputPath=dist/apps/dev-rx-angular-website'
    ],
    postBuild: () => {
      const targetDir = join(repoRoot, 'website/public/demo/angular');
      console.log('  → 清理 website/public/demo/angular');
      rmSync(targetDir, { recursive: true, force: true });
      console.log('  → 复制 Angular 构建到 website/public/demo/angular');
      // 用 cpSync 而不是 shell 的 `cp -r`：少一次 shell 往返，且不把整个脚本绑死在 Unix 上。
      cpSync(join(repoRoot, 'dist/apps/dev-rx-angular-website/browser'), targetDir, { recursive: true });
    }
  },
  {
    name: '构建 Benchmarks 页面',
    args: ['nx', 'build-website', 'benchmarks'],
    postBuild: () => {
      // 只清理 build 输出目录里可能遗留的旧产物；public/ 下的源文件要留给 Docusaurus 处理。
      for (const stale of ['website/build/benchmarks-app', 'website/build/benchmarks.html']) {
        const target = join(repoRoot, stale);
        if (!existsSync(target)) continue;
        console.log(`  → 清理旧产物 ${stale}`);
        rmSync(target, { recursive: true, force: true });
      }
    }
  },
  {
    name: '生成 API 文档',
    args: ['nx', 'api-docs', 'website']
  },
  {
    name: '构建 Docusaurus 网站',
    args: ['nx', 'site-build', 'website'],
    postBuild: () => prepareAssets(join(repoRoot, 'website/build'))
  }
];

/**
 * 顺序执行 {@link steps}，任一步失败即退出。
 *
 * @remarks
 * 退出码透传子进程的 status 而非一律 `1`：CI 上区分「构建失败」和「被 OOM killer 干掉」
 * 全靠这个码。
 */
async function runSteps() {
  console.log('🚀 开始构建网站...\n');
  for (const step of steps) {
    const startedAt = performance.now();
    console.log(`▶ ${step.name}`);
    try {
      // 整站构建只允许 production 语义：NODE_ENV=development 会让 vite（@vitejs/plugin-react
      // 的 babel 走 dev JSX 编译）与 docusaurus（rspack 的 jsx.development）产出 jsxDEV 调用，
      // Docusaurus SSG 渲染时 jsxDEV 不可用，首页即崩（托管 preview 环境中的
      // NODE_ENV=development 正是这样触发的）。显式覆盖，让本脚本从任何环境调用都一致。
      execFileSync('pnpm', step.args, {
        stdio: 'inherit',
        cwd: repoRoot,
        env: { ...process.env, NODE_ENV: 'production' },
        // Windows 上的 pnpm 是 .cmd，只能经 shell 启动；其他平台不经 shell。
        shell: process.platform === 'win32'
      });
      await step.postBuild?.();
    } catch (error) {
      console.error(`❌ ${step.name} 失败`);
      // 子命令失败时 stdio:'inherit' 已经把子进程的报错打全了，再打一遍 JS 错误只是噪音；
      // 但 postBuild 抛出时没有子进程输出，不打就彻底无痕——原来的裸 catch 丢的正是这类错误。
      const childStatus = Number.isInteger(error?.status) ? error.status : undefined;
      if (childStatus === undefined) console.error(error);
      process.exit(childStatus || 1);
    }
    console.log(`✅ ${step.name} 完成（${((performance.now() - startedAt) / 1000).toFixed(1)}s）\n`);
  }
  console.log('🎉 网站构建成功！');
}

// 只在被直接执行时构建。少了这道守卫，任何 import（包括测试）都会同步跑完整场构建。
if (import.meta.main) await runSteps();
