import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  contentVersion,
  deploymentFiles,
  edgeBundle,
  installBaselines,
  installSql,
  packageProblems,
  packedFixtures,
  packedManifest,
  packedStackFiles,
  packedStyles,
  unreleasedAdvice,
  unreleasedMark
} from '../scripts/package-manifest.mjs';
import { teamScripts } from '../src/server/install.js';
import { platformScripts } from '../src/server/platform-sql.js';

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const source = read('../package.json');
const options = { version: '0.0.31-file.habc', platformVersion: '0.0.31' };
const manifest = packedManifest(source, options);

describe('仓库里的 package.json', () => {
  const targets = Object.entries(source.exports as Record<string, string | Record<string, string>>).filter(
    (item): item is [string, Record<string, string>] => typeof item[1] !== 'string'
  );

  it('每个入口照其他包的约定写：源码条件排第一、指向存在的 .ts，其余指向 build 产出的同名文件', () => {
    expect(targets.map(([entry]) => entry)).toEqual(expect.arrayContaining(['.', './server', './testing/e2e']));
    for (const [entry, target] of targets) {
      expect(Object.keys(target), entry).toEqual(['@aiao/source', 'types', 'import', 'default']);
      const file = target['@aiao/source'];
      expect(existsSync(new URL(`../${file}`, import.meta.url)), `${entry}: ${file}`).toBe(true);
      const built = file.replace(/^\.\/src\//, './dist/').replace(/\.ts$/, '');
      expect(target, entry).toMatchObject({ types: `${built}.d.ts`, import: `${built}.js`, default: `${built}.js` });
    }
    const { import: main, types } = targets.find(([entry]) => entry === '.')![1];
    expect(source).toMatchObject({ main, types });
  });

  it('声明安装、启动与跑全栈用例三个命令，指向 build 产出或包里的脚本，源码都带 shebang', () => {
    expect(source.bin).toEqual({
      'rx-admin-collaboration': './dist/server/bootstrap.js',
      'rx-admin-collaboration-e2e': './scripts/e2e.mjs',
      'rx-admin-collaboration-serve': './dist/server/main.js'
    });
    for (const file of Object.values(source.bin as Record<string, string>)) {
      const written = file.replace(/^\.\/dist\/(.*)\.js$/, './src/$1.ts');
      expect(readFileSync(new URL(`../${written}`, import.meta.url), 'utf8'), file).toMatch(
        /^#!\/usr\/bin\/env node\n/
      );
    }
  });
});

describe('打包后的 package.json', () => {
  it('入口全部指向编译产物与类型声明，不再指向 .ts 源码', () => {
    for (const [entry, target] of Object.entries(manifest.exports)) {
      if (typeof target === 'string') continue;
      expect(Object.keys(target as object), entry).toEqual(['types', 'import', 'default']);
      const { types, import: module } = target as { types: string; import: string };
      expect(types, entry).toMatch(/^\.\/dist\/.*\.d\.ts$/);
      expect(module, entry).toMatch(/^\.\/dist\/.*\.js$/);
    }
    expect(manifest.main).toBe('./dist/index.js');
    expect(manifest.types).toBe('./dist/index.d.ts');
  });

  it('入口一个不少，五个测试入口、用例清单与起栈命令的脚本也在内；带三个命令', () => {
    expect(Object.keys(manifest.exports)).toEqual(Object.keys(source.exports));
    expect(Object.keys(manifest.exports).filter(entry => entry.startsWith('./testing'))).toEqual([
      './testing',
      './testing/e2e',
      './testing/server',
      './testing/fixtures',
      './testing/source',
      './testing/cases.json',
      './testing/stack'
    ]);
    expect(manifest.bin).toEqual(source.bin);
  });

  it('只有测试入口要的库是可选 peer，不限版本：不用测试入口的应用装着哪个版本都不冲突', () => {
    const libraries = ['@playwright/test', 'happy-dom', 'typescript', 'vitest'];
    const optional = ['@aiao/rx-adapter-pglite', ...libraries];
    expect(manifest.peerDependenciesMeta).toEqual(Object.fromEntries(optional.map(name => [name, { optional: true }])));
    expect(manifest.peerDependencies['@aiao/rx-adapter-pglite']).toBe('0.0.31');
    for (const name of libraries) expect(manifest.peerDependencies[name], name).toBe('*');
  });

  it('@aiao/*、supabase-js 与 rxjs 是 peer，使用方不会装出两份；没有任何 workspace: 依赖', () => {
    const platform = Object.keys(source.dependencies).filter(name => name.startsWith('@aiao/'));
    for (const name of platform) expect(manifest.peerDependencies[name], name).toBe('0.0.31');
    expect(manifest.peerDependencies).toHaveProperty('@supabase/supabase-js');
    expect(manifest.peerDependencies).toHaveProperty('rxjs');
    expect(Object.keys(manifest.dependencies)).toEqual(['@types/pg', '@ui-sdk/core', '@ui-sdk/web', 'pg', 'tslib']);
    expect(JSON.stringify(manifest)).not.toContain('workspace:');
    expect(manifest).not.toHaveProperty('devDependencies');
  });

  it('服务端入口的类型声明引用 pg 的类型：@types/pg 随包带上，版本与仓库根一致', () => {
    const root = read('../../../package.json').devDependencies;
    expect(manifest.dependencies['@types/pg']).toBe(root['@types/pg']);
  });

  it('声明 rx-model 包根要用的表格库', () => {
    const model = read('../../rx-model/package.json').peerDependencies;
    for (const name of ['@visactor/vtable', '@visactor/vtable-editors'])
      expect(manifest.peerDependencies[name], name).toBe(model[name]);
  });

  it('不会被误发到 npm', () => {
    expect(manifest.private).toBe(true);
  });
});

describe('包内容核对', () => {
  const migrations = readdirSync(fileURLToPath(new URL('../supabase/migrations', import.meta.url)));
  const complete = [
    'package.json',
    'README.md',
    'tailwind.css',
    'public/collaboration-sw.js',
    ...installBaselines,
    ...deploymentFiles,
    edgeBundle,
    ...packedStackFiles.map(file => `docker/${file}`),
    'docker/sql/01-rx-system-tables.sql',
    'docker/sql/02-rx-sync-functions.sql',
    'docker/sql/04-rx-utils-functions.sql',
    'docker/sql/production/rx-change-grants.sql',
    'docker/sql/production/rx-change-log-rebuild.sql',
    'docker/sql/production/rx-change-log-downgrade.sql',
    'docker/sql/production/rx-sync-access-upgrade.sql',
    ...migrations.map(name => `supabase/migrations/${name}`),
    ...Object.values(manifest.exports).flatMap(target =>
      typeof target === 'string' ?
        [target.slice(2)]
      : Object.values(target as Record<string, string>).map(v => v.slice(2))
    ),
    ...Object.values(manifest.bin as Record<string, string>).map(value => value.slice(2))
  ];
  /** 核对这些文件；`texts` 给出其中几个的内容，其余是空文件。 */
  const problems = (files: string[], texts: Record<string, string> = {}) =>
    packageProblems(
      manifest,
      new Map([...files, ...Object.keys(texts)].map(file => [file, texts[file] ?? ''])),
      migrations
    );

  it('齐全时没有问题', () => {
    expect(problems(complete)).toEqual([]);
  });
  it('缺迁移、缺入口文件、忘了生成用例清单时逐个报出', () => {
    const missing = [`supabase/migrations/${migrations[0]}`, 'dist/server/index.js', 'dist/cases.testing.json'];
    expect(problems(complete.filter(file => !missing.includes(file)))).toEqual(
      expect.arrayContaining(missing.map(file => `missing ${file}`))
    );
  });
  it('缺任何一份平台 SQL 都报出：首次安装与升级用到的，还有退回旧版用的', () => {
    const used = [...platformScripts.first, ...platformScripts.upgrade, 'production/rx-change-log-downgrade.sql'];
    expect(problems([])).toEqual(expect.arrayContaining(used.map(script => `missing docker/sql/${script}`)));
  });
  it('打包前要核对的 SQL 盖住安装会执行的每一份：随包的平台 SQL，和从 `@aiao/rx-plugin-team` 读的团队 SQL', () => {
    const platform = [...platformScripts.first, ...platformScripts.upgrade, 'production/rx-change-log-downgrade.sql'];
    const used = [
      ...platform.map(script => `docker/sql/${script}`),
      ...teamScripts.map(script => `packages/rx-plugin-team/${script}`)
    ];
    expect([...installSql].sort()).toEqual([...new Set(used)].sort());
  });
  it('缺任何一份安装基线都报出', () => {
    expect(installBaselines).toEqual(['supabase/install-baseline.json', 'supabase/install-baseline-host.json']);
    for (const file of installBaselines)
      expect(problems(complete.filter(name => name !== file))).toContain(`missing ${file}`);
  });
  it('缺任何一份部署用的文件都报出：函数的入口与打好的产物、本机主服务、回滚说明', () => {
    const files = [...deploymentFiles, edgeBundle];
    expect(files.toSorted()).toEqual([
      'scripts/edge-runtime/main/index.ts',
      'supabase/functions/admin-collaboration/dist/collaboration.js',
      'supabase/functions/admin-collaboration/index.ts',
      'supabase/migrations.json'
    ]);
    for (const file of files) expect(problems(complete.filter(name => name !== file))).toEqual([`missing ${file}`]);
  });
  it('缺一次性栈的任何一个文件都报出：起栈命令按 compose 与脚本里写的位置找它们', () => {
    for (const file of packedStackFiles)
      expect(problems(complete.filter(name => name !== `docker/${file}`))).toEqual([`missing docker/${file}`]);
  });
  it('带上商城的任何一个文件都报出：它是应用的，不随包交付（US-344 AC#10）', () => {
    const shop = ['shop/install-baseline.json', 'shop/migrations/202612130284_orders.sql', 'shop/fixtures.mjs'];
    expect(problems([...complete, ...shop])).toEqual(shop.map(file => `unexpected ${file}`));
  });
  it('混进用例、没有测试入口用到的测试助手与夹具、.ts 源码时报出', () => {
    const extra = [
      'dist/client/x.spec.js',
      'dist/server/y.testing.js',
      'dist/server/edge-fixture.js',
      'scripts/pack.mjs',
      'tests/fixtures/other.json',
      'src/index.ts'
    ];
    expect(problems([...complete, ...extra]).sort()).toEqual(extra.map(file => `unexpected ${file}`).sort());
  });
});

describe('测试助手与夹具只能从 ./testing* 入口走到', () => {
  const reads = (file: string) => `readFileSync(new URL('${file}', import.meta.url), 'utf8');`;
  /** 只看引用关系：入口与命令写成给出的内容，核对出的问题里去掉安装文件那些。 */
  const problems = (texts: Record<string, string>) =>
    packageProblems(manifest, new Map(Object.entries(texts)), []).filter(line => !line.startsWith('missing '));

  it('测试入口经别的文件用到助手、夹具与夹具文件：通过', () => {
    expect(
      problems({
        'dist/server.testing.js': "export { a } from './server/a.testing.js';",
        'dist/server.testing.d.ts': "export { a } from './server/a.testing.js';",
        'dist/server/a.testing.js': `import './helper.js'; ${reads('../../tests/fixtures/a.json')}`,
        'dist/server/a.testing.d.ts': '',
        'dist/server/helper.js': "import('./realtime-fixture.js');",
        'dist/server/realtime-fixture.js': '',
        // 只在实现里引入，没有一份类型声明引用它的声明
        'dist/server/realtime-fixture.d.ts': '',
        'tests/fixtures/a.json': '{}'
      })
    ).toEqual([]);
  });

  it('只在实现里引入的助手，它的类型声明引用的助手也算用到：两个文件一起编译、一起随包', () => {
    expect(
      problems({
        'dist/server.testing.js': "import './server/a.testing.js';",
        'dist/server/a.testing.js': '',
        'dist/server/a.testing.d.ts': "import type { Summary } from './summary.testing.js';",
        'dist/server/summary.testing.js': '',
        'dist/server/summary.testing.d.ts': ''
      })
    ).toEqual([]);
  });
  const helper = { 'dist/testing.js': "import './a.testing.js';", 'dist/a.testing.js': '' };
  it('起栈命令是测试用的：它与它的入口走得到脚本和夹具，不算正式命令用到了测试文件', () => {
    expect(
      problems({
        'scripts/e2e.mjs': "const commands = { serve: () => import('./browser-server.mjs') };",
        'scripts/browser-server.mjs': "import { startEdgeFunction } from '../dist/server/edge-fixture.js';",
        'dist/server/edge-fixture.js': '',
        'dist/server/edge-fixture.d.ts': ''
      })
    ).toEqual([]);
  });

  it('起栈命令引用的脚本与夹具不在包里时报出是谁引用的', () => {
    const texts = {
      'scripts/e2e.mjs': "const commands = { serve: () => import('./browser-server.mjs') };",
      'scripts/browser-server.mjs': "import { startEdgeFunction } from '../dist/server/edge-fixture.js';"
    };
    expect(packageProblems(manifest, new Map(Object.entries(texts)), [])).toContain(
      'missing dist/server/edge-fixture.js (used by scripts/browser-server.mjs)'
    );
  });

  const reached: [string, Record<string, string>, string][] = [
    [
      '正式命令引用一次性栈的脚本',
      {
        'scripts/e2e.mjs': "import './e2e-fixtures.mjs';",
        'scripts/e2e-fixtures.mjs': '',
        'dist/server/bootstrap.js': "import { fixtureService } from '../../scripts/e2e-fixtures.mjs';"
      },
      'rx-admin-collaboration reaches a test file: dist/server/bootstrap.js -> scripts/e2e-fixtures.mjs'
    ],
    [
      '正式入口按文件名起起栈命令',
      { 'scripts/e2e.mjs': '', 'dist/server/index.js': reads('../../scripts/e2e.mjs') },
      './server reaches a test file: dist/server/index.js -> scripts/e2e.mjs'
    ],
    [
      '正式入口取起栈命令入口的路径，不载入它',
      {
        'scripts/e2e.mjs': '',
        'dist/server/index.js': "const command = import.meta.resolve('@aiao/rx-collaboration/testing/stack');"
      },
      './server reaches a test file: dist/server/index.js -> scripts/e2e.mjs'
    ],
    [
      '正式入口引用只有起栈命令用的夹具',
      {
        'scripts/e2e.mjs': "import '../dist/server/edge-fixture.js';",
        'dist/server/edge-fixture.js': '',
        'dist/server/index.js': "export { startEdgeFunction } from './edge-fixture.js';"
      },
      './server reaches a test file: dist/server/index.js -> dist/server/edge-fixture.js'
    ],
    [
      '隔着一个正式文件引用',
      { ...helper, 'dist/server/index.js': "import './b.js';", 'dist/server/b.js': "export * from '../a.testing.js';" },
      './server reaches a test file: dist/server/index.js -> dist/server/b.js -> dist/a.testing.js'
    ],
    [
      '命令按需载入',
      { ...helper, 'dist/server/main.js': "const load = () => import('../a.testing.js');" },
      'rx-admin-collaboration-serve reaches a test file: dist/server/main.js -> dist/a.testing.js'
    ],
    [
      '引用测试入口自己',
      { 'dist/testing.js': '', 'dist/auth.js': "import { grantsSession } from './testing.js';" },
      './auth reaches a test file: dist/auth.js -> dist/testing.js'
    ],
    [
      '类型声明里引用：编译产物里没有这条引用，使用方的类型检查却要读到它',
      {
        'dist/testing.d.ts': "export * from './a.testing.js';",
        'dist/a.testing.d.ts': '',
        'dist/schema-tools.d.ts': "export declare const tools: import('./a.testing.js').Tools;"
      },
      './schema reaches a test file: dist/schema-tools.d.ts -> dist/a.testing.d.ts'
    ],
    [
      '读夹具文件',
      {
        'dist/testing.js': reads('../tests/fixtures/a.json'),
        'dist/page.js': reads('../tests/fixtures/a.json'),
        'tests/fixtures/a.json': '{}'
      },
      './page reaches a test file: dist/page.js -> tests/fixtures/a.json'
    ],
    [
      '读同目录的文件，地址不以点开头',
      { ...helper, 'dist/page.js': reads('a.testing.js') },
      './page reaches a test file: dist/page.js -> dist/a.testing.js'
    ],
    [
      '按包名引用测试入口',
      { 'dist/testing.js': '', 'dist/testing.d.ts': '', 'dist/auth.js': `import '${manifest.name}/testing';` },
      './auth reaches a test file: dist/auth.js -> dist/testing.js'
    ],
    [
      '类型声明里按包名引用测试入口',
      {
        'dist/testing.js': '',
        'dist/testing.d.ts': '',
        'dist/auth.d.ts': `export type { Helper } from '${manifest.name}/testing';`
      },
      './auth reaches a test file: dist/auth.d.ts -> dist/testing.d.ts'
    ]
  ];
  it.each(reached)('正式入口或命令走到测试文件时报出是哪个入口、经过哪些文件：%s', (_how, texts, problem) => {
    expect(problems(texts)).toEqual([problem]);
  });

  it('网址与绝对路径不当成包里的文件', () => {
    const texts = {
      'dist/page.js': `${reads('https://example.com/a.testing.js')} ${reads('/a.testing.js')} import 'rxjs';`
    };
    expect(packageProblems(manifest, new Map(Object.entries(texts)), []).filter(line => /used by/.test(line))).toEqual(
      []
    );
  });

  it('引用了包里没有的文件时报出是谁引用的', () => {
    const texts = { 'dist/source-checks.testing.js': reads('../tests/fixtures/gone.css') };
    expect(packageProblems(manifest, new Map(Object.entries(texts)), [])).toContain(
      'missing tests/fixtures/gone.css (used by dist/source-checks.testing.js)'
    );
  });

  it('随包的夹具都在仓库里', () => {
    expect(packedFixtures.length).toBeGreaterThan(0);
    for (const file of packedFixtures) expect(existsSync(new URL(`../${file}`, import.meta.url)), file).toBe(true);
  });
});

describe('随包的样式入口', () => {
  const styles = readFileSync(new URL('../tailwind.css', import.meta.url), 'utf8');

  it('扫描编译产物，不扫描测试助手：它们写的类名不进应用的样式', () => {
    const rules = packedStyles(styles)
      .split('\n')
      .filter(line => line.startsWith('@'));
    expect(rules).toEqual(["@source './dist/client/**/*.js';", "@source not './dist/client/**/*.testing.js';"]);
  });

  it('源码里的扫描规则改了写法时停下，不打出一份没有规则的样式', () => {
    expect(() => packedStyles("@source './src/**/*.ts';")).toThrow(/tailwind\.css/);
  });
});

describe('版本号', () => {
  it('随内容变化：内容相同版本相同，内容不同版本不同，且是合法的 semver', () => {
    const one = contentVersion('0.0.31', [['a.js', 'one']]);
    expect(contentVersion('0.0.31', [['a.js', 'one']])).toBe(one);
    expect(contentVersion('0.0.31', [['a.js', 'two']])).not.toBe(one);
    expect(contentVersion('0.0.31', [['b.js', 'one']])).not.toBe(one);
    expect(one).toMatch(/^0\.0\.31-file\.h[0-9a-f]{10}$/);
  });
  it('用了未发布平台能力的包换一种写法，使用方按 `-file.h` 认版本的检查会拒收', () => {
    const version = contentVersion('0.0.31', [['a.js', 'one']], { unreleased: true });
    expect(version).toMatch(/^0\.0\.31-unreleased\.h[0-9a-f]{10}$/);
  });
});

describe('用了未发布的平台能力', () => {
  const uses = [
    { entry: '@aiao/rx', name: 'uniqueConstraintsOf', reason: 'no exported member', at: ['src/a.ts:1', 'src/b.ts:2'] }
  ];
  it('不带开关：停下，写明包、导出、声明的版本、位置与开关', () => {
    expect(() => unreleasedMark(uses, { platformVersion: '0.0.31', allowed: false })).toThrow(
      /0\.0\.31[\s\S]*@aiao\/rx uniqueConstraintsOf: no exported member \(src\/a\.ts:1, src\/b\.ts:2\)[\s\S]*--allow-unreleased/
    );
  });
  it('带开关：清单写进随包的 package.json', () => {
    const mark = unreleasedMark(uses, { platformVersion: '0.0.31', allowed: true });
    expect(mark).toEqual({ platform: '0.0.31', uses: ['@aiao/rx uniqueConstraintsOf: no exported member'] });
    expect(packedManifest(source, { ...options, unreleased: mark }).aiaoUnreleased).toEqual(mark);
  });
  it('打包之后的提示分两种：随包的 SQL 不用另装什么，只是数据库会装上没发布的脚本；其余的要装没发布的平台包', () => {
    const sql = 'docker/sql/01-rx-system-tables.sql: differs from the one in v0.0.31';
    const api = '@aiao/rx uniqueConstraintsOf: no exported member';
    const team = 'packages/rx-plugin-team/sql/01-teams.sql: differs from the one in v0.0.31';
    const advice = (uses: string[]) => unreleasedAdvice({ platform: '0.0.31', uses });
    expect(advice([sql])).toMatch(/included in this package[\s\S]*01-rx-system-tables/);
    expect(advice([sql])).not.toMatch(/needs an unreleased platform build/);
    expect(advice([api, team])).toMatch(/needs an unreleased platform build[\s\S]*uniqueConstraintsOf[\s\S]*01-teams/);
    expect(advice([api, team])).not.toMatch(/included in this package/);
    expect(advice([sql, api])).toMatch(/needs an unreleased platform build[\s\S]*included in this package/);
  });
  it('没有用到：带不带开关都是普通的包，没有标记', () => {
    for (const allowed of [true, false])
      expect(unreleasedMark([], { platformVersion: '0.0.31', allowed })).toBeUndefined();
    expect(manifest).not.toHaveProperty('aiaoUnreleased');
  });
});
