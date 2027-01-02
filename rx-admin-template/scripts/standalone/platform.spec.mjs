import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { workspaceRoot } from '../../deploy/scripts/lib/paths.mjs';
import { commit, typeOf } from './fixture.testing.mjs';
import { linkProblems } from './links.mjs';
import { platformPackages, vendoredFiles } from './platform.mjs';
import { carriedFiles } from './root-config.mjs';
import { cleanEnvironment, cloneRepository, commitAll, createRepository } from './sandbox.mjs';

const file = 'aiao-rx-collaboration-0.0.33-unreleased.h0.tgz';
/** 全是可打印的字符还带着 CRLF：只靠 git 自己判断的话会当成文本，把换行改掉。 */
const tarball = Buffer.from('tarball\r\n');
const sha256 = createHash('sha256').update(tarball).digest('hex');
/** `pnpm pack:platform` 写的清单。 */
const manifest = {
  commit,
  dirty: false,
  packages: {
    '@aiao/rx': { version: '0.0.33', file: 'aiao-rx-0.0.33.tgz', sha256: '0' },
    '@aiao/rx-collaboration': { version: '0.0.33-unreleased.h0', file, sha256 }
  }
};

async function temporary(use) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'standalone-platform-')));
  try {
    await writeFile(path.join(directory, file), tarball);
    await use(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe('平台包从哪里装', () => {
  it('协作包在仓库里的 vendor/，其余在仓库旁边的 platform/', () => {
    assert.deepEqual(Object.fromEntries(platformPackages(manifest)), {
      '@aiao/rx': { version: '0.0.33', spec: 'file:../platform/aiao-rx-0.0.33.tgz' },
      '@aiao/rx-collaboration': { version: '0.0.33-unreleased.h0', spec: `file:vendor/${file}` }
    });
  });

  it('协作包连同登记一起放进 vendor/：写着文件名、来源提交与 sha256，链接指到那个提交', () =>
    temporary(async directory => {
      const files = await vendoredFiles(directory, manifest);
      assert.deepEqual([...files.keys()], [`vendor/${file}`, 'vendor/README.md']);
      assert.deepEqual(files.get(`vendor/${file}`), tarball);
      const row = files
        .get('vendor/README.md')
        .split('\n')
        .find(line => line.includes(file));
      assert.ok(row.includes(sha256), row);
      assert.ok(row.includes(`https://github.com/aiao-io/aiao/tree/${commit}/packages/rx-collaboration`), row);
      assert.deepEqual(linkProblems(files, { commit, typeOf }), []);
    }));

  it('文件和清单里的 sha256 对不上时停下，不把对不上的登记写进仓库', () =>
    temporary(async directory => {
      await writeFile(path.join(directory, file), '换过的');
      await assert.rejects(vendoredFiles(directory, manifest), new RegExp(`${file}.*${sha256}`));
    }));

  it('tgz 按二进制入库，提交再克隆出来一个字节都不变', () =>
    temporary(async directory => {
      const { edit } = carriedFiles.find(carried => carried.file === '.gitattributes');
      const repository = path.join(directory, 'repository');
      const copy = path.join(directory, 'copy');
      const env = cleanEnvironment('/repo', copy, process.env);
      await mkdir(path.join(repository, 'vendor'), { recursive: true });
      await writeFile(
        path.join(repository, '.gitattributes'),
        edit(await readFile(path.join(workspaceRoot, '.gitattributes'), 'utf8'))
      );
      await writeFile(path.join(repository, 'vendor', file), tarball);
      createRepository(repository, env);
      commitAll(repository, env, '协作包');
      cloneRepository(repository, copy, env);
      assert.deepEqual(await readFile(path.join(copy, 'vendor', file)), tarball);
    }));
});
