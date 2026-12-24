import { lstat, readFile, rm, writeFile } from 'node:fs/promises';

/**
 * 写入本地生成文件；Docker 把缺失的文件挂载源建成同名目录时，先清掉这个陈旧目录。
 *
 * @param {string} file
 * @param {string | Uint8Array} content
 * @param {import('node:fs').WriteFileOptions} options
 * @returns {Promise<{ previous: string | null, replacedDirectory: boolean }>}
 */
export async function replaceGeneratedFile(file, content, options) {
  const info = await lstat(file).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  let previous = null;
  let replacedDirectory = false;
  if (info?.isDirectory()) {
    replacedDirectory = true;
    await rm(file, { recursive: true, force: true });
  } else if (info) {
    try {
      previous = await readFile(file, 'utf8');
    } catch (error) {
      if (error.code !== 'EISDIR') throw error;
      replacedDirectory = true;
      await rm(file, { recursive: true, force: true });
    }
  }
  await writeFile(file, content, options);
  return { previous, replacedDirectory };
}
