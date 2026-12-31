import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { edgeMainRoot, stateRoot } from './lib/paths.mjs';
import { copyEdgeMainService } from './lib/stack.mjs';

/** 函数容器的主服务从协作包复制到 `.state/`，compose 挂载那一份，不挂载 `packages/` 或 `node_modules/`。 */
it('compose 挂载的就是复制到的那个目录', async () => {
  const compose = await readFile(path.join(stateRoot, '..', 'docker-compose.yml'), 'utf8');
  assert.ok(compose.includes(`./${path.relative(path.join(stateRoot, '..'), edgeMainRoot)}:`));
});

it('目标目录不存在时建好、已有旧的一份时换成包里的：由旧版本起的栈不重跑 local-up 也能重建函数容器', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'edge-main-service-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const target = path.join(directory, 'edge-runtime', 'main');
  await copyEdgeMainService(target);
  const written = await readFile(path.join(target, 'index.ts'), 'utf8');
  assert.match(written, /EdgeRuntime/);
  await writeFile(path.join(target, 'index.ts'), 'old');
  await copyEdgeMainService(target);
  assert.equal(await readFile(path.join(target, 'index.ts'), 'utf8'), written);
});
