import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import { productRoot } from './lib/paths.mjs';

it('部署手册不叫人跑协作包的 Nx 任务：模板搬出平台仓库之后没有它们，要用协作包自带的命令', () => {
  const lines = readFileSync(path.join(productRoot, 'deploy', 'README.md'), 'utf8').split('\n');
  const found = lines.flatMap((line, index) =>
    [...line.matchAll(/\brx-collaboration:[\w-]+/g)].map(([task]) => `${index + 1} ${task}`)
  );
  assert.deepEqual(found, []);
});
