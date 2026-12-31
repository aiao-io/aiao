import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createPlatform, isManifest, isVersionFile, readPlatform } from './platform.mjs';

const candidate = { tag: 'v0.1.0-rc.1', version: '0.1.0-rc.1', commit: 'c'.repeat(40) };
const platform = createPlatform([
  { name: '@aiao/rx', private: false },
  { name: '@aiao/utils', private: false },
  { name: '@aiao/rx-collaboration', private: true }
]);
const manifest = dependencies => JSON.stringify({ name: 'app', dependencies });
const problems = files => platform.versionProblems(new Map(Object.entries(files)), candidate);

test('平台包名取自本仓库的 packages，私有的协作包也在内', () => {
  const names = readPlatform(fileURLToPath(new URL('../..', import.meta.url)));
  assert.deepEqual(names.mentions('package.json', '{"@aiao/rx":"1","@aiao/rx-collaboration":"file:x.tgz"}'), [
    '@aiao/rx',
    '@aiao/rx-collaboration'
  ]);
  const old = ['@aiao/rxdb', '@aiao/rxdb-i18n-react', '@aiao/rxdb-plugin-board', '@aiao/rxdb-plugin-p2p'];
  assert.deepEqual(names.mentions('package.json', JSON.stringify(old)), old);
});

test('只看清单文件，不看装进仓库的依赖', () => {
  assert.equal(isManifest('package.json'), true);
  assert.equal(isManifest('apps/desktop/src-tauri/Cargo.toml'), true);
  assert.equal(isManifest('node_modules/@aiao/rx/package.json'), false);
  assert.equal(isManifest('apps/web/node_modules/@aiao/rx/package.json'), false);
  assert.equal(isManifest('docs/package.json.md'), false);
  for (const path of [
    'package.json',
    'pnpm-lock.yaml',
    'a/package-lock.json',
    'a/Cargo.lock',
    'yarn.lock',
    'bun.lock'
  ]) {
    assert.equal(isVersionFile(path), true, path);
  }
  assert.equal(isVersionFile('src/index.ts'), false);
});

test('扫描认出平台包：依赖、别名、覆盖项与改名前的包名都算', () => {
  assert.deepEqual(platform.mentions('package.json', manifest({ '@aiao/rx': '^0.0.33' })), ['@aiao/rx']);
  assert.deepEqual(platform.mentions('package.json', manifest({ rx: 'npm:@aiao/rx@0.0.33' })), ['@aiao/rx']);
  assert.deepEqual(platform.mentions('package.json', '{"pnpm":{"overrides":{"@aiao/utils":"0.0.33"}}}'), [
    '@aiao/utils'
  ]);
  // 改名前的包名
  assert.deepEqual(platform.mentions('package.json', manifest({ '@aiao/rxdb': '0.0.25' })), ['@aiao/rxdb']);
  assert.deepEqual(platform.mentions('package.json', manifest({ '@aiao/rxdb-collaboration': '0.0.25' })), [
    '@aiao/rxdb-collaboration'
  ]);
});

test('同一作用域下别的包、名字只是前缀相同的包不算', () => {
  assert.deepEqual(platform.mentions('package.json', manifest({ '@aiao/util': '1.0.0', '@aiao/rx-other': '1' })), []);
  assert.deepEqual(
    platform.mentions('package.json', manifest({ '@aiao/rxdb-plugin-bom': '1', '@aiao/rxdbx': '1' })),
    []
  );
  assert.deepEqual(platform.mentions('Cargo.toml', 'serde = "1"\naiao-shell = "1"\n'), []);
});

test('Cargo 依赖认平台的 crate 名', () => {
  const toml = 'aiao-rx-tauri = { git = "https://github.com/aiao-io/aiao", tag = "v0.0.33" }\n';
  assert.deepEqual(platform.mentions('src-tauri/Cargo.toml', toml), ['aiao-rx-tauri']);
});

/** pnpm 锁文件里只有 packages 一节的键决定装的是什么版本。 */
const pnpmLock = entries =>
  [
    "lockfileVersion: '9.0'",
    '',
    'importers:',
    '',
    '  .:',
    '    dependencies:',
    "      '@aiao/rx':",
    '        specifier: 0.0.1',
    '        version: 0.0.1',
    '',
    'packages:',
    '',
    ...entries.flatMap(([key, version]) => [
      `  ${key.startsWith('@') ? `'${key}'` : key}:`,
      '    resolution: {integrity: sha512-x}',
      ...(version ? [`    version: ${version}`] : []),
      ''
    ]),
    'snapshots:',
    '',
    "  '@aiao/rx@0.0.1(vitest@5.1.2)': {}",
    ''
  ].join('\n');

