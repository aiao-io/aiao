/**
 * @fileoverview 从公开文档里取出示例代码，原样执行。
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** 标题下、`after` 那一行之后的第一段示例代码 */
export const exampleIn = (path: string, heading: string, after = ''): string => {
  const markdown = readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), 'utf8');
  const start = markdown.indexOf(`\n## ${heading}\n`);
  const from = start < 0 ? -1 : markdown.indexOf(`${after}\n`, start);
  const [, code] = (from < 0 ? null : /```typescript\n([\s\S]*?)```/.exec(markdown.slice(from))) ?? [];
  if (!code) throw new Error(`${path} 的「${heading}」里没有示例代码`);
  return code;
};

/** 把示例代码写成模块执行；`names` 是示例里直接用到的名字 */
export const evaluate = async <T>(code: string, names: Record<string, unknown>): Promise<T> => {
  const directory = mkdtempSync(join(tmpdir(), 'rx-docs-'));
  try {
    const file = join(directory, 'example.mjs');
    writeFileSync(file, `export default async (${Object.keys(names).join(', ')}) => {${code}\n};`);
    const { default: run } = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
      default: (...args: unknown[]) => Promise<T>;
    };
    return await run(...Object.values(names));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};
