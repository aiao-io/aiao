import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { replaceGeneratedFile } from './lib/generated-files.mjs';

async function withTempDirectory(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'admin-template-generated-files-'));
  try {
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe('生成文件写入', () => {
  it('保留已有文件内容用于变更检测并覆盖文件', async () => {
    await withTempDirectory(async root => {
      const file = path.join(root, 'kong.yml');
      await writeFile(file, '旧配置');

      const result = await replaceGeneratedFile(file, '新配置', { mode: 0o644 });

      assert.deepEqual(result, { previous: '旧配置', replacedDirectory: false });
      assert.equal(await readFile(file, 'utf8'), '新配置');
    });
  });

  it('文件还不存在时直接写入', async () => {
    await withTempDirectory(async root => {
      const file = path.join(root, 'kong.yml');

      const result = await replaceGeneratedFile(file, '新配置', { mode: 0o644 });

      assert.deepEqual(result, { previous: null, replacedDirectory: false });
      assert.equal(await readFile(file, 'utf8'), '新配置');
    });
  });

  it('把同名的陈旧目录替换成文件', async () => {
    await withTempDirectory(async root => {
      const file = path.join(root, 'kong.yml');
      await mkdir(file);
      await writeFile(path.join(file, 'stale'), 'docker 创建的目录');

      const result = await replaceGeneratedFile(file, '新配置', { mode: 0o644 });

      assert.deepEqual(result, { previous: null, replacedDirectory: true });
      assert.equal(await readFile(file, 'utf8'), '新配置');
    });
  });
});
