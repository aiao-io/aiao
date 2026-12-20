import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { generateLlms, KNOWLEDGE_PATH, LLMS_LIMITS, renderLlms } from './generate-llms.mjs';

const knowledge = {
  version: 'v1.2.3',
  digest: 'digest',
  delivery: {
    packages: [
      {
        name: '@aiao/rx',
        description: '核心',
        role: 'core',
        slots: [],
        hosts: ['node'],
        framework: null,
        version: '1.2.3',
        homepage: 'https://docs.aiao.io/docs/getting-started'
      },
      {
        name: '@aiao/rx-adapter-pglite',
        description: '本地后端',
        role: 'backend',
        slots: ['local'],
        hosts: ['node'],
        framework: null,
        version: '1.2.3',
        homepage: 'https://docs.aiao.io/docs/adapters/pglite',
        notes: '仅 memory 存储'
      },
      {
        name: '@aiao/rx-react',
        description: 'React 绑定',
        role: 'binding',
        slots: [],
        hosts: ['browser'],
        framework: 'react',
        version: '1.2.3',
        homepage: null
      },
      {
        name: '@aiao/rxdb-adapter-desktop',
        description: '已移除的桌面后端',
        role: 'backend',
        slots: ['local'],
        hosts: ['electron'],
        framework: null,
        version: '1.2.3',
        homepage: 'docs/adapters/desktop',
        retired: true
      }
    ],
    scenarios: [
      {
        description: '纯本地',
        packages: ['@aiao/rx', '@aiao/rx-adapter-pglite'],
        slots: { local: '@aiao/rx-adapter-pglite' },
        plugins: [],
        timing: ['use-before-connect']
      },
      {
        description: 'HTTP QueryCache',
        packages: ['@aiao/rx'],
        slots: {},
        plugins: [{ factory: 'aiaoRxPluginHistory' }, { factory: 'aiaoRxPluginQueryCache' }],
        timing: []
      }
    ]
  },
  development: {
    packages: [
      { name: '@aiao/rx-model', description: '开发包' },
      { name: '@aiao/rx', description: '核心' },
      { name: '@aiao/rx-adapter-pglite', description: '本地后端' }
    ]
  },
  sample: {
    install: 'pnpm add @aiao/rx@^1.2.3 @aiao/rx-adapter-pglite@^1.2.3',
    devInstall: 'pnpm add -D typescript@~6.0.3',
    source: 'console.log("offline");'
  }
};

const docs = [
  { relativePath: 'getting-started/install.md', source: '---\ntitle: 安装\n---\n\n# 安装\n\n```ts\nconst x = 1;\n```' }
];

/** 手册、`api/` 根下的落地页与 TypeDoc 的 `_media`，加上两个包的 API 页。 */
const docsWithApi = [
  ...docs,
  { relativePath: 'api/README.md', source: '# API 文档\n\n| 包 | 说明 |' },
  { relativePath: 'api/_media/headless.md', source: '# 无头组件' },
  { relativePath: 'api/rx/README.md', source: '# rx\n\n核心包 API' },
  {
    relativePath: 'api/rx/classes/AiaoRx.md',
    source: '---\ntitle: AiaoRx\n---\n\n# 类：AiaoRx\n\n```ts\nnew AiaoRx(options);\n```'
  },
  { relativePath: 'api/rx-adapter-pglite/README.md', source: '# rx-adapter-pglite\n\nPGlite 后端' }
];

const render = (overrides = {}) => renderLlms({ siteUrl: 'https://docs.example.test/', knowledge, docs, ...overrides });

