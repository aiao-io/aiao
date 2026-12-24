import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 安装数据库要读的两个目录：产品的 `supabase`（迁移与安装基线）与平台的 `docker/sql`。 */
export interface PackageFiles {
  readonly supabase: string;
  readonly platform: string;
}

const packageName = '@aiao/rx-collaboration';

const isDirectory = async (directory: string) => {
  try {
    return (await stat(directory)).isDirectory();
  } catch {
    return false;
  }
};

/** 目录里的 `package.json` 是不是协作包自己的。 */
async function isOwnPackage(directory: string): Promise<boolean> {
  try {
    const { name } = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8')) as { name?: string };
    return name === packageName;
  } catch {
    return false;
  }
}

/** 从起点向上找协作包自己的包根；找到文件系统根仍没有时抛错。 */
async function packageRoot(from: string): Promise<string> {
  for (let current = from; ; current = path.dirname(current)) {
    if (await isOwnPackage(current)) return current;
    if (path.dirname(current) === current)
      throw new Error(
        `Cannot find the ${packageName} package above ${from}: when the server is bundled into another file, pass the directories explicitly (migrations, platform, team and baseline of InstallOptions)`
      );
  }
}

/**
 * 协作包自带的安装文件在哪里。只认协作包自己的包根，不向上借用别处同名的目录：装进宿主仓库时，宿主可能有自己的 `docker/sql` 与
 * `supabase`，用错一份不会报错，却会装出另一个版本的平台函数。
 *
 * - 打包后的包（`scripts/pack.mjs`）：迁移、基线与平台 SQL 都在包根之下；
 * - 本仓库里：包根下没有 `supabase`，用模板目录 `rx-admin-template/supabase` 与仓库根的 `docker/sql`。
 *
 * @param from - 起点目录，默认本模块所在目录
 * @throws 起点之上没有协作包（打成单文件之后）：由调用方显式传目录
 */
export async function packageFiles(from: string = path.dirname(fileURLToPath(import.meta.url))): Promise<PackageFiles> {
  const root = await packageRoot(from);
  const packed = path.join(root, 'supabase');
  if (await isDirectory(packed)) return { supabase: packed, platform: path.join(root, 'docker', 'sql') };
  const workspace = path.resolve(root, '..', '..');
  return {
    supabase: path.join(workspace, 'rx-admin-template', 'supabase'),
    platform: path.join(workspace, 'docker', 'sql')
  };
}
