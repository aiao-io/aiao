import { teamScripts, teamSqlDirectory } from '@aiao/rx-collaboration/server';
import { platformScripts } from '@aiao/rx-collaboration/testing/server';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { shopMigrations } from './shop-application.testing.js';
import { readShopReleases, sha256, shopReleases, unpackShopRelease } from './shop-releases.testing.js';

/** 造旧库用的夹具（US-344 AC#8）：不碰库就看得出的几件事。拿它们装出来的旧库怎么升级，见 `shop-upgrade.integration.spec.ts`。 */
const fixture = fileURLToPath(new URL('../../tests/fixtures/shop-releases', import.meta.url));

describe('商城三个旧版本的安装文件', () => {
  it.each(shopReleases)(
    '%s：首次安装执行的平台脚本与全部产品迁移都在，商城的六份也在；删掉之后不留文件',
    async name => {
      const { platform, migrations, remove } = await unpackShopRelease(name);
      for (const script of platformScripts.first)
        expect(await readFile(path.join(platform, script), 'utf8'), script).not.toBe('');
      const files = await readdir(migrations);
      expect(files).toHaveLength(27);
      expect(files).toEqual(expect.arrayContaining([...shopMigrations]));
      await remove();
      await expect(readdir(migrations)).rejects.toThrow('ENOENT');
    }
  );

  it('每一版都写明来源提交与每个文件的 sha256', async () => {
    const { releases } = await readShopReleases();
    expect(Object.keys(releases)).toEqual(shopReleases);
    for (const { commit, files } of Object.values(releases)) {
      expect(commit).toMatch(/^[0-9a-f]{40}$/);
      for (const digest of Object.values(files)) expect(digest).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('内容与登记的 sha256 对不上：停下来写明是哪个文件，不拿它造旧库', async () => {
    const copy = await mkdtemp(path.join(tmpdir(), 'shop-releases-'));
    try {
      await cp(fixture, copy, { recursive: true });
      const { releases } = await readShopReleases(copy);
      const digest = releases['v0.0.31'].files['migrations/202612130284_orders.sql'];
      const packed = path.join(copy, 'sql.json.br');
      const contents = JSON.parse(brotliDecompressSync(await readFile(packed)).toString()) as Record<string, string>;
      const changed = JSON.stringify({ ...contents, [digest]: `${contents[digest]} ` });
      const quick = { params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MIN_QUALITY } };
      await writeFile(packed, brotliCompressSync(changed, quick));
      await expect(unpackShopRelease('v0.0.31', copy)).rejects.toThrow('migrations/202612130284_orders.sql');
    } finally {
      await rm(copy, { recursive: true });
    }
  });

  it('三版的团队 SQL 就是现在装着的那一份，所以夹具里没有另存；它变了，旧库就不再是旧的，要把旧的也存进来', async () => {
    const directory = await teamSqlDirectory();
    const scripts = await Promise.all(teamScripts.map(script => readFile(path.join(directory, script), 'utf8')));
    expect(sha256(scripts.join(''))).toBe((await readShopReleases()).teamSql);
  });
});
