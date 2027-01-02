import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/**
 * 造旧库用的安装文件（ADMIN-US-281、平台 US-250）：从发布标签里取，仓库里不另存一份。拿它们经现在的安装步骤装一个空库，得到的就是那个版本
 * 装出来的库。带商城的旧库不从这里造，在管理台模板的 `packages/shop-server`。
 */
const run = promisify(execFile);
const workspace = fileURLToPath(new URL('../../../../', import.meta.url));
/** 平台的日志同步 SQL 在仓库里的位置；团队 SQL 随 `@aiao/rx-plugin-team` 走，不在这里。 */
const platformSource = 'docker/sql';
/** 产品迁移在仓库里的位置：v0.0.31 及以前随管理端模板走，v0.0.32 起在协作包里。 */
const migrationSources = ['packages/rx-collaboration/supabase/migrations', 'rx-admin-template/supabase/migrations'];
/** 那几版与协作包的迁移放在一起的商城迁移。留着它们，旧库里就有协作包不认识的登记，升级会在动库之前停下。 */
const shopFiles = [
  '202612130281_caller_buckets.sql',
  '202612130282_public_catalog.sql',
  '202612130284_orders.sql',
  '202612130285_storefront_cart.sql',
  '202612130286_storefront_checkout.sql',
  '202612140288_order_emails.sql'
];

/** 一个已发布版本的安装文件，两个目录直接交给安装选项的 `platform` 与 `migrations`。 */
export interface ReleasedInstall {
  /** 平台的日志同步 SQL。 */
  readonly platform: string;
  /** 产品迁移，不含商城的六份。 */
  readonly migrations: string;
  /** 删掉取出来的文件。 */
  readonly remove: () => Promise<void>;
}

/**
 * 从发布标签里取出那个版本的安装文件，放进临时目录，去掉商城的六份迁移。
 *
 * @param tag - 发布标签，如 `v0.0.31`；要是商城还和协作包放在一起的版本
 * @returns 取出的文件；本机没有这个标签时为 null，用例写明原因跳过
 * @throws 在 CI 上没有这个标签：integration job 会先取来发布标签，缺了就是没有真的跑
 */
export async function releasedInstall(tag: string): Promise<ReleasedInstall | null> {
  const git = async (...args: string[]) => (await run('git', args, { cwd: workspace })).stdout.trim();
  if ((await git('tag', '--list', tag)) !== tag) {
    if (process.env['CI'])
      throw new Error(`git has no tag ${tag}: fetch the release tags before the integration tests`);
    return null;
  }
  const migrationSource = await git('ls-tree', '-d', '--name-only', tag, ...migrationSources);
  const directory = await mkdtemp(path.join(tmpdir(), `admin-${tag}-`));
  const archive = path.join(directory, 'release.tar');
  await git('archive', '--format=tar', `--output=${archive}`, tag, platformSource, migrationSource);
  await run('tar', ['-xf', archive, '-C', directory]);
  const migrations = path.join(directory, migrationSource);
  for (const file of shopFiles) await rm(path.join(migrations, file));
  return {
    platform: path.join(directory, platformSource),
    migrations,
    remove: () => rm(directory, { recursive: true, force: true })
  };
}
