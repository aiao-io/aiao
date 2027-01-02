import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 商城整体在这个包里，协作包里不留它的任何东西（ADMIN-US-293 AC#6、US-344 AC#7）。协作包读不到模板，它自己的名单
 * （`src/shop-names.testing.ts`）是写死的；这里反过来，从商城的安装基线与迁移里读出现在的表名、实体名与错误码，到装着的协作包里找。商城以后加了
 * 表，不用谁去改那份名单就守得住；搬进独立仓库之后，对着装进来的包照样成立。
 */
const shop = fileURLToPath(new URL('../shop/', import.meta.url));
const collaboration = path.dirname(fileURLToPath(import.meta.resolve('@aiao/rx-collaboration/package.json')));

/** 商城建的每张表（含私有模式里的）、登记日志同步的每个实体，与自己用的错误码；`ZA001` 是应用通用的，不算。 */
function shopNames() {
  const baseline = JSON.parse(readFileSync(path.join(shop, 'install-baseline.json'), 'utf8')) as {
    registrations: Record<string, unknown>;
    relations: Record<string, unknown>;
  };
  const migrations = path.join(shop, 'migrations');
  const sql = readdirSync(migrations)
    .map(name => readFileSync(path.join(migrations, name), 'utf8'))
    .join('\n');
  const created = [...sql.matchAll(/create table (?:if not exists )?\w+\.(\w+)/gi)].map(([, name]) => name);
  const tables = [...new Set([...created, ...Object.keys(baseline.relations)])].sort();
  const entities = Object.keys(baseline.registrations).map(name => name.replace(/^public\./, ''));
  const codes = [...new Set([...sql.matchAll(/\bZA\d{3}\b/g)].map(([code]) => code))].filter(code => code !== 'ZA001');
  return { tables, entities, codes };
}

/** 装着的协作包里有文字的文件，相对包根：说明、安装用的 SQL、脚本与编译产物，在本仓库里另有源码。依赖、函数的打包产物与本机打包留下的目录不算。 */
const packageFiles = () => [
  'README.md',
  ...['supabase', 'scripts', 'dist', 'src', 'docker'].flatMap(directory =>
    existsSync(path.join(collaboration, directory)) ?
      readdirSync(path.join(collaboration, directory), { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile() && !entry.name.endsWith('.br'))
        .map(entry => path.relative(collaboration, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
        .filter(file => !/^(?:supabase\/functions|dist\/package|dist\/tarball)\//.test(file))
    : []
  )
];

/** 协作包自己的名单与核对它的用例。 */
const nameList = /^src\/(?:shop-names\.testing|domain-free\.spec)\.ts$/;
/** 从装着商城的旧版升级的说明还要写到它。 */
const upgradeNotes: Readonly<Record<string, readonly string[]>> = {
  'README.md': ['AdminOrder', 'CartItem', 'catalog_item_ids'],
  'supabase/migrations.json': ['catalog_item_ids']
};

describe('装着的协作包里没有商城', () => {
  const { tables, entities, codes } = shopNames();

  it('从商城的基线与迁移里读得出它的表、实体与错误码', () => {
    expect(tables).toEqual(expect.arrayContaining(['admin_orders', 'catalog_item_ids', 'storefront_my_orders']));
    expect(tables).toHaveLength(13);
    expect(entities.sort()).toEqual(['AdminOrder', 'AdminOrderItem', 'CartItem', 'MyOrder', 'PublishedCatalogItem']);
    expect(codes.sort()).toEqual(['ZA284', 'ZA286']);
  });

  it('这些名字一个都不在里面，只有从旧版升级的说明例外', () => {
    const pattern = new RegExp(
      `(?<![A-Za-z0-9_])(?:${[...tables, ...entities, ...codes].join('|')})(?![A-Za-z0-9_])`,
      'g'
    );
    const files = packageFiles();
    expect(files.length).toBeGreaterThan(100);
    const found = files
      .filter(file => !nameList.test(file))
      .flatMap(file => {
        const used = readFileSync(path.join(collaboration, file), 'utf8').match(pattern) ?? [];
        return [...new Set(used)].filter(name => !upgradeNotes[file]?.includes(name)).map(name => `${file}: ${name}`);
      });
    expect(found).toEqual([]);
  });
});
