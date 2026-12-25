import type { parseAst, Plugin } from 'vite';

/** 生成新入口与它需要的转出文件；`files` 是相对入口的路径 → 代码。 */
export declare function splitRootEntry(options: {
  /** 原入口的语法树 */
  readonly program: ReturnType<typeof parseAst>;
  /** 原入口的文件名，如 `index.js` */
  readonly file: string;
  /** 按入口里的写法给出包内模块的全部导出名；包外模块返回 `undefined` */
  readonly exportsOf: (source: string) => readonly string[] | undefined;
  /** 按入口里的写法判断一个模块是否只有转出；是则可以去掉对它的裸导入 */
  readonly isBarrel: (source: string) => boolean;
}): { readonly entry: string; readonly files: ReadonlyMap<string, string> };

/** 打包插件：配合 `preserveModules` 使用，把入口产物 `file` 改写成只有 `export *` 的转出；有几个入口要改写就用几次。 */
export declare const rootEntryReexports: (file: string) => Plugin;
