import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { auditSqliteaiBundle, UPSTREAM, UPSTREAM_MARKERS } from './sqliteai-bundle.mjs';

const PACKAGE = join(import.meta.dirname, '../../packages/rx-adapter-sqliteai');
const manifest = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8'));
const upstream = dirname(createRequire(join(PACKAGE, 'package.json')).resolve(`${UPSTREAM}/package.json`));
const engine = join(upstream, 'sqlite-wasm/jswasm');

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sqliteai-bundle-'));
  for (const directory of ['dist/assets', 'src']) mkdirSync(join(root, directory), { recursive: true });
  write('package.json', JSON.stringify(manifest));
  write('dist/index.js', `import init from '${UPSTREAM}';\nexport { init };\n`);
  write('src/index.ts', `import init from '${UPSTREAM}';\nexport { init };\n`);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const write = (file, content) => writeFileSync(join(root, file), content);

test('按包名引用、上游写成必装 peer 的产物通过', () => {
  assert.deepEqual(auditSqliteaiBundle(root), []);
});

test('上游的每个 JS 文件都认得出来：升级上游之后固定字符串对不上，这里先变红', () => {
  const sources = readdirSync(engine).filter(file => /\.m?js$/.test(file));
  assert.ok(sources.length > 0);
  for (const file of sources) {
    write('dist/assets/worker.js', readFileSync(join(engine, file)));
    const [error] = auditSqliteaiBundle(root);
    assert.match(error ?? '', /^dist\/assets\/worker\.js 里有 @sqliteai\/sqlite-wasm 的代码/, file);
  }
});

test('wasm 单独放着、内联成 base64，都变红', () => {
  const wasm = readFileSync(join(engine, 'sqlite3.wasm'));
  write('dist/assets/engine.bin', wasm);
  write('dist/assets/worker.js', `fetch("data:application/wasm;base64,${wasm.toString('base64')}")`);
  assert.deepEqual(auditSqliteaiBundle(root), [
    'dist/assets/engine.bin 是 wasm 文件',
    'dist/assets/worker.js 里内联了 wasm'
  ]);
});

test('上游写成普通依赖、漏了 peer、或标成可选，都变红', () => {
  const { [UPSTREAM]: version, ...peers } = manifest.peerDependencies;
  write(
    'package.json',
    JSON.stringify({ ...manifest, dependencies: { [UPSTREAM]: version }, peerDependencies: peers })
  );
  assert.deepEqual(auditSqliteaiBundle(root), [
    `package.json 把 ${UPSTREAM} 写进了 dependencies`,
    `package.json 没有把 ${UPSTREAM} 声明成必装 peer`
  ]);
  write('package.json', JSON.stringify({ ...manifest, peerDependenciesMeta: { [UPSTREAM]: { optional: true } } }));
  assert.deepEqual(auditSqliteaiBundle(root), [`package.json 没有把 ${UPSTREAM} 声明成必装 peer`]);
});

test('peer 写的版本就是仓库里装的、测过的那一版', () => {
  const installed = JSON.parse(readFileSync(join(upstream, 'package.json'), 'utf8'));
  assert.equal(manifest.peerDependencies[UPSTREAM], installed.version);
});

test('我们自己的源码里没有这些固定字符串，不会误报', () => {
  const core = join(PACKAGE, '../rx-adapter-sqlite-core/src');
  const sources = readdirSync(core, { recursive: true }).filter(file => file.endsWith('.ts'));
  for (const file of sources) {
    const source = readFileSync(join(core, file), 'utf8');
    assert.deepEqual(
      UPSTREAM_MARKERS.filter(marker => source.includes(marker)),
      [],
      file
    );
  }
});

const WORKSPACE = join(import.meta.dirname, '../..');
const DOCS = [
  'packages/rx-adapter-sqliteai/README.md',
  'website/docs/adapters/sqliteai.md',
  'website/i18n/en/docusaurus-plugin-content-docs/current/adapters/sqliteai.md'
];

for (const file of DOCS) {
  test(`${file} 在第一个小节之前写明上游的许可并指到许可文件，安装命令写的是 peer 那一版`, () => {
    const text = readFileSync(join(WORKSPACE, file), 'utf8');
    const opening = text.slice(0, text.indexOf('\n## '));
    assert.match(opening, /Elastic License 2\.0/);
    assert.ok(opening.includes('https://github.com/sqliteai/sqlite-wasm/blob/main/sqlite-wasm/LICENSE.md'));
    assert.ok(text.includes(`${UPSTREAM}@${manifest.peerDependencies[UPSTREAM]}`));
  });
}
