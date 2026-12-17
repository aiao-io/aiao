import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

export const defaultTestAllParallel = '4';

if (import.meta.main) {
  const require = createRequire(import.meta.url);
  const manifest = require.resolve('nx/package.json');
  const cli = resolve(dirname(manifest), require(manifest).bin.nx);
  const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], {
    env: { NX_PARALLEL: defaultTestAllParallel, ...process.env },
    stdio: 'inherit'
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
