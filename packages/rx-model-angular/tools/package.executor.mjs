/**
 * 打包 `@aiao/rx-model-angular`：同 `@nx/angular:package`，只把主入口的 JS 产物换成按模块拆分的。
 *
 * @remarks
 * ng-packagr 把一个入口的全部源码并成一个文件（FESM），只有动态 import 才分出去，也没有保留模块结构的选项。
 * esbuild 按文件分包，应用首屏从根入口只取一个 `cn`，就会带上这个文件里的全部组件和它们引用的 VTable。
 *
 * 类型产物、`/headless` 次入口和 package.json 仍由 ng-packagr 写。主入口用它编译好的逐文件产物再打包一次，
 * 文件名不变，内容只剩 `export *`。
 */
import { createLibraryExecutor } from '@nx/angular/src/executors/package/package.impl';
import { createTmpTsConfig } from '@nx/js/internal';
import { ngPackagr } from 'ng-packagr';
import { fileLoaderPlugin } from 'ng-packagr/src/lib/flatten/file-loader-plugin.js';
import { transformFromPromise } from 'ng-packagr/src/lib/graph/transform.js';
import { WRITE_BUNDLES_TRANSFORM } from 'ng-packagr/src/lib/ng-package/entry-point/write-bundles.di.js';
import { findEntryPointInProgress } from 'ng-packagr/src/lib/ng-package/nodes.js';
import { existsSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { firstValueFrom, of } from 'rxjs';
import { rootEntryReexports } from '../../rx-model/tools/root-entry-reexports.mjs';

// 用 ng-packagr 自己的 rolldown，两次打包的版本才一致
const { rolldown } = createRequire(import.meta.resolve('ng-packagr/package.json'))('rolldown');

const filesIn = async directory => (existsSync(directory) ? readdir(directory) : []);

const writeModules = async ({ cache, data }) => {
  const { destinationFiles, entryPoint } = data;
  const compiledRoot = path.dirname(destinationFiles.esm2022);
  const bundle = await rolldown({
    context: 'this',
    external: id => !id.startsWith('.') && !path.isAbsolute(id),
    // ng-packagr 的打包入口是它生成的 `export * from './index'`，会让 index 成为多余的一层，这里直接从 index 开始
    input: { [entryPoint.flatModuleFile]: path.join(compiledRoot, `${path.parse(entryPoint.entryFile).name}.js`) },
    plugins: [
      fileLoaderPlugin(cache.outputCache, ['.js', '/index.js'], false),
      rootEntryReexports(`${entryPoint.flatModuleFile}.mjs`)
    ],
    resolve: { symlinks: false },
    treeshake: false,
    tsconfig: false
  });
  await bundle.write({
    comments: { annotation: true, jsdoc: false, legal: true },
    dir: destinationFiles.fesm2022Dir,
    entryFileNames: '[name].mjs',
    format: 'es',
    preserveModules: true,
    preserveModulesRoot: compiledRoot,
    sourcemap: true
  });
  await bundle.close();
};

const writeBundles = options =>
  transformFromPromise(async graph => {
    const entryPoint = findEntryPointInProgress(graph);
    const { fesm2022Dir } = entryPoint.data.destinationFiles;
    const existing = new Set(await filesIn(fesm2022Dir));
    await firstValueFrom(of(graph).pipe(WRITE_BUNDLES_TRANSFORM.useFactory(options)));
    if (entryPoint.data.entryPoint.isSecondaryEntryPoint) return;
    const merged = (await filesIn(fesm2022Dir)).filter(file => !existing.has(file));
    await Promise.all(merged.map(file => rm(path.join(fesm2022Dir, file))));
    await writeModules(entryPoint);
  });

export default createLibraryExecutor(async (options, { projectName, projectsConfigurations, root }, dependencies) =>
  ngPackagr()
    .withProviders([{ ...WRITE_BUNDLES_TRANSFORM, useFactory: writeBundles }])
    .forProject(path.resolve(root, options.project))
    .withTsConfig(
      createTmpTsConfig(
        path.join(root, options.tsConfig),
        root,
        projectsConfigurations.projects[projectName].root,
        dependencies
      )
    )
);
