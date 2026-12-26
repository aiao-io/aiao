import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/**
 * 造旧库用的安装文件（ADMIN-US-281、平台 US-250）：从发布标签里取，仓库里不另存一份。拿它们经现在的安装步骤装一个空库，得到的就是那个版本
 * 装出来的库。
 */
const run = promisify(execFile);
const workspace = fileURLToPath(new URL('../../../../', import.meta.url));
/** 平台的日志同步 SQL 与产品迁移在仓库里的位置；团队 SQL 随 `@aiao/rx-plugin-team` 走，不在这里。 */
const sources = { platform: 'docker/sql', migrations: 'rx-admin-template/supabase/migrations' };

/** 一个已发布版本的安装文件，两个目录直接交给安装选项的 `platform` 与 `migrations`。 */
export interface ReleasedInstall {
  /** 平台的日志同步 SQL。 */
  platform: string;
  /** 产品迁移。 */
  migrations: string;
  /** 删掉取出来的文件。 */
  remove: () => Promise<void>;
}

/**
 * 从发布标签里取出那个版本的安装文件，放进临时目录。
 *
 * @param tag - 发布标签，如 `v0.0.31`
 * @returns 取出的文件；本机没有这个标签时为 null，用例写明原因跳过
 * @throws 在 CI 上没有这个标签：integration job 会先取来发布标签，缺了就是没有真的跑
 */
export async function releasedInstall(tag: string): Promise<ReleasedInstall | null> {
  const git = (...args: string[]) => run('git', args, { cwd: workspace });
  if ((await git('tag', '--list', tag)).stdout.trim() !== tag) {
    if (process.env['CI'])
      throw new Error(`git has no tag ${tag}: fetch the release tags before the integration tests`);
    return null;
  }
  const directory = await mkdtemp(path.join(tmpdir(), `admin-${tag}-`));
  const archive = path.join(directory, 'release.tar');
  await git('archive', '--format=tar', `--output=${archive}`, tag, ...Object.values(sources));
  await run('tar', ['-xf', archive, '-C', directory]);
  return {
    platform: path.join(directory, sources.platform),
    migrations: path.join(directory, sources.migrations),
    remove: () => rm(directory, { recursive: true, force: true })
  };
}
