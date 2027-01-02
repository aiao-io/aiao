// 把商城服务打成自包含的 ESM 文件，装的地方不需要 node_modules：
// - dist/index.js：嵌进别的进程用（本地开发、全栈用例）；
// - dist/main.js：Node 进程；
// - supabase/functions/admin-shop/dist/shop.js：Supabase Edge Function，函数目录的 index.ts 只导入它。
// 不读 tsconfig（tsconfigRaw 为空）：仓库的 tsconfig 可能把平台包指到源码，这里一律用包的正式产物。
// 目标 ES2022：Edge Runtime v1.74 内置的 V8 是 11.6。产物不进仓库，部署与本地起服务的 Nx 目标都先依赖构建。
import { build as esbuild } from 'esbuild';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

/** @typedef {{ index: string, main: string, edge: string }} Bundles 三个产物的绝对路径 */

/**
 * 打出三个产物。
 *
 * @param {string} [library] Node 两个产物的目录
 * @param {string} [edgeFunction] Edge Function 产物的目录
 * @returns {Promise<Bundles>}
 */
export async function build(
  library = path.join(root, 'dist'),
  edgeFunction = path.join(root, 'supabase/functions/admin-shop/dist')
) {
  const bundle = async (entry, outfile, minify) => {
    await esbuild({
      entryPoints: [path.join(root, 'src', entry)],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'es2022',
      tsconfigRaw: {},
      minify,
      legalComments: 'none',
      // 产物里的模块路径相对包根，不带本机的路径
      absWorkingDir: root,
      logLevel: 'warning'
    });
    return outfile;
  };
  const [index, main, edge] = await Promise.all([
    bundle('index.ts', path.join(library, 'index.js'), false),
    bundle('main.ts', path.join(library, 'main.js'), false),
    bundle('edge.ts', path.join(edgeFunction, 'shop.js'), true)
  ]);
  return { index, main, edge };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await build();
