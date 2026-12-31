import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 安装数据库要读的两个目录：协作包的 `supabase`（迁移与安装基线）与平台的 `docker/sql`。 */
export interface PackageFiles {
  readonly supabase: string;
  readonly platform: string;
}

/** 部署协作函数、说明迁移怎样回滚要用的文件，见 {@link deploymentFiles}。 */
export interface DeploymentFiles {
  /** 协作函数的目录：入口 `index.ts` 与打好的 `dist/collaboration.js`。整个目录就是要部署的 Edge Function。 */
  readonly edgeFunction: string;
  /** 本机 `supabase/edge-runtime` 容器的主服务目录，按线上的限额运行函数；托管的 Supabase 用不到。 */
  readonly edgeMainService: string;
  /** 每个迁移能否回滚、对数据的影响与前向修复办法：`supabase/migrations.json`。 */
  readonly migrationNotes: string;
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
        `Cannot find the ${packageName} package above ${from}: when the server is bundled into another file, pass the directories explicitly (migrations, platform, team and baseline of InstallOptions). deploymentFiles() needs the installed package`
      );
  }
}

/**
 * 协作包自带的安装文件在哪里。只认协作包自己的包根，不向上借用别处同名的目录：装进宿主仓库时，宿主可能有自己的 `docker/sql` 与
 * `supabase`，用错一份不会报错，却会装出另一个版本的平台函数。
 *
 * 迁移与基线总在包根的 `supabase` 下。平台 SQL：
 *
 * - 打包后的包（`scripts/pack.mjs`）：在包根的 `docker/sql`；
 * - 本仓库里：包根下没有 `docker/sql`，用仓库根的那一份。
 *
 * @param from - 起点目录，默认本模块所在目录
 * @throws 起点之上没有协作包（打成单文件之后）：由调用方显式传目录
 */
export async function packageFiles(from: string = path.dirname(fileURLToPath(import.meta.url))): Promise<PackageFiles> {
  const root = await packageRoot(from);
  const packed = path.join(root, 'docker', 'sql');
  return {
    supabase: path.join(root, 'supabase'),
    platform: (await isDirectory(packed)) ? packed : path.resolve(root, '..', '..', 'docker', 'sql')
  };
}

/**
 * 协作包自带的部署用的文件在哪里。部署时从这里复制，不用自己构建；同样只认协作包自己的包根。
 *
 * 打出的包里函数已经打好。本仓库里 `edgeFunction` 指向源码目录，`dist/` 由 Nx 目标 `build-edge` 写出。
 *
 * @param from - 起点目录，默认本模块所在目录
 * @throws 起点之上没有协作包（打成单文件之后）
 */
export async function deploymentFiles(
  from: string = path.dirname(fileURLToPath(import.meta.url))
): Promise<DeploymentFiles> {
  const root = await packageRoot(from);
  return {
    edgeFunction: path.join(root, 'supabase', 'functions', 'admin-collaboration'),
    edgeMainService: path.join(root, 'scripts', 'edge-runtime', 'main'),
    migrationNotes: path.join(root, 'supabase', 'migrations.json')
  };
}
