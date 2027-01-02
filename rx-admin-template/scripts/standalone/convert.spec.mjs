import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { convertSteps } from './convert.mjs';
import {
  allowlist,
  commit,
  entries,
  finished,
  outside,
  packages,
  product,
  typeOf,
  vendored
} from './fixture.testing.mjs';
import { switchProblems, treeProblems } from './problems.mjs';

/** 仓库根的配置，只留改写用得到的几项。 */
const root = {
  'package.json': JSON.stringify({
    license: 'MIT',
    packageManager: 'pnpm@12.16.1',
    engines: { node: '>=26' },
    dependencies: { '@aiao/orbit': 'workspace:*', rxjs: '^7.8.2' },
    devDependencies: { nx: '24.1.1', vitest: '4.1.11', electron: '1.0.0' }
  }),
  'nx.json': JSON.stringify({ nxCloudId: 'x', release: {}, generators: {}, targetDefaults: { build: {} } }),
  'tsconfig.base.json': JSON.stringify({
    compilerOptions: { strict: true, customConditions: ['@aiao/source'], paths: { '@aiao/rx': ['packages/rx'] } }
  }),
  'tsconfig.json': JSON.stringify({
    extends: './tsconfig.base.json',
    files: [],
    references: [{ path: './packages/rx' }, { path: './rx-admin-template/apps/react' }]
  }),
  'pnpm-workspace.yaml': `packages:
  - 'packages/*'
allowBuilds:
  nx: true
autoInstallPeers: true
overrides:
  # 钉住
  '@electric-sql/pglite': 0.5.12
patchedDependencies:
  '@tarojs/a@1': patches/a.patch
  typescript@6.0.3: patches/typescript@6.0.3.patch
peerDependencyRules:
  allowedVersions:
    react-dom>react: '18'
`,
  'pnpm-lock.yaml': 'lockfileVersion: 9\n',
  '.nxignore': '!rx-admin-template/deploy/local/.env.example\n',
  '.prettierrc': '{}',
  'patches/typescript@6.0.3.patch': ''
};
const tools = { 框架: ['rxjs'], 构建: ['nx', 'vitest'] };
const carried = ['.nxignore', '.prettierrc', 'patches/typescript@6.0.3.patch', 'pnpm-lock.yaml'].map(file => ({
  file,
  reason: '新仓库也要用'
}));
const source = { commit, typeOf };
const options = { root: file => root[file], outside, packages, vendored, source, finished, tools, carried };
const context = { outside, packages, source, entries, allowlist };
/** 四步都做完的整棵树。 */
const convert = (files, settings = options) => convertSteps(files, settings).at(-1).files;
const converted = () => convert(product());
const problems = (files, extra = {}) => treeProblems(files, { ...context, ...extra });

