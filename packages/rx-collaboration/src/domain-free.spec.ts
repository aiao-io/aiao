import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { shopNames, shopNamesIn } from './shop-names.testing.js';

const sourceRoot = fileURLToPath(new URL('.', import.meta.url));
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
/**
 * 资产领域的实体名、字段名与命名空间：协作包的校验与界面都由数据模式清单驱动，源码里不能再出现它们。
 * `Asset` 按子串匹配，`AssetCategory`、`AssetEvent` 与 `readAnonymousAssets` 这类拼进标识符的写法也会被拦下；
 * 以 `asset` 开头的驼峰标识符（如 `assetNamespace`）同样拦下。
 */
const forbidden = /Asset|\basset[A-Z_]\w*|purchasePrice|purchaseDate|happenedAt|categoryId|['"`]assets['"`]/g;
/**
 * 不扫描的文件：测试与测试支撑文件（用资产数据做夹具），以及词条表——它的英文译文是界面文案
 * （宿主应用传入的中文标签的英文），不是实体或字段标识。
 */
const skipped = (path: string) =>
  path.endsWith('.spec.ts') || path.endsWith('.testing.ts') || path.endsWith('.d.ts') || path === 'messages.ts';

/** 返回违规位置，格式为「文件:行 命中的文本」。 */
const domainNames = (file: string, source: string): string[] =>
  source
    .split('\n')
    .flatMap((line, index) => [...line.matchAll(forbidden)].map(match => `${file}:${index + 1} ${match[0]}`));
/** 同上，查的是商城的名字。 */
const shopNamesOf = (file: string, source: string): string[] =>
  shopNamesIn(source).map(({ line, name }) => `${file}:${line} ${name}`);

/** `src` 的非测试源码里的违规位置。 */
const problemsIn = (namesOf: (file: string, source: string) => string[]): string[] =>
  readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(path => path.endsWith('.ts') && !skipped(path))
    .sort()
    .flatMap(path => namesOf(path, readFileSync(`${sourceRoot}${path}`, 'utf8')));

/** 装的依赖、产物与缓存，和没有文字的文件。 */
const generated = /(?:^|\/)(?:node_modules|dist|out-tsc|test-output|coverage|\.vite-temp)(?:\/|$)|\.(?:br|png)$/;
/** 包里除产物之外的每个文件，相对包根。名单与这份用例自己不算。 */
const packageFiles = (): string[] =>
  readdirSync(packageRoot, { withFileTypes: true })
    .flatMap(entry =>
      generated.test(entry.name) ? []
      : entry.isDirectory() ?
        readdirSync(`${packageRoot}${entry.name}`, { recursive: true, withFileTypes: true })
          .filter(file => file.isFile())
          .map(file => `${file.parentPath}/${file.name}`.replaceAll('\\', '/').slice(packageRoot.length))
      : [entry.name]
    )
    .filter(path => !generated.test(path) && !/^src\/(?:shop-names\.testing|domain-free\.spec)\.ts$/.test(path))
    .sort();

/** 从装着商城的旧版升级的说明还要写到它：文件 → 用到的名字。写着却没用到的也算错，说明改了就要跟着删。 */
const upgradeNotes: Readonly<Record<string, readonly string[]>> = {
  'README.md': ['AdminOrder', 'CartItem', 'catalog_item_ids'],
  'supabase/migrations.json': ['catalog_item_ids']
};

describe('协作包不含资产领域的名字', () => {
  it('src 的非测试源码里没有资产实体名、字段名与命名空间（含注释）', () => {
    expect(problemsIn(domainNames)).toEqual([]);
  });

  it('门禁能识别各种写法：实体名、拼进标识符的实体名、字段名与命名空间字面量', () => {
    const sample = [
      "const entities = ['AssetCategory', 'Asset'];",
      'export function readAnonymousAssets() {}',
      "if (field === 'purchasePrice' || row.fields['assetId']) return;",
      '// happenedAt 与 categoryId 只在注释里也算',
      "const namespace = 'assets';",
      'export const assetNamespace = namespace;',
      "const generic = 'Project', fine = 'asset-free';"
    ].join('\n');
    expect(domainNames('sample.ts', sample)).toEqual([
      'sample.ts:1 Asset',
      'sample.ts:1 Asset',
      'sample.ts:2 Asset',
      'sample.ts:3 purchasePrice',
      'sample.ts:3 assetId',
      'sample.ts:4 happenedAt',
      'sample.ts:4 categoryId',
      "sample.ts:5 'assets'",
      'sample.ts:6 assetNamespace'
    ]);
  });
});

describe('命令引擎不认识商城', () => {
  it('src 的非测试源码里没有商城的错误码与表名（含注释）', () => {
    expect(problemsIn(shopNamesOf)).toEqual([]);
  });

  it('门禁能识别错误码与表名，通用的 ZA001 不算', () => {
    const sample = "if (code === 'ZA001') return;\nif (code === 'ZA282' || table === 'catalog_item_ids') return;";
    expect(shopNamesOf('sample.ts', sample)).toEqual(['sample.ts:2 ZA282', 'sample.ts:2 catalog_item_ids']);
  });
});

describe('协作包里没有商城：它在管理台模板的 packages/shop-server（ADMIN-US-293）', () => {
  it('源码、脚本、用例、基准、SQL 与文档里都没有它的表名、实体名、函数与错误码，只有从旧版升级的说明例外', () => {
    const files = packageFiles();
    for (const directory of ['src/server/', 'scripts/', 'tests/fixtures/', 'bench/', 'supabase/migrations/', 'docs/'])
      expect(
        files.some(file => file.startsWith(directory)),
        directory
      ).toBe(true);
    const found = files.flatMap(file => {
      const allowed = upgradeNotes[file] ?? [];
      return shopNamesOf(file, readFileSync(`${packageRoot}${file}`, 'utf8')).filter(
        problem => !allowed.some(name => problem.endsWith(` ${name}`))
      );
    });
    expect(found).toEqual([]);
  });

  it.each(Object.entries(upgradeNotes))('例外的每个名字在 %s 里真的用到', (file, names) => {
    const used = new Set(shopNamesIn(readFileSync(`${packageRoot}${file}`, 'utf8')).map(({ name }) => name));
    expect([...used].sort()).toEqual([...names].sort());
  });

  it('没有放商城的目录', () => {
    expect(existsSync(`${packageRoot}shop`)).toBe(false);
  });

  it('名单里的每个名字都认得出，拼进别的标识符的不算', () => {
    expect(shopNames.flatMap(name => shopNamesIn(`-- ${name};`).map(found => found.name))).toEqual(shopNames);
    expect(shopNamesIn('CREATE TABLE my_admin_orders; order_limits_v2; AdminOrderEntry; CatalogItem')).toEqual([]);
  });
});
