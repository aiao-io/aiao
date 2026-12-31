import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import manifest from '../package.json';
import { targets } from '../project.json';
import { caseList, caseListFile, listedPackages } from '../scripts/case-list.mjs';

describe('随包的用例清单', () => {
  let packages: string;
  const put = async (file: string, text: string) => {
    await mkdir(path.dirname(path.join(packages, file)), { recursive: true });
    await writeFile(path.join(packages, file), text);
  };
  beforeAll(async () => {
    packages = await mkdtemp(path.join(tmpdir(), 'case-list-'));
    await put('sample/package.json', '{ "name": "@aiao/sample" }');
    await put('sample/project.json', '{ "name": "sample", "targets": { "test": {}, "benchmark": {} } }');
    await put('sample/src/b.spec.ts', "test('二', () => {});\ntest.skip('停用', () => {});");
    await put('sample/src/deep/a.integration.spec.ts', "it('一', () => {});");
    await put('sample/src/deep/d.browser.spec.ts', "it('四', () => {});");
    await put('sample/tests/c.spec.mjs', "test('三', () => {});");
    await put('sample/src/index.ts', "test('不是用例文件', () => {});");
    await put('sample/dist/src/b.spec.js', "test('构建产物', () => {});");
  });
  afterAll(() => rm(packages, { recursive: true, force: true }));

  it('按包名列出 Nx 项目与它的目标、每份用例文件里会运行与不会运行的用例；别的文件与构建产物不列', async () => {
    expect(await caseList(packages, ['sample'])).toEqual({
      '@aiao/sample': {
        project: 'sample',
        targets: ['test', 'benchmark'],
        files: {
          'src/b.spec.ts': { cases: ['二'], excluded: ['停用'] },
          'src/deep/a.integration.spec.ts': { cases: ['一'], excluded: [] },
          'src/deep/d.browser.spec.ts': { cases: ['四'], excluded: [] },
          'tests/c.spec.mjs': { cases: ['三'], excluded: [] }
        }
      }
    });
  });

  it('同样的源码生成的内容逐字节相同：随包的版本号取自内容', async () => {
    const [first, second] = [await caseList(packages, ['sample']), await caseList(packages, ['sample'])];
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(Object.keys(first['@aiao/sample'].files)).toEqual(Object.keys(first['@aiao/sample'].files).sort());
  });

  it('列不出的包直接报错，不留一份空的', async () => {
    await expect(caseList(packages, ['gone'])).rejects.toThrow(/gone/);
  });

  it('入口 ./testing/cases.json 指向生成的那一份', () => {
    expect(manifest.exports['./testing/cases.json']).toBe(`./${caseListFile}`);
  });

  it('Nx 目标的缓存认得每个列进清单的包：改了用例标题，不会取回上次的清单', () => {
    const { dependsOn, inputs, outputs } = targets['case-list'];
    expect(outputs).toEqual([`{projectRoot}/${caseListFile}`]);
    const others = listedPackages.filter(name => name !== 'rx-collaboration');
    expect(inputs).toEqual(['default', ...others.map(name => `{workspaceRoot}/packages/${name}/**/*`)]);
    // build 先清空 dist/ 再写，排在它后面清单才不会被删掉
    expect(dependsOn).toEqual(['build']);
  });
});
