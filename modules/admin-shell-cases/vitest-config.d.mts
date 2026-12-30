import type { PluginOption } from 'vite';
import type { ViteUserConfig } from 'vitest/config';

/** {@link adminShellBrowserConfig} 的选项。 */
export interface AdminShellBrowserOptions {
  /** 包目录，传 `import.meta.dirname`。 */
  readonly root: string;
  /** Nx 项目名，用作缓存目录与报告里的名字。 */
  readonly name: string;
  /** 这一端编译组件要用的 Vite 插件。 */
  readonly plugins: readonly PluginOption[];
}

/**
 * 三端 `vitest.browser.config.mts` 共用的配置，差别只有名字与框架插件。
 * @param options - 包目录、名字与框架插件。
 * @returns vitest 配置。
 */
export function adminShellBrowserConfig(options: AdminShellBrowserOptions): ViteUserConfig;