describe('改写整棵树', () => {
  it('改完没有越界引用，剩下的只有允许清单登记的；对同一份内容重跑，结果逐字相同', () => {
    assert.deepEqual(problems(converted()), []);
    assert.deepEqual(converted(), converted());
  });

  it('根配置：工具版本取自仓库根，不连 Nx Cloud，没有源码映射与源码条件，不自动装 peer', () => {
    const files = converted();
    const manifest = JSON.parse(files.get('package.json'));
    assert.equal(manifest.name, '@aiao/rx-admin-template');
    assert.equal(manifest.packageManager, 'pnpm@12.16.1');
    assert.deepEqual(manifest.devDependencies, {
      '@aiao/rx': '0.0.33',
      nx: '24.1.1',
      pg: '^8.23.1',
      rxjs: '^7.8.2',
      vitest: '4.1.11'
    });
    assert.deepEqual(JSON.parse(files.get('nx.json')), { plugins: [], targetDefaults: { build: {} } });
    assert.deepEqual(JSON.parse(files.get('tsconfig.base.json')), { compilerOptions: { strict: true } });
    assert.deepEqual(JSON.parse(files.get('tsconfig.json')).references, [{ path: './apps/react' }]);
    assert.equal(files.get('.nxignore'), '!deploy/local/.env.example\n');
    assert.equal(files.get('pnpm-lock.yaml'), root['pnpm-lock.yaml']);
  });

  it('pnpm 配置：每个平台包都有 override 指向 tgz，带上原有的 override，补丁只留带走的', () => {
    const workspace = converted().get('pnpm-workspace.yaml');
    assert.match(workspace, /^autoInstallPeers: false$/m);
    assert.match(workspace, /^packages:\n {2}- 'apps\/\*'\n {2}- 'packages\/\*'$/m);
    assert.match(workspace, /^ {2}'@electric-sql\/pglite': 0\.5\.12$/m);
    for (const [name, { spec }] of packages) assert.ok(workspace.includes(`  '${name}': ${spec}\n`), name);
    assert.doesNotMatch(workspace, /@tarojs|peerDependencyRules/);
    assert.match(workspace, /^ {2}typescript@6\.0\.3: patches/m);
  });

  it('产品里已经有同名的根文件时停下，不替人覆盖', () => {
    assert.throws(() => convert(product().set('.prettierrc', '{}')), /\.prettierrc/);
  });

  it('要带的工具在仓库根没有登记版本时停下', () => {
    assert.throws(() => convert(product(), { ...options, tools: { 构建: ['gone'] } }), /gone/);
  });
});

