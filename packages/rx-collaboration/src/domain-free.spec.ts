import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const sourceRoot = fileURLToPath(new URL('.', import.meta.url));
/**
 * 资产领域的实体名、字段名与命名空间：协作包的校验与界面都由数据模式清单驱动，源码里不能再出现它们。
 * `Asset` 按子串匹配，`AssetCategory`、`AssetEvent` 与 `readAnonymousAssets` 这类拼进标识符的写法也会被拦下；
 * 以 `asset` 开头的驼峰标识符（如 `assetNamespace`）同样拦下。
 */
const forbidden = /Asset|\basset[A-Z_]\w*|purchasePrice|purchaseDate|happenedAt|categoryId|['"`]assets['"`]/g;
/**
 * 商城的错误码与表名（US-344 AC#7）：应用的触发器一律用 `ZA001` 拒绝，命令引擎不认识它的任何一条业务规则。`ZA282` 已经停用，它与
 * `catalog_item_ids` 是引擎写死过的两个。
 */
const forbiddenShop =
  /ZA28[246]|\b(?:admin_orders|admin_order_items|published_catalog_items|catalog_item_ids|storefront_(?:cart_items|my_orders)|order_(?:limits|receipts)|cart_(?:keys|limits|writes)|checkout_(?:limits|placements))\b/g;
/**
 * 不扫描的文件：测试与测试支撑文件（用资产数据做夹具），以及词条表——它的英文译文是界面文案
 * （宿主应用传入的中文标签的英文），不是实体或字段标识。
 */
const skipped = (path: string) =>
  path.endsWith('.spec.ts') || path.endsWith('.testing.ts') || path.endsWith('.d.ts') || path === 'messages.ts';

/** 返回违规位置，格式为「文件:行 命中的文本」。 */
function domainNames(file: string, source: string, names = forbidden): string[] {
  return source
    .split('\n')
    .flatMap((line, index) => [...line.matchAll(names)].map(match => `${file}:${index + 1} ${match[0]}`));
}

/** `src` 的非测试源码里的违规位置。 */
const problemsIn = (names: RegExp): string[] =>
  readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(path => path.endsWith('.ts') && !skipped(path))
    .sort()
    .flatMap(path => domainNames(path, readFileSync(`${sourceRoot}${path}`, 'utf8'), names));

describe('协作包不含资产领域的名字', () => {
  it('src 的非测试源码里没有资产实体名、字段名与命名空间（含注释）', () => {
    expect(problemsIn(forbidden)).toEqual([]);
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
    expect(problemsIn(forbiddenShop)).toEqual([]);
  });

  it('门禁的名单盖住商城的迁移建的每张表与用到的每个错误码：以后加了表或错误码，名单没跟上就变红', () => {
    const migrations = `${sourceRoot}../shop/migrations/`;
    const sql = readdirSync(migrations)
      .filter(name => name.endsWith('.sql'))
      .map(name => readFileSync(`${migrations}${name}`, 'utf8'))
      .join('\n');
    const tables = [...sql.matchAll(/create table (?:if not exists )?\w+\.(\w+)/gi)].map(([, name]) => name);
    const codes = [...sql.matchAll(/\bZA\d{3}\b/g)].map(([code]) => code).filter(code => code !== 'ZA001');
    expect(tables).toContain('admin_orders');
    expect(codes).toContain('ZA284');
    expect([...tables, ...codes].filter(name => !domainNames('', name, forbiddenShop).length)).toEqual([]);
  });

  it('门禁能识别错误码与表名，通用的 ZA001 不算', () => {
    const sample = "if (code === 'ZA001') return;\nif (code === 'ZA282' || table === 'catalog_item_ids') return;";
    expect(domainNames('sample.ts', sample, forbiddenShop)).toEqual([
      'sample.ts:2 ZA282',
      'sample.ts:2 catalog_item_ids'
    ]);
  });
});
