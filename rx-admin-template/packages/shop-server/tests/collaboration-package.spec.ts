import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * 商城整体在这个包里，协作包里不留它的任何东西（ADMIN-US-293 AC#6、US-344 AC#7）。协作包读不到模板，它自己的名单
 * （`src/shop-names.testing.ts`）是写死的；这里反过来，从商城的安装基线与迁移里读出现在的表名、实体名、函数名与错误码，到装着的协作包里找。商城
 * 以后加了表或函数，不用谁去改那份名单就守得住；搬进独立仓库之后，对着装进来的包照样成立。
 */
const shop = fileURLToPath(new URL('../shop/', import.meta.url));
const collaboration = path.dirname(fileURLToPath(import.meta.resolve('@aiao/rx-collaboration/package.json')));

/** 每个应用的迁移都用的写法：登记表的日志同步，协作包的示例应用自己也有一份。 */
const commonFunctions = ['ensure_sync_registration', 'repair_sync_registration'];

/**
 * 商城建的每张表（含私有模式里的）、登记日志同步的每个实体、每个函数，与自己用的错误码。平台的函数由应用替换的（基线的 `overrides`）与
 * {@link commonFunctions} 不算，`ZA001` 是应用通用的，也不算。
 */
function shopNames() {
  const baseline = JSON.parse(readFileSync(path.join(shop, 'install-baseline.json'), 'utf8')) as {
    registrations: Record<string, unknown>;
    relations: Record<string, unknown>;
    overrides: Record<string, unknown>;
  };
  const migrations = path.join(shop, 'migrations');
  const sql = readdirSync(migrations)
    .map(name => readFileSync(path.join(migrations, name), 'utf8'))
    .join('\n');
  const named = (pattern: RegExp) => [...sql.matchAll(pattern)].map(match => match[1]);
  const shared = new Set([...commonFunctions, ...Object.keys(baseline.overrides).map(name => name.split('(')[0])]);
  const created = named(/create table (?:if not exists )?\w+\.(\w+)/gi);
  return {
    tables: [...new Set([...created, ...Object.keys(baseline.relations)])].sort(),
    entities: Object.keys(baseline.registrations).map(name => name.replace(/^public\./, '')),
    functions: [...new Set(named(/create (?:or replace )?function \w+\.(\w+)/gi))].filter(name => !shared.has(name)),
    codes: [...new Set(named(/\b(ZA\d{3})\b/g))].filter(code => code !== 'ZA001')
  };
}

/** 依赖、函数的打包产物、本机打包与跑用例留下的目录，和没有文字的文件。 */
const generated =
  /(?:^|\/)(?:node_modules|out-tsc|test-output|coverage|\.vite-temp)(?:\/|$)|^dist\/(?:package|tarball)\/|^supabase\/functions\/[^/]+\/dist\/|\.(?:br|png)$/;
/** 装着的协作包里其余的每个文件，相对包根：装进来的包里是随包交付的全部，在本仓库里另有源码、用例、基准与文档。 */
const packageFiles = (): string[] =>
  readdirSync(collaboration, { withFileTypes: true })
    .filter(entry => !generated.test(entry.name))
    .flatMap(entry =>
      entry.isDirectory() ?
        readdirSync(path.join(collaboration, entry.name), { recursive: true, withFileTypes: true })
          .filter(file => file.isFile())
          .map(file => path.relative(collaboration, path.join(file.parentPath, file.name)).replaceAll('\\', '/'))
      : [entry.name]
    )
    .filter(file => !generated.test(file));

/** 协作包自己的名单与核对它的用例。 */
const nameList = /^src\/(?:shop-names\.testing|domain-free\.spec)\.ts$/;
/** 从装着商城的旧版升级的说明还要写到它。 */
const upgradeNotes: Readonly<Record<string, readonly string[]>> = {
  'README.md': ['AdminOrder', 'CartItem', 'catalog_item_ids'],
  'supabase/migrations.json': ['catalog_item_ids']
};

describe('装着的协作包里没有商城', () => {
  const { tables, entities, functions, codes } = shopNames();

  it('从商城的基线与迁移里读得出它的表、实体、函数与错误码', () => {
    expect(tables).toEqual(expect.arrayContaining(['admin_orders', 'catalog_item_ids', 'storefront_my_orders']));
    expect(tables).toHaveLength(13);
    expect(entities.sort()).toEqual(['AdminOrder', 'AdminOrderItem', 'CartItem', 'MyOrder', 'PublishedCatalogItem']);
    expect(functions).toEqual(expect.arrayContaining(['admin_order_command', 'check_catalog_item', 'order_reject']));
    expect(functions).toHaveLength(34);
    expect(codes.sort()).toEqual(['ZA284', 'ZA286']);
  });

  it('查的是整个包：随包交付的每个目录与包根的文件都在内', () => {
    const files = packageFiles();
    for (const file of ['README.md', 'package.json', 'tailwind.css']) expect(files).toContain(file);
    for (const directory of ['dist/', 'public/', 'scripts/', 'supabase/migrations/', 'tests/fixtures/'])
      expect(
        files.some(file => file.startsWith(directory)),
        directory
      ).toBe(true);
  });

  it('这些名字一个都不在里面，只有从旧版升级的说明例外', () => {
    const pattern = new RegExp(
      `(?<![A-Za-z0-9_])(?:${[...tables, ...entities, ...functions, ...codes].join('|')})(?![A-Za-z0-9_])`,
      'g'
    );
    const found = packageFiles()
      .filter(file => !nameList.test(file))
      .flatMap(file => {
        const used = readFileSync(path.join(collaboration, file), 'utf8').match(pattern) ?? [];
        return [...new Set(used)].filter(name => !upgradeNotes[file]?.includes(name)).map(name => `${file}: ${name}`);
      });
    expect(found).toEqual([]);
  });
});