describe('分步改写，一步一个提交', () => {
  const steps = convertSteps(product(), options);
  const [imported, hoisted, detached, documented] = steps.map(({ files }) => files);

  it('一共四步，提交标题合新仓库的约定：它的 PR 标题检查连 PR 里每个提交一起查', () => {
    assert.equal(steps.length, 4);
    for (const { message } of steps) assert.match(message, /^chore\(rx-admin-template\): \S.*(?:\n\n|$)/);
  });

  it('第一步原样导入：产品目录的文件逐个相同，旁边是精简过、还按原来的布局写的根配置，说明里写着来源提交', () => {
    const inProduct = [...imported].filter(([file]) => file.startsWith('rx-admin-template/'));
    assert.deepEqual(
      new Map(inProduct.map(([file, text]) => [file.slice('rx-admin-template/'.length), text])),
      product()
    );
    assert.deepEqual([...imported.keys()].filter(file => !file.startsWith('rx-admin-template/')).sort(), [
      '.nxignore',
      '.prettierrc',
      'nx.json',
      'package.json',
      'patches/typescript@6.0.3.patch',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'tsconfig.base.json',
      'tsconfig.json'
    ]);
    assert.equal(imported.get('.nxignore'), root['.nxignore']);
    assert.deepEqual(JSON.parse(imported.get('tsconfig.json')).references, [
      { path: './rx-admin-template/apps/react' }
    ]);
    assert.match(
      imported.get('pnpm-workspace.yaml'),
      /^packages:\n {2}- 'rx-admin-template\/apps\/\*'\n {2}- 'rx-admin-template\/packages\/\*'$/m
    );
    assert.ok(steps[0].message.includes(`https://github.com/aiao-io/aiao/tree/${commit}/rx-admin-template`));
  });

  it('第二步只提升：没有旧目录，补上 gitState() 的用例；平台源码、依赖与文档链接都还没动', () => {
    assert.deepEqual(
      [...hoisted.keys()].filter(file => file.startsWith('rx-admin-template/')),
      []
    );
    assert.ok(hoisted.has('deploy/scripts/git-state.spec.mjs'));
    assert.match(hoisted.get('pnpm-workspace.yaml'), /^ {2}- 'apps\/\*'$/m);
    assert.doesNotMatch(hoisted.get('pnpm-workspace.yaml'), /@aiao\//);
    assert.match(hoisted.get('package.json'), /"@aiao\/rx": "workspace:\*"/);
    assert.match(hoisted.get('deploy/scripts/lib/paths.mjs'), /'packages', 'rx-collaboration'/);
    assert.match(hoisted.get('apps/react/vite.config.mts'), /packages\/rx-admin\/src/);
    assert.ok(hoisted.has('scripts/standalone/check.mjs'));
    assert.equal(hoisted.get('README.md'), product().get('README.md'));
  });

  it('第三步断开平台源码，文档留给最后一步：换成新仓库的说法，再固定链接', () => {
    for (const [name, { spec }] of packages)
      assert.ok(detached.get('pnpm-workspace.yaml').includes(`  '${name}': ${spec}\n`), name);
    assert.match(detached.get('deploy/scripts/lib/paths.mjs'), /'node_modules', '@aiao', 'rx-collaboration'/);
    for (const [file, content] of vendored) {
      assert.equal(detached.get(file), content, `${file} 与指到它的 override 在同一个提交里`);
      assert.ok(!hoisted.has(file), file);
    }
    assert.ok(!detached.has('scripts/standalone/check.mjs'));
    assert.equal(detached.get('README.md'), product().get('README.md'));
    assert.match(documented.get('README.md'), /^# 新仓库$/m);
    assert.ok(documented.get('README.md').includes(`/blob/${commit}/packages/rx-collaboration/README.md`));
    assert.doesNotMatch(documented.get('deploy/README.md'), /-C rx-admin-template/);
  });
});

describe('反例：每一种都要变红', () => {
  const edited = (file, from, to) => {
    const files = converted();
    const text = files.get(file);
    assert.ok(text.includes(from), `${file} 里没有 ${from}`);
    return files.set(file, text.replace(from, to));
  };

  it('留着一处切换时该改的引用', () => {
    const cases = [
      [
        'apps/react/vite.config.mts',
        "'@aiao/rx-admin'",
        "'../../../packages/rx-admin/src/bootstrap.ts'",
        /vite\.config/
      ],
      ['apps/angular/project.json', '"rx-admin-template"', '"rx-admin-angular"', /rx-admin-angular/],
      ['apps/angular/tsconfig.app.json', '../../tsconfig.base.json', '../../../tsconfig.base.json', /tsconfig\.base/],
      ['project.json', '--test deploy/', '--test rx-admin-template/deploy/', /rx-admin-template\/deploy/]
    ];
    for (const [file, from, to, pattern] of cases) {
      const found = problems(edited(file, from, to));
      assert.equal(found.length, 1, `${file}：${found.join('；')}`);
      assert.match(found[0], pattern);
    }
  });

  it('去掉一个 override：同号的包会悄悄从 npm 装到', () => {
    const line = `  '@aiao/rx-admin': ${packages.get('@aiao/rx-admin').spec}\n`;
    const found = problems(edited('pnpm-workspace.yaml', line, ''));
    assert.equal(found.length, 1);
    assert.match(found[0], /@aiao\/rx-admin .*override/);
  });

  it('平台没有打出来的包还写在依赖里', () => {
    const found = problems(edited('package.json', '"@aiao/rx": "0.0.33"', '"@aiao/rx-gone": "0.0.33"'));
    assert.match(found.join('\n'), /@aiao\/rx-gone/);
  });

  it('留着 @aiao/source 条件，写在模板或根配置里都算', () => {
    const inProject = edited('apps/angular/project.json', '"module"', '"@aiao/source", "module"');
    const inRoot = edited('tsconfig.base.json', '"strict": true', '"customConditions": ["@aiao/source"]');
    for (const [files, name] of [
      [inProject, 'apps/angular/project.json'],
      [inRoot, 'tsconfig.base.json']
    ])
      assert.deepEqual(problems(files), [`${name}：还留着 @aiao/source 条件，同一个平台包会装出两份`]);
  });

  it('留着一条指向本仓库的相对链接', () => {
    const found = problems(converted().set('AGENTS.md', '[规则](../AGENTS.md)'));
    assert.equal(found.length, 1);
    assert.match(found[0], /AGENTS\.md：.*离开仓库/);
  });

  it('现行文档里留着产品目录名的路径，或者 pnpm 的 -C 写法；历史记录不算', () => {
    const cases = [
      ['deploy/README.md', '$PWD/packages', '$PWD/rx-admin-template/packages', /README\.md：路径里还有原来的目录名/],
      ['deploy/README.md', 'pnpm exec rx', 'pnpm -C rx-admin-template exec rx', /README\.md：.*-C rx-admin-template/],
      ['AGENTS.md', '就是仓库根', '在 rx-admin-template/apps', /AGENTS\.md：路径里还有原来的目录名/]
    ];
    for (const [file, from, to, pattern] of cases) {
      const found = problems(edited(file, from, to));
      assert.equal(found.length, 1, `${file}：${found.join('；')}`);
      assert.match(found[0], pattern);
    }
    assert.deepEqual(problems(converted().set('requirements/archive/a.md', 'rx-admin-template/apps\n')), []);
  });

  it('命令里打开 @aiao/source 条件，不带引号也算', () => {
    const files = edited('project.json', 'node --test deploy', 'node --conditions=@aiao/source --test deploy');
    assert.match(problems(files)[0], /project\.json：还留着 @aiao\/source/);
  });

  it('单独写着产品目录名：拼路径、当 cwd、传给 git；Nx 项目名与用例自己建的夹具目录不算', () => {
    const cases = [
      [
        'deploy/scripts/lib/paths.mjs',
        'productRoot = workspaceRoot',
        "productRoot = path.join(workspaceRoot, 'rx-admin-template')"
      ],
      ['project.json', '"cwd": "."', '"cwd": "rx-admin-template"'],
      ['deploy/scripts/lib/stack.mjs', "'--porcelain']", "'--porcelain', '--', 'rx-admin-template']"]
    ];
    for (const [file, from, to] of cases) {
      const found = problems(edited(file, from, to));
      assert.equal(found.length, 1, `${file}：${found.join('；')}`);
      assert.match(found[0], /原来的目录名/);
    }
    const fixture = ['scripts/check-requirements.spec.mjs', "path.join(root, 'rx-admin-template');\n"];
    assert.deepEqual(problems(converted().set(...fixture)), []);
  });

  it('Nx 的输入指着没有带走的文件：路径对不上时 Nx 不报错，改了也不会重跑', () => {
    const files = edited('project.json', '{workspaceRoot}/apps/**/*', '{workspaceRoot}/scripts/audit/**/*');
    assert.match(problems(files)[0], /project\.json：\{workspaceRoot\}\/scripts\/audit 不在新仓库里/);
  });

  it('冒烟的前置构建少了一项，或者写到别处：托管的目录是空的，用例要跑到最后才会红', () => {
    const project = 'apps/fullstack-e2e/project.json';
    const found = problems(edited(project, '"rx-admin-template-react",', ''));
    assert.equal(found.length, 1, found.join('；'));
    assert.match(found[0], /e2e-app\.mjs：托管 dist\/apps\/rx-admin-template-react-e2e/);
  });

  it('切换清单登记的引用在改写之前一处都没命中：清单或扫描过时了，改完为零说明不了什么', () => {
    const atSwitch = [{ file: 'apps/react/vite.config.mts', kind: 'packages/*', count: 1, task: 'T32' }];
    const only = files => new Map([...files].filter(([file]) => file === atSwitch[0].file));
    const found = files => switchProblems(only(files), { outside, entries, allowlist: [], atSwitch });
    assert.deepEqual(
      found(product()).filter(problem => problem.includes('packages/*')),
      []
    );
    assert.match(found(converted()).join('\n'), /packages\/\*.*已经没有/);
  });

  it('还没到任务的越界消掉之后，允许清单跟着过时', () => {
    const files = edited(
      'deploy/scripts/lib/paths.mjs',
      "path.join(collaborationRoot, 'shop')",
      "path.join(productRoot, 'shop')"
    );
    assert.match(problems(files)[0], /paths\.mjs.*已经没有了/);
  });
});