describe('锁文件里的平台版本', () => {
  test('全部是候选版时通过', () => {
    assert.deepEqual(
      problems({
        'package.json': manifest({ '@aiao/rx': '0.1.0-rc.1' }),
        'pnpm-lock.yaml': pnpmLock([['@aiao/rx@0.1.0-rc.1'], ['@aiao/utils@0.1.0-rc.1'], ['rxjs@7.8.2']])
      }),
      []
    );
  });

  test('混着别的平台版本就点名包与版本，间接依赖也算', () => {
    assert.deepEqual(
      problems({
        'package.json': manifest({ '@aiao/rx': '0.1.0-rc.1' }),
        'pnpm-lock.yaml': pnpmLock([['@aiao/rx@0.1.0-rc.1'], ['@aiao/rx@0.1.0-rc.10'], ['@aiao/utils@0.0.33']])
      }),
      ['pnpm-lock.yaml 里有不是 0.1.0-rc.1 的平台包：@aiao/rx@0.1.0-rc.10、@aiao/utils@0.0.33']
    );
  });

  test('pnpm 12 在前面多写一份它自己的依赖，后面那份照样检查', () => {
    const own = pnpmLock([['@pnpm/exe.linux-x64@12.16.1']]);
    const files = { 'package.json': manifest({ '@aiao/rx': '0.1.0-rc.1' }) };
    const lockfile = entries => `---\n${own}\n---\n${pnpmLock(entries)}`;
    assert.deepEqual(problems({ ...files, 'pnpm-lock.yaml': lockfile([['@aiao/rx@0.1.0-rc.1']]) }), []);
    assert.deepEqual(problems({ ...files, 'pnpm-lock.yaml': lockfile([['@aiao/rx@0.0.33']]) }), [
      'pnpm-lock.yaml 里有不是 0.1.0-rc.1 的平台包：@aiao/rx@0.0.33'
    ]);
  });

  test('npm 锁文件同样检查，嵌套安装的旧版本也算', () => {
    const packages = {
      '': { dependencies: { '@aiao/rx': '0.1.0-rc.1' } },
      'node_modules/@aiao/rx': { version: '0.1.0-rc.1' },
      'node_modules/other/node_modules/@aiao/utils': { version: '0.0.33' }
    };
    assert.deepEqual(
      problems({
        'package.json': manifest({ '@aiao/rx': '0.1.0-rc.1' }),
        'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages })
      }),
      ['package-lock.json 里有不是 0.1.0-rc.1 的平台包：@aiao/utils@0.0.33']
    );
  });

  test('清单里用到的包在锁文件里找不到，也不放行', () => {
    assert.deepEqual(
      problems({
        'apps/web/package.json': manifest({ '@aiao/rx': 'link:../rx', '@aiao/utils': '0.1.0-rc.1' }),
        'pnpm-lock.yaml': pnpmLock([['@aiao/utils@0.1.0-rc.1']])
      }),
      ['apps/web/package.json 用到 @aiao/rx，pnpm-lock.yaml 里没有从 npm 装它的记录']
    );
  });

  test('改名前的包名也核对版本', () => {
    assert.deepEqual(
      problems({
        'package.json': manifest({ '@aiao/rx': '0.1.0-rc.1' }),
        'pnpm-lock.yaml': pnpmLock([['@aiao/rx@0.1.0-rc.1'], ['@aiao/rxdb-collaboration@0.0.29']])
      }),
      ['pnpm-lock.yaml 里有不是 0.1.0-rc.1 的平台包：@aiao/rxdb-collaboration@0.0.29']
    );
  });

  test('不认识的锁文件与格式一律拦下，只用别名装的也一样', () => {
    const alias = { 'package.json': manifest({ rx: 'npm:@aiao/rx@0.0.30' }), 'yarn.lock': '' };
    assert.match(problems(alias)[0], /yarn\.lock.*不认识/);
    const files = { 'package.json': manifest({ '@aiao/rx': '0.1.0-rc.1' }) };
    assert.match(problems({ ...files, 'yarn.lock': '' })[0], /yarn\.lock.*不认识/);
    assert.match(problems({ ...files, 'pnpm-lock.yaml': "lockfileVersion: '6.0'\n" })[0], /pnpm-lock\.yaml.*不认识/);
    assert.match(problems({ ...files, 'package-lock.json': '{"lockfileVersion":1}' })[0], /package-lock\.json.*不认识/);
  });
});

