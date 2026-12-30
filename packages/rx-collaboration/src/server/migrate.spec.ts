import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { applyMigrations, exampleMigrations, migrationsDirectory, readMigrations } from './migrate.js';

const created: string[] = [];
/** 临时目录，用例结束后删除。 */
async function scratch(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'collaboration-migrate-'));
  created.push(directory);
  return directory;
}
/** 在临时目录里建 `supabase/migrations` 并写入给出的文件。 */
async function migrations(files: Record<string, string>): Promise<{ root: string; directory: string }> {
  const root = await scratch();
  const directory = path.join(root, 'supabase', 'migrations');
  await mkdir(directory, { recursive: true });
  for (const [name, sql] of Object.entries(files)) await writeFile(path.join(directory, name), sql);
  return { root, directory };
}
afterEach(async () => {
  await Promise.all(created.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe('迁移目录', () => {
  it('不带参数时找到产品自己的迁移目录', async () => {
    const product = fileURLToPath(new URL('../../supabase/migrations', import.meta.url));
    expect(await migrationsDirectory()).toBe(path.normalize(product));
  });
});

describe('读取与执行迁移', () => {
  it('只读 .sql 文件，按文件名逐字符的字典序排列（不是数值序，所以迁移名用定长时间戳前缀）', async () => {
    const { directory } = await migrations({
      '202611180002_b.sql': 'SELECT 2;',
      '202611170001_a.sql': 'SELECT 1;',
      '9_short.sql': 'SELECT 9;',
      '10_short.sql': 'SELECT 10;',
      'README.md': '# not a migration',
      '202611190001_c.sql.bak': 'SELECT 4;'
    });
    expect(await readMigrations(directory)).toEqual([
      { name: '10_short.sql', sql: 'SELECT 10;' },
      { name: '202611170001_a.sql', sql: 'SELECT 1;' },
      { name: '202611180002_b.sql', sql: 'SELECT 2;' },
      { name: '9_short.sql', sql: 'SELECT 9;' }
    ]);
  });
  it('跳过给出的文件：不执行，也不出现在返回的文件名里', async () => {
    const { directory } = await migrations({ '1_a.sql': 'A', '2_b.sql': 'B', '3_c.sql': 'C' });
    const executed: string[] = [];
    const database = { query: async (sql: string) => void executed.push(sql) };
    expect(await applyMigrations(database, directory, ['2_b.sql'])).toEqual(['1_a.sql', '3_c.sql']);
    expect(executed).toEqual(['A', 'C']);
  });
  it('示例业务的迁移都在产品的迁移目录里；其余迁移不建也不读示例业务的表', async () => {
    const all = await readMigrations();
    const names = all.map(migration => migration.name);
    expect(exampleMigrations.filter(name => !names.includes(name))).toEqual([]);
    const statements = (sql: string) => sql.replaceAll(/^\s*--.*$/gm, '');
    const example =
      /public\.(admin_orders|admin_order_items|published_catalog_items|storefront_cart_items|storefront_my_orders)|ensure_sync_registration/;
    for (const { name, sql } of all) expect(example.test(statements(sql)), name).toBe(exampleMigrations.includes(name));
  });
  it('按顺序逐个执行，返回执行过的文件名；某个迁移失败时不再执行后面的', async () => {
    const { directory } = await migrations({ '2_b.sql': 'B', '1_a.sql': 'A', '3_c.sql': 'C' });
    const executed: string[] = [];
    const database = {
      query: async (sql: string) => {
        executed.push(sql);
      }
    };
    expect(await applyMigrations(database, directory)).toEqual(['1_a.sql', '2_b.sql', '3_c.sql']);
    expect(executed).toEqual(['A', 'B', 'C']);
    executed.length = 0;
    const failing = {
      query: async (sql: string) => {
        executed.push(sql);
        if (sql === 'B') throw new Error('migration B failed');
      }
    };
    await expect(applyMigrations(failing, directory)).rejects.toThrow('migration B failed');
    expect(executed).toEqual(['A', 'B']);
  });
  describe('库里有人在用，文件被数据库当成死锁退掉', () => {
    const again = 'ROLLBACK; SELECT pg_catalog.pg_sleep(0.2)';
    /** 三份迁移 A、B、C，前 `times` 次执行 B 都报死锁。 */
    async function run(times: number) {
      const { directory } = await migrations({ '1_a.sql': 'A', '2_b.sql': 'B', '3_c.sql': 'C' });
      const executed: string[] = [];
      const lines: string[] = [];
      const database = {
        query: async (sql: string) => {
          executed.push(sql);
          if (sql === 'B' && executed.filter(one => one === 'B').length <= times)
            throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
        }
      };
      const outcome = await applyMigrations(database, directory, [], line => lines.push(line)).catch(
        (error: unknown) => error
      );
      return { outcome, executed, lines };
    }

    it('回滚，停一下，只把这个文件再执行一遍，每次写一行；前后的文件各执行一次', async () => {
      const { outcome, executed, lines } = await run(2);
      expect(outcome).toEqual(['1_a.sql', '2_b.sql', '3_c.sql']);
      expect(executed).toEqual(['A', 'B', again, 'B', again, 'B', 'C']);
      expect(lines).toEqual([
        expect.stringMatching(/^2_b\.sql: deadlock/),
        expect.stringMatching(/^2_b\.sql: deadlock/)
      ]);
    });
    it('连着十遍都这样：照原样抛出，不再执行后面的', async () => {
      const { outcome, executed } = await run(Infinity);
      expect(outcome).toMatchObject({ code: '40P01' });
      expect(executed.filter(sql => sql === 'B')).toHaveLength(10);
      expect(executed.at(-1)).toBe('B');
    });
  });
  it('产品迁移目录里的文件名按顺序唯一，新迁移只要排在已有文件之后就会被所有调用方执行', async () => {
    const names = (await readMigrations()).map(migration => migration.name);
    const onDisk = (await readdir(await migrationsDirectory())).filter(name => name.endsWith('.sql'));
    expect(names).toEqual([...onDisk].sort());
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBeGreaterThan(0);
  });
});
