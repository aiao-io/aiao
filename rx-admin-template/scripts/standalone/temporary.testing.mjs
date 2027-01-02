/** 用例里用的临时目录。 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * 建一个临时目录给用例用，用完删掉。
 *
 * @param {(directory: string) => unknown} use 拿到的是真实路径：系统的临时目录常是软链，git 认出的是真实的那个
 */
export async function temporary(use) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'standalone-')));
  try {
    await use(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
