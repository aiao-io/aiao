import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';

/**
 * 商城的升级用例造旧库用的安装文件（US-344 AC#8）。那几版总是把商城一起装上，平台脚本与产品迁移的内容压在
 * `tests/fixtures/shop-releases` 里，不读 git 标签：没有标签、没有历史的检出里照样造得出旧库。
 */
const fixture = fileURLToPath(new URL('../../tests/fixtures/shop-releases', import.meta.url));

/** 存着的三个旧版本：两个发布版，与商城从协作包里分出来之前 `main` 上的最后一版。 */
export const shopReleases = Object.freeze(['v0.0.31', 'v0.0.33', 'before-split'] as const);
export type ShopRelease = (typeof shopReleases)[number];

/** `releases.json`：每一版的来源与文件清单。 */
export interface ShopReleaseManifest {
  /** 三版共同的团队 SQL 合起来的 sha256，与现在装着的相同，所以内容没有另存。 */
  readonly teamSql: string;
  readonly releases: Readonly<
    Record<ShopRelease, { readonly commit: string; readonly files: Readonly<Record<string, string>> }>
  >;
}

/** 一个旧版本取出来的安装文件，两个目录直接交给安装选项的 `platform` 与 `migrations`。 */
export interface ShopReleaseFiles {
  readonly platform: string;
  readonly migrations: string;
  /** 删掉取出来的文件。 */
  readonly remove: () => Promise<void>;
}

/** 一段文字的 sha256。 */
export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** 读来源与文件清单。 */
export const readShopReleases = async (directory = fixture): Promise<ShopReleaseManifest> =>
  JSON.parse(await readFile(path.join(directory, 'releases.json'), 'utf8')) as ShopReleaseManifest;

/** 压缩包的内容：sha256 → 文件内容。 */
const readContents = async (directory: string) =>
  JSON.parse(brotliDecompressSync(await readFile(path.join(directory, 'sql.json.br'))).toString()) as Record<
    string,
    string
  >;

/**
 * 把一个旧版本的安装文件取到临时目录。
 *
 * @param name - 哪一版
 * @param directory - 夹具目录，默认仓库里的那一份
 * @returns 取出来的两个目录
 * @throws Error 有文件的内容与清单里的 sha256 对不上
 */
export async function unpackShopRelease(name: ShopRelease, directory = fixture): Promise<ShopReleaseFiles> {
  const { files } = (await readShopReleases(directory)).releases[name];
  const contents = await readContents(directory);
  const broken = Object.entries(files).filter(([, digest]) => sha256(contents[digest]) !== digest);
  if (broken.length)
    throw new Error(`${name} 的夹具与登记的 sha256 对不上：${broken.map(([file]) => file).join('、')}`);
  const target = await mkdtemp(path.join(tmpdir(), `shop-${name}-`));
  for (const [file, digest] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(target, file)), { recursive: true });
    await writeFile(path.join(target, file), contents[digest]);
  }
  return {
    platform: path.join(target, 'platform'),
    migrations: path.join(target, 'migrations'),
    remove: () => rm(target, { recursive: true, force: true })
  };
}
