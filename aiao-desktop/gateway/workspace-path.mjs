import { lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const sensitive = /(?:credential|secret|password|token|^id_|^\.env|\.(?:pem|key|p12|pfx|kdbx|jks)$)/iu;
const device = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu;

/** 凭据、密钥与环境文件一类的名字：模型写入与远程文件浏览都不放行。 */
export const sensitiveFileName = name => sensitive.test(name);

export function allowedFileName(name) {
  return (
    typeof name === 'string' &&
    /^[a-z\d][a-z\d_.-]{0,119}$/iu.test(name) &&
    !name.endsWith('.') &&
    !sensitive.test(name) &&
    !device.test(name)
  );
}

export async function privateWorkspace(cwd) {
  const directory = join(cwd, 'workspace');
  await mkdir(directory, { mode: 0o700, recursive: true });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0)))
    throw new Error('Gateway workspace directory must be private to the operator');
  return directory;
}