describe('没有锁文件的仓库', () => {
  test('只写死候选版才算，范围版本装到的可能是别的版本', () => {
    assert.deepEqual(problems({ 'package.json': manifest({ '@aiao/rx': '0.1.0-rc.1', react: '^19.0.0' }) }), []);
    assert.deepEqual(problems({ 'package.json': manifest({ '@aiao/rx': '^0.1.0-rc.1', '@aiao/utils': '0.0.30' }) }), [
      'package.json 没有锁文件，平台包要写死 0.1.0-rc.1：@aiao/rx@^0.1.0-rc.1、@aiao/utils@0.0.30'
    ]);
  });

  test('写在别名或覆盖项里的看不出装了哪个版本，直接依赖写死了也不放行', () => {
    const message = name => `package.json 没有锁文件，直接依赖以外还提到 ${name}：别名和覆盖项会换掉实际装的版本`;
    const pinned = { '@aiao/rx': '0.1.0-rc.1', '@aiao/utils': '0.1.0-rc.1' };
    const check = content => problems({ 'package.json': JSON.stringify(content) });
    assert.deepEqual(check({ dependencies: { rx: 'npm:@aiao/rx@0.0.30' } }), [message('@aiao/rx')]);
    assert.deepEqual(check({ dependencies: pinned, overrides: { '@aiao/utils': '0.0.30' } }), [message('@aiao/utils')]);
    assert.deepEqual(check({ dependencies: pinned, pnpm: { overrides: { 'app>@aiao/rx': '0.0.30' } } }), [
      message('@aiao/rx')
    ]);
  });
});

describe('以文件交付的协作包', () => {
  const file = version => `@aiao/rx-collaboration@file:vendor/aiao-rx-collaboration-${version}.tgz`;
  const check = version =>
    problems({
      'package.json': manifest({ '@aiao/rx-collaboration': `file:vendor/aiao-rx-collaboration-${version}.tgz` }),
      'pnpm-lock.yaml': pnpmLock([[file(version), version]])
    });

  test('从候选标签打出的包通过', () => {
    assert.deepEqual(check('0.1.0-rc.1-file.h4e3f6910e1'), []);
  });

  test('带「未发布」标记的包点名拦下', () => {
    assert.deepEqual(check('0.1.0-rc.1-unreleased.h4e3f6910e1'), [
      'pnpm-lock.yaml 装着带「未发布」标记的包：@aiao/rx-collaboration@0.1.0-rc.1-unreleased.h4e3f6910e1'
    ]);
  });

  test('从别的版本打出的包点名拦下', () => {
    assert.deepEqual(check('0.0.33-file.h4e3f6910e1'), [
      'pnpm-lock.yaml 里有不是 0.1.0-rc.1 的平台包：@aiao/rx-collaboration@0.0.33-file.h4e3f6910e1'
    ]);
  });

  test('文件改了名也认包里写的版本', () => {
    const key = file('0.1.0-rc.1-file.h4e3f6910e1');
    assert.deepEqual(
      problems({
        'package.json': manifest({ '@aiao/rx-collaboration': 'file:vendor/x.tgz' }),
        'pnpm-lock.yaml': pnpmLock([[key, '0.1.0-rc.1-unreleased.h4e3f6910e1']])
      }),
      ['pnpm-lock.yaml 装着带「未发布」标记的包：@aiao/rx-collaboration@0.1.0-rc.1-unreleased.h4e3f6910e1']
    );
  });
});

describe('Rust 依赖', () => {
  const toml = 'aiao-rx-tauri = { git = "https://github.com/aiao-io/aiao", tag = "v0.1.0-rc.1" }\n';
  const lock = (tag, commit) =>
    [
      'version = 4',
      '',
      '[[package]]',
      'name = "aiao-rx-tauri"',
      'version = "0.0.25"',
      `source = "git+https://github.com/aiao-io/aiao?tag=${tag}#${commit}"`,
      '',
      '[[package]]',
      'name = "serde"',
      'version = "1.0.0"',
      ''
    ].join('\n');

  test('锁定的提交就是候选标签的提交时通过', () => {
    assert.deepEqual(problems({ 'a/Cargo.toml': toml, 'a/Cargo.lock': lock(candidate.tag, candidate.commit) }), []);
  });

  test('锁在别的提交上就点名', () => {
    assert.deepEqual(problems({ 'a/Cargo.toml': toml, 'a/Cargo.lock': lock('v0.0.33', 'f'.repeat(40)) }), [
      `a/Cargo.lock 的 aiao-rx-tauri 锁在提交 ffffffff，候选版 v0.1.0-rc.1 是 cccccccc`
    ]);
  });

  test('没有锁文件，或锁文件里没有它，不放行', () => {
    assert.deepEqual(problems({ 'a/Cargo.toml': toml }), ['a/Cargo.toml 用到 aiao-rx-tauri，旁边没有 Cargo.lock']);
    assert.deepEqual(problems({ 'a/Cargo.toml': toml, 'Cargo.lock': 'version = 4\n' }), [
      'a/Cargo.toml 用到 aiao-rx-tauri，Cargo.lock 里没有它'
    ]);
  });
});

test('登记成使用方、却没有用到平台包，也要停下', () => {
  assert.deepEqual(problems({ 'package.json': manifest({ react: '19.0.0' }) }), ['没有用到任何平台包，核对清单']);
});