test('links use the configured site and keep only the homepage path; unpublished packages get no install command', () => {
  const rendered = render();
  assert.match(rendered.index, /https:\/\/docs\.example\.test\/docs\/getting-started/);
  assert.match(rendered.index, /https:\/\/docs\.example\.test\/docs\/adapters\/pglite/);
  assert.match(rendered.index, /https:\/\/docs\.example\.test\/docs\/frameworks\/react\//);
  assert.match(rendered.index, /https:\/\/docs\.example\.test\/docs\/adapters\/desktop/);
  assert.match(rendered.index, /手册全文：https:\/\/docs\.example\.test\/llms-full\.txt/);
  assert.doesNotMatch(rendered.index, /rxdb\.netlify\.app/);
  assert.match(rendered.index, /@aiao\/rx-model.*未发布/);
  assert.doesNotMatch(rendered.index, /pnpm add @aiao\/rx-model/);
  assert.match(rendered.index, /只为发布标签 `v1\.2\.3` 中的包/);
  assert.match(rendered.full, /# 安装/);
  assert.match(rendered.full, /const x = 1;/);
  assert.ok(rendered.indexBytes > 0);
  assert.ok(rendered.fullBytes > rendered.indexBytes);
});

test('baseUrl prefixes every site link', () => {
  const rendered = render({ siteUrl: 'https://docs.example.test/rx/' });
  assert.match(rendered.index, /https:\/\/docs.example.test\/rx\/docs\/adapters\/pglite/);
  assert.match(rendered.index, /https:\/\/docs.example.test\/rx\/llms-full\.txt/);
});

test('retired packages and notes are marked; plugins render as an unordered set', () => {
  const rendered = render();
  assert.match(rendered.index, /rxdb-adapter-desktop[\s\S]*?状态：已从仓库移除，`v1\.2\.3` 之后不再发布/);
  assert.match(rendered.index, /rx-adapter-pglite[\s\S]*?备注：仅 memory 存储/);
  assert.match(rendered.index, /插件（顺序不限）：`aiaoRxPluginHistory`、`aiaoRxPluginQueryCache`/);
  assert.doesNotMatch(rendered.index, /→/);
});

test('unknown roles fail instead of falling back', () => {
  const broken = structuredClone(knowledge);
  broken.delivery.packages[0].role = 'mystery';
  assert.throws(() => render({ knowledge: broken }), /@aiao\/rx: 未知角色 mystery/);
});

test('UTF-8 byte limits fail instead of truncating Chinese or code blocks', () => {
  assert.throws(() => render({ limits: { ...LLMS_LIMITS, indexBytes: 10 } }), /llms\.txt 超出 UTF-8 上限/);
  assert.throws(() => render({ limits: { ...LLMS_LIMITS, fullBytes: 10 } }), /llms-full\.txt 超出 UTF-8 上限/);
  assert.throws(
    () => render({ docs: docsWithApi, limits: { ...LLMS_LIMITS, shardBytes: 10 } }),
    /llms-api\/rx\.txt 超出 UTF-8 上限：\d+ > 10/
  );
});

test('API pages move into one shard per package; manuals, the API landing page and media stay in llms-full.txt', () => {
  const rendered = render({ docs: docsWithApi });
  assert.deepEqual(
    rendered.shards.map(shard => shard.path),
    ['llms-api/rx.txt', 'llms-api/rx-adapter-pglite.txt']
  );
  assert.match(rendered.full, /## getting-started\/install\.md/);
  assert.match(rendered.full, /## api\/README\.md/);
  assert.match(rendered.full, /## api\/_media\/headless\.md/);
  assert.doesNotMatch(rendered.full, /类：AiaoRx|核心包 API|PGlite 后端/);
  const [rx, pglite] = rendered.shards;
  assert.match(rx.text, /^# Aiao API 全文：rx\n/);
  assert.match(rx.text, /发布版本：`v1\.2\.3`/);
  assert.match(rx.text, /事实摘要：`digest`/);
  assert.match(rx.text, /## api\/rx\/classes\/AiaoRx\.md\n\n# 类：AiaoRx\n\n```ts\nnew AiaoRx\(options\);\n```/);
  assert.doesNotMatch(rx.text, /title: AiaoRx|PGlite 后端/);
  assert.equal(rx.bytes, Buffer.byteLength(rx.text, 'utf8'));
  assert.match(pglite.text, /## api\/rx-adapter-pglite\/README\.md\n\n# rx-adapter-pglite\n\nPGlite 后端/);
  const outputs = [rendered.full, ...rendered.shards.map(shard => shard.text)];
  for (const doc of docsWithApi) {
    const heading = `## ${doc.relativePath}\n`;
    const copies = outputs.reduce((count, text) => count + text.split(heading).length - 1, 0);
    assert.equal(copies, 1, `${doc.relativePath} 应恰好出现一次`);
  }
});

test('the index lists every shard under the configured site and baseUrl', () => {
  const rendered = render({ docs: docsWithApi, siteUrl: 'https://docs.example.test/rx/' });
  assert.match(rendered.index, /## API 全文分片/);
  assert.match(rendered.index, /- `rx`：https:\/\/docs\.example\.test\/rx\/llms-api\/rx\.txt\n/);
  assert.match(
    rendered.index,
    /- `rx-adapter-pglite`：https:\/\/docs\.example\.test\/rx\/llms-api\/rx-adapter-pglite\.txt\n/
  );
  assert.match(rendered.full, /https:\/\/docs\.example\.test\/rx\/llms-api\/rx\.txt/);
  assert.match(rendered.shards[0].text, /索引见 https:\/\/docs\.example\.test\/rx\/llms\.txt/);
  assert.doesNotMatch(render().index, /API 全文分片/);
});

test('generation reads the committed knowledge only, without git', async () => {
  const root = await mkdtemp(join(tmpdir(), 'llms-root-'));
  try {
    const file = join(root, KNOWLEDGE_PATH);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(knowledge));
    for (const doc of docsWithApi) {
      const target = join(root, 'website/docs', doc.relativePath);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, doc.source);
    }
    const outDir = join(root, 'out');
    generateLlms({ root, outDir, siteUrl: 'https://docs.example.test/' });
    assert.match(await readFile(join(outDir, 'llms.txt'), 'utf8'), /发布版本：`v1\.2\.3`/);
    assert.match(await readFile(join(outDir, 'llms-full.txt'), 'utf8'), /## getting-started\/install\.md/);
    assert.match(await readFile(join(outDir, 'llms-api/rx.txt'), 'utf8'), /## api\/rx\/classes\/AiaoRx\.md/);
    assert.match(
      await readFile(join(outDir, 'llms-api/rx-adapter-pglite.txt'), 'utf8'),
      /## api\/rx-adapter-pglite\/README\.md/
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
