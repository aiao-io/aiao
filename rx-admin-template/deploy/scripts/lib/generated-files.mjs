import { readFile, rm, writeFile } from 'node:fs/promises';

/**
 * 写入本地生成文件；Docker 把缺失的文件挂载源建成同名目录时，先清掉这个陈旧目录。
 *
 * @param {string} file
 * @param {string | Uint8Array} content
 * @param {import('node:fs').WriteFileOptions} options
 * @returns {Promise<{ previous: string | null, replacedDirectory: boolean }>}
 */
export async function replaceGeneratedFile(file, content, options) {
  let previous = null;
  let replacedDirectory = false;
  try {
    // 直接读，按错误码区分「没有」和「是目录」：先查类型再读，两步之间文件可能已经变了
    previous = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'EISDIR') {
      replacedDirectory = true;
      await rm(file, { recursive: true, force: true });
    } else if (error.code !== 'ENOENT') throw error;
  }
  await writeFile(file, content, options);
  return { previous, replacedDirectory };
}
