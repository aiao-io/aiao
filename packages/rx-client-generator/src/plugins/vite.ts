import { normalize, resolve } from 'node:path';
import type { Plugin } from 'vite';
import buildClientLibrary from '../cli/build-client-lib.js';
import type { AiaoRxClientCLIentGeneratorOptions } from '../cli/cli.interface.js';
import findFiles, { getGlobWatchRoot } from '../cli/find-files.js';
import { resolvePhysicalPath, validateUniqueConfigOutDirs } from '../cli/out-dir.js';

/**
 * Vite 插件配置。传入数组时每项必须拥有独立的物理 `outDir`。
 */
export type AiaoRxClientGeneratorVitePluginOptions =
  AiaoRxClientCLIentGeneratorOptions | AiaoRxClientCLIentGeneratorOptions[];

const WATCH_EVENTS = new Set(['add', 'change', 'unlink']);

const getWatchRoot = (pattern: string): string => resolvePhysicalPath(getGlobWatchRoot(normalize(resolve(pattern))));

const resolveEntityFiles = async (config: AiaoRxClientCLIentGeneratorOptions): Promise<Set<string>> =>
  new Set((await findFiles(config.entities, { allowEmpty: true })).map(file => resolvePhysicalPath(file)));

const toViteError = (error: unknown) => {
  const normalized = error instanceof Error ? error : new Error(String(error));
  return {
    message: normalized.message,
    stack: normalized.stack ?? normalized.message,
    plugin: 'rx-client-generator-vite-plugin'
  };
};

/**
 * 创建 AiaoRx 客户端生成 Vite 插件。
 *
 * build 在模块解析前生成；dev server 启动时先生成，并在实体文件增删改后串行重建、触发 full reload。
 * 重复或软链别名 `outDir` 会在插件创建时 fail-fast。
 *
 * @param options 单个配置或多个互不拥有同一输出目录的配置
 * @returns Vite 插件实例
 * @throws {Error} 配置数组存在重复物理输出目录时抛出
 * @example
 * ```typescript
 * rxClientGeneratorVitePlugin({
 *   entities: ['./src/entities/*.ts'],
 *   outDir: './src/generated'
 * });
 * ```
 */
export function rxClientGeneratorVitePlugin(options: AiaoRxClientGeneratorVitePluginOptions): Plugin {
  const configs = Array.isArray(options) ? options : [options];
  validateUniqueConfigOutDirs(configs);
  // Vite 没有配置文件这层概念，repositoryGenerators 里的裸包/子路径/相对路径统一按
  // 调用方（用户工程）的 cwd 解析——和 cli.interface.ts 里 repositoryGenerators 字段
  // TSDoc 记录的既有语义一致。这里只是把原先埋在 repository-generators.ts 模块级
  // 单例 jiti 里的锚点，显式搬到这个插件自己的调用点：在插件创建时算一次并复用，
  // 不再是模块加载时就已冻结、和 CLI 共享的那一份。
  const repositoryGeneratorAnchor = resolve(process.cwd(), 'rx-client-generator.js');
  let command: 'build' | 'serve' = 'build';
  const buildAll = async (): Promise<void> => {
    for (const config of configs) await buildClientLibrary(config, repositoryGeneratorAnchor);
  };

  return {
    name: 'rx-client-generator-vite-plugin',
    configResolved(config) {
      command = config.command;
    },
    async buildStart() {
      if (command === 'build') await buildAll();
    },
    async configureServer(server) {
      await buildAll();
      let filesByConfig = await Promise.all(configs.map(resolveEntityFiles));
      const pendingFiles = new Set<string>();
      let rebuildPromise: Promise<void> | undefined;

      const runPendingBuilds = async (): Promise<void> => {
        while (pendingFiles.size > 0) {
          const changedFiles = new Set(pendingFiles);
          pendingFiles.clear();
          const currentFilesByConfig = await Promise.all(configs.map(resolveEntityFiles));
          const affectedConfigs = configs.filter((_config, index) => {
            const previous = filesByConfig[index];
            const current = currentFilesByConfig[index];
            return [...changedFiles].some(file => previous.has(file) || current.has(file));
          });
          filesByConfig = currentFilesByConfig;
          if (affectedConfigs.length === 0) continue;
          for (const config of affectedConfigs) await buildClientLibrary(config, repositoryGeneratorAnchor);
          server.ws.send({ type: 'full-reload' });
        }
      };

      const scheduleBuild = (file: string): void => {
        pendingFiles.add(resolvePhysicalPath(file));
        if (rebuildPromise) return;
        rebuildPromise = Promise.resolve()
          .then(runPendingBuilds)
          .catch(error => {
            const viteError = toViteError(error);
            server.config.logger.error(`[rx-client-generator] ${viteError.message}`);
            server.ws.send({ type: 'error', err: viteError });
          })
          .finally(() => {
            rebuildPromise = undefined;
            if (pendingFiles.size > 0) scheduleBuild([...pendingFiles][0]);
          });
      };

      const onWatcherEvent = (event: string, file: string): void => {
        if (WATCH_EVENTS.has(event)) scheduleBuild(file);
      };
      server.watcher.add([...new Set(configs.flatMap(config => config.entities.map(getWatchRoot)))]);
      server.watcher.on('all', onWatcherEvent);
      server.httpServer?.once('close', () => server.watcher.off('all', onWatcherEvent));
    }
  };
}
