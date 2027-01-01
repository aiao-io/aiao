import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import { WA_SQLITE_ROOT } from '../../packages/rx-adapter-wa-sqlite/vendor-wa-sqlite.mjs';

const root = resolve(import.meta.dirname, '../..');
const guides = 'website/i18n/en/docusaurus-plugin-content-docs/current';
const frameworks = ['angular', 'react', 'vue'];

function examples(path) {
  const markdown = readFileSync(join(root, path), 'utf8');
  const blocks = [...markdown.matchAll(/^```(ts|typescript|tsx|vue)\n([\s\S]*?)^```$/gm)];
  assert.ok(blocks.length, `Missing TypeScript examples in ${path}`);
  return blocks.map(([, language, body]) =>
    language === 'vue' ? /<script\b[^>]*>([\s\S]*?)<\/script\s*[^>]*>/i.exec(body)[1] : body
  );
}

test('英文入门文档和核心与首批适配器包 README 的示例符合工作区类型签名', t => {
  const temporaryRoot = join(root, 'tmp');
  mkdirSync(temporaryRoot, { recursive: true });
  const directory = mkdtempSync(join(temporaryRoot, 'english-examples-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const write = (name, text) => {
    const path = join(directory, name);
    writeFileSync(path, text);
    return path;
  };
  const fixture = write(
    'context.d.ts',
    `
    declare const database: import('@aiao/rx').AiaoRx;
    declare const rx: typeof database;
    declare const runtime: import('@aiao/rx-i18n').I18n;
    declare const metadata: import('@aiao/rx').EntityMetadata;
    declare const catalogs: import('@aiao/rx-i18n').MessageCatalog[];
    declare const Todo: typeof import('./getting-started').Todo;
    type Todo = InstanceType<typeof Todo>;
    declare const defineProps: typeof import('vue').defineProps;
    declare class AppComponent {}
    declare function App(): import('react').ReactElement;
    declare function TodoList(): import('react').ReactElement;
  `
  );
  write('database.ts', "export declare const database: import('@aiao/rx').AiaoRx;");
  const complete = [
    ['README.md', 'root'],
    ['packages/rx/README.md', 'core'],
    [`${guides}/getting-started/README.md`, 'getting-started']
  ];
  const files = [fixture, ...complete.map(([path, name]) => write(`${name}.ts`, examples(path).join('\n')))];
  const partial = [
    ...[
      'model',
      'i18n',
      'admin',
      'adapter-wa-sqlite',
      'adapter-pglite',
      ...frameworks,
      ...frameworks.map(name => `i18n-${name}`)
    ].map(name => `packages/rx-${name}/README.md`),
    `${guides}/getting-started/install.md`,
    `${guides}/i18n/README.md`,
    `${guides}/plugins/authoring.md`,
    ...['model-definition', 'model-query', 'model-mutation'].map(section => `${guides}/${section}/README.md`),
    `${guides}/model-query/query-realtime.md`,
    ...frameworks.map(name => `${guides}/frameworks/${name}.md`)
  ];
  for (const path of partial) {
    examples(path).forEach((code, i) =>
      files.push(write(`${path.replaceAll('/', '-')}-${i}.tsx`, `${code}\nexport {};`))
    );
  }
  const base = ts.readConfigFile(join(root, 'tsconfig.base.json'), ts.sys.readFile).config.compilerOptions;
  const { options, errors } = ts.convertCompilerOptionsFromJson(
    {
      ...base,
      composite: false,
      noEmit: true,
      emitDeclarationOnly: false,
      module: 'esnext',
      moduleResolution: 'bundler',
      jsx: 'react-jsx',
      noUnusedLocals: false
    },
    root
  );
  assert.deepEqual(errors, []);
  const program = ts.createProgram(files, options);
  const diagnostics = files.flatMap(path => {
    const file = program.getSourceFile(path);
    return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)];
  });
  assert.equal(
    ts.formatDiagnostics(diagnostics, {
      getCurrentDirectory: () => root,
      getNewLine: () => '\n',
      getCanonicalFileName: name => name
    }),
    ''
  );
});

for (const [language, path] of [
  ['中文', 'website/docs/getting-started/install.md'],
  ['英文', `${guides}/getting-started/install.md`]
]) {
  test(`${language}安装页的复制脚本从装好的适配器里取到两个 WASM 文件`, t => {
    const guide = readFileSync(join(root, path), 'utf8');
    const script = [...guide.matchAll(/^```javascript\n([\s\S]*?)^```$/gm)]
      .map(([, body]) => body)
      .find(body => body.includes('copyFileSync'));
    assert.ok(script, '安装页缺少可执行的 WASM 复制示例');

    // 照使用方装好的样子搭，必须放在仓库外面：在仓库里会顺着上级目录解析到只有开发时才装的 wa-sqlite
    const app = mkdtempSync(join(tmpdir(), 'install-guide-'));
    t.after(() => rmSync(app, { recursive: true, force: true }));
    const adapter = join(app, 'node_modules/@aiao/rx-adapter-wa-sqlite');
    const manifest = join(root, 'packages/rx-adapter-wa-sqlite/package.json');
    const { exports } = JSON.parse(readFileSync(manifest, 'utf8'));
    const engines = ['wa-sqlite-async.wasm', 'wa-sqlite.wasm'];
    for (const file of engines) {
      const published = join(adapter, exports[`./${file}`]);
      mkdirSync(dirname(published), { recursive: true });
      copyFileSync(join(WA_SQLITE_ROOT, 'dist', file), published);
    }
    copyFileSync(manifest, join(adapter, 'package.json'));

    writeFileSync(join(app, 'copy-wa-sqlite.mjs'), script);
    execFileSync(process.execPath, ['copy-wa-sqlite.mjs'], { cwd: app });
    assert.deepEqual(readdirSync(join(app, 'public/wa-sqlite')).sort(), engines);
    for (const file of engines) {
      assert.deepEqual(
        readFileSync(join(app, 'public/wa-sqlite', file)),
        readFileSync(join(WA_SQLITE_ROOT, 'dist', file))
      );
    }
  });
}
