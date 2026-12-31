import type { Plugin } from 'esbuild';

/** 每个入口一条，按完整的包名匹配：样式与 package.json 不受影响。 */
export declare const sourceAlias: { find: RegExp; replacement: string }[];

/** 同一张表的 esbuild 插件。 */
export declare const sourceAliasPlugin: Plugin;
