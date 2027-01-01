/** 改写过的文件按本仓库的格式整理，写进新仓库之后格式检查不会再改动它们。 */
import path from 'node:path';
import { format, getFileInfo, resolveConfig } from 'prettier';

/**
 * @param {import('./rules.mjs').Files} files 改写之后
 * @param {import('./rules.mjs').Files} before 改写之前；内容没变的不整理
 * @param {string} workspaceRoot 本仓库的根，格式设置从这里取
 * @returns {Promise<import('./rules.mjs').Files>}
 */
export async function formatChanged(files, before, workspaceRoot) {
  const ignorePath = path.join(workspaceRoot, '.prettierignore');
  const formatFile = async ([file, text]) => {
    if (typeof text !== 'string' || before.get(file) === text) return [file, text];
    const filepath = path.join(workspaceRoot, file);
    const { ignored, inferredParser } = await getFileInfo(filepath, { ignorePath });
    if (ignored || !inferredParser) return [file, text];
    return [file, await format(text, { ...(await resolveConfig(filepath)), filepath })];
  };
  return new Map(await Promise.all([...files].map(formatFile)));
}
