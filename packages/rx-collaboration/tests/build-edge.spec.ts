import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildEdge } from '../scripts/build-edge.mjs';

/** 打包时函数产物直接打进暂存目录（`scripts/pack.mjs`），包的版本号按全部内容算出，所以同样的源码要打出同样的字节。 */
const workspace = fileURLToPath(new URL('../../../', import.meta.url));
const created: string[] = [];
/** 打一份到新的临时目录，返回内容。 */
async function bundle(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'collaboration-edge-'));
  created.push(directory);
  const outfile = path.join(directory, 'dist', 'collaboration.js');
  await buildEdge(outfile);
  return readFile(outfile, 'utf8');
}
afterEach(async () => {
  await Promise.all(created.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe('协作函数的产物', () => {
  it('写到给出的位置；打两次逐字节相同，里面没有本机的路径：换一台机器或一个检出打，包的版本号不变', async () => {
    const [first, second] = [await bundle(), await bundle()];
    expect(second === first).toBe(true);
    expect(first.includes(workspace)).toBe(false);
  });
});
