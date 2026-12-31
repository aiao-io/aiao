import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

export function resolveWithin(root, requestPath) {
  if (requestPath.includes('\0') || requestPath.includes('\\')) return null;
  const absolutePath = requestPath.startsWith('/') ? requestPath : `/${requestPath}`;
  const candidate = resolve(root, `.${absolutePath}`);
  const pathFromRoot = relative(root, candidate);
  if (pathFromRoot.startsWith('..') || isAbsolute(pathFromRoot)) return null;
  return candidate;
}

export function resolvePreviewPath(root, requestPath) {
  if (requestPath === '/') return resolveWithin(root, '/index.html');
  const htmlPath = resolveWithin(root, `${requestPath}.html`);
  if (!htmlPath) return null;
  return existsSync(htmlPath) ? htmlPath : resolveWithin(root, requestPath);
}

/**
 * 读出要返回的文件；路径是目录时改读其中的 `index.html`。
 *
 * 不先查类型再读：直接读，按错误码认目录，查与读之间就没有空档。其余错误照抛。
 *
 * @returns 实际读到的路径（扩展名决定 Content-Type）与内容
 */
export async function readPreviewFile(filePath) {
  try {
    return { filePath, content: await readFile(filePath) };
  } catch (error) {
    if (error.code !== 'EISDIR') throw error;
  }
  const indexPath = join(filePath, 'index.html');
  return { filePath: indexPath, content: await readFile(indexPath) };
}

export function matchRedirect(pathname, rules) {
  for (const { from, to, status } of rules) {
    if (from === pathname) return { to, status };
    if (!from.endsWith('/*')) continue;
    const prefix = from.slice(0, -1);
    if (pathname.startsWith(prefix)) return { to: to.replace(':splat', () => pathname.slice(prefix.length)), status };
  }
  return null;
}
